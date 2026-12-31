# 发币安全

[English](security.md) · [部署指南](deployment.zh-CN.md) · [配置说明](configuration.zh-CN.md)

每条链使用独立、低余额的测试网钱包。请勿接入主网资金或生产签名账户。服务运行时能使用签名凭证，因此要限制主机、部署环境和发布流程的访问权限。

## 开放领取前

- 通过独立的测试网资料核对链 ID、RPC 提供方、地址前缀、发币地址、精度、手续费币种和单次额度。确认 RPC 支持回执查询。分别核对发放预算和手续费预算，并保留手续费余额。
- 助记词、私钥、带凭证的 RPC 地址和 Turnstile 密钥只放入受保护的运行环境。不要写入 JSON、静态资源、`NEXT_PUBLIC_*`、Docker 构建参数、日志、工单或 AI 对话。部署时可分享变量名，不能分享值。
- 仅信任由末端代理覆盖写入的客户端 IP 头，并确保用户无法绕过代理直连应用。共享网络的多个用户可能共用一个 IP。请分别核对 `protection` 中的请求频率和失败次数限制，以及领取成功后的限额。
- [Turnstile](https://developers.cloudflare.com/turnstile/get-started/) 默认启用。升级时请检查已有的 `features.turnstile`，显式设置的 `false` 会继续生效。启用时，真实模式需要 `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` 和 `TURNSTILE_HOSTNAMES`。在组件后台限制允许的主机名，并在环境变量中用逗号分隔准确的主机名，省略协议、端口和通配符。服务端会[验证令牌](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)、`claim` 操作和主机名。
- 一个 SQLite 账本只允许一个应用进程使用。每个钱包只交给一个服务发币。限制数据库和备份的访问权限，验证重建容器后仍能从持久卷读回同一份账本。修改网络的内部 ID 会改变配额统计范围。

## 版本检查

在没有真实凭证的干净[部署分支](fork.zh-CN.md)中核对两份公开配置并执行以下检查。检查通用分支时请把第一步换成 `pnpm check:upstream` 并跳过 `pnpm test:instance`。

```sh
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:security
```

在目标环境中按[部署指南](deployment.zh-CN.md)执行 `pnpm check:deploy`。Mock 检查通过只能说明演示配置可用。另行检查历史提交、旧日志、镜像、CI 产物和第三方监控。参考 [OWASP 日志指南](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)过滤密钥和 URL 中的敏感字段。

## 如何避免重复发币

服务在签名前用 SQLite 事务预留额度，在广播前用同一笔数据库事务校验手续费预算，并记录已签名交易的哈希和手续费上界。每个网络同时只处理一笔未完成的转账。写入失败时不会广播。

- **发放额度。** 地址和 IP 的冷却窗口、滚动 24 小时发放预算，都从账本记录成功确认时起算。即使交易延迟确认，窗口也从该时刻开始。确认失败后释放这些额度。
- **手续费。** `claim.dailyFeeBudget` 独立限制滚动 24 小时内的手续费，单位为手续费币种的最小单位。已记录签名的交易即使最终失败，也按手续费上界计入预算，统计值可能高于实际消耗。未配置时，默认上限为 `dailyBudget` 可覆盖的完整发放笔数乘以单笔手续费上限。上线前请核对该数值。
- **保留期限。** 该链收到新请求时，账本会清理超过 30 天或配置冷却期（取较长者）的成功和失败记录。待确认记录一直保留至结果明确。

**升级旧账本。** 先暂停发放，停止所有写入并对持久卷做一致性备份。新版首次启动时会原地增加 `settled_at` 和 `fee_upper`。旧版已结算记录继续按预留时间统计。旧记录没有手续费上界，迁移后按零计算，恢复领取前请另行预留过去 24 小时和未确认交易的手续费。回滚前先核对账本兼容性。

## 处理待确认交易

服务在后台查询回执。`config/chains.json` 默认使用 `protection.checkIntervalSeconds = 30` 和 `protection.pendingAlertSeconds = 300`。将网络告警转发给值班人员。超时后该网络仍会暂停后续发放，告警不会触发重发。

1. 用运行应用的系统账户查看本地账本。显式设置 `DATABASE_PATH` 指向已有的数据库文件。在源码目录运行 `pnpm claims list`，在运行容器中使用 `node /app/scripts/claims.mjs list`。只读列表仅含请求 ID、网络、哈希和等待秒数。请妥善保管输出。
2. 通过独立可信来源核查链 ID、交易哈希、发送方序号或 nonce、区块最终性和回执。超时或查不到回执的交易仍可能确认。若无法确定，保留待确认记录并联系网络运营方排查。不要删除账本或通过重发来解除阻塞。
3. 仅在已有确切证据、自动核验又无法记录结果时使用人工核销。暂停发放，停止使用账本的**全部服务进程**，备份持久卷，并将证据记录到内部工单。在挂载同一持久卷的维护环境再次执行 `list`，核对标识符。以下命令假设已设置 `CHAIN`、`REQUEST_ID`、`TX_HASH`、`OUTCOME` 和 `TICKET`。确认已发放时用 `confirmed`，只有证明交易失败且随后不可能到账时才用 `failed`。工单编号格式如 `OPS-1234`。

```sh
FAUCET_PAUSED=true pnpm claims resolve --chain "$CHAIN" --id "$REQUEST_ID" \
  --hash "$TX_HASH" --status "$OUTCOME" --evidence "$TICKET" --offline-confirmed
```

在运行容器中将 `pnpm claims` 替换为 `node /app/scripts/claims.mjs`。上述标志代表操作者已完成核验，CLI 无法替你停服或验证链上结果。它只更新完全匹配的待确认记录，并在同一事务中把工单编号和决策写入 `claim_resolutions`，不会发送代币。复核结果后先以暂停模式重启，再开放领取。

## 应急处理

1. 设置 `FAUCET_PAUSED=true` 并重启或重新部署。如无法确认暂停生效，停止相关服务。已广播的交易仍可能确认。
2. 如果签名凭证可能泄漏，停用旧钱包，通过安全的钱包流程创建新的专用测试账户，更换凭证并核实新地址。同时轮换受影响的 RPC 和验证服务凭证。
3. 限制证据的访问权限并核对未完成交易。检查版本、日志、备份和构建产物的访问记录。只删除最新提交中的明文无法撤销已有副本。
4. 处理根因后重新执行检查，核验持久化与发放预算，再恢复服务。
