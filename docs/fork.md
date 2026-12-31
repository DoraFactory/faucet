# Run a faucet from a fork

[简体中文](fork.zh-CN.md) · [README](../README.md) · [Deployment](deployment.md) · [Upgrade skill](../.agents/skills/faucet-sync/SKILL.md)

Keep `main` aligned with the original repository. Deploy your fork's `deploy` branch, which adds your two public JSON files and any custom artwork. The application builds from source. [Forks of public repositories are public](https://docs.github.com/en/pull-requests/reference/forks). Keep all credentials out of commits, PRs and build inputs.

## 1. Fork once

On GitHub, choose **Fork** on the original repository. Review and enable the **Verify faucet** workflow in your copy. Use Node.js 22.17+ and the pnpm version in [package.json](../package.json). Replace the uppercase owner and repository names below. `origin` points to your fork and `upstream` points to the original. Stop if any command fails.

```sh
git clone --branch main https://github.com/FORK_OWNER/FORK_REPO.git my-faucet
cd my-faucet
git remote add upstream https://github.com/UPSTREAM_OWNER/UPSTREAM_REPO.git
git switch -c deploy
pnpm install --frozen-lockfile
pnpm config:init
```

`config:init` copies only missing files. Leave both `*.example.json` files and `public/branding/logo.svg` under upstream control. Use `pnpm check:upstream` on `main` to check that it contains only example configurations.

## 2. Configure and preview

- In [network settings](configuration.md), edit `config/chains.json`. Replace the examples with your testnets. Check chain ID, address format, receipt lookup support, token precision, fees, reserves and quotas. Use variable names for wallets and private RPCs. Leave at least one network enabled.
- In [branding settings](theming.md), edit `config/site.json`. For a custom logo, add a distinct file such as `public/branding/my-network.svg` and set both `logo` and `favicon` to `/branding/my-network.svg`. Keep `features.turnstile` enabled for public deployments.

Use a clean checkout without live variables or private environment files. Leave `FAUCET_CONFIG_DIR` and `FAUCET_USE_EXAMPLES` unset.

```sh
pnpm check:instance
FAUCET_MODE=mock pnpm dev
```

