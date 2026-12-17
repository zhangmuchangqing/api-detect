import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

const source = fs.readFileSync(new URL("../lib/client.js", import.meta.url), "utf8");
const iconSource = fs.readFileSync(new URL("../icon.svg", import.meta.url), "utf8");
const cap = () => ({ ok: true, available: true, profile: "test-profile", protocols: ["openai-completions"] });
const result = () => ({ ok: true, stages: { sample: { ok: true } }, verdict: { level: "good", headline: "OK" }, registration: {
	token: "server-snapshot-token", profile: "test-profile", baseURL: "https://example.test/v1", protocol: "openai-completions", modelId: "verified-model", expiresAt: Date.now() + 60000,
} });
const jsonResponse = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
let cases = 0;

// Exercise the actual registered Panel and its handlers. This tiny hook driver
// provides no DOM/browser layout; label attributes, focus refs and keyboard
// handlers are inspected, while request sequencing and state transitions run.
function harness(options = {}) {
	let spec, Panel, tree, panelInject = {}, cursor = 0, hookState = [], effects = [], dictionaries;
	const calls = [], persisted = [], listeners = {}, intervals = new Map(), timers = new Map();
	let timerId = 0, focused = null, navigationDispose;
	const react = {
		createElement(type, props, ...children) { return { type, props: { ...props, children: children.flat(Infinity) }, children: children.flat(Infinity) }; },
		useState(initial) { const i = cursor++; if (!(i in hookState)) hookState[i] = typeof initial === "function" ? initial() : initial; return [hookState[i], (value) => { hookState[i] = typeof value === "function" ? value(hookState[i]) : value; }]; },
		useRef(initial) { const i = cursor++; return hookState[i] ||= { current: initial }; },
		useMemo(fn) { cursor++; return fn(); }, useCallback(fn) { cursor++; return fn; },
		useEffect(fn, deps) { const i = cursor++, old = hookState[i]; if (!old || deps.some((v, j) => v !== old.deps[j])) { hookState[i] = { deps, cleanup: old?.cleanup }; effects.push(() => { old?.cleanup?.(); hookState[i].cleanup = fn(); }); } },
	};
	const sandbox = {
		window: { confirm: options.confirm ?? (() => true), crypto: options.crypto ?? webcrypto, __ModuleLoader__: { load(value) { spec = value; } }, addEventListener(name, fn) { listeners[name] = fn; }, removeEventListener(name) { delete listeners[name]; } },
		console, URL, AbortController, TextDecoder, Uint8Array,
		localStorage: { getItem: () => null, setItem: (key, value) => persisted.push([key, value]) },
		setInterval: (fn) => { const id = ++timerId; intervals.set(id, fn); return id; }, clearInterval: (id) => intervals.delete(id),
		setTimeout: (fn, delay) => { const id = ++timerId; timers.set(id, { fn, delay }); return id; }, clearTimeout: (id) => timers.delete(id),
		async fetch(url, init) {
			const body = JSON.parse(init.body); calls.push({ url, body, signal: init.signal });
			if (url.endsWith("/models")) return options.models(body);
			if (url.endsWith("/probe")) {
				if (options.response) return options.response;
				const data = options.probe ? await options.probe(body) : result();
				return { ok: true, body: null, text: async () => [...(options.events ?? []), { type: "result", result: data }].map((event) => JSON.stringify(event) + "\n").join("") };
			}
			assert.equal(url, "api/dsh-api-detect/registration");
			if (options.request) { const custom = await options.request(body); if (custom !== undefined) return custom; }
			if (body.action === "capabilities") return jsonResponse(options.cap ? options.cap() : cap());
			if (body.action === "invalidate") return jsonResponse({ ok: true });
			return jsonResponse({ ok: true, state: "saved", providerId: body.providerId || "api-detect", modelId: "verified-model", profile: "test-profile", operationId: body.operationId });
		},
	};
	vm.createContext(sandbox); vm.runInContext(source, sandbox);
	const mod = spec.factory((name) => { assert.equal(name, "react"); return react; });
	mod.apply({ locale: { register(_ns, dict) { dictionaries = dict; }, bind: () => (key) => options.lang === "en" ? dictionaries.en[key] || key : key },
		inject: (names, fn) => {
			if (names[0] === "settingsNavigation" && options.settingsNavigation) {
				navigationDispose = fn({ settingsNavigation: options.settingsNavigation });
				return navigationDispose;
			}
			if (names.join() === "remote,remote.pluginManager" && options.manager) return fn({ remote: { pluginManager: options.manager } });
			if (names[0] === "pluginNavigation" && options.navigation) return fn({ pluginNavigation: options.navigation });
		},
		effect: (fn) => fn(), slots: { inject: (_seat, fn) => fn(), register: (opts, component) => { if (opts.name === "main") { Panel = component; panelInject = opts.inject?.() ?? {}; } return () => {}; } } });
	function expand(node) {
		if (node == null || typeof node !== "object") return node;
		if (typeof node.type === "function") return expand(node.type(node.props));
		if (node.props.ref) node.props.ref.current = { focus() { focused = node.props.id || "add"; } };
		node.children = node.children.map(expand); return node;
	}
	function render() { cursor = 0; tree = expand(Panel(panelInject)); const pending = effects; effects = []; for (const fn of pending) fn(); return tree; }
	function nodes(node = tree) { return node && typeof node === "object" ? [node, ...node.children.flatMap((child) => child == null ? [] : nodes(child))] : []; }
	const text = (node) => node == null ? "" : typeof node === "object" ? node.children.map(text).join("") : String(node);
	function button(label) { const value = nodes().find((n) => n.type === "button" && text(n) === label); assert.ok(value, `button ${label}`); return value; }
	function field(name) { const label = nodes().find((n) => n.type === "label" && text(n).startsWith(name)); assert.ok(label, `field ${name}`); if (label.props.htmlFor) return input(label.props.htmlFor); return nodes(label).find((n) => ["input", "select"].includes(n.type)); }
	async function flush() { for (let i = 0; i < 18; i++) await Promise.resolve(); render(); }
	function change(input, value) { input.props.onChange({ target: { value, checked: value } }); render(); }
	async function ready() { await flush(); change(field("API 地址"), "https://example.test/v1"); change(field("API Key"), "raw-secret-key"); await button("开始检测").props.onClick(); render(); }
	async function open() { await button("添加到模型").props.onClick(); render(); }
	// Save/recovery cases exercise submission with explicit user input. Custom
	// connections intentionally have no display-name default, even on old hosts.
	async function submit() {
		if (!input("dshap-registration-id").props.value) change(input("dshap-registration-id"), "test-provider");
		if (!input("dshap-registration-name").props.value) change(input("dshap-registration-name"), "Test provider");
		await confirmation().props.onSubmit({ preventDefault() {} }); render();
	}
	function input(id) { return nodes().find((n) => n.props.id === id); }
	function confirmation() { return nodes().find((n) => n.type === "form"); }
	function unmount() { for (const hook of hookState) hook?.cleanup?.(); hookState = []; effects = []; }
	render();
	return { calls, persisted, intervals, timers, listeners, sandbox, nodes, button, field, change, ready, open, submit, render, flush, text: () => text(tree), confirmation, unmount,
		disposeNavigation: () => { navigationDispose?.(); render(); }, input, focused: () => focused };
}
async function test(name, fn) { await fn(); cases++; console.log(`PASS ${name}`); }

// Unlike the legacy save fixture above, this host returns a fresh opaque token
// for the actual tested connection, so path/protocol/profile/model changes are
// observed through public probe and registration handlers rather than hook state.
function registrationHarness(options = {}) {
	const state = { profile: "test-profile", suggestion: "suggested-provider" };
	const snapshots = new Map(); let serial = 0;
	const h = harness({
		cap: () => ({ ...cap(), prepare: true, protocols: ["openai-completions", "anthropic-messages"], profile: state.profile, ...options.cap }),
		probe: (body) => {
			const data = result();
			data.registration = { ...data.registration, token: `prepared-token-${++serial}`, profile: state.profile,
				baseURL: body.base, protocol: body.api === "anthropic" ? "anthropic-messages" : "openai-completions", modelId: body.model || "verified-model" };
			snapshots.set(data.registration.token, data.registration); return data;
		},
		request: async (body) => {
			if (options.request) { const custom = await options.request(body); if (custom !== undefined) return custom; }
			if (body.action !== "prepare") return;
			const snapshot = snapshots.get(body.token); assert.ok(snapshot, "prepare uses a probe-issued token");
			if (options.prepare) {
				const response = await options.prepare(body, snapshot, state);
				if (response !== undefined) return response;
			}
			return jsonResponse({ ok: true, mode: "create-provider", snapshot, suggested: { providerId: state.suggestion, displayName: "Untrusted suggested name" } });
		},
	});
	return Object.assign(h, { state, snapshots, rerun: async () => { if (!h.field("API Key").props.value) h.change(h.field("API Key"), "raw-secret-key"); await h.button("重新检测").props.onClick(); h.render(); } });
}
function names(h) { return { providerId: h.input("dshap-registration-id")?.props.value, displayName: h.input("dshap-registration-name")?.props.value }; }
function editNames(h, providerId = "manual-provider", displayName = "Manual provider") {
	h.change(h.input("dshap-registration-id"), providerId); h.change(h.input("dshap-registration-name"), displayName);
}
function close(h) { h.button("取消").props.onClick(); h.render(); }

