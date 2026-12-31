# Configure networks and payouts

[中文](configuration.zh-CN.md) · [Branding](theming.md) · [Security](security.md) · [Deployment](deployment.md)

Run `pnpm config:init` on your [deployment branch](fork.md). Edit `config/chains.json` and keep [chains.example.json](../config/chains.example.json) unchanged for future upgrades. Verify every example value against the intended testnet before going live.

The file contains a `chains` array and an optional `protection` object. Configure 1–40 entries and enable at least one. The selector hides when only one is enabled. Even disabled entries must pass validation, use unique local IDs and have unique network IDs within their family. EVM and Ethermint share a network ID namespace.

## Choose an adapter

| `type` | Native transfer | Recipient | Server signing details |
| --- | --- | --- | --- |
| `cosmos` | Cosmos SDK bank send over CometBFT RPC | 20-byte Bech32 account with `addressPrefix` | `wallet.mnemonicEnv` names the secret. `wallet.hdPath` selects the signing account. |
| `evm` | Native currency over EVM JSON-RPC | Nonzero lowercase or checksummed `0x` address | `wallet.privateKeyEnv` names a variable containing a 32-byte key as `0x` plus 64 hex characters. |
| `ethermint` | EVM JSON-RPC on an Ethermint-compatible chain | Same as EVM, plus equivalent 20-byte Bech32 addresses with `addressPrefix` | Use the EVM key format and numeric EVM chain ID. Both address forms share one quota. |

Choose Ethermint only where both forms represent the same account. The adapter sends via EVM. Token contracts, CW20, ERC-20 and staking transfers are outside this release.

### RPC requirements

- **Cosmos** needs a synced CometBFT node with transaction indexing enabled. Allow JSON-RPC `status`, `abci_query`, `broadcast_tx_sync` and `tx_search`.
- **EVM and Ethermint** need `eth_chainId`, `eth_blockNumber`, `eth_getTransactionReceipt`, `eth_getBalance`, `eth_getTransactionCount`, `eth_estimateGas`, `eth_getBlockByNumber`, fee queries such as `eth_gasPrice` or `eth_maxPriorityFeePerGas`, and `eth_sendRawTransaction`.

Live probes check chain ID, height and receipt lookup with a dummy hash. An empty result is expected. A lookup error makes the network unavailable. Probes never broadcast transactions, so verify broadcast permissions separately. See the [offline SDK tests](../tests/adapters-sdk.test.ts).

## Network fields

| Key | Meaning |
| --- | --- |
| `id` | Unique stable local identifier used by claim accounting. Changing it starts a separate quota history. |
| `enabled` | Defaults to `true`. Set to `false` to remove a network from the UI and service, including live credential checks, monitoring and pending receipt recovery. |
| `paused` | Defaults to `false`. Set to `true` to keep the network visible and stop new payouts while monitoring and receipt recovery continue. Keep live credentials configured. `FAUCET_PAUSED=true` pauses all networks. |
| `name`, `logo` | Network label and optional [local logo](theming.md). |
| `chainId` | Expected network ID as a string. Use the exact Cosmos chain ID or decimal EVM ID. The live adapter checks it against RPC. |
| `rpc` or `rpcEnv` | Choose a public HTTPS endpoint without query or fragment, or the name of a variable holding a private HTTPS URL. Do not put API keys in JSON. |
| `explorer` | Transaction URL template with `{hash}`. Check the rendered link against the selected explorer. |
| `token.symbol` | Display ticker. |
| `token.denom` | Atomic denomination. Cosmos uses this value for balances and bank sends. EVM sends native value. |
| `token.decimals` | Number of decimal places between display units and atomic units (0–36). |
| `fee.amount`, `fee.denom`, `fee.gas` | Cosmos fixed fee in atomic units, fee denomination and gas limit, all strings. Keep a fee reserve when the fee token differs from the payout token. |
| `maxGas`, `maxFeePerGas` | EVM and Ethermint transaction gas cap (number) and fee-per-gas ceiling (string in atomic units per gas). Defaults are `100000` and `"100000000000"`. Choose a fee cap appropriate for the network. |
| `confirmations` | EVM and Ethermint only. Integer from 1 to 512, default `1`. The inclusion block counts as one. Both initial settlement and later receipt checks wait for this depth before accepting success or a revert. |

## Claim policy

Set `claim` on each network. This Cosmos example assumes six decimals and a fixed fee of `"1000"` in the payout denom. It allows up to 400 successful payouts per rolling day if the wallet and fee budget can cover them.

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