At [localhost:3000](http://localhost:3000), confirm **Demo mode**, branding, network names, amounts and limits. Stop the preview. Run these checks before the first push and after each change.

```sh
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:security
```

`test:instance` starts the built server in paused mock mode with your JSON. Mock mode skips Turnstile and uses an in-memory ledger. It cannot verify the live signer, RPC or persistent storage. Run these additional pre-deployment checks with registry access and a local Docker daemon.

```sh
pnpm check:deploy
pnpm test:docker
```

`check:deploy` includes a production dependency audit. `test:docker` builds the image locally and exercises recovery across containers using a disposable volume. `pnpm test:e2e` separately exercises the example networks in a browser. See the [deployment guide](deployment.md) for browser setup and how to check live settings in a protected checkout after a clean build.

## 3. Publish your branch and deploy

Stage any new public artwork by its exact path as well. Review the staged file names before committing.

```sh
git add config/site.json config/chains.json
git diff --cached --name-only
git commit -m "Configure the testnet faucet"
git push -u origin deploy
```

After CI passes, [select the fork's `deploy` branch in Railway](https://docs.railway.com/deployments/github-autodeploys), enable **Wait for CI** and build the root `Dockerfile`. Start in mock mode. Keep live secrets out of PR previews. Follow the [deployment guide](deployment.md) and review the names in [.env.example](../.env.example).

1. Use one replica with a persistent volume mounted at `/data`. Configure backups and `DATABASE_PATH=/data/faucet.db`. Keep a stable secret `IP_HASH_KEY` of at least 32 characters. Use `TRUST_PROXY=railway` only if a trusted edge overwrites `X-Real-IP` and clients cannot bypass it. Otherwise use `single-ip` for shared limits.
2. Provide runtime credentials for every enabled network, including paused networks. Turnstile defaults to enabled. Configure `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and `TURNSTILE_HOSTNAMES`. Use comma-separated exact hostnames approved in the widget, without schemes, paths, ports or wildcards.
3. Deploy with `FAUCET_MODE=live` and `FAUCET_PAUSED=true`. Live mode requires both real JSON files and rejects `FAUCET_USE_EXAMPLES=true`. Set Railway's health check to `/api/health`. A 200 response can include degraded networks, especially while paused. Inspect each network, verify its chain ID, sender, balance and fee currency, then redeploy with `FAUCET_PAUSED=false` when ready. The separate `/api/live` endpoint checks only the process.

For later settings changes, branch from the latest `origin/deploy` and open a PR back to your fork's `deploy`. Protect `deploy` by requiring a reviewed PR and a passing verification workflow. Keep reusable code changes separate and propose them upstream from a branch based on `main`. Never open an upstream PR from `deploy`.

## 4. Bring in upstream changes

Start with a clean worktree. On **your fork's `main`**, choose [Sync fork → Update branch](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork). Alternatively, use the following commands. Stop on divergence or a failed check. Inspect unexpected commits instead of forcing an update.

```sh
git fetch origin &&
git fetch upstream &&
git switch main &&
git merge --ff-only origin/main &&
git merge --ff-only upstream/main &&
test "$(git rev-parse HEAD)" = "$(git rev-parse upstream/main)" && git push origin main
```

In either case, fetch the updated fork. Choose an unused branch name for each upgrade.

```sh
git fetch origin &&
git switch --no-track -c sync-upstream origin/deploy &&
git log --oneline HEAD..origin/main &&
git merge --no-ff --no-commit origin/main
```

If Git reports that everything is up to date, skip the PR. Otherwise review the incoming code, workflow and build changes before running scripts.

1. Read the [changelog](../CHANGELOG.md) and compare changes in `config/*.example.json` with your own JSON. Apply required fields selectively. Keep each existing network's `id` stable to preserve quota history.
2. List conflicts with `git diff --name-only --diff-filter=U`. Resolve and stage the affected paths individually. Preserve instance settings and the updated examples. If the migration is unclear, use `git merge --abort` before committing.
3. Run `pnpm install --frozen-lockfile` and repeat the checks in section 2. Stage any migrated JSON, review staged paths, run `git commit`, then `git push -u origin sync-upstream`.
4. Open a PR with **your fork** as the base repository, **deploy** as the base branch and **sync-upstream** as the head. Wait for checks and review. If a merge triggers a live deployment, complete the preparation below before merging. Use **Create a merge commit** to retain upstream history.

## 5. Upgrade a running instance

**Review the configuration in the PR.** `config:init` leaves existing settings in place. In particular, an old explicit `features.turnstile=false` still disables verification. Review the three Turnstile variables above and the new [network defaults](configuration.md).

- Networks default to enabled and unpaused. For maintenance use `paused: true` to continue checking pending receipts. Setting `enabled: false` also stops monitoring and recovery. EVM and Ethermint default to one confirmation. Select the depth for each testnet.
- Omitted `protection` fields inherit request, queue and monitoring limits. `claim.minimumReserve` and `claim.lowBalanceThreshold` both default to `"0"` in display tokens. Set each network's reserve and warning level explicitly.
- `claim.dailyFeeBudget` uses **atomic units of the fee currency**. If omitted, the fallback multiplies the number of whole payouts covered by the daily token budget by the per-transaction fee ceiling. Review this separately from `claim.dailyBudget`.

**Before deploying to the existing volume**, pause claims and verify the pause. Record any pending transfers, stop all ledger writers and take a consistent backup. A paused server still records receipts. Preserve the network IDs, `IP_HASH_KEY`, volume and database path. Keep `FAUCET_PAUSED=true` for the first start of the new version.

The first startup migrates SQLite in place, adding `settled_at` and `fee_upper` where missing. Older settled claims keep their reservation times. Historical fee bounds start at zero. Account for fees from the preceding 24 hours and outstanding transfers before reopening. Verify the deployed revision, mounted ledger and each network as in section 3. Follow the [recovery guide](security.md) for pending payments. A timeout never authorizes a resend.

If an upgrade fails, keep payouts paused or stop the service. Preserve the volume and check SQLite schema compatibility before rolling back to a known working revision. Never test an upgrade with a live payout.