await test("prepare-capable custom connection opens with the host ID suggestion and an empty display name", async () => {
	const h = registrationHarness(); await h.ready(); await h.open();
	assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: "" });
	const prepare = h.calls.find((call) => call.body.action === "prepare");
	assert.deepEqual(prepare.body, { action: "prepare", token: "prepared-token-1", includeModelIds: true });
	assert.ok(h.calls.findIndex((call) => call.url.endsWith("/probe")) < h.calls.indexOf(prepare));
	assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
	assert.ok(!h.text().includes("Untrusted suggested name"));
});
await test("every reopening prepares again and refreshes an unedited suggestion", async () => {
	const h = registrationHarness(); await h.ready(); await h.open(); close(h);
	h.state.suggestion = "next-available-provider"; await h.open();
	assert.deepEqual(names(h), { providerId: "next-available-provider", displayName: "" });
	assert.equal(h.calls.filter((call) => call.body.action === "prepare").length, 2);
	assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
});
await test("blurring the untouched auto-focused ID still permits a fresh prepare suggestion on reopen", async () => {
	const h = registrationHarness(); await h.ready(); await h.open();
	assert.equal(h.focused(), "dshap-registration-id");
	const id = h.input("dshap-registration-id");
	id.props.onBlur({ target: { value: id.props.value } }); h.render(); close(h);
	h.state.suggestion = "fresh-free-provider"; await h.open();
	assert.equal(h.calls.filter((call) => call.body.action === "prepare").length, 2);
	assert.deepEqual(names(h), { providerId: "fresh-free-provider", displayName: "" });
	assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
});
await test("repeated prepare never overwrites either manually edited name, including an intentionally empty name", async () => {
	const h = registrationHarness(); await h.ready(); await h.open(); editNames(h); close(h);
	h.state.suggestion = "different-suggestion"; await h.open();
	assert.deepEqual(names(h), { providerId: "manual-provider", displayName: "Manual provider" });
	h.change(h.input("dshap-registration-id"), ""); h.change(h.input("dshap-registration-name"), ""); close(h); await h.open();
	assert.deepEqual(names(h), { providerId: "", displayName: "" });
	assert.equal(h.calls.filter((call) => call.body.action === "prepare").length, 3);
});
await test("editing only the display name preserves it while a repeated prepare refreshes the untouched ID", async () => {
	const h = registrationHarness(); await h.ready(); await h.open();
	h.change(h.input("dshap-registration-name"), "My custom name"); close(h);
	h.state.suggestion = "new-suggestion"; await h.open();
	assert.deepEqual(names(h), { providerId: "new-suggestion", displayName: "My custom name" });
});
await test("editing only the ID preserves it while the exact preset still supplies an untouched display name", async () => {
	const h = registrationHarness(); await h.ready(); h.change(h.field("API 地址"), "https://api.deepseek.com/v1"); await h.rerun(); await h.open();
	h.change(h.input("dshap-registration-id"), "my-deepseek"); close(h);
	h.state.suggestion = "changed-host-suggestion"; await h.open();
	assert.deepEqual(names(h), { providerId: "my-deepseek", displayName: "DeepSeek 深度求索" });
});
await test("changing only the tested model keeps manual names on the same connection", async () => {
	const h = registrationHarness(); await h.ready(); await h.open(); editNames(h); close(h);
	h.change(h.field("模型名"), "second-model"); await h.rerun(); await h.open();
	assert.deepEqual(names(h), { providerId: "manual-provider", displayName: "Manual provider" });
	assert.ok(h.text().includes("second-model"));
	assert.equal(h.calls.filter((call) => call.body.action === "prepare").length, 2);
	assert.notEqual(h.calls.filter((call) => call.body.action === "prepare")[0].body.token, h.calls.filter((call) => call.body.action === "prepare")[1].body.token);
});
for (const [dimension, field, next] of [["full baseURL path", "API 地址", "https://example.test/another/v1"], ["protocol", "接口协议", "anthropic"]]) {
	await test(`name drafts are isolated by ${dimension} and restored when returning to the original connection`, async () => {
		const h = registrationHarness(); await h.ready(); await h.open(); editNames(h); close(h);
		const original = h.field(field).props.value; h.change(h.field(field), next); await h.rerun(); await h.open();
		assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: "" });
		editNames(h, "second-provider", "Second connection"); close(h);
		h.change(h.field(field), original); await h.rerun(); await h.open();
		assert.deepEqual(names(h), { providerId: "manual-provider", displayName: "Manual provider" });
	});
}
await test("switching profile cannot reuse a previous profile's manual names", async () => {
	const h = registrationHarness(); await h.ready(); await h.open(); editNames(h); close(h);
	h.state.profile = "another-profile"; await h.listeners.focus(); h.render();
	assert.equal(h.button("添加到模型").props.disabled, true);
	await h.rerun(); await h.open();
	assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: "" });
	assert.ok(h.text().includes("another-profile"));
});
await test("changing the API Key clears all connection drafts even after returning to the old key", async () => {
	const h = registrationHarness(); await h.ready(); await h.open(); editNames(h); close(h);
	h.change(h.field("API Key"), "new-secret-key"); await h.rerun(); await h.open();
	assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: "" }); close(h);
	h.change(h.field("API Key"), "raw-secret-key"); await h.rerun(); await h.open();
	assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: "" });
	assert.ok(h.persisted.every(([, value]) => !value.includes("new-secret-key") && !value.includes("raw-secret-key")));
});
for (const [label, baseURL, protocol, expected] of [
	["OpenAI preset", "https://api.deepseek.com/v1", "openai", "DeepSeek 深度求索"],
	["Anthropic preset", "https://api.anthropic.com/v1", "anthropic", "Anthropic 官方"],
	["same host with another path", "https://api.deepseek.com/other/v1", "openai", ""],
	["trailing slash", "https://api.deepseek.com/v1/", "openai", ""],
	["matching address with wrong protocol", "https://api.deepseek.com/v1", "anthropic", ""],
	["lookalike host", "https://api.deepseek.com.example.test/v1", "openai", ""],
]) await test(`display name requires an exact PRESETS address and protocol match: ${label}`, async () => {
	const h = registrationHarness(); await h.ready(); h.change(h.field("API 地址"), baseURL); h.change(h.field("接口协议"), protocol);
	await h.rerun(); await h.open();
	assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: expected });
});
for (const prepare of [undefined, false]) await test(`legacy host with prepare=${String(prepare)} allows manual registration without a prepare request`, async () => {
	const h = registrationHarness({ cap: { prepare } }); await h.ready(); await h.open();
	assert.deepEqual(names(h), { providerId: "", displayName: "" });
	editNames(h, "legacy-provider", "Legacy provider"); await h.confirmation().props.onSubmit({ preventDefault() {} }); h.render();
	assert.equal(h.calls.filter((call) => call.body.action === "prepare").length, 0);
	const create = h.calls.find((call) => call.body.action === "create");
	assert.equal(create.body.providerId, "legacy-provider"); assert.equal(create.body.displayName, "Legacy provider");
	assert.ok(h.text().includes("已添加到模型"));
});
for (const failure of ["host-error", "network-error", "snapshot-mismatch", "wrong-mode"]) await test(`prepare ${failure} cannot open or create and allows an explicit retry`, async () => {
	let attempts = 0;
	const h = registrationHarness({ prepare: (_body, snapshot) => {
		if (++attempts > 1) return;
		if (failure === "host-error") return jsonResponse({ ok: false, code: "provider-conflict" });
		if (failure === "network-error") throw new Error("prepare response lost");
		return jsonResponse({ ok: true, mode: failure === "wrong-mode" ? "update-provider" : "create-provider",
			snapshot: { ...snapshot, ...(failure === "snapshot-mismatch" ? { baseURL: "https://other.test/v1" } : {}) }, suggested: { providerId: "unsafe-suggestion" } });
	} });
	await h.ready(); await h.open();
	assert.equal(h.confirmation(), undefined); assert.equal(h.button("添加到模型").props.disabled, false);
	assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
	assert.ok(!h.text().includes("unsafe-suggestion"));
	const error = failure === "host-error" ? "该服务商 ID 已存在" : failure === "network-error" ? "暂时无法准备添加信息" : "检测结果无法用于添加";
	assert.ok(h.text().includes(error));
	await h.open(); assert.ok(h.confirmation()); assert.equal(attempts, 2);
	assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: "" });
});
await test("prepare timeout opens no confirmation, ignores the late response, and permits a fresh prepare", async () => {
	const gate = deferred(); let attempts = 0;
	const h = registrationHarness({ prepare: () => ++attempts === 1 ? gate.promise : undefined }); await h.ready();
	const pending = h.open(); await h.flush();
	const timeout = [...h.timers.values()].find((timer) => timer.delay === 15000); assert.ok(timeout); timeout.fn();
	await pending; h.render();
	assert.equal(h.confirmation(), undefined); assert.equal(h.button("添加到模型").props.disabled, false);
	assert.ok(h.text().includes("暂时无法准备添加信息"));
	const token = h.calls.find((call) => call.body.action === "prepare").body.token;
	gate.resolve(jsonResponse({ ok: true, mode: "create-provider", snapshot: h.snapshots.get(token), suggested: { providerId: "timed-out-suggestion" } }));
	await h.flush(); assert.equal(h.confirmation(), undefined);
	await h.open(); assert.deepEqual(names(h), { providerId: "suggested-provider", displayName: "" });
	assert.equal(h.calls.filter((call) => call.body.action === "prepare").length, 2);
	assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
});
await test("duplicate add clicks while prepare is pending issue one read-only prepare", async () => {
	const gate = deferred(); const h = registrationHarness({ prepare: () => gate.promise }); await h.ready();
	const click = h.button("添加到模型").props.onClick; const first = click(); const second = click(); await h.flush();
	assert.equal(h.confirmation(), undefined); assert.equal(h.calls.filter((call) => call.body.action === "prepare").length, 1);
	assert.equal(h.button("正在准备添加信息…").props.disabled, true);
	const prepare = h.calls.find((call) => call.body.action === "prepare").body;
	gate.resolve(jsonResponse({ ok: true, mode: "create-provider", snapshot: h.snapshots.get(prepare.token), suggested: { providerId: "prepared-once" } }));
	await Promise.all([first, second]); h.render();
	assert.deepEqual(names(h), { providerId: "prepared-once", displayName: "" });
	assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
});
for (const change of ["model", "key", "profile", "reset", "rerun", "unmount"]) await test(`late prepare response after ${change} cannot reopen a stale confirmation`, async () => {
	const gate = deferred(); let attempts = 0;
	const h = registrationHarness({ prepare: () => ++attempts === 1 ? gate.promise : undefined }); await h.ready();
	const pending = h.open(); await h.flush();
	const token = h.calls.find((call) => call.body.action === "prepare").body.token;
	if (change === "model") h.change(h.field("模型名"), "new-model");
	if (change === "key") h.change(h.field("API Key"), "new-key");
	if (change === "profile") { h.state.profile = "new-profile"; await h.listeners.focus(); h.render(); }
	if (change === "reset") { h.button("清空结果").props.onClick(); h.render(); }
	if (change === "rerun") await h.rerun();
	if (change === "unmount") h.unmount();
	gate.resolve(jsonResponse({ ok: true, mode: "create-provider", snapshot: h.snapshots.get(token), suggested: { providerId: "late-suggestion" } }));
	await pending; h.render();
	assert.equal(h.confirmation(), undefined); assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
	assert.ok(h.calls.some((call) => call.body.action === "invalidate" && call.body.token === token));
	if (change !== "unmount") {
		if (change === "reset") { await h.button("开始检测").props.onClick(); h.render(); }
		else if (change !== "rerun") await h.rerun();
		await h.open(); assert.ok(h.confirmation()); assert.equal(names(h).providerId, "suggested-provider");
	}
});

