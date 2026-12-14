import { establish, sendRequest } from "./probe-transport.js";
import { explainPhase } from "./probe-report.js";

export function estimateTokens(text) {
	if (!text) return 0;
	const wide = text.match(/[㐀-鿿豈-﫿぀-ヿ가-힯]/g)?.length ?? 0;
	return Math.max(1, Math.round((text.length + 3 * wide) / 4));
}

// Catalog and chat must use the same authentication method after discovery.
export function providerRequest({ base, key, api }, scheme, path) {
	const url = new URL(base.replace(/\/+$/, "") + path);
	const headers = { accept: "application/json" };
	if (key) {
		switch (scheme) {
			case "query": url.searchParams.set("key", key); break;
			case "x-api-key": case "x-goog-api-key": headers[scheme] = key; break;
			default: headers.authorization = "Bearer " + key;
		}
		if (api === "anthropic") headers["anthropic-version"] = "2023-06-01";
	}
	return { url, headers };
}

function completion(cfg, model, scheme) {
	const { api, prompt, maxTokens } = cfg;
	let path, payload;
	if (api === "gemini") {
		path = `/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
		payload = {
			contents: [{ role: "user", parts: [{ text: prompt }] }],
			generationConfig: { maxOutputTokens: maxTokens },
		};
	} else {
		path = api === "anthropic" ? "/messages" : "/chat/completions";
		const messages = [{ role: "user", content: prompt }];
		payload = { model, max_tokens: maxTokens, stream: true, messages };
	}
	const { url, headers } = providerRequest(cfg, scheme, path);
	headers.accept = "text/event-stream";
	headers["content-type"] = "application/json";
	return { url, headers, method: "POST", body: JSON.stringify(payload) };
}

function visibleText(frame, api) {
	switch (api) {
		case "anthropic": {
			const content = frame.delta?.text;
			return frame.type === "content_block_delta" && typeof content === "string" ? content : "";
		}
		case "gemini": {
			const parts = frame.candidates?.[0]?.content?.parts;
			return Array.isArray(parts) ? parts.map(p => typeof p.text === "string" ? p.text : "").join("") : "";
		}
		default: {
			const first = frame.choices?.[0];
			const candidates = [first?.delta?.content, first?.message?.content, first?.text];
			return candidates.find(value => typeof value === "string") ?? "";
		}
	}
}

async function errorBody(response) {
	const buffers = [];
	let remaining = 4 * 1024 * 1024;
	for await (const bytes of response) {
		remaining -= bytes.length;
		if (remaining < 0) break;
		buffers.push(bytes);
	}
	return Buffer.concat(buffers).toString();
}

async function* lines(response) {
	let tail = "";
	for await (const bytes of response) {
		const complete = (tail + bytes.toString("utf8")).split("\n");
		tail = complete.pop();
		yield* complete;
	}
	if (tail) yield tail.trim();
}

// Count only deliveries with visible text. Reasoning and usage frames do not
// contribute to time to first token or the number of streamed deliveries.
async function collect(response, api, sample, started) {
	for await (const line of lines(response)) {
		if (!line.startsWith("data:")) continue;
		const data = line.substring(5).trim();
		if (data === "[DONE]") return;
		if (!data) continue;
		let frame;
		try { frame = JSON.parse(data); } catch { continue; }
		if (frame.error) return typeof frame.error === "string" ? frame.error : JSON.stringify(frame.error);
		const usage = [frame.usage?.completion_tokens, frame.usage?.output_tokens, frame.usageMetadata?.candidatesTokenCount];
		sample.tokens = usage.find(n => typeof n === "number") ?? sample.tokens;
		const part = visibleText(frame, api);
		if (!part) continue;
		sample.ttftMs ??= performance.now() - started;
		sample.text += part;
		sample.deltaCount++;
	}
}

function completed(sample, elapsed) {
	const { text, deltaCount, ttftMs } = sample;
	const tokens = sample.tokens ?? estimateTokens(text);
	const streamed = deltaCount > 1;
	const seconds = Math.max(1, elapsed - ttftMs) / 1000;
	return {
		ok: true, phase: "done", status: sample.status, trace: sample.trace, text,
		totalMs: Math.round(elapsed), ttftMs: Math.round(ttftMs),
		streamed, deltaCount, tokens, usageEstimated: sample.tokens == null,
		tps: streamed ? tokens / seconds : null,
	};
}

export async function streamCall(cfg, model, scheme) {
	const request = completion(cfg, model, scheme);
	const started = performance.now();
	const sample = { status: 0, trace: null, text: "", ttftMs: null, deltaCount: 0, tokens: null };
	const failure = (phase, error, trace = sample.trace) => ({
		ok: false, phase, error, trace, status: sample.status,
		text: sample.text, totalMs: Math.round(performance.now() - started), ttftMs: sample.ttftMs,
	});
	let socket, issue;
	try {
		socket = await establish(request.url, cfg);
		const { response, trace } = await sendRequest({ ...request, socket, cfg });
		sample.trace = trace;
		sample.status = response.statusCode ?? 0;
		if (sample.status !== 200) return failure("status", await errorBody(response));
		issue = await collect(response, cfg.api, sample, started);
	} catch (error) {
		return failure(error.probePhase ?? "wait-first-token", error.message, error.probeTrace ?? null);
	} finally {
		socket?.destroy();
	}
	if (issue) return failure("status", issue);
	if (!sample.deltaCount) {
		return { ...failure("empty", "服务端连上了、状态也是 200，但一个字的正文都没返回"), empty: true };
	}
	return completed(sample, performance.now() - started);
}

function mean(numbers) {
	if (!numbers.length) return null;
	return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
}

function distribution(runs, field) {
	const values = runs.map(run => run[field]).filter(n => typeof n === "number");
	const average = mean(values);
	values.sort((left, right) => left - right);
	const middle = (values.length - 1) / 2;
	const median = values.length ? (values[Math.floor(middle)] + values[Math.ceil(middle)]) / 2 : null;
	return { average, median };
}

export function summarize(runs, attempts) {
	const passed = runs.filter(run => run.ok);
	const latency = distribution(passed, "ttftMs");
	const speed = distribution(passed, "tps");
	const failures = runs.filter(run => !run.ok).map(run => ({
		where: explainPhase(run), phase: run.phase ?? null, error: run.error, status: run.status,
	}));
	return {
		runs, attempts, failures, successes: passed.length,
		successRate: attempts ? passed.length / attempts : 0,
		totalMean: mean(passed.map(run => run.totalMs).filter(v => Number.isFinite(v) && v >= 0)),
		ttftAvg: latency.average, ttftMedian: latency.median,
		tpsAvg: speed.average, tpsMedian: speed.median,
	};
}

export async function bench(cfg, model, scheme) {
	const { rounds, concurrency, signal } = cfg;
	const runs = [];
	let remaining = rounds;
	async function worker() {
		while (remaining > 0 && !signal?.aborted) {
			remaining--;
			try {
				const result = await streamCall(cfg, model, scheme);
				runs.push(result);
			} catch (error) {
				runs.push({ ok: false, error: error.message, text: "", totalMs: 0, ttftMs: null, status: 0 });
			}
		}
	}
	const count = Math.ceil(Math.min(rounds, concurrency));
	await Promise.all(Array.from({ length: count }, worker));
	return summarize(runs, rounds);
}
