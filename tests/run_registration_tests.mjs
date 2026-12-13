import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { createRegistration } from "../lib/registration.js";
import { apply, redactProbeValue } from "../lib/index.js";
import { startMockApi, KEY } from "./mock_api.js";

let passed = 0;
async function test(name, run) {
	await run();
	passed++;
	console.log(`PASS ${name}`);
}
const cfg = { base: "https://gateway.example/prefix/v1", key: "secret-original-key", api: "openai", model: "", proxy: "", insecure: false };
const result = { ok: true, stages: { model: "Actual/Model-A", sample: { ok: true }, auth: { scheme: "bearer" } }, metrics: { tpsMedian: null, ttftMedian: 60000 } };
function fixture(overrides = {}) {
	const calls = [];
	const host = {
		authorize: (request) => request?.owner === true,
		capabilities: () => ({ ok: true, available: true, prepare: true, profile: "test-profile", protocols: ["openai-completions"] }),
		prepare: async () => ({ ok: true, suggested: { providerId: "gateway-example", displayName: "" } }),
		unsupported: (c, scheme) => c.proxy ? "unsupported-proxy" : c.insecure ? "unsupported-tls" : scheme !== "bearer" ? "unsupported-auth" : undefined,
		create: async (item) => { calls.push({ action: "create", ...item }); return { ok: true, state: "saved", providerId: item.providerId, modelId: item.modelId, profile: item.profile, operationId: item.operationId }; },
		append: async (item) => { calls.push({ action: "append", ...item }); return { ok: true, state: "saved", providerId: item.providerId, modelId: item.modelId, profile: item.profile, operationId: item.operationId }; },
		prepareAppend: async () => ({ ok: true, candidates: [] }),
		status: async () => ({ ok: true, state: "saved" }),
		refresh: async () => ({ ok: true, state: "saved" }),
		...overrides,
	};
	let time = 1000;
	const vault = createRegistration({}, { host, now: () => time });
	const request = { owner: true };
	return { calls, host, vault, request, advance: (ms) => { time += ms; }, close: () => vault.dispose(), issue: (c = cfg, r = result, start) => vault.issue(request, c, r, start) };
}
const createBody = (token, overrides = {}) => ({ action: "create", token, operationId: randomUUID(), providerId: "company-gateway", displayName: " 公司网关 ", ...overrides });