await test("single safe candidate opens a read-only append confirmation and submits only the target id", async () => {
	const h = registrationHarness({ cap: { append: true }, prepare: (_body, snapshot) => jsonResponse({ ok: true, mode: "append-provider", snapshot,
		candidates: [{ providerId: "existing-one", displayName: "Existing provider", modelPresent: false }], requiredFields: [] }) });
	await h.ready(); await h.open();
	assert.ok(h.text().includes("确认追加到已有服务商"));
	assert.ok(!h.text().includes("保存配置及凭据"));
	assert.ok(h.button("添加到模型").props.title.includes("凭据保持不变"));
	assert.equal(h.input("dshap-registration-id").props.readOnly, true); assert.equal(h.input("dshap-registration-name").props.readOnly, true);
	assert.equal(h.input("dshap-registration-name").props.value, "Existing provider");
	await h.confirmation().props.onSubmit({ preventDefault() {} }); h.render();
	const append = h.calls.find((call) => call.body.action === "append"); assert.ok(append);
	assert.deepEqual(Object.keys(append.body).sort(), ["action", "operationId", "providerId", "token"]);
	assert.equal(append.body.providerId, "existing-one"); assert.equal(h.calls.filter((call) => call.body.action === "create").length, 0);
	assert.ok(h.text().includes("已向服务商 existing-one 追加模型 verified-model")); assert.equal(h.field("API Key").props.value, "");
});

await test("multiple append candidates require an explicit native selection and preserve the selected name", async () => {
	const h = registrationHarness({ cap: { append: true }, prepare: (_body, snapshot) => jsonResponse({ ok: true, mode: "append-provider", snapshot,
		candidates: [{ providerId: "existing-one", displayName: "First", modelPresent: false }, { providerId: "existing-two", displayName: "Second", modelPresent: false }], requiredFields: ["providerId"] }) });
	await h.ready(); await h.open();
	const select = h.input("dshap-registration-id"); assert.equal(select.type, "select"); assert.equal(select.props.children.length, 3);
	assert.deepEqual(Array.from(select.props.children, (option) => option.props.value), ["", "existing-one", "existing-two"]);
	assert.equal(select.props.children[0].props.disabled, true);
	assert.equal(select.props.value, ""); assert.equal(h.input("dshap-registration-name").props.value, "");
	assert.equal(h.button("确认追加").props.disabled, true);
	await h.confirmation().props.onSubmit({ preventDefault() {} }); h.render();
	assert.equal(h.calls.filter((call) => call.body.action === "append").length, 0);
	h.change(select, "existing-two"); assert.equal(h.button("确认追加").props.disabled, false); assert.equal(h.input("dshap-registration-name").props.value, "Second");
	await h.confirmation().props.onSubmit({ preventDefault() {} }); h.render();
	assert.equal(h.calls.find((call) => call.body.action === "append").body.providerId, "existing-two");
	assert.ok(h.text().includes("Second")); assert.ok(h.text().includes("已向服务商 existing-two 追加模型"));
});

await test("a fresh probe clears the previous success receipt before the next confirmation", async () => {
	const h = registrationHarness(); await h.ready(); await h.open(); await h.submit();
	assert.ok(h.text().includes("已添加到模型"));
	h.change(h.field("API Key"), "raw-secret-key"); await h.rerun(); await h.open();
	assert.ok(h.confirmation()); assert.ok(!h.text().includes("已添加到模型"));
});
await test("already-present model shows a no-write result and clears the key without opening confirmation", async () => {
	const h = registrationHarness({ cap: { append: true }, prepare: (_body, snapshot) => jsonResponse({ ok: true, mode: "already-present", snapshot,
		candidates: [{ providerId: "existing-one", displayName: "Existing provider", modelPresent: true }], requiredFields: [] }) });
	await h.ready(); await h.open();
	assert.equal(h.confirmation(), undefined); assert.ok(h.text().includes("已在模型中"));
	assert.ok(!h.text().includes("已添加到模型"));
	assert.ok(h.text().includes("未重复写入")); assert.equal(h.field("API Key").props.value, "");
	assert.equal(h.calls.filter((call) => ["append", "create"].includes(call.body.action)).length, 0);
	assert.ok(h.calls.some((call) => call.body.action === "invalidate"));
});

await test("append modes are rejected when the host did not advertise append capability", async () => {
	const h = registrationHarness({ cap: { append: false }, prepare: (_body, snapshot) => jsonResponse({ ok: true, mode: "append-provider", snapshot,
		candidates: [{ providerId: "existing-one", displayName: "Existing provider", modelPresent: false }] }) });
	await h.ready(); await h.open(); assert.equal(h.confirmation(), undefined);
	assert.ok(h.text().includes("检测结果无法用于添加")); assert.equal(h.calls.filter((call) => call.body.action === "append").length, 0);
});

