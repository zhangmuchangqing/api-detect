import { randomUUID } from "node:crypto";
import { createProviderHost, validateNames, protocolFor } from "./provider-host.js";

const TTL = 15 * 60 * 1000;
const MAX_SNAPSHOTS = 64;
const operationPattern = /^[a-zA-Z0-9_-]{16,100}$/;
const failure = (code, state = "failed") => ({ ok: false, state, code });

/** A short-lived, Host-only vault. Neither the key nor editable connection facts
 * cross the create boundary. A token proves a completed probe, not permission. */
export function createRegistration(ctx, { host = createProviderHost(ctx), now = Date.now } = {}) {
	const snapshots = new Map();
	const prune = () => {
		for (const [token, item] of snapshots) {
			if (item.expiresAt <= now() && item.state !== "pending" && item.state !== "unknown") {
				item.key = "";
				snapshots.delete(token);
			}
		}
	};
	const expiryTimer = setInterval(prune, 60_000);
	expiryTimer.unref?.();
	const capability = async (request) => {
		const cap = await host.capabilities();
		if (!cap.ok) return cap;
		if (!await host.authorize(request)) return failure("forbidden");
		return cap;
	};
	const context = async (request, item) => {
		const cap = await capability(request);
		if (!cap.ok) return cap;
		if (item && cap.profile !== item.profile) return failure("profile-changed");
		return cap;
	};
	return {
		async begin(request) {
			try { return await capability(request); } catch { return failure("host-unsupported"); }
		},
		async issue(request, cfg, result, started) {
			prune();
			if (result?.ok !== true || result?.stages?.sample?.ok !== true || !result.stages.model) return { code: "invalid-result" };
			let cap;
			try { cap = await capability(request); } catch { return { code: "host-unsupported" }; }
			if (!cap.ok) return { code: cap.code };
			if (started && !started.ok) return { code: started.code };
			if (started && started.profile !== cap.profile) return { code: "profile-changed" };
			const protocol = protocolFor(cfg.api);
			const summary = { profile: cap.profile, baseURL: cfg.base, protocol, modelId: result.stages.model };
			const code = host.unsupported(cfg, result.stages.auth?.scheme, cap);
			if (code) return { ...summary, code };
			if (snapshots.size >= MAX_SNAPSHOTS) return { ...summary, code: "busy" };
			const token = randomUUID();
			const expiresAt = now() + TTL;
			snapshots.set(token, { ...summary, key: cfg.key, scheme: result.stages.auth.scheme, expiresAt, state: "ready", receipts: new Map() });
			return { ...summary, token, expiresAt };
		},
		async handle(request, body) {
			prune();
			const item = snapshots.get(body.token);
			const cap = await context(request, item);
			if (!cap.ok) return cap;
			if (body.action === "capabilities") return cap;
			if (!item) return failure("expired");
			if (body.action === "prepare") {
				const ready = () => snapshots.get(body.token) !== item || item.expiresAt <= now()
					? failure("expired") : item.state !== "ready" ? failure("busy") : null;
				const invalid = ready();
				if (invalid) return invalid;
				if (cap.prepare !== true || typeof host.prepare !== "function") return failure("host-unsupported");
				const snapshot = { profile: item.profile, baseURL: item.baseURL, protocol: item.protocol, modelId: item.modelId };
				let prepared, append = { ok: true, candidates: [] };
				try {
					prepared = await host.prepare(snapshot);
					if (cap.append === true && typeof host.prepareAppend === "function") {
						append = await host.prepareAppend({ ...snapshot, key: item.key, scheme: item.scheme,
							...(body.includeModelIds === true ? { includeModelIds: true } : {}) });
					}
				} catch { return failure("host-unsupported"); }
				// Permission/profile checks may themselves await; inspect the same vault
				// identity and state only after the final asynchronous boundary.
				const current = await context(request, item);
				if (!current.ok) return current;
				const latest = await host.capabilities();
				if (!latest.ok) return latest;
				if (latest.profile !== item.profile) return failure("profile-changed");
				const changed = ready();
				if (changed) return changed;
				if (!prepared?.ok || !append?.ok) return failure(prepared?.code || append?.code || "host-unsupported");
				const seen = new Set(), candidates = [];
				for (const candidate of Array.isArray(append.candidates) ? append.candidates : []) {
					const valid = validateNames(candidate?.providerId, candidate?.displayName);
					if (!valid.ok || seen.has(valid.providerId) || typeof candidate.modelPresent !== "boolean") continue;
					seen.add(valid.providerId);
					const entry = { providerId: valid.providerId, displayName: valid.displayName, modelPresent: candidate.modelPresent };
					if (body.includeModelIds === true && Array.isArray(candidate.modelIds)) {
						entry.modelIds = candidate.modelIds.filter((id) => typeof id === "string" && id && !id.includes(item.key));
					}
					candidates.push(entry);
				}
				const mode = candidates.some((candidate) => candidate.modelPresent) ? "already-present" : candidates.length ? "append-provider" : "create-provider";
				return { ok: true, mode, snapshot,
					suggested: { providerId: prepared.suggested.providerId, displayName: "" },
					...(mode === "create-provider" ? { requiredFields: ["providerId", "displayName"] } : {
						candidates, requiredFields: mode === "append-provider" && candidates.length > 1 ? ["providerId"] : [],
					}), expiresAt: item.expiresAt };
			}
			if (body.action === "invalidate") {
				// Once submitted, closing/editing the view cannot undo persistence.
				if (item.state === "ready") { item.key = ""; snapshots.delete(body.token); }
				return { ok: true, state: item.state };
			}
			if (["status", "refresh"].includes(body.action)) {
				const receipt = item.receipts.get(body.operationId);
				if (!receipt) return failure("unknown", "unknown");
				if (receipt.promise) return { ...failure("busy", "pending"), operationId: body.operationId };
				if (receipt.outcome.state === "unknown") receipt.outcome = await host.status(receipt.operation);
				if (body.action === "refresh" && ["saved", "refresh-failed"].includes(receipt.outcome.state)) receipt.outcome = await host.refresh(receipt.operation);
				if (item.operationId === body.operationId && item.state !== "ready") item.state = receipt.outcome.state;
				return receipt.outcome;
			}
			if (!["create", "append"].includes(body.action)) return failure("invalid-action");
			if (!operationPattern.test(body.operationId ?? "")) return failure("invalid-operation");
			if (body.action === "append" && (cap.append !== true || typeof host.append !== "function")) return failure("host-unsupported");
			const names = validateNames(body.providerId, body.action === "create" ? body.displayName : "Existing provider");
			if (!names.ok) return names;
			const previous = item.receipts.get(body.operationId);
			if (previous) {
				if (previous.action !== body.action || previous.operation.providerId !== names.providerId
					|| (body.action === "create" && previous.operation.displayName !== names.displayName)) return failure("busy");
				return previous.promise ? { ...failure("busy", "pending"), operationId: body.operationId } : previous.outcome;
			}
			if (item.state !== "ready") return failure("busy");
			if (item.expiresAt <= now()) return failure("expired");
			const operation = { profile: item.profile, baseURL: item.baseURL, protocol: item.protocol,
				modelId: item.modelId, key: item.key, scheme: item.scheme,
				...(body.action === "create" ? names : { providerId: names.providerId }), operationId: body.operationId };
			const receipt = { action: body.action, operation, outcome: null, promise: null };
			item.receipts.set(body.operationId, receipt);
			item.operationId = body.operationId;
			item.state = "pending";
			receipt.promise = (async () => {
				try {
					receipt.outcome = await host[body.action](operation);
				} catch {
					receipt.outcome = { ...failure("unknown", "unknown"), operationId: body.operationId };
				}
				// A namespace collision caught before any write consumes no verified
				// connection facts: changing the two names does not require a re-probe.
				const canRename = body.action === "create" && receipt.outcome.state === "failed" && receipt.outcome.code === "provider-conflict"
					&& receipt.outcome.credentialRetained !== true;
				item.state = canRename ? "ready" : receipt.outcome.state;
				if (!canRename) item.key = "";
				operation.key = "";
				return receipt.outcome;
			})();
			try { return await receipt.promise; } finally { receipt.promise = null; }
		},
		dispose() { clearInterval(expiryTimer); for (const item of snapshots.values()) item.key = ""; snapshots.clear(); },
	};
}
