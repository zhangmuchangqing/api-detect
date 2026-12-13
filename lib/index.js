/**
 * dsh-api-detect — host half: plugin identity, routes and safety glue.
 * The probe engine itself lives in lib/probe-core.js.
 *
 * Serves the API health-check as a small NDJSON stream over one POST route:
 * the browser posts a target (base url / key / model), the host runs the four
 * probe stages and emits one event per check as it happens, so the panel can
 * show live progress instead of a spinner for the whole run.
 *
 * Why raw sockets instead of `fetch`: the headline number this tool exists to
 * produce is time-to-first-token, and `fetch` gives no guarantee about when a
 * chunk actually lands (its reader surfaces whatever the decompressor has
 * flushed). Driving `node:http`/`node:tls` directly means every SSE chunk is
 * timestamped on arrival, and it makes HTTP proxy support a two-line add: open
 * a CONNECT tunnel, then speak plain HTTP over the raw socket.
 *
 * The key is read from the request body, lives only in this function's stack,
 * and is never written to a log line or a response body.
 */

import { createRegistration } from "./registration.js";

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

import { isPairedOrLoopbackAllowed, listModels, readConfig, runProbe } from "./probe-core.js";

// Re-exported for the test suites, which address the engine through the
// plugin entry as they always have.
export { diagnose, estimateTokens, explainPhase, nearestModelName, normBase, pickModel, runProbe } from "./probe-core.js";

// ---------------------------------------------------------------------------
// presets
//
// The provider list lives in lib/client.js and ONLY there — it drives the
// dropdown, so a second copy on the host side could never stay in sync with it.
//
// There used to be one here: 10 entries with hand-written model IDs
// (`claude-sonnet-4-20250514`, `gemini-2.5-flash`, `qwen-plus`, …). Nothing read
// it except a `presets: 10` count on the health route, which contradicted the
// 38 the panel actually shows, and it carried exactly the failure mode the
// client list was rebuilt to avoid: a dated model snapshot that silently rots
// and then sends the user into a 400. Model IDs are the vendor's to change, so
// the only trustworthy source is that endpoint's own /models response.
//
// If you need the list on the host, read it from the client module rather than
// copying it here.
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// routes
// ---------------------------------------------------------------------------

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

function writeJson(res, status, body, headers = {}) {
	res.writeHead(status, { ...JSON_HEADERS, ...headers });
	res.end(JSON.stringify(body));
}

/** Bounded JSON body reader; destroys the request instead of draining overflow. */
async function readJsonBody(req, maxBytes = 64 * 1024) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > maxBytes) {
			req.destroy();
			return null;
		}
		chunks.push(chunk);
	}
	const text = Buffer.concat(chunks).toString("utf8");
	if (text === "") return null;
	try {
		const parsed = JSON.parse(text);
		return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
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
	if (!isPairedOrLoopbackAllowed(ctx, req)) {
		writeJson(res, 403, { error: "forbidden: loopback-only" });
		return;
	}
	if (req.method !== "POST") {
		writeJson(res, 405, { error: `method not allowed: ${req.method}` });
		return;
	}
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

function handleHealth(ctx, req, res) {
	if (!isPairedOrLoopbackAllowed(ctx, req)) {
		writeJson(res, 403, { error: "forbidden: loopback-only" });
		return;
	}
	if (req.method !== "GET") {
		writeJson(res, 405, { error: `method not allowed: ${req.method}` });
		return;
	}
	// No preset count here on purpose. The list lives in the client bundle, and
	// this route used to report a hardcoded 10 from a stale host-side copy that
	// disagreed with the 38 the panel actually offers.
	writeJson(res, 200, { ok: true, plugin: "api-detect" });
}

/**
 * Build the route list for one ctx.
 *
 * ROUTE_LIST must NOT be a module-level constant: its handlers close over
 * `ctx`, which only exists inside apply(). A top-level array would evaluate
 * fine and then throw `ReferenceError: ctx is not defined` on the first
 * request — the kind of bug unit tests on runProbe never see.
 * @param ctx - host plugin context carrying webServer.
 */
function makeRoutes(ctx, registration) {
	return [
		{ kind: "exact", path: ROUTES.probe, handler: (req, res) => handleProbe(ctx, registration, req, res) },
		{ kind: "exact", path: ROUTES.models, handler: (req, res) => handleModels(ctx, req, res) },
		{ kind: "exact", path: ROUTES.health, handler: (req, res) => handleHealth(ctx, req, res) },
		{ kind: "exact", path: ROUTES.registration, handler: (req, res) => handleRegistration(ctx, registration, req, res) },
	];
}

/**
 * Mount the probe routes.
 * @param ctx - host plugin context carrying webServer.
 * @param config - resolved plugin config.
 */
export function apply(ctx, config) {
	if (config?.enabled === false) return;
	ctx.effect(() => {
		const registration = createRegistration(ctx);
		const disposers = makeRoutes(ctx, registration).map((route) => ctx.webServer.register(route));
		return () => {
			registration.dispose();
			for (const dispose of disposers) dispose();
		};
	}, "api-detect: routes");
}