await test("prepare exposes only successful snapshot facts, ignores client fields and never consumes the token", async () => {
	const prepared = [];
	const f = fixture({ prepare: async (item) => { prepared.push(structuredClone(item)); return { ok: true, suggested: { providerId: "gateway-example", displayName: "" } }; } });
	try {
		const issued = await f.issue();
		const body = { action: "prepare", token: issued.token, baseURL: "https://evil.example", protocol: "bad", key: "fake-key", modelId: "fake-model", profile: "wrong", providerId: "fake", displayName: "Fake" };
		const expected = { ok: true, mode: "create-provider", snapshot: { profile: issued.profile, baseURL: issued.baseURL, protocol: issued.protocol, modelId: issued.modelId },
			suggested: { providerId: "gateway-example", displayName: "" }, requiredFields: ["providerId", "displayName"], expiresAt: issued.expiresAt };
		assert.deepEqual(await f.vault.handle(f.request, body), expected);
		assert.deepEqual(await f.vault.handle(f.request, body), expected);
		assert.deepEqual(prepared, [expected.snapshot, expected.snapshot]);
		assert.equal(f.calls.length, 0);
		assert(!JSON.stringify(expected).includes(cfg.key));
		assert.equal((await f.vault.handle(f.request, createBody(issued.token))).state, "saved");
		assert.equal(f.calls[0].key, cfg.key);
	} finally { f.close(); }
});
await test("prepare rejects absent, failed, expired, invalidated and wrong-profile snapshots", async () => {
	const f = fixture();
	try {
		for (const token of [undefined, "missing", "", {}, 12]) assert.equal((await f.vault.handle(f.request, { action: "prepare", token })).code, "expired");
		const bad = await f.issue(cfg, { ...result, ok: false });
		assert.equal((await f.vault.handle(f.request, { action: "prepare", token: bad.token })).code, "expired");
		const invalidated = await f.issue();
		await f.vault.handle(f.request, { action: "invalidate", token: invalidated.token });
		assert.equal((await f.vault.handle(f.request, { action: "prepare", token: invalidated.token })).code, "expired");
		const expired = await f.issue(); f.advance(15 * 60 * 1000);
		assert.equal((await f.vault.handle(f.request, { action: "prepare", token: expired.token })).code, "expired");
		const changed = await f.issue();
		f.host.capabilities = () => ({ ok: true, prepare: true, profile: "another" });
		assert.equal((await f.vault.handle(f.request, { action: "prepare", token: changed.token })).code, "profile-changed");
		assert.equal(f.calls.length, 0);
	} finally { f.close(); }
});
await test("prepare reports unsupported hosts and sanitized preparation failures without consuming ready snapshots", async () => {
	const f = fixture();
	try {
		const { token } = await f.issue();
		const capabilities = f.host.capabilities;
		f.host.capabilities = () => ({ ...capabilities(), prepare: undefined });
		assert.equal((await f.vault.handle(f.request, { action: "prepare", token })).code, "host-unsupported");
		f.host.capabilities = capabilities;
		f.host.prepare = async () => { throw Error(cfg.key); };
		assert.deepEqual(await f.vault.handle(f.request, { action: "prepare", token }), { ok: false, state: "failed", code: "host-unsupported" });
		f.host.prepare = async () => ({ ok: false, code: "host-unsupported" });
		assert.equal((await f.vault.handle(f.request, { action: "prepare", token })).code, "host-unsupported");
		assert.equal((await f.vault.handle(f.request, createBody(token))).state, "saved");
	} finally { f.close(); }
});
await test("prepare never succeeds after async invalidation, expiry, profile change or permission loss", async () => {
	for (const change of ["invalidate", "expire", "profile", "permission"]) {
		let entered, finish;
		const entering = new Promise((resolve) => { entered = resolve; });
		const wait = new Promise((resolve) => { finish = resolve; });
		const f = fixture({ prepare: async () => { entered(); await wait; return { ok: true, suggested: { providerId: "gateway-example" } }; } });
		try {
			const { token } = await f.issue();
			const pending = f.vault.handle(f.request, { action: "prepare", token });
			await entering;
			if (change === "invalidate") await f.vault.handle(f.request, { action: "invalidate", token });
			if (change === "expire") f.advance(15 * 60 * 1000);
			if (change === "profile") f.host.capabilities = () => ({ ok: true, prepare: true, profile: "another" });
			if (change === "permission") f.request.owner = false;
			finish();
			assert.equal((await pending).code, change === "profile" ? "profile-changed" : change === "permission" ? "forbidden" : "expired");
			assert.equal(f.calls.length, 0);
		} finally { finish(); f.close(); }
	}
});
await test("prepare rechecks vault identity and expiry after its final asynchronous authorization", async () => {
	for (const change of ["invalidate", "expire", "profile"]) {
		let entered, finish, checks = 0;
		const entering = new Promise((resolve) => { entered = resolve; });
		const waiting = new Promise((resolve) => { finish = resolve; });
		const f = fixture();
		try {
			const { token } = await f.issue();
			f.host.authorize = async () => { if (++checks === 2) { entered(); await waiting; } return true; };
			const pending = f.vault.handle(f.request, { action: "prepare", token });
			await entering;
			if (change === "invalidate") await f.vault.handle(f.request, { action: "invalidate", token });
			else if (change === "profile") f.host.capabilities = () => ({ ok: true, prepare: true, profile: "another" });
			else f.advance(15 * 60 * 1000);
			finish(); assert.equal((await pending).code, change === "profile" ? "profile-changed" : "expired");
		} finally { finish(); f.close(); }
	}
});
await test("prepare refuses pending, saved and unknown snapshots, including a create racing preparation", async () => {
	for (const state of ["pending", "saved", "unknown"]) {
		let finish;
		const f = fixture({ create: async () => state === "pending" ? new Promise((resolve) => { finish = () => resolve({ ok: true, state: "saved" }); }) : ({ ok: state === "saved", state }) });
		try {
			const { token } = await f.issue();
			const created = f.vault.handle(f.request, createBody(token));
			if (state === "pending") await new Promise((resolve) => setImmediate(resolve)); else await created;
			assert.equal((await f.vault.handle(f.request, { action: "prepare", token })).code, "busy");
			finish?.(); await created;
		} finally { finish?.(); f.close(); }
	}
	let entered, finish;
	const entering = new Promise((resolve) => { entered = resolve; });
	const waiting = new Promise((resolve) => { finish = resolve; });
	const f = fixture({ prepare: async () => { entered(); await waiting; return { ok: true, suggested: { providerId: "gateway-example" } }; } });
	try {
		const { token } = await f.issue();
		const preparing = f.vault.handle(f.request, { action: "prepare", token });
		await entering;
		assert.equal((await f.vault.handle(f.request, createBody(token))).state, "saved");
		finish(); assert.equal((await preparing).code, "busy");
	} finally { finish(); f.close(); }
});

