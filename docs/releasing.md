# 发布维护指南

用户安装与升级请看 [README](../README.md#安装)。维护者从仓库根目录执行下列操作。示例使用 `v1.2.2`，发布下一版时将命令中的版本一起替换。已发布的版本和标签保持不变。

## 1. 确认发布环境

- npm 包 `dsh-api-detect` 的 Trusted Publisher 绑定 GitHub Actions、仓库 `zhangmuchangqing/api-detect`、工作流文件 `publish.yml` 和环境 `npm-production`。允许直接发布。npm 默认附带暂存发布权限，无需授权管理 dist-tag。
- [npm 可信发布规则](https://docs.npmjs.com/trusted-publishers/)要求新配置在创建后两天内首次成功发布。过期后需由维护者删除过期配置、重建并在期限内完成首发。重跑已发布的同一版本会跳过 npm 发布，无法完成首次验证。
- GitHub 环境 `npm-production` 允许标签 `v*.*.*` 及用于手动恢复的分支 `main`。通配符只限制来源，工作流和版本脚本进一步检查正式版本格式。常规 `main` 推送只触发 CI。
- [发布工作流](https://github.com/zhangmuchangqing/api-detect/blob/main/.github/workflows/publish.yml) 的验证任务只有仓库读取权限。发布任务使用 GitHub 托管的 Ubuntu、Node 24、`id-token: write` 和 `contents: write`，通过 OIDC 发布并附带来源证明。无需在仓库保存长期 npm Token。

## 2. 本地验收

按 SemVer 选择版本。兼容修复与文档维护升补丁版，兼容功能升次版本，破坏性变更升主版本。同步 `package.json` 版本与 `CHANGELOG.md` 中的 `## [1.2.2]` 标题，正式发布前将“待发布”替换为发布日期。只发布三段数字的正式版到 `latest`，不使用预发布后缀或构建元数据。

```bash
npm test
node tests/run_release_check_tests.mjs
bash tests/run_publish_tests.sh
npm run check:providers
npm run check:release -- --tag v1.2.2
npm run check:package
npm pack --offline --ignore-scripts
```

`npm test` 包含六个行为套件。标签测试覆盖分支、PR、显式参数和标签事件。Bash 测试从工作流提取发布步骤，使用本地模拟的 npm 命令验证发布、恢复和失败分支，可在 Linux 或 Git Bash 中运行。上述命令不会推送或发布。

核对归档中的清单、入口、语言包、README 和更新日志。确保运行模块都在提交中，测试、个人配置和 `.dsh/` 未进入发布包。当前截图清单为空，避免发布包含真实服务商信息的旧图。升级演练使用隔离 profile 和上一版 npm 包。

## 3. 触发正式发布

先提交并推送已验收的改动到 `main`，确认该提交的 CI 通过。在干净的 `main` 检出中核对 `HEAD` 与远端一致，且本地和远端都没有目标标签。**推送标签会公开发布。**

```bash
git rev-parse HEAD
git ls-remote origin refs/heads/main refs/tags/v1.2.2
git tag -a v1.2.2 -m "API 检测 v1.2.2"
git push origin refs/tags/v1.2.2
gh run list --workflow publish.yml --limit 3
```

`v*` 标签推送会触发工作流。验证任务从远端读取原始标签对象，拒绝轻量标签，确认目标提交与推送事件一致且已进入 `main`。随后检出该提交，执行测试、版本检查与包检查，只构建一次。历史版本 `v1.1.1` 跳过发布任务。

## 4. 验证 npm 和 GitHub Release

```bash
npm view dsh-api-detect@1.2.2 version dist.integrity dist.attestations --json --registry=https://registry.npmjs.org/
npm view dsh-api-detect dist-tags --registry=https://registry.npmjs.org/
gh release view v1.2.2 --json url,tagName,assets
```

核对 `latest`、来源证明、标签和构建归档的 SHA-512。下载 npm 的 tarball 和 GitHub Release 的 `.tgz`，确认字节一致，并在 Release 下载目录用 `sha256sum -c SHA256SUMS.txt` 校验。用隔离的 npm 安装检查上一版能发现目标版本，在 DSH 确认更新后重新加载，核对版本、启用状态和更新列表。

在 GitHub Actions 中打开对应标签的 Publish 运行记录，查看发布任务的 `Publish or safely resume npm publication` 步骤。核对摘要成功后，日志会显示实际重试次数。次数为 0 表示首次复查成功。次数大于 0 时，核对前面的 `E404` 等待记录，并确认同一次运行没有重复上传。验证任务中的离线延迟测试与 npm 实际同步情况分开记录。

## 5. 失败恢复

| 观察结果 | 处理方式 |
|---|---|
| 发布前首次查询返回 `E404` | 工作流会尝试发布一次。手动运行前先确认包名、版本、环境和授权。 |
| 发布或恢复时，摘要复查返回 `E404` | 每隔 30 秒重查一次 `dist.integrity`，最多重试 10 次，累计等待 5 分钟，另计请求耗时。重试期间不会再次执行 `npm publish`。摘要一致后才继续创建或修复 GitHub Release。 |
| 复查超时 | 工作流停止。按第 4 节查询官方 npm，确认该版本已可见且摘要与构建归档一致后，再重跑失败任务。若仍查不到版本，先核对发布日志和软件源状态。 |
| 同版本已经存在且 integrity 相同 | 跳过 `npm publish`，再次核对摘要后创建 Release 或替换同名附件。 |
| 同版本归档不同 | 工作流停止。检查标签和构建环境，内容确需修改时发布新补丁版。 |
| 软件源不可用、权限失败或发布后摘要不符 | 检查运行日志、npm 实际状态和可信配置，解决原因后再决定是否重试。 |

优先重跑失败的工作流。若要用 `main` 上修正后的工作流恢复已有注释标签，可在确认发布范围后执行以下命令。它仍会检出标签提交，npm 缺少该版本时可能真正发布。

```bash
gh workflow run publish.yml --ref main -f tag=v1.2.2
```

不要移动已发布的标签或覆盖 npm 版本。需要回退时先备份 profile，在隔离环境验证指定版本重装。DSH 的常规更新只接受更高版本，Git 和本地链接用户按原来源维护。
