# Deploy one faucet instance

[中文](deployment.zh-CN.md) · [Network settings](configuration.md) · [Security and recovery](security.md)

Use one server, one persistent volume and a separate testnet wallet per chain. The [Dockerfile](../Dockerfile) builds a [Next.js standalone server](https://nextjs.org/docs/app/api-reference/config/next-config-js/output) on Node 24. The entrypoint prepares the volume and starts Node as the unprivileged `node` user. The image includes public assets and JSON configuration. Rebuild it after changing those files.

## 1. Verify the source

Build from a clean checkout of the [fork's deployment branch](fork.md) containing `config/site.json` and `config/chains.json`. Keep production secrets and private environment files out of this build.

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

`check:instance` checks the checkout's public configuration and scans for exposed secrets. `test:instance` checks the built server's health, page and networks in paused mock mode. Both use the local `config/` regardless of runtime overrides. They never validate a live signer.

`check:deploy` checks the active configuration and browser build, then audits production dependencies for high or critical advisories. The audit needs registry access. To check live settings, run it **after** the build in a protected source checkout with runtime variables injected securely. Like `check:config` and `check:security`, it loads existing `.env.local` and `.env` files. The runtime image omits build tools. Verify RPC connectivity and signer addresses on the paused live service.

`test:docker` needs a local Docker daemon. It builds the runtime image and uses an isolated, disposable volume to verify the mount checks, pending transaction recovery, cooldown and fee accounting across containers. It also tests the claims CLI, mock page, assets and probes. No live wallet or production volume is needed. Check persistence again on the target deployment.

To test the browser flow against the compiled mock server, run `pnpm exec playwright install chromium` once, then `pnpm test:e2e`. If Chrome is already installed, use `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome pnpm test:e2e`. The browser suite sets `FAUCET_USE_EXAMPLES=true` for its mock server. Preview custom networks separately.

After building, `pnpm start` runs the standalone server on `127.0.0.1:3000` by default. Override its address with `FAUCET_HOST` and port with `PORT`. For a custom configuration directory, set `FAUCET_CONFIG_DIR` to a trusted path containing both public JSON files. With standalone live hosting, set `DATABASE_PATH` to an absolute file path on durable storage outside the build directory.

## 2. Set runtime variables

See [.env.example](../.env.example) for names. A fresh checkout can serve a mock preview without any environment file. Mock claims use in-memory storage, reset on restart and skip Turnstile.

| Variable | Live setting |
| --- | --- |
| `FAUCET_MODE` | Set to `live` for real testnet transfers. Provide both `config/site.json` and `config/chains.json` as regular files. Unset `FAUCET_USE_EXAMPLES`. Live mode rejects `true` and never falls back to examples. |
| `FAUCET_PAUSED` | Start with `true` to block new payouts while receipt checks continue. Change to `false` and restart to accept claims. |
| `DATABASE_PATH` | Use `/data/faucet.db` in containers with a persistent mount at `/data`. The Docker entrypoint defaults to this path in live mode. |
| `TRUST_PROXY` | Choose `railway` only behind a trusted edge that overwrites [X-Real-IP](https://docs.railway.com/networking/public-networking/specs-and-limits). Block any bypass. Otherwise choose `single-ip`, which shares one IP allowance among all visitors. `none` is for mock previews. |
| `IP_HASH_KEY` | Secret random value of at least 32 characters. Generate it with a password manager. Keep it stable across restarts to retain IP quotas. |
| Wallet and RPC variables | Use the names in each enabled chain's `wallet` and `rpcEnv`, including paused chains. Replace example endpoints with real HTTPS testnet RPCs. Verify the sender, payout and fee budgets before funding it with test tokens and a fee reserve. |
| `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_HOSTNAMES` | All three are required when `features.turnstile` is enabled. Configure the public site key and private secret. List exact [approved hostnames](https://developers.cloudflare.com/turnstile/additional-configuration/hostname-management/) separated by commas, without schemes, ports, paths or wildcards. |

**Public access.** Keep Turnstile enabled. The default and example are `true`. Review existing forks for an explicit `false`. Choose stable HTTPS hostnames before launching live and configure them in both the widget and `TURNSTILE_HOSTNAMES`.

**Live storage.** Docker and Railway require a writable persistent volume mounted exactly at `/data`. Keep the database directly under that mount alongside its SQLite sidecars. Startup rejects missing mounts, temporary filesystems such as `tmpfs`, and symlinked database files. Back up the volume before updates and review the [ledger migration](security.md) before resuming payouts.

## 3A. Docker Compose

Use Docker Compose 2.30+ with the provided [Compose file](../docker-compose.yml). A clean checkout without `.env.docker` runs mock mode.

```sh
docker compose up --build --wait
curl --fail http://127.0.0.1:3000/api/live
curl --fail http://127.0.0.1:3000/api/health
```

The host port is bound to loopback. Set `FAUCET_PORT` before starting to change it. For public access, put a trusted HTTPS proxy in front. For live operation, create a private `.env.docker` with restrictive permissions and the variables above. Compose uses raw values, one `NAME=value` per line without surrounding quotes. Recreate the container after changes. Keep the named volume `faucet-data` across updates. `docker compose down` preserves it. Never use the volume removal option on a live ledger.

## 3B. Railway

1. Connect your fork and select [`deploy` as the trigger branch](https://docs.railway.com/deployments/github-autodeploys). Enable **Wait for CI** with the verification workflow active. Select the directory containing the [Dockerfile](https://docs.railway.com/builds/dockerfiles) as the source root. Keep the default start command and a single replica. Keep live variables out of preview environments.
2. Attach a [persistent volume](https://docs.railway.com/volumes) at `/data` before enabling live mode. Check that Railway supplies `RAILWAY_VOLUME_MOUNT_PATH=/data`. Correct the mount if needed. Configure [backups](https://docs.railway.com/volumes/backups). Expect brief downtime during volume-backed redeploys.
3. Set variables in the target service. Use [sealed variables](https://docs.railway.com/variables) for credentials and `IP_HASH_KEY`. Sealing hides values in the UI and API. Builds and deployments still receive them, so deploy only reviewed code. The Dockerfile declares no credential build arguments.
4. Keep Railway's assigned `PORT`. In service settings select an [HTTP health check](https://docs.railway.com/deployments/healthchecks) at `/api/health` with a 120-second timeout. Set the restart policy to on failure, up to three retries. [railway.json](../railway.json) records these settings for legacy services. New services require dashboard settings or [Railway IaC](https://docs.railway.com/infrastructure-as-code).
5. Provision the HTTPS domain and register it with Turnstile before enabling live mode. Redeploy with `FAUCET_MODE=live` and `FAUCET_PAUSED=true`. Verify the volume, branding, network selection, chain IDs, sender addresses and balances. Review each network’s health before unpausing with a redeploy.

## 4. Verify and recover

| Probe | What it verifies |
| --- | --- |
| `GET /api/live` | The process responds. This probe skips the ledger and RPCs. |
| `GET /api/health` | The deployment probe checks the ledger and enabled networks. Checks run in parallel. A network that takes longer than 2.5 seconds is unavailable for this check while the shared probe continues. A failed ledger check or all networks unavailable yields HTTP 503. With a working ledger and at least one reachable network it returns HTTP 200. Inspect `degraded` and `networks` for outages, maintenance, pending transfers, exhausted token or fee budgets and balance warnings. |
| `GET /api/network?chain=<id>` | Per-network status and any address or balance enabled for public display. Use the configured chain `id`. |

A temporary RPC outage on one chain leaves the process running. Paused networks can produce `degraded: true` during a healthy rollout. Monitor status changes and route overdue payment warnings to an operator. Live background checks default to every 30 seconds with a pending alert after 300 seconds.

Exercise repeated submissions in mock mode. A live test needs separate authorization and spends test tokens and fees. Never resend on timeout. For a pending payment, explicitly set `DATABASE_PATH` to the existing ledger. Use `pnpm claims list` in a source checkout or `node /app/scripts/claims.mjs list` in the runtime image. The CLI skips environment files.

Before manual resolution, verify the result independently, pause payouts, stop **all** ledger writers and back up the volume. On Railway or Docker, use an offline maintenance shell with the same volume attached. A paused running server still writes receipt updates. Follow the [recovery procedure](security.md) to record evidence and restart paused.