await test("prepare returns sanitized append candidates and already-present without exposing credentials", async () => {
	const seen = [];
	const candidates = [
		{ providerId: "existing-one", displayName: " Existing one ", modelPresent: false, apiKeyEnv: "PRIVATE_REF" },
		{ providerId: "existing-two", displayName: "Existing two", modelPresent: false },
	];
	const f = fixture({
		capabilities: () => ({ ok: true, available: true, prepare: true, append: true, profile: "test-profile", protocols: ["openai-completions"] }),
		prepareAppend: async (item) => { seen.push(structuredClone(item)); return { ok: true, candidates }; },
	});
	try {
		const issued = await f.issue();
		const out = await f.vault.handle(f.request, { action: "prepare", token: issued.token, key: "forged", baseURL: "https://evil.test" });
		assert.equal(out.mode, "append-provider");
		assert.deepEqual(out.candidates, [{ providerId: "existing-one", displayName: "Existing one", modelPresent: false }, { providerId: "existing-two", displayName: "Existing two", modelPresent: false }]);
		assert.deepEqual(out.requiredFields, ["providerId"]);
		assert(!JSON.stringify(out).includes(cfg.key)); assert(!JSON.stringify(out).includes("PRIVATE_REF"));
		assert.equal(seen[0].key, cfg.key); assert.equal(seen[0].scheme, "bearer");
		candidates[0].modelPresent = true;
		const duplicate = await f.vault.handle(f.request, { action: "prepare", token: issued.token });
		assert.equal(duplicate.mode, "already-present"); assert.deepEqual(duplicate.requiredFields, []);
		assert.equal(f.calls.length, 0);
	} finally { f.close(); }
});

await test("append uses only the verified snapshot and target id, never client connection or display fields", async () => {
	const f = fixture({ capabilities: () => ({ ok: true, available: true, prepare: true, append: true, profile: "test-profile", protocols: ["openai-completions"] }) });
	try {
		const issued = await f.issue();
		const operationId = randomUUID();
		const out = await f.vault.handle(f.request, { action: "append", token: issued.token, operationId, providerId: "existing-one",
			displayName: "Forged name", baseURL: "https://evil.test", protocol: "bad", modelId: "untested", key: "forged", profile: "wrong" });
		assert.equal(out.state, "saved"); assert.equal(f.calls.length, 1);
		assert.equal(f.calls[0].action, "append"); assert.equal(f.calls[0].providerId, "existing-one");
		assert.equal(f.calls[0].key, cfg.key); assert.equal(f.calls[0].baseURL, cfg.base); assert.equal(f.calls[0].modelId, result.stages.model);
		assert.equal(Object.hasOwn(f.calls[0], "displayName"), false); assert(!JSON.stringify(out).includes(cfg.key));
	} finally { f.close(); }
});

