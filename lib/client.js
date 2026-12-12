/**
 * Mirrors the host's non-chat filter: suggesting an embedding or rerank model
 * here would hand the user a name that cannot answer a chat request.
 *
 * Declared at module top level, outside the factory, so the contract tests can
 * exercise it directly instead of grepping the source.
 */
const NON_CHAT_MODEL = /embed|rerank|whisper|tts|moderation|clip|dall-?e|bge-|m3e|gte-|audio|vision|speech|transcri/i;

/** Pick the most useful model names to offer as one-click chips. */
function chatModelNames(names, limit) {
	const seen = new Set();
	const chat = [];
	const rest = [];
	for (const raw of Array.isArray(names) ? names : []) {
		const name = typeof raw === "string" ? raw.trim() : "";
		if (name === "" || seen.has(name)) continue;
		seen.add(name);
		(NON_CHAT_MODEL.test(name) ? rest : chat).push(name);
	}
	chat.sort();
	// Only fall back to embedding/rerank names when the provider offers nothing
	// else: an empty chip row would silently hide why no model could be picked.
	return (chat.length > 0 ? chat : rest).slice(0, limit);
}

/**
 * Settings worth remembering between runs.
 *
 * `base`, `model` and `preset` are deliberately excluded. This tool's job is
 * "I just got a NEW address, go check it" — restoring yesterday's address into
 * the box is exactly how you end up testing the wrong API without noticing,
 * because a pre-filled field looks like something the app filled in for you.
 * `preset` goes with them: leaving it restored made every fresh open look like
 * the tool had decided which provider the user belongs to.
 */
const PERSISTED_KEYS = [
	"api", "timeout", "rounds", "concurrency", "prompt", "proxy", "insecure",
];

/**
 * Model IDs are not portable, and not even stable per vendor: the same model
 * is deepseek-ai/deepseek-v4.1-flash on NVIDIA, @cf/deepseek/… on Cloudflare,
 * deepseek-chat on DeepSeek's own API. There is therefore no example we could
 * put in the model box that would not be wrong for someone. The placeholder is
 * plain text pointing at where the real names are.
 */

