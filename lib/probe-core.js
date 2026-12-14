// Public engine entry. The route layer and programmatic callers share this API.
import { modelNotice, pickModel } from "./model-selection.js";
import { buildVerdict, diagnose, explainPhase, metricsFor } from "./probe-report.js";
import { bench, providerRequest, streamCall } from "./probe-sampling.js";
import { establish, probeNetwork, sendRequest } from "./probe-transport.js";

export { pickModel, nearestModelName } from "./model-selection.js";
export { estimateTokens } from "./probe-sampling.js";
export { diagnose, explainPhase, isPairedOrLoopbackAllowed };

const DEFAULT_PROMPT = "用一句话介绍你自己。";

// ---------------------------------------------------------------------------
// trust fence
// ---------------------------------------------------------------------------

function isIPv4Loopback(v4) {
	const parts = v4.split(".");
	return parts.length === 4 && parts[0] === "127" && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

function isLoopbackAddress(address) {
	if (typeof address !== "string") return false;
	const v = address.toLowerCase();
	if (v === "::1") return true;
	if (v.startsWith("::ffff:")) return isIPv4Loopback(v.slice(7));
	return isIPv4Loopback(v);
}

function isLoopbackHostname(hostname) {
	return hostname === "localhost" || hostname === "[::1]" || isIPv4Loopback(hostname);
}

/**
 * Request-level trust fence.
 *
 * The probe route takes an API key and dials an arbitrary outbound URL, so it
 * is loopback-only unless remoteWebUiPairing is loaded and the request carries
 * a live paired-device cookie. The socket address is authoritative;
 * X-Forwarded-For is never trusted.
 * @param request - the incoming request.
 * @returns whether the socket address, Host header and browser same-origin
 * markers all agree this came from this machine's own GUI.
 */
function isLoopbackRequest(request) {
	if (!isLoopbackAddress(request.socket?.remoteAddress)) return false;
	const host = request.headers.host;
	if (typeof host !== "string") return false;
	let hostUrl;
	try {
		hostUrl = new URL("http://" + host);
	} catch {
		return false;
	}
	if (!isLoopbackHostname(hostUrl.hostname)) return false;
	if (request.headers["sec-fetch-site"] === "cross-site") return false;
	const origin = request.headers.origin;
	if (origin === undefined) return true;
	try {
		return new URL(origin).host === hostUrl.host;
	} catch {
		return false;
	}
}

function isPairingAccess(value) {
	return value !== undefined && value !== null && typeof value.isPairedDevice === "function";
}

/**
 * Loopback, or a live paired-device cookie when remote-web-ui is loaded.
 *
 * This is the single trust-fence gate for both routes — deliberately one
 * function, not two near-identical copies that can drift apart.
 * @param ctx - host plugin context, used to look up remoteWebUiPairing.
 * @param request - the incoming request.
 */
function isPairedOrLoopbackAllowed(ctx, request) {
	if (isLoopbackRequest(request)) return true;
	let fromGet;
	try {
		fromGet = typeof ctx.get === "function" ? ctx.get("remoteWebUiPairing", false) : undefined;
	} catch {
		fromGet = undefined;
	}
	const pairing = isPairingAccess(fromGet) ? fromGet : ctx.remoteWebUiPairing;
	return pairing?.isPairedDevice(request) === true;
}

/**
 * Normalize a user-typed base url: drop trailing slashes, and supply the
 * `/v1` that OpenAI-compatible providers expect when the user pasted only a
 * host. Anything with an explicit path is left untouched so a relay station's
 * custom prefix survives.
 */
export function normBase(raw) {
	const input = String(raw ?? "").trim();
	if (!input) return "";
	const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(input);
	const endpoint = (hasScheme ? input : `https://${input}`).replace(/\/+$/, "");
	if (!URL.canParse(endpoint)) return endpoint;
	const url = new URL(endpoint);
	url.search = url.hash = "";
	if (!url.pathname.replace(/\/+$/, "")) url.pathname = "/v1";
	return url.href.replace(/\/+$/, "");
}

function maskKey(key) {
	if (!key) return "(未填)";
	const value = String(key);
	const short = value.length <= 10;
	const prefix = value.slice(0, short ? 2 : 6);
	const suffix = short ? "" : value.slice(-4);
	return prefix + "****" + suffix;
}

const MAX_MODELS = 5000;
const MAX_LIST_BYTES = 4 * 1024 * 1024;
const MAX_LIST_PAGES = 10;
const API_SCHEMES = {
	openai: ["bearer", "x-api-key"],
	anthropic: ["x-api-key", "bearer"],
	gemini: ["x-goog-api-key", "query"],
};

function validApi(api) {
	return typeof api === "string" && Object.hasOwn(API_SCHEMES, api);
}

// Never follow provider-supplied URLs or copy arbitrary fields into the response.
// Only an opaque cursor may change the query of the original /models endpoint.
function parsePage(text, api, models) {
	let page;
	try { page = JSON.parse(text); } catch { return null; }
	if (!page || page.error || page.success === false) return null;
	const entries = [page, page.data, page.models, page.data?.models, page.data?.data, page.data?.items, page.data?.list,
		page.result, page.result?.models, page.items, page.list].find(Array.isArray);
	if (!entries) return null;
	let valid = false;
	for (const item of entries) {
		let id = typeof item === "string" ? item : item?.id ?? item?.model ?? item?.name;
		if (typeof id !== "string") continue;
		if (api === "gemini") id = id.replace(/^models\//, "");
		if (!id.trim()) continue;
		valid = true;
		if (models.has(id)) continue;
		if (models.size === MAX_MODELS) return { truncated: true };
		const display = item.displayName ?? item.display_name ?? item.name;
		models.set(id, { id, displayName: typeof display === "string" && display.trim() && display !== "models/" + id ? display : id });
	}
	if (entries.length && !valid) return null;
	if (page.nextPageToken) return { param: "pageToken", cursor: page.nextPageToken };
	if (page.next_cursor) return { param: "cursor", cursor: page.next_cursor };
	if (page.has_more === true) return { param: api === "anthropic" ? "after_id" : "after", cursor: page.last_id };
	return { truncated: Boolean(page.next || page.hasMore || page.truncated || page.total > models.size) };
}

function catalogError(code, status = 0) {
	return { ok: false, code: "MODEL_LIST_" + code, status, canRetry: ["TIMEOUT", "NETWORK_ERROR", "RATE_LIMITED", "SERVER_ERROR"].includes(code) };
}

function catalogStatus(status) {
	const code = { 401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "UNSUPPORTED", 405: "UNSUPPORTED", 429: "RATE_LIMITED" }[status];
	return code ?? (status >= 500 ? "SERVER_ERROR" : "HTTP_ERROR");
}

// One wall-clock and byte budget for the entire listing, including fallback and pagination.
async function catalog(cfg, failures = []) {
	const started = performance.now();
	const controller = new AbortController();
	const cancel = () => controller.abort();
	const timer = setTimeout(cancel, cfg.timeout);
	cfg.signal?.addEventListener("abort", cancel, { once: true });
	try {
		cfg.signal?.throwIfAborted();
		return await readPages({ ...cfg, signal: controller.signal }, failures, started);
	} catch (error) {
		if (cfg.signal?.aborted) return catalogError("CANCELLED");
		const expired = controller.signal.aborted || /ETIMEDOUT|超时/.test(error.message);
		return catalogError(expired ? "TIMEOUT" : "NETWORK_ERROR");
	} finally {
		clearTimeout(timer);
		cfg.signal?.removeEventListener("abort", cancel);
	}
}

async function readPages(cfg, failures, started) {
	const models = new Map();
	const seen = new Set();
	const finish = (truncated) => {
		if (!models.size) return truncated ? { ...catalogError("LIMIT_EXCEEDED", 200), truncated } : catalogError("EMPTY", 200);
		return { ok: true, models: [...models.values()], count: models.size, truncated, elapsedMs: Math.round(performance.now() - started) };
	};
	let bytes = 0;
	const schemes = API_SCHEMES[cfg.api];
	let scheme = schemes[0];
	let next;
	for (let page = 0; page < MAX_LIST_PAGES; page++) {
		let socket;
		try {
			const { url, headers } = providerRequest(cfg, scheme, "/models");
			if (next) url.searchParams.set(next.param, next.cursor);
			socket = await establish(url, cfg);
			const { response } = await sendRequest({
				url, socket, cfg, method: "GET", headers,
			});
			const status = response.statusCode ?? 0;
			if (status !== 200) {
				failures.push({ scheme, status });
				// A later 404 cannot override an earlier authentication failure or a valid first page.
				if (page === 0 && cfg.key && (status === 401 || status === 403)) {
					scheme = schemes[1];
					continue;
				}
				const original = failures[0].status;
				if (page > 0 && catalogStatus(original) === "UNSUPPORTED") return catalogError("HTTP_ERROR", original);
				return catalogError(catalogStatus(original), original);
			}
			const chunks = [];
			for await (const chunk of response) {
				bytes += chunk.length;
				if (bytes > MAX_LIST_BYTES) return finish(true);
				chunks.push(chunk);
			}
			next = parsePage(Buffer.concat(chunks).toString("utf8"), cfg.api, models);
			if (!next) return catalogError("INVALID_FORMAT", status);
			if (!next.param) return finish(next.truncated);
			if (models.size === MAX_MODELS || bytes === MAX_LIST_BYTES || typeof next.cursor !== "string" || !next.cursor || seen.has(next.cursor)) return finish(true);
			seen.add(next.cursor);
		} finally {
			socket?.destroy();
		}
	}
	return finish(true);
}

export async function listModels(body, signal) {
	if (typeof body.base !== "string" || (body.api !== undefined && !validApi(body.api))) return catalogError("INVALID_REQUEST");
	const { base, api, key, proxy, insecure, timeout } = body;
	const cfg = readConfig({ base, api, key, proxy, insecure, timeout: timeout ?? 20000 });
	if (!cfg.key || /[\s\\?#]/.test(base.trim()) || !/^https?:\/\/[^/]/i.test(cfg.base) || !URL.canParse(cfg.base)) return catalogError("INVALID_REQUEST");
	const target = new URL(cfg.base);
	if (target.username || target.password) return catalogError("INVALID_REQUEST");
	return catalog({ ...cfg, signal });
}

async function discover(cfg, emit) {
	const checks = [];
	const add = (id, label, status, detail) => {
		const entry = { id, label, status, detail, ms: null };
		checks.push(entry);
		emit({ type: "check", ...entry });
	};
	const failures = [];
	const result = await catalog(cfg, failures);
	cfg.signal?.throwIfAborted();
	const scheme = API_SCHEMES[cfg.api][failures.length ? 1 : 0];
	if (result.ok) {
		const models = result.models.map((item) => item.id);
		add("auth", "鉴权", "ok", "模型目录可访问，调用权限待对话验证");
		add("models", "模型列表", result.truncated ? "warn" : "ok", "能列出 " + models.length + " 个模型" + (result.truncated ? "（列表不完整）" : ""));
		return { ok: true, scheme, models, checks, failures, truncated: result.truncated };
	}
	const { code, status } = result;
	const unsupported = code === "MODEL_LIST_UNSUPPORTED";
	const canRetryDirect = unsupported && Boolean(cfg.model?.trim());
	if (canRetryDirect && cfg.allowDirect === true) {
		add("auth", "鉴权", "warn", "通过实际对话验证调用权限");
		add("models", "模型列表", "skip", "服务商不支持目录，已确认使用手填模型");
		return { ok: false, direct: true, scheme: API_SCHEMES[cfg.api][0], models: [], checks, failures, code };
	}
	const messages = {
		MODEL_LIST_UNSUPPORTED: "此地址不支持模型目录（HTTP " + status + "）",
		MODEL_LIST_EMPTY: "模型目录为空",
		MODEL_LIST_INVALID_FORMAT: "模型目录格式异常",
		MODEL_LIST_LIMIT_EXCEEDED: "模型目录超过读取上限",
		MODEL_LIST_TIMEOUT: "读取模型目录超时",
		MODEL_LIST_NETWORK_ERROR: "连接模型目录失败",
	};
	const diagnosis = messages[code]
		? { level: "bad", title: messages[code], detail: "尚未验证对话权限。", hint: canRetryDirect ? "确认可能产生费用后，可用手填模型进行真实对话检测。" : "请检查地址和服务商的模型目录。" }
		: diagnose({ status, cfg });
	add(unsupported ? "models" : "auth", unsupported ? "模型列表" : "鉴权", "fail", diagnosis.title);
	return { ok: false, scheme: null, models: [], checks, failures, diagnosis, canRetryDirect, code };
}

function bounded(value, min, max, fallback, round = false) {
	const numeric = Number(value);
	if (!Number.isFinite(numeric)) return fallback;
	const adjusted = round ? Math.round(numeric) : numeric;
	return Math.max(min, Math.min(max, adjusted));
}

export function readConfig(body) {
	const trim = value => typeof value === "string" ? value.trim() : "";
	const { api = "openai", key, model, prompt, proxy, base } = body;
	return {
		base: normBase(base), key: trim(key), model: trim(model), api,
		allowDirect: body.allowDirect === true,
		timeout: bounded(body.timeout, 3000, 120000, 30000),
		maxTokens: bounded(body.maxTokens, 16, 4096, 128),
		rounds: bounded(body.rounds, 1, 10, 3, true),
		concurrency: bounded(body.concurrency, 1, 5, 1, true),
		prompt: trim(prompt) || DEFAULT_PROMPT, proxy: trim(proxy), insecure: body.insecure === true,
	};
}

function sampleEvent(sample) {
	const { ok, ttftMs, totalMs, tps, tokens, deltaCount, streamed, text, status, error, phase } = sample;
	return {
		type: "sample", ok, ttftMs: ttftMs ?? null, totalMs: totalMs ?? null,
		tps: tps ?? null, tokens: tokens ?? null, deltaCount: deltaCount ?? 0,
		streamed: streamed ?? false, text: (text ?? "").slice(0, 400),
		status: status ?? 0, error: error ?? null, phase: phase ?? null, where: explainPhase(sample),
	};
}

function selectModel(stages, configured, emit) {
	const { models } = stages.auth;
	const choice = pickModel(configured, models);
	if (!choice.model) {
		const examples = models.slice(0, 3).join(", ");
		stages.auth.diagnosis = {
			level: "bad", title: "没法确定用哪个模型",
			detail: models.length ? `列出来的模型都不是对话模型（${examples}…）。` : "这个地址没有提供模型列表。",
			hint: "在上方「模型名」里手动填一个这个服务商支持的对话模型。",
		};
		return "";
	}
	const notice = modelNotice(choice, models);
	Object.assign(stages, { model: choice.model, modelAuto: choice.auto, modelNotice: notice });
	emit({ type: "model", ...choice, notice });
	if (models.length) emit({ type: "models", models });
	return choice.model;
}

// Only the masked copy is exposed to the panel. The private request config
// stays local to this invocation, including while the benchmark is running.
export async function runProbe(input, emit, signal) {
	const keyMasked = maskKey(input.key);
	const { base, model, api } = input;
	const config = { base: base || "", keyMasked, api, model };
	const stages = {
		cfg: { ...input, key: keyMasked },
		network: { checks: [], ok: false }, auth: { checks: [], ok: false, models: [] },
		sample: null, speed: null,
	};
	const invalid = error => ({ error, config, stages, ok: false });
	if (!base) return invalid("请先填写 API 地址。");
	if (!URL.canParse(base)) return invalid(`地址看不懂：${base}`);
	if (!validApi(api)) return { ok: false, stages, error: "不支持该 API 协议。" };
	if (!["https:", "http:"].includes(new URL(base).protocol)) return invalid("地址必须以 http:// 或 https:// 开头。");

	config.base = normBase(base);
	const cfg = { ...input, signal, base: config.base, timeout: input.timeout ?? 20000 };
	const stop = () => ({ ok: false, stages, config, verdict: buildVerdict(stages) });
	const announce = (stage, title) => emit({ type: "stage", stage, title });
	announce("network", "检查网络");
	stages.network = await probeNetwork(cfg, emit);
	signal?.throwIfAborted();
	if (!stages.network.ok) return stop();

	announce("auth", "检查 Key 和模型");
	const auth = await discover(cfg, emit);
	stages.auth = auth;
	if (!auth.ok && !auth.direct) return { ...stop(), canRetryDirect: auth.canRetryDirect };
	config.model = selectModel(stages, model, emit);
	if (!config.model) return stop();

	announce("probe", "试一次真实对话");
	const sample = await streamCall(cfg, config.model, auth.scheme);
	stages.sample = sample;
	signal?.throwIfAborted();
	if (auth.direct) auth.ok = sample.ok;
	const preview = sampleEvent(sample);
	emit(preview);
	if (!sample.ok) {
		const { status, error, phase, trace } = sample;
		sample.diagnosis = diagnose({ status, errorText: error, phase, trace, cfg, model: config.model });
		return stop();
	}

	const { rounds, concurrency } = cfg;
	announce("speed", `连测 ${rounds} 次看稳定性`);
	stages.speed = await bench(cfg, config.model, auth.scheme);
	signal?.throwIfAborted();
	const metrics = metricsFor(stages.speed);
	emit({ type: "metrics", ...metrics, failures: stages.speed.failures });
	const verdict = buildVerdict(stages);
	const { text, ttftMs, totalMs } = preview;
	return {
		ok: verdict.level !== "bad", stages, verdict, metrics, sample: { text, ttftMs, totalMs },
		config: { ...config, rounds, concurrency, modelAuto: stages.modelAuto },
	};
}
