/**
 * Route-level tests: drive the actual webServer handlers registered by
 * `apply`, not just `runProbe`.
 *
 * These exist because the unit suite cannot see context-wiring bugs — a
 * top-level route list closing over a `ctx` that only exists inside apply()
 * loads cleanly and throws ReferenceError on the first real request.
 */

import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { startMockApi, KEY } from "./mock_api.js";
import { apply } from "../lib/index.js";

let passed = 0;
const failures = [];

function check(name, condition, detail = "") {
	if (condition) {
		passed += 1;
		console.log(`  PASS  ${name}`);
	} else {
		failures.push(`${name}${detail ? " — " + detail : ""}`);
		console.log(`  FAIL  ${name}${detail ? " — " + detail : ""}`);
	}
}

/** Minimal cordis-shaped ctx that captures whatever apply() registers. */
function fakeCtx() {
	const registered = [];
	return {
		registered,
		logger: { warn: (e) => console.error("warn:", e) },
		webServer: { register: (route) => { registered.push(route); return () => {}; } },
		effect: (fn, label) => { fn(); return () => {}; },
	};
}

function fakeReq(body, overrides = {}) {
	const req = new Readable({ read() {} });
	req.push(body === undefined ? "" : body);
	req.push(null);
	req.method = overrides.method ?? "POST";
	req.headers = { host: "127.0.0.1:19387", ...(overrides.headers ?? {}) };
	req.socket = { remoteAddress: overrides.remoteAddress ?? "127.0.0.1" };
	return req;
}

function fakeRes() {
	const res = Object.assign(new EventEmitter(), {
		statusCode: null,
		headers: null,
		chunks: [],
		ended: false,
		writeHead(status, headers) { res.statusCode = status; res.headers = headers; },
		write(chunk) { res.chunks.push(String(chunk)); },
		end(chunk) { if (chunk !== undefined) res.chunks.push(String(chunk)); res.ended = true; },
	});
	return res;
}

function ndjson(res) {
	return res.chunks
		.join("")
		.split("\n")
		.filter((line) => line.trim())
		.map((line) => JSON.parse(line));
}

const mock = await startMockApi(0);

