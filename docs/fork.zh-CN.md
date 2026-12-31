# 从 Fork 到持续更新

[English](fork.md) · [README](../README.zh-CN.md) · [部署指南](deployment.zh-CN.md) · [升级 Skill](../.agents/skills/faucet-sync/SKILL.md)

让 `main` 跟随上游，在自己 Fork 的 `deploy` 分支新增两份公开 JSON 和可选的品牌素材，直接从源码构建部署。[公开仓库的 Fork 也会公开](https://docs.github.com/en/pull-requests/reference/forks)。切勿将凭证写进提交、PR 或构建参数。

## 1. 首次 Fork

在 GitHub 上游仓库点击 **Fork**，在自己的仓库中审查并启用 **Verify faucet** 工作流。使用 Node.js 22.17+ 和 [package.json](../package.json) 指定的 pnpm 版本。请先将命令中大写的所有者和仓库名替换为实际名称。`origin` 指向自己的 Fork，`upstream` 指向上游。任一命令失败时先停下排查。

```sh
git clone --branch main https://github.com/FORK_OWNER/FORK_REPO.git my-faucet
cd my-faucet
git remote add upstream https://github.com/UPSTREAM_OWNER/UPSTREAM_REPO.git
git switch -c deploy
pnpm install --frozen-lockfile
pnpm config:init
```

`config:init` 只复制缺失的文件。两份 `*.example.json` 和 `public/branding/logo.svg` 由上游维护。在 `main` 上可用 `pnpm check:upstream` 确认只保留示例配置。

## 2. 配置与预览

- 按[网络配置指南](configuration.zh-CN.md)编辑 `config/chains.json`。将示例替换为自己的测试网，核对链 ID、地址格式、RPC 回执查询能力、代币精度、手续费、储备和限额。钱包和私有 RPC 只填环境变量名。至少启用一条网络。
- 按[品牌指南](theming.zh-CN.md)编辑 `config/site.json`。自定义 Logo 请新增独立文件，例如 `public/branding/my-network.svg`，将 `logo` 和 `favicon` 都设为 `/branding/my-network.svg`。公开服务请保持 `features.turnstile` 开启。

在没有真实凭证和私有环境文件的干净工作区中操作。不要设置 `FAUCET_CONFIG_DIR` 或 `FAUCET_USE_EXAMPLES`。

```sh
pnpm check:instance
FAUCET_MODE=mock pnpm dev
```

打开 [localhost:3000](http://localhost:3000)，确认显示 **Demo mode**，核对品牌、网络名称、数量和限额。停止预览。首次推送和后续每次更新前都运行以下检查。

```sh
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:security
```

`test:instance` 使用自己的 JSON，以暂停领取的 Mock 模式启动构建产物。Mock 模式跳过 Turnstile，账本仅保存在内存，无法验证真实签名账户、RPC 或持久存储。部署前请在可访问包仓库且已启动 Docker 的环境下补充以下检查。

```sh
pnpm check:deploy
pnpm test:docker
```

`check:deploy` 包含生产依赖审计。`test:docker` 在本地构建镜像，用临时卷验证跨容器恢复。`pnpm test:e2e` 另用示例网络做浏览器测试。浏览器安装方式，以及如何在干净构建后于受保护的源码环境中检查真实设置，见[部署指南](deployment.zh-CN.md)。

## 3. 推送部署分支并上线

如有新素材，按文件路径单独执行 `git add`。提交前核对暂存清单。

```sh
git add config/site.json config/chains.json
git diff --cached --name-only
git commit -m "Configure the testnet faucet"
git push -u origin deploy
```

等 CI 通过后，在 Railway [选择自己 Fork 的 `deploy` 分支](https://docs.railway.com/deployments/github-autodeploys)，开启 **Wait for CI**，使用仓库根目录的 `Dockerfile` 构建，先以 Mock 模式启动。不要让 PR 预览环境接触真实凭证。按[部署指南](deployment.zh-CN.md)操作，并对照 [.env.example](../.env.example) 核对变量名。

1. 仅运行一个副本，在 `/data` 挂载持久卷，配置备份和 `DATABASE_PATH=/data/faucet.db`。使用至少 32 个字符的随机密钥 `IP_HASH_KEY`，后续保持稳定。只有可信入口会覆盖 `X-Real-IP` 且用户无法绕过该入口时，才设置 `TRUST_PROXY=railway`。否则选用 `single-ip` 共享限额。
2. 为所有启用的网络提供运行时凭证，包括暂停发放的网络。Turnstile 默认开启。配置 `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` 和 `TURNSTILE_HOSTNAMES`。使用逗号分隔组件已批准的完整主机名，省略协议、路径、端口和通配符。
3. 设置 `FAUCET_MODE=live` 和 `FAUCET_PAUSED=true` 后部署。真实模式要求两份正式 JSON 配置均已就位，拒绝 `FAUCET_USE_EXAMPLES=true`。将 Railway 健康检查设为 `/api/health`。即使返回 200，仍可能有部分网络处于降级状态，暂停期间尤其常见。逐条核对网络状态、链 ID、发币地址、余额及手续费币种，确认就绪后再以 `FAUCET_PAUSED=false` 重新部署。另一个接口 `/api/live` 只检查进程是否响应。

日后修改配置时，从最新的 `origin/deploy` 建分支，向自己 Fork 的 `deploy` 提 PR。建议为 `deploy` 设置分支保护，要求 PR 经过审查并通过验证工作流。贡献通用功能时请从 `main` 单独建分支，避免从 `deploy` 向上游提交实例配置。

## 4. 同步上游

先确认工作区干净。打开自己的 Fork，切到 **`main` 分支**，选择 [Sync fork → Update branch](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork)，或使用下面的命令。分支分叉或检查失败时先停下，查明额外提交的来源，不要强推。

```sh
git fetch origin &&
git fetch upstream &&
git switch main &&
git merge --ff-only origin/main &&
git merge --ff-only upstream/main &&
test "$(git rev-parse HEAD)" = "$(git rev-parse upstream/main)" && git push origin main
```

无论使用哪种方式，接下来都要拉取已更新的 Fork。每次升级选用一个尚未占用的临时分支名。

```sh
git fetch origin &&
git switch --no-track -c sync-upstream origin/deploy &&
git log --oneline HEAD..origin/main &&
git merge --no-ff --no-commit origin/main
```

如果 Git 提示已经是最新版本，则无需 PR。否则，运行任何脚本前先审查引入的代码、工作流和构建改动。

1. 阅读[更新记录](../CHANGELOG.md)，对照 `config/*.example.json` 的变化，按需迁移自己的 JSON。已有网络的 `id` 保持不变，以延续领取限额记录。
2. 用 `git diff --name-only --diff-filter=U` 列出冲突，逐个解决并暂存。保留自己的实例配置和上游更新后的示例。迁移方式不明确时，可在提交前用 `git merge --abort` 中止合并。
3. 执行 `pnpm install --frozen-lockfile`，重跑第 2 节的检查。暂存迁移后的配置，核对暂存清单，用 `git commit` 提交合并，再执行 `git push -u origin sync-upstream`。
4. 新建 PR，确认目标仓库为**自己的 Fork**，目标分支为 **deploy**，来源分支为 **sync-upstream**。等待检查和审查通过。若合并会触发线上部署，请在合并前完成下节的准备工作。使用 **Create a merge commit** 保留上游历史。

## 5. 升级已上线的实例

**在 PR 中复核配置。** `config:init` 会保留已有设置。旧配置若显式设置了 `features.turnstile=false`，升级后验证仍会关闭。请检查上文列出的三个 Turnstile 变量，并复核[网络配置默认值](configuration.zh-CN.md)。

- 网络默认启用且未暂停。维护期间用 `paused: true` 暂停新发放，保留待确认交易的回执查询。设为 `enabled: false` 会一并停止监控和对账。EVM 和 Ethermint 默认需要一个确认，请按测试网特性调整。
- 未填写的 `protection` 字段采用默认请求限制、排队和监控参数。`claim.minimumReserve` 与 `claim.lowBalanceThreshold` 均按发放代币的显示单位计价，默认 `"0"`。建议为每条网络单独设置储备和告警阈值。
- `claim.dailyFeeBudget` 使用**手续费币种的最小单位**。省略时，按每日代币预算能覆盖的完整领取笔数乘以单笔手续费上限计算。请与 `claim.dailyBudget` 分开核对。

**部署到原持久卷之前**，暂停领取并确认暂停生效。记录所有待确认交易，停止全部账本写入进程，再做一致性备份。暂停发放的服务仍会写入回执。保留原有网络 ID、`IP_HASH_KEY`、持久卷和数据库路径。新版首次启动时保持 `FAUCET_PAUSED=true`。

首次启动会在原 SQLite 账本中自动补齐缺失的 `settled_at` 和 `fee_upper`。旧记录中已结算的领取沿用原预留时间，历史手续费上界按零计算。恢复发放前，另行核算过去 24 小时已支出的手续费，并考虑尚未结算的交易。按第 3 节核实部署版本、账本挂载和各网络状态。待确认交易请按[恢复指南](security.zh-CN.md)核对，切勿因超时重发。

升级失败时，保持暂停发放或停服。保留持久卷，先确认旧版兼容现有 SQLite 表结构，再回滚到之前验证过的版本。不要用真实转账验证升级。
