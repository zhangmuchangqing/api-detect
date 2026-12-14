# Verified provider registration

中文 | English below

## 使用

1. 选填模型 ID，或点击「获取可用模型」后搜索并确认。目录查询和临时搜索不会赋予添加资格。留空时由完整检测选择模型。点击「开始检测」。最终结论可用且真实对话成功时，结果操作区启用“添加到模型”。响应慢、无法测出逐字速度本身不会阻止添加。
2. 点击“添加到模型”，页面先向 Host 请求只读准备信息，按地址的 hostname 与端口建议一个尚未占用的 **Provider ID**，可以修改。仅当地址和协议精确匹配内置预设时预填显示名称；自定义地址的 **显示名称** 由用户填写。地址、宿主协议、实际验证的模型 ID、当前 profile 都来自同一次检测，只读展示。
3. 阅读凭据说明后“确认添加”。**检测本身不会保存 API Key。确认新建时由 DSH 保存 Key，追加模型时沿用已有凭据。** 普通配置只记录凭据引用。
4. 成功后清空 Key 和候选，保留已验证模型、地址与结果。保存和模型目录核对成功后，点击 **前往模型设置** 查看提供商，并在模型选择器中自行选择模型。插件不修改默认模型，也不切换已有会话。若宿主没有 `settingsNavigation` 能力，则显示侧栏 **设置 → 模型** 的文字指引。

Provider ID 沿用宿主自定义提供商的格式：小写字母开头，字母或数字组成的段之间可用单个短横线连接，例如 `company-gateway`。长度不设插件额外上限，与宿主 schema 一致；名称在失焦和提交时去除首尾空白，显示名称允许中文，宿主未限制长度。建议 ID 合并检查已有、内置和部署方的占用，冲突时建议首个可用后缀；建议不会预留 ID，确认保存仍重新检查唯一性，拒绝覆盖已存在的提供商。

名称草稿仅保留在当前面板内存中，按 profile、完整规范化 API 地址（含路径）和协议区分。同一连接更换模型后，手动填写的名称仍可带入；异步建议不会覆盖用户编辑。更换 Key 会清空名称草稿，切换 profile 后不会复用另一档案的名称。草稿、快照 token 和 Key 都不写入页面持久化存储。没有 `prepare` 能力的旧宿主仍可手填两个名称；准备失败可重试，未确认不会写配置或凭据。

没有安全候选时创建独立提供商。已有可编辑自定义服务商的完整规范化地址、协议、鉴权方式和 Host 内解析凭据都一致时，准备接口返回追加候选；一个候选直接确认，多个候选需选择。只支持目录中 `declared:true`、具有非空显式 `models` 数组且没有未证明请求差异的路由；内置目录、缺省或空模型数组、部署管理和含额外请求配置的路线不自动追加。

追加请求为 `{ "action": "append", "token": "<成功检测快照>", "operationId": "<唯一操作ID>", "providerId": "<候选ID>" }`，不传显示名称或连接字段。Host 在配置锁内再次核验，只向原数组末尾追加 `{ id: 实际测通模型 }`，保留名称、已有模型全部属性、其他服务商和凭据引用，不调用凭据 `set/unset`。已有该模型时返回 `already-present`，不写配置。准备和保存均不返回凭据值、引用或指纹。

DSH 0.2.2-rc.5 的配置编辑回调为同步操作，凭据读取为异步操作。等待配置锁时若收到目标凭据的更新通知，会在提交前拒绝追加。缺少事件监听能力的宿主只提供新建。写入后才发现凭据不匹配时，返回 `unknown / provider-changed`，请先检查设置，避免误删其他操作的模型。

## 独立获取目录

