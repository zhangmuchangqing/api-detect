// Keep phase-specific diagnostics and short explanations together. A real
// HTTP status takes precedence over the transport phase.
function problem(title, detail, hint = "") {
	return { level: "bad", title, detail, hint };
}

function bodyLabel(trace) {
	return Number.isFinite(trace?.sentBytes) ? trace.sentBytes + " 字节的请求正文" : "请求正文";
}

const phases = {
	"connect": {
		summary: "卡在第一步：TCP 连接就没建起来，请求一个字节都没发出去。",
		title: "连不上服务器，请求根本没发出去",
		detail: "TCP 连接都没建起来，因此没有任何请求发到服务商。",
		hint: "这跟 Key 无关。检查网络/防火墙/公司网络限制；确认域名和端口没写错。",
	},
	"proxy": {
		summary: "卡在第一步：连代理服务器失败，请求一个字节都没发出去。",
		title: "连不上代理服务器，请求根本没发出去",
		detail: "没能通过你填的代理建立连接。",
		hint: "检查「高级设置」里的代理地址是否正确、代理软件是否在运行；不需要代理就把它清空。",
	},
	"tls": {
		summary: "卡在第二步：TCP 通了但 TLS 加密握手失败，请求一个字节都没发出去。",
		title: "TLS 加密握手失败，请求根本没发出去",
		detail: "TCP 通了，但加密握手没能完成，所以请求没有送出。",
		hint: "常见于证书过期、被中间设备拦截、或线路要求走代理。可勾选「忽略证书错误」再试一次确认。",
	},
	"write": {
		summary: "卡在第三步：连接是通的，但请求没能写进这条连接。",
		title: "连接通了，但请求没能写出去",
		detail: "连接是活的，往这条连接里写请求时失败了。",
		hint: "多半是连接被中途掐断。换个网络（手机热点）重试一次，或在「高级设置」填上代理。",
	},
	"closed": {
		summary: "请求写出去了，但对端一个字节的回应都没给就把连接关了。",
		title: "请求已发出，但服务商立刻断开连接",
		detail: trace => `连接建立成功、${bodyLabel(trace)}也已写出，对端却一个字节的回应都没给就把连接关了。`,
		hint: "常见于被网关/WAF 拦截、该线路需要特定代理、Key 被限流封禁，或地址需要不同的线路。试试「高级设置」填代理；仍不行就换一家或联系服务商。",
	},
	"wait-status": {
		summary: trace => `卡在第四步：${bodyLabel(trace)}已经发出去了，服务商连 HTTP 状态行都没回。`,
		title: "请求已发出，但服务端一直没回应",
		detail: trace => `${bodyLabel(trace)}已经写进连接发出去了，服务商连 HTTP 状态行都没返回，一直等到超时。`,
		hint: "请求确实送出去了，这不是「没调用」。多半是线路被墙/需要走代理、服务端卡住，或上游在排队。在「高级设置」填上代理再试一次；也可把超时调大试试。",
	},
	"wait-first-token": {
		summary: "连接正常、状态也是 200，但正文一个 token 都没等到。",
		title: "连上了、状态也是 200，但一直等不到正文",
		detail: "服务端接受了请求并返回 200，却在超时内一个 token 都没吐出来。",
		hint: "通常是上游模型排队或卡死。等几十秒重试；连续几次都这样说明这条线路不稳定。",
	},
};

export function explainPhase(sample) {
	const { phase, status, trace } = sample ?? {};
	switch (phase) {
		case "done": return "请求成功走完，模型正常吐字了。";
		case "empty": return "状态是 200、正文也读完了，但里面没有模型说的话。";
		case "status": return "服务商回话了，状态码 " + (status ?? "未知") + "。";
		default: {
			const summary = phases[phase]?.summary;
			return typeof summary === "function" ? summary(trace) : summary ?? "";
		}
	}
}

const httpErrors = new Map([
	[401, problem("Key 无效",
		"服务端返回 401 Unauthorized。",
		"Key 打错了、已过期、或者复制时少了几个字符。也可能这个 Key 属于另一个服务商。")],
	[402, problem("欠费",
		"服务端返回 402 Payment Required。",
		"Key 是有效的，账户没钱了。")],
	[403, problem("Key 有效，但没权限",
		"服务端返回 403 Forbidden。",
		"常见原因：Key 所属账号没有这个模型的权限，或者服务商做了地区限制（OpenAI / Anthropic / Gemini 都有）。")],
	[429, problem("Key 有效，但被限流或欠费",
		"服务端返回 429 Too Many Requests。",
		"这是最容易被误判的一种：它说明 Key 是对的。多数中转站 429 的真实含义是余额不足或套餐用尽，也有确实是并发超限的。")],
]);