await test("append retries stay single flight and reject a different target or second operation", async () => {
	let release, writes = 0;
	const f = fixture({
		capabilities: () => ({ ok: true, available: true, prepare: true, append: true, profile: "test-profile", protocols: ["openai-completions"] }),
		append: (item) => { writes++; return new Promise((resolve) => { release = () => resolve({ ok: true, state: "saved", providerId: item.providerId, modelId: item.modelId, operationId: item.operationId }); }); },
	});
	try {
		const { token } = await f.issue(); const operationId = randomUUID();
		const body = { action: "append", token, operationId, providerId: "existing-one" };
		const first = f.vault.handle(f.request, body); await new Promise((resolve) => setImmediate(resolve));
		assert.equal((await f.vault.handle(f.request, body)).state, "pending");
		assert.equal((await f.vault.handle(f.request, { ...body, providerId: "other" })).code, "busy");
		release(); assert.equal((await first).state, "saved");
		assert.equal((await f.vault.handle(f.request, body)).state, "saved");
		assert.equal((await f.vault.handle(f.request, { ...body, operationId: randomUUID() })).code, "busy");
		assert.equal((await f.vault.handle(f.request, { ...body, action: "status" })).state, "saved");
		assert.equal(writes, 1);
	} finally { release?.(); f.close(); }
});

await test("append requires host capability and owner authorization", async () => {
	const f = fixture();
	try {
		const { token } = await f.issue(); const body = { action: "append", token, operationId: randomUUID(), providerId: "existing-one" };
		assert.equal((await f.vault.handle(f.request, body)).code, "host-unsupported");
		f.host.capabilities = () => ({ ok: true, available: true, append: true, profile: "test-profile", protocols: ["openai-completions"] });
		assert.equal((await f.vault.handle({ owner: false }, body)).code, "forbidden");
		assert.equal(f.calls.length, 0);
	} finally { f.close(); }
});

