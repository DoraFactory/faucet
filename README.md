# Testnet Faucet

[简体中文](README.zh-CN.md) · [Fork and sync](docs/fork.md) · [Networks](docs/configuration.md) · [Branding](docs/theming.md) · [Deployment](docs/deployment.md) · [Security](docs/security.md)

Run a faucet for one or more Cosmos SDK, EVM or Ethermint testnets. Users paste a public address to request native tokens. The server signs transfers and records claims in SQLite. No wallet connection is required.

**Fork the source and maintain two public JSON files.** Keep your fork’s `main` aligned with upstream and deploy from `deploy`. Railway or Docker builds the application from your checkout. No prebuilt faucet image is required.

![Multi-network claim page](docs/images/faucet.png)

[Mobile preview](docs/images/mobile.png) · [Single network with a custom theme](docs/images/single-network.png) · [Chinese dark mode with an announcement](docs/images/localized.png)

## Try it locally

Use Node.js 22.17+ and the pnpm version in [package.json](package.json). Run these commands at the root of a clean checkout without private environment files.

```sh
pnpm install --frozen-lockfile
FAUCET_MODE=mock pnpm dev
```

Open [localhost:3000](http://localhost:3000) and look for **Demo mode**. Without local JSON the page uses example networks. Mock mode shows a fixed balance and simulates claims in memory without signing or running Turnstile. Never send funds to a mock address.

Live mode queries the selected network's RPC for the balance. The server caches readings for 10 seconds. The page refreshes every 60 seconds by default, on demand and when the window regains focus. After an interruption, open the same network in the same tab to look up the original request. If the server has no record and the browser has no hash, the user can retry that request manually within 24 hours. The page never resubmits automatically.

## 1. Fork and configure

Choose **Fork** on GitHub. [Forks of public repositories are public](https://docs.github.com/en/pull-requests/reference/forks). Review and enable the [Verify faucet](.github/workflows/verify.yml) workflow in your fork. Replace the uppercase owner and repository names below. Use these commands once for a new fork.

```sh
git clone --branch main https://github.com/FORK_OWNER/FORK_REPO.git my-faucet
cd my-faucet
git remote add upstream https://github.com/UPSTREAM_OWNER/UPSTREAM_REPO.git
git switch -c deploy
pnpm install --frozen-lockfile
pnpm config:init
```

`config:init` copies only missing files. Leave `*.example.json` and the default artwork unchanged.

| Your files on `deploy` | What to change |
| --- | --- |
| [config/chains.json](docs/configuration.md) | Replace the [sample networks](config/chains.example.json) with your testnets. Verify chain ID, RPC, address format, token units, fees and confirmations. Keep existing network IDs stable. |
| [config/site.json](docs/theming.md) | Customize the name, links, colors, logo and favicon in the [site example](config/site.example.json) you copied. Omit `description` for a subtitle that follows the selected network and token. |
| `public/branding/` (optional) | Add a uniquely named asset and reference it as `/branding/my-network.svg`. |

Set `language` to `zh-CN` for Simplified Chinese and `colorMode` to `system` to follow the device theme. Use `announcement` for a banner and `refresh.balanceSeconds` for the refresh interval. You can disable `rememberNetwork` and `showClaimCountdown` under `features`.

**Plan two budgets per network.** Use display units for `claim.dailyBudget`, `minimumReserve` and `lowBalanceThreshold`. Use the fee currency's smallest unit for `claim.dailyFeeBudget`. Each budget covers a rolling 24 hours. Transactions recorded as signed count at their maximum fee even if they fail. Top-level `protection` controls request rates, failure cooldowns, per-chain queues and monitoring intervals.

**Keep credentials out of Git, builds, screenshots and AI prompts.** Use variable names in JSON. Supply values privately at runtime. See [.env.example](.env.example) and the [security checklist](docs/security.md).

## 2. Verify and deploy

Preview your changes with `FAUCET_MODE=mock pnpm dev` and leave `FAUCET_USE_EXAMPLES` and `FAUCET_CONFIG_DIR` unset. Stop the preview before running the checks.

```sh
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:deploy
```

`test:instance` boots the built server with your two JSON files in paused mock mode. `check:deploy` scans client assets and needs registry access to audit production dependencies. CI also runs `pnpm test:e2e` and `pnpm test:docker`. The Docker test uses a disposable volume to verify that pending claims, cooldowns and fee records survive container replacement.

Commit only the two JSON files and your new public assets. Push `deploy` to your fork. Follow the [first push and upgrade walkthrough](docs/fork.md) for exact commands.

- **Railway** — Connect your fork’s [deploy branch](https://docs.railway.com/deployments/github-autodeploys). Use the root [Dockerfile](Dockerfile), one replica, a persistent volume at `/data` and health check `/api/health`. Keep live variables out of PR previews.
- **Docker Compose** — Run `docker compose up --build --wait` to preview a clean checkout locally. Keep the named volume on upgrades.

Start in mock mode. Follow the [deployment guide](docs/deployment.md) to set up a dedicated testnet signer, `IP_HASH_KEY`, a trusted `TRUST_PROXY` policy and backups. Before switching to `FAUCET_MODE=live`, review these requirements.

1. Provide both instance JSON files and unset `FAUCET_USE_EXAMPLES`. In containers, set `DATABASE_PATH=/data/faucet.db`. Startup checks for a writable mount. Run one instance.
2. Turnstile defaults on. Set `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and `TURNSTILE_HOSTNAMES`. List exact hostnames separated by commas without schemes, ports or paths.
3. Start with `FAUCET_PAUSED=true`. Check each network's balance, address, RPC and receipt lookup before opening claims.

### Operations and recovery

- `/api/live` checks the process. `/api/health` reports network status. With partial availability it returns HTTP 200 and `degraded: true`. Inspect `networks` for details. It returns 503 if all networks are unavailable or the ledger cannot be read. Readiness waits up to 2.5 seconds per network in parallel.
- Use `paused: true` to suspend one chain while continuing balance checks and receipt reconciliation. Setting `enabled: false` hides the network and stops reconciliation. Resolve pending transfers before disabling a chain.
- By default, the service checks pending transactions every 30 seconds and logs an alert after 5 minutes. An uncertain transaction keeps that chain locked while others continue. Set `DATABASE_PATH` to the existing ledger and run `pnpm claims list` to inspect it. [Manual resolution](docs/security.md) requires independent evidence, a stopped service and a backup.

## 3. Bring in upstream updates

1. On your fork’s **main**, choose [Sync fork → Update branch](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork). `pnpm check:upstream` verifies that `config/` contains only the two examples.
2. From a clean checkout, fetch `origin`, create an upgrade branch from `origin/deploy` and merge `origin/main` into it. Review incoming code, the [changelog](CHANGELOG.md) and example changes before running scripts. Migrate your JSON as needed.
3. Reinstall locked dependencies and rerun the checks above. Open a PR into **your own fork’s deploy**. Use **Create a merge commit** after review to preserve upstream history. Check the deployed revision and health.

See [sync commands, conflict resolution and rollback](docs/fork.md). Pause payouts, stop the service and back up the volume before upgrading an existing instance. Startup adds SQLite columns automatically. Old records have no historical fee data and migrate with zero fees. Allow separately for fees from the last 24 hours and pending transactions before resuming.

## Optional AI skills

The [four skills](.agents/skills/) ship with the source and are ready to use in a checkout. **Verify faucet** tests packaging on every CI run. The ZIPs stay on the runner and are never uploaded as Actions artifacts.

For a separate ZIP, install `zip` and run `pnpm skills:pack` from the project root. This creates one archive per skill in `artifacts/`, such as `artifacts/faucet-setup.zip`. If a GitHub Release includes skill ZIPs, you can also download the one matching your version. Extract it into the matching checkout’s `.agents/skills/` directory. Each archive contains the guide and tool metadata. You still need the project source.

| Skill | Example request |
| --- | --- |
| [faucet-setup](.agents/skills/faucet-setup/SKILL.md) | `$faucet-setup Walk me through a fork and configure one EVM testnet on deploy with my logo.` |
| [faucet-security](.agents/skills/faucet-security/SKILL.md) | `$faucet-security Review the release and claim limits without printing secrets.` |
| [faucet-deploy](.agents/skills/faucet-deploy/SKILL.md) | `$faucet-deploy Prepare Railway deployment from deploy and check the volume mount and health endpoint.` |
| [faucet-sync](.agents/skills/faucet-sync/SKILL.md) | `$faucet-sync Check upstream changes, preserve my configuration and prepare a local upgrade branch for review.` |

## License

The software is available under the [MIT License](LICENSE). The Dora logo and brand marks shown in examples and screenshots are excluded. Use your own artwork or obtain permission to use another brand.
