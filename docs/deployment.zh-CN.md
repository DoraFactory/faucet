# 部署单实例 Faucet

[English](deployment.md) · [网络配置](configuration.zh-CN.md) · [安全与恢复](security.zh-CN.md)

一个服务实例配一个持久卷，每条链使用独立的测试网钱包。[Dockerfile](../Dockerfile) 基于 Node 24 构建 [Next.js 独立运行服务](https://nextjs.org/docs/app/api-reference/config/next-config-js/output)。入口脚本准备好卷权限后，使用低权限 `node` 用户启动应用。修改随镜像发布的静态素材和 JSON 配置后，需要重新构建镜像。

## 1. 检查项目

在自己 [Fork 的部署分支](fork.zh-CN.md)上执行以下命令。使用干净的工作区，准备好公开配置 `config/site.json` 和 `config/chains.json`。构建时不要带入私有环境文件或生产密钥。

```sh
pnpm install --frozen-lockfile
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:deploy
pnpm test:docker
```

`check:instance` 校验实例配置并扫描敏感信息。`test:instance` 以暂停发放的 Mock 模式检查构建产物的健康接口、页面和网络。两者都固定使用当前项目的 `config/`，不受运行目录覆盖变量影响，也不会验证真实钱包。

`check:deploy` 会检查当前运行配置与浏览器端产物，再联网审计生产依赖中的高危和严重安全公告。如需核验真实设置，请在**完成构建后**，在受保护的源码工作区安全注入运行变量，再次执行检查。该命令与 `check:config`、`check:security` 都会加载已有的 `.env.local` 和 `.env`。精简运行镜像不含构建工具。请在暂停发币的真实服务中核验 RPC 连通性和签名地址。

`test:docker` 需要本机 Docker 服务。它会构建运行镜像，在隔离的临时卷上检查挂载保护，并验证重建容器后能否恢复待确认交易、保留冷却期与手续费记录。测试还覆盖对账命令、Mock 页面、静态资源和健康检查。无需真实钱包或生产卷。部署后还要单独核实目标环境的持久化。

如需测试编译后 Mock 页面的浏览器交互，首次执行 `pnpm exec playwright install chromium`，然后运行 `pnpm test:e2e`。已安装 Chrome 时也可使用 `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm test:e2e`。浏览器测试会为专用 Mock 服务设置 `FAUCET_USE_EXAMPLES=true`，使用示例网络。自定义网络请另行预览。

构建后使用 `pnpm start` 启动独立服务。默认地址为 `127.0.0.1:3000`，可分别用 `FAUCET_HOST` 和 `PORT` 调整监听地址及端口。如需使用其他配置目录，可把 `FAUCET_CONFIG_DIR` 指向包含两份公开 JSON 的可信目录。独立运行真实服务时，请将 `DATABASE_PATH` 设为构建目录以外的持久存储文件绝对路径。

## 2. 设置运行变量

变量名见 [.env.example](../.env.example)。全新工作区无需环境文件即可预览 Mock。演示模式使用内存账本，重启后重置，跳过 Turnstile。

| 变量 | 真实模式设置 |
| --- | --- |
| `FAUCET_MODE` | 设为 `live` 才会执行真实的测试网转账。必须以普通文件提供 `config/site.json` 和 `config/chains.json`。移除 `FAUCET_USE_EXAMPLES`，真实模式拒绝 `true` 且不会回退到示例。 |
| `FAUCET_PAUSED` | 首次启动设为 `true`，暂停新发放并继续核验交易回执。确认后改为 `false` 并重启以开放领取。 |
| `DATABASE_PATH` | 容器中使用 `/data/faucet.db`，持久卷挂载到 `/data`。Docker 入口脚本在真实模式下默认使用这个路径。 |
| `TRUST_PROXY` | 只在可信入口会覆盖写入 [X-Real-IP](https://docs.railway.com/networking/public-networking/specs-and-limits) 且无法绕过时选 `railway`。其他情况选 `single-ip`，所有用户共享一个 IP 额度。`none` 仅供 Mock 预览。 |
| `IP_HASH_KEY` | 使用密码管理器生成至少 32 个字符的随机密钥。重启后保持稳定，避免重置 IP 限额。 |
| 钱包和 RPC 变量 | 按每条已启用链的 `wallet` 和 `rpcEnv` 指定的变量名填写，暂停发放的链也需提供。将示例地址替换为真实的 HTTPS 测试网 RPC。核对发币地址、发放预算和手续费预算后，再充值测试代币并预留手续费。 |
| `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY`、`TURNSTILE_HOSTNAMES` | 开启 `features.turnstile` 后三项必填。填写公开站点标识、服务端密钥和[允许的主机名](https://developers.cloudflare.com/turnstile/additional-configuration/hostname-management/)。多个主机名用英文逗号分隔，逐个精确匹配，不带协议、端口、路径或通配符。 |

**公网访问**建议保持 Turnstile 开启。默认值和示例均为 `true`，已有 Fork 请检查是否显式设为 `false`。上线前确定固定的 HTTPS 域名，同时配置到 Turnstile 组件和 `TURNSTILE_HOSTNAMES`。

**真实模式的存储要求**适用于 Docker 和 Railway。必须在 `/data` 挂载可写持久卷，数据库及 SQLite 辅助文件直接放在卷根目录。未挂卷、使用 `tmpfs` 等临时文件系统或数据库文件为符号链接时，服务会拒绝启动。升级前先备份卷，恢复发放前检查[账本迁移说明](security.zh-CN.md)。

## 3A. Docker Compose

使用 Docker Compose 2.30+ 和项目的 [Compose 文件](../docker-compose.yml)。全新工作区无 `.env.docker` 时默认预览 Mock。

```sh
docker compose up --build --wait
curl --fail http://127.0.0.1:3000/api/live
curl --fail http://127.0.0.1:3000/api/health
```

默认端口只绑定本机，启动前设置 `FAUCET_PORT` 可更换宿主机端口。公开访问时请在前方配置可信 HTTPS 代理。真实模式下创建仅授权用户可读的 `.env.docker` 并填写上表变量。Compose 使用原始值，每行一项 `NAME=value`，值外不要加引号。变更后重新创建容器。更新时保留命名卷 `faucet-data`。`docker compose down` 会保留卷。真实账本不要使用删除卷的参数。

## 3B. Railway

1. 连接自己的 Fork，选择 [`deploy` 作为部署触发分支](https://docs.railway.com/deployments/github-autodeploys)。确认验证工作流已启用后，开启 **Wait for CI**。把含有 [Dockerfile](https://docs.railway.com/builds/dockerfiles) 的目录设置为服务根目录，保留默认启动命令和单副本。预览环境不能接触真实凭证。
2. 开启真实发币前，在 `/data` 挂载[持久卷](https://docs.railway.com/volumes)。确认 Railway 自动提供 `RAILWAY_VOLUME_MOUNT_PATH=/data`，不一致时修正挂载。配置[备份](https://docs.railway.com/volumes/backups)。挂卷服务重新部署时可能短暂中断。
3. 在目标服务设置运行变量。对签名凭证、私密 RPC 和 `IP_HASH_KEY` 等使用 [Sealed Variables](https://docs.railway.com/variables)。密封后界面和 API 不显示原值，但构建和部署阶段仍可获得变量，请只部署经过审查的代码。Dockerfile 没有声明凭证类构建参数。
4. 保留 Railway 分配的 `PORT`。在服务设置中指定 [HTTP 健康检查](https://docs.railway.com/deployments/healthchecks)路径 `/api/health`，超时 120 秒。设置失败重启，最多重试 3 次。[railway.json](../railway.json) 为旧服务保留了相同设置。新服务请使用控制台或 [Railway IaC](https://docs.railway.com/infrastructure-as-code)。
5. 先设置公开 HTTPS 域名，在 Turnstile 中登记。以 `FAUCET_MODE=live` 和 `FAUCET_PAUSED=true` 重新部署。确认卷挂载、品牌、网络选择、各链 ID、发币地址和余额。逐链核对健康状态后再取消暂停并重新部署。

## 4. 验证与恢复

| 检查接口 | 含义 |
| --- | --- |
| `GET /api/live` | 只检查进程是否响应，跳过账本和 RPC。 |
| `GET /api/health` | 部署探针检查账本，并行查询已启用的链。超过 2.5 秒未响应的链本次标为不可用，后台继续查询。账本检查失败或所有链均不可用时返回 HTTP 503。账本正常且至少一条链可连接时返回 HTTP 200。检查 `degraded` 和 `networks`，确认有无断连、维护、待确认交易、代币或手续费预算受限、余额告警。 |
| `GET /api/network?chain=<id>` | 按配置中的链 `id` 查看单链状态，以及配置允许公开的地址和余额。 |

单链 RPC 暂时断连时进程仍会运行。暂停发放的链在部署正常时也可能显示 `degraded: true`。请监控状态变化，并将待确认超时告警转给运维人员。真实模式默认每 30 秒后台检查一次，交易等待 300 秒后告警。

重复提交请用 Mock 验证。真实测试会消耗测试代币和手续费，需单独授权。超时后切勿重发。排查待确认交易时，请显式设置 `DATABASE_PATH` 指向现有账本。源码工作区执行 `pnpm claims list`，运行镜像使用 `node /app/scripts/claims.mjs list`。命令不会自动读取环境文件。

人工对账前须通过独立来源核实交易结果，暂停发放、停止**所有**账本写入进程并备份卷。Docker 或 Railway 上请在挂载同一持久卷的离线维护环境中操作。仅暂停发放时，运行中的服务仍会写入回执核验结果。按[恢复流程](security.zh-CN.md)登记证据，保持暂停状态重启。
