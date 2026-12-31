# 配置网络和发放额度

[English](configuration.md) · [界面与品牌](theming.zh-CN.md) · [安全检查](security.zh-CN.md) · [部署指南](deployment.zh-CN.md)

在[部署分支](fork.zh-CN.md)上执行 `pnpm config:init`，编辑 `config/chains.json`。保留上游的 [chains.example.json](../config/chains.example.json)，便于升级时对照新字段。开启真实发币前请逐项核实测试网参数。

文件顶层包含 `chains` 数组和可选的 `protection` 对象。可配置 1 至 40 条网络，至少启用一条。仅启用一条网络时，页面会隐藏网络选择器。已停用的网络也要通过配置校验。内部 ID 全局唯一，同类网络的链 ID 不可重复，EVM 与 Ethermint 按同类计算。

## 选择适配器

| `type` | 原生代币转账方式 | 收款地址 | 服务端签名配置 |
| --- | --- | --- | --- |
| `cosmos` | 通过 CometBFT RPC 发送 Cosmos SDK 银行转账 | 使用 `addressPrefix` 前缀的 20 字节 Bech32 账户 | `wallet.mnemonicEnv` 指定助记词变量名，`wallet.hdPath` 选择签名账户。 |
| `evm` | 通过 EVM JSON-RPC 发送原生代币 | 非零的小写或符合校验和规则的 `0x` 地址 | `wallet.privateKeyEnv` 指定私钥变量名，值为 `0x` 后跟 64 位十六进制字符。 |
| `ethermint` | 通过兼容链的 EVM JSON-RPC 转账 | 支持 EVM 地址和等价的 20 字节 Bech32 地址，后者要匹配 `addressPrefix` | 使用 EVM 私钥格式和数字形式的 EVM 链 ID。两种地址共用领取额度。 |

只在两种地址确实对应同一账户时选择 Ethermint。该适配器走 EVM 交易。本版本仅发放原生代币，不支持 CW20、ERC-20 合约代币或质押交易。

### RPC 要求

- **Cosmos** 需使用已同步且开启交易索引的 CometBFT 节点，允许调用 JSON-RPC 的 `status`、`abci_query`、`broadcast_tx_sync` 和 `tx_search`。
- **EVM 和 Ethermint** 需支持 `eth_chainId`、`eth_blockNumber`、`eth_getTransactionReceipt`、`eth_getBalance`、`eth_getTransactionCount`、`eth_estimateGas`、`eth_getBlockByNumber`、`eth_gasPrice` 或 `eth_maxPriorityFeePerGas` 等费用查询，以及 `eth_sendRawTransaction`。

真实模式下，服务会核验链 ID、区块高度，并用一个测试哈希探测回执查询能力。查询返回空结果是正常的，查询报错会将该网络标记为不可用。探测过程不会广播交易，需另行确认 RPC 的广播权限。具体调用可参考[离线 SDK 测试](../tests/adapters-sdk.test.ts)。

## 网络字段

| 字段 | 说明 |
| --- | --- |
| `id` | 用于领取记录的唯一内部标识。修改后会另计配额。 |
| `enabled` | 默认 `true`。设为 `false` 后，页面和服务均停用该网络，跳过真实模式下的凭证检查、监控和待确认交易对账。 |
| `paused` | 默认 `false`。设为 `true` 后，页面保留该网络并暂停新发放，监控和回执对账继续运行，真实模式下仍需配置凭证。`FAUCET_PAUSED=true` 可暂停所有网络。 |
| `name`、`logo` | 用户可见的网络名称和可选的[本地 Logo](theming.zh-CN.md)。 |
| `chainId` | 预期链 ID 字符串。Cosmos 使用完整链 ID，EVM 使用十进制数字字符串。真实模式下会向 RPC 核验。 |
| `rpc` 或 `rpcEnv` | 不含查询参数或片段的公开 HTTPS 地址，或存放私有 HTTPS 地址的环境变量名，二选一。不要把 API Key 写进 JSON。 |
| `explorer` | 交易浏览器链接模板，用 `{hash}` 表示交易哈希。请核对目标浏览器的实际路径。 |
| `token.symbol` | 页面显示的代币符号。 |
| `token.denom` | 最小单位名称。Cosmos 查询余额、发送银行转账时使用该值，EVM 直接转原生币。 |
| `token.decimals` | 显示单位与最小单位之间的精度位数（0 至 36）。 |
| `fee.amount`、`fee.denom`、`fee.gas` | Cosmos 固定手续费的最小单位数量、币种和 Gas 上限，均为字符串。手续费币种不同时需另行充值。 |
| `maxGas`、`maxFeePerGas` | EVM 和 Ethermint 交易的 Gas 上限（数字）及每单位 Gas 的最高费用（字符串）。默认值为 `100000` 和 `"100000000000"`。后者以最小单位计价，请按目标网络设置。 |
| `confirmations` | 仅 EVM 和 Ethermint 支持。取值为 1 至 512 的整数，默认 `1`，交易所在区块算第一个确认。首次等待回执和后续对账均会等到该确认数，再判定交易成功或回滚。 |

## 领取规则

每条网络独立配置 `claim`。以下 Cosmos 示例假设代币精度为 6，固定手续费为 `"1000"`，与发放代币同币种。在钱包余额和手续费预算充足时，滚动 24 小时内最多成功发放 400 笔。

```json
{
  "claim": {
    "amount": "2.5",
    "cooldownHours": 24,
    "maxPerAddress": 1,
    "maxPerIp": 10,
    "dailyBudget": "1000",
    "minimumReserve": "5",
    "lowBalanceThreshold": "100",
    "dailyFeeBudget": "400000"
  }
}
```