try {
	console.log("路由注册");
	const ctx = fakeCtx();
	apply(ctx, {});
	check("注册了四条路由", ctx.registered.length === 4, String(ctx.registered.length));
	const paths = ctx.registered.map((r) => r.path).sort();
	check("路由路径正确", JSON.stringify(paths) === JSON.stringify(["/api/dsh-api-detect/health", "/api/dsh-api-detect/models", "/api/dsh-api-detect/probe", "/api/dsh-api-detect/registration"]), JSON.stringify(paths));
	check("四条都是 exact", ctx.registered.every((r) => r.kind === "exact"));
	check("handler 都是函数", ctx.registered.every((r) => typeof r.handler === "function"));

	const probe = ctx.registered.find((r) => r.path.endsWith("/probe"));
	const health = ctx.registered.find((r) => r.path.endsWith("/health"));

	console.log("\n健康检查");
	{
		const res = fakeRes();
		await health.handler(fakeReq(undefined, { method: "GET" }), res);
		check("health 返回 200", res.statusCode === 200, String(res.statusCode));
		const body = JSON.parse(res.chunks.join(""));
		check("health 自报 plugin 名", body.plugin === "api-detect", JSON.stringify(body));
	}
	{
		const res = fakeRes();
		await health.handler(fakeReq(undefined, { method: "POST" }), res);
		check("health 拒绝非 GET", res.statusCode === 405, String(res.statusCode));
	}

	console.log("\n信任栅栏");
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify({ base: mock.base, key: KEY }), { remoteAddress: "10.0.0.5" }), res);
		check("非本机来源被拒", res.statusCode === 403, String(res.statusCode));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify({ base: mock.base, key: KEY }), { headers: { host: "evil.example.com" } }), res);
		check("Host 头不指向本机被拒", res.statusCode === 403, String(res.statusCode));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify({ base: mock.base, key: KEY }), { headers: { "sec-fetch-site": "cross-site" } }), res);
		check("cross-site 被拒", res.statusCode === 403, String(res.statusCode));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify({ base: mock.base, key: KEY }), { headers: { origin: "http://evil.example.com" } }), res);
		check("跨源 Origin 被拒", res.statusCode === 403, String(res.statusCode));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify({ base: mock.base, key: KEY }), { method: "GET" }), res);
		check("probe 拒绝非 POST", res.statusCode === 405, String(res.statusCode));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq("x".repeat(70 * 1024)), res);
		check("超大 body 被拒", res.statusCode === 400 || res.statusCode === 413, String(res.statusCode));
	}

	console.log("\n模型目录");
	const models = ctx.registered.find((r) => r.path.endsWith("/models"));
	async function catalog(body, overrides) {
		const res = fakeRes();
		await models.handler(fakeReq(typeof body === "string" ? body : JSON.stringify(body), overrides), res);
		return { status: res.statusCode, headers: res.headers, data: JSON.parse(res.chunks.join("")) };
	}
	const input = { base: mock.base, key: KEY };
	for (const [overrides, expected] of [
		[{ remoteAddress: "10.0.0.5" }, 403], [{ headers: { host: "other.example" } }, 403],
		[{ headers: { origin: "http://other.example" } }, 403], [{ headers: { "sec-fetch-site": "cross-site" } }, 403],
		[{ method: "GET" }, 405],
	]) {
		const { status } = await catalog(input, overrides);
		check("目录沿用信任和方法限制 " + JSON.stringify(overrides), status === expected && mock.calls.models === 0);
	}
	for (const invalid of ["[", "[]", "x".repeat(70000), { base: "" }, { base: "file:///tmp", key: KEY }, { base: mock.base }, { ...input, key: " " }, { ...input, base: mock.base + "?key=invalid" }, { ...input, base: mock.base.replace("//", "//name@") }, { ...input, api: "unsupported" }]) {
		check("目录拒绝无效输入", (await catalog(invalid)).status === 400 && mock.calls.models === 0);
	}
	{
		const { status, headers, data } = await catalog({ ...input, rounds: 10, allowDirect: true, model: "fast-model" });
		check("目录独立返回 JSON，禁止缓存", status === 200 && headers["content-type"].includes("application/json") && headers["cache-control"] === "no-store");
		check("目录保留非对话模型，无注册或检测数据", Object.keys(data).sort().join() === "count,elapsedMs,models,ok,truncated" && data.ok && data.count === 3 && !data.truncated && data.elapsedMs >= 0 && data.models[0].id === "text-embedding-3-small" && data.models[0].displayName === data.models[0].id);
		check("目录只发一次 GET，不执行对话和测速", mock.calls.models === 1 && mock.calls.chat === 0);
	}
	{
		ctx.remoteWebUiPairing = { isPairedDevice: () => true };
		const paired = await catalog(input, { remoteAddress: "10.0.0.5" });
		delete ctx.remoteWebUiPairing;
		check("配对设备沿用授权入口", paired.status === 200 && paired.data.ok);
		// Only the fake proxy can serve this path. A second direct connection would return 404.
		mock.server.once("connect", (req, socket) => {
			socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
			socket.once("data", (request) => {
				const routed = req.url === "127.0.0.1:" + mock.port && request.toString().startsWith("GET /relay/models ");
				socket.end("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n" + JSON.stringify([routed ? "ProxyModel" : "Unexpected"]));
			});
		});
		const proxied = await catalog({ ...input, base: mock.base.replace("/v1", "/relay"), proxy: mock.base });
		check("目录请求沿 CONNECT 代理隧道发出", proxied.data.models?.[0]?.id === "ProxyModel");
	}
	{
		let respond;
		const gateway = await startMockApi(0, (req, res, url, calls) => {
			if (url.pathname !== "/v1/models") return false;
			respond(req, res, url, calls);
			return true;
		});
		const list = async (api = "openai", key = KEY) => (await catalog({ api, base: gateway.base, key })).data;
		try {
			respond = (req, res) => {
				check("聚合目录使用 Bearer GET", req.method === "GET" && req.headers.authorization === "Bearer " + KEY);
				res.end(JSON.stringify({ data: { models: ["Foo", { id: "Foo" }, { id: "foo", name: "标题", secret: KEY }, { model: "Relay/Model" }] } }));
			};
			const aggregate = await list();
			check("聚合目录区分大小写、去重并仅选取显示字段", JSON.stringify(aggregate.models) === JSON.stringify([{ id: "Foo", displayName: "Foo" }, { id: "foo", displayName: "标题" }, { id: "Relay/Model", displayName: "Relay/Model" }]));
			respond = (req, res, url) => {
				check("Anthropic 头和版本", req.headers["x-api-key"] === KEY && req.headers["anthropic-version"] === "2023-06-01");
				res.end(JSON.stringify(url.searchParams.get("after_id") === "A&B" ? { data: ["A", "B"] } : { data: [{ id: "A", display_name: "First" }], has_more: true, last_id: "A&B" }));
			};
			const anthropic = await list("anthropic");
			check("Anthropic 游标翻页跨页去重", !anthropic.truncated && anthropic.count === 2 && anthropic.models[0].displayName === "First" && anthropic.models[1].id === "B");
			respond = (req, res, url) => {
				check("Gemini 使用原生 Key 头", req.headers["x-goog-api-key"] === KEY);
				res.end(JSON.stringify(url.searchParams.get("pageToken") === "A/B+" ? { models: ["models/Other"] } : { models: [{ name: "models/Native-ID", displayName: "Native" }], nextPageToken: "A/B+" }));
			};
			const gemini = await list("gemini");
			check("Gemini 仅去除资源前缀，保留真实 ID 和显示名", gemini.count === 2 && gemini.models[0].id === "Native-ID" && gemini.models[0].displayName === "Native" && gemini.models[1].id === "Other");
			const echo = "private+key /segment";
			respond = (req, res) => res.end(JSON.stringify([{ id: "echo/" + echo, displayName: encodeURIComponent(echo) + new URLSearchParams({ key: echo }) }]));
			const safe = JSON.stringify(await list("openai", echo));
			check("目录脱敏明文和 URL 编码 Key", safe.includes("[redacted]") && !safe.includes("private"));
			for (const [status, code, retry] of [[401, "UNAUTHORIZED", false], [403, "FORBIDDEN", false], [404, "UNSUPPORTED", false], [405, "UNSUPPORTED", false], [429, "RATE_LIMITED", true], [502, "SERVER_ERROR", true]]) {
				respond = (req, res) => res.writeHead(status).end(KEY);
				const result = await list();
				check("目录分类且不回显上游错误 " + status, !result.ok && result.code === "MODEL_LIST_" + code && result.status === status && result.canRetry === retry && !JSON.stringify(result).includes(KEY));
			}
			respond = (req, res) => res.end('{"data":[]}');
			check("空目录", (await list()).code === "MODEL_LIST_EMPTY");
			respond = (req, res) => res.end("not JSON");
			check("目录格式异常", (await list()).code === "MODEL_LIST_INVALID_FORMAT");
			respond = (req, res) => res.end(JSON.stringify(Array.from({ length: 5001 }, (_, i) => "M" + i)));
			const limited = await list();
			check("超过 5000 条明确截断", limited.truncated && limited.count === 5000 && limited.models.at(-1).id === "M4999");
			const before = gateway.calls.models;
			respond = (req, res, url, calls) => res.end(JSON.stringify({ models: ["M" + calls.models], nextPageToken: String(calls.models) }));
			const pages = await list();
			check("超过十页停止读取并标记截断", pages.truncated && pages.count === 10 && gateway.calls.models === before + 10);
			respond = (req, res) => res.end(" ".repeat(4 * 1024 * 1024) + '["model"]');
			const oversized = await list();
			check("首个响应超过 4 MiB 不伪造空目录", oversized.truncated && oversized.code === "MODEL_LIST_LIMIT_EXCEEDED");
			respond = (req, res, url) => res.end(JSON.stringify({ data: [url.search ? "B" : "A"], nextPageToken: "next", padding: " ".repeat(2200000) }));
			const partial = await list();
			check("4 MiB 预算跨页，保留完整页", partial.truncated && partial.count === 1 && partial.models[0].id === "A");
			check("所有独立目录操作均未对话", gateway.calls.chat === 0);
			for (const route of [models, probe]) {
				const res = fakeRes();
				let closed;
				const upstreamClosed = new Promise((resolve) => { closed = resolve; });
				respond = (req, upstream) => {
					upstream.once("close", closed);
					upstream.write("[");
					setImmediate(() => res.emit("close"));
				};
				const started = Date.now();
				await route.handler(fakeReq(JSON.stringify({ base: gateway.base, key: KEY, timeout: 3000, model: "Manual", allowDirect: true })), res);
				await upstreamClosed;
				check("前端取消立即断开上游，不继续检测 " + route.path, !res.ended && !res.chunks.join("").includes('"result"') && gateway.calls.chat === 0 && Date.now() - started < 2000);
			}
			const direct = async (allowDirect) => {
				const res = fakeRes();
				await probe.handler(fakeReq(JSON.stringify({ base: gateway.base, key: KEY, model: "Manual-ID", rounds: 1, allowDirect })), res);
				return ndjson(res).at(-1).result;
			};
			respond = (req, res) => res.writeHead(404).end();
			const first = await direct();
			check("目录 404 先返回确认标志，不发注册凭证", !first.ok && first.canRetryDirect === true && !first.registration?.token && gateway.calls.chat === 0);
			check("字符串 true 不视为确认", !(await direct("true")).ok && gateway.calls.chat === 0);
			respond = (req, res) => res.writeHead(403).end();
			check("确认后重新验证，权限变化则停止", !(await direct(true)).ok && gateway.calls.chat === 0);
			respond = (req, res) => res.writeHead(404).end();
			const verified = await direct(true);
			check("确认后真实对话和测速，原宿主写入条件不变", verified.ok && verified.stages.sample.ok && gateway.calls.chat === 2 && verified.registration.code === "host-unsupported" && !verified.registration.token);
		} finally { await gateway.close(); }
	}

	console.log("\nNDJSON 流");
	{
		const res = fakeRes();
		await probe.handler(
			fakeReq(JSON.stringify({ base: mock.base, key: KEY, model: "fast-model", rounds: 2, timeout: 10 })),
			res,
		);
		check("probe 返回 200", res.statusCode === 200, String(res.statusCode));
		check("响应是 NDJSON", String(res.headers?.["content-type"]).includes("x-ndjson"), JSON.stringify(res.headers));
		check("禁掉了代理缓冲", res.headers?.["x-accel-buffering"] === "no");
		const events = ndjson(res);
		check("事件流以 result 收尾", events[events.length - 1]?.type === "result", events[events.length - 1]?.type);
		check("result.ok 为真", events[events.length - 1]?.result?.ok === true, JSON.stringify(events[events.length - 1]?.result?.verdict));
		check("四个阶段都在", ["network", "auth", "probe", "speed"].every((s) => events.some((e) => e.type === "stage" && e.stage === s)));
		check("metrics 事件带评级", events.some((e) => e.type === "metrics" && e.ttftGrade && e.tpsGrade && e.rateGrade));
		check("整条流里没有明文 Key", !res.chunks.join("").includes(KEY));
		check("响应已正常结束", res.ended === true);
	}

	console.log("\n异常输入");
	{
		const res = fakeRes();
		await probe.handler(fakeReq("not json"), res);
		check("坏 JSON 直接 400，不进探测", res.statusCode === 400, String(res.statusCode));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify(["数组不是对象"])), res);
		check("非对象 JSON 被拒", res.statusCode === 400, String(res.statusCode));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify({ base: "", key: "" })), res);
		const result = ndjson(res).pop().result;
		check("空输入不崩", result.ok === false && typeof result.error === "string", JSON.stringify(result));
	}
	{
		const res = fakeRes();
		await probe.handler(fakeReq(JSON.stringify({ base: mock.base, key: KEY, rounds: 9999 })), res);
		const result = ndjson(res).pop().result;
		check("越界 rounds 被夹住", result.ok === true && result.metrics.attempts <= 10, String(result.metrics?.attempts));
	}
} finally {
	await mock.close();
}

console.log("\n" + "─".repeat(52));
if (failures.length === 0) {
	console.log(`全部通过：${passed} 项`);
	process.exit(0);
}
console.log(`通过 ${passed} 项，失败 ${failures.length} 项：`);
for (const failure of failures) console.log("  · " + failure);
process.exit(1);