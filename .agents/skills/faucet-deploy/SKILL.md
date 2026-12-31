---
name: faucet-deploy
description: Deploy a testnet faucet fork from source on Railway or Docker, check persistence and recover from a failed rollout. 用于从 Fork 源码部署水龙头到 Railway 或 Docker、检查持久卷与健康状态或回滚版本。
---

# Deploy a testnet faucet

Reply in the user's language. Locate the checkout containing the project's `Dockerfile`, `docker-compose.yml` and `check:deploy` script. If only this skill was downloaded, obtain the matching app from the user's trusted fork or release. Ask for the path or URL if necessary. Verify the intended app, environment and mode before making external changes. A guide request needs no external changes.

## Prepare a release

1. Read `docs/fork.md`, `docs/deployment.md` and `docs/security.md`. Identify the fork's reviewed `deploy` revision and the previous known-good commit. Check both public JSON files and custom artwork. Resolve missing settings using the setup guide. For upgrades check `CHANGELOG.md`, data compatibility and backups before rollout.
2. Use a clean checkout without private environment files or live credentials. Run `pnpm install --frozen-lockfile`, `pnpm check:instance`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:instance` and `pnpm check:deploy`. Use `pnpm test:docker` with a local Docker daemon to verify container recreation on a disposable volume. Record skipped checks and audit failures. Resolve blockers before enabling live payouts.

CI runs `pnpm skills:pack` as a packaging check. Deploy from the reviewed source branch without waiting for an Actions artifact. For an authorized release that includes skills, build the four ZIPs locally from that revision and attach only those files from `artifacts/`.

## Build from source

- **Railway** — connect the operator's fork, choose `deploy` as the trigger branch and the directory containing `Dockerfile` as the root. Verify the push workflow is active and enable **Wait for CI** for an authorized rollout. Keep the default start command and assigned `PORT`. Set the health check to `/api/health` with a 120-second timeout in service settings. Restrict rollout access and keep live variables away from PR previews and untrusted code. Builds can receive sealed variables.
- **Docker** — use the provided Compose file. For a local mock without `.env.docker`, use `docker compose up --build --wait` and check `http://127.0.0.1:3000/api/health`. For a live installation, follow the runtime variables and proxy guidance in `docs/deployment.md`.

For live Docker or Railway use one replica, a writable persistent volume mounted at `/data`, `DATABASE_PATH=/data/faucet.db` and both instance JSON files. Verify the target mount separately from local tests. Separate environments and dedicate one low-balance test wallet to each chain. Use runtime secret storage for the wallet and RPC variables, a stable `IP_HASH_KEY` and the Turnstile secret. Turnstile defaults on. Verify `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and exact comma-separated `TURNSTILE_HOSTNAMES` for the final domains. Discuss variable names only. Never use secrets in commands, chat, repository files or build arguments. Avoid expanded Compose output and raw logs.

## Verify and recover

Start in mock mode unless live operation is authorized. For live rollout, begin paused with `FAUCET_MODE=live` and `FAUCET_PAUSED=true`. Check the trusted proxy, public sender, fee reserve and balance. `/api/live` reports process liveness. Inspect `/api/health` for readiness, `degraded` and individual network statuses. A successful response can include paused, over-budget, low-balance or unavailable networks. Each probe waits up to 2.5 seconds in readiness. If a network times out, check it again after the background probe completes. Review each before unpausing. Unpause by redeploying only when authorized. A live transfer needs separate authorization. Stop after one authorized submission.

If a rollout fails, pause claims and preserve the volume. With authorization redeploy the previous compatible revision. For a stalled payment use `docs/security.md`. Continue reconciliation while paused, never resend on timeout, and require independent evidence, stopped writers, a backup and explicit authorization before offline resolution.

Report the mode, checked revision, deployment status, public service URL if available, persistence evidence, missing variable names and remaining risks. Clearly distinguish a prepared deployment from a running service.