- `amount` 和 `dailyBudget` 均按**页面显示单位**填写正数十进制字符串，精度不超过 `token.decimals`，预算至少覆盖一笔领取。示例中每笔到账 2,500,000 个最小单位，发币钱包另付 1,000 个最小单位的手续费。
- `maxPerAddress` 和 `maxPerIp` 均为正整数，限制本网络过去 `cooldownHours` 小时内的成功领取次数，窗口为 1 至 720 的整数。代币预算按本网络最近 24 小时内成功发放的金额计算。
- `minimumReserve` 和 `lowBalanceThreshold` 使用相同的显示单位和精度，默认均为 `"0"`。支付一笔领取金额和同币种手续费后，余额仍须达到最低储备。告警阈值大于零时，发放代币余额小于或等于阈值就会告警。单独触发告警仍可继续领取。
- `dailyFeeBudget` 按**手续费币种的最小单位**填写正整数字符串，最多 78 位。示例的手续费预算为 0.4 个代币。Cosmos 按 `fee.denom` 计价，预算须至少覆盖一笔 `fee.amount`。EVM 和 Ethermint 使用原生币最小单位，通常是 wei。

### 钱包余额与手续费检查

为每条网络配置独立钱包。按上述示例，余额达到 7.501 个代币时，刚好覆盖一次领取、手续费和最低储备。如果 Cosmos 使用另一币种支付手续费，发币钱包需要持有 7.5 个发放代币，另备 1,000 个最小单位的手续费代币。服务会分别查询两种余额。

在收款地址未知时，EVM 和 Ethermint 按 21,000 Gas 和当前费率初步判断余额是否充足。不同收款地址的 Gas 消耗可能不同。签名前，适配器会针对实际交易检查 Gas 和费率是否超限，再按交易手续费上界核验余额。上界为交易的 Gas 限额乘以 EIP-1559 的每单位 Gas 最高费用或传统交易的 Gas 价格。

广播前，任一预算无法覆盖下一笔普通转账时，余额接口返回 `status: "budget"`。能根据滚动窗口确定恢复时间时，`retryAt` 为 Unix 毫秒时间戳。EVM 预估手续费可能随 Gas 价格和收款地址变化。

服务在保存已签名交易哈希和手续费上界时，同步检查本网络滚动 24 小时的手续费预算。即使页面显示余额充足，超出手续费预算的交易仍会在此处被拒绝，不会广播。待确认和失败交易也按完整上界计入，实际费用可能更低。已结算的交易按结算时间计算，其余按领取记录的创建时间计算。

**升级旧配置时**，省略 `dailyFeeBudget` 会使用 `floor(dailyBudget / amount) × 单笔手续费上限`。Cosmos 的上限为 `fee.amount`，EVM 和 Ethermint 为 `maxGas × maxFeePerGas`。按示例计算为 `400 × 1000 = 400000`。建议按可承担的费用显式配置预算。旧账本中缺少手续费数据的记录在迁移时按零处理。

## 请求限制与监控

在 `config/chains.json` 顶层配置 `protection`，与 `chains` 同级。旧配置可以省略整个对象。以下字段均为整数，未填写的字段按默认值生效。

| 字段 | 默认值 | 范围 | 作用 |
| --- | --- | --- | --- |
| `requestsPerMinute` | 30 | 1–6000 | 每位访客在滚动一分钟内的领取请求次数上限，所有网络合并计算。 |
| `failuresPerMinute` | 8 | 1–1000 | 滚动一分钟内无效提交或转账失败达到此次数后进入冷却期。 |
| `failureCooldownSeconds` | 120 | 1–3600 | 达到失败上限后阻止该访客继续请求的秒数。 |
| `maxQueuePerChain` | 12 | 1–100 | 每条网络的队列容量，包括正在处理的一笔及所有排队中的请求。 |
| `maxQueueWaitSeconds` | 25 | 1–120 | 最长排队秒数。超时的请求离队且不会签名，已开始处理的交易继续执行。 |
| `checkIntervalSeconds` | 30 | 10–120 | 真实模式下的定时维护间隔和探测结果缓存时长，单位为秒。 |
| `staleBlockSeconds` | 180 | 30–3600 | 允许区块高度不增长的秒数，必须大于 `checkIntervalSeconds`。 |
| `pendingAlertSeconds` | 300 | 30–86400 | 领取记录保持待确认达到该秒数后触发 `stalled` 告警。 |

请求与失败次数保存在进程内存，重启后清零。真实模式的发放配额和预算保存在 SQLite 中。`TRUST_PROXY=railway` 按 IP 摘要区分访客，选择 `single-ip` 时所有访客共用同一份 IP 限额。

真实模式在启动时立即检查一次，随后按配置间隔检查所有已启用网络的 RPC、余额和待确认回执，暂停发放期间也会执行。区块高度回退或长期不增长时，该网络停止新发放，直到检查恢复正常。余额查询结果最多缓存 10 秒。`config/site.json` 的 `refresh.balanceSeconds` 控制浏览器刷新间隔，范围为 15 至 600 秒，默认 60 秒。`features.showBalance=false` 隐藏页面余额后，服务端仍会检查资金。

广播结果不确定、暂时查不到回执或确认数不足时，交易保持待确认状态，**仅阻止该网络继续发放**。告警不会自动解除阻塞或重新发币。排查时请保持网络启用，通过 `paused` 暂停新发放，关注结构化日志中的 `faucet_network` 事件，并按[安全检查指南](security.zh-CN.md)处理待确认交易。

## 验证变更

运行 `pnpm check:config`，重启本地预览，核验网络名称、金额和链接。在独立的 Mock 环境中测试领取流程。不要向模拟的发币账户充值。根据[部署指南](deployment.zh-CN.md)设置服务端凭证并启用真实发放。