await test("complete sample and final usability required; slow or null speed remains eligible", async () => {
	const f = fixture();
	try {
		for (const r of [null, { ok: true }, { ...result, ok: false }, { ...result, stages: { ...result.stages, sample: { ok: false } } }, { ...result, stages: { ...result.stages, model: "" } }]) {
			assert.equal((await f.issue(cfg, r)).code, "invalid-result");
		}
		assert.ok((await f.issue()).token);
	} finally { f.close(); }
});
await test("create uses normalized snapshot and selected model, ignoring client connection/key/model fields", async () => {
	const f = fixture();
	try {
		const summary = await f.issue();
		assert.equal(summary.modelId, "Actual/Model-A");
		assert.equal(summary.baseURL, cfg.base);
		assert.ok(!JSON.stringify(summary).includes(cfg.key));
		const out = await f.vault.handle(f.request, createBody(summary.token, { key: "masked****", baseURL: "https://evil.example", modelId: "not-tested", profile: "another" }));
		assert.equal(out.state, "saved");
		assert.equal(f.calls.length, 1);
		assert.equal(f.calls[0].key, cfg.key);
		assert.equal(f.calls[0].modelId, "Actual/Model-A");
		assert.equal(f.calls[0].profile, "test-profile");
		assert.equal(f.calls[0].baseURL, cfg.base);
		assert.equal(f.calls[0].displayName, "公司网关");
		assert.ok(!JSON.stringify(out).includes(cfg.key));
	} finally { f.close(); }
});
await test("permission checked independently of token possession on every operation", async () => {
	const f = fixture();
	try {
		const summary = await f.issue();
		for (const action of ["capabilities", "prepare", "create", "status", "refresh", "invalidate"]) assert.equal((await f.vault.handle({ owner: false }, { ...createBody(summary.token), action })).code, "forbidden");
		assert.equal(f.calls.length, 0);
	} finally { f.close(); }
});
await test("profile change during probe or after it blocks saving", async () => {
	const f = fixture();
	try {
		assert.equal((await f.issue(cfg, result, { ok: true, profile: "old" })).code, "profile-changed");
		const start = await f.vault.begin(f.request);
		const summary = await f.issue(cfg, result, start);
		f.host.capabilities = () => ({ ...start, profile: "new-profile" });
		assert.equal((await f.vault.handle(f.request, createBody(summary.token))).code, "profile-changed");
		assert.equal(f.calls.length, 0);
	} finally { f.close(); }
});
await test("cancel/invalidation and expiry never create or save credentials", async () => {
	const f = fixture();
	try {
		const summary = await f.issue();
		await f.vault.handle(f.request, { action: "invalidate", token: summary.token });
		assert.equal((await f.vault.handle(f.request, createBody(summary.token))).code, "expired");
		const expiring = await f.issue();
		f.advance(15 * 60 * 1000 + 1);
		assert.equal((await f.vault.handle(f.request, createBody(expiring.token))).code, "expired");
		assert.equal(f.calls.length, 0);
	} finally { f.close(); }
});
await test("unsupported connection/authentication conditions explain why no token was issued", async () => {
	const f = fixture();
	try {
		assert.equal((await f.issue({ ...cfg, proxy: "http://proxy.example" })).code, "unsupported-proxy");
		assert.equal((await f.issue({ ...cfg, insecure: true })).code, "unsupported-tls");
		assert.equal((await f.issue(cfg, { ...result, stages: { ...result.stages, auth: { scheme: "query" } } })).code, "unsupported-auth");
		assert.equal(f.calls.length, 0);
	} finally { f.close(); }
});
await test("invalid names leave verified token available for a corrected two-field draft", async () => {
	const f = fixture();
	try {
		const { token } = await f.issue();
		assert.equal((await f.vault.handle(f.request, createBody(token, { providerId: "../bad" }))).code, "invalid-id");
		assert.equal((await f.vault.handle(f.request, createBody(token, { displayName: "  " }))).code, "invalid-name");
		assert.equal((await f.vault.handle(f.request, createBody(token))).state, "saved");
		assert.equal(f.calls.length, 1);
	} finally { f.close(); }
});
await test("double click, retry, and close after submit cannot duplicate or claim cancellation", async () => {
	let finish;
	let writes = 0;
	const f = fixture({ create: (item) => { writes++; return new Promise((resolve) => { finish = () => resolve({ ok: true, state: "saved", operationId: item.operationId }); }); } });
	try {
		const { token } = await f.issue();
		const body = createBody(token);
		const first = f.vault.handle(f.request, body);
		await new Promise((resolve) => setImmediate(resolve));
		assert.equal((await f.vault.handle(f.request, body)).state, "pending");
		assert.equal((await f.vault.handle(f.request, { action: "invalidate", token })).state, "pending");
		finish();
		assert.equal((await first).state, "saved");
		assert.equal((await f.vault.handle(f.request, body)).state, "saved");
		assert.equal((await f.vault.handle(f.request, { ...body, operationId: randomUUID() })).code, "busy");
		assert.equal(writes, 1);
	} finally { f.close(); }
});
await test("unknown save outcome is queried without a second create and raw key is cleared", async () => {
	let itemSeen;
	let creates = 0;
	let queries = 0;
	const f = fixture({ create: async (item) => { itemSeen = item; creates++; throw Error("credential=secret-original-key"); }, status: async () => { queries++; return { ok: true, state: "saved" }; } });
	try {
		const { token } = await f.issue();
		const body = createBody(token);
		assert.equal((await f.vault.handle(f.request, body)).state, "unknown");
		assert.equal(itemSeen.key, "");
		assert.equal((await f.vault.handle(f.request, { ...body, action: "status" })).state, "saved");
		assert.equal((await f.vault.handle(f.request, body)).state, "saved");
		assert.equal(creates, 1);
		assert.equal(queries, 1);
	} finally { f.close(); }
});
await test("catalog failure retries refresh only", async () => {
	let refreshes = 0;
	const f = fixture({ create: async () => { f.calls.push("write"); return { ok: true, state: "refresh-failed", code: "refresh-failed" }; }, refresh: async () => { refreshes++; return { ok: true, state: "saved" }; } });
	try {
		const { token } = await f.issue();
		const body = createBody(token);
		assert.equal((await f.vault.handle(f.request, body)).state, "refresh-failed");
		assert.equal((await f.vault.handle(f.request, { ...body, action: "refresh" })).state, "saved");
		assert.equal(f.calls.length, 1);
		assert.equal(refreshes, 1);
	} finally { f.close(); }
});
await test("pre-write name conflict keeps the probe valid; old receipts cannot create after renaming", async () => {
	let creates = 0;
	const f = fixture({ create: async (item) => {
		creates++;
		return item.providerId === "taken" ? { ok: false, state: "failed", code: "provider-conflict" }
			: { ok: true, state: "saved", providerId: item.providerId, modelId: item.modelId };
	} });
	try {
		const { token } = await f.issue();
		const first = createBody(token, { providerId: "taken" });
		assert.equal((await f.vault.handle(f.request, first)).code, "provider-conflict");
		const corrected = createBody(token, { providerId: "available", displayName: "新名称" });
		assert.equal((await f.vault.handle(f.request, corrected)).state, "saved");
		assert.equal((await f.vault.handle(f.request, first)).code, "provider-conflict");
		assert.equal((await f.vault.handle(f.request, { ...first, action: "status" })).code, "provider-conflict");
		assert.equal(creates, 2);
	} finally { f.close(); }
});
await test("vendor-controlled report/error strings redact raw and URL-encoded key recursively", () => {
	const key = "secret/key+value";
	const clean = redactProbeValue({ sample: key, error: [{ trace: `?key=${encodeURIComponent(key)}`, message: key }], number: 123 }, key);
	assert.ok(!JSON.stringify(clean).includes(key));
	assert.ok(!JSON.stringify(clean).includes(encodeURIComponent(key)));
	assert.equal(clean.number, 123);
});