await test("malformed append candidates cannot open a confirmation", async () => {
	const h = registrationHarness({ cap: { append: true }, prepare: (_body, snapshot) => jsonResponse({ ok: true, mode: "append-provider", snapshot,
		candidates: [{ providerId: "INVALID", displayName: "Bad", modelPresent: false, key: "secret" }] }) });
	await h.ready(); await h.open(); assert.equal(h.confirmation(), undefined);
	assert.ok(h.text().includes("检测结果无法用于添加")); assert.ok(!h.text().includes("secret"));
});

await test("lost append response queries the same operation without appending twice", async () => {
	const h = registrationHarness({ cap: { append: true }, prepare: (_body, snapshot) => jsonResponse({ ok: true, mode: "append-provider", snapshot,
		candidates: [{ providerId: "existing-one", displayName: "Existing provider", modelPresent: false }] }),
		request: (body) => { if (body.action === "append") throw new Error("response lost"); } });
	await h.ready(); await h.open(); await h.confirmation().props.onSubmit({ preventDefault() {} }); h.render();
	const append = h.calls.find((call) => call.body.action === "append").body;
	const status = h.calls.find((call) => call.body.action === "status").body;
	assert.equal(status.operationId, append.operationId); assert.equal(h.calls.filter((call) => call.body.action === "append").length, 1);
	assert.ok(h.text().includes("已添加到模型"));
});

