# 测试网水龙头

[English](README.md) · [Fork 与同步](docs/fork.zh-CN.md) · [网络配置](docs/configuration.zh-CN.md) · [界面与品牌](docs/theming.zh-CN.md) · [部署指南](docs/deployment.zh-CN.md) · [安全检查](docs/security.zh-CN.md)

为一个或多个 Cosmos SDK、EVM、Ethermint 测试网提供原生代币领取服务。用户粘贴公开收款地址即可申请，无需连接钱包。服务端负责签名，SQLite 保存领取记录。

**Fork 后，日常只需维护两份公开的 JSON 文件。** 自己仓库的 `main` 跟随上游，`deploy` 用于部署。Railway 或 Docker 直接从源码构建，无需上游发布 Faucet 镜像。

![默认多网络领取页](docs/images/faucet.png)

[移动端预览](docs/images/mobile.png) · [单链自定义主题](docs/images/single-network.png) · [中文深色模式与公告](docs/images/localized.png)

## 本地试用

使用 Node.js 22.17+ 和 [package.json](package.json) 指定的 pnpm 版本。在没有私密环境文件的干净源码目录中运行以下命令。

```sh
pnpm install --frozen-lockfile
FAUCET_MODE=mock pnpm dev
```

打开 [localhost:3000](http://localhost:3000)，确认显示 **Demo mode**。未创建实例配置时，页面会加载示例网络。Mock 模式使用固定演示余额，在内存中模拟领取，跳过签名和人机验证。不要向演示地址充值。

真实模式从所选网络的 RPC 查询余额，服务端缓存 10 秒，页面默认每 60 秒更新，也支持手动刷新和窗口重新获得焦点时刷新。领取中断后，在同一标签页打开对应网络，页面会查询原请求的状态。只有查不到原记录且没有交易哈希时，才允许在 24 小时内手动重试原请求。页面不会自动重发。

## 1. Fork 和配置

在 GitHub 上点击 **Fork**。[公开仓库的 Fork 同样公开](https://docs.github.com/en/pull-requests/reference/forks)。先在自己的 Fork 中审查并启用 [Verify faucet](.github/workflows/verify.yml) 工作流。首次使用时，将以下命令中大写的所有者和仓库名替换成实际名称。

```sh
git clone --branch main https://github.com/FORK_OWNER/FORK_REPO.git my-faucet
cd my-faucet
git remote add upstream https://github.com/UPSTREAM_OWNER/UPSTREAM_REPO.git
git switch -c deploy
pnpm install --frozen-lockfile
pnpm config:init
```

`config:init` 只复制缺失的文件，已有配置会保留。请把 `*.example.json` 和默认素材留给上游维护。

| 在 `deploy` 上维护的文件 | 配置内容 |
| --- | --- |
| [config/chains.json](docs/configuration.zh-CN.md) | 参照[网络示例](config/chains.example.json)替换测试网，核对链 ID、RPC、地址格式、代币单位、手续费和确认数。已有网络的 `id` 请保持不变。 |
| [config/site.json](docs/theming.zh-CN.md) | 参照[界面示例](config/site.example.json)设置名称、链接、颜色、Logo 和网站图标。省略 `description` 时，副标题自动显示所选链的代币符号和网络名称。 |
| `public/branding/`（可选） | 用独立文件名新增素材，在配置中填写类似 `/branding/my-network.svg` 的路径。 |

在站点配置中设置 `language` 为 `zh-CN`、`colorMode` 为 `system` 即可使用中文并跟随系统主题。`announcement` 控制公告，`refresh.balanceSeconds` 控制刷新间隔。可在 `features` 中关闭 `rememberNetwork` 和 `showClaimCountdown`。

**上线前先算清两种预算。** 每条链的 `claim.dailyBudget`、`minimumReserve` 和 `lowBalanceThreshold` 都使用页面显示单位。`claim.dailyFeeBudget` 使用手续费币种的最小单位。两项预算分别按滚动 24 小时统计。已记录签名的失败交易仍按手续费上限计入。顶层 `protection` 单独控制请求频率、失败冷却、分链队列和监控间隔。

**不要把助记词、私钥等敏感值放入 Git、构建参数、截图或 AI 对话。** JSON 只填写环境变量名，真实值在受保护的运行环境中提供。参见[变量示例](.env.example)和[安全检查清单](docs/security.zh-CN.md)。

## 2. 验证和部署

用 `FAUCET_MODE=mock pnpm dev` 预览自己的网络。保持 `FAUCET_USE_EXAMPLES` 和 `FAUCET_CONFIG_DIR` 未设置。停止预览后执行以下检查。

```sh
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:deploy
```

`test:instance` 使用自己的两份 JSON，以暂停发放的 Mock 模式启动构建产物。`check:deploy` 会扫描客户端产物并联网审计生产依赖。CI 还会执行 `pnpm test:e2e` 和 `pnpm test:docker`，后者用独立临时卷验证换容器后仍保留待确认交易、领取冷却和手续费记录。

只提交两份 JSON 和新增的公开素材，将 `deploy` 推送到自己的 Fork。具体的 Git 命令见[首次推送与升级流程](docs/fork.zh-CN.md)。

- **Railway** 连接自己 Fork 的 [deploy 分支](https://docs.railway.com/deployments/github-autodeploys)，使用根目录 [Dockerfile](Dockerfile) 构建。设置单副本、`/data` 持久卷和 `/api/health` 健康检查。不要让 PR 预览环境接触真实密钥。
- **Docker Compose** 在干净的源码目录中执行 `docker compose up --build --wait` 即可本地预览。升级时保留数据卷。

先以 Mock 模式部署。按[部署指南](docs/deployment.zh-CN.md)设置专用测试网钱包、`IP_HASH_KEY`、可信的 `TRUST_PROXY` 策略和备份。在切换到 `FAUCET_MODE=live` 之前，确认以下条件。

1. 两份正式 JSON 均已就位，未设置 `FAUCET_USE_EXAMPLES`。容器内使用 `DATABASE_PATH=/data/faucet.db`，服务会检查可写挂载。保持单实例。
2. Turnstile 默认开启。配置 `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` 和 `TURNSTILE_HOSTNAMES`。域名需精确匹配，多个用逗号分隔，不带协议、端口或路径。
3. 设置 `FAUCET_PAUSED=true` 启动，逐链核对余额、地址、RPC 和回执查询能力，确认无误后再开放领取。

### 运行与故障处理

- `/api/live` 检查进程响应。`/api/health` 返回各链状态。部分网络异常时返回 HTTP 200 和 `degraded: true`，请检查 `networks`。全部网络不可用或账本不可读时返回 503。每条链的健康检查最多等待 2.5 秒。
- 单链维护使用 `paused: true`，保留余额查询和后台对账。`enabled: false` 会隐藏该链并停止对账。停用前请先核清待确认交易。
- 服务默认每 30 秒查询待确认交易，等待 5 分钟后记录告警。结果未知时该链保持锁定，其他链可继续发放。指定已有账本的 `DATABASE_PATH` 后，可用 `pnpm claims list` 查看。人工核销必须先独立核实链上结果、停服并备份，详见[待确认交易处理](docs/security.zh-CN.md)。

## 3. 同步上游更新

1. 在自己 Fork 的 **main** 上选择 [Sync fork → Update branch](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork)。`pnpm check:upstream` 可以检查 `config/` 是否只含两份示例配置。
2. 确认工作区干净，拉取 `origin` 的更新。从 `origin/deploy` 建立升级分支，将 `origin/main` 合入该分支。运行脚本前审查上游代码、[更新记录](CHANGELOG.md)和配置示例的变化，按需迁移自己的 JSON。
3. 按锁文件重新安装依赖，重跑上面的检查。向**自己 Fork 的 deploy** 发起 PR。审查通过后选择 **Create a merge commit**，保留上游提交历史。上线后核对版本与健康状态。

详见[同步命令、冲突处理与回滚](docs/fork.zh-CN.md)。升级已有实例前暂停发放、停服并备份持久卷。首次启动会自动扩展 SQLite 表。旧记录缺少手续费数据，按零迁移。恢复前单独预留过去 24 小时和待确认交易的手续费。

## 可选的 AI Skill

源码已包含[四个 Skill](.agents/skills/)，克隆仓库后即可使用。**Verify faucet** 工作流会验证打包是否成功，生成的 ZIP 仅保留在运行环境中，不会上传到 GitHub Actions。

如需单独的 ZIP，安装 `zip` 后在项目根目录执行 `pnpm skills:pack`。`artifacts/` 下会为每个 Skill 生成一个压缩包，例如 `artifacts/faucet-setup.zip`。如果 GitHub Release 附带了 Skill 压缩包，也可以下载对应版本。将需要的 ZIP 解压到匹配版本项目的 `.agents/skills/` 中。压缩包包含操作指南和工具元数据，使用时仍需项目源码。

| Skill | 可以这样提问 |
| --- | --- |
| [faucet-setup](.agents/skills/faucet-setup/SKILL.md) | `$faucet-setup 带我 Fork 项目，在 deploy 上配置一个 EVM 测试网和自己的 Logo。` |
| [faucet-security](.agents/skills/faucet-security/SKILL.md) | `$faucet-security 检查上线条件和领取限制，不要输出任何密钥。` |
| [faucet-deploy](.agents/skills/faucet-deploy/SKILL.md) | `$faucet-deploy 准备从 deploy 分支部署到 Railway，核对数据卷和健康检查。` |
| [faucet-sync](.agents/skills/faucet-sync/SKILL.md) | `$faucet-sync 检查上游更新，保留我的配置，在本地准备一个升级分支供审查。` |

## 许可证

软件采用 [MIT 许可证](LICENSE)。示例和截图中的 Dora Logo 等品牌标识不在该许可范围内。请使用自己的素材或取得相应品牌授权。