- `amount` and `dailyBudget` are positive decimal **strings in display tokens** within `token.decimals`. The budget must cover one claim. Here each recipient gets 2,500,000 atomic units. The faucet pays 1,000 extra units in fees.
- `maxPerAddress` and `maxPerIp` are positive integer counts of successful payouts over the last `cooldownHours` (integer, 1–720). The token budget counts successful payouts over the last 24 hours. These limits apply per network.
- `minimumReserve` and `lowBalanceThreshold` use the same display precision. Both default to `"0"`. The reserve must remain after one payout and any fees in the same token. A positive threshold warns when the payout balance is at or below it. A warning alone allows claims to continue.
- `dailyFeeBudget` is a positive **integer string in atomic units of the fee currency** (up to 78 digits). The example budgets 0.4 tokens in fees. For Cosmos use `fee.denom` units and allow at least one `fee.amount`. For EVM and Ethermint use the native atomic unit, typically wei.

### Wallet and fee checks

Use a separate signer per network. For the example above, a balance of 7.501 tokens covers the payout, fee and reserve. If Cosmos charges another denom, the wallet needs 7.5 payout tokens plus 1,000 fee units in that denom. The service checks the two balances separately.

EVM and Ethermint estimate affordability with 21,000 gas and the current fee quote before a recipient is known. The recipient can change the gas requirement. Before signing, the adapter checks the prepared gas limit and price against both caps. It checks the balance using the transaction's fee upper bound, calculated by multiplying the gas limit by the EIP-1559 maximum fee per gas or the legacy gas price.

The balance response reports `status: "budget"` when either budget cannot cover the next standard transfer. When a rolling window determines the wait, `retryAt` is a Unix timestamp in milliseconds. An EVM estimate can change with the gas price and recipient.

Before broadcast, the ledger checks the network's rolling 24-hour fee budget as it saves the signed hash and fee upper bound. Even if the UI shows funds available, the service can still reject an over-budget transaction here without broadcasting it. The ledger counts the full bound even for pending and failed transactions. It uses settlement time when available and claim creation time otherwise. Actual fees can be lower.

**Upgrading an existing configuration.** Omit `dailyFeeBudget` to use `floor(dailyBudget / amount) × fee ceiling`. The ceiling is `fee.amount` for Cosmos and `maxGas × maxFeePerGas` for EVM and Ethermint. The example yields `400 × 1000 = 400000`. Set an explicit budget you can afford. Older ledger entries without fee data start at zero when migrated.

## Request limits and monitoring

Place `protection` beside `chains` in `config/chains.json`. Older files may omit the whole object. Each omitted field uses its default. All values are integers.

| Field | Default | Range | Effect |
| --- | --- | --- | --- |
| `requestsPerMinute` | 30 | 1–6000 | Claim attempts per visitor across networks in a rolling minute. |
| `failuresPerMinute` | 8 | 1–1000 | Invalid submissions or failed transfers in a rolling minute that trigger a cooldown. |
| `failureCooldownSeconds` | 120 | 1–3600 | Seconds to block the visitor after the failure limit. |
| `maxQueuePerChain` | 12 | 1–100 | Capacity including the one active transfer and all waiting claims on a network. |
| `maxQueueWaitSeconds` | 25 | 1–120 | Seconds before a waiting claim leaves the queue without signing. Active transfers continue. |
| `checkIntervalSeconds` | 30 | 10–120 | Live maintenance interval and probe cache lifetime in seconds. |
| `staleBlockSeconds` | 180 | 30–3600 | Seconds allowed without a height increase. Must exceed `checkIntervalSeconds`. |
| `pendingAlertSeconds` | 300 | 30–86400 | Age in seconds at which a pending claim triggers a `stalled` alert. |

Attempt limits live in process memory and reset on restart. Live payout quotas and budgets persist in SQLite. `TRUST_PROXY=railway` groups visitors by a digest of their IP. With `single-ip`, all visitors share the same IP limits.

Live maintenance runs at startup and then on the configured interval, including while payouts are paused. It checks RPC health, balances and pending receipts for enabled networks. A height regression or stale tip blocks new payouts on that network until a healthy check. Balance reads are cached for up to 10 seconds. In `config/site.json`, `refresh.balanceSeconds` controls browser refresh (15–600 seconds, default 60). Hiding the balance with `features.showBalance=false` keeps server checks active.

A broadcast with an uncertain outcome, a missing receipt or insufficient confirmations leaves the claim pending. This blocks further payouts **only on that network**. The alert never clears the claim or sends another payment. Keep the network enabled for recovery and use `paused` during investigation. Monitor structured `faucet_network` log events and follow the [security guide](security.md) for recovery.

## Validate changes

Run `pnpm check:config` and restart the local preview. Confirm the network, payout units and links. Use a fresh mock environment to exercise the form. Never fund the simulated faucet address. Follow the [deployment guide](deployment.md) to supply the operator's credentials and enable live mode.
