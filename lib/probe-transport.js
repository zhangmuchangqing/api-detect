import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { connect } from "node:net";
import { connect as encrypt } from "node:tls";
import http from "node:http";
import https from "node:https";
import { diagnose } from "./probe-report.js";

function endpoint(url) {
	const secure = url.protocol === "https:";
	const host = url.hostname;
	const port = Number(url.port || (secure ? 443 : 80));
	return { host, port, secure, address: `${host}:${port}` };
}

// Both preflight and inference use the same TCP, CONNECT and TLS handshakes.
// The caller owns the socket only after the handshake has completed.
async function handshake(socket, event, timeout, message) {
	const expire = () => socket.destroy(new Error(message));
	try {
		socket.setTimeout(timeout, expire);
		await once(socket, event);
		return socket;
	} catch (error) {
		socket.destroy();
		throw error;
	} finally {
		socket.off("timeout", expire);
		socket.setTimeout(0);
	}
}

async function dial({ host, port, address }, { proxy, timeout, signal }) {
	if (!proxy) {
		return handshake(connect({ host, port, signal }), "connect", timeout,
			`连接 ${address} 超时（${timeout}ms 内无响应）`);
	}
	const gateway = new URL(proxy);
	const tunnel = http.request({
		method: "CONNECT", path: address, headers: { Host: address },
		host: gateway.hostname, port: Number(gateway.port) || 80, agent: false, signal,
	});
	tunnel.setTimeout(timeout, () => tunnel.destroy(new Error(`代理 ${gateway.host} 连接超时`)));
	const ready = once(tunnel, "connect");
	tunnel.end();
	const [reply, socket] = await ready.catch(error => {
		throw new Error(`代理连接失败：${error.message}`, { cause: error });
	});
	if (reply.statusCode === 200) return socket.setTimeout(0);
	socket.destroy();
	throw new Error(`代理返回 ${reply.statusCode}，拒绝 CONNECT ${address}`);
}

function secureChannel(socket, { host }, { timeout, insecure, signal }) {
	const channel = encrypt({ servername: host, socket, rejectUnauthorized: insecure !== true, signal });
	return handshake(channel, "secureConnect", timeout, `TLS 握手超时（${timeout}ms）`);
}

export async function establish(url, cfg) {
	cfg.signal?.throwIfAborted();
	const target = endpoint(url);
	let connection;
	try {
		connection = await dial(target, cfg);
		if (!target.secure) return connection;
		return await secureChannel(connection, target, cfg);
	} catch (error) {
		error.probePhase = connection ? "tls" : cfg.proxy ? "proxy" : "connect";
		connection?.destroy();
		throw error;
	}
}

// The request must reuse the measured socket. A default Agent would dial again.
export function sendRequest({ url, socket, cfg, method, headers, body }) {
	const { host, port, secure } = endpoint(url);
	const client = secure ? https : http;
	const request = client.request({
		method, headers, host, port, signal: cfg.signal,
		path: url.pathname + url.search, createConnection: () => socket,
	});
	const sentBytes = body == null ? 0 : Buffer.byteLength(body);
	return new Promise((resolve, reject) => {
		function fail(phase, message) {
			const probeTrace = { phase, sentBytes, closedBeforeStatus: phase === "closed", status: null };
			reject(Object.assign(new Error(message), { probePhase: phase, probeTrace }));
			request.destroy();
			socket.destroy();
		}
		const disconnected = () => fail("closed", "对端在给出任何回应之前就把连接关断了");
		socket.once("close", disconnected);
		request.once("error", error => fail("write", error.message));
		// Keep the inactivity timeout active while reading the response body.
		request.setTimeout(cfg.timeout, () => fail("wait-status", `请求超时（${cfg.timeout}ms 内服务端没有完整响应）`));
		request.once("response", response => {
			socket.off("close", disconnected);
			const trace = { status: response.statusCode ?? null, sentBytes, phase: "status", closedBeforeStatus: false };
			resolve({ response, trace });
		});
		request.end(body);
	});
}

async function deadline(operation, ms, message) {
	let timer;
	const expired = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(message)), ms);
	});
	try {
		return await Promise.race([operation, expired]);
	} catch (error) {
		// A late successful dial after the wall-clock deadline has no owner.
		operation.then(value => value.destroy?.(), () => {});
		throw error;
	} finally {
		clearTimeout(timer);
	}
}

function certificate(socket) {
	const expiry = socket.getPeerCertificate?.()?.valid_to;
	if (!expiry) return ["ok", "握手成功"];
	const days = Math.floor((Date.parse(expiry) - Date.now()) / 86400000);
	if (days < 0) return ["fail", `握手成功，但证书 ${days} 天前就过期了`];
	if (days < 15) return ["warn", `握手成功；证书 ${days} 天后过期（建议尽快换）`];
	return ["ok", `握手成功，证书还有 ${days} 天`];
}

const labels = { dns: "域名解析", tcp: "端口连通", tls: "TLS 握手" };

export async function probeNetwork(cfg, emit) {
	const target = endpoint(new URL(cfg.base));
	const checks = [];
	const result = { checks, ok: false };
	let start = performance.now();
	function record(id, status, detail, techDetail = null, measured = status === "ok") {
		const ms = measured ? Math.round(performance.now() - start) : 0;
		const check = { id, label: labels[id], status, detail, techDetail, ms };
		checks.push(check);
		emit({ ...check, type: "check" });
		start = performance.now();
	}
	try {
		const { address } = await deadline(lookup(target.host), 5000, "DNS 查询超时（5s）");
		record("dns", "ok", "域名解析成功", `${target.host} → ${address}`);
	} catch (error) {
		record("dns", "fail", error.message);
		for (const id of target.secure ? ["tcp", "tls"] : ["tcp"]) record(id, "skip", "域名都解析不了，跳过");
		return result;
	}
	const budget = cfg.timeout + 500;
	let socket;
	try {
		socket = await deadline(dial(target, cfg), budget, "连接超时");
	} catch (error) {
		const failure = diagnose({ cfg, errorText: error.message, status: 0 });
		record("tcp", "fail", failure.title);
		record("tls", "skip", target.secure ? "TCP 都没通，跳过" : "http 明文地址，无需握手；连接已失败");
		return result;
	}
	try {
		record("tcp", "ok", cfg.proxy ? `经代理连到 ${target.address}` : `${target.address} 接通`);
		if (target.secure) {
			socket = await deadline(secureChannel(socket, target, cfg), budget, "TLS 握手超时");
			const [status, detail] = certificate(socket);
			record("tls", status, detail, null, true);
			result.ok = status !== "fail";
		} else {
			record("tls", "skip", "你填的是 http:// 明文地址，不加密，仅建议本机或内网使用");
			result.ok = true;
		}
	} catch (error) {
		record("tls", "fail", error.message.split("\n")[0]);
	} finally {
		socket.destroy();
	}
	return result;
}
