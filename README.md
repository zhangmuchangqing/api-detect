# API 检测（DeepSeek Harness 插件）

在 DeepSeek Harness 里查看服务商提供的模型，测试真实对话、首字延迟、输出速度和成功率。检测通过后，可以将模型添加到 DSH。

**快速安装**　在 DSH 的「插件」页添加 npm 包 [`dsh-api-detect`](https://www.npmjs.com/package/dsh-api-detect)，启用后从左侧栏打开「API 检测」。

[安装与升级](#安装) · [使用方法](#怎么用) · [更新日志](CHANGELOG.md) · [离线包与校验文件](https://github.com/zhangmuchangqing/api-detect/releases/latest) · [发布维护指南](docs/releasing.md)

![图标](icon.svg)

<details>
<summary><b>English summary</b></summary>

Paste an API base URL and an API key, get a verdict in about 30 seconds: does it
work, is it fast, how fast, how reliable.

- **Time to first token**, **mean response time**, **output speed (chars/s)** and **success rate** across N runs.
- **Four-layer diagnosis** — network (DNS / TCP / TLS / certificate expiry) → key and
  model → real streaming conversation → repeated timing runs.
- **Evidence-based failure attribution.** Every failure states which step it stalled
  at and how many bytes actually left your machine, so "nothing happened" stops
  meaning "the vendor is down".
- **37 provider presets** (OpenAI-compatible, Anthropic-native and Gemini-native),
  plus a custom entry for anything else.
- Model IDs are **never hardcoded** — the plugin asks the endpoint's own `/models`
  and offers what that server actually serves.
- Runs entirely on your machine. Checking alone does not store your key.
- After a complete successful check, **Add to models** suggests an available Provider ID
  and fills a name only for an exact preset match. Custom names remain editable and
  are kept for the current connection in memory. A verified model can also append to
  an exactly matching editable provider without replacing its key or existing models.
  Confirmation never changes your selection or defaults.
- **Check for updates** shows the installed version. For npm installations, it also
  shows the newest compatible stable update returned by DSH. Confirm installation
  in the DSH plugin manager. Local and Git installs use their original source.

Six automated test suites cover the probe engine, Client, routes, registration, and Host integration.
MIT licensed. Check-only mode retains DeepSeek Harness ≥ 0.2.0-rc.2 compatibility;
registration is capability-gated against the inspected 0.2.2-rc.5 host APIs.
See [registration usage and compatibility](docs/verified-provider.md).

</details>

---

## 它给你什么

一句话结论，比如：

> **能用，而且很快** — 首字 0.42 秒，出字 68 字/秒，连测 5 次全成。

再加上四个数字：

| 数字 | 说的是什么 | 怎么看 |
|---|---|---|
| **首字延迟** | 你按下回车到第一个字出现要多久 | 越低越好。<0.5 秒几乎不用等，超过 2 秒会明显不耐烦 |
| **平均响应时间** | 成功测速请求从发出到结束的平均耗时 | 无有效样本时显示「—」 |
| **输出速度** | 模型每秒吐多少字 | 越高越顺。<8 就是一个字一个字蹦，>45 基本像看现成文字 |
| **成功率** | 连着测这么多次，成了几次 | 低于 80% 建议别上生产 |

**四项要一起看。** 首字很快但成功率只有 6 成，说明线路在抖——这种比稳定地慢两秒更难受。

## 它查四层，出错时告诉你是哪一层坏了

1. **网络** — 域名解析、端口连通、TLS 握手、证书还剩几天
2. **Key 和模型** — Key 有没有效；没指定模型时自动从对方列表里挑一个能对话的
3. **能不能真的说话** — 走完整流式，把模型输出的字直接显示给你
4. **快不快稳不稳** — 连续测 N 次，出首字延迟、速度、成功率

出错时不会丢一句 `HTTP 401` 就完事，而是直接翻译成人话：

| 你填错了 | 面板会告诉你 |
|---|---|
| Key 过期或打错 | Key 无效或没权限 |
| Key 有效但欠费 | 命中限流或额度用尽 |
| 地址路径不对 | 如实报出**实际请求的是哪个路径**，你自己和文档对一下 |
| 域名不存在 | 域名解析不了，检查拼写或 DNS |
| 被内容风控拦了 | 请求成功但正文是空的，可能是账号被风控 |

### 它会明确告诉你：请求到底发出去了没有

「没反应」有两种完全相反的情况，混在一起就会变成瞎猜。所以每一次失败都会标出**卡在第几步**，并且报出**实际写出去多少字节**：

| 卡在 | 发生了什么 | 接下来怎么办 |
|---|---|---|
| 第一步 · 连接 | TCP 都没建起来，**一个字节都没发出去** | 查网络、防火墙、域名端口 |
| 第二步 · TLS | TCP 通了但加密握手失败，请求没送出 | 看证书，或勾「忽略证书错误」试试 |
| 第三步 · 写入 | 连接活着，但请求写不进去 | 换网络（手机热点）或填代理 |
| 第四步 · 等回话 | **请求正文已经写出去了**，对方连 HTTP 状态行都没回 | 填代理、调大超时，或等上游 |
| 对端断连 | **请求写出去了**，对端一个字节都没给就关连接 | 被网关拦了、Key 被封、或线路不对 |
| 等不到正文 | 状态 200，但一个 token 都没等到 | 上游排队或卡死，隔几十秒重试 |

这张表不是装饰。以前只要出现「没回应」，面板一律显示成「调不动模型」——那是在替服务商下结论，而工具当时真正知道的只有「我自己这次请求卡住了」。现在结论会跟着证据走。

---

## 安装

需要 DeepSeek Harness ≥ `0.2.0-rc.2` 和 Node.js ≥ 20。检查更新还需要宿主提供插件版本查询功能。真实对话和测速可能产生费用。

### 使用 npm 包安装（推荐）

1. 打开 DSH 的「插件」页，选择添加已有插件，输入下面的包名。

   ```text
   dsh-api-detect
   ```

2. 核对包名和来源，确认安装并启用「API 检测」。如果 DSH 提示重启，请完全退出后重新打开。
3. 在左侧栏打开「API 检测」，点击顶部的 **检查更新** 查看已安装版本。安装和检查更新都不需要填写模型 API Key。

### 升级已安装的 npm 版本

如果你通过 npm 安装了 v1.2.0 或更新版本，可以直接在 DSH 中更新，无需先卸载。

1. 在工作台点击 **检查更新**。例如，你安装的是 v1.2.1，且软件源已同步、宿主兼容时，会显示「当前版本 v1.2.1 · 可更新至 v1.2.2」。若已有更新的兼容稳定版，工作台会优先显示它。
2. 点击 **前往更新**，在 DSH 插件详情页选择目标版本并确认安装。仅检查或打开详情不会安装更新。
3. 按 DSH 提示重新加载或重启。再次打开工作台，点击 **检查更新**，核对当前版本。如果更新到 v1.2.2 或更高，可在工作台标题栏找到 **Star on GitHub**。

### 没有看到预期的更新

如果 [npm](https://www.npmjs.com/package/dsh-api-detect) 已显示新版，先在插件详情确认安装来源和当前版本。镜像同步可能有延迟，稍后再查。

- **npm 安装**时，工作台通过 DSH 查询软件源，显示返回列表中比当前版本更新的最高兼容稳定版，跳过预发布版、已弃用版本和无效插件包。点击 **前往更新** 可打开 DSH 插件详情页，由你选择版本并确认安装。
- **未找到兼容的稳定版** 表示本次返回的列表里没有合适的更新。若列表被截断，可到插件详情页核对。只有软件源明确返回空列表且没有省略版本时，工作台才显示「已是最新版本」。
- **本地或 Git 安装**时，请通过原安装来源维护版本。工作台不会向 npm 发起版本查询。
- 如果软件源连接失败或检查超时，点击 **检查更新** 即可重试。若宿主未提供相关能力，请在 DSH 的「插件」中手动打开「API 检测」。

### 从 GitHub Release 安装本地包

从[正式发布页](https://github.com/zhangmuchangqing/api-detect/releases)下载所选版本的 `.tgz` 和同一发布页的 `SHA256SUMS.txt`。例如，下载 v1.2.2 后，在下载目录中用 PowerShell 执行 `Get-FileHash .\dsh-api-detect-1.2.2.tgz -Algorithm SHA256`，或在 Linux 上执行 `sha256sum -c SHA256SUMS.txt`。核对摘要一致后解压，在 DSH 的「插件」页添加包含 `package.json` 的 `package` 目录。保留该目录以供本地加载。

### GitHub 仓库安装

也可将 [GitHub 仓库](https://github.com/zhangmuchangqing/api-detect)作为插件来源。Git 或本地链接安装适合开发和手动维护，更新方式取决于所用来源，不保证提供 npm 版本列表。

### Windows 源码安装（从仓库下载，npm 包不含脚本）

1. 双击 **`安装.bat`**（或先双击 `自检.bat` 跑一遍自检）。
2. 等它显示「Installed」。
3. **把 DeepSeek Harness 完全关掉，再重新打开。**
4. 左侧栏多出一个 **「API 检测」**，点进去。

卸载：双击 `卸载.bat`，再重启一次 Harness。

> 安装脚本会自动寻找 DeepSeek Harness 的安装位置。如果它装在非常规目录，先设置 `DSH_CLI` 环境变量。

### 开发者本地链接安装

```bash
git clone https://github.com/zhangmuchangqing/api-detect.git
dsh plugin --profile desktop add link:"<克隆到的目录>/api-detect"
```

`.bat` 只在 Windows 上用得。macOS / Linux 可将绝对目录传给 `dsh plugin --profile desktop add link:<目录>`。链接安装用于开发，不具备 npm 版本列表检查；修改源码后按宿主要求重新加载或重启。

### 从旧安装迁移

通过 GitHub 地址或本地目录安装的用户，需要自行切换到 npm 包，才可使用 npm 版本检查。迁移前备份 DSH profile，并记录当前插件来源。先在隔离 profile 验证移除旧插件后，服务商、已添加模型、默认模型及凭据是否保留；本项目不会主动删除宿主保存的服务商或凭据，但迁移保留行为尚未在所有 profile 类型中验证。

确认备份可用后，在目标 profile 中移除旧来源，按上面的 npm 步骤重装，再核对模型、默认选择和插件版本。

---

## 怎么用

1. **服务商** — 下拉里选你用的那家，地址会自动填好（37 个预设，覆盖 OpenAI 兼容、
   Anthropic 原生、Gemini 原生和本地 Ollama/LM Studio；没有就选「自定义」自己填）
2. **API 地址** — 对方给你的网址。**只填域名也行**，后面自动补 `/v1`；已经带路径的按原样使用
3. **API Key** — 粘贴进来
4. **模型名称（Model ID）** 可以直接输入，留空自动选择，或点「获取可用模型」后搜索。方向键移动，Enter 确认，Esc 放弃搜索。自定义别名可点「使用输入值」。刷新失败时可继续使用同一连接上次成功获取的目录。
5. 点 **开始检测**。仅当目录明确不受支持且已填模型 ID，才可确认费用提示并直接测试对话。真实对话和测速可能产生费用。

「获取可用模型」只访问模型目录，不触发对话、测速、保存或添加资格。目录默认超时 20 秒，最多 10 页、4 MiB、5000 个候选。出现截断提示时可手填。输入地址或 Key 不会自动请求目录。点击地址旁的信息图标可核对实际请求目标。

「清空结果」保留配置和有效目录。「重置」还会清除输入、候选和高级偏好，两者都使未提交的添加资格失效，保留主题与已保存模型。保存结果未知时请先查询状态，刷新失败只重试刷新。

出来的结果可以直接点 **「复制报告」** 发给别人。

完整体检通过后，点同组的 **「添加到模型」**，系统会建议一个可用的 **Provider ID**
（如 `company-gateway`）；地址和协议精确匹配预设时还会带入显示名称，自定义地址由你填写名称。
当前连接已手动填过的名称会保留，两个字段都能修改，核对只读摘要后确认。
地址、Key、宿主协议和模型 ID 全部取自同一次真实检测；自动选模型时保存实际选中的那个。
名称草稿仅保留当前面板内存，按 profile、完整地址和协议区分，更换 Key 后清空。
已有可编辑服务商的完整地址、协议、鉴权和凭据都一致时，可选择把新测通模型追加进去；多个候选需先选择。
追加不修改名称、已有模型或 Key；模型已存在时只提示“已在模型中”，不重复写入。添加后自行在模型选择器选择，不自动切换模型或修改默认值。

**检测本身不会保存 API Key。确认新建时由 DSH 保存 Key，追加模型时沿用已有凭据。**
新增保存能力核查于 DSH `0.2.2-rc.5`，通过能力检查启用；代理、特殊 TLS、鉴权或协议
不能等价配置时明确阻止，旧宿主仍可运行原体检。详见[用法、兼容与恢复说明](docs/verified-provider.md)。

> **为什么预设里没有模型名？** 因为同一个模型在不同厂商的 ID 完全不同
> （NVIDIA 的 `deepseek-ai/deepseek-v4.1-flash`、Cloudflare 的
> `@cf/deepseek/deepseek-v4.1-flash`、深度求索官方的 `deepseek-chat` 是同一个东西），
> 中转站还会再改一次名，而且模型随时下架。过期的提示看起来很权威，却会直接把人
> 送进 400 错误。**该地址自己的 `/models` 响应是唯一不会腐烂的来源。**

### 关于 Key 的安全

- 仅检测不写入 Key；短期内存快照用于同次检测后的明确确认，未提交快照会过期清理
- 只有点击“确认添加”后，Key 才交给宿主凭据存储；普通提供商配置仅记录引用
- 报告里 Key 已打码；流中的提供商错误及 URL 编码回显也会脱敏
- 地址、模型、Key 不进入浏览器持久化存储；部分高级偏好按原机制记住
- 检测只访问用户填写的服务商，新增保存和目录核对不会额外发起真实推理请求

### 需要走网络代理？

展开 **「高级设置」**，在「代理地址」填 `http://127.0.0.1:7890`（换成你自己用的端口）。留空就是直连。

---

## 支持哪些接口

| 协议 | 说明 |
|---|---|
| **OpenAI 兼容** | 几乎所有中转站、国内厂商都走这个，默认就是这个 |
| **Anthropic 原生** | DeepSeek / Claude 的 `/messages` 接口 |
| **Google Gemini 原生** | 优先使用 x-goog-api-key，兼容旧式 query 鉴权 |

**37 个服务商预设**，涵盖阿里云百炼、百川、硅基流动、火山引擎、阶跃星辰、魔搭、
MiniMax、商汤、讯飞星火、月之暗面、智谱，以及 Anthropic、Baseten、Cerebras、
Chutes、Cloudflare Workers AI、DeepInfra、DeepSeek、Featherless、Fireworks、
Gemini、Groq、Hyperbolic、Mistral、Nebius、NVIDIA NIM、Novita、OpenAI、
OpenRouter、Perplexity、SambaNova、Together、xAI，以及本地 Ollama / LM Studio /
llama.cpp·one-api。

完整列表随时可以自己打印：

```bash
node tests/check_providers.mjs           # 打印全部预设 + 结构校验
node tests/check_providers.mjs --online  # 再逐个探测地址是否还活着
# 抽检几家（不必一次全打，避免对网关造成突发流量）：
node tests/check_providers.mjs --online --only=xfeng,deepseek,nvidia
```

---

## 开发者信息

```
dsh-api-detect/
├─ lib/                宿主端探测逻辑、客户端和登记模块
├─ locale/             插件管理器中文/英文展示元数据
├─ docs/               功能兼容及发布维护文档
├─ scripts/            安装包与版本一致性检查
├─ tests/              六个自动化测试套件及供应商结构检查
├─ .github/workflows/  CI 与正式标签发布工作流
├─ cordis.patch.yml    让插件出现在 Web 端插件名单里
├─ screenshots.json    当前为空；新版截图验收后再添加
└─ 安装.bat / 卸载.bat / 自检.bat
```

**跑测试（Node ≥ 20）：**

```bash
npm test                    # 六个自动化测试套件
npm run check:providers     # 供应商预设结构校验
npm run check:package       # npm 包文件清单与引用完整性
npm run check:release       # 当前版本与 CHANGELOG 标题一致性
```

无需 `npm install` —— 本插件零第三方依赖。

> ⚠️ **六个套件都要跑。** 改 `PRESETS` 只跑 `run_tests.js` 是抓不到问题的，
> 而曾经有一次因为正则没跟着改，19 条断言静默失效、套件照样报绿。
> 详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

### 设计上几个刻意的选择

**用裸 socket 而不是 `fetch`。** 首字延迟要的是每个数据块真实到达的时刻，`fetch`
的封装会把边界抹掉；顺带也躲开了宿主里 undici 全局分发的那个压缩头坑。代理支持
退化成 HTTP CONNECT 隧道。

**路由必须写文档相对路径（`api/...`，不带前导斜杠）。** Harness 用
`<base href="./">` 提供 GUI，写成 `/api/...` 会逃出部署前缀，请求根本到不了插件
（上游 issue #1707）。

**客户端不写 JSX。** 这个文件由浏览器直接执行，没有编译步骤，所以全程
`React.createElement`。

**只用 `react` 和 `react/jsx-runtime` 两个 require。** 这是宿主 `__ModuleLoader__`
唯一提供的东西。

**安全栅栏只有一份。** 探测路由要拿 Key 并向外拨任意 URL，所以必须 loopback-only：
socket 地址（`127/8`、`::1`、IPv4-mapped）+ Host 头 + `sec-fetch-site` / `Origin`
同源三重校验；`X-Forwarded-For` 一律不信。配对设备走 `remoteWebUiPairing` 单独放行。

**`state.cfg` 存的是打码副本。** 这个对象会原样回传浏览器并写进报告，明文 Key
不能留在里面——这是实际踩到过的坑。

**预设只存地址，不存模型名。** 厂商控制的字符串会腐烂，而我们自己编的字符串
同样会腐烂，两种都是给用户一个看起来很权威、实际把人送进 400 的答案。模型名
由该地址的 `/models` 决定；地址则用 `check_providers.mjs` 定期复核。

### 已知边界

- 诊断文案（报错解释、结论）是中文，界面上其余部分是中英双语。诊断文案只有
  宿主一份，避免两处维护漂移。
- 没有测 SSE 中途断流后的续传，也不支持流式中途改参数。
- HTTP/2 不支持（走 HTTP/1.1），对测速结果无影响。
- 预设里的 base URL 是**起点，不是保证**：厂商会不打招呼地换域名。
  `check_providers.mjs --online` 就是为此存在的。

---

## 参与贡献

欢迎提 Issue 和 PR。请先读 [CONTRIBUTING.md](CONTRIBUTING.md) —— 里面写清了
「六套件都要跑」和「不要给预设加模型名」这两条踩过坑才定下来的约定。

发现问题请用 [Bug 模板](.github/ISSUE_TEMPLATE/bug_report.yml)。
**请不要在 Issue 里贴任何真实的 API Key。**

安全问题请看 [SECURITY.md](SECURITY.md)，走私密上报，不要开公开 Issue。

## License 与致谢

[MIT](LICENSE)。本项目基于 [LFY-bot/dsh-api-probe](https://github.com/LFY-bot/dsh-api-probe)（MIT）改造而来：
新增「检测通过后一键登记模型」等能力并更名为 API 检测。原项目的版权与许可声明完整保留于
[LICENSE](LICENSE)，感谢原作者的优秀工作。