`POST /api/dsh-api-detect/models` 使用 `base`、`api`、`key`、`proxy`、`insecure`、`timeout`。成功返回 `models: [{id, displayName}]`、`count`、`truncated` 和 `elapsedMs`，错误返回 `code`、`status` 和 `canRetry`。目录仅保存在当前面板内存。更换服务商、地址、Key、协议、代理或证书校验设置会清空候选。只有完整检测首次目录请求明确返回 404 或 405 且有手填 ID 时，客户端才提示可能产生费用。用户确认后重新检测，仍需真实对话通过和有效宿主快照。

## 只读准备接口

沿用 `POST /api/dsh-api-detect/registration`，请求为 `{ "action": "prepare", "token": "<成功检测快照>" }`。Host 返回 `mode: "create-provider" | "append-provider" | "already-present"`、只读 `snapshot`（profile/baseURL/protocol/modelId）、`suggested`、`requiredFields` 和 `expiresAt`；追加模式另含脱敏 `candidates`（ID、显示名称、模型是否已存在）。工作台在 prepare 中发送 `includeModelIds: true`，此时匹配候选另含 `modelIds` 用于只读预览。显示名称由前端精确匹配预设，Host 不猜测品牌。prepare 可重复调用，不消费快照、不预留 ID、不写配置或凭据；追加匹配会在 Host 内读取并比较现有凭据，但不返回值或指纹。客户端连接或名称字段不能替代 Host 快照。新建仍用原有 `create` 动作，追加使用独立 `append` 动作。

## 兼容范围

本实现核查的是 Desktop 安装版 DSH **0.2.2-rc.5** 的源码契约；不是对所有更高版本的无条件保证。基础体检保持原有版本范围，新增保存功能采用能力检查。缺少连接认证、活动 profile、配置编辑器、可编辑的 pi-ai 配置条目、凭据服务或模型目录 API 时，显示不支持，基础体检和报告继续可用。配置条目的 ID 可以不同，适配层通过实际插件类型发现它，不硬编码 profile、entry ID 或配置/凭据文件路径。

「前往模型设置」按钮依赖宿主可选能力 `settingsNavigation.openSection(sectionId)`。宿主未提供该能力时（当前发布版本即如此），卡片显示只读文字指引「请从侧栏打开 设置 → 模型」，保存与体检都不受影响；接入方式为可选注入，无需宿主改动即可运行。

| 检测 | 保存 | 等价条件 |
|---|---|---|
| `openai` | `openai-completions` | 本次真实使用 Bearer；保留完整规范化路径前缀 |
| `anthropic` | `anthropic-messages` | 本次使用 `x-api-key`，地址以 `/v1` 结尾；排除宿主会识别成 OAuth 的 key |
| `gemini` | 阻止一键保存 | 宿主支持 `google-generative-ai`，但当前体检鉴权与宿主推理的 `x-goog-api-key` 不能对任意网关证明等价，不做错误兜底 |

Anthropic 体检请求为 `{base}/messages`，宿主 SDK 请求为 `{root}/v1/messages`，因此仅在检测地址末尾恰好为 `/v1` 时，宿主配置去掉该最后一段。前面的路径全部保留：检测 `https://example.test/gateway/v1/messages` 与保存后的 SDK 请求必须命中同一地址。确认区展示检测使用的规范化地址。没有该后缀的特殊网关不会被猜测转换。

本次使用代理、跳过 TLS 验证、无法等价表达的鉴权或协议时，显示具体原因并阻止保存，不能静默丢弃条件。文本测试只登记一个真实验证模型，不推断图片、工具、推理档位或容量，宿主使用自己的合法默认值。

新增写入遵守原生设置 HTTP 调用的 **owner-only** 权限边界：通过 `connection.admit(request)` 取得实际 peer，只有未失效的 owner 能写。配对设备可按原规则运行体检，不因此获得设置写权限。

## 快照、重复操作与恢复

