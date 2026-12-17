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
		const REPOSITORY_URL = "https://github.com/zhangmuchangqing/api-detect";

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
			"github.star": "Star on GitHub",
			"github.star.aria": "在 GitHub 上打开 API 检测仓库并为其点 Star（新窗口）",
			"github.star.title": "打开 GitHub 仓库，登录后为 API 检测点 Star。",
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
			"update.check": "检查更新",
			"update.checking": "正在检查…",
			"update.installed": "当前版本",
			"update.available": "可更新至",
			"update.latest": "已是最新版本。",
			"update.filtered": "本次查询未找到兼容的稳定版更新。",
			"update.local": "本地安装，请在原安装目录手动更新。",
			"update.unsupported": "此安装方式不支持在线检查，请从原来源更新。",
			"update.network": "无法连接软件源，请检查网络后重试。",
			"update.missing": "软件源中未找到此插件。",
			"update.failed": "检查失败，请稍后重试。",
			"update.timeout": "检查超时，请稍后重试。",
			"update.unavailable": "当前环境无法检查更新。",
			"update.manual": "请在「插件」中打开「API 检测」。",
			"update.details": "插件详情",
			"update.go": "前往更新",
			"update.close": "收起",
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
			"github.star": "Star on GitHub",
			"github.star.aria": "Open the API Detect repository on GitHub to star it (new window).",
			"github.star.title": "Open the GitHub repository and sign in to star API Detect.",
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
			"update.check": "Check for updates",
			"update.checking": "Checking…",
			"update.installed": "Installed",
			"update.available": "Update available",
			"update.latest": "You’re up to date.",
			"update.filtered": "No compatible stable update was found in these results.",
			"update.local": "Local installation. Update the files in the original installation directory.",
			"update.unsupported": "This installation does not support version checks. Update from the original source.",
			"update.network": "Could not reach the registry. Check your connection and try again.",
			"update.missing": "Plugin not found in the registry.",
			"update.failed": "Update check failed. Try again later.",
			"update.timeout": "Update check timed out. Try again later.",
			"update.unavailable": "Update checks are unavailable here.",
			"update.manual": "Open API Detect in Plugins.",
			"update.details": "Plugin details",
			"update.go": "View update",
			"update.close": "Dismiss",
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
.dshap-update-check.dshap-mini{min-height:40px;padding:6px 12px;font-size:14px;font-weight:500;white-space:nowrap}
.dshap-github-star{min-height:40px;padding:6px 12px;font-size:14px;font-weight:500;text-decoration:none;white-space:nowrap}
.dshap-github-star:hover{text-decoration:none}
.dshap-github-star .dshap-icon{width:17px;height:17px}
.dshap-github-star [data-icon=star]{color:var(--notice)}
.dshap-update-result{display:flex;align-items:center;flex-wrap:wrap;gap:4px 16px;margin-top:-14px;padding-block:4px;border-block:1px solid var(--dshap-line);font-size:14px;color:var(--dshap-muted)}
.dshap-update-result [role=status]{flex:1 1 260px;overflow-wrap:anywhere}
.dshap-update-result button{border:0;background:transparent;padding:4px 0;min-height:36px;font:inherit;color:var(--dshap-text);cursor:pointer;text-decoration:underline;text-underline-offset:3px}
.dshap-update-result strong{color:var(--dshap-text)}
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
 .dshap-update-check.dshap-mini,.dshap-github-star{grid-column:1/-1;justify-self:start;min-height:44px}
 .dshap-update-result{margin-top:0}.dshap-update-result button{min-height:44px}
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
.dshap-provider [role=option]>span{flex:1;min-width:0}
.dshap-provider .dshap-pop [role=option]{gap:12px;padding-inline:6px 10px}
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
				{ width: 18, height: 18, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true", "data-project-icon": "api-detect" },
				el("path", { key: "a", d: "M2.2 11.5a6.6 6.6 0 1 1 11.6 0" }),
				el("path", { key: "b", d: "M8 8.6 10.7 6" }),
				el("circle", { key: "c", cx: 8, cy: 9.4, r: 1.15 }),
			);
		}

		// GitHub mark from Simple Icons (CC0); GitHub's trademark remains its owner's.
		function GitHubIcon() {
			return el("svg", { className: "dshap-icon", "data-github-icon": "true", viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" },
				el("path", { d: "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" }));
		}

		/* ============================ 各组件 ============================ */


		/*! Provider SVGs adapted from @lobehub/icons-static-svg 1.107.0
		 * https://github.com/lobehub/lobe-icons — trademarks belong to their owners.
		 *
		 * MIT License
		 *
		 * Copyright (c) 2023 LobeHub
		 *
		 * Permission is hereby granted, free of charge, to any person obtaining a copy
		 * of this software and associated documentation files (the "Software"), to deal
		 * in the Software without restriction, including without limitation the rights
		 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
		 * copies of the Software, and to permit persons to whom the Software is
		 * furnished to do so, subject to the following conditions:
		 *
		 * The above copyright notice and this permission notice shall be included in all
		 * copies or substantial portions of the Software.
		 *
		 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
		 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
		 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
		 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
		 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
		 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
		 * SOFTWARE.
		 */
		// Monochrome SVG paths use the surrounding text color in both themes.
		const PROVIDER_ICONS = {
			dashscope: ["M1 6.9 5.55 9.52v5.15L1 17.3zM1.7 5.65 11.65 0l4.06 2.35-9.46 5.83zM7.05 9.38 17.12 3.1l4.54 2.63-14.61 8.5zM1.75 18.54l9.9-5.73 4.03 2.32-9.39 6.02zM7.68 21.85l9.4-5.93 4.37 2.53L12 24zM18.5 15.12 22 13.1v4.05z"],
			baichuan: ["M7.333 2h-3.2l-2 4.333V17.8L0 22h5.2l2.028-4.2L7.333 2zm7.334 0h-5.2v20h5.2V2zM16.8 7.733H22V22h-5.2V7.733zM22 2h-5.2v4.133H22V2z"],
			siliconflow: ["M22.956 6.521H12.522c-.577 0-1.044.468-1.044 1.044v3.13c0 .577-.466 1.044-1.043 1.044H1.044c-.577 0-1.044.467-1.044 1.044v4.174C0 17.533.467 18 1.044 18h10.434c.577 0 1.044-.467 1.044-1.043v-3.13c0-.578.466-1.044 1.043-1.044h9.391c.577 0 1.044-.467 1.044-1.044V7.565c0-.576-.467-1.044-1.044-1.044z"],
			volcengine: ["M7.29 5.36L3.148 21.737a.215.215 0 00.203.261h8.29a.214.214 0 00.215-.261L7.7 5.359a.214.214 0 00-.41 0z", "M4.553 16.18l-1.406 5.558a.214.214 0 00.203.261h2.42-4.551a.214.214 0 01-.214-.26l2.275-8.961a.214.214 0 01.409 0l.864 3.402z", "M14.44.15a.214.214 0 00-.41 0L8.366 21.739a.214.214 0 00.214.261H19.9a.214.214 0 00.215-.261L14.44.151z", "M16.694 22h3.207a.215.215 0 00.214-.262l-1.839-6.993 1.164-4.592a.214.214 0 01.411 0l2.951 11.586a.214.214 0 01-.214.261h-5.894z", "M10.278 7.741L6.685 21.736a.214.214 0 00.214.264h7.17a.216.216 0 00.214-.166.216.216 0 000-.098L10.687 7.742a.214.214 0 00-.409 0z"],
			jietiao: ["M22.012 0h1.032v.927H24v.968h-.956V3.78h-1.032V1.896h-1.878v-.97h1.878V0zM2.6 12.371V1.87h.969v10.502h-.97zm10.423.66h10.95v.918h-6.208v9.579h-4.742V13.03zM5.629 3.333v12.356H0v4.51h10.386V8L20.859 8l-.003-4.668-15.227.001z"],
			modelscope: ["M2.667 5.3H8v2.667H5.333v2.666H2.667V8.467H.5v2.166h2.167V13.3H0V7.967h2.667V5.3zM2.667 13.3h2.666v2.667H8v2.666H2.667V13.3zM8 10.633h2.667V13.3H8v-2.667zM13.333 13.3v2.667h-2.666V13.3h2.666zM13.333 13.3v-2.667H16V13.3h-2.667z", "M21.333 13.3v-2.667h-2.666V7.967H16V5.3h5.333v2.667H24V13.3h-2.667zm0-2.667H23.5V8.467h-2.167v2.166z", "M21.333 13.3v5.333H16v-2.666h2.667V13.3h2.666z"],
			minimax: ["M16.278 2c1.156 0 2.093.927 2.093 2.07v12.501a.74.74 0 00.744.709.74.74 0 00.743-.709V9.099a2.06 2.06 0 012.071-2.049A2.06 2.06 0 0124 9.1v6.561a.649.649 0 01-.652.645.649.649 0 01-.653-.645V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v7.472a2.037 2.037 0 01-2.048 2.026 2.037 2.037 0 01-2.048-2.026v-12.5a.785.785 0 00-.788-.753.785.785 0 00-.789.752l-.001 15.904A2.037 2.037 0 0113.441 22a2.037 2.037 0 01-2.048-2.026V18.04c0-.356.292-.645.652-.645.36 0 .652.289.652.645v1.934c0 .263.142.506.372.638.23.131.514.131.744 0a.734.734 0 00.372-.638V4.07c0-1.143.937-2.07 2.093-2.07zm-5.674 0c1.156 0 2.093.927 2.093 2.07v11.523a.648.648 0 01-.652.645.648.648 0 01-.652-.645V4.07a.785.785 0 00-.789-.78.785.785 0 00-.789.78v14.013a2.06 2.06 0 01-2.07 2.048 2.06 2.06 0 01-2.071-2.048V9.1a.762.762 0 00-.766-.758.762.762 0 00-.766.758v3.8a2.06 2.06 0 01-2.071 2.049A2.06 2.06 0 010 12.9v-1.378c0-.357.292-.646.652-.646.36 0 .653.29.653.646V12.9c0 .418.343.757.766.757s.766-.339.766-.757V9.099a2.06 2.06 0 012.07-2.048 2.06 2.06 0 012.071 2.048v8.984c0 .419.343.758.767.758.423 0 .766-.339.766-.758V4.07c0-1.143.937-2.07 2.093-2.07z"],
			sensenova: ["M1 1h14.6v6H7v8.6H1zM17 8.4h6v14.6H8.4v-6H17zM8.4 8.4h7.2v7.2H8.4z"],
			xfeng: ["M11.615 0l6.237 6.107c2.382 2.338 2.823 3.743 3.161 6.15-1.197-1.732-1.776-2.02-4.504-2.772C12.48 8.374 11.095 5.933 11.615 0z", "M9.32 2.122C4.771 6.367 2 9.182 2 13.08c0 5.76 4.288 9.788 9.745 9.918 5.457.13 9.441-5.284 9.095-8.403-.347-3.118-4.418-3.81-4.418-3.81 1.69 3.16-.13 8.098-4.894 8.098-5.154 0-6.8-6.02-4.2-9.008.82 1.617 1.879 2.563 2.674 3.273.717.64 1.219 1.09 1.136 1.664-.173 1.213-1.385.866-1.385.866.346.607 3.6 1.473 4.59-1.342.613-1.741-.423-2.789-1.714-4.096-1.632-1.651-3.672-3.717-3.31-8.118z"],
			moonshot: ["M1.052 16.916l9.539 2.552a21.007 21.007 0 00.06 2.033l5.956 1.593a11.997 11.997 0 01-5.586.865l-.18-.016-.044-.004-.084-.009-.094-.01a11.605 11.605 0 01-.157-.02l-.107-.014-.11-.016a11.962 11.962 0 01-.32-.051l-.042-.008-.075-.013-.107-.02-.07-.015-.093-.019-.075-.016-.095-.02-.097-.023-.094-.022-.068-.017-.088-.022-.09-.024-.095-.025-.082-.023-.109-.03-.062-.02-.084-.025-.093-.028-.105-.034-.058-.019-.08-.026-.09-.031-.066-.024a6.293 6.293 0 01-.044-.015l-.068-.025-.101-.037-.057-.022-.08-.03-.087-.035-.088-.035-.079-.032-.095-.04-.063-.028-.063-.027a5.655 5.655 0 01-.041-.018l-.066-.03-.103-.047-.052-.024-.096-.046-.062-.03-.084-.04-.086-.044-.093-.047-.052-.027-.103-.055-.057-.03-.058-.032a6.49 6.49 0 01-.046-.026l-.094-.053-.06-.034-.051-.03-.072-.041-.082-.05-.093-.056-.052-.032-.084-.053-.061-.039-.079-.05-.07-.047-.053-.035a7.785 7.785 0 01-.054-.036l-.044-.03-.044-.03a6.066 6.066 0 01-.04-.028l-.057-.04-.076-.054-.069-.05-.074-.054-.056-.042-.076-.057-.076-.059-.086-.067-.045-.035-.064-.052-.074-.06-.089-.073-.046-.039-.046-.039a7.516 7.516 0 01-.043-.037l-.045-.04-.061-.053-.07-.062-.068-.06-.062-.058-.067-.062-.053-.05-.088-.084a13.28 13.28 0 01-.099-.097l-.029-.028-.041-.042-.069-.07-.05-.051-.05-.053a6.457 6.457 0 01-.168-.179l-.08-.088-.062-.07-.071-.08-.042-.049-.053-.062-.058-.068-.046-.056a7.175 7.175 0 01-.027-.033l-.045-.055-.066-.082-.041-.052-.05-.064-.02-.025a11.99 11.99 0 01-1.44-2.402zm-1.02-5.794l11.353 3.037a20.468 20.468 0 00-.469 2.011l10.817 2.894a12.076 12.076 0 01-1.845 2.005L.657 15.923l-.016-.046-.035-.104a11.965 11.965 0 01-.05-.153l-.007-.023a11.896 11.896 0 01-.207-.741l-.03-.126-.018-.08-.021-.097-.018-.081-.018-.09-.017-.084-.018-.094c-.026-.141-.05-.283-.071-.426l-.017-.118-.011-.083-.013-.102a12.01 12.01 0 01-.019-.161l-.005-.047a12.12 12.12 0 01-.034-2.145zm1.593-5.15l11.948 3.196c-.368.605-.705 1.231-1.01 1.875l11.295 3.022c-.142.82-.368 1.612-.668 2.365l-11.55-3.09L.124 10.26l.015-.1.008-.049.01-.067.015-.087.018-.098c.026-.148.056-.295.088-.442l.028-.124.02-.085.024-.097c.022-.09.045-.18.07-.268l.028-.102.023-.083.03-.1.025-.082.03-.096.026-.082.031-.095a11.896 11.896 0 011.01-2.232zm4.442-4.4L17.352 4.59a20.77 20.77 0 00-1.688 1.721l7.823 2.093c.267.852.442 1.744.513 2.665L2.106 5.213l.045-.065.027-.04.04-.055.046-.065.055-.076.054-.072.064-.086.05-.065.057-.073.055-.07.06-.074.055-.069.065-.077.054-.066.066-.077.053-.06.072-.082.053-.06.067-.074.054-.058.073-.078.058-.06.063-.067.168-.17.1-.098.059-.056.076-.071a12.084 12.084 0 012.272-1.677zM12.017 0h.097l.082.001.069.001.054.002.068.002.046.001.076.003.047.002.06.003.054.002.087.005.105.007.144.011.088.007.044.004.077.008.082.008.047.005.102.012.05.006.108.014.081.01.042.006.065.01.207.032.07.012.065.011.14.026.092.018.11.022.046.01.075.016.041.01L14.7.3l.042.01.065.015.049.012.071.017.096.024.112.03.113.03.113.032.05.015.07.02.078.024.073.023.05.016.05.016.076.025.099.033.102.036.048.017.064.023.093.034.11.041.116.045.1.04.047.02.06.024.041.018.063.026.04.018.057.025.11.048.1.046.074.035.075.036.06.028.092.046.091.045.102.052.053.028.049.026.046.024.06.033.041.022.052.029.088.05.106.06.087.051.057.034.053.032.096.059.088.055.098.062.036.024.064.041.084.056.04.027.062.042.062.043.023.017c.054.037.108.075.161.114l.083.06.065.048.056.043.086.065.082.064.04.03.05.041.086.069.079.065.085.071c.712.6 1.353 1.283 1.909 2.031L7.222.994l.062-.027.065-.028.081-.034.086-.035c.113-.045.227-.09.341-.131l.096-.035.093-.033.084-.03.096-.031c.087-.03.176-.058.264-.085l.091-.027.086-.025.102-.03.085-.023.1-.026L9.04.37l.09-.023.091-.022.095-.022.09-.02.098-.021.091-.02.095-.018.092-.018.1-.018.091-.016.098-.017.092-.014.097-.015.092-.013.102-.013.091-.012.105-.012.09-.01.105-.01c.093-.01.186-.018.28-.024l.106-.008.09-.005.11-.006.093-.004.1-.004.097-.002.099-.002.197-.002z"],
			zhipu: ["M11.991 23.503a.24.24 0 00-.244.248.24.24 0 00.244.249.24.24 0 00.245-.249.24.24 0 00-.22-.247l-.025-.001zM9.671 5.365a1.697 1.697 0 011.099 2.132l-.071.172-.016.04-.018.054c-.07.16-.104.32-.104.498-.035.71.47 1.279 1.186 1.314h.366c1.309.053 2.338 1.173 2.286 2.523-.052 1.332-1.152 2.38-2.478 2.327h-.174c-.715.018-1.274.64-1.239 1.368 0 .124.018.23.053.337.209.373.54.658.96.8.75.23 1.517-.125 1.9-.782l.018-.035c.402-.64 1.17-.96 1.92-.711.854.284 1.378 1.226 1.099 2.167a1.661 1.661 0 01-2.077 1.102 1.711 1.711 0 01-.907-.711l-.017-.035c-.2-.323-.463-.58-.851-.711l-.056-.018a1.646 1.646 0 00-1.954.746 1.66 1.66 0 01-1.065.764 1.677 1.677 0 01-1.989-1.279c-.209-.906.332-1.83 1.257-2.043a1.51 1.51 0 01.296-.035h.018c.68-.071 1.151-.622 1.116-1.333a1.307 1.307 0 00-.227-.693 2.515 2.515 0 01-.366-1.403 2.39 2.39 0 01.366-1.208c.14-.195.21-.444.227-.693.018-.71-.506-1.261-1.186-1.332l-.07-.018a1.43 1.43 0 01-.299-.07l-.05-.019a1.7 1.7 0 01-1.047-2.114 1.68 1.68 0 012.094-1.101zm-5.575 10.11c.26-.264.639-.367.994-.27.355.096.633.379.728.74.095.362-.007.748-.267 1.013-.402.41-1.053.41-1.455 0a1.062 1.062 0 010-1.482zm14.845-.294c.359-.09.738.024.992.297.254.274.344.665.237 1.025-.107.36-.396.634-.756.718-.551.128-1.1-.22-1.23-.781a1.05 1.05 0 01.757-1.26zm-.064-4.39c.314.32.49.753.49 1.206 0 .452-.176.886-.49 1.206-.315.32-.74.5-1.185.5-.444 0-.87-.18-1.184-.5a1.727 1.727 0 010-2.412 1.654 1.654 0 012.369 0zm-11.243.163c.364.484.447 1.128.218 1.691a1.665 1.665 0 01-2.188.923c-.855-.36-1.26-1.358-.907-2.228a1.68 1.68 0 011.33-1.038c.593-.08 1.183.169 1.547.652zm11.545-4.221c.368 0 .708.2.892.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.892.524c-.568 0-1.03-.47-1.03-1.048 0-.579.462-1.048 1.03-1.048zm-14.358 0c.368 0 .707.2.891.524.184.324.184.724 0 1.048a1.026 1.026 0 01-.891.524c-.569 0-1.03-.47-1.03-1.048 0-.579.461-1.048 1.03-1.048zm10.031-1.475c.925 0 1.675.764 1.675 1.706s-.75 1.705-1.675 1.705-1.674-.763-1.674-1.705c0-.942.75-1.706 1.674-1.706zm-2.626-.684c.362-.082.653-.356.761-.718a1.062 1.062 0 00-.238-1.028 1.017 1.017 0 00-.996-.294c-.547.14-.881.7-.752 1.257.13.558.675.907 1.225.783zm0 16.876c.359-.087.644-.36.75-.72a1.062 1.062 0 00-.237-1.019 1.018 1.018 0 00-.985-.301 1.037 1.037 0 00-.762.717c-.108.361-.017.754.239 1.028.245.263.606.377.953.305l.043-.01zM17.19 3.5a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64a.631.631 0 00-.628.64c0 .355.28.64.628.64zm-10.38 0a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64a.631.631 0 00-.628.64c0 .355.279.64.628.64zm-5.182 7.852a.631.631 0 00-.628.64c0 .354.28.639.628.639a.63.63 0 00.627-.606l.001-.034a.62.62 0 00-.628-.64zm5.182 9.13a.631.631 0 00-.628.64c0 .355.279.64.628.64a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm10.38.018a.631.631 0 00-.628.64c0 .355.28.64.628.64a.631.631 0 00.628-.64c0-.355-.279-.64-.628-.64zm5.182-9.148a.631.631 0 00-.628.64c0 .354.279.639.628.639a.631.631 0 00.628-.64c0-.355-.28-.64-.628-.64zm-.384-4.992a.24.24 0 00.244-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249c0 .142.122.249.244.249zM11.991.497a.24.24 0 00.245-.248A.24.24 0 0011.99 0a.24.24 0 00-.244.249c0 .133.108.236.223.247l.021.001zM2.011 6.36a.24.24 0 00.245-.249.24.24 0 00-.244-.249.24.24 0 00-.244.249.24.24 0 00.244.249zm0 11.263a.24.24 0 00-.243.248.24.24 0 00.244.249.24.24 0 00.244-.249.252.252 0 00-.244-.248zm19.995-.018a.24.24 0 00-.245.248.24.24 0 00.245.25.24.24 0 00.244-.25.252.252 0 00-.244-.248z"],
			anthropic: ["M13.827 3.52h3.603L24 20h-3.603l-6.57-16.48zm-7.258 0h3.767L16.906 20h-3.674l-1.343-3.461H5.017l-1.344 3.46H0L6.57 3.522zm4.132 9.959L8.453 7.687 6.205 13.48H10.7z"],
			baseten: ["M2.316 4.8h14.682v4.8H7.31a.302.302 0 00-.308.3v4.2c0 .171.14.3.308.3h9.688v4.8h-4.686a.302.302 0 00-.308.3v4.2c0 .171.141.3.308.3h4.378a.297.297 0 00.308-.3v-4.5h4.694a.302.302 0 00.308-.3v-4.2c0-.171-.14-.3-.308-.3h-4.694V9.6h4.694A.302.302 0 0022 9.3V5.1c0-.171-.14-.3-.308-.3h-4.694V.3c0-.171-.14-.3-.308-.3H2.316A.31.31 0 002 .3v4.2c0 .171.14.3.316.3z"],
			cerebras: ["M14.121 2.701a9.299 9.299 0 000 18.598V22.7c-5.91 0-10.7-4.791-10.7-10.701S8.21 1.299 14.12 1.299V2.7zm4.752 3.677A7.353 7.353 0 109.42 17.643l-.901 1.074a8.754 8.754 0 01-1.08-12.334 8.755 8.755 0 0112.335-1.08l-.901 1.075zm-2.255.844a5.407 5.407 0 00-5.048 9.563l-.656 1.24a6.81 6.81 0 016.358-12.043l-.654 1.24zM14.12 8.539a3.46 3.46 0 100 6.922v1.402a4.863 4.863 0 010-9.726v1.402z", "M15.407 10.836a2.24 2.24 0 00-.51-.409 1.084 1.084 0 00-.544-.152c-.255 0-.483.047-.684.14a1.58 1.58 0 00-.84.912c-.074.203-.11.416-.11.631 0 .218.036.43.11.631a1.594 1.594 0 00.84.913c.2.093.43.14.684.14.216 0 .417-.046.602-.135.188-.09.35-.225.475-.392l.928 1.006c-.14.14-.3.261-.482.363a3.367 3.367 0 01-1.083.38c-.17.026-.317.04-.44.04a3.315 3.315 0 01-1.182-.21 2.825 2.825 0 01-.961-.597 2.816 2.816 0 01-.644-.929 2.987 2.987 0 01-.238-1.21c0-.444.08-.847.238-1.21.15-.35.368-.666.643-.929.278-.261.605-.464.962-.596a3.315 3.315 0 011.182-.21c.355 0 .712.068 1.072.204.361.138.685.36.944.649l-.962.97z"],
			chutes: ["M14.713 19.436c-0.342 0.558-1.067 0.663-1.534 0.22l-2.079-1.964c-0.468-0.442-0.461-1.224 0.015-1.656l2.095-1.902c2.329-2.115 5.397-2.939 8.318-2.235l1.576 0.38c0.056 0.013 0.109 0.042 0.152 0.083 0.228 0.216 0.1 0.619-0.203 0.642l-0.034 0.002c-2.884 0.216-5.529 1.9-7.157 4.556z", "M5.921 18.235c-0.435 0.482-1.169 0.438-1.55-0.094L0.212 12.343c-0.38-0.529-0.233-1.294 0.31-1.622l8.293-4.996c2.644-1.593 5.791-1.762 8.53-0.458l6.016 2.866c0.093 0.044 0.174 0.112 0.237 0.2 0.331 0.461-0.024 1.121-0.563 1.046l-3.584-0.491c-2.861-0.392-5.742 0.712-7.793 2.986z"],
			cloudflare: ["M16.493 17.4c.135-.52.08-.983-.161-1.338-.215-.328-.592-.519-1.05-.519l-8.663-.109a.148.148 0 01-.135-.082c-.027-.054-.027-.109-.027-.163.027-.082.108-.164.189-.164l8.744-.11c1.05-.054 2.153-.9 2.556-1.937l.511-1.31c.027-.055.027-.11.027-.164C17.92 8.91 15.66 7 12.942 7c-2.503 0-4.628 1.638-5.381 3.903a2.432 2.432 0 00-1.803-.491c-1.21.109-2.153 1.092-2.287 2.32-.027.328 0 .628.054.9C1.56 13.688 0 15.326 0 17.319c0 .19.027.355.027.545 0 .082.08.137.161.137h15.983c.08 0 .188-.055.215-.164l.107-.437", "M19.238 11.75h-.242c-.054 0-.108.054-.135.109l-.35 1.2c-.134.52-.08.983.162 1.338.215.328.592.518 1.05.518l1.855.11c.054 0 .108.027.135.082.027.054.027.109.027.163-.027.082-.108.164-.188.164l-1.91.11c-1.05.054-2.153.9-2.557 1.937l-.134.355c-.027.055.026.137.107.137h6.592c.081 0 .162-.055.162-.137.107-.41.188-.846.188-1.31-.027-2.62-2.153-4.777-4.762-4.777"],
			deepinfra: ["M3.294 7.821A2.297 2.297 0 011 5.527a2.297 2.297 0 012.294-2.295A2.297 2.297 0 015.59 5.527 2.297 2.297 0 013.294 7.82zm0-3.688a1.396 1.396 0 000 2.79 1.396 1.396 0 000-2.79zM3.294 14.293A2.297 2.297 0 011 11.998a2.297 2.297 0 012.294-2.294 2.297 2.297 0 012.295 2.294 2.297 2.297 0 01-2.295 2.295zm0-3.688a1.395 1.395 0 000 2.788 1.395 1.395 0 100-2.788zM3.294 20.761A2.297 2.297 0 011 18.467a2.297 2.297 0 012.294-2.295 2.297 2.297 0 012.295 2.295 2.297 2.297 0 01-2.295 2.294zm0-3.688a1.396 1.396 0 000 2.79 1.396 1.396 0 000-2.79zM20.738 7.821a2.297 2.297 0 01-2.295-2.294 2.297 2.297 0 012.294-2.295 2.297 2.297 0 012.295 2.295 2.297 2.297 0 01-2.294 2.294zm0-3.688a1.396 1.396 0 101.395 1.395c0-.77-.626-1.395-1.395-1.395zM20.738 14.293a2.297 2.297 0 01-2.295-2.295 2.297 2.297 0 012.294-2.294 2.297 2.297 0 012.295 2.294 2.297 2.297 0 01-2.294 2.295zm0-3.688c-.769 0-1.395.625-1.395 1.393a1.396 1.396 0 002.79 0c0-.77-.626-1.393-1.395-1.393zM20.738 20.761a2.297 2.297 0 01-2.295-2.294 2.297 2.297 0 012.294-2.295 2.297 2.297 0 012.295 2.295 2.297 2.297 0 01-2.294 2.294zm0-3.688a1.396 1.396 0 101.395 1.395c0-.77-.626-1.395-1.395-1.395zM12.016 11.057a2.297 2.297 0 01-2.294-2.294 2.297 2.297 0 012.294-2.295 2.297 2.297 0 012.295 2.295 2.297 2.297 0 01-2.295 2.294zm0-3.688a1.396 1.396 0 101.395 1.395c0-.77-.625-1.395-1.395-1.395zM12.017 4.589a2.297 2.297 0 01-2.295-2.295A2.297 2.297 0 0112.017 0a2.297 2.297 0 012.294 2.294 2.297 2.297 0 01-2.294 2.295zm0-3.688a1.396 1.396 0 101.395 1.395c0-.77-.626-1.395-1.395-1.395zM12.017 17.529a2.297 2.297 0 01-2.295-2.295 2.297 2.297 0 012.295-2.294 2.297 2.297 0 012.294 2.294 2.297 2.297 0 01-2.294 2.295zm0-3.688a1.396 1.396 0 101.395 1.395c0-.77-.626-1.395-1.395-1.395zM12.016 24a2.297 2.297 0 01-2.294-2.295 2.297 2.297 0 012.294-2.294 2.297 2.297 0 012.295 2.294A2.297 2.297 0 0112.016 24zm0-3.688a1.396 1.396 0 101.395 1.395c0-.77-.625-1.395-1.395-1.395z", "M8.363 8.222a.742.742 0 01-.277-.053l-1.494-.596a.75.75 0 11.557-1.392l1.493.595a.75.75 0 01-.278 1.446h-.001zM8.363 14.566a.743.743 0 01-.277-.053l-1.494-.595a.75.75 0 11.557-1.393l1.493.596a.75.75 0 01-.278 1.445h-.001zM17.124 11.397a.741.741 0 01-.277-.054l-1.493-.595a.75.75 0 11.555-1.392l1.493.595a.75.75 0 01-.278 1.446zM17.124 5.05a.744.744 0 01-.277-.054L15.354 4.4a.75.75 0 01.555-1.392l1.493.596a.75.75 0 01-.278 1.445zM17.124 17.739a.743.743 0 01-.277-.053l-1.494-.596a.75.75 0 11.556-1.392l1.493.596a.75.75 0 01-.278 1.445zM6.91 17.966a.75.75 0 01-.279-1.445l1.494-.595a.749.749 0 11.556 1.392l-1.493.595a.743.743 0 01-.277.053H6.91zM6.91 11.66a.75.75 0 01-.279-1.446l1.494-.595a.75.75 0 01.556 1.392l-1.493.595a.743.743 0 01-.277.053H6.91zM6.91 5.033a.75.75 0 01-.279-1.446l1.494-.595a.75.75 0 01.556 1.392l-1.493.596a.744.744 0 01-.277.053H6.91zM8.363 21.364a.743.743 0 01-.277-.053l-1.494-.596a.75.75 0 01.555-1.392l1.494.595a.75.75 0 01-.278 1.446zM15.63 8.223a.75.75 0 01-.278-1.447l1.494-.595a.75.75 0 01.556 1.393l-1.494.595a.744.744 0 01-.276.054h-.002zM15.63 14.567a.75.75 0 01-.278-1.446l1.494-.596a.75.75 0 01.556 1.394l-1.494.595a.743.743 0 01-.276.053h-.002zM15.63 21.363a.749.749 0 01-.278-1.445l1.494-.595a.75.75 0 11.555 1.392l-1.494.595a.741.741 0 01-.277.053z"],
			deepseek: ["M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z"],
			featherless: ["M22.724 3.088C21.527 2.376 19.91 2 18.044 2c-2.854 0-6 .877-8.826 2.403l-.02-.007-.004.021c-.855.464-1.684.981-2.462 1.558C2.147 9.376.863 13.412 1.947 15.57.76 17.542.03 19.583 0 22c2.28-4.233 3.648-7.663 11.076-13.438-2.122.443-5.79 2.545-8.258 5.735-.233-1.866 1.28-4.879 4.65-7.379.428-.316.871-.612 1.324-.893-.354 1.071-.24.805-.975 2.307 1.086-1.001 1.8-1.62 2.873-3.335a18.995 18.995 0 014.276-1.465c-.238.767-.69 2.067-1.302 3.095 0 0 1.553-.324 2.837-.25-.701.753-1.333 1.569-1.973 2.403-.876 1.142-1.782 2.322-2.943 3.421-.14.133-.273.253-.408.377-1.784-.167-2.961.483-4.065 1.63.87-.395 2.04-.72 2.772-.524-1.35 1.073-3.477 2.487-5.224 2.37-.332.492-.353.507-.717 1.1 2.835.688 6.395-2.118 8.49-4.103 1.229-1.164 2.165-2.383 3.07-3.56 1.862-2.427 3.471-4.523 7.04-5.32L24 3.846l-1.276-.758z"],
			fireworks: ["M14.8 5l-2.801 6.795L9.195 5H7.397l3.072 7.428a1.64 1.64 0 003.038.002L16.598 5H14.8zm1.196 10.352l5.124-5.244-.699-1.669-5.596 5.739a1.664 1.664 0 00-.343 1.807 1.642 1.642 0 001.516 1.012L16 17l8-.02-.699-1.669-7.303.041h-.002zM2.88 10.104l.699-1.669 5.596 5.739c.468.479.603 1.189.343 1.807a1.643 1.643 0 01-1.516 1.012l-8-.018-.002.002.699-1.669 7.303.042-5.122-5.246z"],
			gemini: ["M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z"],
			groq: ["M12.036 2c-3.853-.035-7 3-7.036 6.781-.035 3.782 3.055 6.872 6.908 6.907h2.42v-2.566h-2.292c-2.407.028-4.38-1.866-4.408-4.23-.029-2.362 1.901-4.298 4.308-4.326h.1c2.407 0 4.358 1.915 4.365 4.278v6.305c0 2.342-1.944 4.25-4.323 4.279a4.375 4.375 0 01-3.033-1.252l-1.851 1.818A7 7 0 0012.029 22h.092c3.803-.056 6.858-3.083 6.879-6.816v-6.5C18.907 4.963 15.817 2 12.036 2z"],
			hyperbolic: ["M.193 19.503a2.413 2.413 0 00-.186.925c0 1.317 1.112 2.518 2.95 3.437a1.337 1.337 0 001.838-.738l2.049-4.93c.359-.857.642-1.745.846-2.652-3.795.637-6.656 2.092-7.448 3.872l-.032.076-.017.01zm7.49-11.047a15.981 15.981 0 00-.846-2.653L4.79.873a1.34 1.34 0 00-1.84-.738C1.112 1.054 0 2.256 0 3.573c0 .317.064.631.186.924v.01l.032.077c.81 1.78 3.67 3.234 7.466 3.872zM21.049.136c1.838.918 2.95 2.12 2.95 3.436a2.454 2.454 0 01-.196.925l-.027.063c-.785 1.792-3.653 3.254-7.46 3.896.204-.907.487-1.795.846-2.653L19.21.873a1.337 1.337 0 011.839-.738zm-4.722 15.409c.201.906.48 1.793.837 2.65l2.048 4.932a1.338 1.338 0 001.838.738c1.839-.92 2.951-2.12 2.951-3.437a2.446 2.446 0 00-.186-.925l-.027-.062c-.782-1.792-3.66-3.256-7.46-3.896zm-.129-6.04c2.695-.415 4.935-1.223 6.48-2.278L22.24 8.28a9.755 9.755 0 000 7.437l.435 1.048c-1.547-1.055-3.787-1.855-6.479-2.275l-.07-.01A27.196 27.196 0 0012 14.172c-1.377-.002-2.752.1-4.114.307l-.071.01c-2.693.413-4.933 1.222-6.48 2.277l.437-1.05a9.755 9.755 0 000-7.437l-.437-1.052c1.54 1.06 3.78 1.863 6.473 2.278l.071.01c2.734.407 5.513.407 8.246 0l.071-.01z"],
			lmstudio: ["M2.84 2a1.273 1.273 0 100 2.547h10.287a1.274 1.274 0 000-2.547H2.84zM7.935 5.33a1.273 1.273 0 000 2.548H18.22a1.274 1.274 0 000-2.547H7.935zM3.624 9.935c0-.704.57-1.274 1.274-1.274h10.286a1.273 1.273 0 010 2.547H4.898c-.703 0-1.274-.57-1.274-1.273zM1.273 12.188a1.273 1.273 0 100 2.547H11.56a1.274 1.274 0 000-2.547H1.273zM3.624 16.792c0-.704.57-1.274 1.274-1.274h10.286a1.273 1.273 0 110 2.547H4.898c-.703 0-1.274-.57-1.274-1.273zM13.029 18.849a1.273 1.273 0 100 2.547h5.78a1.273 1.273 0 100-2.547h-5.78z"],
			mistral: ["M3.428 3.4h3.429v3.428h3.429v3.429h-.002 3.431V6.828h3.427V3.4h3.43v13.714H24v3.429H13.714v-3.428h-3.428v-3.429h-3.43v3.428h3.43v3.429H0v-3.429h3.428V3.4zm10.286 13.715h3.428v-3.429h-3.427v3.429z"],
			nebius: ["M20 2.306v16.797s4-.242 4-4.815V2.306h-4zM4 22.001V5.204s-4 .242-4 4.816V22h4z", "M16.318 16.51L11.286 4.94c-.824-1.872-2.168-2.926-4.077-2.926-1.908 0-3.211 1.54-3.211 3.19 0 0 2.405-.333 3.68 2.593l5.036 11.57c.821 1.87 2.168 2.926 4.075 2.926 1.905 0 3.211-1.541 3.211-3.19 0 0-2.406.333-3.682-2.594z"],
			nvidia: ["M10.212 8.976V7.62c.127-.01.256-.017.388-.021 3.596-.117 5.957 3.184 5.957 3.184s-2.548 3.647-5.282 3.647a3.227 3.227 0 01-1.063-.175v-4.109c1.4.174 1.681.812 2.523 2.258l1.873-1.627a4.905 4.905 0 00-3.67-1.846 6.594 6.594 0 00-.729.044m0-4.476v2.025c.13-.01.259-.019.388-.024 5.002-.174 8.261 4.226 8.261 4.226s-3.743 4.69-7.643 4.69c-.338 0-.675-.031-1.007-.092v1.25c.278.038.558.057.838.057 3.629 0 6.253-1.91 8.794-4.169.421.347 2.146 1.193 2.501 1.564-2.416 2.083-8.048 3.763-11.24 3.763-.308 0-.603-.02-.894-.048V19.5H24v-15H10.21zm0 9.756v1.068c-3.356-.616-4.287-4.21-4.287-4.21a7.173 7.173 0 014.287-2.138v1.172h-.005a3.182 3.182 0 00-2.502 1.178s.615 2.276 2.507 2.931m-5.961-3.3c1.436-1.935 3.604-3.148 5.961-3.336V6.523C5.81 6.887 2 10.723 2 10.723s2.158 6.427 8.21 7.015v-1.166C5.77 16 4.25 10.958 4.25 10.958h-.002z"],
			novita: ["M9.167 4.17v5.665L0 19.003h9.167v-5.666l5.666 5.666H24L9.167 4.17z"],
			ollama: ["M7.905 1.09c.216.085.411.225.588.41.295.306.544.744.734 1.263.191.522.315 1.1.362 1.68a5.054 5.054 0 012.049-.636l.051-.004c.87-.07 1.73.087 2.48.474.101.053.2.11.297.17.05-.569.172-1.134.36-1.644.19-.52.439-.957.733-1.264a1.67 1.67 0 01.589-.41c.257-.1.53-.118.796-.042.401.114.745.368 1.016.737.248.337.434.769.561 1.287.23.934.27 2.163.115 3.645l.053.04.026.019c.757.576 1.284 1.397 1.563 2.35.435 1.487.216 3.155-.534 4.088l-.018.021.002.003c.417.762.67 1.567.724 2.4l.002.03c.064 1.065-.2 2.137-.814 3.19l-.007.01.01.024c.472 1.157.62 2.322.438 3.486l-.006.039a.651.651 0 01-.747.536.648.648 0 01-.54-.742c.167-1.033.01-2.069-.48-3.123a.643.643 0 01.04-.617l.004-.006c.604-.924.854-1.83.8-2.72-.046-.779-.325-1.544-.8-2.273a.644.644 0 01.18-.886l.009-.006c.243-.159.467-.565.58-1.12a4.229 4.229 0 00-.095-1.974c-.205-.7-.58-1.284-1.105-1.683-.595-.454-1.383-.673-2.38-.61a.653.653 0 01-.632-.371c-.314-.665-.772-1.141-1.343-1.436a3.288 3.288 0 00-1.772-.332c-1.245.099-2.343.801-2.67 1.686a.652.652 0 01-.61.425c-1.067.002-1.893.252-2.497.703-.522.39-.878.935-1.066 1.588a4.07 4.07 0 00-.068 1.886c.112.558.331 1.02.582 1.269l.008.007c.212.207.257.53.109.785-.36.622-.629 1.549-.673 2.44-.05 1.018.186 1.902.719 2.536l.016.019a.643.643 0 01.095.69c-.576 1.236-.753 2.252-.562 3.052a.652.652 0 01-1.269.298c-.243-1.018-.078-2.184.473-3.498l.014-.035-.008-.012a4.339 4.339 0 01-.598-1.309l-.005-.019a5.764 5.764 0 01-.177-1.785c.044-.91.278-1.842.622-2.59l.012-.026-.002-.002c-.293-.418-.51-.953-.63-1.545l-.005-.024a5.352 5.352 0 01.093-2.49c.262-.915.777-1.701 1.536-2.269.06-.045.123-.09.186-.132-.159-1.493-.119-2.73.112-3.67.127-.518.314-.95.562-1.287.27-.368.614-.622 1.015-.737.266-.076.54-.059.797.042zm4.116 9.09c.936 0 1.8.313 2.446.855.63.527 1.005 1.235 1.005 1.94 0 .888-.406 1.58-1.133 2.022-.62.375-1.451.557-2.403.557-1.009 0-1.871-.259-2.493-.734-.617-.47-.963-1.13-.963-1.845 0-.707.398-1.417 1.056-1.946.668-.537 1.55-.849 2.485-.849zm0 .896a3.07 3.07 0 00-1.916.65c-.461.37-.722.835-.722 1.25 0 .428.21.829.61 1.134.455.347 1.124.548 1.943.548.799 0 1.473-.147 1.932-.426.463-.28.7-.686.7-1.257 0-.423-.246-.89-.683-1.256-.484-.405-1.14-.643-1.864-.643zm.662 1.21l.004.004c.12.151.095.37-.056.49l-.292.23v.446a.375.375 0 01-.376.373.375.375 0 01-.376-.373v-.46l-.271-.218a.347.347 0 01-.052-.49.353.353 0 01.494-.051l.215.172.22-.174a.353.353 0 01.49.051zm-5.04-1.919c.478 0 .867.39.867.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zm8.706 0c.48 0 .868.39.868.871a.87.87 0 01-.868.871.87.87 0 01-.867-.87.87.87 0 01.867-.872zM7.44 2.3l-.003.002a.659.659 0 00-.285.238l-.005.006c-.138.189-.258.467-.348.832-.17.692-.216 1.631-.124 2.782.43-.128.899-.208 1.404-.237l.01-.001.019-.034c.046-.082.095-.161.148-.239.123-.771.022-1.692-.253-2.444-.134-.364-.297-.65-.453-.813a.628.628 0 00-.107-.09L7.44 2.3zm9.174.04l-.002.001a.628.628 0 00-.107.09c-.156.163-.32.45-.453.814-.29.794-.387 1.776-.23 2.572l.058.097.008.014h.03a5.184 5.184 0 011.466.212c.086-1.124.038-2.043-.128-2.722-.09-.365-.21-.643-.349-.832l-.004-.006a.659.659 0 00-.285-.239h-.004z"],
			openai: ["M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"],
			openrouter: ["M18.654 3.87a5.087 5.087 0 110 10.174L23.7 19.09c.64.641.187 1.737-.72 1.737H8.48a8.479 8.479 0 010-16.958h10.175zM8.479 7.26a5.087 5.087 0 100 10.176 5.087 5.087 0 000-10.175z"],
			perplexity: ["M19.785 0v7.272H22.5V17.62h-2.935V24l-7.037-6.194v6.145h-1.091v-6.152L4.392 24v-6.465H1.5V7.188h2.884V0l7.053 6.494V.19h1.09v6.49L19.786 0zm-7.257 9.044v7.319l5.946 5.234V14.44l-5.946-5.397zm-1.099-.08l-5.946 5.398v7.235l5.946-5.234V8.965zm8.136 7.58h1.844V8.349H13.46l6.105 5.54v2.655zm-8.982-8.28H2.59v8.195h1.8v-2.576l6.192-5.62zM5.475 2.476v4.71h5.115l-5.115-4.71zm13.219 0l-5.115 4.71h5.115v-4.71z"],
			sambanova: ["M23 23h-1.223V8.028c0-3.118-2.568-5.806-5.744-5.806H8.027c-3.176 0-5.744 2.565-5.744 5.686 0 3.119 2.568 5.684 5.744 5.684h.794c1.346 0 2.445 1.1 2.445 2.444 0 1.346-1.1 2.446-2.445 2.446H1v-1.223h7.761c.671 0 1.223-.551 1.223-1.16 0-.67-.552-1.16-1.223-1.16h-.794C4.177 14.872 1 11.756 1 7.909 1 4.058 4.176 1 8.027 1h8.066C19.88 1 23 4.239 23 8.028V23z", "M8.884 12.672c1.71.06 3.361 1.588 3.361 3.422 0 1.833-1.528 3.421-3.421 3.421H1v1.223h7.761c2.568 0 4.705-2.077 4.705-4.644 0-.672-.123-1.283-.43-1.894-.245-.551-.67-1.1-1.099-1.528-.489-.429-1.039-.734-1.65-.977-.525-.175-1.048-.193-1.594-.212-.218-.008-.441-.016-.669-.034-.428 0-1.406-.245-1.956-.61a3.369 3.369 0 01-1.223-1.406c-.183-.489-.305-.977-.305-1.528A3.417 3.417 0 017.96 4.482h8.066c1.895 0 3.422 1.65 3.422 3.483v15.032h1.223V8.027c0-2.568-2.077-4.768-4.645-4.768h-8c-2.568 0-4.705 2.077-4.705 4.646 0 .67.123 1.282.43 1.894a4.45 4.45 0 001.099 1.528c.429.428 1.039.734 1.588.976.306.123.611.183.976.246.857.06 1.406.123 1.466.123h.003z", "M1 23h7.761v-.003c3.85 0 7.03-3.116 7.09-7.026 0-3.79-3.117-6.906-6.967-6.906H8.09c-.672 0-1.222-.552-1.222-1.16 0-.608.487-1.16 1.159-1.16h8.069c.608 0 1.159.611 1.159 1.283v14.97h1.223V8.024c0-1.345-1.1-2.505-2.445-2.505H7.967a2.451 2.451 0 00-2.445 2.445 2.45 2.45 0 002.445 2.445h.794c3.176 0 5.744 2.568 5.744 5.684s-2.568 5.684-5.744 5.684H1V23z"],
			together: ["M23.197 4.503A6 6 0 0015 2.307a5.973 5.973 0 00-2.995 4.933l5.996.008v.515h-5.996c.039.937.298 1.87.8 2.74a6 6 0 1010.39-6z", "M.805 4.5A6 6 0 003 12.697a5.972 5.972 0 005.77.127L5.779 7.627l.446-.257 2.997 5.192A6 6 0 10.804 4.5z", "M12 23.894a6 6 0 005.999-6c0-2.13-1.1-3.996-2.775-5.06l-3.005 5.189-.444-.258 2.997-5.192A6 6 0 1012 23.894z"],
			xai: ["M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z"],
		};

		function ProviderIcon({ preset }) {
			const brand = preset === "deepseek-anthropic" ? "deepseek" : preset;
			const paths = PROVIDER_ICONS[brand];
			if (!paths) return el(LineIcon, { name: preset === "llamacpp" ? "monitor" : "cloud" });
			return el("svg", { className: "dshap-icon", "data-brand": brand, viewBox: "0 0 24 24",
				fill: "currentColor", fillRule: "evenodd", "aria-hidden": "true" },
				...paths.map((d, key) => el("path", { key, d })));
		}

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
				star: "m12 2.8 2.8 5.7 6.3.9-4.6 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L2.9 9.4l6.3-.9Z",
				monitor: "M3 4h18v13H3z M8 21h8 M12 17v4",
				sun: "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5",
				moon: "M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z",
				copy: "M9 9h11v12H9z M5 15H3V3h12v2", trash: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
			};
			return el("svg", { className: "dshap-icon" + (spinning ? " dshap-spinner" : "") + (name === "chevron" ? " dshap-chevron" : ""), "data-icon": name, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": "true" }, el("path", { d: paths[name] || paths.clock }));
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
			function render(value, placeholder, label, preset) {
				return el("div", { className: "dshap-choice", ref: anchor },
					provider ? el(ProviderIcon, { preset }) : null,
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
									provider ? el(ProviderIcon, { preset: item.id }) : item.manual ? el(LineIcon, { name: "plus" }) : null,
									el("span", null, item.manual ? (text ? `${tt("list.use")} ${text}` : tt("model.auto")) : text),
									selected ? el(LineIcon, { name: "check" }) : null);
							})),
						!provider ? el("div", { className: "dshap-list-keys" }, tt("list.keys")) : null) : null);
			}
			return { open, show, close, render, input };
		}

		function parseStableVersion(value) {
			if (typeof value !== "string") return null;
			const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(value);
			return match ? match.slice(1).map(BigInt) : null;
		}

		function compareVersions(left, right) {
			for (let index = 0; index < left.length; index++) {
				if (left[index] !== right[index]) return left[index] > right[index] ? 1 : -1;
			}
			return 0;
		}

		// DSH returns newer releases first. A filtered or truncated list does
		// not prove that the installed version is current.
		function describeUpdate(list, installed) {
			if (list?.status === "refused") {
				const state = { "not-updatable": "unsupported", "not-found": "missing", network: "network" }[list.problem];
				return { state: state || "failed", installed };
			}
			if (list?.status !== "listed" || !Array.isArray(list.versions) || list.installed !== installed) {
				return { state: "failed", installed };
			}
			const current = parseStableVersion(installed);
			if (!current) return { state: "failed", installed };
			let next = null, nextVersion = null;
			for (const version of list.versions) {
				const parsed = parseStableVersion(version?.version);
				if (!parsed || compareVersions(parsed, current) <= 0 || version.bundle !== true || version.prerelease ||
					version.incompatible || version.deprecated != null) continue;
				if (!nextVersion || compareVersions(parsed, nextVersion) > 0) {
					next = version;
					nextVersion = parsed;
				}
			}
			if (next) return { state: "available", installed, version: next.version };
			return { state: !list.versions.length && list.omitted === 0 ? "latest" : "filtered", installed };
		}

		function usePluginUpdates(getManager, getNavigation) {
			const [result, setResult] = useState(null);
			const pending = useRef(null);
			const button = useRef(null);
			useEffect(() => () => { clearTimeout(pending.current); pending.current = null; }, []);
			async function check() {
				if (pending.current !== null) return;
				const manager = getManager?.();
				if (!manager?.listBundles) return setResult({ state: "unavailable" });
				setResult({ state: "checking" });
				let installed;
				const timer = setTimeout(() => {
					if (pending.current === timer) {
						pending.current = null;
						setResult({ state: "timeout", installed });
					}
				}, 30000);
				pending.current = timer;
				try {
					const bundles = await manager.listBundles();
					if (pending.current !== timer) return;
					const own = bundles.ok && bundles.value.find(item => item.name === NS);
					if (!own?.version) return setResult({ state: "unavailable" });
					installed = own.version;
					if (own.update !== "registry") {
						const local = /^(link|file):/.test(own.source);
						return setResult({ state: local ? "local" : "unsupported", installed });
					}
					if (!manager.listVersions) return setResult({ state: "unavailable", installed });
					const reply = await manager.listVersions(NS, {});
					if (pending.current === timer) setResult(describeUpdate(reply.ok && reply.value, installed));
				} catch {
					if (pending.current === timer) setResult({ state: "failed", installed });
				} finally {
					clearTimeout(timer);
					if (pending.current === timer) pending.current = null;
				}
			}
			const checking = result?.state === "checking";
			const canOpen = Boolean(getNavigation?.()?.openBundle);
			function openDetails() {
				try {
					const navigation = getNavigation?.();
					if (navigation?.openBundle) return navigation.openBundle(NS);
				} catch { /* The navigation service may have been withdrawn. */ }
				setResult({ ...result, manual: true });
			}
			return {
				trigger: el("button", { type: "button", ref: button, className: "dshap-mini dshap-update-check",
					"aria-disabled": checking, onClick: check }, el(LineIcon, { name: "refresh", spinning: checking }),
					tt(checking ? "update.checking" : "update.check")),
				feedback: result && !checking && el("div", { className: "dshap-update-result" },
					el("div", { role: "status" },
						result.installed && tt("update.installed") + " v" + result.installed + " · ",
						result.version ? el("strong", null, tt("update.available") + " v" + result.version) : tt(`update.${result.state}`),
						(!canOpen || result.manual) && " " + tt("update.manual")),
					canOpen && !result.manual && el("button", { type: "button", onClick: openDetails }, tt(result.version ? "update.go" : "update.details")),
					el("button", { type: "button", onClick: () => { setResult(null); button.current?.focus(); } }, tt("update.close"))),
			};
		}

		function Panel(props) {
			const updates = usePluginUpdates(props.getPluginManager, props.getPluginNavigation);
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
						el("a", { className: "dshap-mini dshap-github-star", href: REPOSITORY_URL, target: "_blank", rel: "noopener noreferrer",
							"aria-label": tt("github.star.aria"), title: tt("github.star.title") },
							el(GitHubIcon), el(LineIcon, { name: "star" }), el("span", null, tt("github.star"))),
						updates.trigger,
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

				updates.feedback,
				el("fieldset", { className: "dshap-config", disabled: registrationBusy },
					el("legend", null, el("span", null, "01"), tt("form.basic")),
					el("div", { className: "dshap-grid2 dshap-service" },
						el("div", { className: "dshap-field dshap-provider" },
							el("label", { className: "dshap-lab", htmlFor: "dshap-provider" }, tt("form.provider")),
							providers.render(provider.label, tt("form.search"), tt("form.provider"), provider.id),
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

		function registerPanel(ctx, services) {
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
				inject: () => services,
			}, Panel)));
			return () => {
				for (const dispose of disposers.splice(0)) dispose();
			};
		}

		const inject = ["slots", "locale", "layout"];

		function apply(ctx) {
			let openModelsSettings, pluginManager, pluginNavigation;
			ctx.inject?.(["remote", "remote.pluginManager"], (child) => {
				pluginManager = child.remote.pluginManager;
				return () => { pluginManager = undefined; };
			});
			ctx.inject?.(["pluginNavigation"], (child) => {
				pluginNavigation = child.pluginNavigation;
				return () => { pluginNavigation = undefined; };
			});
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
				disposers.push(registerPanel(ctx, {
					getOpenModelsSettings: () => openModelsSettings,
					getPluginManager: () => pluginManager,
					getPluginNavigation: () => pluginNavigation,
				}));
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