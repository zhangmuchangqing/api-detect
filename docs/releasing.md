# 发布维护指南

本文件说明如何准备本地发布，以及后续稳定版本的自动发布流程。仅编写本地文件不会推送代码或发布版本。

## v1.2.0 本地验收

在仓库根目录运行 `npm run check:release -- --tag v1.2.0` 可以核对目标版本，不会创建标签。再运行 `npm run check:package` 和 `npm pack --offline --ignore-scripts`，得到 `dsh-api-detect-1.2.0.tgz`。解压后检查 `package/package.json` 的版本和中英文插件说明。测试脚本仅随源码提供。

**推送 `v1.2.0` 标签会触发自动发布流程。** 工作流只对 `v1.1.1` 跳过发布任务。若 npm 上还没有此包，先确认首次发布安排和包名归属，再配置下文的 Trusted Publishing。不要用推送标签的方式测试本地安装包。

## 发布门槛

创建正式标签前：

1. 将完成的发布提交合并到 `main`。
2. 更新 `package.json` 版本，并在 `CHANGELOG.md` 添加相同版本标题。
3. 运行 `npm test`、`npm run check:providers`、`npm run check:package` 和 `npm run check:release`。
4. 确认所有新增运行模块都已进入该提交，且 `.dsh/` 等本地数据没有被 Git 跟踪。
5. 核对 npm 实际打包清单。当前 `screenshots.json` 为空，因为仓库旧图包含真实服务商信息且界面已过时。只有使用隔离 profile、模拟服务和测试数据采集并审核新版截图后，才加入截图。
6. 从已在 `main` 上的提交创建 `v主版本.次版本.修订版本` 格式的带注释标签。

以下命令仅适用于原定的 `v1.1.1` 首次人工发布。应在对应版本的源码目录中执行，由账号持有人完成邮箱验证、启用双因素认证并检查归档后再发布。

```bash
npm pack
npm publish ./dsh-api-detect-1.1.1.tgz --access public --registry=https://registry.npmjs.org/
npm view dsh-api-detect@1.1.1 version dist.integrity --registry=https://registry.npmjs.org/
```

npm 账号持有人应直接在 npm 官方页面完成登录和账户设置。不要把密码、动态验证码、恢复码或 npm Token 放入仓库或对话。

## 后续自动发布

`v1.1.1` 之后的稳定版本标签会触发发布工作流。工作流会独立运行版本和包检查、六个测试套件及离线供应商检查，确认标签提交已经进入 `main`，再生成一份 npm 包并将该文件用于 npm 发布和 GitHub Release。

在 npm 包设置中配置 Trusted Publishing：

- Provider：GitHub Actions
- Owner：`zhangmuchangqing`
- Repository：`api-detect`
- Workflow 文件：`publish.yml`
- GitHub Environment：`npm-production`

还需在 GitHub 仓库建立同名 Environment，并限制它只用于正式版本标签。发布任务使用 Node 24、OIDC 身份和 `contents: write`；测试任务只有只读仓库权限。GitHub Secrets 中不需要长期 npm Token。

工作流会将 npm 已发布的 integrity 与本次构建的安装包校验值比较。若相同版本已经发布且字节完全一致，重跑可完成或修复 GitHub Release；若同版本内容不同，或 npm 无法访问，工作流会停止。npm 已发布版本不可覆盖，修复时必须提升补丁版本。

工作流会创建 GitHub Release，并附上相同的 `.tgz` 安装包和 `SHA256SUMS.txt`。若 npm 发布成功而 Release 步骤失败，只有在 npm 返回的 integrity 与原安装包完全一致时，重跑才是安全的。不要强制更新或重建已发布的 npm 版本。

## 版本管理

稳定版遵循 SemVer，并发布到 `latest`：

- Patch：兼容性修复和维护更新。
- Minor：向后兼容的新功能。
- Major：破坏性更新。

`package.json` 版本、Git 带注释标签及 `CHANGELOG.md` 版本标题必须一致。当前工作流不处理预发布标签；在确认受支持的 DSH 插件管理器如何展示和选择预发布版本前，不要启用 `beta` 或 `next`。

## 安装与迁移

新用户可以从 DSH「插件」页面安装 `dsh-api-detect`。npm 安装的插件可以列出比当前版本更新的已发布版本，并在用户确认后请求安装指定版本。DSH 不保证静默后台升级。

Git 地址或本地链接安装不会自动切换为 npm 版本列表。先在隔离 profile 测试迁移，并备份原 profile、记录插件来源；重装后核对服务商、模型、凭据、选择及主题偏好。凭据与模型定义由宿主管理，但本项目尚未在所有 profile 和卸载路径中实际验证迁移后保留情况。日常开发 profile 继续使用本地链接。

## 回退与恢复

已发布的 npm 版本不可覆盖。发现问题时发布新的补丁版本。临时回到较早版本需使用插件管理器支持的卸载和指定版本重装流程；DSH 的常规更新操作只接受比当前版本更新的版本。向用户建议回退前，先在隔离 profile 验证操作。
