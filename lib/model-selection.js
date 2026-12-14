// Resolve model IDs without changing the order or case supplied by a provider.
const nonChat = /(^|[-_/])(embedding|embeddings|rerank|whisper|tts|moderation|image|audio|whisper-1|guard|reranker)([-_/]|$)/i;
const preferred = ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o", "gpt-4-mini", "deepseek-chat"];
const families = [/^claude-3-5-haiku/i, /^gemini-.*-flash$/i, /^qwen.*$/i];

function priority(id) {
	const exact = preferred.indexOf(id.toLowerCase());
	if (exact >= 0) return exact;
	const family = families.findIndex(pattern => pattern.test(id));
	return family < 0 ? Infinity : preferred.length + family;
}

function usable(id) {
	return typeof id === "string" && id.trim().length > 0;
}

export function pickModel(configured, names) {
	if (usable(configured)) return { model: configured.trim(), auto: false };
	let model = "";
	let best = Infinity;
	for (const name of names) {
		if (!usable(name) || nonChat.test(name)) continue;
		const rank = priority(name);
		// Keep the first preferred match. Only the fallback uses lexical order.
		if (rank < best || (best === Infinity && (!model || name < model))) {
			model = name;
			best = rank;
		}
	}
	return { model, auto: Boolean(model) };
}

// Bounded Levenshtein. Keep just the diagonal band that could still improve
// the current match, even for very long provider-defined aliases.
function distance(left, right, limit) {
	const miss = limit + 1;
	if (Math.abs(left.length - right.length) > limit) return miss;
	let costs = new Map();
	for (let col = 0; col <= limit; col++) costs.set(col, col);
	for (let row = 1; row <= left.length; row++) {
		const next = new Map();
		if (row <= limit) next.set(0, row);
		const end = Math.min(right.length, row + limit);
		for (let col = Math.max(1, row - limit); col <= end; col++) {
			const replace = (costs.get(col - 1) ?? miss) + Number(left[row - 1] !== right[col - 1]);
			const insertOrDelete = 1 + Math.min(next.get(col - 1) ?? miss, costs.get(col) ?? miss);
			const value = Math.min(replace, insertOrDelete);
			if (value <= limit) next.set(col, value);
		}
		if (!next.size) return miss;
		costs = next;
	}
	return costs.get(right.length) ?? miss;
}

export function nearestModelName(input, names) {
	const target = String(input ?? "").trim().toLowerCase();
	if (!target || !Array.isArray(names)) return null;
	let suggestion = null;
	let limit = 4;
	for (const name of names) {
		if (!usable(name)) continue;
		const candidate = name.toLowerCase();
		if (candidate === target) return name;
		if (!limit) continue;
		const edits = distance(target, candidate, limit);
		if (edits <= limit) {
			suggestion = name;
			limit = edits - 1;
		}
	}
	return suggestion;
}

export function modelNotice({ model, auto }, names) {
	if (auto || !names.length || names.includes(model)) return null;
	const suggestion = nearestModelName(model, names);
	const hint = suggestion ? `。服务商有「${suggestion}」。` : "——用下面的「服务商提供的模型」里点一个试试。";
	return `你填的「${model}」不在服务商列出的 ${names.length} 个模型里，可能拼错了${hint}`;
}