- Host 使用不可预测的短期 token 关联规范化请求、原始内存 Key、真实选中模型、实际鉴权方式和可信 profile。新建请求只发送 token、操作 ID 和两个名称，追加只发送 token、操作 ID 和目标 ID；不会从编辑后的表单或打码报告取 Key。
- 参数改动（包括改回）、清空、重新检测、取消、profile 变化使未提交结果失效；仅修改两个名称无需重测。前置名称冲突、非法 ID 或空名称没有写入，修正后可直接重试；旧操作回执仍幂等。快照有效期 15 分钟，未消费 Key 到期自动清理（清理任务每分钟运行），最多持有 64 份。
- 确认前取消不写配置/凭据。提交期间禁止重复提交和确认区域关闭；切换面板可能卸载组件，操作身份仅留在模块内存中，回来时可查询。**已提交后关闭不是撤销。** 刷新整个页面会丢失浏览器内存身份，需先到设置检查结果，再运行新检测；同 ID 仍不会被覆盖或创建第二份。
- Host 配置编辑在宿主 profile 锁内检查唯一性并派生最新配置；保留其他 provider、其他配置字段和默认值。浏览器双击及同操作重试只执行一次；跨标签页同 ID 最多一条。追加在锁内重新匹配目标，两个标签页同时追加同一模型只保留一条，不同模型按最新数组合并，不丢失邻近模型。
- 保存响应丢失或状态不明时，只查询原操作，不能盲目再创建。新建恢复时核对本操作独占凭据引用、协议、地址与单模型记录。追加恢复时核对原凭据引用和当前凭据、协议、地址、目标模型及目录，不能将同名旧提供商误认成本操作。
- 凭据失败、配置失败和目录失败分别显示。保存成功但目录核对失败显示“已保存，刷新失败”，按钮仅重试目录核对，不重复创建或再次保存 Key。目录检查不额外调用推理 API。
- 凭据与配置不是跨服务事务。公开接口无法在“检查全部引用”到“删除凭据”之间维持共同锁，因此本实现**不自动删除已尝试写入的凭据**。确定失败仍区分 `credential-failed` / `config-failed`，并通过 `credentialRetained:true` 提示本操作专用资源可能留存；其他提供商或共享凭据始终不删除。状态不明时先查询；确定失败可重新检测后重试，孤立资源需由宿主管理员经凭据服务核查。当前没有自动孤立资源回收或跨重启操作恢复；这些是明确限制。
- 报告流会脱敏提供商可能回显的原始 Key 及 URL 编码形式，保存响应与错误不返回原始异常。Key 不进入浏览器持久化存储。

## 验证与演示

运行 `npm test` 会依次执行六个套件：检测、客户端、路由、注册快照、注册客户端和宿主适配。全部测试使用合成凭据与本地 mock API，不调用付费 API、不修改真实 profile。实际执行记录、独立审查和未覆盖项会随 PR 材料提供。

隔离安装验收使用 DSH 0.2.2-rc.5、Chrome、本地模拟 API 和合成凭据。先创建一个提供商，再对相同连接检测另一个模型，确认追加，重复检测已存在的模型，刷新页面后在「设置 → 模型」展开自定义设置并在模型选择器手动选择。应保留原模型与凭据引用，重复添加不写入。在明暗两种主题检查 320、390、768、1024、1440 px，在窄屏用 Tab 和 Enter 追加。自动化单元测试不覆盖真实布局。

「前往模型设置」依赖宿主可选能力 `settingsNavigation.openSection('models')`，通过可选注入接入；宿主未提供该能力时（当前发布版本即如此）显示“设置 → 模型”文字指引，保存与体检/检测都不受影响。

## English

Run the complete check and select **Add to models**. A read-only `prepare` request suggests a free hostname/port-based **Provider ID**; edit it as needed. A **display name** is prefilled only for an exact preset endpoint/protocol match; enter your own name for custom endpoints, then confirm. The normalized endpoint, protocol, original credential, selected model and active profile are captured from that exact check. A successful chat sample and the existing final usability verdict are required; slow timing or a missing speed measurement is not an additional failure.

