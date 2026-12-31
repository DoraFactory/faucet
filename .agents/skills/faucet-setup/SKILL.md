---
name: faucet-setup
description: Set up a GitHub fork of this TypeScript testnet faucet, configure Cosmos SDK, EVM or Ethermint networks, customize branding and preview claims in mock mode. 用于首次 Fork 水龙头、配置测试网和领取规则、更换品牌或模拟预览。
---

# Configure a testnet faucet

Reply in the user's language. A downloaded skill requires the matching app source. Locate the user's fork or trusted upstream URL. Ask for a missing path or URL only when necessary. For updates to an existing fork, see `docs/fork.md` or use `$faucet-sync` if installed.

Never solicit, display or store a mnemonic, private key, authenticated RPC URL or Turnstile secret. Work with environment variable **names** only. Do not open private environment files. If a user shared a credential, omit it from replies and recommend replacement before use.

The checkout includes all four skills under `.agents/skills/`. For a standalone copy, run `pnpm skills:pack` with `zip` installed and use `artifacts/faucet-setup.zip`, or use a matching GitHub Release asset if available. CI verifies packaging without uploading the ZIPs.

## Start or reuse an instance

1. For a new GitHub installation, follow `docs/fork.md`. Use **Fork** on the trusted upstream, clone the user's fork as `origin`, then add the original repository as `upstream` if missing. Verify existing remotes without displaying credentials. Forks of public repositories are public. Only create a fork, push or open a PR when authorized. A guide request needs no repository changes.
2. Keep `main` aligned with upstream. In a clean new clone on `main`, run `git switch -c deploy`. For an existing installation, work from its current deployment branch on a separate change branch. Preserve uncommitted work. For a local preview without Git, use a separate working copy.
3. Check `package.json` for the matching scripts and pinned pnpm. In a trusted checkout without private environment files, run `pnpm install --frozen-lockfile` if needed. For initial configuration run `pnpm config:init` to copy only missing JSON files. Skip initialization for an example-only demo.

## Change only what was requested

- Consult `docs/configuration.md` or `docs/theming.md`. Run `pnpm check:security` before inspecting existing settings when available. Inspect public fields only. Preserve unrelated customizations and upstream examples.
- For branding, edit `config/site.json`. Prefer a single `theme.primary` override. The default `/branding/logo.svg` is the Dora mark. Give reviewed artwork a new filename under `public/branding/` and point both `logo` and `favicon` at it, e.g. `/branding/my-network.svg`. Verify text and focus states on mobile and desktop. Avoid raw HTML, injected CSS or third-party tracking.
- For a localized, dynamic subtitle, omit `description`. For custom wording keep `{symbol}` and `{network}` even on a single chain so the text follows its `token.symbol` and `name`. Preserve intentional static text. Review `language`, `colorMode`, `announcement`, `refresh.balanceSeconds`, `features.rememberNetwork` and `features.showClaimCountdown` when requested. In a mock preview verify the selected network and subtitle on load and after switching.
- For networks, edit `config/chains.json`. Match an example by `type`. Verify public network ID, RPC, symbol, decimals, smallest denom, browser link, fee and address format against the operator's testnet details. Ask only for missing public data. Keep one entry for a single network. Remove unrelated examples from a live configuration. Keep each existing `id` stable because quotas depend on it.
- Configure `claim.amount`, `dailyBudget`, `minimumReserve` and `lowBalanceThreshold` in display tokens. Cosmos `fee.amount` and `claim.dailyFeeBudget` use atomic units of the fee currency. Use decimal strings and check conversions with integer arithmetic. Review per-address and IP quotas, independent request limits under `protection`, chain pauses and EVM confirmation counts. Use `rpcEnv` for a private RPC and independent wallet variable names per chain.
- Live mode requires both instance JSON files. Leave `FAUCET_USE_EXAMPLES` unset. Turnstile defaults on. Supply the names `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and `TURNSTILE_HOSTNAMES` (comma-separated exact hosts) in the handoff alongside `IP_HASH_KEY`, persistent `DATABASE_PATH` and a trusted `TRUST_PROXY` policy. Follow `docs/deployment.md`.

## Check and hand off

Run `pnpm check:instance` for a configured fork, or `pnpm check:upstream` for a clean example checkout. For a release preview, run `pnpm build` and `pnpm test:instance` in the configured fork. The generic `pnpm test:e2e` suite uses examples.

For a requested instance preview, unset `FAUCET_CONFIG_DIR` and use `FAUCET_MODE=mock FAUCET_USE_EXAMPLES=false pnpm dev` without wallet secrets or production data. Verify an empty address field. Use a temporary test-only recipient for automation or the operator's own public address for manual mock claims. Keep sample recipients out of the UI, API and configurations. Leave the server stopped for configuration-only requests.

Report changed files, effective amounts, checks, required variable **names** and unresolved choices. For an authorized commit, stage only the two public JSON files and intended new brand assets. An authorized first push uses `git push -u origin deploy` and may trigger a rollout. For deployment follow `docs/security.md` and `docs/deployment.md` or the corresponding installed skills. Keep setup in mock mode.