function req(body, overrides = {}) {
	const request = Readable.from([Buffer.from(JSON.stringify(body))]);
	request.method = overrides.method ?? "POST";
	request.headers = { host: "127.0.0.1:12345", ...(overrides.headers ?? {}) };
	request.socket = { remoteAddress: overrides.remoteAddress ?? "127.0.0.1" };
	return request;
}
function res() { return { chunks: [], writeHead(code, headers) { this.code = code; this.headers = headers; }, write(c) { this.chunks.push(String(c)); }, end(c) { if (c) this.chunks.push(String(c)); } }; }
await test("real registered routes retain old-host probing and fail closed for unavailable write admission", async () => {
	const routes = [];
	const dispose = [];
	apply({ effect: (fn) => dispose.push(fn()), webServer: { register: (route) => { routes.push(route); return () => {}; } } }, {});
	const mock = await startMockApi(0);
	try {
		const registration = routes.find((r) => r.path.endsWith("/registration")).handler;
		for (const overrides of [{ remoteAddress: "10.0.0.1" }, { headers: { origin: "http://evil.example" } }, { headers: { "sec-fetch-site": "cross-site" } }]) {
			const response = res();
			await registration(req({ action: "capabilities" }, overrides), response);
			assert.equal(response.code, 403);
			assert.equal(JSON.parse(response.chunks.join("")).code, "forbidden");
		}
		const unavailable = res();
		await registration(req({ action: "capabilities" }), unavailable);
		assert.equal(JSON.parse(unavailable.chunks.join("")).code, "host-unsupported");
		const response = res();
		await routes.find((r) => r.path.endsWith("/probe")).handler(req({ base: mock.base, key: KEY, rounds: 1 }), response);
		const events = response.chunks.join("").trim().split("\n").map(JSON.parse);
		assert.equal(events.at(-1).result.ok, true);
		assert.equal(events.at(-1).result.registration.code, "host-unsupported");
		assert.ok(!response.chunks.join("").includes(KEY));
	} finally { await mock.close(); for (const close of dispose) close?.(); }
});
console.log(`全部通过：${passed} 项`);