await test("successful check opens a real labelled confirmation with only two editable names and no key", async () => {
	const h = harness(); await h.ready(); assert.equal(h.button("添加到模型").props.disabled, false); await h.open();
	const form = h.confirmation(); assert.ok(form); assert.equal(h.focused(), "dshap-registration-id"); assert.ok(h.button("取消"));
	const inputs = h.nodes(form).filter((n) => n.type === "input"); assert.equal(inputs.length, 2);
	for (const input of inputs) assert.ok(h.nodes(form).some((n) => n.type === "label" && n.props.htmlFor === input.props.id));
	assert.equal(h.input("dshap-registration-id").props.maxLength, undefined);
	assert.equal(h.input("dshap-registration-id").props.pattern, undefined);
	assert.equal(h.input("dshap-registration-name").props.maxLength, undefined);
	assert.ok(!h.text().includes("raw-secret-key")); assert.ok(h.text().includes("verified-model"));
	let stopped = false; form.props.onKeyDown({ key: "Escape", preventDefault() {}, stopPropagation() { stopped = true; } }); h.render();
	assert.equal(h.confirmation(), undefined); assert.equal(stopped, true); assert.equal(h.focused(), "add");
});
await test("create freezes names, uses one secure operation ID, blocks duplicate submits and clears key on save", async () => {
	const gate = deferred(); const h = harness({ request: (body) => body.action === "create" ? gate.promise : undefined });
	await h.ready(); await h.open(); h.change(h.input("dshap-registration-id"), "my-provider"); h.change(h.input("dshap-registration-name"), "My provider");
	const submit = h.confirmation().props.onSubmit; const first = submit({ preventDefault() {} }); const second = submit({ preventDefault() {} });
	await h.flush(); assert.equal(h.calls.filter((c) => c.body.action === "create").length, 1);
	assert.equal(h.nodes().find((n) => n.type === "fieldset").props.disabled, true);
	assert.equal(h.button("关闭").props.disabled, true);
	const create = h.calls.find((c) => c.body.action === "create").body;
	assert.match(create.operationId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
	assert.deepEqual(Object.keys(create).sort(), ["action", "displayName", "operationId", "providerId", "token"]);
	assert.equal(create.providerId, "my-provider"); assert.equal(create.displayName, "My provider");
	gate.resolve(jsonResponse({ ok: true, state: "saved", operationId: create.operationId, providerId: create.providerId, modelId: "verified-model", profile: "test-profile" }));
	await Promise.all([first, second]); h.render(); assert.ok(h.text().includes("已添加到模型")); assert.equal(h.field("API Key").props.value, "");
	assert.ok(h.text().includes("已添加提供商 my-provider 和模型 verified-model")); assert.ok(!h.text().includes(create.operationId));
	assert.ok(h.persisted.every(([, value]) => !value.includes("raw-secret-key")));
});
await test("lost create response automatically queries the same identity and never creates blindly", async () => {
	const h = harness({ request: (body) => { if (["create", "status"].includes(body.action)) throw new Error("response lost"); } });
	await h.ready(); await h.open(); await h.submit(); h.render();
	const create = h.calls.find((c) => c.body.action === "create").body;
	const status = h.calls.find((c) => c.body.action === "status").body; assert.equal(status.operationId, create.operationId); assert.equal(status.token, create.token);
	assert.ok(h.text().includes("保存状态不明")); h.button("关闭").props.onClick(); h.render();
	await h.button("查询状态").props.onClick(); h.render(); assert.equal(h.calls.filter((c) => c.body.action === "create").length, 1);
	await h.button("重新检测").props.onClick(); h.render(); assert.equal(h.button("添加到模型").props.disabled, true);
	h.unmount(); h.render(); await h.flush(); assert.ok(h.button("查询状态")); assert.ok(!h.calls.some((c) => c.body.action === "invalidate" && c.body.token === create.token));
});
await test("create timeout reconciles using status without another create", async () => {
	const h = harness({ request: (body) => body.action === "create" ? new Promise(() => {}) : undefined });
	await h.ready(); await h.open(); const pending = h.submit(); await h.flush();
	const timeout = [...h.timers.values()].find((t) => t.delay === 15000); assert.ok(timeout); timeout.fn(); await pending; h.render();
	assert.equal(h.calls.filter((c) => c.body.action === "create").length, 1); assert.equal(h.calls.filter((c) => c.body.action === "status").length, 1); assert.ok(h.text().includes("已添加到模型"));
});
for (const code of ["provider-conflict", "invalid-id", "invalid-name"]) await test(`${code} before any write allows name-only retry with a fresh operation and no new probe`, async () => {
	let creates = 0;
	const h = harness({ request: (body) => body.action === "create" && ++creates === 1 ? jsonResponse({ ok: false, state: "failed", code }) : undefined });
	await h.ready(); await h.open(); await h.submit(); h.render();
	assert.ok(h.nodes(h.confirmation()).some((n) => n.props.role === "alert")); assert.equal(h.input("dshap-registration-id").props.disabled, false); assert.ok(h.button("取消"));
	h.change(h.input("dshap-registration-id"), "another-provider"); h.change(h.input("dshap-registration-name"), "Another provider");
	await h.submit(); h.render();
	const requests = h.calls.filter((c) => c.body.action === "create").map((c) => c.body);
	assert.equal(requests.length, 2); assert.notEqual(requests[0].operationId, requests[1].operationId); assert.equal(requests[0].token, requests[1].token);
	assert.equal(requests[1].providerId, "another-provider"); assert.equal(requests[1].displayName, "Another provider");
	assert.equal(h.calls.filter((c) => c.url.endsWith("/probe")).length, 1); assert.ok(h.text().includes("已添加提供商 another-provider 和模型 verified-model"));
});
await test("retained-credential flag adds a warning without replacing the primary error or exposing secrets", async () => {
	const h = harness({ request: (body) => body.action === "create" ? jsonResponse({ ok: false, state: "failed", code: "config-failed", credentialRetained: true, credentialRef: "private-credential-reference", key: "private-credential-key" }) : undefined });
	await h.ready(); await h.open(); await h.submit(); h.render();
	assert.ok(h.text().includes("模型配置保存失败")); assert.ok(h.text().includes("本操作专用的凭据可能已经留存"));
	assert.ok(h.text().includes("没有删除共享凭据")); assert.ok(h.text().includes("DSH 凭据管理")); assert.equal(h.input("dshap-registration-id").props.disabled, true);
	assert.ok(!h.text().includes("private-credential-reference")); assert.ok(!h.text().includes("private-credential-key"));
});
await test("refresh failure retries only catalog refresh", async () => {
	const h = harness({ request: (body) => body.action === "create" ? jsonResponse({ ok: true, state: "refresh-failed", code: "refresh-failed" }) : undefined });
	await h.ready(); await h.open(); await h.submit(); h.render();
	await h.button("重试刷新目录").props.onClick(); h.render(); assert.equal(h.calls.filter((c) => c.body.action === "create").length, 1);
	assert.equal(h.calls.filter((c) => c.body.action === "refresh").length, 1); assert.ok(h.text().includes("已添加到模型"));
});
for (const label of ["API 地址", "API Key", "模型名", "超时", "测速次数", "并发数", "接口协议", "测试问题", "代理地址", "跳过证书校验"]) {
	await test(`changing ${label}, then reverting, permanently invalidates the result`, async () => {
		const h = harness(); await h.ready(); const input = h.field(label), old = input.props.type === "checkbox" ? input.props.checked : input.props.value;
		h.change(input, input.props.type === "checkbox" ? !old : `${old}x`); h.change(h.field(label), old); await h.flush();
		assert.equal(h.button("添加到模型").props.disabled, true); assert.ok(h.calls.some((c) => c.body.action === "invalidate"));
	});
}
await test("parameter change during an in-flight check rejects and invalidates its late token", async () => {
	const gate = deferred(); const h = harness({ probe: () => gate.promise }); await h.flush();
	h.change(h.field("API 地址"), "https://example.test/v1"); h.change(h.field("API Key"), "raw-secret-key");
	const pending = h.button("开始检测").props.onClick(); h.render(); h.change(h.field("模型名"), "changed"); gate.resolve(result());
	await pending; h.render(); assert.ok(h.text().includes("需要重新检测"));
	assert.equal(h.nodes().some((n) => n.type === "button" && n.children.includes("添加到模型")), false);
	assert.ok(!h.text().includes("verified-model")); assert.ok(h.calls.some((c) => c.body.action === "invalidate"));
});
await test("editing only registration names does not invalidate; Host has no length cap and trims whitespace", async () => {
	const h = harness(); await h.ready(); await h.open();
	h.change(h.input("dshap-registration-id"), "abc"); h.change(h.input("dshap-registration-name"), "name");
	assert.ok(!h.calls.some((c) => c.body.action === "invalidate"));
	for (const invalid of ["INVALID", "my_provider", "1provider", "a--b", "provider-"]) {
		h.change(h.input("dshap-registration-id"), invalid); await h.submit(); h.render();
		assert.equal(h.calls.filter((c) => c.body.action === "create").length, 0); assert.ok(h.text().includes("服务商 ID 无效"));
	}
	const id = "a".repeat(65), name = `  ${"名".repeat(101)}  `;
	h.change(h.input("dshap-registration-id"), `  ${id}  `);
	h.change(h.input("dshap-registration-name"), name);
	h.input("dshap-registration-id").props.onBlur({ target: { value: h.input("dshap-registration-id").props.value } });
	h.input("dshap-registration-name").props.onBlur({ target: { value: h.input("dshap-registration-name").props.value } });
	h.render();
	await h.submit(); h.render();
	const created = h.calls.find((c) => c.body.action === "create")?.body;
	assert.equal(created.providerId, id); assert.equal(created.displayName, "名".repeat(101));
	assert.equal(h.calls.filter((c) => String(c.url).endsWith("/probe")).length, 1);
});
await test("profile switch before opening, before submit, and on focus invalidates immediately", async () => {
	for (const when of ["open", "submit", "focus"]) {
		let profile = "test-profile"; const h = harness({ cap: () => ({ ...cap(), profile }) }); await h.ready();
		if (when === "submit") await h.open(); profile = "another-profile";
		if (when === "open") await h.open(); else if (when === "submit") await h.submit(); else await h.listeners.focus();
		h.render(); assert.equal(h.button("添加到模型").props.disabled, true); assert.equal(h.calls.filter((c) => c.body.action === "create").length, 0); assert.ok(h.text().includes("配置档案已切换"));
	}
});
await test("expired token is rejected before opening and invalidated", async () => {
	const h = harness({ probe: () => { const r = result(); r.registration.expiresAt = Date.now() - 1000; return r; } });
	await h.ready(); await h.open(); assert.equal(h.confirmation(), undefined); assert.ok(h.text().includes("检测凭证已过期"));
});
await test("host protocol capability restricts add while original check and copy remain", async () => {
	const h = harness({ cap: () => ({ ...cap(), protocols: ["anthropic-messages"] }) }); await h.ready(); assert.equal(h.button("添加到模型").props.disabled, true);
	assert.ok(h.button("复制报告")); assert.ok(h.button("清空结果")); assert.ok(h.text().includes("宿主暂不支持保存这个接口协议"));
});
await test("registration 404 degrades to check-only; backend reason without token is shown", async () => {
	const old = harness({ request: () => jsonResponse({}, 404) }); await old.ready(); assert.equal(old.button("添加到模型").props.disabled, true); assert.ok(old.button("复制报告")); assert.ok(old.text().includes("当前宿主不支持"));
	const h = harness({ probe: () => ({ ...result(), registration: { code: "unsupported-auth" } }) }); await h.ready(); assert.ok(h.text().includes("认证方式")); assert.equal(h.button("添加到模型").props.disabled, true);
});
await test("failed or sample-failed results are never eligible", async () => {
	for (const r of [{ ...result(), ok: false }, { ...result(), stages: { sample: { ok: false } } }]) { const h = harness({ probe: () => r }); await h.ready(); assert.equal(h.button("添加到模型").props.disabled, true); }
});
await test("clear, rerun and unmount best-effort invalidate unused tokens and dispose resources", async () => {
	for (const action of ["reset", "run", "unmount"]) {
		const h = harness(); await h.ready(); if (action === "reset") h.button("清空结果").props.onClick(); else if (action === "run") await h.button("重新检测").props.onClick(); else h.unmount();
		await h.flush(); assert.ok(h.calls.some((c) => c.body.action === "invalidate")); if (action === "unmount") { h.unmount(); assert.equal(h.intervals.size, 0); assert.equal(h.listeners.focus, undefined); }
	}
});
await test("UUID fallback uses secure bytes, and missing crypto fails closed", async () => {
	const make = harness().sandbox.registrationOperationId;
	assert.match(make({ getRandomValues: (bytes) => webcrypto.getRandomValues(bytes) }), /^[0-9a-f-]{36}$/); assert.equal(make({}), null);
	const h = harness({ crypto: {} }); await h.ready(); await h.open(); await h.submit(); h.render(); assert.ok(h.text().includes("安全随机数不可用")); assert.ok(!h.calls.some((c) => c.body.action === "create"));
});
await test("saved result opens model settings through the optional Host service and degrades to guidance without it", async () => {
	const opened = [];
	const h = harness({ settingsNavigation: { openSection: (id) => opened.push(id) } });
	await h.ready(); await h.open(); await h.submit(); h.render();
	h.button("前往模型设置").props.onClick();
	assert.deepEqual(opened, ["models"]);
	h.disposeNavigation();
	assert.ok(h.text().includes("请从侧栏打开「设置 → 模型」"));
	assert.equal(h.nodes().some((node) => node.type === "button" && node.children.flat(Infinity).includes("前往模型设置")), false);
	const old = harness(); await old.ready(); await old.open(); await old.submit(); old.render();
	assert.ok(old.text().includes("请从侧栏打开「设置 → 模型」"));
	assert.equal(old.nodes().some((node) => node.type === "button" && node.children.flat(Infinity).includes("前往模型设置")), false);
});
await test("all registration strings and error codes exist in both dictionaries", async () => {
	const blocks = [...source.matchAll(/const (zh|en)\s*=\s*\{([\s\S]*?)\n\t*\};/g)];
	const dictionaries = Object.fromEntries(blocks.map(([, lang, body]) => [lang, new Map([...body.matchAll(/"(reg\.[^"]+)": "([^"]*)"/g)].map(([, k, v]) => [k, v]))]));
	assert.deepEqual([...dictionaries.zh.keys()].sort(), [...dictionaries.en.keys()].sort()); assert.ok(dictionaries.en.size > 40);
	for (const code of ["host-unsupported", "forbidden", "profile-changed", "expired", "invalid-result", "parameters-changed", "unsupported-protocol", "unsupported-auth", "unsupported-proxy", "unsupported-tls", "invalid-id", "invalid-name", "provider-conflict", "credential-failed", "credential-retained", "config-failed", "unknown", "refresh-failed", "busy"]) assert.ok(dictionaries.en.has(`reg.error.${code}`), code);
});

const nodeText = (node) => node == null ? "" : typeof node === "object" ? node.children.map(nodeText).join("") : String(node);
await test("workbench renders all four real metrics and one copy/reset action", async () => {
	const h = harness({ probe: () => ({ ...result(), metrics: { ttftMedian: 2260, totalMean: 565, tpsMedian: 920, successRate: 0.6, successes: 3, attempts: 5 } }) });
	await h.ready();
	const metrics = h.nodes().filter((n) => n.props.className === "dshap-metric");
	assert.equal(metrics.length, 4); assert.ok(nodeText(metrics[0]).includes("2.26 s"));
	assert.ok(nodeText(metrics[1]).includes("565 ms")); assert.ok(nodeText(metrics[2]).includes("920.0")); assert.ok(nodeText(metrics[3]).includes("60%"));
	for (const label of ["复制报告", "清空结果", "重新检测"]) assert.equal(h.nodes().filter((n) => n.type === "button" && nodeText(n) === label).length, 1, label);
});
await test("DNS failure retains check details and marks unreached stages not run", async () => {
	const checks = [{ type: "check", label: "域名解析", status: "fail", detail: "DNS lookup failed", ms: 0 }, { type: "check", label: "端口连通", status: "skip", detail: "DNS failed, skipped", ms: null }];
	const h = harness({ events: [{ type: "stage", stage: "network" }, ...checks], probe: () => ({ ok: false, verdict: { level: "bad", headline: "DNS failed" }, stages: { network: { ok: false, checks } } }) });
	await h.ready();
	const details = h.nodes().find((n) => n.type === "details" && n.props.className === "dshap-diagnostics");
	assert.ok(details); assert.ok(nodeText(details).includes("DNS lookup failed")); assert.ok(nodeText(details).includes("DNS failed, skipped"));
	const steps = h.nodes().filter((n) => n.type === "li" && n.props.className === "dshap-stage-step");
	assert.equal(steps.length, 4); assert.ok(nodeText(steps[0]).includes("失败"));
	assert.ok(steps.slice(1).every((step) => nodeText(step).includes("已跳过")));
});
await test("live dialogue stage is running until its sample arrives and failed samples are not done", async () => {
	const gate = deferred(); let reads = 0;
	const encode = (events) => Buffer.from(events.map((event) => JSON.stringify(event) + "\n").join(""));
	const h = harness({ response: { ok: true, body: { getReader: () => ({ read: async () => {
		if (reads++ === 0) return { done: false, value: encode(["network", "auth", "probe"].map((stage) => ({ type: "stage", stage }))) };
		if (reads === 2) return gate.promise;
		return { done: true };
	} }) } } });
	await h.flush(); h.change(h.field("API 地址"), "https://example.test/v1"); h.change(h.field("API Key"), "sample-key");
	const pending = h.button("开始检测").props.onClick(); await h.flush();
	let steps = h.nodes().filter((n) => n.type === "li" && n.props.className === "dshap-stage-step");
	assert.equal(steps.length, 4); assert.ok(nodeText(steps[2]).includes("进行中")); assert.equal(steps[2].props["aria-current"], "step");
	gate.resolve({ done: false, value: encode([{ type: "sample", ok: false, error: "timeout", totalMs: 1000 }, { type: "result", result: { ok: false, verdict: { level: "bad", headline: "Timeout" }, stages: { sample: { ok: false } } } }]) });
	await pending; h.render(); steps = h.nodes().filter((n) => n.type === "li" && n.props.className === "dshap-stage-step");
	assert.ok(nodeText(steps[2]).includes("失败")); assert.ok(nodeText(steps[3]).includes("已跳过"));
});
await test("live stability stage waits for metrics and partial success is review", async () => {
	const gate = deferred(); let reads = 0;
	const encode = (events) => Buffer.from(events.map((event) => JSON.stringify(event) + "\n").join(""));
	const metrics = { type: "metrics", successRate: 0.6, successes: 3, attempts: 5, ttftMedian: 12, tpsMedian: 20 };
	const h = harness({ response: { ok: true, body: { getReader: () => ({ read: async () => {
		if (reads++ === 0) return { done: false, value: encode([{ type: "stage", stage: "probe" }, { type: "sample", ok: true, totalMs: 50 }, { type: "stage", stage: "speed" }]) };
		if (reads === 2) return gate.promise;
		return { done: true };
	} }) } } });
	await h.flush(); h.change(h.field("API 地址"), "https://example.test/v1"); h.change(h.field("API Key"), "sample-key");
	const pending = h.button("开始检测").props.onClick(); await h.flush();
	let steps = h.nodes().filter((n) => n.type === "li" && n.props.className === "dshap-stage-step");
	assert.ok(nodeText(steps[3]).includes("进行中"));
	gate.resolve({ done: false, value: encode([metrics, { type: "result", result: { ok: false, metrics, verdict: { level: "bad", headline: "Unstable" } } }]) });
	await pending; h.render(); steps = h.nodes().filter((n) => n.type === "li" && n.props.className === "dshap-stage-step");
	assert.ok(nodeText(steps[3]).includes("失败"));
});

for (const ok of [false, true]) await test(`final dialogue result remains authoritative without a sample event (${ok ? "success" : "failure"})`, async () => {
	const h = harness({
		events: ["network", "auth", "probe"].map((stage) => ({ type: "stage", stage })),
		probe: () => ({ ok, verdict: { level: ok ? "good" : "bad", headline: "Final result" }, stages: { sample: { ok, totalMs: 500 } } }),
	});
	await h.ready();
	const steps = h.nodes().filter((n) => n.type === "li" && n.props.className === "dshap-stage-step");
	assert.equal(steps.length, 4);
	assert.ok(nodeText(steps[2]).includes(ok ? "已通过" : "失败"));
	assert.ok(nodeText(steps[2]).includes("500 ms"));
	assert.ok(nodeText(steps[3]).includes("已跳过"));
});

await test("English metrics, protocol choices and copied report labels use the active locale", async () => {
	const h = harness({ lang: "en", probe: () => ({ ...result(), metrics: { tpsMedian: 20, successRate: 1, successes: 1, attempts: 1 } }) });
	let report;
	h.sandbox.navigator = { clipboard: { async writeText(value) { report = value; } } };
	await h.flush();
	h.change(h.field("API address"), "https://example.test/v1");
	h.change(h.field("API key"), "test-key");
	await h.button("Run check").props.onClick(); h.render();
	const metric = h.nodes().find((n) => n.props.className === "dshap-metric" && nodeText(n).includes("Output speed"));
	assert.ok(nodeText(metric).includes("20.0 chars/s"));
	const protocols = h.nodes(h.field("Protocol")).filter((n) => n.type === "option").map(nodeText);
	assert.deepEqual(protocols, ["OpenAI-compatible (most providers)", "Anthropic native", "Google Gemini native"]);
	await h.button("Copy report").props.onClick();
	assert.ok(report.includes("Request phase: Conversation test not run"));
	assert.ok(report.includes("Tested model: (undetermined)"));
	assert.ok(report.includes("Request diagnosis: None"));
	assert.ok(!report.includes("测试用的模型"));
	assert.ok(!report.includes("test-key"));
});

const modelList = (...ids) => jsonResponse({ ok: true, models: ids.map((id) => ({ id, displayName: id })), count: ids.length, truncated: false });
const fetchButton = (h) => h.nodes().find((n) => n.props.className?.includes("dshap-fetch"));
const optionsOf = (h) => h.nodes().filter((n) => n.props.role === "option");
const pressModel = (h, key) => { h.field("模型名称").props.onKeyDown({ key, preventDefault() {}, stopPropagation() {} }); h.render(); };
async function configured(options = {}) {
	const h = harness({ models: () => modelList("namespace/Foo", "Foo-v2", "FOO"), ...options });
	await h.flush(); h.change(h.field("API 地址"), "example.test"); h.change(h.field("API Key"), "test-secret");
	return h;
}
await test("numbered fieldsets, address validation and raw inputs follow the request preview", async () => {
	const h = harness(); await h.flush();
	assert.deepEqual(h.nodes().filter((n) => n.type === "legend").slice(0, 2).map(nodeText), ["01基础服务配置", "02鉴权与模型配置"]);
	assert.ok(h.text().includes("检测不会自动保存 API Key，检测通过后可直接添加到模型。"));
	assert.ok(fetchButton(h).props.disabled);
	for (const [value, label] of [["example.test", "/v1 自动补全"], ["https://example.test/v1/", "已含 /v1"], ["example.test/v1beta", "原样使用"]]) {
		h.change(h.field("API 地址"), value); assert.ok(h.text().includes(label)); assert.equal(h.field("API 地址").props.value, value);
	}
	h.change(h.field("API 地址"), "https://"); h.change(h.field("API Key"), "test-secret");
	assert.ok(h.text().includes("请输入有效的 API 地址")); assert.ok(fetchButton(h).props.disabled && h.button("开始检测").props.disabled);
	await fetchButton(h).props.onClick(); await h.button("开始检测").props.onClick(); assert.equal(h.calls.length, 1);
});
await test("catalog loads on demand without a probe, a save, or replacing a manual model", async () => {
	const h = await configured(); h.change(h.field("模型名称"), "manual"); assert.equal(h.calls.length, 1);
	await fetchButton(h).props.onClick(); h.render();
	assert.deepEqual(h.calls.map((c) => c.url), ["api/dsh-api-detect/registration", "api/dsh-api-detect/models"]);
	assert.ok(h.field("模型名称").props["aria-expanded"]); assert.equal(h.field("模型名称").props.value, "manual");
	assert.ok(h.text().includes("已获取 3 个模型")); assert.equal(h.nodes().some((n) => n.type === "button" && nodeText(n) === "添加到模型"), false);
	assert.ok(h.persisted.every(([, text]) => !/manual|test-secret|example.test|namespace/.test(text)));
});
await test("local search orders case-insensitive exact, prefix, substring; Escape preserves eligibility", async () => {
	const h = await configured(); await h.button("开始检测").props.onClick(); h.render(); await fetchButton(h).props.onClick(); h.render();
	assert.ok(h.text().includes("模型已通过检测，可直接点击")); h.change(h.field("模型名称"), "foo");
	assert.deepEqual(optionsOf(h).slice(0, 3).map(nodeText), ["FOO", "Foo-v2", "namespace/Foo"]);
	pressModel(h, "Escape"); assert.equal(h.field("模型名称").props.value, ""); assert.equal(h.button("添加到模型").props.disabled, false);
	h.change(h.field("模型名称"), "foo"); pressModel(h, "ArrowDown"); pressModel(h, "ArrowDown"); pressModel(h, "Enter");
	assert.equal(h.field("模型名称").props.value, "Foo-v2"); assert.ok(h.button("添加到模型").props.disabled); assert.ok(h.text().includes("需要重新检测"));
	assert.equal(h.calls.filter((c) => c.url.endsWith("/models")).length, 1);
});
await test("a custom alias not in the fetched list is committed on Enter and used for the probe", async () => {
	const h = await configured(); await fetchButton(h).props.onClick(); h.render(); h.change(h.field("模型名称"), "org/Unlisted:1");
	assert.ok(h.text().includes("使用输入值")); pressModel(h, "Enter"); await h.button("开始检测").props.onClick(); h.render();
	assert.equal(h.calls.find((c) => c.url.endsWith("/probe")).body.model, "org/Unlisted:1");
});
await test("loading guard and cancellation reject an old response after connection change", async () => {
	const gate = deferred(); let calls = 0;
	const h = await configured({ models: () => ++calls === 1 ? gate.promise : modelList("new") });
	const start = fetchButton(h).props.onClick, first = start(); await start(); h.render();
	assert.ok(fetchButton(h).props.disabled); assert.equal(calls, 1); assert.ok(h.text().includes("正在获取"));
	h.change(h.field("API Key"), "other-secret"); assert.ok(h.calls.at(-1).signal.aborted);
	await fetchButton(h).props.onClick(); gate.resolve(modelList("old")); await first; h.render();
	assert.deepEqual(optionsOf(h).map(nodeText), ["new"]);
});
await test("failed refresh keeps prior connection results; changing proxy drops them", async () => {
	let count = 0;
	const h = await configured({ models: () => count++ ? jsonResponse({ ok: false, code: "MODEL_LIST_RATE_LIMITED" }) : modelList("first") });
	await fetchButton(h).props.onClick(); h.render(); await fetchButton(h).props.onClick(); h.render();
	assert.ok(h.text().includes("上次成功获取")); assert.ok(h.text().includes("过于频繁"));
	h.field("模型名称").props.onClick(); h.render(); assert.deepEqual(optionsOf(h).map(nodeText), ["first"]);
	h.change(h.field("代理地址"), "http://localhost:8080"); assert.equal(optionsOf(h).length, 0); assert.ok(!h.text().includes("上次成功获取"));
});
await test("provider logos precede labels and follow selection through search and reset", async () => {
	const h = harness(); await h.flush();
	const provider = () => h.input("dshap-provider");
	const selectedIcon = () => h.nodes().find((n) => n.children.includes(provider())).children[0];
	const cloud = selectedIcon().children[0].props.d;
	provider().props.onClick(); h.render();
	const options = optionsOf(h);
	for (const option of options) {
		const [icon, label] = option.children;
		assert.equal(icon.type, "svg"); assert.equal(icon.props["aria-hidden"], "true");
		assert.equal(label.type, "span");
		if (nodeText(label).startsWith("自定义")) assert.equal(icon.children[0].props.d, cloud);
		else if (nodeText(label).startsWith("llama.cpp")) assert.notEqual(icon.children[0].props.d, cloud);
		else assert.ok(icon.props["data-brand"], nodeText(label));
	}
	h.change(provider(), "DeepSeek");
	assert.deepEqual(optionsOf(h).map((n) => n.children[0].props["data-brand"]), ["deepseek", "deepseek"]);
	optionsOf(h)[1].props.onClick(); h.render();
	assert.equal(selectedIcon().props["data-brand"], "deepseek");
	h.change(provider(), "百川"); provider().props.onKeyDown({ key: "Enter", preventDefault() {} }); h.render();
	assert.equal(selectedIcon().props["data-brand"], "baichuan");
	provider().props.onClick(); h.render();
	for (const logo of h.nodes().filter((n) => n.props["data-brand"])) {
		assert.equal(logo.props.fill, "currentColor");
		assert.ok(logo.children.length && logo.children.every((n) => n.type === "path" && n.props.d && !n.props.fill && !n.props.fillOpacity));
	}
	optionsOf(h).at(-1).props.onClick(); h.render();
	assert.equal(selectedIcon().children[0].props.d, cloud);
});
await test("changing provider requires confirmation, clears the key and model, and editing model preserves provider", async () => {
	let accept = false;
	const h = await configured({ confirm: () => accept }); h.change(h.field("模型名称"), "custom-id");
	const choose = () => { h.change(h.input("dshap-provider"), "深度求索"); optionsOf(h)[0].props.onClick(); h.render(); };
	choose(); assert.equal(h.field("API Key").props.value, "test-secret"); assert.equal(h.field("API 地址").props.value, "example.test");
	accept = true; choose(); assert.equal(h.field("API Key").props.value, ""); assert.equal(h.field("模型名称").props.value, "");
	h.change(h.field("模型名称"), "another-name"); assert.equal(h.input("dshap-provider").props.value, "DeepSeek 深度求索");
});
await test("origin change clears a confirmed key, path-only edits keep it", async () => {
	let accept = false; const h = await configured({ confirm: () => accept });
	h.change(h.field("API 地址"), "https://example.test/new/v2"); assert.equal(h.field("API Key").props.value, "test-secret");
	h.change(h.field("API 地址"), "https://example.test:8443"); assert.equal(h.field("API 地址").props.value, "https://example.test/new/v2");
	accept = true; h.change(h.field("API 地址"), "https://example.test:8443"); assert.equal(h.field("API Key").props.value, "");
});
await test("clear keeps valid candidates and configuration; reset restores defaults and hides key", async () => {
	let accept = false; const h = await configured({ confirm: () => accept });
	h.change(h.field("测速次数"), "5"); await fetchButton(h).props.onClick(); h.render(); await h.button("开始检测").props.onClick(); h.render();
	h.button("清空结果").props.onClick(); h.render(); assert.ok(h.text().includes("已获取 3 个模型")); assert.equal(h.field("API Key").props.value, "test-secret");
	h.button("重置").props.onClick(); h.render(); assert.equal(h.field("测速次数").props.value, "5");
	accept = true; h.button("重置").props.onClick(); h.render(); assert.equal(h.field("测速次数").props.value, 3);
	assert.equal(h.field("API 地址").props.value, ""); assert.equal(h.field("API Key").props.value, ""); assert.equal(h.field("API Key").props.type, "password"); assert.ok(!h.text().includes("已获取 3 个模型"));
});
for (const accept of [true, false]) await test(`direct conversation requires cost confirmation (${accept})`, async () => {
	const h = await configured({ confirm: (message) => { assert.match(message, /费用/); return accept; },
		probe: (body) => body.allowDirect === true ? result() : { ok: false, canRetryDirect: true, stages: {} } });
	h.change(h.field("模型名称"), "alias"); await h.button("开始检测").props.onClick(); h.render();
	assert.deepEqual(h.calls.filter((c) => c.url.endsWith("/probe")).map((c) => c.body.allowDirect), accept ? [undefined, true] : [undefined]);
	assert.equal(h.button("添加到模型").props.disabled, !accept);
});
await test("successful save clears key and candidate list and shows actual tested ID", async () => {
	const h = await configured(); await fetchButton(h).props.onClick(); h.render(); await h.button("开始检测").props.onClick(); h.render();
	await h.open(); await h.submit(); assert.equal(h.field("API Key").props.value, ""); assert.equal(h.field("模型名称").props.value, "verified-model");
	assert.ok(!h.text().includes("已获取 3 个模型")); assert.ok(h.text().includes("模型已成功添加，可前往模型设置查看。"));
});

// Update checks use the plugin manager. They must not touch the API form or install anything.
const plugin = { name: "dsh-api-detect", version: "1.1.1", update: "registry" };
const remote = value => ({ ok: true, value });
const listed = (versions = [], omitted = 0) => remote({ status: "listed", installed: plugin.version, versions, omitted });
const release = { version: "1.2.0", bundle: true, prerelease: false };
function updateHarness(listVersions, options = {}) {
	const calls = [];
	const manager = {
		listBundles(...args) { calls.push(["bundles", ...args]); return remote([{ name: "other" }, options.bundle ?? plugin]); },
		listVersions(...args) { calls.push(["versions", ...args]); return listVersions(); },
		updateBundle() { calls.push(["unexpected install"]); },
	};
	const h = harness({ manager, ...options });
	return { ...h, updates: calls, async check() { await h.button(options.lang === "en" ? "Check for updates" : "检查更新").props.onClick(); h.render(); } };
}
await test("updates are manual, select the newest eligible release and only open plugin details", async () => {
	const opened = [];
	const h = updateHarness(() => listed([
		{ ...release, version: "2.0.0-rc.1", prerelease: true }, { ...release, version: "1.9.0", incompatible: {} },
		{ ...release, version: "1.8.0", deprecated: "retired" }, { ...release, version: "1.7.0", bundle: false },
		release, { ...release, version: "1.1.2" },
	]), { navigation: { openBundle: name => opened.push(name) } });
	await h.flush(); h.change(h.field("API Key"), "test-form-only");
	assert.deepEqual(h.updates, []);
	const requests = h.calls.length;
	await h.check();
	assert.match(h.text(), /当前版本 v1.1.1 · 可更新至 v1.2.0/);
	assert.deepEqual(opened, []);
	h.button("前往更新").props.onClick();
	assert.deepEqual(opened, [plugin.name]);
	assert.deepEqual(JSON.parse(JSON.stringify(h.updates)), [["bundles"], ["versions", plugin.name, {}]]);
	assert.equal(h.calls.length, requests);
	assert.equal(h.field("API Key").props.value, "test-form-only");
});
await test("1.2.0 users can open the patch update and recheck after installation", async () => {
	const opened = [];
	for (const version of ["1.2.0", "1.2.1"]) {
		const old = version === "1.2.0";
		const versions = old ? [{ ...release, version: "1.2.1" }] : [];
		const h = updateHarness(() => remote({ status: "listed", installed: version, versions, omitted: 0 }), {
			bundle: { ...plugin, version }, navigation: { openBundle: name => opened.push(name) },
		});
		await h.check();
		assert.ok(h.text().includes(`当前版本 v${version}`));
		if (old) {
			assert.ok(h.text().includes("可更新至 v1.2.1"));
			assert.deepEqual(opened, []);
			h.button("前往更新").props.onClick();
		} else {
			assert.ok(h.text().includes("已是最新版本"));
			assert.doesNotMatch(h.text(), /前往更新/);
		}
		assert.deepEqual(opened, [plugin.name]);
		assert.deepEqual(JSON.parse(JSON.stringify(h.updates)), [["bundles"], ["versions", plugin.name, {}]]);
		h.unmount();
	}
});
await test("updates compare unordered stable versions numerically", async () => {
	const versions = ["1.1.2", "1.9.9", "1.10.0", "1.2.0", "1.10.1-rc.1", "01.11.0"];
	const h = updateHarness(() => listed(versions.map(version => ({ ...release, version }))));
	await h.check();
	assert.match(h.text(), /可更新至 v1\.10\.0/);
});
await test("updates ignore malformed entries without losing a valid release", async () => {
	const h = updateHarness(() => listed([
		null, { ...release, version: ["3.0.0"] }, { ...release, version: "2.0.0", bundle: "false" }, release,
	]));
	await h.check();
	assert.match(h.text(), /可更新至 v1\.2\.0/);
});
for (const [label, response, expected] of [
	["current", listed(), "已是最新版本"],
	["same version", listed([{ ...release, version: plugin.version }]), "未找到兼容的稳定版"],
	["older versions", listed(["1.1.0", "1.0.99", "0.99.99"].map(version => ({ ...release, version }))), "未找到兼容的稳定版"],
	["omitted", listed([], 1), "未找到兼容的稳定版"],
	["incompatible", listed([{ ...release, incompatible: {} }]), "未找到兼容的稳定版"],
	["network", remote({ status: "refused", problem: "network" }), "无法连接软件源"],
	["missing", remote({ status: "refused", problem: "not-found" }), "软件源中未找到"],
	["unsupported", remote({ status: "refused", problem: "not-updatable" }), "不支持在线检查"],
	["error", { ok: false, error: { message: "private-error" } }, "检查失败"],
	["changed installation", remote({ ...listed([release]).value, installed: "1.0.0" }), "检查失败"],
]) await test("update result: " + label, async () => {
	const h = updateHarness(() => response); await h.check();
	assert.ok(h.text().includes(expected)); assert.ok(!h.text().includes("private-error"));
	assert.ok(h.text().includes("请在「插件」中打开"));
	h.button("收起").props.onClick(); h.render(); assert.ok(!h.text().includes(expected));
});
for (const [update, source, expected] of [[undefined, "link:example", "本地安装"], ["git", "git+https://example.test", "不支持在线检查"]]) {
	await test("no registry request for " + source, async () => {
		const h = updateHarness(null, { bundle: { ...plugin, source, update } }); await h.check();
		assert.ok(h.text().includes(expected)); assert.deepEqual(h.updates, [["bundles"]]);
	});
}
await test("updates tolerate older hosts and English fallback", async () => {
	const h = updateHarness(null, { lang: "en", manager: undefined }); await h.check();
	assert.match(h.text(), /Update checks are unavailable/); assert.match(h.text(), /Open API Detect in Plugins/);
});
await test("single update request, timeout, retry and late completion", async () => {
	const first = deferred(); let count = 0;
	const h = updateHarness(() => ++count === 1 ? first.promise : listed());
	const pending = h.check(); await h.flush();
	const busy = h.button("正在检查…"); assert.equal(busy.props["aria-disabled"], true);
	await busy.props.onClick(); assert.equal(count, 1);
	[...h.timers.values()].find(t => t.delay === 30000).fn(); h.render(); assert.match(h.text(), /检查超时/);
	await h.check(); first.resolve(listed([release])); await pending;
	assert.match(h.text(), /已是最新版本/); assert.equal(count, 2);
});
await test("unmount clears the update timer", async () => {
	const wait = deferred(); const h = updateHarness(() => wait.promise);
	const pending = h.button("检查更新").props.onClick(); await h.flush(); h.unmount();
	assert.ok(![...h.timers.values()].some(t => t.delay === 30000)); wait.resolve(listed()); await pending;
});
await test("header uses the packaged project icon and a safe GitHub Star link", async () => {
	const h = harness();
	const brand = h.nodes().find((node) => node.type === "svg" && node.props["data-project-icon"] === "api-detect");
	assert.ok(brand, "project icon is rendered");
	assert.equal(brand.props.viewBox, "0 0 16 16");
	for (const part of brand.children.filter((node) => node.type === "path")) assert.ok(iconSource.includes(part.props.d), "icon path matches icon.svg");
	assert.ok(brand.children.some((node) => node.type === "circle" && node.props.cx === 8 && node.props.cy === 9.4));
	const link = h.nodes().find((node) => node.type === "a" && node.props.className?.includes("dshap-github-star"));
	assert.ok(link, "GitHub Star link is rendered");
	assert.equal(link.props.href, "https://github.com/zhangmuchangqing/api-detect");
	assert.equal(link.props.target, "_blank");
	assert.equal(link.props.rel, "noopener noreferrer");
	assert.match(link.props["aria-label"], /GitHub/);
	assert.match(link.props.title, /GitHub/);
	assert.ok(h.nodes(link).some((node) => node.props["data-github-icon"] === "true"));
	assert.ok(h.text().includes("Star on GitHub"));
	h.unmount();
	const english = harness({ lang: "en" });
	const englishLink = english.nodes().find((node) => node.type === "a" && node.props.className?.includes("dshap-github-star"));
	assert.match(englishLink.props["aria-label"], /Open the API Detect repository on GitHub/);
	english.unmount();
});

console.log(`All ${cases} registration client cases passed.`);