Edited names remain only in the current panel's memory, scoped to profile, full normalized endpoint (including path), and protocol. Changing only the model keeps this connection's draft; changing the Key clears drafts. Suggestions never overwrite edited names. Hosts without `prepare` allow manual names. Preparation neither reserves an ID nor consumes a snapshot or changes configuration. Exact append matching resolves the existing credential only inside the Host and never returns its value, reference or fingerprint.

A separate `append` action accepts only the snapshot token, operation ID and candidate ID. Candidates must be declared editable custom routes with a non-empty explicit `models` array, exact full endpoint/protocol/authentication/credential equivalence, and no unproven request-affecting fields. Multiple candidates require selection. The Host revalidates in the configuration lock and appends only `{ id: verifiedModel }`, preserving every existing model attribute, neighbor and credential reference without `set` or `unset`. An existing model returns `already-present` without a write; concurrent duplicate appends leave one entry.

The Host checks the credential before editing and after committing. A reference update reported while waiting for the configuration lock cancels the append. Without event support only creation is available. A mismatch first detected after the write returns `unknown / provider-changed`. Inspect Settings before retrying.

Checking alone never stores the key. Creation stores it through the DSH credential service. Appending reuses the existing credential, and ordinary provider configuration holds only a credential reference. Keys are not written to browser persistent storage, reports, save responses or logs. The registration handler authenticates the actual connection and accepts only the same owner role allowed by native settings writes.

The inspected host is DSH Desktop **0.2.2-rc.5**. Registration requires its connection admission, profile context, configuration editor, editable pi-ai entry, credentials and model directory APIs. Capability detection preserves check-only behavior on older or incomplete hosts. OpenAI Chat Completions with Bearer auth is supported. Anthropic Messages with `x-api-key` is supported only when the verified base ends in `/v1`; the host SDK appends `/v1/messages`, so the stored root omits exactly that final version segment and preserves preceding prefixes. OAuth-like keys that change the SDK auth carrier are rejected. Gemini registration is blocked because the probe's authentication cannot yet be proven equivalent to the host's `x-goog-api-key` inference carrier for arbitrary gateways. Proxy, insecure TLS or other non-equivalent authentication also blocks registration with an explanation.

IDs use the host's lowercase hyphen-separated identifier grammar without an extra plugin length cap, matching the Host schema; names are trimmed on blur and submit, and the Host sets no display-name length limit. Existing, built-in and deployment IDs are refused, never overwritten or renamed automatically. One operation adds only the actually tested model, never all discovered candidates or inferred capabilities. No selected/default model or existing session is changed.

Every probe parameter change, cancellation, rerun or profile switch invalidates an unused snapshot, even if a value is changed back. Names alone may be edited without testing again; pre-write name validation or conflict failures keep that snapshot usable for correction while old operation receipts remain idempotent. Unused snapshots expire after 15 minutes and keys are cleared by the next minute's cleanup. After submission, closing a view is not cancellation. Lost create/append responses trigger status reconciliation of the same operation; catalog failures retry only catalog verification. A full browser reload loses in-memory recovery identity: inspect Settings → Models before testing again. Credential/config persistence is not one atomic service transaction. The implementation never automatically deletes a credential after attempting a write: public APIs cannot keep reference inspection and deletion under one shared lock. Definite failures retain their credential/config stage code and may report `credentialRetained:true`; administrators must inspect orphaned resources through the Host credential service. Automatic orphan cleanup and operation recovery across Host restarts are not implemented.

Use `npm test` for all six suites covering the probe, Client, routes, registration snapshots, registration UI, and Host integration. For installed-UI verification, use an isolated Host and a local mock API. Create a provider, append a second verified model with the keyboard, check duplicate handling, reload, and confirm both models in Settings and the model picker. Check light and dark layouts at 320–1440 px.

**Open model settings** uses the optional Host capability `settingsNavigation.openSection('models')`, injected only when present, so it never replaces or occupies the Host launcher. Hosts without that capability — every current release — show the read-only **Settings → Models** instruction instead, and saving plus checking are unaffected.