const networkErrors = [
	[/ENOTFOUND|EAI_AGAIN/i, "域名解析不了", "地址可能拼错了，或者这台机器的 DNS 有问题。换个地址验证一下。"],
	[/ECONNREFUSED/i, "服务商拒绝连接", "端口上没有服务在听。地址或端口写错了，或者服务商那边服务没启动。"],
	[/ETIMEDOUT|超时/i, "连不上（超时）", proxy => proxy ? "代理配了但没通。检查代理地址和端口。" : "多半是需要走代理却直连。展开「高级设置」填上代理，再试一次。"],
	[/CERT_|UNABLE_TO_VERIFY|SELF_SIGNED|self.signed|altnames/i, "证书有问题", "证书过期、域名对不上，或被中间设备劫持了。别在证书出问题的连接上输入 Key。"],
	[/proxy|ECONNRESET|socket hang up/i, "连接被中断", "如果配了代理，多半是代理本身有问题；没配代理则可能是服务商主动断开了连接。"],
];

const providerErrors = [
	[/余额|欠费|额度|quota|billing|insufficient|arrears/i, "欠费或额度用尽", "Key 是对的，但这个账户没钱了或套餐用完了。去服务商后台充值。"],
	[/模型.{0,6}(不存在|不存在于|无效)|model.{0,10}(not found|not exist|invalid|unsupported)|no such model/i, "模型名不被认可", "Key 和地址都对，问题出在模型名。去服务商官网核对确切写法（大小写、前缀、有没有 -latest 之类的后缀）。"],
	[/权限|无权|permission|forbidden|not allowed|unauthorized/i, "这个 Key 没有调用权限", "Key 本身有效，但所属账号没开通这个模型，或者没做地区授权。"],
	[/风控|审核|敏感|违规|content.?filter|safety|moderation/i, "内容被风控拦了", "响应本身是空的，但请求撞上了服务商的内容审核。换一个中性提示词，或换个模型再试。"],
	[/超时|timeout|overloaded|rate.?limit/i, "服务端处理不过来", "上游当时正忙或超时了。等几十秒重试一次；连续几次都这样说明这条线路不稳。"],
];

function responseProblem(status, message) {
	if (message.includes("正文都没返回")) {
		return problem("返回 200，但内容是空的",
			"网络通、鉴权过、服务端也回了 200，可整个响应里没有一个字的正文。",
			"常见三种原因：① 触发了服务商的内容风控 —— 上面「测试提示词」换个中性点的说法再试一次；② 模型名不被认可但被网关静默吞掉 —— 在「模型名」里换成模型列表里确有的那个；③ 中转站上游失败后拿 200 空包糊弄你，这种得换一家。");
	}
	const text = message.trim();
	if (!text) return problem("回 200，但没拿到内容", "服务端返回 " + status + "，但响应里没有可用的正文。",
		"状态码是成功的，说明地址和 Key 都通。换个模型名或提示词再试一次；一直这样，多半是这个中转站上游出问题了。");
	const [, title, hint] = providerErrors.find(([pattern]) => pattern.test(text)) ??
		[null, "回 200，但没拿到内容", "状态码是成功的，说明地址和 Key 都通。上面是服务商自己给的错误信息，按它说的处理即可。"];
	return problem(title, "服务商返回：" + text.slice(0, 300), hint);
}

function httpProblem(status, message, { cfg, model }) {
	if (httpErrors.has(status)) return { ...httpErrors.get(status) };
	if (status >= 200 && status < 300) return responseProblem(status, message);
	if (status === 404) return problem("这个地址上没有接口（404）",
		"请求的是 " + cfg.base + "/chat/completions，服务商返回 404。",
		"请对照该服务商的文档确认地址：有的要带 /v1，有的要带 /compatible-mode/v1 之类的前缀，中转站还有自己的规则。地址和模型名都取自服务商官方说明最稳妥。");
	if (status === 400) {
		const hint = model ? `多半是模型名 "${model}" 这个服务商不认，或者该模型不支持流式输出。去服务商官网核对一下模型名。`
			: "多半是请求格式和这个服务商的方言对不上，换一个服务商预设试试。";
		return problem("请求被拒绝", "服务端返回 400 Bad Request。", hint);
	}
	if (status >= 500) return problem("服务商自己出问题了", "服务端返回 " + status + "。",
		"这不是你的问题，也通常不是 Key 的问题。等一会儿再试，或者换一家中转站。");
	return problem("意料之外的状态码 " + status, message);
}