// Registration identifiers never fall back to Math.random: without browser
// cryptography the safe degradation is to leave registration unavailable.
function registrationOperationId(cryptoApi) {
	if (typeof cryptoApi?.randomUUID === "function") return cryptoApi.randomUUID();
	if (typeof cryptoApi?.getRandomValues !== "function") return null;
	const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
	bytes[6] = (bytes[6] & 15) | 64;
	bytes[8] = (bytes[8] & 63) | 128;
	const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function registrationEligible(result) {
	return result?.ok === true && result?.stages?.sample?.ok === true
		&& typeof result?.registration?.token === "string" && result.registration.token !== "" && !result.registration.code;
}

window.__ModuleLoader__.load({
	id: "dsh-api-detect",
	factory: (require) => {
		/* Everything below runs inside this guard. The browser module loader has
		 * no per-plugin try/catch: an exception escaping this factory takes the
		 * whole Web shell down, and the failure names no plugin. That is exactly
		 * how the first released version broke the app. A degraded no-op module
		 * costs one missing panel; an uncaught throw costs every panel. */
		try {
			const react = require("react");

		/* ------------------------------------------------------------------ *
		 * 手写 createElement：本文件由浏览器直接执行，没有编译步骤，
		 * 所以不能用 JSX 语法。
		 * ------------------------------------------------------------------ */
		const el = (type, props, ...kids) => react.createElement(type, props, ...kids);
		const { useState, useEffect, useRef, useMemo, useCallback } = react;

		const PANEL_ID = "api-detect";
		const PANEL_ORDER = 35;
		const NS = "dsh-api-detect";
		const PREFS_KEY = "dsh-api-detect:prefs:v1";

		/* Route paths are DOCUMENT-RELATIVE on purpose (no leading slash): the
		 * harness serves the GUI with `<base href="./">`, so a root-absolute
		 * `/api/...` escapes that prefix and never reaches the host route. */
		const API = {
			probe: "api/dsh-api-detect/probe",
			health: "api/dsh-api-detect/health",
			registration: "api/dsh-api-detect/registration",
		};

		// Entries carry an ASCII `sort` key and the list is sorted by it below.
		// Two rules decide that key, and both exist so the dropdown cannot
		// quietly reorder itself between releases:
		//
		//   * ASCII, never a collation call. `localeCompare("zh")` resolves through
		//     the host's ICU build, so the same plugin can order the same list
		//     differently on two machines. An order that depends on the host is
		//     worse than plain A-Z.
		//   * Chinese-named and English-named vendors stay in separate blocks.
		//     Interleaving them by one key buried 百川 between Baseten and Cerebras
		//     and pushed 火山引擎 behind Hyperbolic, which just reads as arbitrary.
		//     Two blocks keep each section internally consistent, so someone
		//     scanning for either group only ever moves in one direction.
		//
		// So `sort` is `cn-<pinyin initial>` or `en-<leading letter>`, and 自定义
		// takes `zzz` to pin itself LAST as the escape hatch — a vendor missing
		// from this list is still reachable that way.
		//
		// Presets carry a BASE URL only — never a model ID, and `hints` is always
		// empty. They used to hold hand-written model names ("gpt-4o-mini",
		// "qwen-plus", "meta/llama-3.3-70b-instruct", …), which was actively
		// misleading: the same model is deepseek-ai/deepseek-v4.1-flash on NVIDIA,
		// @cf/deepseek/… on Cloudflare and deepseek-chat on DeepSeek's own API, and
		// relays rename on top of that. A stale chip looks authoritative and walks
		// the user into a 400. The provider's own /models response is the only
		// source that cannot rot, so chips come from the probe result (see
		// `modelChips`) and a blank `model` is what triggers that lookup.
		//
		// A base URL here is a starting point, not a verified promise: vendors
		// move hosts without announcement. tests/check_providers.mjs re-checks the
		// whole list against the live endpoints when you want to trust it again.
		const PRESETS = [
			// ============ 第一梯队：中文服务商，按拼音首字母 A-Z ============
			// A — a-li-yun
			{ id: "dashscope", label: "阿里云百炼 DashScope（通义千问）", api: "openai", base: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "", hints: [], sort: "cn-a" },
			// B — bai-chuan
			{ id: "baichuan", label: "百川智能 Baichuan", api: "openai", base: "https://api.baichuan-ai.com/v1", model: "", hints: [], sort: "cn-b" },
			// G — gui-ji-liu-dong
			{ id: "siliconflow", label: "硅基流动 SiliconFlow", api: "openai", base: "https://api.siliconflow.cn/v1", model: "", hints: [], sort: "cn-g" },
			// H — huo-shan
			{ id: "volcengine", label: "火山引擎（豆包）", api: "openai", base: "https://ark.cn-beijing.volces.com/api/v3", model: "", hints: [], sort: "cn-h" },
			// J — jie-tiao-xing-chen
			{ id: "jietiao", label: "阶跃星辰 StepFun", api: "openai", base: "https://api.stepfun.com/v1", model: "", hints: [], sort: "cn-j" },
			// M — mo-zha
			{ id: "modelscope", label: "魔搭 ModelScope", api: "openai", base: "https://api-inference.modelscope.cn/v1", model: "", hints: [], sort: "cn-m1" },
			// M — mi-ni-max
			{ id: "minimax", label: "MiniMax 海螺", api: "openai", base: "https://api.minimax.chat/v1", model: "", hints: [], sort: "cn-m2" },
			// S — shang-tang
			{ id: "sensenova", label: "商汤 SenseNova", api: "openai", base: "https://token.sensenova.cn/v1", model: "", hints: [], sort: "cn-s" },
			// X — xun-fei
			{ id: "xfeng", label: "讯飞星火 Spark", api: "openai", base: "https://spark-api-open.xf-yun.com/v1", model: "", hints: [], sort: "cn-x" },
			// Y — yue-zhi-an-mian
			{ id: "moonshot", label: "月之暗面 Moonshot（Kimi）", api: "openai", base: "https://api.moonshot.cn/v1", model: "", hints: [], sort: "cn-y" },
			// Z — zhi-pu
			{ id: "zhipu", label: "智谱 AI（GLM）", api: "openai", base: "https://open.bigmodel.cn/api/paas/v4", model: "", hints: [], sort: "cn-z" },

			// ============ 第二梯队：英文服务商，按字母 A-Z ============
			{ id: "anthropic", label: "Anthropic 官方", api: "anthropic", base: "https://api.anthropic.com/v1", model: "", hints: [], sort: "en-a" },
			{ id: "baseten", label: "Baseten", api: "openai", base: "https://inference.baseten.ai/v1", model: "", hints: [], sort: "en-b" },
			{ id: "cerebras", label: "Cerebras", api: "openai", base: "https://api.cerebras.ai/v1", model: "", hints: [], sort: "en-c" },
			{ id: "chutes", label: "Chutes AI", api: "openai", base: "https://llm.chutes.ai/v1", model: "", hints: [], sort: "en-ch" },
			// The path segment must be the account id, so this one cannot be a working
			// URL out of the box — it is a labelled starting point.
			{ id: "cloudflare", label: "Cloudflare Workers AI", api: "openai", base: "https://api.cloudflare.com/client/v4/accounts/你的账户ID/ai/v1", model: "", hints: [], sort: "en-cl" },
			{ id: "deepinfra", label: "DeepInfra", api: "openai", base: "https://api.deepinfra.com/v1/openai", model: "", hints: [], sort: "en-d1" },
			{ id: "deepseek", label: "DeepSeek 深度求索", api: "openai", base: "https://api.deepseek.com/v1", model: "", hints: [], sort: "en-d2" },
			{ id: "deepseek-anthropic", label: "DeepSeek（Anthropic 原生接口）", api: "anthropic", base: "https://api.deepseek.com/anthropic", model: "", hints: [], sort: "en-d3" },
			{ id: "featherless", label: "Featherless", api: "openai", base: "https://api.featherless.ai/v1", model: "", hints: [], sort: "en-f1" },
			{ id: "fireworks", label: "Fireworks AI", api: "openai", base: "https://api.fireworks.ai/inference/v1", model: "", hints: [], sort: "en-f2" },
			{ id: "gemini", label: "Google Gemini（原生接口）", api: "gemini", base: "https://generativelanguage.googleapis.com/v1beta", model: "", hints: [], sort: "en-g1" },
			{ id: "groq", label: "Groq", api: "openai", base: "https://api.groq.com/openai/v1", model: "", hints: [], sort: "en-g2" },
			{ id: "hyperbolic", label: "Hyperbolic", api: "openai", base: "https://api.hyperbolic.xyz/v1", model: "", hints: [], sort: "en-h" },
			{ id: "llamacpp", label: "llama.cpp / one-api（本地）", api: "openai", base: "http://localhost:8080/v1", model: "", hints: [], sort: "en-l1" },
			{ id: "lmstudio", label: "LM Studio（本地）", api: "openai", base: "http://localhost:1234/v1", model: "", hints: [], sort: "en-l2" },
			{ id: "mistral", label: "Mistral AI", api: "openai", base: "https://api.mistral.ai/v1", model: "", hints: [], sort: "en-m" },
			{ id: "nebius", label: "Nebius AI Studio", api: "openai", base: "https://api.studio.nebius.ai/v1", model: "", hints: [], sort: "en-n1" },
			{ id: "nvidia", label: "NVIDIA NIM（英伟达）", api: "openai", base: "https://integrate.api.nvidia.com/v1", model: "", hints: [], sort: "en-n2" },
			{ id: "novita", label: "Novita AI", api: "openai", base: "https://api.novita.ai/v3/openai", model: "", hints: [], sort: "en-n3" },
			{ id: "ollama", label: "Ollama（本地）", api: "openai", base: "http://localhost:11434/v1", model: "", hints: [], sort: "en-o1" },
			{ id: "openai", label: "OpenAI", api: "openai", base: "https://api.openai.com/v1", model: "", hints: [], sort: "en-o2" },
			{ id: "openrouter", label: "OpenRouter", api: "openai", base: "https://openrouter.ai/api/v1", model: "", hints: [], sort: "en-o3" },
			{ id: "perplexity", label: "Perplexity", api: "openai", base: "https://api.perplexity.ai", model: "", hints: [], sort: "en-p" },
			{ id: "sambanova", label: "SambaNova", api: "openai", base: "https://api.sambanova.ai/v1", model: "", hints: [], sort: "en-s" },
			{ id: "together", label: "Together AI", api: "openai", base: "https://api.together.xyz/v1", model: "", hints: [], sort: "en-t" },
			{ id: "xai", label: "xAI Grok", api: "openai", base: "https://api.x.ai/v1", model: "", hints: [], sort: "en-x" },

			// ============ 兜底：固定在最后 ============
			{ id: "custom", label: "自定义 / 其他（OpenAI 兼容）", api: "openai", base: "", model: "", hints: [], sort: "zzz" },
		].sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));

		const DEFAULT_PROMPT = "用一句话介绍你自己。";

		/* ============================ 国际化 ============================ */

		const zh = {
			"entry.label": "API 检测",
			"page.title": "API 检测",
			"page.subtitle": "填好地址和 Key，点一下按钮，告诉你这个 API 到底能不能用、快不快。",
			"form.provider": "服务商",
			"form.provider.help": "选错没关系，可自行修改地址和模型。",
			"form.base": "API 地址",
			"form.base.help": "只填域名就行，我自动补成 /v1；已带路径的按原样使用。",
			"form.key": "API Key",
			"form.key.help": "仅检测不保存 Key；确认添加后由 DSH 凭据服务保存。",
			"form.key.show": "显示",
			"form.key.hide": "隐藏",
			"form.model": "模型名",
			"form.model.help": "留空即可——我会从服务商的模型列表里自动挑一个能对话的。",
			"form.api": "接口协议",
			"protocol.openai": "OpenAI 兼容（绝大多数服务商）",
			"protocol.anthropic": "Anthropic 原生",
			"protocol.gemini": "Google Gemini 原生",
			"form.api.help": "OpenAI 兼容＝绝大多数服务商（DeepSeek、Kimi、智谱…）都用这套格式，选它就行；只有 Anthropic、Gemini 官方接口才选后面两项。",
			"adv.summary": "高级设置（一般不用动）",
			"adv.timeout": "超时（毫秒）",
			"adv.rounds": "测速次数",
			"adv.rounds.help": "越多越准但越慢；建议 3 次。",
			"adv.concurrency": "并发数",
			"adv.concurrency.help": "并发请求数；默认 1 更真实。",
			"adv.prompt": "测试问题",
			"adv.proxy": "代理地址",
			"adv.proxy.help": "仅在需要代理时填写；留空为直连。",
			"adv.insecure": "跳过证书校验（不建议）",
			"run": "开始检测",
			"running": "正在检测…",
			"cancel": "停止",
			"reset": "清空结果",
			"copy": "复制报告",
			"copied": "已复制",
			"foot.key": "仅检测不保存 Key；确认添加到模型后，DSH 才保存凭据。地址、模型和 Key 不会记入本页偏好。",
			"reg.add": "添加到模型",
			"reg.title": "确认添加到 DSH 模型",
			"reg.notice": "以下为成功检测的只读快照。确认后 DSH 保存配置及凭据；关闭确认区不会撤销已经提交的操作。",
			"reg.providerId": "服务商 ID",
			"reg.displayName": "显示名称",
			"reg.idHelp": "小写字母开头，仅含小写字母、数字及单个连字符分隔的字段，不以连字符结尾。",
			"reg.nameHelp": "去除首尾空白后填写；实际校验以宿主为准。",
			"reg.baseURL": "API 地址",
			"reg.protocol": "协议",
			"reg.modelId": "模型 ID",
			"reg.profile": "配置档案",
			"reg.confirm": "确认添加",
			"reg.close": "关闭",
			"reg.cancel": "取消",
			"reg.successDetails": "已添加提供商 {provider} 和模型 {model}。",
			"reg.checking": "正在检查宿主能力…",
			"reg.processing": "处理中，检测表单和关闭操作暂时锁定。请等待结果。",
			"reg.saved": "已添加到模型。",
			"reg.refreshFailed": "配置及凭据已保存，模型目录刷新失败；请重试刷新，无需再次创建。",
			"reg.unknown": "保存状态不明。请查询同一操作的状态，勿重复添加。",
			"reg.pending": "宿主仍在处理，请查询状态。",
			"reg.failed": "添加失败。修改检测参数或重新检测后再试。",
			"reg.query": "查询状态",
			"reg.refresh": "重试刷新目录",
			"reg.settings": "请从侧栏打开「设置 → 模型」查看配置。",
			"reg.openSettings": "前往模型设置",
			"reg.credentialRetained": "本操作专用的凭据可能已经留存；此次操作没有删除共享凭据。请到 DSH 凭据管理核查后，再重新检测。",
			"reg.retest": "请先完成一次成功的对话检测。",
			"reg.crypto": "浏览器安全随机数不可用，无法安全创建操作 ID。",
			"reg.error.host-unsupported": "当前宿主不支持添加到模型，原有检测仍可使用。",
			"reg.error.forbidden": "当前连接无权保存模型配置。",
			"reg.error.profile-changed": "配置档案已切换，请重新检测。",
			"reg.error.expired": "检测凭证已过期，请重新检测。",
			"reg.error.invalid-result": "检测结果无法用于添加，请重新检测。",
			"reg.error.parameters-changed": "检测参数已经改动，请重新检测。",
			"reg.error.unsupported-protocol": "宿主暂不支持保存这个接口协议。",
			"reg.error.unsupported-auth": "宿主暂不支持保存这种认证方式。",
			"reg.error.unsupported-proxy": "宿主暂不支持保存此代理配置。",
			"reg.error.unsupported-tls": "宿主暂不支持保存此证书校验配置。",
			"reg.error.invalid-id": "服务商 ID 无效，请检查长度和字符。",
			"reg.error.invalid-name": "显示名称无效，请检查长度和内容。",
			"reg.error.provider-conflict": "该服务商 ID 已存在，请换一个 ID 后重试。",
			"reg.error.credential-failed": "凭据保存失败，请重新检测后再试。",
			"reg.error.credential-retained": "添加未完成，本操作创建的独占凭据可能仍然留存。请先到「设置 → 模型」核查，再重新检测。",
			"reg.error.config-failed": "模型配置保存失败，请重新检测后再试。",
			"reg.error.unknown": "无法确认操作结果，请查询状态。",
			"reg.error.refresh-failed": "配置已保存，但模型目录刷新失败。",
			"reg.error.busy": "这个检测结果已有提交操作，请查询原操作状态。",
			"foot.needInput": "先把上面的「API 地址」和「API Key」填上，按钮就能点了。",
			"prog.running": "检测中",
			"prog.done": "检测完成",
			"running.body": "正在逐层探测网络、Key、真实对话和速度。",
			"prog.failed": "检测结束（有失败项）",
			"stage.network": "① 网络通不通",
			"stage.auth": "② Key 和模型对不对",
			"stage.probe": "③ 能不能真的说话",
			"stage.speed": "④ 快不快、稳不稳",
			"model.title": "这次测的是哪个模型",
			"model.yours": "这是你自己填的模型名，测的就是它。",
			"model.auto": "这是替你从服务商列表里挑的一个，不是你指定的。如果这不是你打算用的模型，回到上面「模型名」里改成你要的那个。",
			"form.model.chiplabel": "该地址实际提供的模型（点一下填入）：",
			"form.model.placeholder": "查该服务商的文档，或留空自动挑",
			"form.model.warn": "",
			"form.model.chip.title": "点一下把这个模型名填进上面的输入框",
			"models.more": "点击填入模型名；共 {count} 个，此处显示前 14 个。",
			"metric.ttft": "首字延迟",
			"metric.tps": "输出速度",
			"metric.tps.unit": "字/秒",
			"report.phase": "卡在哪一步",
			"report.notRun": "未进入对话测试",
			"report.model": "测试用的模型",
			"report.unknownModel": "（未确定）",
			"report.auto": "（自动挑选，非你指定）",
			"report.notice": "模型名提示",
			"report.diagnosis": "请求阶段诊断",
			"report.none": "无",
			"report.detail": "细节",
			"report.raw": "服务商原文",
			"metric.rate": "成功率",
			"metric.ttft.help": "从回车到首字的等待时间，影响等待感。",
			"metric.tps.help": "模型每秒输出字符数，影响阅读流畅度。",
			"metric.tps.unmeasurable": "这次整块返回，测不出逐字输出速度",
			"metric.rate.help": "成功率越高越可靠。",
			"sample.title": "模型实际说的话",
			"sample.none": "这次没有拿到正文。",
			"fail.title": "失败记录",
			"fail.none": "全部成功，没有失败。",
			"models.title": "服务商提供的模型",
			"checks.title": "检测流程",
			"state.ok": "完成",
			"state.fail": "需关注",
			"state.running": "进行中",
			"state.waiting": "等待中",
			"state.stopped": "已停止",
			"state.skipped": "未执行",
			"workbench.title": "诊断工作台",
			"workbench.technical": "技术详情",
			"workbench.models": "本次返回 {count} 个模型；在配置区选择模型",
			"idle.title": "还没开始",
			"idle.body": "填完上面的地址和 Key，点「开始检测」。",
			"t.good": "很好",
			"t.fair": "还行",
			"t.slow": "偏慢",
			"t.bad": "很差",
			"t.none": "—",
			"s.fast": "几乎不用等",
			"s.wait": "有一点等待",
			"s.slow": "明显在等回复",
			"s.terrible": "等得太久了",
			"p.read": "读起来像看现成文字",
			"p.ok": "读起来挺顺",
			"p.slow": "有点一个字一个字蹦",
			"p.bad": "慢到影响阅读",
			"r.steady": "非常稳",
			"r.stable": "基本稳",
			"r.flaky": "偶尔会抽风",
			"r.bad": "经常失败",
			"tag.auto": "自动挑的",
			"tag.you": "你填的",
		};

		const en = {
			"entry.label": "API Check",
			"page.title": "API Check",
			"page.subtitle": "Fill in the endpoint and key, press the button, and find out whether this API works and how fast it is.",
			"form.provider": "Provider",
			"form.provider.help": "Provider choice doesn't matter; you can edit the fields below.",
			"form.base": "API address",
			"form.base.help": "Just the host is enough (/v1 is appended); a full path is used as-is.",
			"form.key": "API key",
			"form.key.help": "Checking does not store the key. Confirming Add saves it through DSH credentials.",
			"form.key.show": "Show",
			"form.key.hide": "Hide",
			"form.model": "Model name",
			"form.model.help": "Leave blank — I'll pick a working chat model from the provider's own list.",
			"form.api": "Protocol",
			"protocol.openai": "OpenAI-compatible (most providers)",
			"protocol.anthropic": "Anthropic native",
			"protocol.gemini": "Google Gemini native",
			"form.api.help": "OpenAI-compatible covers most providers (DeepSeek, Kimi, Zhipu…). Only Anthropic and Gemini official APIs need the other two.",
			"adv.summary": "Advanced (usually not needed)",
			"adv.timeout": "Timeout (ms)",
			"adv.rounds": "Speed-test rounds",
			"adv.rounds.help": "More rounds = more accurate but slower; 3 rounds sufficient.",
			"adv.concurrency": "Concurrency",
			"adv.concurrency.help": "Concurrent requests; default 1 for real-world.",
			"adv.prompt": "Test prompt",
			"adv.proxy": "Proxy",
			"adv.proxy.help": "Set only if using proxy; blank for direct.",
			"adv.insecure": "Skip certificate validation (not recommended)",
			"run": "Run check",
			"running": "Checking…",
			"cancel": "Stop",
			"reset": "Clear result",
			"copy": "Copy report",
			"copied": "Copied",
			"foot.key": "Checking does not store the key. DSH saves credentials only after you confirm Add. This page does not remember the key, address or model.",
			"reg.add": "Add to models",
			"reg.title": "Confirm adding to DSH models",
			"reg.notice": "This is the read-only snapshot of the successful check. Confirmation saves configuration and credentials in DSH. Closing this area does not undo an operation already submitted.",
			"reg.providerId": "Provider ID",
			"reg.displayName": "Display name",
			"reg.idHelp": "Start with a lowercase letter, then use lowercase letters or digits separated by single hyphens; no trailing hyphen.",
			"reg.nameHelp": "Leading and trailing spaces are trimmed; the host makes the final validation decision.",
			"reg.baseURL": "API address",
			"reg.protocol": "Protocol",
			"reg.modelId": "Model ID",
			"reg.profile": "Profile",
			"reg.confirm": "Confirm Add",
			"reg.close": "Close",
			"reg.cancel": "Cancel",
			"reg.successDetails": "Added provider {provider} and model {model}.",
			"reg.checking": "Checking host capabilities…",
			"reg.processing": "Processing. Check inputs and closing are temporarily locked. Please wait for the result.",
			"reg.saved": "Added to models.",
			"reg.refreshFailed": "Configuration and credentials were saved, but the model catalog could not refresh. Retry refresh without creating again.",
			"reg.unknown": "Save status is unknown. Query this operation before trying to add again.",
			"reg.pending": "The host is still processing. Query the status again.",
			"reg.failed": "Add failed. Change check parameters or run a new check to try again.",
			"reg.query": "Query status",
			"reg.refresh": "Retry catalog refresh",
			"reg.settings": "Open Settings → Models from the sidebar to inspect the configuration.",
			"reg.openSettings": "Open model settings",
			"reg.credentialRetained": "Credentials dedicated to this operation may have been retained. This operation did not delete shared credentials. Inspect DSH credential management before running a new check.",
			"reg.retest": "Complete a successful conversation check first.",
			"reg.crypto": "Secure browser randomness is unavailable; an operation ID cannot be created safely.",
			"reg.error.host-unsupported": "This host cannot add models. Existing API checks remain available.",
			"reg.error.forbidden": "This connection cannot save model configuration.",
			"reg.error.profile-changed": "The profile changed. Run a new check.",
			"reg.error.expired": "The check credential expired. Run a new check.",
			"reg.error.invalid-result": "This result cannot be added. Run a new check.",
			"reg.error.parameters-changed": "Check parameters changed. Run a new check.",
			"reg.error.unsupported-protocol": "The host cannot save this protocol yet.",
			"reg.error.unsupported-auth": "The host cannot save this authentication method yet.",
			"reg.error.unsupported-proxy": "The host cannot save this proxy configuration yet.",
			"reg.error.unsupported-tls": "The host cannot save this TLS configuration yet.",
			"reg.error.invalid-id": "Invalid provider ID. Check its length and characters.",
			"reg.error.invalid-name": "Invalid display name. Check its length and content.",
			"reg.error.provider-conflict": "That provider ID already exists. Choose another ID and retry.",
			"reg.error.credential-failed": "Credentials could not be saved. Run a new check before retrying.",
			"reg.error.credential-retained": "Add did not complete. Credentials created exclusively for this operation may remain. Inspect Settings → Models before running a new check.",
			"reg.error.config-failed": "Model configuration could not be saved. Run a new check before retrying.",
			"reg.error.unknown": "The operation result is unknown. Query its status.",
			"reg.error.refresh-failed": "Configuration was saved, but the model catalog could not refresh.",
			"reg.error.busy": "An operation already uses this result. Query the original operation.",
			"foot.needInput": "Fill in the API address and API key above to enable the button.",
			"prog.running": "Checking",
			"prog.done": "Check complete",
			"running.body": "Checking network, key, streaming and speed layer by layer.",
			"prog.failed": "Finished with failures",
			"stage.network": "1. Is the network reachable?",
			"stage.auth": "2. Are the key and model right?",
			"stage.probe": "3. Can it actually talk?",
			"stage.speed": "4. How fast and stable?",
			"model.title": "Which model this test used",
			"model.yours": "This is the model name you entered — that is what got tested.",
			"model.auto": "Auto-picked from the provider's list, not chosen by you. If it isn't the model you plan to use, change it in the model field above.",
			"form.model.warn": "",
			"form.model.chiplabel": "Models this address actually offers (click to fill):",
			"form.model.placeholder": "check your provider's docs, or leave blank",
			"form.model.chip.title": "Click to fill this model name into the field above",
			"models.more": "Click to fill model field; {count} total, showing first 14.",
			"metric.ttft": "Time to first token",
			"metric.tps": "Output speed",
			"metric.tps.unit": "chars/s",
			"report.phase": "Request phase",
			"report.notRun": "Conversation test not run",
			"report.model": "Tested model",
			"report.unknownModel": "(undetermined)",
			"report.auto": "(automatically selected)",
			"report.notice": "Model notice",
			"report.diagnosis": "Request diagnosis",
			"report.none": "None",
			"report.detail": "Details",
			"report.raw": "Provider response",
			"metric.rate": "Success rate",
			"metric.ttft.help": "Time to first character; affects waiting perception.",
			"metric.tps.help": "Output speed; affects reading smoothness.",
			"metric.tps.unmeasurable": "Arrived in one piece this time, so output speed can't be measured",
			"metric.rate.help": "Success rate; higher means more reliable.",
			"sample.title": "What the model actually said",
			"sample.none": "No body text came back this time.",
			"fail.title": "Failures",
			"fail.none": "All rounds succeeded.",
			"models.title": "Models offered by the provider",
			"checks.title": "Check workflow",
			"state.ok": "Done",
			"state.fail": "Review",
			"state.running": "Running",
			"state.waiting": "Waiting",
			"state.stopped": "Stopped",
			"state.skipped": "Not run",
			"workbench.title": "Diagnostic workbench",
			"workbench.technical": "Technical details",
			"workbench.models": "{count} models returned; select in configuration",
			"idle.title": "Nothing run yet",
			"idle.body": "Fill in the address and key above, then press Run check.",
			"t.good": "Great",
			"t.fair": "OK",
			"t.slow": "Slow",
			"t.bad": "Bad",
			"t.none": "—",
			"s.fast": "Almost no waiting",
			"s.wait": "A little waiting",
			"s.slow": "Noticeably waiting",
			"s.terrible": "Waiting far too long",
			"p.read": "Reads like finished text",
			"p.ok": "Reads smoothly",
			"p.slow": "A bit letter-by-letter",
			"p.bad": "Slow enough to hurt",
			"r.steady": "Rock solid",
			"r.stable": "Mostly solid",
			"r.flaky": "Flaky at times",
			"r.bad": "Fails often",
			"tag.auto": "auto-picked",
			"tag.you": "yours",
		};

		let runtimeT;
		function setRuntimeTranslate(t) {
			runtimeT = t;
		}
		function tt(key, values) {
			if (runtimeT !== void 0) {
				const out = runtimeT(key, values);
				if (typeof out === "string" && out !== key) return out;
			}
			let text = zh[key] ?? key;
			if (values !== void 0) {
				for (const [name, value] of Object.entries(values)) text = text.replaceAll(`{${name}}`, String(value));
			}
			return text;
		}

		/* ============================== 样式 ============================== */

		const CSS = `
.dshap-container{container:dshap-panel / inline-size;min-width:0;width:100%;height:100%}
.dshap-root{--dshap-bg:var(--dsw-alias-bg-base,Canvas);--dshap-surface:var(--dsw-alias-bg-module-platform,Canvas);--dshap-surface-2:var(--dsw-alias-interactive-bg-hover-solid,ButtonFace);--dshap-line:var(--dsw-alias-border-selected,GrayText);--dshap-line-soft:var(--dsw-alias-border-l4,GrayText);--dshap-text:var(--dsw-alias-label-primary,CanvasText);--dshap-muted:var(--dsw-alias-label-secondary,CanvasText);--dshap-soft:var(--dsw-alias-label-tertiary,GrayText);--dshap-action:var(--dsw-alias-label-primary,CanvasText);--dshap-action-text:var(--dsw-alias-bg-base,Canvas);color:var(--dshap-text);font:400 15px/1.5 Inter,"Segoe UI",Arial,sans-serif;display:grid;grid-template-columns:minmax(280px,364px) minmax(0,1fr);gap:12px;align-items:stretch;min-width:0;max-height:100vh;overflow-y:auto;overflow-x:hidden;padding:12px 0;background:var(--dshap-bg)}
.dshap-page-head,.dshap-column-title{grid-column:1/-1}
.dshap-column-title{display:grid;grid-template-columns:minmax(280px,364px) minmax(0,1fr);gap:12px;padding:0 24px}
.dshap-column-title .dshap-hrow{margin:0;color:var(--dshap-muted);font-size:14px;font-weight:400}
.dshap-root *{box-sizing:border-box;min-width:0}
.dshap-workspace fieldset{margin:0;padding:0;border:0;min-inline-size:0}
.dshap-config .dshap-foot,.dshap-section-title{overflow-wrap:anywhere}
.dshap-work-title{font-size:21px;font-weight:480}
.dshap-workspace .dshap-m-top{flex-wrap:wrap}
.dshap-config,.dshap-workspace{background:var(--dshap-surface);border-radius:12px;padding:24px;min-width:0}.dshap-config{margin:0;border:0;min-inline-size:0}
.dshap-config{display:flex;flex-direction:column;gap:16px}
.dshap-config .dshap-grid2{grid-template-columns:minmax(0,1fr)}
.dshap-workspace{display:flex;flex-direction:column;gap:0}
.dshap-head{display:flex;flex-direction:column;gap:4px;padding-bottom:16px;border-bottom:1px solid var(--dshap-line)}
.dshap-title{margin:0;color:var(--dshap-text);font-size:28px;font-weight:480;line-height:1.2;letter-spacing:.01em}
.dshap-sub{margin:0;color:var(--dshap-muted);font-size:14px;line-height:1.5}
.dshap-field{display:flex;flex-direction:column;gap:8px;min-width:0}
.dshap-lab{display:flex;align-items:baseline;gap:8px;color:var(--dshap-muted);font-size:14px;font-weight:400;line-height:1.35}
.dshap-help{color:var(--dshap-muted);font-size:12px;font-weight:400;line-height:1.5}
.dshap-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.dshap-input,.dshap-select{width:100%;min-height:44px;padding:10px 16px;border-radius:32px;border:1px solid var(--dshap-line-soft);background:var(--dshap-surface-2);color:var(--dshap-text);font:400 14px/1.4 Inter,"Segoe UI",Arial,sans-serif;outline:none}
.dshap-input::placeholder{color:var(--dshap-muted);opacity:1}
.dshap-input:focus,.dshap-select:focus{border-color:var(--dshap-text);box-shadow:0 0 0 2px color-mix(in srgb,var(--dshap-text) 20%,transparent)}
.dshap-select{appearance:auto}
.dshap-keywrap{display:flex;gap:8px;align-items:center;min-width:0}
.dshap-keywrap .dshap-input{flex:1;min-width:0}
.dshap-mini{flex:none;min-height:40px;padding:8px 16px;border-radius:40px;border:1px solid var(--dshap-text);background:transparent;color:var(--dshap-text);font:400 14px/1.3 Inter,"Segoe UI",Arial,sans-serif;cursor:pointer}
.dshap-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.dshap-btn{min-height:48px;padding:12px 24px;border:0;border-radius:32px;background:var(--dshap-action);color:var(--dshap-action-text);font:400 16px/1.2 Inter,"Segoe UI",Arial,sans-serif;cursor:pointer;transition:filter .15s ease}
.dshap-btn:hover:not(:disabled){filter:brightness(1.08)}
.dshap-btn:focus-visible,.dshap-mini:focus-visible,.dshap-chip-btn:focus-visible{outline:2px solid var(--dshap-text);outline-offset:2px}
.dshap-btn:disabled{opacity:1;cursor:default;background:transparent;border:1px solid var(--dshap-line);border-color:var(--dshap-line);color:var(--dshap-muted);font-weight:400}
.dshap-btn-ghost{min-height:40px;padding:8px 20px;border:1px solid var(--dshap-text);border-radius:40px;background:transparent;color:var(--dshap-text);font-size:14px}
.dshap-btn-ghost:hover:not(:disabled){background:color-mix(in srgb,var(--dshap-text) 8%,transparent);filter:none}
.dshap-foot{color:var(--dshap-muted);font-size:14px;line-height:1.5}
.dshap-adv{padding:12px 0;border-top:1px solid var(--dshap-line);border-bottom:1px solid var(--dshap-line)}
.dshap-adv>summary{cursor:pointer;padding:4px 0;color:var(--dshap-text);font-size:16px;font-weight:480;list-style:none}
.dshap-adv>summary::-webkit-details-marker{display:none}
.dshap-adv>summary::after{content:"＋";float:right;color:var(--dshap-muted)}
.dshap-adv[open]>summary::after{content:"−"}
.dshap-advbody{display:flex;flex-direction:column;gap:16px;padding:16px 0 4px}
.dshap-toggle{display:flex;align-items:center;gap:12px;color:var(--dshap-muted);font-size:14px;cursor:pointer}
.dshap-toggle input{width:20px;height:20px;accent-color:var(--dshap-text)}
.dshap-chips{display:flex;flex-wrap:wrap;gap:8px}
.dshap-chip{max-width:100%;overflow-wrap:anywhere;white-space:normal;padding:8px 16px;border-radius:40px;background:var(--dshap-surface-2);color:var(--dshap-text);font-size:12px}
.dshap-chip-btn{border:1px solid transparent;cursor:pointer;font-family:inherit;line-height:1.4}
.dshap-chip-on{border-color:var(--dshap-text);background:transparent}
.dshap-hintrow{display:flex;flex-direction:column;gap:8px;margin-top:8px}
.dshap-hintlabel,.dshap-modelwarn{margin:0;color:var(--dshap-muted);font-size:12px;line-height:1.5}
.dshap-workhead{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-bottom:20px;border-bottom:1px solid var(--dshap-line)}
.dshap-workhead .dshap-hrow{font-size:21px}
.dshap-workmeta{color:var(--dshap-muted);font-size:14px;text-align:right}
.dshap-verdict{display:flex;flex-direction:column;gap:8px;margin-top:20px;padding:20px 24px;border-radius:12px;background:var(--dshap-surface-2);color:var(--dshap-text)}
.dshap-primary-next{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:16px;padding-bottom:14px;border-bottom:1px solid var(--dshap-line)}
.dshap-v-head{display:flex;align-items:center;gap:12px;font-size:21px;font-weight:480;line-height:1.25}
.dshap-v-head::before{content:"";width:12px;height:12px;flex:none;border-radius:50%;background:currentColor}
.dshap-v-list{margin:0;padding-left:24px;color:var(--dshap-muted);font-size:14px;line-height:1.5}
.dshap-v-good,.dshap-v-ok,.dshap-v-slow,.dshap-v-bad,.dshap-v-idle,.dshap-v-running{background:var(--dshap-surface-2);border:0}
.dshap-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0;margin-top:16px;padding:16px 0;border-radius:12px;background:var(--dshap-surface-2)}
.dshap-metric{display:grid;grid-template-columns:1fr;gap:4px;padding:0 24px;border:0;border-radius:0;background:transparent}
.dshap-metric+.dshap-metric{border-left:1px solid var(--dshap-line)}
.dshap-m-top{display:flex;align-items:baseline;justify-content:space-between;gap:8px}
.dshap-m-name,.dshap-m-note{color:var(--dshap-muted);font-size:12px;line-height:1.5}
.dshap-m-val{color:var(--dshap-text)!important;font-size:24px;font-weight:480;line-height:1.25;font-variant-numeric:tabular-nums}
.dshap-tag{color:var(--dshap-muted);font-size:12px}
.dshap-g-good,.dshap-g-fair,.dshap-g-slow,.dshap-g-bad,.dshap-g-none{color:var(--dshap-muted)}
.dshap-stage,.dshap-evidence,.dshap-diagnostics{padding:18px 0;border-bottom:1px solid var(--dshap-line)}
.dshap-stage-h,.dshap-hrow{margin:0 0 12px;color:var(--dshap-text);font-size:16px;font-weight:480;line-height:1.35}
.dshap-stage-list{display:flex;flex-direction:column;gap:0}
.dshap-checkrow{display:grid;grid-template-columns:12px minmax(120px,1.1fr) minmax(0,2fr) auto;gap:12px;align-items:baseline;padding:9px 0;border-bottom:1px solid var(--dshap-line-soft);color:var(--dshap-muted);font-size:14px;line-height:1.45}
.dshap-checkrow:last-child{border-bottom:0}
.dshap-dot{width:8px;height:8px;border-radius:50%;background:var(--dshap-muted)}
.dshap-s-ok .dshap-dot,.dshap-s-warn .dshap-dot,.dshap-s-fail .dshap-dot,.dshap-s-skip .dshap-dot,.dshap-s-run .dshap-dot{background:var(--dshap-text);box-shadow:0 0 0 2px var(--dshap-line)}
.dshap-cl{color:var(--dshap-text);font-weight:400}
.dshap-cd,.dshap-ms{color:var(--dshap-muted);overflow-wrap:anywhere}
.dshap-ms{font-variant-numeric:tabular-nums}
.dshap-checkrow>.dshap-dot{grid-column:1;grid-row:1}
.dshap-checkrow>.dshap-cl{grid-column:2;grid-row:1}
.dshap-checkrow>.dshap-cd{grid-column:3;grid-row:1}
.dshap-checkrow>.dshap-ms{grid-column:4;grid-row:1}
.dshap-checkrow>.dshap-tech{grid-column:2/-1;grid-row:2;overflow-wrap:anywhere}
.dshap-stage{margin-top:0}
.dshap-stage-h{display:block}
.dshap-section-title{display:flex;align-items:baseline;justify-content:space-between;gap:16px;margin-bottom:12px}
.dshap-section-title .dshap-hrow{margin:0}
.dshap-evidence{font-size:16px;line-height:1.5;color:var(--dshap-text)}
.dshap-sample{margin:8px 0 0;padding:0;border:0;border-radius:0;background:transparent;color:var(--dshap-text);font:400 16px/1.5 Inter,"Segoe UI",Arial,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto}
.dshap-where,.dshap-raw{margin-top:10px;color:var(--dshap-muted);font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.dshap-where{padding:0;border:0;background:transparent}
.dshap-raw{padding:16px;border-radius:12px;background:var(--dshap-surface-2);white-space:pre-wrap;max-height:180px;overflow:auto}
.dshap-failure-list{display:flex;flex-direction:column;gap:12px}
.dshap-failure{padding:12px 0;border-top:1px solid var(--dshap-line);color:var(--dshap-muted);font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.dshap-chip-btn:hover{border-color:var(--dshap-text)}
.dshap-hintlabel{margin-top:4px}
.dshap-warn{margin-top:8px;padding:12px 0;border-top:1px solid var(--dshap-line);border-radius:0;background:transparent;color:var(--dshap-text);font-size:14px;line-height:1.5}
.dshap-empty{color:var(--dshap-muted);font-size:14px}
.dshap-idle{display:flex;flex-direction:column;align-items:flex-start;gap:12px;padding:24px 0;color:var(--dshap-muted);text-align:left}
.dshap-idle-t{color:var(--dshap-text);font-size:18px;font-weight:480}
.dshap-idle-b{color:var(--dshap-muted);font-size:14px;max-width:62ch}
.dshap-confirm{margin:16px 0;padding:24px;border-radius:12px;background:var(--dshap-surface-2)}
.dshap-confirm .dshap-summary{display:grid;grid-template-columns:minmax(120px,auto) minmax(0,1fr);gap:8px 16px;margin:16px 0;color:var(--dshap-muted);font-size:14px}
.dshap-summary dt{color:var(--dshap-muted)}
.dshap-summary dd{margin:0;color:var(--dshap-text);overflow-wrap:anywhere}
.dshap-confirm input{min-height:48px}
.dshap-progress{display:flex;align-items:center;gap:12px;margin-top:16px;color:var(--dshap-muted);font-size:14px}
.dshap-progress-track{height:2px;flex:1;background:var(--dshap-line);overflow:hidden}
.dshap-progress-fill{height:100%;background:var(--dshap-text);transition:width .2s ease}
.dshap-progress-label{flex:none}
.dshap-root .dshap-prog-row{display:flex;align-items:center;gap:12px;margin-top:16px;opacity:1}
.dshap-root .dshap-prog-row:not(.dshap-prog-show){display:none}
.dshap-root .dshap-prog{height:2px;border-radius:0;background:var(--dshap-line);overflow:hidden;width:100%;position:relative}
.dshap-root .dshap-prog-fill{height:100%;border-radius:0;width:0;background:var(--dshap-text);transition:width .2s ease;position:relative;min-width:0}
.dshap-root .dshap-prog-fill::after{display:none}
.dshap-root .dshap-prog-done .dshap-prog-fill{background:var(--dshap-text)}
.dshap-prog-label,.dshap-prog-done .dshap-prog-label{opacity:1;color:var(--dshap-muted);font-size:14px;font-weight:400}
.dshap-registration-status{margin-top:16px;padding:18px 0;border-top:1px solid var(--dshap-line);color:var(--dshap-text)}
.dshap-registration-status [role="alert"]{padding:12px 0;border-top:1px solid var(--dshap-line)}
.dshap-report-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:16px}
.dshap-mobile-toolbar{display:none}
.dshap-mobile-register{display:none}
.dshap-stage-timeline{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:18px 0 0;padding:0;list-style:none}
.dshap-stage-step{position:relative;display:flex;flex-direction:column;gap:7px;min-width:0;padding-top:17px;border-top:2px solid var(--dshap-line);color:var(--dshap-muted);font-size:14px;line-height:1.4}
.dshap-stage-step::before{content:"";position:absolute;top:-6px;left:0;width:10px;height:10px;border-radius:50%;background:var(--dshap-text);box-shadow:0 0 0 2px var(--dshap-surface)}
.dshap-stage-step[aria-current="step"]::before{width:12px;height:12px;top:-7px}
.dshap-stage-step-title{color:var(--dshap-text);font-weight:400}
.dshap-stage-step-status,.dshap-stage-step-time{color:var(--dshap-muted);font-size:12px;font-variant-numeric:tabular-nums}
.dshap-inline-actions{display:flex;align-items:center;gap:12px;margin-top:16px}
.dshap-inline-actions .dshap-foot{flex:1}
.dshap-evidence-block{padding:16px 0;border-top:1px solid var(--dshap-line)}
.dshap-evidence-block:first-of-type{margin-top:12px}
.dshap-workspace .dshap-warn{margin-top:12px}
.dshap-workspace .dshap-confirm{padding:20px 0;border-top:1px solid var(--dshap-line);border-bottom:1px solid var(--dshap-line);border-radius:0;background:transparent}
.dshap-workspace .dshap-registration-status{padding:16px 0;border-bottom:1px solid var(--dshap-line)}
.dshap-column-title{display:none}
@container dshap-panel (min-width:761px){.dshap-page-head{grid-column:1/-1}}
@container dshap-panel (min-width:1101px){.dshap-column-title{display:grid}}
@container dshap-panel (max-width:1100px) and (min-width:761px){.dshap-root{grid-template-columns:minmax(260px,320px) minmax(0,1fr);gap:8px}.dshap-config,.dshap-workspace{padding:20px}.dshap-column-title{grid-template-columns:minmax(260px,320px) minmax(0,1fr);gap:8px;padding:0 20px}.dshap-metric{padding:0 14px}}
@container dshap-panel (max-width:760px){.dshap-root{grid-template-columns:minmax(0,1fr);gap:0;max-height:100dvh;padding:0 0 84px}.dshap-page-head{grid-column:1;padding:20px 16px 12px;background:var(--dshap-surface)}.dshap-column-title{display:none}.dshap-mobile-toolbar{display:flex;justify-content:space-between;align-items:center;padding:12px 16px;border-bottom:1px solid var(--dshap-line);background:var(--dshap-surface);color:var(--dshap-muted);font-size:14px}.dshap-config,.dshap-workspace{padding:20px 16px;border-radius:0}.dshap-config{gap:14px;border-bottom:1px solid var(--dshap-line)}.dshap-head{padding-bottom:12px}.dshap-title{font-size:24px}.dshap-workhead{padding-bottom:14px}.dshap-work-title{font-size:18px}.dshap-workmeta{font-size:12px}.dshap-metric{padding:0 12px}.dshap-m-val{font-size:20px}.dshap-stage-timeline{grid-template-columns:minmax(0,1fr);gap:8px}.dshap-stage-step{display:grid;grid-template-columns:minmax(0,1fr) auto auto;align-items:center;padding:12px 0 12px 20px;border-top:0;border-bottom:1px solid var(--dshap-line)}.dshap-stage-step::before{top:50%;left:0;transform:translateY(-50%)}.dshap-stage-step[aria-current="step"]::before{top:50%;transform:translateY(-50%)}.dshap-stage-step-index{display:none}.dshap-mobile-register{position:sticky;bottom:0;z-index:3;display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:auto;padding:12px 16px;background:var(--dshap-surface);border-top:1px solid var(--dshap-line)}.dshap-mobile-register .dshap-btn{min-height:48px}.dshap-root .dshap-grid2{grid-template-columns:minmax(0,1fr)}.dshap-report-actions{justify-content:flex-start}}
@container dshap-panel (max-width:391px){.dshap-config,.dshap-workspace{padding-right:12px;padding-left:12px}.dshap-metrics{grid-template-columns:minmax(0,1fr);padding:8px 16px}.dshap-metric{padding:12px 0}.dshap-metric+.dshap-metric{border-left:0;border-top:1px solid var(--dshap-line)}.dshap-m-top{gap:6px}.dshap-m-val{font-size:18px}.dshap-checkrow{grid-template-columns:10px minmax(0,1fr) auto;gap:6px}.dshap-checkrow>.dshap-cd{grid-column:2/-1;grid-row:2}.dshap-checkrow>.dshap-ms{grid-column:3;grid-row:1}.dshap-checkrow>.dshap-tech{grid-column:2/-1;grid-row:3}.dshap-primary-next{align-items:flex-start;flex-direction:column}}
@media(prefers-reduced-motion:reduce){.dshap-root *,.dshap-root *::before,.dshap-root *::after{scroll-behavior:auto!important;animation:none!important;transition:none!important}}
		`;

		let styleInjected = false;
		function ensureStyle() {
			if (styleInjected || typeof document === "undefined") return;
			if (document.getElementById("dshap-style")) {
				styleInjected = true;
				return;
			}
			const node = document.createElement("style");
			node.id = "dshap-style";
			node.textContent = CSS;
			document.head.appendChild(node);
			styleInjected = true;
		}

		/* ============================ 小工具 ============================ */

		function fmtMs(ms) {
			if (ms === null || ms === void 0) return "—";
			if (ms < 1000) return `${Math.round(ms)} ms`;
			return `${(ms / 1000).toFixed(2)} s`;
		}
		function fmtTps(tps) {
			if (tps === null || tps === void 0) return "—";
			return `${tps.toFixed(1)} ${tt("metric.tps.unit")}`;
		}
		function fmtPct(rate) {
			if (rate === null || rate === void 0) return "—";
			return `${Math.round(rate * 100)}%`;
		}
		function gradeText(grade) {
			const map = { good: "t.good", fair: "t.fair", slow: "t.slow", bad: "t.bad", none: "t.none" };
			return tt(map[grade] ?? "t.none");
		}
		function ttftNote(ms) {
			if (ms === null || ms === void 0) return "—";
			if (ms < 500) return tt("s.fast");
			if (ms < 1200) return tt("s.wait");
			if (ms < 2500) return tt("s.slow");
			return tt("s.terrible");
		}
		function tpsNote(tps) {
			if (tps === null || tps === void 0) return "—";
			if (tps >= 45) return tt("p.read");
			if (tps >= 20) return tt("p.ok");
			if (tps >= 8) return tt("p.slow");
			return tt("p.bad");
		}
		// A missing output speed is not a fast one. When the vendor answered in a
		// single piece there was no generation to time, so say that instead of
		// leaving a bare dash that reads like "nothing to report here".
		function tpsNoteWithReason(tps, streamed) {
			if (tps === null || tps === void 0) return streamed === false ? tt("metric.tps.unmeasurable") : "—";
			return tpsNote(tps);
		}
		function rateNote(rate) {
			if (rate === null || rate === void 0) return "—";
			if (rate >= 1) return tt("r.steady");
			if (rate >= 0.95) return tt("r.stable");
			if (rate >= 0.8) return tt("r.flaky");
			return tt("r.bad");
		}

		function loadPrefs() {
			const base = {
				preset: "custom", api: "openai", base: "", model: "",
				timeout: 20000, rounds: 3, concurrency: 1, prompt: DEFAULT_PROMPT,
				proxy: "", insecure: false,
			};
			try {
				const raw = localStorage.getItem(PREFS_KEY);
				if (!raw) return base;
				const saved = JSON.parse(raw);
				if (saved && typeof saved === "object") {
					for (const key of PERSISTED_KEYS) {
						if (saved[key] !== void 0 && typeof saved[key] === typeof base[key]) base[key] = saved[key];
					}
				}
			} catch {
				/* storage unavailable — fall back to defaults */
			}
			return base;
		}
		/** Persist only the whitelisted settings. The API key, the API address and
		 *  the model name are deliberately NOT part of what gets written. */
		function savePrefs(form) {
			const kept = {};
			for (const key of PERSISTED_KEYS) kept[key] = form[key];
			try {
				localStorage.setItem(PREFS_KEY, JSON.stringify(kept));
			} catch {
				/* ignore quota / private mode */
			}
		}

		/** Read an NDJSON stream and hand each parsed event to onEvent. */
		async function readNdjson(response, onEvent) {
			if (!response.body) {
				const text = await response.text();
				for (const line of text.split("\n")) {
					if (line.trim()) onEvent(JSON.parse(line));
				}
				return;
			}
			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				let at;
				while ((at = buffer.indexOf("\n")) >= 0) {
					const line = buffer.slice(0, at).trim();
					buffer = buffer.slice(at + 1);
					if (!line) continue;
					try {
						onEvent(JSON.parse(line));
					} catch {
						/* ignore a malformed line rather than killing the run */
					}
				}
			}
		}

		function Icon() {
			return el(
				"svg",
				{ width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" },
				el("path", { key: "a", d: "M3.5 13a8.5 8.5 0 0 1 17 0" }),
				el("path", { key: "b", d: "M12 13l4-3" }),
				el("circle", { key: "c", cx: 12, cy: 13, r: 1.5 }),
				el("path", { key: "d", d: "M3.5 17.5h3M10 17.5h3M16.5 17.5h4" }),
			);
		}

		/* ============================ 各组件 ============================ */

		function Field(props) {
			return el(
				"label",
				{ className: "dshap-field" },
				el("span", { className: "dshap-lab" }, props.label, props.help ? el("span", { className: "dshap-help" }, props.help) : null),
				props.children,
			);
		}

		function CheckRow(props) {
			const c = props.check;
			// The resolved IP addresses are only useful when someone needs to
			// verify the network path — beginners read "success" and move on.
			// Keep the IP out of the main line and tuck it into a collapsed
			// "technical details" row instead.
			return el(
				"div",
				{ className: `dshap-checkrow dshap-s-${c.status}` },
				el("span", { className: "dshap-dot" }),
				el("span", { className: "dshap-cl" }, c.label),
				el("span", { className: "dshap-cd" }, c.detail),
				c.techDetail ? el(
					"details",
					{ className: "dshap-tech" },
					el("summary", null, tt("workbench.technical")),
					el("span", { className: "dshap-cd" }, c.techDetail),
				) : null,
				c.ms !== null && c.ms !== void 0 ? el("span", { className: "dshap-ms" }, fmtMs(c.ms)) : null,
			);
		}

		function Metric(props) {
			return el(
				"div",
				{ className: "dshap-metric" },
				el("div", { className: "dshap-m-top" }, el("span", { className: "dshap-m-name" }, props.name), el("span", { className: "dshap-tag" }, gradeText(props.grade))),
				el("div", { className: `dshap-m-val dshap-g-${props.grade ?? "none"}` }, props.value),
				el("div", { className: "dshap-m-note" }, props.note),
			);
		}

		function VerdictBanner(props) {
			const v = props.verdict;
			const level = v && v.level ? v.level : "bad";
			return el(
				"div",
				{ className: `dshap-verdict dshap-v-${level}` },
				el("div", { className: "dshap-v-head" }, props.running ? tt("prog.running") : props.error ? tt("idle.title") : v.headline),
				props.running
					? el("p", { className: "dshap-m-note", style: { margin: 0 } }, tt("running.body"))
					: props.error
					? el("p", { className: "dshap-m-note", style: { margin: 0 } }, props.error)
					: el(
							"ul",
							{ className: "dshap-v-list" },
							...(v.reasons ?? []).map((reason, index) => el("li", { key: index }, reason)),
						),
			);
		}

		// Memory only: switching panels can unmount React while a host write is
		// still running. Keep its identity, never its raw key, for status recovery.
		let registrationRecovery = null;
		const registrationListeners = new Set();
		function publishRegistration(value) {
			registrationRecovery = value;
			for (const listener of registrationListeners) listener(value);
		}
		async function registrationRequest(payload) {
			const controller = new AbortController();
			let timer;
			try {
				return await Promise.race([
					(async () => {
						const response = await fetch(API.registration, {
							method: "POST", headers: { "content-type": "application/json" },
							body: JSON.stringify(payload), signal: controller.signal,
						});
						if (response.status === 404) return { ok: false, code: "host-unsupported" };
						const body = await response.json();
						if (!body || typeof body.ok !== "boolean") throw new Error("Invalid registration response");
						return body;
					})(),
					new Promise((_, reject) => {
						timer = setTimeout(() => { controller.abort(); reject(new Error("Registration timeout")); }, 15000);
					}),
				]);
			} finally { clearTimeout(timer); }
		}
		function registrationError(code) {
			const lookup = `reg.error.${code || "unknown"}`;
			return zh[lookup] ? tt(lookup) : tt("reg.error.unknown");
		}

		function Panel(props) {
			const openModelsSettings = props.getOpenModelsSettings?.();
			const [form, setForm] = useState(loadPrefs);
			const [key, setKey] = useState("");
			const [showKey, setShowKey] = useState(false);
			const [events, setEvents] = useState([]);
			const [result, setResult] = useState(null);
			const [running, setRunning] = useState(false);
			const [fatal, setFatal] = useState(null);
			const [copied, setCopied] = useState(false);
			const abortRef = useRef(null);
			const versionRef = useRef(0);
			const runRef = useRef(0);
			const activeRegistration = useRef(null);
			const submitRef = useRef(false);
			const capabilityRef = useRef(false);
			const capabilitiesValueRef = useRef(null);
			const [capabilities, setCapabilities] = useState(null);
			const [registrationCode, setRegistrationCode] = useState(null);
			const [registration, setRegistration] = useState(() => registrationRecovery);
			const [confirmOpen, setConfirmOpen] = useState(false);
			const [opening, setOpening] = useState(false);
			const [providerId, setProviderId] = useState("");
			const [displayName, setDisplayName] = useState("");
			const [localError, setLocalError] = useState(null);
			const idInputRef = useRef(null);
			const addButtonRef = useRef(null);
			const startButtonRef = useRef(null);
			const registrationBusy = opening || registration?.busy === true;

			function invalidateSnapshot(code) {
				const snapshot = activeRegistration.current;
				activeRegistration.current = null;
				if (code) setRegistrationCode(code);
				// Invalidating an already submitted operation is not a cancellation.
				if (snapshot?.token && registrationRecovery?.token !== snapshot.token) {
					void registrationRequest({ action: "invalidate", token: snapshot.token }).catch(() => {});
				}
			}
			function parametersChanged() {
				versionRef.current += 1;
				invalidateSnapshot("parameters-changed");
				setConfirmOpen(false);
			}
			async function checkCapabilities() {
				let cap;
				try { cap = await registrationRequest({ action: "capabilities" }); }
				catch { cap = { ok: false, code: "unknown" }; }
				capabilitiesValueRef.current = cap;
				setCapabilities(cap);
				const snapshot = activeRegistration.current;
				if (snapshot && cap.ok === true && cap.profile !== snapshot.profile) invalidateSnapshot("profile-changed");
				if (snapshot && snapshot.expiresAt && new Date(snapshot.expiresAt).getTime() <= Date.now()) invalidateSnapshot("expired");
				return cap;
			}
			useEffect(() => {
				ensureStyle();
				registrationListeners.add(setRegistration);
				const check = async () => {
					if (capabilityRef.current) return;
					capabilityRef.current = true;
					try { await checkCapabilities(); } finally { capabilityRef.current = false; }
				};
				void check();
				const timer = setInterval(check, 15000);
				window.addEventListener?.("focus", check);
				return () => {
					clearInterval(timer);
					window.removeEventListener?.("focus", check);
					registrationListeners.delete(setRegistration);
					runRef.current += 1;
					abortRef.current?.abort();
					invalidateSnapshot();
				};
			}, []);
			useEffect(() => { if (confirmOpen) idInputRef.current?.focus(); }, [confirmOpen]);

			const set = useCallback((field, value) => {
				if (submitRef.current || registrationRecovery?.busy) return;
				parametersChanged();
				setForm((prev) => {
					const next = { ...prev, [field]: value };
					if (field !== "preset") next.preset = matchPreset(next);
					savePrefs(next);
					return next;
				});
			}, []);

			function matchPreset(f) {
				const hit = PRESETS.find((p) => p.base === f.base && p.api === f.api && p.model === f.model);
				return hit ? hit.id : "custom";
			}
			function onKeyChange(value) {
				if (submitRef.current || registrationRecovery?.busy) return;
				parametersChanged();
				setKey(value);
			}
			function onPreset(id) {
				if (submitRef.current || registrationRecovery?.busy) return;
				parametersChanged();
				const preset = PRESETS.find((p) => p.id === id) ?? PRESETS[0];
				const next = { ...form, preset: id, api: preset.api, base: preset.base, model: preset.model };
				savePrefs(next);
				setForm(next);
			}

			const onRun = useCallback(async () => {
				if (abortRef.current || submitRef.current || registrationRecovery?.busy) return;
				parametersChanged();
				setRegistrationCode(null);
				const version = versionRef.current;
				const run = ++runRef.current;
				// Freeze all request values before the first await. The key exists only
				// in this request; registration uses the host's opaque token snapshot.
				const request = {
					base: form.base.trim(), key: key.trim(), model: form.model.trim(), api: form.api,
					timeout: Number(form.timeout) || 20000, rounds: Number(form.rounds) || 3,
					concurrency: Number(form.concurrency) || 1, prompt: form.prompt || DEFAULT_PROMPT,
					proxy: form.proxy.trim(), insecure: form.insecure === true,
				};
				setRunning(true);
				setFatal(null);
				setResult(null);
				setCopied(false);
				setEvents([]);
				const controller = new AbortController();
				abortRef.current = controller;
				try {
					const response = await fetch(API.probe, {
						method: "POST", headers: { "content-type": "application/json" },
						body: JSON.stringify(request), signal: controller.signal,
					});
					if (!response.ok) {
						let detail = "";
						try { const body = await response.json(); if (typeof body?.error === "string") detail = `（${body.error}）`; } catch {}
						if (runRef.current === run) setFatal(`请求失败（HTTP ${response.status}）${detail}。宿主插件可能没装好，刷新页面再试。`);
						return;
					}
					await readNdjson(response, (event) => {
						if (event.type === "result") {
							const snapshot = event.result?.registration;
							if (runRef.current !== run || versionRef.current !== version || controller.signal.aborted) {
								if (snapshot?.token) void registrationRequest({ action: "invalidate", token: snapshot.token }).catch(() => {});
								if (runRef.current === run) { setResult(event.result); setRegistrationCode("parameters-changed"); }
								return;
							}
							const profileChanged = snapshot?.token && capabilitiesValueRef.current?.ok === true
								&& capabilitiesValueRef.current.profile !== snapshot.profile;
							if (profileChanged) {
								void registrationRequest({ action: "invalidate", token: snapshot.token }).catch(() => {});
								setRegistrationCode("profile-changed"); setResult(event.result); return;
							}
							activeRegistration.current = registrationEligible(event.result) ? snapshot : null;
							setRegistrationCode(snapshot?.code || null);
							setResult(event.result);
						} else if (runRef.current === run) setEvents((prev) => prev.concat(event));
					});
				} catch (error) {
					if (runRef.current === run) {
						if (error?.name === "AbortError") setFatal(tt("running") + " — " + tt("cancel"));
						else setFatal(`连不上检测服务：${error?.message || String(error)}`);
					}
				} finally {
					if (abortRef.current === controller) { abortRef.current = null; setRunning(false); }
				}
			}, [form, key]);

			function onCancel() {
				parametersChanged();
				abortRef.current?.abort();
			}
			function onReset() {
				if (submitRef.current || registrationRecovery?.busy) return;
				parametersChanged();
				runRef.current += 1;
				abortRef.current?.abort();
				setResult(null); setEvents([]); setFatal(null); setRegistrationCode(null);
				startButtonRef.current?.focus();
			}
			function closeConfirmation() {
				if (submitRef.current || registrationRecovery?.busy || opening) return;
				setConfirmOpen(false);
				addButtonRef.current?.focus();
			}
			async function openConfirmation() {
				if (submitRef.current || registrationRecovery?.busy || opening) return;
				setOpening(true); setLocalError(null);
				const snapshot = activeRegistration.current;
				const cap = await checkCapabilities();
				setOpening(false);
				if (!snapshot || activeRegistration.current !== snapshot) return;
				if (cap.ok !== true || cap.available !== true) { setRegistrationCode(cap.code || "host-unsupported"); return; }
				if (!Array.isArray(cap.protocols) || !cap.protocols.includes(snapshot.protocol)) { setRegistrationCode("unsupported-protocol"); return; }
				setProviderId((prev) => prev || "api-detect");
				setDisplayName((prev) => prev || snapshot.modelId || "API");
				setConfirmOpen(true);
			}
			function acceptRegistrationResponse(operation, response) {
				if (response.ok === false && response.state === "failed" && ["provider-conflict", "invalid-id", "invalid-name"].includes(response.code) && response.credentialRetained !== true) {
					// The host guarantees these terminal validation failures happened
					// before any write. Only the two names need fixing.
					publishRegistration(null);
					setLocalError(response.code);
					return;
				}
				const saved = response.ok === true && ["saved", "refresh-failed"].includes(response.state);
				const state = saved ? response.state : ["failed", "pending", "unknown"].includes(response.state) ? response.state : "unknown";
				publishRegistration({ ...operation, ...response, operationId: operation.operationId, token: operation.token,
					snapshot: operation.snapshot, state, busy: false });
				if (saved && activeRegistration.current?.token === operation.token) { setKey(""); activeRegistration.current = null; }
			}
			async function queryRegistration(action = "status") {
				const operation = registrationRecovery;
				if (!operation || submitRef.current || operation.busy) return;
				submitRef.current = true;
				publishRegistration({ ...operation, busy: true });
				try {
					const response = await registrationRequest({ action, token: operation.token, operationId: operation.operationId });
					acceptRegistrationResponse(operation, response);
				} catch { acceptRegistrationResponse(operation, { ok: false, state: "unknown", code: "unknown" }); }
				finally { submitRef.current = false; }
			}
			async function submitRegistration(event) {
				event?.preventDefault();
				if (submitRef.current || registrationRecovery?.busy) return;
				const snapshot = activeRegistration.current;
				if (!snapshot || registrationRecovery?.token === snapshot.token || ["unknown", "pending"].includes(registrationRecovery?.state)) return;
				const names = { providerId: providerId.trim(), displayName: displayName.trim() };
				if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(names.providerId)) { setLocalError("invalid-id"); return; }
				if (!names.displayName) { setLocalError("invalid-name"); return; }
				const operationId = registrationOperationId(window.crypto);
				if (!operationId) { setLocalError("crypto"); return; }
				submitRef.current = true;
				setOpening(true); setLocalError(null);
				try {
					const cap = await checkCapabilities();
					if (activeRegistration.current !== snapshot) return;
					if (cap.ok !== true || cap.available !== true) { setRegistrationCode(cap.code || "host-unsupported"); return; }
					if (!cap.protocols?.includes(snapshot.protocol)) { invalidateSnapshot("unsupported-protocol"); return; }
					const operation = { token: snapshot.token, operationId, ...names, profile: snapshot.profile,
						modelId: snapshot.modelId, snapshot, state: "pending", busy: true };
					publishRegistration(operation);
					try {
						const response = await registrationRequest({ action: "create", token: snapshot.token, operationId, ...names });
						acceptRegistrationResponse(operation, response);
					} catch {
						// A lost response may conceal a committed write. Never issue create
						// again: reconcile only this immutable operation identity.
						publishRegistration({ ...operation, state: "unknown", code: "unknown", busy: true });
						try {
							acceptRegistrationResponse(operation, await registrationRequest({ action: "status", token: snapshot.token, operationId }));
						} catch { acceptRegistrationResponse(operation, { ok: false, state: "unknown", code: "unknown" }); }
					}
				} finally { submitRef.current = false; setOpening(false); }
			}

			const groups = useMemo(() => {
				const out = [];
				let current = null;
				for (const event of events) {
					if (event.type === "stage") {
						current = { stage: event.stage, title: event.title, checks: [] };
						out.push(current);
					} else if (event.type === "check" && current) {
						current.checks.push(event);
					} else if (event.type === "metrics") {
						out.push({ stage: "metrics", title: event, checks: [] });
					} else if (event.type === "sample") {
						out.push({ stage: "sample", title: event, checks: [] });
					} else if (event.type === "models") {
						out.push({ stage: "models", title: event, checks: [] });
					} else if (event.type === "model") {
						out.push({ stage: "model", title: event, checks: [] });
					}
				}
				return out;
			}, [events]);

			const liveMetrics = useMemo(() => {
				for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === "metrics") return events[i];
				return null;
			}, [events]);
			const sampleEvent = useMemo(() => {
				for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === "sample") return events[i];
				return null;
			}, [events]);
			const modelsEvent = useMemo(() => {
				for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === "models") return events[i];
				return null;
			}, [events]);
			const modelEvent = useMemo(() => {
				for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === "model") return events[i];
				return null;
			}, [events]);

			// Chips come ONLY from the provider's own /models response. There is no
			// static fallback: the same model carries a different ID at every vendor
			// (deepseek-ai/deepseek-v4.1-flash on NVIDIA, @cf/deepseek/… on
			// Cloudflare, deepseek-chat on DeepSeek's own API), and a relay may be
			// hosting upstream names, its own aliases, or both. Guessing one is
			// guessing something only the user knows, and a wrong guess 404s.
			const modelChips = useMemo(() => chatModelNames(modelsEvent?.models, 10), [modelsEvent]);

			/* No static example: any name we could print would be wrong for some
			 * provider. The placeholder points at where the real names live. */
			const modelPlaceholder = tt("form.model.placeholder");

			const metrics = result ? result.metrics : liveMetrics;
			const speed = result ? result.stages?.speed : null;

			// Four pipeline stages; the bar advances one notch per stage that has
			// reported anything, and jumps to 100 once a result exists. Deriving it
			// from emitted events (not a timer) keeps it honest when a stage fails
			// fast or the speed test takes ten times as long as the rest.
			//
			// Stages contribute a geometric share of the bar rather than a flat 25%
			// each, so the fill keeps creeping forward during a slow stage instead of
			// parking on a hard 24% / 48% step that looks like a frozen bar.
			const progress = useMemo(() => {
				if (result) return 100;
				if (events.length === 0) return 2;
				const stages = new Set();
				let latest = 0;
				for (const event of events) {
					if (event.type === "stage") stages.add(event.stage);
					// The last check's timing is the freshest progress signal we have.
					if (typeof event.ms === "number" && event.ms > latest) latest = event.ms;
				}
				// 6 / 15 / 30 / 52 % — each stage unlocks a bigger slice of the bar.
				const stops = [6, 15, 30, 52];
				const done = Math.min(stages.size, 4);
				const base = stops[done - 1] ?? 2;
				// Creep toward the next stop using the slowest observed check, so a
				// request that is still open shows movement. Capped so the bar can
				// never reach the next stop (and never imply false completion).
				const creep = Math.min(10, latest / 180);
				return Math.min(96, base + creep);
			}, [events, result]);

			const onCopy = useCallback(async () => {
				if (!result) return;
				const v = result.verdict;
				const sampleStage = result.stages?.sample ?? null;
				const authStage = result.stages?.auth ?? null;
				const lines = [
					`# ${tt("page.title")} — ${result.config?.base ?? ""}`,
					``,
					`**${v?.headline ?? ""}**`,
					...(v?.reasons ?? []).map((r) => `- ${r}`),
					``,
					// The exact observation matters when the verdict is disputed — the
					// phase says whether bytes ever left this machine.
					`${tt("report.phase")}: ${sampleStage?.phase ?? tt("report.notRun")}`,
					`${tt("report.model")}: ${result.stages?.model ?? tt("report.unknownModel")}${result.stages?.modelAuto ? tt("report.auto") : ""}`,
					result.stages?.modelNotice ? `${tt("report.notice")}: ${result.stages.modelNotice}` : ``,
					`${tt("report.diagnosis")}: ${authStage?.diagnosis?.title ?? sampleStage?.diagnosis?.title ?? tt("report.none")}`,
					sampleStage?.diagnosis?.detail ? `${tt("report.detail")}: ${sampleStage.diagnosis.detail}` : ``,
					sampleStage?.error ? `${tt("report.raw")}: ${String(sampleStage.error).slice(0, 500)}` : ``,
					``,
					`| ${tt("metric.ttft")} | ${fmtMs(metrics?.ttftMedian)} |`,
					`| ${tt("metric.tps")} | ${fmtTps(metrics?.tpsMedian)} |`,
					`| ${tt("metric.rate")} | ${fmtPct(metrics?.successRate)} (${metrics?.successes ?? 0}/${metrics?.attempts ?? 0}) |`,
					``,
					`Key: \`${result.config?.keyMasked ?? ""}\``,
				];
				try {
					await navigator.clipboard.writeText(lines.join("\n"));
					setCopied(true);
					setTimeout(() => setCopied(false), 1800);
				} catch {
					setCopied(false);
				}
			}, [result, metrics]);

			const snapshot = activeRegistration.current;
			const eligible = registrationEligible(result) && !!snapshot && !running
				&& capabilities?.ok === true && capabilities.available === true
				&& capabilities.profile === snapshot.profile && capabilities.protocols?.includes(snapshot.protocol)
				&& registration?.token !== snapshot.token && !["unknown", "pending"].includes(registration?.state);
			const unavailableCode = registrationCode || result?.registration?.code
				|| (capabilities?.ok === false ? capabilities.code || "host-unsupported" : null)
				|| (snapshot && capabilities?.ok === true && !capabilities.protocols?.includes(snapshot.protocol) ? "unsupported-protocol" : null);
			const summary = snapshot || registration?.snapshot;

			return el("div", { className: "dshap-container" }, el(
				"div",
				{ className: "dshap-root" },
				/* ---- Shared heading and workstation columns ---- */
				el(
					"div",
					{ className: "dshap-head dshap-page-head" },
					el("h2", { className: "dshap-title" }, tt("page.title")),
					el("p", { className: "dshap-sub" }, tt("page.subtitle")),
				),
				el("div", { className: "dshap-column-title" },
					el("div", { className: "dshap-hrow" }, tt("form.provider")),
					el("div", { className: "dshap-hrow" }, tt("checks.title")),
				),

				/* ---- Configuration column ---- */
				el(
					"fieldset",
					{ className: "dshap-config", disabled: registrationBusy, "aria-busy": registrationBusy },
					el(
						"div",
						{ className: "dshap-grid2" },
						el(Field, { label: tt("form.provider"), help: tt("form.provider.help") }, el(
							"select",
							{ className: "dshap-select", value: form.preset, onChange: (e) => onPreset(e.target.value) },
							...PRESETS.map((p) => el("option", { key: p.id, value: p.id }, p.label)),
						)),
						el(Field, { label: tt("form.base"), help: tt("form.base.help") }, el("input", {
							className: "dshap-input", value: form.base, spellCheck: false, autoComplete: "off",
							// Follows the selected provider so the example is the one the
							// user just chose, rather than a hardcoded vendor that may be
							// rare where they are. Falls back to a mainstream default.
							placeholder: (PRESETS.find((p) => p.id === form.preset)?.base) || "https://api.deepseek.com/v1",
							onChange: (e) => set("base", e.target.value),
						})),
					),
					el(
						"div",
						{ className: "dshap-grid2" },
						el(Field, { label: tt("form.key"), help: tt("form.key.help") }, el(
							"div",
							{ className: "dshap-keywrap" },
							el("input", {
								className: "dshap-input", type: showKey ? "text" : "password", value: key,
								spellCheck: false, autoComplete: "off", placeholder: "sk-…",
								onChange: (e) => onKeyChange(e.target.value),
							}),
							el("button", { className: "dshap-mini", type: "button", onClick: () => setShowKey((v) => !v) }, showKey ? tt("form.key.hide") : tt("form.key.show")),
						)),
						el(
						"div",
						null,
						el(Field, { label: tt("form.model"), help: tt("form.model.help") }, el("input", {
							className: "dshap-input", value: form.model, spellCheck: false, autoComplete: "off",
							placeholder: modelPlaceholder,
							onChange: (e) => set("model", e.target.value),
						})),
						// Model IDs are provider-specific and the examples beside this box
						// are easy to copy by reflex, so say so before they cause a 400.
						// Nothing is printed under the model box on purpose. An explanatory note here
					// reads as a warning about the field the user is looking at, and the
					// honest advice ("look up your provider's ID") is not actionable
					// without knowing the provider anyway. Real guidance appears where
					// it applies: the provider list after a run, and the 404 hint.
					tt("form.model.warn")
						? el("p", { className: "dshap-modelwarn" }, tt("form.model.warn"))
						: null,
						// Typing a model name from memory is where beginners go wrong, so
						// offer the names we know for this provider as one-click chips.
						modelChips.length > 0
							? el(
									"div",
									{ className: "dshap-hintrow" },
									el("span", { className: "dshap-hintlabel" }, tt("form.model.chiplabel")),
									el(
										"div",
										{ className: "dshap-chips" },
										...modelChips.map((name) =>
											el("button", {
												className: `dshap-chip dshap-chip-btn${form.model === name ? " dshap-chip-on" : ""}`,
												type: "button", key: name, title: tt("form.model.chip.title"),
												onClick: () => set("model", name),
											}, name),
										),
									),
								)
							: null,
					),
					),
					el(
						"details",
						{ className: "dshap-adv" },
						el("summary", null, tt("adv.summary")),
						el(
							"div",
							{ className: "dshap-advbody" },
							el(
								"div",
								{ className: "dshap-grid2" },
								el(Field, { label: tt("adv.timeout") }, el("input", {
									className: "dshap-input", type: "number", min: 1000, max: 120000, value: form.timeout,
									onChange: (e) => set("timeout", e.target.value),
								})),
								el(Field, { label: tt("adv.rounds"), help: tt("adv.rounds.help") }, el("input", {
									className: "dshap-input", type: "number", min: 1, max: 10, value: form.rounds,
									onChange: (e) => set("rounds", e.target.value),
								})),
							),
							el(
								"div",
								{ className: "dshap-grid2" },
								el(Field, { label: tt("adv.concurrency"), help: tt("adv.concurrency.help") }, el("input", {
									className: "dshap-input", type: "number", min: 1, max: 5, value: form.concurrency,
									onChange: (e) => set("concurrency", e.target.value),
								})),
								el(Field, { label: tt("form.api"), help: tt("form.api.help") }, el(
									"select",
									{ className: "dshap-select", value: form.api, onChange: (e) => set("api", e.target.value) },
									el("option", { value: "openai" }, tt("protocol.openai")),
									el("option", { value: "anthropic" }, tt("protocol.anthropic")),
									el("option", { value: "gemini" }, tt("protocol.gemini")),
								)),
							),
							el(Field, { label: tt("adv.prompt") }, el("input", {
								className: "dshap-input", value: form.prompt,
								onChange: (e) => set("prompt", e.target.value),
							})),
							el(Field, { label: tt("adv.proxy"), help: tt("adv.proxy.help") }, el("input", {
								className: "dshap-input", value: form.proxy, spellCheck: false, autoComplete: "off",
								placeholder: "http://127.0.0.1:7890",
								onChange: (e) => set("proxy", e.target.value),
							})),
							el("label", { className: "dshap-toggle" }, el("input", {
								type: "checkbox", checked: form.insecure,
								onChange: (e) => set("insecure", e.target.checked),
							}), el("span", null, tt("adv.insecure"))),
						),
					),
					el(
						"div",
						{ className: "dshap-actions" },
						running
							? el("button", { className: "dshap-btn", type: "button", onClick: onCancel }, tt("cancel"))
							: el(
										"button",
										{
											className: "dshap-btn",
											type: "button",
											disabled: form.base.trim() === "" || key.trim() === "",
											// A dead button with no explanation reads as broken; name the
											// missing field in the tooltip instead.
											title: form.base.trim() === "" || key.trim() === "" ? tt("foot.needInput") : "",
											onClick: onRun, ref: startButtonRef,
										},
										tt("run"),
									),
						el("span", { className: "dshap-foot" }, running ? "" : form.base.trim() === "" || key.trim() === "" ? tt("foot.needInput") : tt("foot.key")),
					),
					/* Track and label stay mounted; only their opacity toggles.
					   Conditional rendering would remount the fill at its final
					   width, which is what produced the "sudden white bar" jump.
					   They live in their own row so the bar cannot stretch
					   against the buttons. */
					el(
						"div",
						{ className: `dshap-prog-row${running || result ? " dshap-prog-show" : ""}${running ? "" : " dshap-prog-done"}` },
						el(
							"div",
							{ className: "dshap-prog" },
							el("div", { className: "dshap-prog-fill", style: { width: `${progress}%` } }),
						),
						el(
							"span",
							{ className: `dshap-prog-label${running || result ? " dshap-prog-label-show" : ""}` },
							running ? tt("prog.running") : result ? tt("prog.done") : "",
						),
					),
				),


				el("section", { className: "dshap-workspace", "aria-label": tt("page.title") + " — " + tt("checks.title") },
					el("div", { className: "dshap-workhead" },
						el("div", { className: "dshap-work-title" }, tt("workbench.title")),
						el("div", { className: "dshap-workmeta" }, running ? tt("prog.running") : result ? tt("prog.done") : tt("idle.title")),
					),
					unavailableCode ? el("div", { className: "dshap-foot", role: "status" }, registrationError(unavailableCode)) : null,
					registrationBusy ? el("div", { className: "dshap-warn", role: "status" }, tt("reg.processing")) : null,
					confirmOpen && summary ? el(
					"form", { className: "dshap-confirm", "aria-labelledby": "dshap-registration-title",
						onSubmit: submitRegistration, onKeyDown: (event) => {
							if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeConfirmation(); }
						},
					},
					el("h3", { className: "dshap-hrow", id: "dshap-registration-title" }, tt("reg.title")),
					el("p", { className: "dshap-foot" }, tt("reg.notice")),
					el("fieldset", { disabled: registrationBusy, "aria-busy": registrationBusy },
					el("dl", { className: "dshap-summary" },
						...[["reg.baseURL", summary.baseURL], ["reg.protocol", summary.protocol], ["reg.modelId", summary.modelId], ["reg.profile", summary.profile]]
							.flatMap(([label, value]) => [el("dt", { key: label }, tt(label)), el("dd", { key: label + "-value" }, String(value ?? "—"))]),
					),
					el("div", { className: "dshap-grid2" },
						el("div", { className: "dshap-field" },
							el("label", { className: "dshap-lab", htmlFor: "dshap-registration-id" }, tt("reg.providerId")),
							el("input", { className: "dshap-input", id: "dshap-registration-id", ref: idInputRef,
								value: providerId, onChange: (e) => setProviderId(e.target.value), required: true,
								onBlur: (e) => setProviderId(e.target.value.trim()),
								autoComplete: "off", spellCheck: false, disabled: registrationBusy || registration?.token === summary.token,
								"aria-describedby": "dshap-registration-id-help" }),
							el("span", { className: "dshap-help", id: "dshap-registration-id-help" }, tt("reg.idHelp")),
						),
						el("div", { className: "dshap-field" },
							el("label", { className: "dshap-lab", htmlFor: "dshap-registration-name" }, tt("reg.displayName")),
							el("input", { className: "dshap-input", id: "dshap-registration-name", value: displayName,
								onChange: (e) => setDisplayName(e.target.value), required: true,
								onBlur: (e) => setDisplayName(e.target.value.trim()), autoComplete: "off",
								disabled: registrationBusy || registration?.token === summary.token, "aria-describedby": "dshap-registration-name-help" }),
							el("span", { className: "dshap-help", id: "dshap-registration-name-help" }, tt("reg.nameHelp")),
						),
					),
					localError ? el("div", { className: "dshap-warn", role: "alert" }, localError === "crypto" ? tt("reg.crypto") : registrationError(localError)) : null,
					),
					el("div", { className: "dshap-actions" },
						el("button", { className: "dshap-btn", type: "submit", disabled: !eligible || registrationBusy }, tt("reg.confirm")),
						el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", disabled: registrationBusy, onClick: closeConfirmation }, registration?.token === summary.token ? tt("reg.close") : tt("reg.cancel")),
					),
				) : null,
				registration ? el("div", { className: "dshap-registration-status", role: "status", "aria-live": "polite" },
					el("div", { className: "dshap-hrow" }, registration.state === "saved" ? tt("reg.saved")
						: registration.state === "refresh-failed" ? tt("reg.refreshFailed")
						: registration.state === "failed" ? tt("reg.failed")
						: registration.state === "pending" ? tt("reg.pending") : tt("reg.unknown")),
					registration.code ? el("div", { className: "dshap-foot" }, registrationError(registration.code)) : null,
					registration.credentialRetained === true ? el("div", { className: "dshap-warn", role: "alert" }, tt("reg.credentialRetained")) : null,
					el("div", { className: "dshap-foot" }, ["saved", "refresh-failed"].includes(registration.state)
						? tt("reg.successDetails", { provider: registration.providerId || "—", model: registration.modelId || "—" })
						: `${tt("reg.providerId")}: ${registration.providerId || "—"} · ${tt("reg.modelId")}: ${registration.modelId || "—"}`),
					el("div", { className: "dshap-actions" },
						["unknown", "pending"].includes(registration.state) ? el("button", {
							className: "dshap-btn dshap-btn-ghost", type: "button", disabled: registrationBusy,
							onClick: () => queryRegistration("status"),
						}, tt("reg.query")) : null,
						registration.state === "refresh-failed" ? el("button", {
							className: "dshap-btn dshap-btn-ghost", type: "button", disabled: registrationBusy,
							onClick: () => queryRegistration("refresh"),
						}, tt("reg.refresh")) : null,
					),
					typeof openModelsSettings === "function"
						? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", onClick: () => openModelsSettings("models") }, tt("reg.openSettings"))
						: el("div", { className: "dshap-foot" }, tt("reg.settings")),
				) : null,

				/* ---- 进行中 / 结果 ---- */
				running
					? el(VerdictBanner, { running: true, verdict: { level: "running" } })
					: fatal ? el(VerdictBanner, { error: fatal }) : result ? el(VerdictBanner, { verdict: result.verdict, error: result.error }) : el(VerdictBanner, { verdict: { level: "idle", headline: tt("idle.title") } }),
				el("div", { className: "dshap-primary-next" },
					el("span", { className: "dshap-foot" }, ["saved", "refresh-failed"].includes(registration?.state) ? tt("reg.saved") : result ? tt("reg.notice") : tt("foot.needInput")),
					result ? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", ref: addButtonRef,
						disabled: !eligible || registrationBusy, onClick: openConfirmation,
						title: unavailableCode ? registrationError(unavailableCode) : tt("reg.notice"),
					}, opening ? tt("reg.checking") : tt("reg.add")) : null,
				),

				metrics ? el("div", { className: "dshap-metrics" },
					el(Metric, { name: tt("metric.ttft"), grade: metrics.ttftGrade, value: fmtMs(metrics.ttftMedian), note: ttftNote(metrics.ttftMedian) }),
						el(Metric, { name: tt("metric.tps"), grade: metrics.tpsGrade, value: fmtTps(metrics.tpsMedian), note: tpsNoteWithReason(metrics.tpsMedian, sampleEvent?.streamed) }),
						el(Metric, { name: tt("metric.rate"), grade: metrics.rateGrade, value: fmtPct(metrics.successRate), note: `${rateNote(metrics.successRate)} · ${metrics.successes ?? 0}/${metrics.attempts ?? 0}` }),
				) : null,
				groups.some((g) => ["network", "auth", "probe", "speed"].includes(g.stage))
					? el("ol", { className: "dshap-stage-timeline", "aria-label": tt("checks.title") },
						...["network", "auth", "probe", "speed"].map((stageName, index) => {
							const group = groups.find((item) => item.stage === stageName);
							const checks = group?.checks ?? [];
							const order = ["network", "auth", "probe", "speed"];
							const started = Boolean(group);
							const advanced = groups.some((item) => order.indexOf(item.stage) > index);
							const stageResult = result?.stages;
							const payload = stageName === "network" ? stageResult?.network : stageName === "auth" ? stageResult?.auth : stageName === "probe" ? (sampleEvent || stageResult?.sample) : (liveMetrics || result?.metrics);
							const failed = checks.some((check) => check.status === "fail")
								|| (started && payload?.ok === false)
								|| (stageName === "speed" && payload?.successRate != null && payload.successRate < 1);
							const warned = checks.some((check) => check.status === "warn");
							const completed = advanced || payload?.ok === true || (stageName === "speed" && Boolean(payload));
							const runningStage = running && started && !failed && !completed;
							const stopped = started && !running && !completed && !failed;
							const measured = stageName === "probe" ? payload?.totalMs : checks.some((check) => check.ms != null) ? checks.reduce((total, check) => total + (Number(check.ms) || 0), 0) : null;
							const stateText = failed || warned ? tt("state.fail") : runningStage ? tt("state.running") : completed ? tt("state.ok") : stopped ? tt("state.stopped") : result ? tt("state.skipped") : tt("state.waiting");
							return el("li", { className: "dshap-stage-step", key: stageName, "aria-current": runningStage ? "step" : undefined },
								el("span", { className: "dshap-stage-step-index" }, `0${index + 1}`),
								el("span", { className: "dshap-stage-step-title" }, tt(`stage.${stageName}`)),
								el("span", { className: "dshap-stage-step-status" }, stateText),
								el("span", { className: "dshap-stage-step-time" }, fmtMs(measured)),
							);
						}),
					) : null,

					sampleEvent || speed?.failures?.length || modelEvent || modelsEvent?.models?.length
						? el("div", { className: "dshap-evidence" },
							sampleEvent ? el("section", { className: "dshap-evidence-block" },
								el("div", { className: "dshap-section-title" },
									el("div", { className: "dshap-hrow" }, tt("sample.title")),
									modelEvent ? el("div", { className: "dshap-workmeta" }, modelEvent.auto ? tt("model.auto") : tt("model.yours")) : null,
								),
								sampleEvent.text ? el("pre", { className: "dshap-sample" }, sampleEvent.text) : el("p", { className: "dshap-empty" }, tt("sample.none")),
								sampleEvent.where && !sampleEvent.ok ? el("div", { className: "dshap-where" }, sampleEvent.where) : null,
								sampleEvent.error && !sampleEvent.ok ? el("pre", { className: "dshap-raw" }, String(sampleEvent.error).slice(0, 600)) : null,
							) : null,
							modelEvent?.notice ? el("div", { className: "dshap-warn", role: "status" }, modelEvent.notice) : null,
							modelsEvent?.models?.length ? el("section", { className: "dshap-evidence-block" },
								el("div", { className: "dshap-section-title" },
									el("div", { className: "dshap-hrow" }, tt("models.title")),
									el("div", { className: "dshap-workmeta" }, tt("workbench.models", { count: modelsEvent.models.length })),
								),
								el("div", { className: "dshap-chips" }, ...chatModelNames(modelsEvent.models, 14).map((n) =>
									el("span", { className: "dshap-chip", key: n }, n))),
							) : null,
							speed?.failures?.length ? el("section", { className: "dshap-evidence-block" },
								el("div", { className: "dshap-hrow" }, `${tt("fail.title")} (${speed.failures.length})`),
								el("div", { className: "dshap-failure-list" }, ...speed.failures.map((f, index) =>
									el("div", { className: "dshap-failure", key: `failure-${index}` }, `#${index + 1} ${f.where ? f.where + " — " : ""}${f.error ?? ""}`))),
							) : null,
						) : null,

					groups.some((g) => ["network", "auth", "probe", "speed"].includes(g.stage) && g.checks.length > 0) || (speed?.failures?.length ?? 0) > 0
						? el("details", { className: "dshap-diagnostics" },
							el("summary", { className: "dshap-hrow" }, tt("checks.title")),
							...["network", "auth", "probe", "speed"].map((stageName) => {
								const group = groups.find((item) => item.stage === stageName);
								return group ? el("div", { className: "dshap-stage", key: stageName },
									el("div", { className: "dshap-stage-h" }, tt(`stage.${stageName}`)),
									...group.checks.map((check, index) => el(CheckRow, { key: `${stageName}-${index}`, check })),
								) : null;
							}),
							speed?.failures?.length ? el("div", { className: "dshap-failure-list" }, ...speed.failures.map((f, index) =>
								el("pre", { className: "dshap-raw", key: `raw-failure-${index}` }, `#${index + 1} ${f.where ? f.where + "\n" : ""}${f.error ?? ""}`))) : null,
						) : null,

					result || fatal || running || events.length || registration
						? el("div", { className: "dshap-report-actions" },
							result ? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", onClick: onCopy }, copied ? tt("copied") : tt("copy")) : null,
							result || events.length ? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", onClick: onReset }, tt("reset")) : null,
						) : null,

				!result && !fatal && events.length === 0 && !running
					? el(
							"div",
							{ className: "dshap-idle-panel" },
							el(
								"div",
								{ className: "dshap-idle" },
								el(Icon, null),
								el("div", { className: "dshap-idle-t" }, tt("idle.title")),
								el("div", { className: "dshap-idle-b" }, tt("idle.body")),
							),
						)
					: null,
				),
			));
		}

		/* ============================ 注册 ============================ */

		function registerPanel(ctx, getOpenModelsSettings) {
			const slots = ctx.slots;
			const disposers = [];
			// Both seats are declared by shell plugins this package does not depend on,
			// so each registration is wrapped in slots.inject: a shell that never declares
			// the seat leaves the panel absent instead of failing boot.
			disposers.push(slots.inject("sidebar.panellist", () => slots.register({
				name: "sidebar.panellist",
				id: PANEL_ID,
				order: PANEL_ORDER,
				label: () => tt("entry.label"),
			}, Icon)));
			disposers.push(slots.inject("main", () => slots.register({
				name: "main",
				key: PANEL_ID,
				inject: () => ({ getOpenModelsSettings }),
			}, Panel)));
			return () => {
				for (const dispose of disposers.splice(0)) dispose();
			};
		}

		const inject = ["slots", "locale", "layout"];

		function apply(ctx) {
			let openModelsSettings;
			// Optional Host capability: older hosts keep the textual Settings guidance.
			ctx.inject?.(["settingsNavigation"], (child) => {
				openModelsSettings = (sectionId) => child.settingsNavigation.openSection(sectionId);
				return () => { openModelsSettings = undefined; };
			});
			ctx.effect(() => {
				try {
					return ctx.locale.register(NS, { zh, en });
				} catch {
					return () => {};
				}
			}, "api-detect: dictionaries");
			try {
				setRuntimeTranslate(ctx.locale.bind(NS));
			} catch {
				/* keep the built-in zh dictionary */
			}
			const disposers = [];
			try {
				disposers.push(registerPanel(ctx, () => openModelsSettings));
			} catch (error) {
				console.warn("[api-detect] panel registration failed:", error);
			}
			ctx.effect(() => () => {
				for (const dispose of disposers.splice(0)) dispose();
			}, "api-detect: panel");
		}

		/* The module loader calls this factory and uses its RETURN VALUE as the
		 * plugin module. Omitting the return hands it `undefined`, and the web
		 * shell fails to boot with no plugin-specific hint — that is exactly
		 * what the first shipped version did. */
			return { inject, apply };
		} catch (error) {
			console.error("[api-detect] client factory failed; panel disabled:", error);
			return { inject: [], apply() {} };
		}
	},
});