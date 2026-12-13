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
			models: "api/dsh-api-detect/models",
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
			"page.title": "API 检测工作台",
			"page.subtitle": "验证 API 连通性、模型可用性与响应性能。",
			"form.provider": "服务商",
			"form.provider.help": "可搜索名称或地址，选择预设后自动填入地址",
			"form.base": "API 地址（Endpoint）",
			"form.base.help": "域名自动补全 /v1，已有路径不变。",
			"form.key": "API Key",
			"form.key.help": "仅在确认新建服务商时保存 API Key。",
			"form.key.show": "显示",
			"form.key.hide": "隐藏",
			"form.model": "模型名称（Model ID）",
			"form.model.help": "可手动输入或从列表选择，留空自动选择。",
			"form.api": "接口协议",
			"protocol.openai": "OpenAI 兼容（绝大多数服务商）",
			"protocol.anthropic": "Anthropic 原生",
			"protocol.gemini": "Google Gemini 原生",
			"form.api.help": "OpenAI 兼容＝绝大多数服务商（DeepSeek、Kimi、智谱…）都用这套格式，选它就行；只有 Anthropic、Gemini 官方接口才选后面两项。",
			"adv.summary": "高级设置",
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
			"cancel": "停止检测",
			"reset": "清空结果",
			"copy": "复制报告",
			"copied": "已复制",
			"foot.key": "仅检测不保存 Key。地址、模型和 Key 不会记入本页偏好。",
			"reg.add": "添加到模型",
			"reg.review": "先核对已测通的模型和目标服务商，确认后再保存。",
			"reg.title": "确认添加到 DSH 模型",
			"reg.appendTitle": "确认追加到已有服务商",
			"reg.notice": "以下为成功检测的只读快照。确认后 DSH 保存配置及凭据；关闭确认区不会撤销已经提交的操作。",
			"reg.appendNotice": "仅追加这个已测通模型；目标名称、地址、协议、已有模型和凭据保持不变。",
			"reg.existingHelp": "目标来自完整地址、协议和凭据均一致的现有配置。多个候选时请先选择。",
			"reg.confirmAppend": "确认追加",
			"reg.chooseProvider": "请选择服务商",
			"reg.already": "已在模型中。",
			"reg.alreadyDetails": "服务商 {provider} 已包含模型 {model}，未重复写入。",
			"reg.appendSuccessDetails": "已向服务商 {provider} 追加模型 {model}。",
			"reg.providerId": "服务商 ID",
			"reg.displayName": "显示名称",
			"reg.idHelp": "小写字母开头，仅含小写字母、数字及单个连字符分隔的字段，不以连字符结尾。",
			"reg.nameHelp": "已填写的名称会在当前连接保留；自定义地址请填写服务商名称。首尾空白会自动去除。",
			"reg.baseURL": "API 地址",
			"reg.protocol": "协议",
			"reg.modelId": "模型 ID",
			"reg.profile": "配置档案",
			"reg.confirm": "确认添加",
			"reg.close": "关闭",
			"reg.cancel": "取消",
			"reg.successDetails": "已添加提供商 {provider} 和模型 {model}。",
			"reg.checking": "正在准备添加信息…",
			"reg.error.prepare-failed": "暂时无法准备添加信息，请再次点击「添加到模型」重试。",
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
			"reg.error.provider-changed": "目标服务商或凭据已变化，请重新检测。",
			"reg.error.already-present": "该模型已在服务商中，无需重复添加。",
			"reg.error.credential-failed": "凭据保存失败，请重新检测后再试。",
			"reg.error.credential-retained": "添加未完成，本操作创建的独占凭据可能仍然留存。请先到「设置 → 模型」核查，再重新检测。",
			"reg.error.config-failed": "模型配置保存失败，请重新检测后再试。",
			"reg.error.unknown": "无法确认操作结果，请查询状态。",
			"reg.error.refresh-failed": "配置已保存，但模型目录刷新失败。",
			"reg.error.busy": "这个检测结果已有提交操作，请查询原操作状态。",
			"foot.needInput": "填写 API 地址和 API Key 后即可开始检测。",
			"prog.running": "检测中",
			"prog.done": "检测完成",
			"running.body": "正在逐层探测网络、Key、真实对话和速度。",
			"prog.failed": "检测结束（有失败项）",
			"stage.network": "网络连通性",
			"stage.auth": "Key 与模型匹配",
			"stage.probe": "真实对话测试",
			"stage.speed": "速度与稳定性",
			"model.title": "这次测的是哪个模型",
			"model.yours": "这是你自己填的模型名，测的就是它。",
			"model.auto": "这是替你从服务商列表里挑的一个，不是你指定的。如果这不是你打算用的模型，回到上面「模型名」里改成你要的那个。",
			"form.model.chiplabel": "该地址实际提供的模型（点一下填入）：",
			"form.model.placeholder": "输入模型 ID 或选择",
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
			"state.ok": "已通过",
			"state.fail": "失败",
			"state.running": "进行中",
			"state.waiting": "等待中",
			"state.stopped": "已停止",
			"state.skipped": "已跳过",
			"results.title": "检测结果",
			"results.response": "对话响应与模型列表",
			"results.tokens": "输出 Token",
			"results.time": "响应耗时",
			"workbench.title": "检测进度",
			"config.title": "API 配置",
			"appearance.label": "外观",
			"appearance.system": "跟随系统",
			"appearance.light": "浅色模式",
			"appearance.dark": "深色模式",
			"appearance.temporary": "外观仅在当前页面生效，未能保存。",
			"status.failed": "检测失败",
			"status.success": "检测成功",
			"status.retry": "检查诊断信息，调整配置后重新检测。",
			"status.elapsed": "本页检测耗时 {seconds} 秒",
			"details.title": "检测流程详情",
			"status.next": "当前阶段：{stage}",
			"workbench.technical": "技术详情",
			"workbench.models": "本次返回 {count} 个模型；在配置区选择模型",
			"idle.title": "尚未开始检测",
			"idle.body": "填写 API 配置信息后，开始一次诊断。",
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
			"state.warn": "警告",
			"form.basic": "基础服务配置",
			"form.auth": "鉴权与模型配置",
			"form.custom": "自定义 / 其他（OpenAI 兼容）",
			"form.search": "搜索服务商",
			"form.noProvider": "未找到匹配的服务商",
			"form.switch": "切换目标将清空当前 API Key，请确认是否继续。",
			"form.protocol": "确认将当前 API Key 用于新协议？",
			"form.review": "连接已更改，请重新确认模型名称。",
			"address.auto": "/v1 自动补全",
			"address.has": "已含 /v1",
			"address.keep": "原样使用",
			"address.info": "API 地址填写说明",
			"address.body": "支持域名或完整 API 基础地址。仅填写域名时自动补全 /v1，已有自定义路径时保留原路径。请勿在地址中填写 API Key。",
			"address.target": "实际请求基础地址",
			"address.note": "检测请求将发送至上述服务商地址。",
			"address.invalid": "请输入有效的 API 地址。",
			"list.fetch": "获取可用模型",
			"list.short": "获取模型",
			"list.busy": "获取中…",
			"list.retry": "重新获取",
			"list.refresh": "刷新模型",
			"list.count": "已获取 {count} 个模型",
			"list.title": "服务商提供的模型",
			"list.matched": "匹配 {count} 个模型",
			"list.total": "共 {count} 个",
			"list.keys": "↑ ↓ 选择　 Enter 确认　 Esc 关闭",
			"list.none": "未找到匹配的模型",
			"list.use": "使用输入值",
			"list.empty": "服务商未返回可选模型，请手动输入模型 ID。",
			"list.cached": "正在显示上次成功获取的列表。",
			"list.limit": "列表未完整加载，可手动输入模型 ID。",
			"list.unauthorized": "API Key 无效或已过期。",
			"list.forbidden": "当前 Key 无权访问模型目录。",
			"list.missing": "当前地址未找到模型目录。",
			"list.unsupported": "当前服务商不支持该目录请求。",
			"list.rate": "请求过于频繁，请稍后重试。",
			"list.server": "服务商暂时不可用。",
			"list.timeout": "获取模型超时，请检查网络。",
			"list.format": "无法识别模型列表。",
			"list.network": "获取模型失败，请检查连接或手动填写模型 ID。",
			"list.filtered": "搜索或输入模型 ID",
			"list.open": "展开模型列表",
			"list.direct": "当前服务商未提供模型列表。直接使用 {model} 执行真实对话测试可能产生服务商调用费用。继续检测？",
			"adv.collapse": "收起高级设置",
			"form.reset": "重置",
			"form.resetConfirm": "重置检测配置？将清空当前地址、API Key、模型名称和检测结果，并恢复默认高级设置。已添加到 DSH 的模型不会受到影响。",
			"form.rerun": "重新检测",
			"form.resume": "继续检测",
			"form.error": "无法完成检测，请检查服务连接后重试。",
			"metric.mean": "平均响应时间",
			"metric.meanNote": "成功请求的平均耗时",
			"reg.models": "已有模型（{count}）",
			"hint.idle.title": "检测提示",
			"hint.idle.body": "检测不会自动保存 API Key，检测通过后可直接添加到模型。",
			"hint.address.title": "地址提示",
			"hint.address.body": "请填写有效的 API 地址。",
			"hint.key.title": "配置提示",
			"hint.key.body": "请填写 API Key 后继续。",
			"hint.loading.title": "获取中",
			"hint.loading.body": "正在获取服务商提供的模型列表。",
			"hint.loaded.title": "获取成功",
			"hint.loaded.body": "已获取 {count} 个模型，选择模型后即可开始检测。",
			"hint.error.title": "获取失败",
			"hint.error.body": "获取模型列表失败，请检查配置或手动填写模型 ID。",
			"hint.unsupported.title": "模型提示",
			"hint.unsupported.body": "当前服务商未提供模型列表，请手动输入模型 ID。",
			"hint.selected.title": "检测提示",
			"hint.selected.body": "已选择 {model}，可以开始检测。",
			"hint.running.title": "正在检测",
			"hint.running.body": "正在检测 API 连通性与模型可用性，请稍候。",
			"hint.stopped.title": "已停止",
			"hint.stopped.body": "检测已停止，可调整配置后重新检测。",
			"hint.passed.title": "检测通过",
			"hint.passed.body": "模型已通过检测，可直接点击「添加到模型」。",
			"hint.unsupportedHost.title": "检测通过",
			"hint.unsupportedHost.body": "模型可正常使用，当前环境暂不支持直接添加。",
			"hint.failed.title": "检测失败",
			"hint.failed.body": "检测未通过，请根据检测结果调整配置。",
			"hint.changed.title": "需要重新检测",
			"hint.changed.body": "检测参数已修改，请重新检测后添加模型。",
			"hint.expired.title": "需要重新检测",
			"hint.expired.body": "上次检测已过期，请重新检测。",
			"hint.prepare.title": "添加提示",
			"hint.prepare.body": "请确认服务商及模型信息。",
			"hint.append.title": "追加提示",
			"hint.append.body": "将沿用已有服务商凭据，仅追加当前模型。",
			"hint.saving.title": "正在添加",
			"hint.saving.body": "正在将模型添加到 DSH，请稍候。",
			"hint.saved.title": "添加成功",
			"hint.saved.body": "模型已成功添加，可前往模型设置查看。",
			"hint.exists.title": "已存在",
			"hint.exists.body": "当前模型已存在，无需重复添加。",
			"hint.refresh.title": "已保存",
			"hint.refresh.body": "模型已保存，目录刷新失败，请重试刷新。",
			"hint.saveError.title": "添加失败",
			"hint.saveError.body": "添加未完成，请查看失败原因。",
			"hint.unknown.title": "待确认",
			"hint.unknown.body": "暂时无法确认保存结果，请先查询添加状态。",
		};

		const en = {
			"entry.label": "API Check",
			"page.title": "API diagnostic workbench",
			"page.subtitle": "Verify API connectivity, model availability and response performance.",
			"form.provider": "Provider",
			"form.provider.help": "Search by name or address. A preset fills in its address.",
			"form.base": "API address (Endpoint)",
			"form.base.help": "Just the host is enough (/v1 is appended); a full path is used as-is.",
			"form.key": "API key",
			"form.key.help": "The key is saved only when you confirm a new provider.",
			"form.key.show": "Show",
			"form.key.hide": "Hide",
			"form.model": "Model name (Model ID)",
			"form.model.help": "Type or select a model, or leave blank for automatic selection.",
			"form.api": "Protocol",
			"protocol.openai": "OpenAI-compatible (most providers)",
			"protocol.anthropic": "Anthropic native",
			"protocol.gemini": "Google Gemini native",
			"form.api.help": "OpenAI-compatible covers most providers (DeepSeek, Kimi, Zhipu…). Only Anthropic and Gemini official APIs need the other two.",
			"adv.summary": "Advanced settings",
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
			"cancel": "Stop check",
			"reset": "Clear result",
			"copy": "Copy report",
			"copied": "Copied",
			"foot.key": "This page does not remember the key, address or model.",
			"reg.add": "Add to models",
			"reg.review": "Review the verified model and target provider before saving.",
			"reg.title": "Confirm adding to DSH models",
			"reg.appendTitle": "Confirm append to existing provider",
			"reg.notice": "This is the read-only snapshot of the successful check. Confirmation saves configuration and credentials in DSH. Closing this area does not undo an operation already submitted.",
			"reg.appendNotice": "Only this verified model is appended. The target name, endpoint, protocol, existing models and credential remain unchanged.",
			"reg.existingHelp": "Targets have the same full endpoint, protocol and credential. Select one when multiple candidates exist.",
			"reg.confirmAppend": "Confirm append",
			"reg.chooseProvider": "Select a provider",
			"reg.already": "Already in models.",
			"reg.alreadyDetails": "Provider {provider} already contains model {model}; nothing was written again.",
			"reg.appendSuccessDetails": "Appended model {model} to provider {provider}.",
			"reg.providerId": "Provider ID",
			"reg.displayName": "Display name",
			"reg.idHelp": "Start with a lowercase letter, then use lowercase letters or digits separated by single hyphens; no trailing hyphen.",
			"reg.nameHelp": "Edited names are kept for this connection. Enter a provider name for custom endpoints; surrounding spaces are trimmed.",
			"reg.baseURL": "API address",
			"reg.protocol": "Protocol",
			"reg.modelId": "Model ID",
			"reg.profile": "Profile",
			"reg.confirm": "Confirm Add",
			"reg.close": "Close",
			"reg.cancel": "Cancel",
			"reg.successDetails": "Added provider {provider} and model {model}.",
			"reg.checking": "Preparing model details…",
			"reg.error.prepare-failed": "Model details could not be prepared. Select Add to models to retry.",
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
			"reg.error.provider-changed": "The target provider or credential changed. Run a new check.",
			"reg.error.already-present": "This provider already contains the model; no duplicate is needed.",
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
			"stage.network": "Network connectivity",
			"stage.auth": "Key and model",
			"stage.probe": "Live conversation",
			"stage.speed": "Speed and stability",
			"model.title": "Which model this test used",
			"model.yours": "This is the model name you entered — that is what got tested.",
			"model.auto": "Auto-picked from the provider's list, not chosen by you. If it isn't the model you plan to use, change it in the model field above.",
			"form.model.warn": "",
			"form.model.chiplabel": "Models this address actually offers (click to fill):",
			"form.model.placeholder": "Type or select a model ID",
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
			"state.ok": "Passed",
			"state.fail": "Failed",
			"state.running": "Running",
			"state.waiting": "Waiting",
			"state.stopped": "Stopped",
			"state.skipped": "Skipped",
			"results.title": "Check results",
			"results.response": "Response and model list",
			"results.tokens": "Output tokens",
			"results.time": "Response time",
			"workbench.title": "Check progress",
			"config.title": "API configuration",
			"appearance.label": "Appearance",
			"appearance.system": "System",
			"appearance.light": "Light",
			"appearance.dark": "Dark",
			"appearance.temporary": "Appearance applies to this page only; it could not be saved.",
			"status.failed": "Check failed",
			"status.success": "Check succeeded",
			"status.retry": "Review the diagnostic details, adjust the configuration and run the check again.",
			"status.elapsed": "Elapsed in this view: {seconds} s",
			"details.title": "Workflow details",
			"status.next": "Current stage: {stage}",
			"workbench.technical": "Technical details",
			"workbench.models": "{count} models returned; select in configuration",
			"idle.title": "No check started",
			"idle.body": "Enter an API address and key to start a diagnosis.",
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
			"state.warn": "Warning",
			"form.basic": "Service connection",
			"form.auth": "Authentication and model",
			"form.custom": "Custom / Other (OpenAI compatible)",
			"form.search": "Search providers",
			"form.noProvider": "No matching providers",
			"form.switch": "Changing the destination clears the current API key. Continue?",
			"form.protocol": "Use the current API key with the new protocol?",
			"form.review": "Connection changed. Check the model ID again.",
			"address.auto": "Auto /v1",
			"address.has": "Includes /v1",
			"address.keep": "As entered",
			"address.info": "About the API address",
			"address.body": "Enter a domain or base URL. Domains default to /v1. Custom paths are preserved. Do not include an API key.",
			"address.target": "Request base URL",
			"address.note": "Requests go to the provider address above.",
			"address.invalid": "Enter a valid API address.",
			"list.fetch": "Fetch models",
			"list.short": "Fetch",
			"list.busy": "Loading…",
			"list.retry": "Retry",
			"list.refresh": "Refresh",
			"list.count": "Loaded {count} models",
			"list.title": "Provider models",
			"list.matched": "{count} matches",
			"list.total": "{count} total",
			"list.keys": "↑ ↓ Select　 Enter Confirm　 Esc Close",
			"list.none": "No matching models",
			"list.use": "Use typed ID",
			"list.empty": "No models returned. Enter an ID manually.",
			"list.cached": "Showing the last successful list.",
			"list.limit": "Partial list. You can type a model ID.",
			"list.unauthorized": "Invalid or expired API key.",
			"list.forbidden": "This key cannot access the model list.",
			"list.missing": "Model list not found at this address.",
			"list.unsupported": "This provider does not support listing models.",
			"list.rate": "Too many requests. Try again later.",
			"list.server": "The provider is temporarily unavailable.",
			"list.timeout": "Model request timed out. Check your connection.",
			"list.format": "Unrecognized model list.",
			"list.network": "Check your connection or enter a model ID manually.",
			"list.filtered": "Search or type a model ID",
			"list.open": "Show model list",
			"list.direct": "No model list is available. A live chat test with {model} may incur provider charges. Continue?",
			"adv.collapse": "Hide advanced settings",
			"form.reset": "Reset",
			"form.resetConfirm": "Clear the address, API key, model ID and results and restore advanced defaults? Saved DSH models will not change.",
			"form.rerun": "Run again",
			"form.resume": "Continue testing",
			"form.error": "Unable to complete the check. Check your connection and try again.",
			"metric.mean": "Mean response time",
			"metric.meanNote": "Average duration of successful requests",
			"reg.models": "Existing models ({count})",
			"hint.idle.title": "Check tip",
			"hint.idle.body": "Checking does not save your API key. Add the model after it passes.",
			"hint.address.title": "Address",
			"hint.address.body": "Enter a valid API address.",
			"hint.key.title": "Configuration",
			"hint.key.body": "Enter an API key to continue.",
			"hint.loading.title": "Loading",
			"hint.loading.body": "Fetching the provider’s model list.",
			"hint.loaded.title": "Models loaded",
			"hint.loaded.body": "Select one of the {count} models to start a check.",
			"hint.error.title": "Fetch failed",
			"hint.error.body": "Check the connection or type a model ID manually.",
			"hint.unsupported.title": "Model ID needed",
			"hint.unsupported.body": "No model list available. Type a model ID.",
			"hint.selected.title": "Ready",
			"hint.selected.body": "Selected {model}. You can start the check.",
			"hint.running.title": "Checking",
			"hint.running.body": "Checking API connectivity and model availability.",
			"hint.stopped.title": "Stopped",
			"hint.stopped.body": "Adjust the settings and run another check.",
			"hint.passed.title": "Check passed",
			"hint.passed.body": "The model passed. Choose Add to models to save it.",
			"hint.unsupportedHost.title": "Check passed",
			"hint.unsupportedHost.body": "The model works. Direct addition is unavailable here.",
			"hint.failed.title": "Check failed",
			"hint.failed.body": "Review the results and adjust your configuration.",
			"hint.changed.title": "Check again",
			"hint.changed.body": "Settings changed. Run another check before adding.",
			"hint.expired.title": "Check again",
			"hint.expired.body": "The previous check has expired.",
			"hint.prepare.title": "Confirm addition",
			"hint.prepare.body": "Check the provider and model details.",
			"hint.append.title": "Append model",
			"hint.append.body": "Only this model will be added. Existing credentials will be reused.",
			"hint.saving.title": "Adding",
			"hint.saving.body": "Adding the model to DSH.",
			"hint.saved.title": "Added",
			"hint.saved.body": "The model is available in model settings.",
			"hint.exists.title": "Already present",
			"hint.exists.body": "This model has already been added.",
			"hint.refresh.title": "Saved",
			"hint.refresh.body": "Catalog refresh failed. Retry the refresh.",
			"hint.saveError.title": "Add failed",
			"hint.saveError.body": "Review the error before trying again.",
			"hint.unknown.title": "Status unknown",
			"hint.unknown.body": "Check the save status before continuing.",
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

		// Appearance has its own enum-only key so business savePrefs never overwrites it.
		const APPEARANCE_KEY = PREFS_KEY + ":appearance";
		const APPEARANCE_MODES = ["system", "light", "dark"];
		function readAppearance() {
			try {
				const saved = localStorage.getItem(APPEARANCE_KEY);
				if (APPEARANCE_MODES.includes(saved)) return saved;
			} catch { /* Defaults remain usable when storage is unavailable. */ }
			return "system";
		}
		function systemAppearance() {
			return typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
		}
		function useAppearance() {
			const [mode, setMode] = useState(readAppearance);
			const [system, setSystem] = useState(systemAppearance);
			const [temporary, setTemporary] = useState(false);
			useEffect(() => {
				if (typeof window.matchMedia !== "function") return;
				const query = window.matchMedia("(prefers-color-scheme: dark)");
				const update = () => setSystem(query.matches ? "dark" : "light");
				update();
				query.addEventListener("change", update);
				return () => query.removeEventListener("change", update);
			}, []);
			function select(value) {
				if (!APPEARANCE_MODES.includes(value)) return;
				if (value === "system") setSystem(systemAppearance());
				setMode(value);
				try { localStorage.setItem(APPEARANCE_KEY, value); setTemporary(false); }
				catch { setTemporary(true); }
			}
			return { mode, resolved: mode === "system" ? system : mode, temporary, select };
		}

		/* ============================== 样式 ============================== */

		const CSS = `
.dshap-container{
 --pill:#f3f3f3;--pill-line:#dedede;--hover:#f1f1f1;--popover:#fff;--accent:#39745b;--success:#28724f;--danger:#ad4040;--notice:#88601d;
 --spacing-4:4px;--spacing-8:8px;--spacing-12:12px;--spacing-16:16px;--spacing-20:20px;--spacing-24:24px;--spacing-28:28px;--spacing-32:32px;--spacing-40:40px;--spacing-48:48px;--spacing-64:64px;
 --page-max-width:1080px;--card-padding:var(--spacing-24);--element-gap:var(--spacing-8);--radius-card:12px;--radius-input:8px;--radius-button:8px;--radius-small:8px;--radius-pill:999px;
 --color-page:#f7f7f7;--color-surface:#fcfcfc;--color-surface-secondary:#f8f8f8;--color-text-primary:#171717;--color-text-secondary:#626262;--color-text-muted:#737373;--color-border:#e1e1e1;--color-primary:#171717;--color-primary-hover:#333333;--color-primary-text:#ffffff;--color-accent:#ededed;--color-link:#333333;--color-input:#ffffff;--color-input-border:#8a8a8a;
 --dshap-bg:var(--color-page);--dshap-surface:var(--color-surface);--dshap-surface-2:var(--color-surface-secondary);--dshap-line:var(--color-border);--dshap-input-line:var(--color-input-border);--dshap-text:var(--color-text-primary);--dshap-muted:var(--color-text-secondary);--dshap-action:var(--color-primary);--dshap-action-hover:var(--color-primary-hover);--dshap-action-text:var(--color-primary-text);--dshap-action-label:var(--color-primary);
 --dshap-success:#333333;--dshap-success-bg:#f5f5f5;--dshap-error:#333333;--dshap-error-bg:#f3f3f3;--dshap-warning:#444444;--dshap-warning-bg:#f3f3f3;--dshap-running-bg:#ebebeb;--dshap-focus:var(--color-link);
 --font-display:"DM Sans",Manrope,"Segoe UI","MiSans","HarmonyOS Sans SC","Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;--font-body:"Segoe UI","HarmonyOS Sans SC","MiSans","Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;--font-mono:"JetBrains Mono",Consolas,"Noto Sans SC","Microsoft YaHei",monospace;--font-numeric:"DM Sans","Segoe UI",var(--font-body);--font-weight-regular:400;--font-weight-medium:500;--font-weight-semibold:600;
 --text-title:26px;--text-region:18px;--text-config:18px;--text-status:17px;--text-stage:15px;--text-label:15px;--text-input:14px;--text-body:14px;--text-helper:13px;--text-badge:13px;--text-data:13px;
 --dshap-font:var(--font-body);--dshap-fast:150ms;--dshap-motion:200ms;--dshap-ease:cubic-bezier(.2,.7,.2,1);
 container:dshap-panel / inline-size;width:100%;height:100%;min-width:0;overflow-y:auto;overscroll-behavior:contain;scrollbar-gutter:stable;background:var(--dshap-bg);color:var(--dshap-text);color-scheme:light;font:var(--font-weight-regular) var(--text-body)/1.65 var(--font-body)
}
.dshap-container[data-theme="dark"]{color-scheme:dark;--pill:#2b2b2b;--pill-line:#484848;--hover:#404040;--popover:#292929;--accent:#8fc5ab;--success:#83cba4;--danger:#f29b9b;--notice:#e2bd7b;--color-page:#151515;--color-surface:#202020;--color-surface-secondary:#292929;--color-text-primary:#f5f5f5;--color-text-secondary:#b5b5b5;--color-text-muted:#a3a3a3;--color-border:#383838;--color-primary:#f2f2f2;--color-primary-hover:#dadada;--color-primary-text:#171717;--color-accent:#383838;--color-link:#e0e0e0;--color-input:#262626;--color-input-border:#828282;--dshap-action-label:#f5f5f5;--dshap-success:#e0e0e0;--dshap-success-bg:#292929;--dshap-error:#d0d0d0;--dshap-error-bg:#292929;--dshap-warning:#d0d0d0;--dshap-warning-bg:#292929;--dshap-running-bg:#333333}
.dshap-container *{box-sizing:border-box;min-width:0}
.dshap-root{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;gap:24px;width:100%;max-width:calc(var(--page-max-width) + var(--spacing-48));margin:0 auto;padding:var(--spacing-24) var(--spacing-24) var(--spacing-32);color:var(--dshap-text);background:var(--dshap-bg)}
.dshap-app-header{display:flex;align-items:center;justify-content:space-between;gap:var(--spacing-16);padding:4px 0 6px}
.dshap-page-head{display:flex;align-items:center;gap:14px}
.dshap-brand{display:grid;place-items:center;flex:none;width:48px;height:48px;border-radius:14px;background:var(--dshap-action);color:var(--dshap-action-text)}
.dshap-brand>svg{width:30px;height:30px}
.dshap-title{margin:0;color:var(--dshap-text);font:600 var(--text-title)/1.3 var(--font-display)}
.dshap-sub{margin:3px 0 0;color:var(--dshap-muted);font-size:var(--text-helper)}
.dshap-config,.dshap-workspace{padding:var(--card-padding);border:1px solid var(--dshap-line);border-radius:var(--radius-card);background:var(--dshap-surface)}
.dshap-work-title{display:flex;align-items:center;gap:var(--spacing-8);margin:0;color:var(--dshap-text);font:600 var(--text-config)/1.4 var(--font-display)}
.dshap-work-title svg{width:20px;height:20px}
.dshap-workspace{display:flex;flex-direction:column;gap:0;min-height:0}
.dshap-workspace fieldset{margin:0;padding:0;border:0;min-inline-size:0}
.dshap-workhead{display:flex;align-items:center;justify-content:space-between;gap:var(--spacing-16);flex-wrap:wrap}
.dshap-workmeta{color:var(--dshap-muted);font-size:var(--text-helper);text-align:right;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.dshap-badge{display:inline-flex;align-items:center;gap:var(--spacing-8);padding:var(--spacing-4) var(--spacing-12);border-radius:var(--radius-pill);font-size:var(--text-badge);font-weight:500;line-height:1.5;background:var(--dshap-surface-2);color:var(--dshap-muted);white-space:nowrap}
.dshap-badge[data-state=running]{background:var(--dshap-running-bg);color:var(--dshap-action-label)}
.dshap-badge[data-state=success]{background:var(--dshap-success-bg);color:var(--dshap-success)}
.dshap-badge[data-state=failed]{background:var(--dshap-error-bg);color:var(--dshap-error)}
.dshap-field{display:flex;flex-direction:column;gap:6px}
.dshap-lab{display:flex;flex-direction:column;gap:var(--spacing-4);color:var(--dshap-text);font-size:var(--text-label);font-weight:500;line-height:1.5}
.dshap-help{color:var(--dshap-muted);font-size:var(--text-helper);font-weight:400;line-height:1.5}
.dshap-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--spacing-16)}
.dshap-input,.dshap-select{width:100%;height:44px;min-height:44px;padding:10px 12px;border:1px solid var(--dshap-input-line);border-radius:var(--radius-input);background:var(--color-input);color:var(--dshap-text);font:400 var(--text-input)/1.5 var(--font-body);transition:border-color var(--dshap-fast),background-color var(--dshap-fast);outline:none}
.dshap-input[readonly]{background:var(--dshap-surface-2);border-color:var(--dshap-line)}
.dshap-input::placeholder{color:var(--dshap-muted);opacity:1}
.dshap-input:hover,.dshap-select:hover{border-color:var(--dshap-text);background:var(--dshap-surface-2)}
.dshap-input:focus,.dshap-select:focus{border-color:var(--dshap-action-label);outline:2px solid var(--dshap-focus);outline-offset:2px}
.dshap-input:disabled,.dshap-select:disabled{background:var(--dshap-surface-2);color:var(--dshap-muted);cursor:not-allowed}
.dshap-select{appearance:auto}.dshap-select option{background:var(--dshap-surface);color:var(--dshap-text)}
.dshap-keywrap{position:relative;display:flex;align-items:center}
.dshap-keywrap .dshap-input{padding-right:var(--spacing-48)}
/* Keep the 44px hit area, but paint feedback inside the input border. */
.dshap-key-toggle{position:absolute;inset-inline-end:1px;top:0;width:44px;height:44px;display:grid;place-items:center;padding:6px;border:0;border-radius:12px;color:var(--dshap-muted);background:transparent content-box;cursor:pointer}
.dshap-key-toggle:hover{color:var(--dshap-action-label);background-color:var(--dshap-surface-2)}
.dshap-icon{width:18px;height:18px;flex:none;vertical-align:middle}
.dshap-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0}
.dshap-actions{display:flex;align-items:center;gap:var(--spacing-12);flex-wrap:wrap}
.dshap-btn,.dshap-mini{display:inline-flex;align-items:center;justify-content:center;gap:var(--spacing-8);min-height:44px;padding:10px 18px;border:1px solid transparent;border-radius:var(--radius-button);background:var(--dshap-action);color:var(--dshap-action-text);font:600 14px/1.5 var(--dshap-font);cursor:pointer;transition:background-color var(--dshap-fast),border-color var(--dshap-fast),transform 80ms}
.dshap-btn:hover:not(:disabled){background:var(--dshap-action-hover)}
.dshap-btn:active:not(:disabled),.dshap-mini:active:not(:disabled),.dshap-key-toggle:active,.dshap-chip-btn:active{transform:translateY(1px)}
.dshap-btn:disabled{background:transparent;border-color:var(--dshap-input-line);color:var(--dshap-muted);cursor:not-allowed}
.dshap-btn-ghost,.dshap-mini{min-height:44px;padding:var(--spacing-8) var(--spacing-16);border:1px solid var(--dshap-line);border-radius:var(--radius-small);background:transparent;color:var(--dshap-text)}
.dshap-btn-ghost:hover:not(:disabled),.dshap-mini:hover:not(:disabled){border-color:var(--dshap-input-line);background:var(--dshap-surface-2)}
.dshap-stop{background:transparent;color:var(--dshap-action-label);border-color:var(--dshap-action-label)}
.dshap-stop:hover:not(:disabled){background:var(--dshap-running-bg)}
.dshap-root :is(button,summary,a):focus-visible{outline:2px solid var(--dshap-focus);outline-offset:3px}
.dshap-root .dshap-key-toggle:focus-visible{outline-offset:-6px}
.dshap-root summary{cursor:pointer;transition:color var(--dshap-fast),background-color var(--dshap-fast)}
.dshap-root summary:hover{color:var(--dshap-action-label)}
.dshap-root summary:active{background:var(--dshap-surface-2)}
.dshap-foot{color:var(--dshap-muted);font-size:var(--text-helper);font-weight:400;line-height:1.5;overflow-wrap:anywhere}
.dshap-diagnostics>summary,.dshap-stage>summary{display:flex;align-items:center;justify-content:space-between;gap:var(--spacing-8);min-height:44px;list-style:none;font-size:14px;font-weight:500}
.dshap-root summary::-webkit-details-marker{display:none}
.dshap-chevron{transition:transform var(--dshap-motion) var(--dshap-ease)}
.dshap-root details[open]>summary>.dshap-chevron{transform:rotate(180deg)}
.dshap-root details::details-content{transition:height var(--dshap-motion) var(--dshap-ease),content-visibility var(--dshap-motion) allow-discrete;height:0;overflow:clip;interpolate-size:allow-keywords}
.dshap-root details[open]::details-content{height:auto}
.dshap-toggle{display:flex;align-items:center;gap:var(--spacing-8);min-height:44px;color:var(--dshap-muted);font-size:var(--text-helper);cursor:pointer}
.dshap-toggle input{width:18px;height:18px;accent-color:var(--dshap-action-label)}
.dshap-toggle input:focus-visible{outline:2px solid var(--dshap-focus);outline-offset:3px}
.dshap-chips{display:flex;flex-wrap:wrap;gap:var(--spacing-8)}
.dshap-chip{max-width:100%;padding:var(--spacing-4) var(--spacing-12);border:1px solid var(--dshap-line);border-radius:var(--radius-pill);background:var(--dshap-surface-2);color:var(--dshap-text);font-size:var(--text-helper);overflow-wrap:anywhere;white-space:normal}
.dshap-chip-btn{min-height:44px;cursor:pointer;font-family:inherit;transition:background-color var(--dshap-fast),border-color var(--dshap-fast)}
.dshap-chip-btn:hover{border-color:var(--dshap-action-label)}
.dshap-chip-on{background:var(--color-accent);border-color:var(--dshap-action-label)}
.dshap-hintrow{display:flex;flex-direction:column;gap:var(--spacing-8);margin-top:var(--spacing-12)}
.dshap-hintlabel,.dshap-modelwarn{margin:0;color:var(--dshap-muted);font-size:var(--text-helper)}
.dshap-verdict{display:grid;grid-template-columns:40px minmax(0,1fr);gap:var(--spacing-12);margin-top:var(--spacing-12);padding:var(--spacing-16);border-radius:var(--radius-input);background:var(--dshap-surface-2);color:var(--dshap-text)}
.dshap-verdict-icon{display:grid;place-items:center;align-self:start;width:40px;height:40px;border:1px solid currentColor;border-radius:var(--radius-pill);color:var(--dshap-muted)}
.dshap-verdict-icon svg{width:20px;height:20px}
.dshap-v-head{margin:0;color:var(--dshap-text);font-size:var(--text-status);font-weight:500;line-height:1.4;font-family:var(--font-display);overflow-wrap:anywhere}
.dshap-v-list{margin:var(--spacing-8) 0 0;padding-left:var(--spacing-16);color:var(--dshap-muted);font-size:14px;line-height:1.5}
.dshap-v-list:empty{display:none}
.dshap-v-running{background:var(--dshap-running-bg)}
.dshap-v-running .dshap-verdict-icon{color:var(--dshap-action-label)}
.dshap-v-good,.dshap-v-ok{background:var(--dshap-success-bg)}
.dshap-v-good .dshap-verdict-icon,.dshap-v-ok .dshap-verdict-icon{color:var(--dshap-success)}
.dshap-v-bad{background:var(--dshap-error-bg)}.dshap-v-bad .dshap-verdict-icon{color:var(--dshap-error)}
.dshap-v-slow{background:var(--dshap-warning-bg)}.dshap-v-slow .dshap-verdict-icon{color:var(--dshap-warning)}
.dshap-time{display:block;margin-top:var(--spacing-8);color:var(--dshap-muted);font-size:var(--text-helper);font-variant-numeric:tabular-nums}
.dshap-primary-next{display:flex;align-items:center;justify-content:space-between;gap:var(--spacing-16);margin-top:var(--spacing-16)}
.dshap-primary-next[hidden]{display:none}
.dshap-primary-next .dshap-btn{flex:none}
.dshap-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:var(--spacing-16);margin-top:0;padding:20px 0 0}
.dshap-metric{display:flex;flex-direction:column;gap:var(--spacing-8)}
.dshap-m-top{display:flex;align-items:baseline;flex-wrap:wrap;gap:4px 12px}
.dshap-m-name,.dshap-m-note{color:var(--dshap-muted);font-size:var(--text-helper);line-height:1.5}
.dshap-m-note{margin:var(--spacing-4) 0 0;overflow-wrap:anywhere}
.dshap-m-val{color:var(--dshap-text);font-size:28px;font-weight:600;font-family:var(--font-numeric);line-height:1.2;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.dshap-tag{color:var(--dshap-text);font-size:var(--text-helper);font-weight:500}
.dshap-g-good{color:var(--dshap-success)}.dshap-g-bad{color:var(--dshap-error)}.dshap-g-slow{color:var(--dshap-warning)}
.dshap-stage-timeline{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin:24px 0 0;padding:0;list-style:none}
.dshap-stage-step{position:relative;display:grid;grid-template-columns:auto minmax(0,1fr);align-content:start;gap:4px 10px;color:var(--dshap-muted);font-size:var(--text-helper);line-height:1.5}
.dshap-stage-step:not(:last-child)::after{content:"";position:absolute;top:14px;left:38px;right:-6px;border-top:1px solid var(--dshap-line)}
.dshap-stage-node,.dshap-stage-step-index{grid-column:1/-1;grid-row:1;display:grid;place-items:center;width:28px;height:28px;margin-bottom:6px;border-radius:50%;color:var(--dshap-text);background:var(--color-accent)}
.dshap-stage-node svg{width:17px;height:17px}
.dshap-stage-step:is([data-state=pending],[data-state=skipped]) .dshap-stage-node,.dshap-stage-step:not([data-state=pending],[data-state=skipped]) .dshap-stage-step-index{display:none}
.dshap-stage-step-title{grid-column:1/-1;color:var(--dshap-text);font-size:var(--text-stage);font-weight:500;line-height:1.5;overflow-wrap:anywhere}
.dshap-stage-step-status,.dshap-stage-step-time{overflow-wrap:anywhere}
.dshap-stage-step[data-state=success]::after{border-color:var(--dshap-input-line)}
.dshap-stage-step[data-state=success] .dshap-stage-node,.dshap-stage-step[data-state=running] .dshap-stage-node{background:var(--dshap-action);color:var(--dshap-action-text)}
.dshap-stage-step:is([data-state=failed],[data-state=warning]) .dshap-stage-node{border:2px solid currentColor}
.dshap-stage-step:is([data-state=failed],[data-state=warning],[data-state=running]) .dshap-stage-step-status{color:var(--dshap-text);font-weight:600}
.dshap-evidence,.dshap-diagnostics{margin-top:var(--spacing-20);border-top:1px solid var(--dshap-line)}
.dshap-section-title{display:flex;align-items:baseline;justify-content:space-between;gap:var(--spacing-12);margin-bottom:var(--spacing-12)}
.dshap-hrow,.dshap-stage-h{margin:0;color:var(--dshap-text);font-size:16px;font-weight:500;line-height:1.5}
.dshap-evidence-block{padding:var(--spacing-20) 0;border-bottom:1px solid var(--dshap-line)}
.dshap-evidence-block:last-child{padding-bottom:0;border-bottom:0}
.dshap-sample{margin:var(--spacing-8) 0 0;padding:0;border:0;background:transparent;color:var(--dshap-text);font:400 14px/1.65 var(--dshap-font);white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto}
.dshap-where{margin-top:var(--spacing-12);color:var(--dshap-error);font-size:14px;overflow-wrap:anywhere}
.dshap-raw{margin:var(--spacing-12) 0 0;padding:var(--spacing-16);border-radius:var(--radius-small);background:var(--dshap-surface-2);color:var(--dshap-text);font:400 var(--text-data)/1.5 var(--font-mono);white-space:pre-wrap;overflow-wrap:anywhere;max-height:200px;overflow:auto;user-select:text}
.dshap-stage{padding:var(--spacing-8) 0;border-top:1px solid var(--dshap-line)}
.dshap-stage>summary{font-size:14px}
.dshap-stage-info{padding:var(--spacing-8) 0 var(--spacing-16)}
.dshap-checkrow{display:grid;grid-template-columns:16px minmax(72px,.8fr) minmax(0,1.6fr) auto;gap:var(--spacing-8);align-items:baseline;padding:var(--spacing-12) 0;border-bottom:1px solid var(--dshap-line);font-size:var(--text-helper);line-height:1.5}
.dshap-checkrow:last-child{border-bottom:0}
.dshap-dot{display:block;width:8px;height:8px;border-radius:var(--radius-pill);background:var(--dshap-muted)}
.dshap-s-ok .dshap-dot{background:var(--dshap-success)}.dshap-s-fail .dshap-dot{background:var(--dshap-error)}.dshap-s-warn .dshap-dot{background:var(--dshap-warning)}
.dshap-checkrow>.dshap-dot{grid-column:1;grid-row:1}
.dshap-cl{grid-column:2;grid-row:1;color:var(--dshap-text);font-weight:500;overflow-wrap:anywhere}
.dshap-cd{grid-column:3;grid-row:1;color:var(--dshap-muted);overflow-wrap:anywhere}
.dshap-ms{grid-column:4;grid-row:1;color:var(--dshap-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
.dshap-tech{grid-column:2/-1;grid-row:2;color:var(--dshap-muted);font-size:var(--text-helper);overflow-wrap:anywhere}
.dshap-tech>summary{min-height:32px;color:var(--color-link)}
.dshap-failure-list{display:flex;flex-direction:column;gap:var(--spacing-12)}
.dshap-failure{padding:var(--spacing-12) 0;color:var(--dshap-error);font-size:var(--text-helper);overflow-wrap:anywhere}
.dshap-warn{margin-top:var(--spacing-12);padding:var(--spacing-12) var(--spacing-16);border-radius:var(--radius-small);background:var(--dshap-warning-bg);color:var(--dshap-warning);font-size:var(--text-helper);line-height:1.5;overflow-wrap:anywhere}
.dshap-empty{margin:var(--spacing-8) 0;color:var(--dshap-muted);font-size:14px}
.dshap-confirm{margin:20px 0 4px;padding-bottom:20px;border-bottom:1px solid var(--dshap-line)}
.dshap-confirm>p{margin:4px 0 0}
.dshap-registration-status .dshap-actions:empty{display:none}
.dshap-summary{display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px 16px;margin:16px 0 20px;padding:14px 16px;background:var(--dshap-surface-2);border-radius:var(--radius-input);font-size:var(--text-helper)}
.dshap-summary dt{color:var(--dshap-muted)}.dshap-summary dd{margin:0;overflow-wrap:anywhere}
.dshap-confirm>.dshap-actions{margin-top:var(--spacing-16)}
.dshap-registration-status{margin-top:16px;padding:16px;border:1px solid var(--dshap-input-line);border-radius:var(--radius-input);overflow-wrap:anywhere}
.dshap-registration-status .dshap-actions{margin-top:var(--spacing-12)}
.dshap-report-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:var(--spacing-8);margin-top:0;padding-top:var(--spacing-16)}
.dshap-spinner{animation:dshap-spin 900ms linear infinite}
@keyframes dshap-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.dshap-container *,.dshap-container *::before,.dshap-container *::after,.dshap-root details::details-content{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
@media(forced-colors:active){.dshap-btn,.dshap-badge,.dshap-stage-node{border:1px solid ButtonText}.dshap-prog-fill,.dshap-dot{background:CanvasText}.dshap-root :is(button,input,select,summary):focus-visible{outline:2px solid Highlight}}
.dshap-work-title{font-size:var(--text-region);line-height:1.35}
.dshap-sub,.dshap-help,.dshap-foot,.dshap-modelwarn,.dshap-hintlabel,.dshap-m-note{line-height:1.65}
.dshap-stage-step-status{font-size:13px}
.dshap-time,.dshap-ms,.dshap-stage-step-time,.dshap-stage-step-index{font:500 var(--text-data)/1.5 var(--font-numeric);font-variant-numeric:tabular-nums}
.dshap-input[autocomplete="off"],.dshap-keywrap .dshap-input,.dshap-chip-btn,.dshap-summary dd{font-family:var(--font-mono)}
.dshap-header-tools{display:flex;align-items:center;justify-content:flex-end;gap:var(--spacing-12);flex-wrap:wrap}
.dshap-appearance{display:flex;align-items:center;gap:var(--spacing-8);color:var(--dshap-muted);font-size:var(--text-helper)}
.dshap-appearance .dshap-select{width:auto;max-width:100%;height:40px;min-height:40px;padding:8px;font:400 14px/1.5 var(--font-body)}
.dshap-appearance-note{color:var(--dshap-warning);font-size:var(--text-helper);max-width:32ch;margin:0}


.dshap-container{font-variant-numeric:tabular-nums;font-synthesis:none}
.dshap-results-title{margin:0;font:600 16px/1.5 var(--font-display)}
.dshap-result-data{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin:20px 0 0;padding-bottom:16px;border-bottom:1px solid var(--dshap-line)}
.dshap-result-data>div{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap}.dshap-result-data dt{font-size:13px;color:var(--dshap-muted)}.dshap-result-data dd{margin:0;font:500 13px/1.5 var(--font-mono);overflow-wrap:anywhere}
.dshap-evidence>summary{display:flex;align-items:center;justify-content:space-between;min-height:44px;list-style:none;font-size:14px;font-weight:500}

.dshap-v-list{max-width:80ch}.dshap-v-list li:only-child{list-style:none;margin-left:-16px}
.dshap-v-good .dshap-verdict-icon,.dshap-v-ok .dshap-verdict-icon{background:var(--dshap-action);color:var(--dshap-action-text);border:none}
@container dshap-panel (min-width:761px){.dshap-summary{grid-template-columns:auto minmax(0,1fr) auto minmax(0,1fr);column-gap:20px}}
@container dshap-panel (max-width:760px){.dshap-header-context{display:none}.dshap-primary-next{flex-wrap:wrap}.dshap-stage-step-title{font-size:14px}.dshap-stage-timeline{gap:12px}.dshap-stage-step{column-gap:6px}.dshap-appearance>span{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}}
@container dshap-panel (width < 680px){
 .dshap-root{padding:16px 14px 24px;gap:14px}
 .dshap-app-header{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 10px;padding:0 0 2px}
 .dshap-header-tools{display:contents}
 .dshap-title{font-size:19px;overflow-wrap:anywhere}
 .dshap-appearance{grid-area:1/2;gap:5px;max-width:144px}
 .dshap-appearance .dshap-select{font-size:13px;height:44px;min-height:44px;padding:6px}
 .dshap-sub,.dshap-appearance-note{grid-column:1/-1;margin:0;max-width:none}
 .dshap-workhead{gap:8px}.dshap-badge{font-size:12px;padding:4px 8px}
 .dshap-verdict{grid-template-columns:24px minmax(0,1fr);gap:10px;padding:12px}.dshap-verdict-icon{width:24px;height:24px}.dshap-verdict-icon svg{width:16px;height:16px}.dshap-primary-next{align-items:stretch;flex-direction:column}.dshap-primary-next .dshap-btn{width:100%}
 .dshap-metrics,.dshap-result-data{grid-template-columns:minmax(0,1fr);gap:12px}.dshap-metric{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px}.dshap-metric+.dshap-metric{padding-top:12px;border-top:1px solid var(--dshap-line)}.dshap-m-note{grid-column:1/-1;margin:0}.dshap-m-val{font-size:24px}.dshap-result-data>div{justify-content:space-between}.dshap-section-title{flex-wrap:wrap}.dshap-checkrow{grid-template-columns:12px minmax(0,1fr) auto}.dshap-cd{grid-column:2/-1;grid-row:2}.dshap-ms{grid-column:3}.dshap-tech{grid-row:3}.dshap-report-actions{justify-content:stretch}.dshap-report-actions>.dshap-btn{flex:1}.dshap-summary{padding:12px;column-gap:10px}.dshap-confirm>.dshap-actions .dshap-btn:first-child{flex:1}
}
@container dshap-panel (max-width:360px){.dshap-root{padding-inline:10px}.dshap-config,.dshap-workspace{padding:14px}.dshap-appearance>.dshap-icon{display:none}.dshap-title{font-size:18px}.dshap-summary{grid-template-columns:1fr;gap:2px}.dshap-summary dd:not(:last-child){margin-bottom:8px}.dshap-stage-step{column-gap:8px}}
.dshap-config{margin:0;min-inline-size:0;padding:18px 20px 20px}
.dshap-config legend{display:flex;align-items:center;gap:10px;height:30px;padding:0 13px;border-radius:999px;background:var(--pill);border:1px solid var(--pill-line);font:600 14px/1.4 var(--font-display)}
.dshap-config legend span{color:var(--dshap-muted);font-weight:500}
.dshap-service{grid-template-columns:minmax(0,1fr) minmax(0,2fr)}
.dshap-config>.dshap-grid2{gap:20px}.dshap-sub{font-size:14px}
.dshap-address,.dshap-endpoint,.dshap-choice,.dshap-model-row{position:relative}
.dshap-endpoint{display:block}.dshap-endpoint:has(.dshap-path) input{padding-right:116px}
.dshap-path{position:absolute;right:9px;top:10px;line-height:24px;padding-inline:8px;font-size:12px;background:var(--pill);border-radius:4px;color:var(--dshap-muted)}
.dshap-address .dshap-lab{padding-right:36px}
.dshap-info,.dshap-expand,.dshap-picker-toggle{display:flex;align-items:center;justify-content:center;border:0;padding:0;background:transparent;color:var(--dshap-muted);cursor:pointer;height:44px;width:44px;border-radius:8px}
.dshap-info{position:absolute;right:-12px;top:-12px}.dshap-info:hover,.dshap-picker-toggle:hover{color:var(--dshap-text)}
.dshap-expand{width:auto;gap:8px;color:var(--dshap-text);font:600 14px/1.4 var(--font-body);padding-inline:12px}
.dshap-expand:hover{background:var(--hover)}.dshap-root [aria-expanded=true]>.dshap-chevron{transform:rotate(180deg)}
.dshap-key-note,.dshap-count{display:inline-flex;align-items:center;gap:6px}.dshap-key-note svg,.dshap-count svg{width:15px;height:15px}
.dshap-error{color:var(--danger)}.dshap-count{color:var(--success)}
.dshap-key-toggle{border-radius:12px;transition:background-color 150ms,color 150ms}
.dshap-choice input{padding-right:42px;text-overflow:ellipsis}.dshap-choice input:focus{text-overflow:clip}
.dshap-provider .dshap-choice input{padding-left:42px;font-family:var(--font-body)}
.dshap-choice>.dshap-icon{position:absolute;left:13px;top:13px;pointer-events:none}
.dshap-picker-toggle{position:absolute;top:0;right:1px}.dshap-model-row{--fetch:144px;display:grid;grid-template-columns:minmax(0,1fr) var(--fetch);gap:10px}
.dshap-fetch{width:100%;padding-inline:5px;gap:6px}.dshap-fetch svg{width:17px;height:17px}.dshap-short{display:none}
.dshap-root .dshap-btn-ghost:not(:disabled){background:var(--color-input);border-color:var(--pill-line)}
.dshap-root .dshap-btn-ghost:not(:disabled):hover{border-color:var(--dshap-input-line);background:var(--hover)}
.dshap-pop{position:absolute;z-index:10;left:0;width:100%;display:flex;flex-direction:column;background:var(--popover);border:1px solid var(--pill-line);border-radius:10px;padding:6px;box-shadow:0 6px 20px #0002;overflow:auto;overscroll-behavior:contain;animation:dshap-open 140ms ease-out}
.dshap-model .dshap-pop{width:calc(100% + var(--fetch) + 10px)}
.dshap-explain{left:auto;right:0;top:26px;max-width:400px;max-height:50vh;gap:6px;padding:16px;font-size:13px;overflow-wrap:anywhere}
.dshap-list-head,.dshap-list-keys,.dshap-pop>.dshap-help{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px 10px;font-size:12px;color:var(--dshap-muted)}
.dshap-list-head{border-bottom:1px solid var(--dshap-line)}.dshap-list-keys{border-top:1px solid var(--dshap-line);justify-content:center}
.dshap-pop [role=listbox]{min-height:42px;overflow-y:auto;overscroll-behavior:contain}
.dshap-pop [role=option]{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;min-height:40px;cursor:pointer;border-radius:6px;overflow-wrap:anywhere;transition:background-color 120ms}
.dshap-model [role=option]{font-family:var(--font-mono)}.dshap-pop [role=option]:hover,.dshap-pop [data-active=true]{background:var(--hover)}
.dshap-pop [role=listbox][aria-busy=true]{pointer-events:none}
.dshap-advanced{display:grid;grid-template-rows:0fr;transition:grid-template-rows 200ms}.dshap-advanced>div{min-height:0;overflow:clip}
.dshap-advanced[data-open=true]{grid-template-rows:1fr}.dshap-advbody{display:flex;flex-direction:column;gap:16px;margin-bottom:20px}
.dshap-bar{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:14px;align-items:center}
.dshap-bar .dshap-actions{flex-wrap:nowrap}.dshap-bar .dshap-btn:last-child{min-width:138px}
.dshap-tip{display:flex;align-items:flex-start;gap:7px;line-height:1.65;font-size:13px;color:var(--accent);border-left:1px solid var(--pill-line);padding-left:20px}
.dshap-tip strong{flex:none;font-weight:600}.dshap-tip svg{margin-top:1px}.dshap-tip span{color:var(--dshap-muted);overflow-wrap:anywhere;animation:dshap-open 150ms}
.dshap-tip[data-kind=warning]{color:var(--danger)}.dshap-tip[data-kind=info]{color:var(--notice)}.dshap-tip[data-kind=loader]{color:var(--dshap-muted)}.dshap-tip[data-kind=passed]{color:var(--success)}
.dshap-stage-node,.dshap-stage-step-index{border-radius:8px}.dshap-badge::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.dshap-confirm{animation:dshap-open 160ms}.dshap-registration-status>.dshap-btn{margin-top:12px;margin-right:8px}.dshap-registration-status>.dshap-btn:last-child{margin-right:0}
.dshap-confirm .dshap-chips{max-height:160px;overflow:auto;margin-bottom:16px}
@keyframes dshap-open{from{opacity:0;transform:translateY(-2px)}}
@container dshap-panel (width < 900px){
 .dshap-service{grid-template-columns:minmax(0,2fr) minmax(0,3fr)}.dshap-model-row{--fetch:104px}.dshap-fetch svg{width:16px;height:16px}
 .dshap-wide{display:none}.dshap-short{display:inline}.dshap-bar{grid-template-columns:minmax(0,1fr) auto;gap:10px}.dshap-expand{justify-self:start;padding-inline:0}
 .dshap-tip{grid-area:2/1/3/-1;border:0;padding:0}.dshap-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@container dshap-panel (width < 680px){
 .dshap-config,.dshap-workspace{padding:16px}.dshap-grid2,.dshap-service{grid-template-columns:minmax(0,1fr)}
 .dshap-bar{grid-template-columns:minmax(0,1fr);gap:12px}.dshap-expand{width:100%;justify-content:flex-start}.dshap-expand .dshap-chevron{margin-left:auto}
 .dshap-endpoint:has(.dshap-path) input{padding-right:12px}.dshap-path{position:static;display:inline-block;margin-top:6px}
 .dshap-bar .dshap-actions{display:grid;grid-template-columns:1fr 2fr;gap:10px}.dshap-bar .dshap-actions .dshap-btn{padding-inline:6px;min-width:0}
 .dshap-stage-timeline{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.dshap-stage-step:nth-child(2)::after{display:none}
 .dshap-appearance>.dshap-icon,.dshap-sub{display:none}.dshap-page-head{gap:9px}.dshap-brand{width:34px;height:34px;border-radius:10px}.dshap-brand svg{width:23px;height:23px}
 .dshap-pop [role=option]{min-height:44px}.dshap-metrics{grid-template-columns:minmax(0,1fr)}
}
@container dshap-panel (width < 360px){
 .dshap-model-row{grid-template-columns:minmax(0,1fr)}.dshap-model .dshap-pop{width:100%}.dshap-config,.dshap-workspace{padding:12px}
 .dshap-brand{display:none}.dshap-tip{display:block}.dshap-tip svg,.dshap-tip strong{margin-right:6px}.dshap-metric{grid-template-columns:1fr}
}

		`;
		function ensureStyle() {
			if (typeof document === "undefined") return;
			let node = document.getElementById("dshap-style");
			if (!node) {
				node = document.createElement("style");
				node.id = "dshap-style";
				document.head.appendChild(node);
			}
			// HMR removes owned styles after disposing the old plugin fiber.
			node.setAttribute("data-plugin", "dsh-api-detect");
			if (node.textContent !== CSS) node.textContent = CSS;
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

		function defaultForm() {
			return {
				preset: "custom", api: "openai", base: "", model: "",
				timeout: 20000, rounds: 3, concurrency: 1, prompt: DEFAULT_PROMPT,
				proxy: "", insecure: false,
			};
		}
		function loadPrefs() {
			const base = defaultForm();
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
			for (const key of PERSISTED_KEYS) kept[key] = ["timeout", "rounds", "concurrency"].includes(key) ? Number(form[key]) : form[key];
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


		function LineIcon({ name, spinning = false }) {
			const paths = {
				cloud: "M6 19a5 5 0 0 1-1-9.9A7 7 0 0 1 18.7 10 4.5 4.5 0 0 1 18 19Z",
				info: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M12 11v5 M12 7h.01",
				lock: "M5 10h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2 M7 10V7a5 5 0 0 1 10 0v3",
				shield: "M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6Z m-4 10 3 3 5-6",
				passed: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M7 12l3 3 7-7",
				refresh: "M3 10a9 9 0 0 1 15-5l3 3m0-6v6h-6 M21 14a9 9 0 0 1-15 5l-3-3m0 6v-6h6",
				plus: "M5 12h14M12 5v14", external: "M14 3h7v7m0-7L10 14 M10 4H4v16h16v-6",
				eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
				eyeOff: "m3 3 18 18 M10.6 5.1A12 12 0 0 1 12 5c6.5 0 10 7 10 7a19 19 0 0 1-3 4 M6 6A20 20 0 0 0 2 12s3.5 7 10 7a12 12 0 0 0 5-1 M10 10a3 3 0 0 0 4 4",
				chevron: "m6 9 6 6 6-6", check: "m5 12 4 4L19 6", close: "m6 6 12 12M18 6 6 18",
				clock: "M12 8v4l3 2 M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
				loader: "M21 12a9 9 0 1 1-6.2-8.55", stop: "M8 5v14M16 5v14",
				minus: "M5 12h14", warning: "m12 3 10 18H2L12 3Z M12 9v4 M12 17h.01",
				settings: "M3 7h4m4 0h10M3 17h10m4 0h4 M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
				activity: "M2 12h5l3-9 4 18 3-9h5", arrow: "M4 12h16m-6-6 6 6-6 6",
				monitor: "M3 4h18v13H3z M8 21h8 M12 17v4",
				sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5",
				moon: "M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z",
				copy: "M9 9h11v12H9z M5 15H3V3h12v2", trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
			};
			return el("svg", { className: "dshap-icon" + (spinning ? " dshap-spinner" : "") + (name === "chevron" ? " dshap-chevron" : ""), viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, el("path", { d: paths[name] || paths.clock }));
		}

		function Field(props) {
			return el(
				"label",
				{ className: "dshap-field" },
				el("span", { className: "dshap-lab" }, props.label),
				props.children,
				props.help ? el("span", { className: "dshap-help" }, props.help) : null,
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
				el("div", { className: "dshap-m-top" }, el("span", { className: "dshap-m-name" }, props.name), props.grade ? el("span", { className: "dshap-tag" }, gradeText(props.grade)) : null),
				el("div", { className: `dshap-m-val dshap-g-${props.grade ?? "none"}` }, props.value),
				el("div", { className: "dshap-m-note" }, props.note),
			);
		}

		function VerdictBanner(props) {
			const v = props.verdict || {};
			const level = props.stopped ? "idle" : props.error ? "bad" : v.level || "idle";
			const icon = props.stopped ? "stop" : level === "running" ? "loader" : level === "bad" ? "close" : ["good", "ok"].includes(level) ? "check" : level === "slow" ? "warning" : "clock";
			return el("div", { className: "dshap-verdict dshap-v-" + level },
				el("div", { className: "dshap-verdict-icon" }, el(LineIcon, { name: icon, spinning: level === "running" })),
				el("div", null,
					el("div", { className: "dshap-v-head", role: "status", "aria-live": "polite" }, props.stopped ? tt("state.stopped") : props.running ? tt("prog.running") : props.error ? tt("status.failed") : v.headline),
					props.running ? el("p", { className: "dshap-m-note" }, props.detail || tt("running.body"))
						: props.error ? el("p", { className: "dshap-m-note" }, props.error)
						: level === "idle" ? el("p", { className: "dshap-m-note" }, tt("idle.body"))
						: el("ul", { className: "dshap-v-list" }, ...(v.reasons ?? []).map((reason, index) => el("li", { key: index }, reason))),
					props.elapsed != null ? el("span", { className: "dshap-time" }, tt("status.elapsed", { seconds: (props.elapsed / 1000).toFixed(2) })) : null,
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

		// Keep the raw input untouched. Mirror normBase for the preview without
		// accepting credentials, query strings or fragments as part of the URL.
		function endpoint(raw) {
			const text = raw.trim();
			if (!text || /[\\\s?#]/.test(text) || /^(?!https?:\/\/)[a-z][\w+.-]*:\/\//i.test(text)) return null;
			try {
				const full = /^https?:\/\//i.test(text) ? text : `https://${text}`;
				if (!/^https?:\/\/[^/]/i.test(full)) return null;
				const url = new URL(full);
				if (!url.hostname || url.username || url.password) return null;
				const path = url.pathname.replace(/\/+$/, "");
				return { origin: url.origin, base: url.origin + (path || "/v1"),
					label: !path ? "address.auto" : path.endsWith("/v1") ? "address.has" : "address.keep" };
			} catch { return null; }
		}
		function rankChoices(items, query) {
			const q = query.trim().toLowerCase();
			if (!q) return items;
			const groups = [[], [], []];
			for (const item of items) {
				const name = item.id.toLowerCase();
				if (name === q) groups[0].push(item);
				else if (name.startsWith(q)) groups[1].push(item);
				else if (name.includes(q) || item.label?.toLowerCase().includes(q) || item.base?.toLowerCase().includes(q)
					|| item.displayName?.toLowerCase().includes(q)) groups[2].push(item);
			}
			return groups.flat();
		}
		function protocolName(id) {
			if (id === "openai" || id === "openai-completions") return "OpenAI Chat Completions";
			if (id === "anthropic" || id === "anthropic-messages") return "Anthropic Messages";
			if (id === "gemini") return "Google Gemini";
			return id;
		}
		function catalogError(data) {
			const codes = { UNAUTHORIZED: "unauthorized", FORBIDDEN: "forbidden", RATE_LIMITED: "rate", SERVER_ERROR: "server",
				UNSUPPORTED: data.status === 404 ? "missing" : "unsupported", TIMEOUT: "timeout", INVALID_FORMAT: "format",
				EMPTY: "empty", LIMIT_EXCEEDED: "limit" };
			return codes[String(data.code).replace(/^MODEL_LIST_/, "")] || "network";
		}
		function hintFor({ registration, opening, confirmOpen, append, viewState, code, eligible, catalog, form, key, address, localError }) {
			if (registration?.state === "unknown" || (registration?.state === "pending" && !registration.busy)) return "unknown";
			if (registration?.busy) return "saving";
			if (registration?.state === "refresh-failed") return "refresh";
			if (registration?.state === "saved") return registration.code === "already-present" ? "exists" : "saved";
			if (registration?.state === "failed" || localError || code === "prepare-failed") return "saveError";
			if (code === "expired") return "expired";
			if (confirmOpen || opening) return confirmOpen && append ? "append" : "prepare";
			if (viewState === "running") return "running";
			if (code === "parameters-changed" || code === "profile-changed") return "changed";
			if (viewState === "cancelled") return "stopped";
			if (viewState === "failed") return "failed";
			if (viewState === "success") return eligible ? "passed" : "unsupportedHost";
			if (catalog.loading) return "loading";
			if (catalog.error && !form.model.trim()) return ["unsupported", "missing", "empty"].includes(catalog.error) ? "unsupported" : "error";
			if (!address && (form.base.trim() || key.trim())) return "address";
			if (address && !key.trim()) return "key";
			if (form.model.trim() && address && !catalog.fresh) return "selected";
			return catalog.items.length ? "loaded" : "idle";
		}
		function Hint({ state, values }) {
			const icon = ["saving", "running", "loading"].includes(state) ? "loader"
				: ["loaded", "passed", "saved", "exists"].includes(state) ? "passed"
				: ["failed", "error", "saveError"].includes(state) ? "warning"
				: ["idle", "selected"].includes(state) ? "shield" : "info";
			return el("div", { className: "dshap-tip", role: "status", "aria-live": "polite", "data-kind": icon },
				el(LineIcon, { name: icon, spinning: icon === "loader" }),
				el("strong", null, tt(`hint.${state}.title`)), el("span", { key: state }, tt(`hint.${state}.body`, values)));
		}

		// A search draft is not the tested ID. Escape and outside clicks discard
		// it. Only Enter, an explicit option, or free typing without a catalog commit.
		function usePicker(id, items, commit, provider = false) {
			const anchor = useRef(null), input = useRef(null), list = useRef(null);
			const [open, setOpen] = useState(false), [query, setQuery] = useState(null);
			const [active, setActive] = useState(-1), [limit, setLimit] = useState(50);
			const [position, setPosition] = useState({});
			const [filter, setFilter] = useState("");
			useEffect(() => {
				if (!open || !query || items.length <= 50) return;
				const timer = setTimeout(() => setFilter(query), 120);
				return () => clearTimeout(timer);
			}, [query, open, items]);
			const pending = !!query && items.length > 50 && filter !== query;
			const matches = useMemo(() => rankChoices(items, query && items.length > 50 ? filter : query || ""), [items, query, filter]);
			const choices = !provider && query != null && !pending && !matches.some((item) => item.id === query.trim())
				? (query.trim() ? [...matches, { id: query.trim(), manual: true }] : [{ id: "", manual: true }, ...matches]) : matches;
			const highlighted = pending ? -1 : active >= 0 ? active : query !== null && choices.length ? 0 : -1;
			function close() { setOpen(false); setQuery(null); setFilter(""); setActive(-1); setLimit(50); }
			function show() { setOpen(true); input.current?.focus(); input.current?.select?.(); }
			function choose(item) { close(); commit(item.id); input.current?.focus(); }
			useEffect(() => {
				if (!open || !anchor.current?.getBoundingClientRect) return;
				const node = anchor.current;
				const place = () => {
					const box = node.getBoundingClientRect(), panel = node.closest(".dshap-container").getBoundingClientRect();
					const above = box.top - Math.max(0, panel.top) - 10, below = Math.min(window.innerHeight, panel.bottom) - box.bottom - 10;
					const up = below < 240 && above > below;
					setPosition({ [up ? "bottom" : "top"]: "calc(100% + 6px)", maxHeight: Math.max(0, Math.min(320, up ? above : below)) });
				};
				const outside = (event) => { if (!node.contains(event.target)) close(); };
				place();
				const resize = new ResizeObserver(place); resize.observe(node);
				document.addEventListener("pointerdown", outside, true);
				document.addEventListener("focusin", outside, true);
				window.addEventListener("resize", place); window.addEventListener("scroll", place, true);
				return () => {
					resize.disconnect(); document.removeEventListener("pointerdown", outside, true);
					document.removeEventListener("focusin", outside, true);
					window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true);
				};
			}, [open]);
			useEffect(() => { if (active >= 0) list.current?.children?.[active]?.scrollIntoView({ block: "nearest" }); }, [active]);
			function onChange(e) {
				const value = e.target.value;
				if (!provider && !items.length) { close(); commit(value); return; }
				setOpen(true); setActive(-1); setQuery(value); setLimit(50);
				if (!value) setFilter("");
				if (list.current) list.current.scrollTop = 0;
			}
			function onKeyDown(e) {
				if (e.nativeEvent?.isComposing) return;
				if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(); }
				if (e.key === "ArrowDown" || e.key === "ArrowUp") {
					e.preventDefault(); setOpen(true);
					if (pending || !choices.length) return;
					const next = e.key === "ArrowDown" ? Math.min(active + 1, choices.length - 1) : Math.max(0, active - 1);
					setActive(next); setLimit(Math.max(limit, next + 1));
				}
				if (e.key === "Enter" && open) {
					e.preventDefault();
					if (pending) choose(rankChoices(items, query)[0] || { id: query.trim() });
					else if (choices[highlighted]) choose(choices[highlighted]);
					else close();
				}
			}
			function render(value, placeholder, label) {
				return el("div", { className: "dshap-choice", ref: anchor },
					provider ? el(LineIcon, { name: "cloud" }) : null,
					el("input", { id, className: "dshap-input", ref: input, role: "combobox", "aria-autocomplete": "list", "aria-expanded": open,
						"aria-controls": open ? `${id}-options` : undefined, "aria-activedescendant": open && highlighted >= 0 ? `${id}-${highlighted}` : undefined,
						"aria-label": label, autoComplete: "off", spellCheck: false, title: value, value: query ?? value,
						placeholder: open ? tt(provider ? "form.search" : "list.filtered") : placeholder,
						onChange, onKeyDown, onClick: () => { if (!open && items.length) show(); } }),
					el("button", { className: "dshap-picker-toggle", type: "button", "aria-label": tt(provider ? "form.search" : "list.open"),
						"aria-expanded": open, onClick: open ? close : show }, el(LineIcon, { name: "chevron" })),
					open ? el("div", { className: "dshap-pop", style: position },
						!provider ? el("div", { className: "dshap-list-head" }, pending ? tt("list.busy") : query ? tt("list.matched", { count: matches.length }) : tt("list.title"),
							el("span", null, tt("list.total", { count: items.length }))) : null,
						!matches.length && !pending ? el("span", { className: "dshap-help" }, tt(provider ? "form.noProvider" : items.length ? "list.none" : "form.model.help")) : null,
						el("div", { id: `${id}-options`, role: "listbox", ref: list, "aria-label": label, "aria-busy": pending,
							onScroll: (e) => { const n = e.currentTarget; if (n.scrollTop + n.clientHeight >= n.scrollHeight - 60) setLimit(Math.min(limit + 50, choices.length)); } },
							...choices.slice(0, limit).map((item, i) => {
								const text = provider ? item.label : item.id, selected = text === value;
								return el("div", { key: item.id, id: `${id}-${i}`, role: "option", "aria-selected": selected, "data-active": highlighted === i, onMouseMove: () => { if (!pending && i !== active) setActive(i); },
									onMouseDown: (event) => event.preventDefault(), onClick: () => { if (!pending) choose(item); } },
									item.manual ? el(LineIcon, { name: "plus" }) : null,
									el("span", null, item.manual ? (text ? `${tt("list.use")} ${text}` : tt("model.auto")) : text),
									selected ? el(LineIcon, { name: "check" }) : null);
							})),
						!provider ? el("div", { className: "dshap-list-keys" }, tt("list.keys")) : null) : null);
			}
			return { open, show, close, render, input };
		}

		function Panel(props) {
			const appearance = useAppearance();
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
			const [registrationPlan, setRegistrationPlan] = useState({ mode: "create-provider", candidates: [] });
			const nameDrafts = useRef(new Map());
			const draftContext = useRef(null);
			const openingRef = useRef(false);
			const [localError, setLocalError] = useState(null);
			const idInputRef = useRef(null);
			const addButtonRef = useRef(null);
			const returnToAdd = useRef(false);
			const startButtonRef = useRef(null);
			const registrationBusy = opening || registration?.busy === true;

			function editRegistrationName(field, value) {
				const draft = draftContext.current;
				if (!draft || openingRef.current || submitRef.current || draft.values[field] === value) return;
				draft.values[field] = value;
				draft.edited[field] = true;
				if (field === "providerId") setProviderId(value);
				else setDisplayName(value);
			}
			function invalidateSnapshot(code) {
				const snapshot = activeRegistration.current;
				activeRegistration.current = null;
				if (code) { setRegistrationCode(code); setConfirmOpen(false); }
				// Invalidating an already submitted operation is not a cancellation.
				if (snapshot?.token && registrationRecovery?.token !== snapshot.token) {
					void registrationRequest({ action: "invalidate", token: snapshot.token }).catch(() => {});
				}
			}
			function parametersChanged() {
				versionRef.current += 1;
				invalidateSnapshot(result || running || activeRegistration.current ? "parameters-changed" : null);
				if (abortRef.current) {
					runRef.current++; abortRef.current.abort(); abortRef.current = null;
					setRunning(false); setEvents([]); setFatal(tt("reg.error.parameters-changed"));
				}
				setLocalError(null);
				if (["saved", "failed"].includes(registrationRecovery?.state)) publishRegistration(null);
				setConfirmOpen(false);
			}
			async function checkCapabilities() {
				let cap;
				try { cap = await registrationRequest({ action: "capabilities" }); }
				catch { cap = { ok: false, code: "unknown" }; }
				capabilitiesValueRef.current = cap;
				setCapabilities(cap);
				const snapshot = activeRegistration.current;
				if (snapshot && cap.ok === true && cap.profile !== snapshot.profile) {
					nameDrafts.current.clear(); draftContext.current = null;
					invalidateSnapshot("profile-changed");
				}
				if (snapshot && snapshot.expiresAt && snapshot.expiresAt <= Date.now() && registrationRecovery?.token !== snapshot.token) invalidateSnapshot("expired");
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
					catalogRef.current?.abort(); catalogRef.current = null;
					runRef.current += 1;
					abortRef.current?.abort();
					invalidateSnapshot();
				};
			}, []);
			useEffect(() => {
				if (confirmOpen) idInputRef.current?.focus();
				else if (returnToAdd.current) {
					// Wait until React has made the trigger visible again.
					returnToAdd.current = false;
					addButtonRef.current?.focus();
				}
			}, [confirmOpen]);

			const [catalog, setCatalog] = useState({ items: [] });
			const catalogRef = useRef(null);
			const [advanced, setAdvanced] = useState(false);
			const [info, setInfo] = useState(false);
			const [reviewModel, setReviewModel] = useState(false);
			const [testedProvider, setTestedProvider] = useState("");
			const address = endpoint(form.base);
			const presetOptions = PRESETS.map((p) => p.id === "custom" ? { ...p, label: tt("form.custom") } : p);
			const provider = presetOptions.find((item) => item.id === form.preset);
			const providers = usePicker("dshap-provider", presetOptions, onPreset, true);
			const models = usePicker("dshap-model", catalog.items, (value) => set("model", value));
			const canRequest = !!address && !!key.trim() && !registrationBusy && !running;

			function clearCatalog() {
				catalogRef.current?.abort(); catalogRef.current = null;
				setCatalog({ items: [] }); models.close();
			}
			function clearKey() {
				setKey(""); setShowKey(false); clearCatalog();
				nameDrafts.current.clear(); draftContext.current = null;
			}
			function finishSave(modelId) {
				clearKey(); activeRegistration.current = null; setConfirmOpen(false); setRegistrationCode(null);
				setForm((prev) => ({ ...prev, model: modelId || prev.model }));
			}
			async function fetchModels() {
				if (confirmOpen || !canRequest || catalogRef.current || abortRef.current || submitRef.current || registrationRecovery?.busy) return;
				const controller = new AbortController(); catalogRef.current = controller;
				models.close(); setCatalog({ ...catalog, loading: true, error: null });
				try {
					const response = await fetch(API.models, {
						method: "POST", headers: { "content-type": "application/json" }, signal: controller.signal,
						body: JSON.stringify({ base: form.base.trim(), key: key.trim(), api: form.api,
							proxy: form.proxy.trim(), insecure: form.insecure, timeout: Number(form.timeout) || 20000 }),
					});
					const data = await response.json();
					if (catalogRef.current !== controller) return;
					if (!response.ok || !data?.ok || !Array.isArray(data.models) || !data.models.length) {
						setCatalog({ ...catalog, error: data?.ok ? "empty" : catalogError(data || {}) }); return;
					}
					setCatalog({ items: data.models, truncated: data.truncated, fresh: true }); models.show();
				} catch {
					if (catalogRef.current === controller) setCatalog({ ...catalog, error: "network" });
				} finally { if (catalogRef.current === controller) catalogRef.current = null; }
			}
			function set(field, value) {
				if (submitRef.current || registrationRecovery?.busy) return;
				if (field === "model") {
					setReviewModel(false);
					setCatalog((prev) => ({ ...prev, fresh: false }));
				}
				if (value === form[field]) return;
				if (field === "base" && key && address && endpoint(value)?.origin !== address.origin) {
					if (!window.confirm(tt("form.switch"))) return;
					clearKey();
				}
				if (field === "api" && key && !window.confirm(tt("form.protocol"))) return;
				if (["api", "base", "insecure", "proxy"].includes(field)) {
					clearCatalog(); setReviewModel(!!form.model);
				}
				parametersChanged();
				const next = { ...form, [field]: value };
				savePrefs(next); setForm(next);
			}
			function onKeyChange(value) {
				if (submitRef.current || registrationRecovery?.busy || key === value) return;
				parametersChanged(); clearCatalog();
				nameDrafts.current.clear(); draftContext.current = null;
				setKey(value);
			}
			function onPreset(id) {
				if (submitRef.current || registrationRecovery?.busy || id === form.preset) return;
				if (key && !window.confirm(tt("form.switch"))) return;
				parametersChanged(); clearKey(); setReviewModel(false);
				const preset = PRESETS.find((p) => p.id === id);
				const next = { ...form, preset: id, api: preset.api, base: preset.base, model: preset.model };
				savePrefs(next); setForm(next);
			}
			function resetForm() {
				if (submitRef.current || registrationRecovery?.busy) return;
				const next = defaultForm();
				if ((key || PERSISTED_KEYS.some((k) => String(next[k]) !== String(form[k]))) && !window.confirm(tt("form.resetConfirm"))) return;
				onReset(); clearKey(); setReviewModel(false); setInfo(false); setAdvanced(false);
				setForm(next); savePrefs(next); providers.input.current?.focus();
			}

			async function onRun(allowDirect = false) {
				if (!address || !key.trim() || abortRef.current || catalogRef.current || submitRef.current || registrationRecovery?.busy) return;
				models.close(); providers.close(); setReviewModel(false); setTestedProvider(provider.label);
				parametersChanged();
				setRegistrationCode(null);
				const version = versionRef.current;
				const run = ++runRef.current;
				// Freeze all request values before the first await. The key exists only
				// in this request; registration uses the host's opaque token snapshot.
				const request = {
					...(allowDirect ? { allowDirect: true } : {}),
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
				let retryDirect = false, received = false;
				try {
					const response = await fetch(API.probe, {
						method: "POST", headers: { "content-type": "application/json" },
						body: JSON.stringify(request), signal: controller.signal,
					});
					if (!response.ok) {
						if (runRef.current === run) setFatal(`${tt("form.error")} (HTTP ${response.status})`);
						return;
					}
					await readNdjson(response, (event) => {
						if (event.type === "result") {
							received = true;
							const snapshot = event.result?.registration;
							if (runRef.current !== run || versionRef.current !== version || controller.signal.aborted) {
								if (snapshot?.token) void registrationRequest({ action: "invalidate", token: snapshot.token }).catch(() => {});

								return;
							}
							const profileChanged = snapshot?.token && capabilitiesValueRef.current?.ok === true
								&& capabilitiesValueRef.current.profile !== snapshot.profile;
							if (profileChanged) {
								void registrationRequest({ action: "invalidate", token: snapshot.token }).catch(() => {});
								setRegistrationCode("profile-changed"); setResult(event.result); return;
							}
							retryDirect = !allowDirect && event.result?.canRetryDirect === true && !!request.model;
							activeRegistration.current = registrationEligible(event.result) ? snapshot : null;
							setRegistrationCode(event.result?.ok ? snapshot?.code || null : null);
							setResult(event.result);
						} else if (runRef.current === run) setEvents((prev) => prev.concat(event));
					});
					if (!received && runRef.current === run) setFatal(tt("form.error"));
				} catch (error) {
					if (runRef.current === run) {
						if (error?.name === "AbortError") setFatal(tt("running") + " — " + tt("cancel"));
						else setFatal(tt("form.error"));
					}
				} finally {
					if (abortRef.current === controller) { abortRef.current = null; setRunning(false); }
				}
				if (retryDirect && runRef.current === run && versionRef.current === version && window.confirm(tt("list.direct", { model: request.model }))) return onRun(true);
			}

			function onCancel() {
				runRef.current++; abortRef.current?.abort(); abortRef.current = null;
				invalidateSnapshot(); setRunning(false); setResult(null); setRegistrationCode(null);
				setFatal(tt("running") + " — " + tt("cancel"));
			}
			function onReset() {
				if (submitRef.current || registrationRecovery?.busy) return;
				parametersChanged();
				runRef.current += 1;
				abortRef.current?.abort();
				setResult(null); setEvents([]); setFatal(null); setRegistrationCode(null);
				models.close(); providers.close(); setCopied(false); startButtonRef.current?.focus();
			}
			function closeConfirmation() {
				if (submitRef.current || registrationRecovery?.busy || opening) return;
				returnToAdd.current = true;
				setConfirmOpen(false); setLocalError(null);
			}
			async function openConfirmation() {
				if (submitRef.current || registrationRecovery?.busy || openingRef.current || catalogRef.current) return;
				openingRef.current = true;
				setOpening(true); setLocalError(null);
				const snapshot = activeRegistration.current;
				try {
					const cap = await checkCapabilities();
					if (!snapshot || activeRegistration.current !== snapshot) return;
					if (cap.ok !== true || cap.available !== true) { setRegistrationCode(cap.code || "host-unsupported"); return; }
					if (!Array.isArray(cap.protocols) || !cap.protocols.includes(snapshot.protocol)) { setRegistrationCode("unsupported-protocol"); return; }
					let suggestedId = "", plan = { mode: "create-provider", candidates: [] };
					if (cap.prepare === true) {
						const prepared = await registrationRequest({ action: "prepare", token: snapshot.token, includeModelIds: true });
						if (activeRegistration.current !== snapshot) return;
						if (prepared.ok !== true) { setRegistrationCode(prepared.code || "unknown"); return; }
						const facts = prepared.snapshot;
						if (!["create-provider", "append-provider", "already-present"].includes(prepared.mode) || !facts
							|| ["profile", "baseURL", "protocol", "modelId"].some((field) => facts[field] !== snapshot[field])
							|| (prepared.mode !== "create-provider" && cap.append !== true)) {
							setRegistrationCode("invalid-result"); return;
						}
						suggestedId = typeof prepared.suggested?.providerId === "string" ? prepared.suggested.providerId : "";
						if (prepared.mode !== "create-provider") {
							const seen = new Set(), candidates = [];
							for (const candidate of Array.isArray(prepared.candidates) ? prepared.candidates : []) {
								const id = typeof candidate?.providerId === "string" ? candidate.providerId.trim() : "";
								const name = typeof candidate?.displayName === "string" ? candidate.displayName.trim() : "";
								if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) || !name || typeof candidate.modelPresent !== "boolean" || seen.has(id)) continue;
								seen.add(id); candidates.push({ providerId: id, displayName: name, modelPresent: candidate.modelPresent,
									modelIds: Array.isArray(candidate.modelIds) ? candidate.modelIds.filter((id) => typeof id === "string") : [] });
							}
							if (!candidates.length || (prepared.mode === "already-present" && !candidates.some((candidate) => candidate.modelPresent))) {
								setRegistrationCode("invalid-result"); return;
							}
							plan = { mode: prepared.mode, candidates };
						}
					}
					if (activeRegistration.current !== snapshot || snapshot.expiresAt <= Date.now()) { invalidateSnapshot("expired"); return; }
					if (plan.mode === "already-present") {
						const target = plan.candidates.find((candidate) => candidate.modelPresent);
						publishRegistration({ action: "append", token: snapshot.token, operationId: "", providerId: target.providerId,
							modelId: snapshot.modelId, profile: snapshot.profile, state: "saved", code: "already-present", busy: false });
						finishSave(snapshot.modelId);
						void registrationRequest({ action: "invalidate", token: snapshot.token }).catch(() => {});
						return;
					}
					setRegistrationPlan(plan);
					if (plan.mode === "append-provider") {
						const target = plan.candidates.length === 1 ? plan.candidates[0] : null;
						draftContext.current = null; setProviderId(target?.providerId ?? ""); setDisplayName(target?.displayName ?? "");
					} else {
						const contextKey = JSON.stringify([snapshot.profile, snapshot.baseURL, snapshot.protocol]);
						let draft = nameDrafts.current.get(contextKey);
						if (!draft) {
							if (nameDrafts.current.size >= 32) nameDrafts.current.delete(nameDrafts.current.keys().next().value);
							draft = { values: {}, edited: {} };
							nameDrafts.current.set(contextKey, draft);
						}
						const protocol = snapshot.protocol === "anthropic-messages" ? "anthropic" : "openai";
						const preset = PRESETS.find((entry) => entry.id !== "custom" && entry.base === snapshot.baseURL && entry.api === protocol);
						if (!draft.edited.providerId) draft.values.providerId = suggestedId;
						if (!draft.edited.displayName) draft.values.displayName = preset?.label || "";
						draftContext.current = draft;
						setProviderId(draft.values.providerId); setDisplayName(draft.values.displayName);
					}
					setRegistrationCode(null); setConfirmOpen(true);
				} catch {
					if (activeRegistration.current === snapshot) setRegistrationCode("prepare-failed");
				} finally { openingRef.current = false; setOpening(false); }
			}
			function acceptRegistrationResponse(operation, response) {
				if (operation.action === "create" && response.ok === false && response.state === "failed" && ["provider-conflict", "invalid-id", "invalid-name"].includes(response.code) && response.credentialRetained !== true) {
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
				if (saved && activeRegistration.current?.token === operation.token) finishSave(operation.modelId);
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
				if (!snapshot || registrationRecovery?.token === snapshot.token || ["unknown", "pending", "refresh-failed"].includes(registrationRecovery?.state)) return;
				const action = registrationPlan.mode === "append-provider" ? "append" : "create";
				const target = registrationPlan.candidates.find((candidate) => candidate.providerId === providerId);
				if (action === "append" && !target) { setLocalError("invalid-result"); return; }
				const names = action === "append" ? { providerId: target.providerId, displayName: target.displayName }
					: { providerId: providerId.trim(), displayName: displayName.trim() };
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
					const operation = { action, token: snapshot.token, operationId, ...names, profile: snapshot.profile,
						modelId: snapshot.modelId, snapshot, state: "pending", busy: true };
					publishRegistration(operation);
					try {
						const response = await registrationRequest(action === "append"
							? { action, token: snapshot.token, operationId, providerId: names.providerId }
							: { action, token: snapshot.token, operationId, ...names });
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

			const [viewElapsed, setViewElapsed] = useState(null);
			const viewStarted = useRef(null);
			useEffect(() => {
				if (!running) {
					if (viewStarted.current !== null) setViewElapsed(Date.now() - viewStarted.current);
					return;
				}
				viewStarted.current = Date.now();
				setViewElapsed(0);
				const timer = setInterval(() => setViewElapsed(Date.now() - viewStarted.current), 100);
				return () => clearInterval(timer);
			}, [running]);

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
			const modelChips = useMemo(() => chatModelNames(modelsEvent?.models, 14), [modelsEvent]);

			const metrics = result ? result.metrics : liveMetrics;
			const speed = result ? result.stages?.speed : null;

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
					`| ${tt("metric.mean")} | ${fmtMs(metrics?.totalMean)} |`,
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
			useEffect(() => {
				if (!snapshot?.expiresAt) return;
				const timer = setTimeout(() => {
					if (activeRegistration.current === snapshot && !submitRef.current && registrationRecovery?.token !== snapshot.token) invalidateSnapshot("expired");
				}, Math.max(0, snapshot.expiresAt - Date.now()));
				return () => clearTimeout(timer);
			}, [snapshot]);
			const eligible = registrationEligible(result) && !!snapshot?.modelId && snapshot.expiresAt > Date.now() && !running && !fatal
				&& capabilities?.ok === true && capabilities.available === true
				&& capabilities.profile === snapshot.profile && capabilities.protocols?.includes(snapshot.protocol)
				&& registration?.token !== snapshot.token && !["unknown", "pending", "refresh-failed"].includes(registration?.state);
			const unavailableCode = registrationCode || (result?.ok && result.registration?.code)
				|| (capabilities?.ok === false ? capabilities.code || "host-unsupported" : null)
				|| (snapshot && capabilities?.ok === true && !capabilities.protocols?.includes(snapshot.protocol) ? "unsupported-protocol" : null);
			const summary = snapshot || registration?.snapshot;
			const existing = registrationPlan.candidates.find((candidate) => candidate.providerId === providerId)?.modelIds;

			const stoppedView = [zh, en].some((dictionary) => fatal === dictionary.running + " — " + dictionary.cancel);
			const viewState = running ? "running" : stoppedView ? "cancelled" : fatal || result?.ok === false || result?.stages?.sample?.ok === false ? "failed" : result ? "success" : "pending";
			const hint = hintFor({ registration, opening, confirmOpen, append: registrationPlan.mode === "append-provider", viewState,
				code: registrationCode, eligible, catalog, form, key, address, localError });
			const hintValues = { count: catalog.items.length, model: form.model.trim() };
			const nextHint = tt(`hint.${hint}.body`, hintValues);
			const viewStatus = running ? tt("prog.running") : stoppedView ? tt("state.stopped") : viewState === "failed" ? tt("status.failed") : result ? tt("status.success") : tt("idle.title");
			const currentStage = [...groups].reverse().find((group) => ["network", "auth", "probe", "speed"].includes(group.stage));

			const displaySample = sampleEvent || result?.stages?.sample;
			const displayHttpStatus = displaySample?.status || (result?.stages?.auth?.ok === false ? result.stages.auth.failures?.at(-1)?.status : null);

			return el("div", { className: "dshap-container", "data-theme": appearance.resolved, "data-appearance": appearance.mode }, el(
				"div",
				{ className: "dshap-root" },
				el("header", { className: "dshap-app-header" },
					el("div", { className: "dshap-page-head" },
						el("span", { className: "dshap-brand" }, el(Icon)),
						el("div", null,
							el("h2", { className: "dshap-title" }, tt("page.title")),
							el("p", { className: "dshap-sub" }, tt("page.subtitle")),
						),
					),
					el("div", { className: "dshap-header-tools" },
						el("label", { className: "dshap-appearance" },
							el(LineIcon, { name: appearance.mode === "system" ? "monitor" : appearance.mode === "dark" ? "moon" : "sun" }),
							el("span", null, tt("appearance.label")),
							el("select", { className: "dshap-select", value: appearance.mode, onChange: (event) => appearance.select(event.target.value) },
								el("option", { value: "system" }, tt("appearance.system")),
								el("option", { value: "light" }, tt("appearance.light")),
								el("option", { value: "dark" }, tt("appearance.dark"))),
						),
						appearance.temporary ? el("p", { className: "dshap-appearance-note", role: "status" }, tt("appearance.temporary")) : null,
					),
				),

				el("fieldset", { className: "dshap-config", disabled: registrationBusy },
					el("legend", null, el("span", null, "01"), tt("form.basic")),
					el("div", { className: "dshap-grid2 dshap-service" },
						el("div", { className: "dshap-field dshap-provider" },
							el("label", { className: "dshap-lab", htmlFor: "dshap-provider" }, tt("form.provider")),
							providers.render(provider.label, tt("form.search"), tt("form.provider")),
							el("span", { className: "dshap-help" }, tt("form.provider.help"))),
						el("div", { className: "dshap-address" },
							el(Field, { label: tt("form.base"), help: form.base.trim() && !address ? el("span", { className: "dshap-error" }, tt("address.invalid")) : null },
								el("span", { className: "dshap-endpoint" },
									el("input", { className: "dshap-input", value: form.base, spellCheck: false, autoComplete: "off",
										"aria-invalid": !!form.base.trim() && !address,
										placeholder: (PRESETS.find((p) => p.id === form.preset)?.base) || "https://api.deepseek.com/v1",
										onChange: (e) => set("base", e.target.value) }),
									address ? el("span", { className: "dshap-path" }, tt(address.label)) : null)),
							el("button", { type: "button", className: "dshap-info", "aria-expanded": info, "aria-label": tt("address.info"),
								onClick: () => setInfo(!info), onBlur: () => setInfo(false), onKeyDown: (e) => { if (e.key === "Escape") setInfo(false); } }, el(LineIcon, { name: "info" })),
							info ? el("div", { className: "dshap-pop dshap-explain", role: "status" }, el("strong", null, tt("address.info")), tt("address.body"),
								el("strong", null, tt("address.target")), el("code", null, address?.base || "—"), address ? tt("address.note") : null) : null))),
				el("fieldset", { className: "dshap-config", disabled: registrationBusy },
					el("legend", null, el("span", null, "02"), tt("form.auth")),
					el("div", { className: "dshap-grid2" },
						el(Field, { label: tt("form.key"), help: el("span", { className: "dshap-key-note" }, el(LineIcon, { name: "lock" }), tt("form.key.help")) },
							el("div", { className: "dshap-keywrap" },
								el("input", { className: "dshap-input", type: showKey ? "text" : "password", value: key,
									spellCheck: false, autoComplete: "off", placeholder: "sk-…", onChange: (e) => onKeyChange(e.target.value) }),
								el("button", { className: "dshap-key-toggle", type: "button", "aria-label": showKey ? tt("form.key.hide") : tt("form.key.show"),
									"aria-pressed": showKey, onClick: () => setShowKey((v) => !v) }, el(LineIcon, { name: showKey ? "eyeOff" : "eye" }),
									el("span", { className: "dshap-sr" }, showKey ? tt("form.key.hide") : tt("form.key.show"))))),
						el("div", { className: "dshap-field dshap-model" },
							el("label", { className: "dshap-lab", htmlFor: "dshap-model" }, tt("form.model")),
							el("div", { className: "dshap-model-row" },
								models.render(form.model, tt("form.model.placeholder"), tt("form.model")),
								el("button", { type: "button", className: "dshap-btn dshap-btn-ghost dshap-fetch", onClick: fetchModels,
									disabled: confirmOpen || !canRequest || !!catalog.loading, title: !address || !key.trim() ? tt("foot.needInput") : undefined },
									el(LineIcon, { name: "refresh", spinning: catalog.loading }),
									catalog.loading ? tt("list.busy") : catalog.error ? tt("list.retry") : catalog.items.length ? tt("list.refresh") :
									[el("span", { key: "full", className: "dshap-wide" }, tt("list.fetch")), el("span", { key: "short", className: "dshap-short" }, tt("list.short"))])),
							el("div", { className: "dshap-help", role: "status" },
								catalog.error ? el("span", { className: "dshap-error" }, tt(`list.${catalog.error}`), catalog.items.length ? tt("list.cached") : null) :
								catalog.items.length ? el("span", { className: "dshap-count" }, el(LineIcon, { name: "check" }), tt("list.count", { count: catalog.items.length })) : tt("form.model.help"),
								catalog.truncated ? tt("list.limit") : null, reviewModel ? tt("form.review") : null),
							tt("form.model.warn") ? el("p", { className: "dshap-modelwarn" }, tt("form.model.warn")) : null))),
				el("div", { className: "dshap-operations" },
					el("div", { className: "dshap-advanced", id: "dshap-advanced", "data-open": advanced, inert: !advanced },
						el("div", null, el("fieldset", { className: "dshap-config dshap-advbody", disabled: registrationBusy || !advanced },
							el("legend", null, tt("adv.summary")),
							el(
								"div",
								{ className: "dshap-grid2" },
								el(Field, { label: tt("form.api"), help: tt("form.api.help") }, el(
									"select",
									{ className: "dshap-select", value: form.api, onChange: (e) => set("api", e.target.value) },
									el("option", { value: "openai" }, tt("protocol.openai")),
									el("option", { value: "anthropic" }, tt("protocol.anthropic")),
									el("option", { value: "gemini" }, tt("protocol.gemini")),
								)),
							el(Field, { label: tt("adv.timeout") }, el("input", {
									className: "dshap-input", type: "number", min: 1000, max: 120000, value: form.timeout,
									onChange: (e) => set("timeout", e.target.value),
								})),

							),
							el(
								"div",
								{ className: "dshap-grid2" },
								el(Field, { label: tt("adv.rounds"), help: tt("adv.rounds.help") }, el("input", {
									className: "dshap-input", type: "number", min: 1, max: 10, value: form.rounds,
									onChange: (e) => set("rounds", e.target.value),
								})),
							el(Field, { label: tt("adv.concurrency"), help: tt("adv.concurrency.help") }, el("input", {
									className: "dshap-input", type: "number", min: 1, max: 5, value: form.concurrency,
									onChange: (e) => set("concurrency", e.target.value),
								})),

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
						))),
					el("div", { className: "dshap-bar" },
						el("button", { type: "button", className: "dshap-expand", "aria-expanded": advanced, "aria-controls": "dshap-advanced", onClick: () => setAdvanced(!advanced) },
							el(LineIcon, { name: "settings" }), tt(advanced ? "adv.collapse" : "adv.summary"), el(LineIcon, { name: "chevron" })),
						el(Hint, { state: hint, values: hintValues }),
						el("div", { className: "dshap-actions" },
							el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", disabled: registrationBusy, onClick: resetForm }, tt("form.reset")),
							running ? el("button", { className: "dshap-btn dshap-stop", type: "button", onClick: onCancel }, el(LineIcon, { name: "stop" }), tt("cancel"))
								: el("button", { className: "dshap-btn", type: "button", disabled: !canRequest || !!catalog.loading,
									title: form.base.trim() === "" || !key.trim() ? tt("foot.needInput") : !address ? tt("address.invalid") : undefined,
									onClick: () => onRun(), ref: startButtonRef },
									tt(result || fatal ? "form.rerun" : "run"), el(LineIcon, { name: result || fatal ? "refresh" : "arrow" }))))),

				el("section", { className: "dshap-workspace", "aria-label": tt("page.title") + " — " + tt("checks.title") },
					el("div", { className: "dshap-workhead" },
						el("h3", { className: "dshap-work-title" }, el(LineIcon, { name: "activity" }), tt("workbench.title")),
						el("span", { className: "dshap-badge", "data-state": viewState }, viewStatus),
					),
				el("ol", { className: "dshap-stage-timeline", "aria-label": tt("checks.title") },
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
							const stateText = failed ? tt("state.fail") : warned ? tt("state.warn") : runningStage ? tt("state.running") : completed ? tt("state.ok") : stopped ? tt("state.stopped") : result ? tt("state.skipped") : tt("state.waiting");
							const appearance = failed ? "failed" : warned ? "warning" : runningStage ? "running" : completed ? "success" : stopped ? "cancelled" : result ? "skipped" : "pending";
							return el("li", { className: "dshap-stage-step", "data-state": appearance, key: stageName, "aria-current": runningStage ? "step" : undefined },
								el("span", { className: "dshap-stage-node" }, el(LineIcon, { name: failed ? "close" : warned ? "warning" : runningStage ? "loader" : completed ? "check" : stopped ? "stop" : result ? "minus" : "clock", spinning: runningStage })),
								el("span", { className: "dshap-stage-step-index" }, `0${index + 1}`),
								el("span", { className: "dshap-stage-step-title" }, tt(`stage.${stageName}`)),
								el("span", { className: "dshap-stage-step-status" }, stateText),
								measured != null ? el("span", { className: "dshap-stage-step-time" }, fmtMs(measured)) : null,
							);
						}),
					),
					),
				viewState !== "pending" || registration ? el("section", { className: "dshap-workspace dshap-results" },
					el("h4", { className: "dshap-results-title" }, tt("results.title")),
					/* ---- 进行中 / 结果 ---- */
					running
						? el(VerdictBanner, { running: true, verdict: { level: "running" }, detail: currentStage ? tt("status.next", { stage: tt(`stage.${currentStage.stage}`) }) : tt("running.body"), elapsed: viewElapsed })
						: fatal ? el(VerdictBanner, { error: fatal, stopped: stoppedView, elapsed: viewElapsed }) : result ? el(VerdictBanner, { verdict: result.verdict, error: result.error, elapsed: viewElapsed }) : null,
					result ? el("dl", { className: "dshap-summary" },
						...[["form.provider", testedProvider], ["reg.baseURL", result.config?.base || result.registration?.baseURL],
							["reg.modelId", result.stages?.model || result.registration?.modelId], ["reg.protocol", protocolName(result.config?.api || result.registration?.protocol)]]
							.flatMap(([label, value]) => [el("dt", { key: label }, tt(label)), el("dd", { key: label + "-value" }, value || "—")])) : null,
					unavailableCode ? el("div", { className: "dshap-foot", role: "status" }, registrationError(unavailableCode)) : null,
					registrationBusy ? el("div", { className: "dshap-warn", role: "status" }, tt("reg.processing")) : null,
					confirmOpen && summary ? el(
					"form", { className: "dshap-confirm", "aria-labelledby": "dshap-registration-title",
						onSubmit: submitRegistration, onKeyDown: (event) => {
							if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeConfirmation(); }
						},
					},
					el("h3", { className: "dshap-hrow", id: "dshap-registration-title" }, tt(registrationPlan.mode === "append-provider" ? "reg.appendTitle" : "reg.title")),
					el("p", { className: "dshap-foot" }, tt(registrationPlan.mode === "append-provider" ? "reg.appendNotice" : "reg.notice")),
					el("fieldset", { disabled: registrationBusy, "aria-busy": registrationBusy },
					el("dl", { className: "dshap-summary" },
						...[["reg.baseURL", summary.baseURL], ["reg.protocol", protocolName(summary.protocol)], ["reg.modelId", summary.modelId], ["reg.profile", summary.profile]]
							.flatMap(([label, value]) => [el("dt", { key: label }, tt(label)), el("dd", { key: label + "-value" }, String(value ?? "—"))]),
					),
					el("div", { className: "dshap-grid2" },
						el("div", { className: "dshap-field" },
							el("label", { className: "dshap-lab", htmlFor: "dshap-registration-id" }, tt("reg.providerId")),
							registrationPlan.mode === "append-provider" && registrationPlan.candidates.length > 1
								? el("select", { className: "dshap-select", id: "dshap-registration-id", ref: idInputRef, value: providerId, required: true,
									disabled: registrationBusy || registration?.token === summary.token, "aria-describedby": "dshap-registration-id-help",
									onChange: (event) => { const target = registrationPlan.candidates.find((candidate) => candidate.providerId === event.target.value);
										if (target) { setProviderId(target.providerId); setDisplayName(target.displayName); setLocalError(null); } } },
									el("option", { value: "", disabled: true }, tt("reg.chooseProvider")),
									...registrationPlan.candidates.map((candidate) => el("option", { key: candidate.providerId, value: candidate.providerId }, `${candidate.displayName} (${candidate.providerId})`)))
								: el("input", { className: "dshap-input", id: "dshap-registration-id", ref: idInputRef,
									value: providerId, onChange: (e) => { if (registrationPlan.mode === "create-provider") editRegistrationName("providerId", e.target.value); }, required: true,
									readOnly: registrationPlan.mode === "append-provider",
									onBlur: (e) => { if (registrationPlan.mode === "create-provider") editRegistrationName("providerId", e.target.value.trim()); },
									autoComplete: "off", spellCheck: false, disabled: registrationBusy || registration?.token === summary.token,
									"aria-describedby": "dshap-registration-id-help" }),
							el("span", { className: "dshap-help", id: "dshap-registration-id-help" }, tt(registrationPlan.mode === "append-provider" ? "reg.existingHelp" : "reg.idHelp")),
						),
						el("div", { className: "dshap-field" },
							el("label", { className: "dshap-lab", htmlFor: "dshap-registration-name" }, tt("reg.displayName")),
							el("input", { className: "dshap-input", id: "dshap-registration-name", value: displayName,
								onChange: (e) => { if (registrationPlan.mode === "create-provider") editRegistrationName("displayName", e.target.value); }, required: true,
								readOnly: registrationPlan.mode === "append-provider",
								onBlur: (e) => { if (registrationPlan.mode === "create-provider") editRegistrationName("displayName", e.target.value.trim()); }, autoComplete: "off",
								disabled: registrationBusy || registration?.token === summary.token, "aria-describedby": registrationPlan.mode === "append-provider" ? undefined : "dshap-registration-name-help" }),
							registrationPlan.mode === "append-provider" ? null : el("span", { className: "dshap-help", id: "dshap-registration-name-help" }, tt("reg.nameHelp")),
						),
					),
					existing?.length ? el("div", null, el("p", { className: "dshap-help" }, tt("reg.models", { count: existing.length })),
						el("div", { className: "dshap-chips" }, ...existing.map((id, index) => el("span", { key: index, className: "dshap-chip" }, id)))) : null,
					localError ? el("div", { className: "dshap-warn", role: "alert" }, localError === "crypto" ? tt("reg.crypto") : registrationError(localError)) : null,
					),
					el("div", { className: "dshap-actions" },
						el("button", { className: "dshap-btn", type: "submit", disabled: !eligible || registrationBusy || (registrationPlan.mode === "append-provider" && !providerId) }, tt(registrationPlan.mode === "append-provider" ? "reg.confirmAppend" : "reg.confirm")),
						el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", disabled: registrationBusy, onClick: closeConfirmation }, registration?.token === summary.token ? tt("reg.close") : tt("reg.cancel")),
					),
				) : null,
				registration ? el("div", { className: "dshap-registration-status", role: "status", "aria-live": "polite" },
					el("div", { className: "dshap-hrow" }, registration.state === "saved" ? tt(registration.code === "already-present" ? "reg.already" : "reg.saved")
						: registration.state === "refresh-failed" ? tt("reg.refreshFailed")
						: registration.state === "failed" ? tt("reg.failed")
						: registration.state === "pending" ? tt("reg.pending") : tt("reg.unknown")),
					registration.displayName ? el("strong", null, registration.displayName) : null,
					registration.code && registration.code !== "already-present" ? el("div", { className: "dshap-foot" }, registrationError(registration.code)) : null,
					registration.credentialRetained === true ? el("div", { className: "dshap-warn", role: "alert" }, tt("reg.credentialRetained")) : null,
					el("div", { className: "dshap-foot" }, ["saved", "refresh-failed"].includes(registration.state)
						? tt(registration.code === "already-present" ? "reg.alreadyDetails" : registration.action === "append" ? "reg.appendSuccessDetails" : "reg.successDetails", { provider: registration.providerId || "—", model: registration.modelId || "—" })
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
					registration.state === "saved" ? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", onClick: () => {
						publishRegistration(null); models.input.current?.focus();
					} }, tt("form.resume")) : null,
					typeof openModelsSettings === "function"
						? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", onClick: () => openModelsSettings("models") }, tt("reg.openSettings"), el(LineIcon, { name: "external" }))
						: el("div", { className: "dshap-foot" }, tt("reg.settings")),
				) : null,

				result || fatal ? el("div", { className: "dshap-primary-next", hidden: confirmOpen },
					el("span", { className: "dshap-foot" }, nextHint),
					result ? el("button", { className: "dshap-btn", type: "button", ref: addButtonRef,
						disabled: !eligible || registrationBusy || !!catalog.loading, onClick: openConfirmation,
						title: unavailableCode ? registrationError(unavailableCode) : hint === "append" ? tt("reg.appendNotice") : nextHint,
					}, el(LineIcon, { name: "plus" }), opening ? tt("reg.checking") : tt("reg.add")) : null,
				) : null,

				(displaySample || displayHttpStatus > 0) ? el("dl", { className: "dshap-result-data" },
					...[["HTTP", displayHttpStatus > 0 ? displayHttpStatus : "—"], ...(displaySample ? [[tt("results.time"), fmtMs(displaySample.totalMs)], [tt("results.tokens"), displaySample.tokens ?? "—"]] : [])]
						.map(([label, value]) => el("div", { key: label }, el("dt", null, label), el("dd", null, value))),
				) : null,
				metrics ? el("div", { className: "dshap-metrics" },
					el(Metric, { name: tt("metric.ttft"), grade: metrics.ttftGrade, value: fmtMs(metrics.ttftMedian), note: ttftNote(metrics.ttftMedian) }),
						el(Metric, { name: tt("metric.mean"), value: fmtMs(metrics.totalMean), note: tt("metric.meanNote") }),
						el(Metric, { name: tt("metric.tps"), grade: metrics.tpsGrade, value: fmtTps(metrics.tpsMedian), note: tpsNoteWithReason(metrics.tpsMedian, sampleEvent?.streamed) }),
						el(Metric, { name: tt("metric.rate"), grade: metrics.rateGrade, value: fmtPct(metrics.successRate), note: `${rateNote(metrics.successRate)} · ${metrics.successes ?? 0}/${metrics.attempts ?? 0}` }),
				) : null,


					sampleEvent || speed?.failures?.length || modelEvent || modelsEvent?.models?.length
						? el("details", { className: "dshap-evidence" },
							el("summary", null, tt("results.response"), el(LineIcon, { name: "chevron" })),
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
								el("div", { className: "dshap-chips" }, ...modelChips.map((n) =>
									el("button", { className: "dshap-chip dshap-chip-btn", type: "button", key: n,
									disabled: registrationCode === "parameters-changed" || registrationBusy || running || !!registration || !key,
									onClick: () => set("model", n) }, n))),
							) : null,
							speed?.failures?.length ? el("section", { className: "dshap-evidence-block" },
								el("div", { className: "dshap-hrow" }, `${tt("fail.title")} (${speed.failures.length})`),
								el("div", { className: "dshap-failure-list" }, ...speed.failures.map((f, index) =>
									el("div", { className: "dshap-failure", key: `failure-${index}` }, `#${index + 1} ${f.where ? f.where + " — " : ""}${f.error ?? ""}`))),
							) : null,
						) : null,

					groups.some((g) => ["network", "auth", "probe", "speed"].includes(g.stage) && g.checks.length > 0) || (speed?.failures?.length ?? 0) > 0
						? el("details", { className: "dshap-diagnostics" },
							el("summary", { className: "dshap-hrow" }, tt("details.title"), el(LineIcon, { name: "chevron" })),
							...["network", "auth", "probe", "speed"].map((stageName) => {
								const group = groups.find((item) => item.stage === stageName);
								return group ? el("details", { className: "dshap-stage", key: stageName },
									el("summary", { className: "dshap-stage-h" }, tt(`stage.${stageName}`), el(LineIcon, { name: "chevron" })),
									...group.checks.map((check, index) => el(CheckRow, { key: `${stageName}-${index}`, check })),
									stageName === "probe" && (sampleEvent || result?.stages?.sample) ? el("div", { className: "dshap-stage-info" },
										el("div", { className: "dshap-foot" }, `${tt("metric.ttft")}: ${fmtMs((sampleEvent || result.stages.sample).ttftMs)}`),
										el("div", { className: "dshap-foot" }, `${tt("report.detail")}: ${fmtMs((sampleEvent || result.stages.sample).totalMs)}`),
										(sampleEvent || result.stages.sample).status ? el("div", { className: "dshap-foot" }, `HTTP ${(sampleEvent || result.stages.sample).status}`) : null,
									) : null,
									stageName === "speed" && metrics ? el("div", { className: "dshap-stage-info" },
										el("div", { className: "dshap-foot" }, `${tt("metric.rate")}: ${fmtPct(metrics.successRate)} (${metrics.successes ?? 0}/${metrics.attempts ?? 0})`),
										el("div", { className: "dshap-foot" }, `${tt("metric.ttft")}: ${fmtMs(metrics.ttftMedian)}`),
									) : null,
								) : null;
							}),
							speed?.failures?.length ? el("div", { className: "dshap-failure-list" }, ...speed.failures.map((f, index) =>
								el("pre", { className: "dshap-raw", key: `raw-failure-${index}` }, `#${index + 1} ${f.where ? f.where + "\n" : ""}${f.error ?? ""}`))) : null,
						) : null,

					result || fatal || running || events.length || registration
						? el("div", { className: "dshap-report-actions" },
							result ? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", onClick: onCopy }, el(LineIcon, { name: "copy" }), copied ? tt("copied") : tt("copy")) : null,
							result || fatal || events.length ? el("button", { className: "dshap-btn dshap-btn-ghost", type: "button", disabled: registrationBusy, onClick: onReset }, el(LineIcon, { name: "trash" }), tt("reset")) : null,
						) : null,

				) : null,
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