export function diagnose(input) {
	const { status, phase, trace, errorText, cfg } = input;
	const message = String(errorText ?? "");
	if (status > 0) return httpProblem(status, message, input);
	if (status <= 0 && Object.hasOwn(phases, phase)) {
		const { title, detail, hint } = phases[phase];
		return { ...problem(title, typeof detail === "function" ? detail(trace) : detail, hint), status, phase };
	}
	const first = message.split("\n", 1)[0];
	const match = networkErrors.find(([pattern]) => pattern.test(message));
	if (!match) return problem("请求失败", first || "未知错误");
	const [, title, hint] = match;
	return problem(title, first, typeof hint === "function" ? hint(cfg?.proxy) : hint);
}

function failed(headline, reasons) {
	return { level: "bad", headline, reasons };
}

function chatHeadline(sample, direct, info) {
	if (sample?.status === 401) return "聊天鉴权失败，请检查 Key";
	if (direct) return "手填模型未通过实际对话检测";
	if (!info) return "Key 有效，但这次没测出结果";
	switch (info.phase) {
		case "wait-status": case "closed": return "Key 有效，请求确实发出去了，但服务端没回话";
		case "connect": case "proxy": case "tls": case "write": return "Key 有效，但请求根本没送到服务商手上";
		default: return "Key 有效，但实际调不动模型";
	}
}

function performanceVerdict({ successRate: reliability, successes, attempts, ttftMedian, tpsMedian }, sample) {
	const latency = ttftMedian ?? sample.ttftMs;
	const throughput = tpsMedian ?? sample.tps;
	const percent = (100 * reliability).toFixed(0) + "%";
	const delay = Math.round(latency) + "ms";
	const rate = throughput == null ? null : `${throughput.toFixed(1)} 字/秒`;
	const reasons = [];
	if (reliability < 0.8) reasons.push(`成功率只有 ${percent}（${successes}/${attempts}），线上会频繁失败。`);
	if (latency >= 1200) reasons.push(`首字要等 ${delay}，等待感明显。`);
	if (throughput != null && throughput < 20) reasons.push(`输出速度只有 ${rate}，读起来会逐字蹦。`);
	if (sample.streamed === false) reasons.push("响应是整块返回的，测不出逐字输出速度——首字延迟仍可信。");
	if (!reasons.length) {
		reasons.push(throughput == null
			? `首字 ${delay}、成功率 ${percent}，都在舒服的区间；输出速度这次没测到。`
			: `首字 ${delay}、输出 ${rate}、成功率 ${percent}，三项都在舒服的区间。`);
	}
	if (reliability < 0.8) return failed("不建议上生产", reasons);
	if (latency == null || latency >= 1800) return { headline: "能用，但是慢", level: "slow", reasons };
	if (reliability >= 0.95 && latency < 800 && throughput >= 20) {
		return { headline: "好用，可以放心用", level: "good", reasons };
	}
	return { headline: "能用，但不算快", level: "ok", reasons };
}

export function buildVerdict({ network, auth, sample, speed }) {
	if (!network.ok) return failed("连不上：网络这关就没过", ["先把网络/DNS/证书这层解决，Key 还没轮到检验。"]);
	if (!auth.ok && !auth.direct) {
		const issue = auth.diagnosis;
		return failed(issue?.title ?? "无法读取模型目录", [issue?.title ?? "鉴权失败。", issue?.hint].filter(Boolean));
	}
	if (sample?.ok) return performanceVerdict(speed, sample);
	const info = sample?.error ? sample.diagnosis : null;
	return failed(chatHeadline(sample, auth.direct, info),
		[info?.title ?? "连通性测试失败。", info?.hint, explainPhase(sample)].filter(Boolean));
}

function grade(value, thresholds, lowerIsBetter = false) {
	if (value === null) return "none";
	const band = thresholds.findIndex(bound => lowerIsBetter ? value < bound : value >= bound);
	return ["good", "fair", "slow"][band] ?? "bad";
}

export function metricsFor(speed) {
	const { totalMean, ttftAvg, ttftMedian, tpsAvg, tpsMedian, attempts, successes, successRate } = speed;
	return {
		totalMean, ttftMedian, ttftAvg, tpsMedian, tpsAvg, successRate, successes, attempts,
		ttftGrade: grade(ttftMedian, [500, 1200, 2500], true),
		tpsGrade: grade(tpsMedian, [45, 20, 8]),
		rateGrade: grade(successRate, [1, 0.95, 0.8]),
	};
}
