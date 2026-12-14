/** Cordis plugin entry. Each mount owns its route handlers and registration state. */
import { createRegistration } from "./registration.js";
import { isPairedOrLoopbackAllowed, listModels, readConfig, runProbe } from "./probe-core.js";

/** Route family. The client bundle mirrors these literals. */
export const ROUTES = {
	probe: "/api/dsh-api-detect/probe",
	models: "/api/dsh-api-detect/models",
	health: "/api/dsh-api-detect/health",
	registration: "/api/dsh-api-detect/registration",
};

/** Stable cordis plugin name. */
export const name = "api-detect";

/** Services required before the probe routes can mount. */
export const inject = ["webServer"];

// Re-exported for the test suites, which address the engine through the
// plugin entry as they always have.
export { diagnose, estimateTokens, explainPhase, nearestModelName, normBase, pickModel, runProbe } from "./probe-core.js";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "referrer-policy": "no-referrer", "cache-control": "no-store" };

/** A provider may echo a credential in an error or a URL trace. Redact the
 * entire outbound stream, including those vendor-controlled strings. */
export function redactProbeValue(value, key) {
	if (!key) return value;
	const secrets = new Set([key, encodeURIComponent(key.toWellFormed()), new URLSearchParams({ key }).toString().slice(4)]);
	function redact(item) {
		if (typeof item === "string") {
			for (const secret of secrets) item = item.split(secret).join("[redacted]");
			return item;
		}
		if (Array.isArray(item)) return item.map(redact);
		if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([name, child]) => [name, redact(child)]));
		return item;
	}
	return redact(value);
}

async function handleRegistration(ctx, registration, req, res) {
	if (!isPairedOrLoopbackAllowed(ctx, req)) return writeJson(res, 403, { ok: false, code: "forbidden", state: "failed" });
	if (req.method !== "POST") return writeJson(res, 405, { ok: false, code: "invalid-method", state: "failed" });
	const body = await readJsonBody(req, 8192);
	if (body === null) return writeJson(res, 400, { ok: false, code: "invalid-body", state: "failed" });
	try {
		const outcome = await registration.handle(req, body);
		writeJson(res, outcome.code === "forbidden" ? 403 : 200, outcome);
	} catch {
		// Do not serialize storage/credential exceptions or log their causes.
		writeJson(res, 200, { ok: false, code: "unknown", state: "unknown" });
	}
}

function writeJson(res, status, body) {
	res.writeHead(status, JSON_HEADERS);
	res.end(JSON.stringify(body));
}

// Accept a single JSON object within the route's byte budget. Overflow must
// stop the upload immediately, even when the sender keeps writing.
async function readJsonBody(req, remaining = 65536) {
	const buffers = [];
	for await (const bytes of req) {
		remaining -= bytes.length;
		if (remaining < 0) {
			req.destroy();
			return null;
		}
		buffers.push(bytes);
	}
	try {
		const data = JSON.parse(Buffer.concat(buffers).toString());
		if (data && typeof data === "object" && !Array.isArray(data)) return data;
	} catch {
		// Report malformed input with the route's own error envelope.
	}
	return null;
}

// IncomingMessage.close also fires after a normal body read. The response's
// close event instead tracks a disconnected client while the provider is busy.
function clientSignal(req, res) {
	const controller = new AbortController();
	const abort = () => controller.abort();
	req.once("aborted", abort);
	res.once?.("close", abort);
	if (req.aborted || res.destroyed) abort();
	return controller.signal;
}

async function handleModels(ctx, req, res) {
	const reject = (status) => writeJson(res, status, { ok: false, code: "MODEL_LIST_INVALID_REQUEST", status, canRetry: false });
	if (!isPairedOrLoopbackAllowed(ctx, req)) return reject(403);
	if (req.method !== "POST") return reject(405);
	const signal = clientSignal(req, res);
	const body = await readJsonBody(req).catch(() => null);
	if (signal.aborted) return;
	if (!body) return reject(400);
	try {
		const result = await listModels(body, signal);
		if (signal.aborted) return;
		const key = typeof body.key === "string" ? body.key.trim() : "";
		writeJson(res, result.code === "MODEL_LIST_INVALID_REQUEST" ? 400 : 200, redactProbeValue(result, key));
	} catch {
		if (!signal.aborted) reject(400);
	}
}

/**
 * POST /probe → NDJSON. One event per line, so the panel fills in live; the
 * final `result` event carries the same payload `runProbe` returned, which
 * makes the panel correct even if it only ever rendered the last line.
 */
async function handleProbe(ctx, registration, req, res) {
	const signal = clientSignal(req, res);
	const body = await readJsonBody(req).catch(() => null);
	if (signal.aborted) return;
	if (body === null) {
		writeJson(res, 400, { error: "invalid JSON body" });
		return;
	}
	const cfg = readConfig(body);
	const snapshot = { ...cfg };
	const target = await registration.begin(req);
	if (signal.aborted) return;

	res.writeHead(200, {
		"content-type": "application/x-ndjson; charset=utf-8",
		"cache-control": "no-store",
		"x-accel-buffering": "no",
		"referrer-policy": "no-referrer",
	});
	let closed = false;
	const emit = (event) => {
		if (closed || signal.aborted) return;
		try {
			res.write(JSON.stringify(redactProbeValue(event, cfg.key)) + "\n");
		} catch {
			closed = true;
		}
	};

	try {
		const result = await runProbe(cfg, emit, signal);
		if (signal.aborted) return;
		result.registration = await registration.issue(req, snapshot, result, target);
		emit({ type: "result", result });
	} catch {
		if (signal.aborted) return;
		// Provider errors may echo request headers or query credentials.
		ctx.logger?.warn?.("[api-detect] probe failed");
		emit({ type: "result", result: { ok: false, error: "Probe failed; run the check again.", stages: {} } });
	}
	if (!closed && !signal.aborted) res.end();
}

// Health and probe share an error envelope. Models and registration keep
// their own protocol-specific error codes and access checks.
function checked(ctx, method, handler) {
	return (req, res) => {
		if (!isPairedOrLoopbackAllowed(ctx, req)) return writeJson(res, 403, { error: "forbidden: loopback-only" });
		if (method !== req.method) return writeJson(res, 405, { error: `method not allowed: ${req.method}` });
		return handler(req, res);
	};
}

function makeRoutes(ctx, registration) {
	const handlers = {
		probe: checked(ctx, "POST", (req, res) => handleProbe(ctx, registration, req, res)),
		models: (req, res) => handleModels(ctx, req, res),
		health: checked(ctx, "GET", (_req, res) => writeJson(res, 200, { ok: true, plugin: name })),
		registration: (req, res) => handleRegistration(ctx, registration, req, res),
	};
	return Object.entries(handlers).map(([key, handler]) => ({ path: ROUTES[key], handler, kind: "exact" }));
}

export function apply(ctx, config) {
	if (config?.enabled === false) return;
	ctx.effect(() => {
		const registration = createRegistration(ctx);
		const routes = makeRoutes(ctx, registration);
		const disposeRoutes = routes.map(route => ctx.webServer.register(route));
		return () => {
			registration.dispose();
			for (const release of disposeRoutes) release();
		};
	}, "api-detect: routes");
}
