---
name: faucet-security
description: Review this TypeScript faucet for sensitive data exposure, payout limits, stalled transactions and deployment risks. 用于测试网水龙头上线前安全检查、助记词泄漏排查、待确认交易核验与发币风险审查。
---

# Review faucet safety

Reply in the user's language. Locate the target checkout with `config/chains.example.json` and `check:security` in `package.json`. If only this skill was downloaded, obtain the relevant fork or ask for its path or URL. Audit the operator's actual deployment revision. State any limitations when only clean release sources are available.

## Minimize exposure

- Never request, print or paste credentials, source excerpts containing them, private environment files, database contents, raw logs, or unredacted build output. Avoid commands that dump process variables, resolved Compose configuration, full diffs or secret values. Use file names, key names, counts and sanitized diagnostics.
- Use a trusted checkout without live secrets for dependency installation, builds and tests. Review unfamiliar scripts before executing them. No operation in this review should broadcast a transaction, rotate a wallet, change access controls, deploy or edit files unless separately authorized.

## Gather evidence

1. Read `docs/security.md`, `docs/fork.md` and the script definitions. Check the branch and intended config paths. For the generic `main` mirror run `pnpm check:upstream`. For a fork's `deploy` or upgrade candidate run `pnpm check:instance` against its public JSON files. Run `pnpm check:security` and the relevant `pnpm test` suite. If runtime settings select an external configuration directory, review it separately. The checkout scan cannot cover unrelated files.
2. Inspect tracked paths, ignore rules, Docker build inputs, CI permissions, preview environments, logging and the browser's public data. Fork contents may be public. Keep live variables inaccessible to untrusted builds, PRs and previews. Review historical exposures separately. For release review, run `pnpm build`, repeat the security scan to include browser assets and run `pnpm test:instance` for configured forks. The `pnpm test:e2e` browser suite forces examples. Use `pnpm check:deploy` in a trusted target environment when available. Mark unavailable checks explicitly.
3. Verify both public JSON files for live mode. Check chain IDs, exclusive signers, address normalization, trusted IP source, request/failure limits and chain pauses. Check Turnstile (default on), exact `TURNSTILE_HOSTNAMES` and the `claim` action. Verify idempotency on disconnect, concurrent requests and failed ledger writes.
4. Check the rolling payout budget in display tokens and `claim.dailyFeeBudget` in atomic fee units separately. Review signed fee upper bounds including failures. Check one writer, persistent SQLite storage, backups and ledger compatibility with rollback. Docker and Railway need a persistent `/data` mount. `pnpm test:docker` verifies a disposable local volume only.

When reviewing a skill release, run `pnpm skills:pack` in the trusted checkout. Verify each ZIP in `artifacts/` contains only the matching skill's `SKILL.md` and `agents/openai.yaml`. CI checks packaging without publishing the archives.

## Pending transfers

Use `docs/security.md`. Inspect sanitized network alerts and cross-check readiness in `/api/health`. Background receipt checks continue for enabled networks when payouts are paused. If authorized to inspect the ledger, use `pnpm claims list` or `node /app/scripts/claims.mjs list` with the correct `DATABASE_PATH`. Keep identifiers local. Report counts and ages only.

No manual changes during a review. For a separately authorized resolution, require proof of the exact transaction outcome from independent sources. A timeout or missing receipt is inconclusive. Pause payouts, stop all writers, back up the volume and recheck the pending match. Only then follow the documented offline `resolve` procedure with an evidence ticket. Never clear the ledger or resend a transfer to unblock a network.

## Report

Rank concrete findings by impact. For each, state the affected file or setting, impact, fix and verification. Separate confirmed issues, deployment assumptions and untested paths. Never certify a deployment solely from a passing scanner. If a signer may have leaked, advise pausing payouts and replacing the wallet through the operator's secure process. Do not ask to see the old or new credential.
