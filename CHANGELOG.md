# Changelog

[Upgrade a fork](docs/fork.md) · [升级自己的 Fork](docs/fork.zh-CN.md)

## Unreleased

## 1.0.0 — 2026-12-31

### First source release

- Configure Cosmos SDK, EVM and Ethermint testnets with public JSON. Customize the theme, logo and network-aware subtitle. Preview claims in memory before connecting a testnet signer.
- Build from the fork's source with the included Dockerfile. Keep public instance settings on `deploy`. Use `pnpm config:init` once, then `pnpm check:instance` and, after building, `pnpm test:instance`.
- Upstream and deployment branches have separate CI checks. The four bundled skills cover setup, safety, deployment and upstream sync. CI runs `pnpm skills:pack` without uploading Actions artifacts. Run the same command locally to generate the four ZIPs in `artifacts/`.
- Claims use durable request IDs and a rolling token budget. A second budget limits recorded fees even on failure. Bounded signing queues, request throttles and verification checks run before broadcast.
- Track network health, block progress, low funds and pending transactions independently. Pause one network without stopping receipt checks. Use `pnpm claims list` and the [recovery guide](docs/security.md) to investigate stuck transfers.
- Configure English or Simplified Chinese, light or dark appearance, announcements, refresh intervals, network memory and countdowns. Interrupted requests can resume status checks in the same browser tab.

### Configuration and ledger compatibility

Live mode requires both regular instance JSON files, with `FAUCET_USE_EXAMPLES` unset. Turnstile defaults on when omitted. If enabled it now requires exact `TURNSTILE_HOSTNAMES` alongside both keys. Containers require a writable volume at `/data`. Keep existing network IDs and review the new [fee budget defaults](docs/configuration.md).

Pause, stop writers and back up the volume. Startup adds `settled_at` and `fee_upper` automatically. Existing settlements keep their original reservation times. Old fee records default to zero. Reserve separately for prior fees and pending claims. New cooldowns start at confirmation. Before rollback, check ledger compatibility and preserve all newer payments.

真实模式必须提供两份正式 JSON 文件，取消设置 `FAUCET_USE_EXAMPLES`。Turnstile 默认开启，启用时除两个密钥外还需填写精确域名 `TURNSTILE_HOSTNAMES`。容器必须挂载可写的 `/data` 持久卷。保留网络 ID，并核对[手续费预算默认值](docs/configuration.zh-CN.md)。

升级前暂停发放、停止写入并备份持久卷。首次启动自动增加 `settled_at` 和 `fee_upper`。旧记录沿用预留时间，历史手续费按零迁移。请单独预留历史手续费和待确认交易的费用。新领取从确认时开始计算冷却。回滚前核实账本兼容性，并保留升级后发生的所有支付记录。

## Release checklist for maintainers

1. Record new defaults, required settings, migration steps and backward compatibility of the ledger for each release. Prefer optional fields with defaults. For breaking changes, include a tested migration and a rollback plan.
2. Set `package.json` to the intended version. Replace `Unreleased` above with the version and release date and open a fresh unreleased section. Verify a clean `main` with `pnpm check:upstream` and the [CI suite](.github/workflows/verify.yml).
3. Tag the reviewed commit as `v<version>`. The workflow checks that a version tag matches `package.json`, tests the source and packages the skills. Publish the source and release notes after validation. Forks can merge the corresponding commit into their own deployment branch.
