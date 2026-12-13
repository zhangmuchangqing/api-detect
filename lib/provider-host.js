import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

const PI_AI = "@deepseek-ai/dsh-llm-pi-ai";
const PROTOCOLS = { openai: "openai-completions", anthropic: "anthropic-messages", gemini: "google-generative-ai" };
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value)
	&& [Object.prototype, null].includes(Object.getPrototypeOf(value));
const failed = (code) => ({ ok: false, state: "failed", code });

export function protocolFor(api) { return Object.hasOwn(PROTOCOLS, api) ? PROTOCOLS[api] : undefined; }

export function validateNames(id, name) {
	const providerId = typeof id === "string" ? id.trim() : "";
	const displayName = typeof name === "string" ? name.trim() : "";
	// The Host schema imposes no length cap; keep only the official custom-provider
	// grammar and reserved-key protection.
	if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(providerId) || RESERVED.has(providerId)) return failed("invalid-id");
	if (!displayName || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(displayName)) return failed("invalid-name");
	return { ok: true, providerId, displayName };
}

/** rc.5 Host seam. No filesystem writes, credential values, or raw errors cross this boundary. */
export function createProviderHost(ctx) {
	const operations = new WeakMap();
	// The rc.5 edit callback is synchronous. Track notifications from before
	// credential resolution until it runs, then verify again after commit.
	const watching = new Set();
	const canWatch = typeof ctx.on === "function";
	if (canWatch) ctx.on("credentials/reference-updated", (ref) => {
		for (const guard of watching) if (guard.ref === ref) guard.changed = true;
	});
	const service = (name) => ctx.get?.(name) ?? ctx[name];
	const profile = () => service("profileContext")?.name;
	const reply = (item, state, code) => ({ ok: state === "saved" || state === "refresh-failed", state,
		...(code === undefined ? {} : { code }), providerId: item.providerId, modelId: item.modelId,
		profile: item.profile, operationId: item.operationId });
	const hostBase = (item) => item.protocol === "anthropic-messages" ? item.baseURL.slice(0, -3) : item.baseURL;
	const target = () => {
		const editor = service("configEditor"), llm = service("llm"), credentials = service("credentials"), settings = service("settings");
		if (typeof service("connection")?.admit !== "function" || typeof profile() !== "string" || !profile() || typeof editor?.configuration !== "function" || typeof editor?.edit !== "function"
			|| !["describe", "set", "resolve", "unset"].every((method) => typeof credentials?.[method] === "function")
			|| !["listConfigurableProviders", "listProviders", "listModels"].every((method) => typeof llm?.[method] === "function")
			|| typeof settings?.describe !== "function" || typeof ctx.emit !== "function") throw new Error("host-unsupported");
		// Entry ids belong to the profile and can be renamed. Only the actual package identifies the adapter.
		const rows = editor.configuration();
		const matches = rows.filter(({ entry }) => entry?.options?.name === PI_AI && entry.fiber !== undefined && !entry.disabled);
		if (matches.length !== 1) throw new Error("host-unsupported");
		const entry = matches[0].entry, ns = entry.options.id;
		const directory = llm.listConfigurableProviders();
		const forms = settings.describe({ redactSecrets: true });
		const form = forms.find((row) => row.ns === ns);
		if (!form || !plain(form.value) || !plain(form.value.providers)
			|| !directory.some((row) => row.settingsNs === ns && row.settingsPath?.length === 2 && row.settingsPath[0] === "providers")) throw new Error("host-unsupported");
		return { editor, llm, credentials, settings, entry, ns, rows, forms, form, directory };
	};
	const capabilities = () => {
		try {
			target();
			return { ok: true, available: true, prepare: true, append: canWatch, profile: profile(), protocols: ["openai-completions", "anthropic-messages"],
				schemes: { "openai-completions": ["bearer"], "anthropic-messages": ["x-api-key"] } };
		} catch { return failed("host-unsupported"); }
	};
	const unsupported = (cfg, scheme, cap) => {
		if (cfg?.proxy) return "unsupported-proxy";
		if (cfg?.insecure) return "unsupported-tls";
		const protocol = protocolFor(cfg?.api);
		// Google's SDK uses x-goog-api-key, unlike any of the probe's auth carriers.
		if (!cap?.ok || !cap.protocols?.includes(protocol) || !["openai-completions", "anthropic-messages"].includes(protocol)) return "unsupported-protocol";
		if (scheme !== (cfg.api === "anthropic" ? "x-api-key" : "bearer")) return "unsupported-auth";
		// pi-ai detects OAuth-like keys and switches to Bearer auth.
		if (cfg.api === "anthropic" && cfg.key?.includes("sk-ant-oat")) return "unsupported-auth";
		try {
			const url = new URL(cfg.base);
			if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) return "unsupported-protocol";
			// The SDK appends /v1/messages; removing only the terminal /v1 preserves the exact probe path.
			if (cfg.api === "anthropic" && !cfg.base.endsWith("/v1")) return "unsupported-protocol";
		} catch { return "unsupported-protocol"; }
	};
	const occupiedIds = (t, current) => new Set([
		...Object.keys(current?.providers ?? {}),
		...t.directory.map((row) => row.provider),
		...t.llm.listProviders().map((row) => row.id),
		...t.rows.flatMap(({ entry }) => Object.keys(entry.options.config?.providers ?? {})),
		...t.forms.flatMap((row) => Object.keys(row.value?.providers ?? {})),
	]);
	const collision = (t, id, current) => occupiedIds(t, current).has(id);
	// The suggestion names only the hostname and optional port, never a path,
	// credential or inferred vendor. It does not reserve the resulting id.
	const prepare = (item) => {
		try {
			if (profile() !== item.profile) return failed("profile-changed");
			const url = new URL(item.baseURL);
			if (!["http:", "https:"].includes(url.protocol) || !url.hostname) return failed("invalid-result");
			let base = `${url.hostname}${url.port ? `-${url.port}` : ""}`.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
			if (!/^[a-z]/.test(base) || RESERVED.has(base)) base = `api-${base || "gateway"}`;
			const occupied = occupiedIds(target());
			let providerId = base;
			for (let suffix = 2; occupied.has(providerId); suffix++) providerId = `${base}-${suffix}`;
			return { ok: true, suggested: { providerId, displayName: "" } };
		} catch { return failed("host-unsupported"); }
	};
	const APPEND_FIELDS = new Set(["displayName", "baseURL", "api", "apiKeyEnv", "models"]);
	const appendCandidate = (t, item, providerId) => {
		try {
			if (!t.directory.some((row) => row.declared === true && row.settingsNs === t.ns && row.settingsPath?.length === 2
				&& row.settingsPath[0] === "providers" && row.settingsPath[1] === providerId)) return;
			const raw = t.entry.options.config?.providers?.[providerId];
			const effective = t.form.value.providers[providerId];
			if (!plain(raw) || !plain(effective) || Object.keys(raw).some((key) => !APPEND_FIELDS.has(key))) return;
			const displayName = raw.displayName === undefined ? providerId : raw.displayName, names = validateNames(providerId, displayName);
			if (!names.ok || names.providerId !== providerId || names.displayName !== displayName) return;
			if (typeof raw.apiKeyEnv !== "string" || !raw.apiKeyEnv || effective.apiKeyEnv !== raw.apiKeyEnv
				|| raw.baseURL !== hostBase(item) || effective.baseURL !== raw.baseURL
				|| raw.api !== item.protocol || effective.api !== raw.api) return;
			if (!Array.isArray(raw.models) || raw.models.length === 0 || !Array.isArray(effective.models)
				|| raw.models.length !== effective.models.length
				|| raw.models.some((model, index) => !plain(model) || typeof model.id !== "string" || !model.id
					|| model.id !== effective.models[index]?.id)) return;
			return { providerId, displayName, modelPresent: raw.models.some((model) => model.id === item.modelId),
				ref: raw.apiKeyEnv, raw: structuredClone(raw) };
		} catch { return; }
	};
	const keyMatches = async (t, item, candidate) => {
		try { return (await t.credentials.resolve(candidate.ref))?.value === item.key; }
		catch { return false; }
	};
	const preservesCandidate = (latest, candidate) => latest && latest.ref === candidate.ref
		&& latest.displayName === candidate.displayName && latest.raw.models.length >= candidate.raw.models.length
		&& candidate.raw.models.every((model, index) => isDeepStrictEqual(model, latest.raw.models[index]));
	const prepareAppend = async (item) => {
		try {
			const cap = capabilities();
			if (!cap.ok) return cap;
			if (cap.profile !== item.profile) return failed("profile-changed");
			if (typeof item.key !== "string" || !item.key) return { ok: true, candidates: [] };
			const api = Object.keys(PROTOCOLS).find((name) => PROTOCOLS[name] === item.protocol);
			if (unsupported({ api, base: item.baseURL, key: item.key }, item.scheme, cap)) return { ok: true, candidates: [] };
			const t = target(), providers = t.entry.options.config?.providers;
			if (providers !== undefined && !plain(providers)) return failed("host-unsupported");
			const candidates = [];
			for (const providerId of Object.keys(providers ?? {})) {
				const candidate = appendCandidate(t, item, providerId);
				if (candidate && await keyMatches(t, item, candidate)) candidates.push({ providerId, ref: candidate.ref });
			}
			// Other candidates may have changed while a later ref was resolving.
			const current = target();
			if (current.entry !== t.entry || profile() !== item.profile) return failed("provider-changed");
			return { ok: true, candidates: candidates.flatMap(({ providerId, ref }) => {
				const latest = appendCandidate(current, item, providerId);
				if (latest?.ref !== ref) return [];
				const summary = { providerId, displayName: latest.displayName, modelPresent: latest.modelPresent };
				if (item.includeModelIds === true) summary.modelIds = latest.raw.models.map((model) => model.id)
					.filter((id) => !id.includes(item.key) && !id.includes(ref));
				return [summary];
			}) };
		} catch { return failed("host-unsupported"); }
	};
	const matches = (route, item, op) => plain(route) && route.apiKeyEnv === op.ref
		&& route.baseURL === hostBase(item) && route.api === item.protocol && route.displayName === item.displayName
		&& Array.isArray(route.models) && route.models.length === 1 && route.models[0]?.id === item.modelId;
	const appended = (route, item, op) => plain(route) && route.apiKeyEnv === op.ref
		&& route.baseURL === hostBase(item) && route.api === item.protocol
		&& Array.isArray(route.models) && route.models.some((model) => model?.id === item.modelId);
	const observe = (item, op) => {
		if (profile() !== item.profile) return "unknown";
		const t = target();
		// Both raw and resolved configuration must identify this operation, not merely the catalog route.
		const raw = t.entry.options.config?.providers?.[item.providerId];
		const effective = t.form.value.providers[item.providerId];
		const matchesOperation = op.type === "append" ? appended : matches;
		if (matchesOperation(raw, item, op) && matchesOperation(effective, item, op)) return "saved";
		return "unknown";
	};
	const refresh = async (item) => {
		const op = operations.get(item);
		if (!op || op.operationId !== item.operationId) return reply(item, "unknown", "unknown");
		try {
			if (observe(item, op) !== "saved") {
				if (op.type === "append" && op.committed) return op.outcome = reply(item, "unknown", "provider-changed");
				if (op.committed) throw new Error("refresh-unavailable");
				return reply(item, "unknown", "unknown");
			}
			const credential = await service("credentials").resolve(op.ref);
			if (op.type === "append" && credential?.value !== op.expectedKey) {
				// The configuration and credential stores have separate locks. A
				// model id cannot prove ownership for a compensating deletion.
				return op.outcome = reply(item, "unknown", "provider-changed");
			}
			if (op.type !== "append" && !credential?.value) throw new Error("credential-missing");
			const models = await service("llm").listModels(item.providerId);
			if (!models.some((model) => model.provider === item.providerId && model.id === item.modelId)) throw new Error("catalog-missing");
			await ctx.emit("llm/models-updated", item.providerId);
			op.outcome = reply(item, "saved");
		} catch { op.outcome = reply(item, "refresh-failed", "refresh-failed"); }
		return op.outcome;
	};
	const status = async (item) => {
		const op = operations.get(item);
		if (!op || op.operationId !== item.operationId) return reply(item, "unknown", "unknown");
		try {
			if (observe(item, op) === "saved") {
				op.committed = true;
				if (op.type === "append" || !["saved", "refresh-failed"].includes(op.outcome?.state)) return await refresh(item);
				return op.outcome;
			}
		} catch { /* An unreadable profile cannot prove absence or permit cleanup. */ }
		if (["failed", "unknown"].includes(op.outcome?.state)) return op.outcome;
		return reply(item, "unknown", "unknown");
	};
	const persist = async (item, op) => {
		try {
			const names = validateNames(item.providerId, item.displayName);
			if (!names.ok) return reply(item, "failed", names.code);
			item.providerId = names.providerId;
			item.displayName = names.displayName;
			const cap = capabilities();
			if (!cap.ok) return reply(item, "failed", cap.code);
			if (cap.profile !== item.profile) return reply(item, "failed", "profile-changed");
			const api = Object.keys(PROTOCOLS).find((name) => PROTOCOLS[name] === item.protocol);
			const code = unsupported({ api, base: item.baseURL, key: item.key }, item.scheme, cap);
			if (code) return reply(item, "failed", code);
			if (typeof item.key !== "string" || !item.key || typeof item.modelId !== "string" || !item.modelId
				|| typeof item.operationId !== "string" || !item.operationId) return reply(item, "failed", "invalid-operation");
			const t = target();
			if (collision(t, item.providerId)) return reply(item, "failed", "provider-conflict");
			// Even a UUID collision must not overwrite an existing credential.
			op.phase = "credential";
			for (let attempt = 0; attempt < 4; attempt++) {
				const ref = `DSH_API_PROBE_${randomUUID().replaceAll("-", "")}`;
				const info = await t.credentials.describe(ref);
				if (!info?.writable) return reply(item, "failed", "host-unsupported");
				if (info.configured || await t.credentials.resolve(ref)) continue;
				op.ref = ref;
				break;
			}
			if (!op.ref) return reply(item, "failed", "credential-failed");
			op.owned = true;
			await t.credentials.set(op.ref, item.key);
			if ((await t.credentials.resolve(op.ref))?.value !== item.key) throw new Error("credential-write");
			op.phase = "config";
			await t.editor.edit(t.entry, (current) => {
				if (profile() !== item.profile) { op.failure = "profile-changed"; throw new Error("profile-changed"); }
				const locked = target();
				if (locked.entry !== t.entry || !plain(current) || (current.providers !== undefined && !plain(current.providers))) throw new Error("host-unsupported");
				if (collision(locked, item.providerId, current)) { op.failure = "provider-conflict"; throw new Error("provider-conflict"); }
				const draft = { displayName: item.displayName, baseURL: hostBase(item), api: item.protocol,
					apiKeyEnv: op.ref, models: [{ id: item.modelId }] };
				op.candidateReturned = true;
				return { ...current, providers: { ...current.providers, [item.providerId]: draft } };
			});
			op.committed = true;
			return await refresh(item);
		} catch {
			try { if (op.ref && observe(item, op) === "saved") return await refresh(item); } catch { /* unknown */ }
			if (op.candidateReturned) return reply(item, "unknown", "unknown");
			// No public Host API locks all config references together with credential deletion.
			// Retain this operation's resource even after a definite failure; never race an unset.
			return { ...reply(item, "failed", op.failure ?? (op.phase === "credential" ? "credential-failed" : "config-failed")),
				...(op.owned ? { credentialRetained: true } : {}) };
		}
	};
	const ALREADY_PRESENT = Symbol("already-present");
	const persistAppend = async (item, op) => {
		let guard;
		try {
			const names = validateNames(item.providerId, "Existing provider");
			if (!names.ok) return reply(item, "failed", names.code);
			item.providerId = names.providerId;
			const cap = capabilities();
			if (!cap.ok) return reply(item, "failed", cap.code);
			if (cap.profile !== item.profile) return reply(item, "failed", "profile-changed");
			const api = Object.keys(PROTOCOLS).find((name) => PROTOCOLS[name] === item.protocol);
			const code = unsupported({ api, base: item.baseURL, key: item.key }, item.scheme, cap);
			if (code) return reply(item, "failed", code);
			if (typeof item.key !== "string" || !item.key || typeof item.modelId !== "string" || !item.modelId
				|| typeof item.operationId !== "string" || !item.operationId) return reply(item, "failed", "invalid-operation");
			const t = target();
			const candidate = appendCandidate(t, item, item.providerId);
			if (!candidate) return reply(item, "failed", "provider-changed");
			guard = { ref: candidate.ref, changed: false };
			watching.add(guard);
			if (!await keyMatches(t, item, candidate) || guard.changed || profile() !== item.profile)
				return reply(item, "failed", "provider-changed");
			op.ref = candidate.ref;
			if (candidate.modelPresent) {
				const current = target();
				const latest = appendCandidate(current, item, item.providerId);
				return current.entry === t.entry && preservesCandidate(latest, candidate) && latest.modelPresent
					? reply(item, "saved", "already-present") : reply(item, "failed", "provider-changed");
			}
			if (!canWatch) return reply(item, "failed", "host-unsupported");
			await t.editor.edit(t.entry, (current) => {
				op.failure = "provider-changed";
				if (guard.changed || profile() !== item.profile) throw new Error("provider-changed");
				const locked = target();
				const latest = appendCandidate(locked, item, item.providerId);
				const currentRaw = current?.providers?.[item.providerId];
				if (locked.entry !== t.entry || !plain(current) || !plain(current.providers)
					|| !preservesCandidate(latest, candidate) || !isDeepStrictEqual(currentRaw, latest.raw))
					throw new Error("provider-changed");
				op.failure = undefined;
				if (latest.modelPresent) { op.alreadyPresent = true; throw ALREADY_PRESENT; }
				const draft = { ...currentRaw, models: [...currentRaw.models, { id: item.modelId }] };
				op.candidateReturned = true;
				return { ...current, providers: { ...current.providers, [item.providerId]: draft } };
			});
			op.committed = true;
			return await refresh(item);
		} catch {
			if (op.failure) return reply(item, "failed", op.failure);
			if (op.alreadyPresent) {
				let latest;
				try { latest = profile() === item.profile && appendCandidate(target(), item, item.providerId); }
				catch { return reply(item, "failed", "provider-changed"); }
				return !guard.changed && latest?.ref === op.ref && latest.modelPresent
					? reply(item, "saved", "already-present") : reply(item, "failed", "provider-changed");
			}
			try { if (op.candidateReturned && observe(item, op) === "saved") return await refresh(item); } catch { /* unknown */ }
			if (op.candidateReturned) return reply(item, "unknown", "unknown");
			return reply(item, "failed", "config-failed");
		} finally { watching.delete(guard); }
	};
	return {
		authorize(request) {
			try {
				const admission = service("connection")?.admit(request);
				return !!admission && !("rejection" in admission) && admission.peer?.principal?.kind === "owner"
					&& admission.peer.signal?.aborted === false;
			} catch { return false; }
		},
		capabilities, unsupported, prepare, prepareAppend,
		create(item) {
			const previous = operations.get(item);
			if (previous) return previous.operationId === item.operationId && previous.type === "create"
				? (previous.promise ?? previous.outcome ?? reply(item, "unknown", "unknown")) : reply(item, "unknown", "unknown");
			const op = { operationId: item.operationId, type: "create" };
			operations.set(item, op);
			op.promise = persist(item, op).then((outcome) => { op.outcome = outcome; op.promise = null; return outcome; });
			return op.promise;
		},
		append(item) {
			const previous = operations.get(item);
			if (previous) return previous.operationId === item.operationId && previous.type === "append"
				? (previous.promise ?? previous.outcome ?? reply(item, "unknown", "unknown")) : reply(item, "unknown", "unknown");
			const op = { operationId: item.operationId, type: "append", expectedKey: item.key };
			operations.set(item, op);
			op.promise = persistAppend(item, op).then((outcome) => { op.outcome = outcome; op.promise = null; return outcome; });
			return op.promise;
		},
		status, refresh,
	};
}
