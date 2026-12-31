# Payout safety

[中文](security.zh-CN.md) · [Deployment](deployment.md) · [Configuration](configuration.md)

Use a dedicated, low-balance testnet wallet per chain. Keep mainnet funds and production signers out of this application. The running server can access the signer, so restrict access to the host, deployment environment and release pipeline.

## Before enabling claims

- Verify the chain ID, RPC operator, account prefix, signer address, native decimals, fee currency and per-claim amount against independent testnet documentation. Check that your RPC supports receipt queries. Review both payout and fee budgets and keep a separate fee reserve.
- Store signing material, private RPC URLs and the Turnstile secret in the runtime secret store. Keep them out of JSON, public assets, `NEXT_PUBLIC_*`, Docker build arguments, logs, support tickets and AI prompts. A wallet variable name is safe to share. Its value is private.
- Only trust a client IP header that the final reverse proxy overwrites. Block direct access to the origin before trusting the proxy. Users on one network may share an IP. Review request and failure limits under `protection` separately from successful claim limits.
- [Turnstile](https://developers.cloudflare.com/turnstile/get-started/) defaults to enabled. Check existing `features.turnstile` values on upgrade. An explicit `false` still disables it. With Turnstile enabled, live operation needs `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and `TURNSTILE_HOSTNAMES`. Restrict the widget to approved hostnames and list exact hosts separated by commas, without schemes, ports or wildcards. The server [checks the token](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/), the `claim` action and the hostname.
- Use one process per SQLite ledger and one writer per wallet. Protect the database and backups as operational data. Verify that a replacement container can read the same ledger on the persistent volume. Keep network IDs stable. Renaming one changes the quota namespace.

## Review a release

In a clean [deployment checkout](fork.md) without live credentials, review both JSON files and run the following checks. Use `pnpm check:upstream` on the generic branch and skip the instance smoke test there.

```sh
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:security
```

Run `pnpm check:deploy` against the intended environment as described in the [deployment guide](deployment.md). A successful mock run only covers mock settings. Automated scans have limited coverage. Review historical commits, previous logs, images, CI artifacts and third-party monitoring separately. Follow [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) when configuring telemetry. Exclude secrets and sensitive URL components.

## What the ledger protects

A SQLite transaction reserves capacity before signing. The server atomically checks the fee budget and records the signed hash and fee upper bound before broadcast. Only one transfer per network can be in flight. If the server cannot record that decision, it stops the transfer.

- **Payouts.** The ledger starts the address and IP cooldown and rolling 24-hour payout budget when it records confirmation, even after a long delay. A definitive failure releases those limits.
- **Fees.** `claim.dailyFeeBudget` is a separate rolling 24-hour limit in atomic units of the fee currency. The ledger keeps the upper bound even for a signed transaction that later fails. This may overestimate the fee. If omitted, the limit uses the whole number of payouts covered by `dailyBudget` times the configured per-transaction fee ceiling. Review this fallback before going live.
- **Retention.** On new reservations the ledger prunes settled entries older than 30 days or the configured cooldown, whichever is longer. Pending entries remain until resolved.

**Upgrading an existing ledger.** Pause payouts, stop writers and take a consistent backup of the volume before upgrading. The first startup adds `settled_at` and `fee_upper` in place. Older settled claims retain their reservation times. No historical fee estimate is available, so the ledger counts zero for those rows. Allow for any fees from the previous 24 hours and any older pending transfers before resuming. Verify compatibility before any rollback.

## Investigate a pending payment

The service checks receipts in the background. The defaults in `config/chains.json` are `protection.checkIntervalSeconds = 30` and `protection.pendingAlertSeconds = 300`. Route the service's network warnings to an operator. An overdue payment blocks its network until resolved. The alert threshold never authorizes a new transfer.

1. Inspect the local ledger using the service's operating-system account. Set `DATABASE_PATH` explicitly to the existing database file. From the source checkout use `pnpm claims list`. In the runtime container use `node /app/scripts/claims.mjs list`. The read-only listing shows request IDs, networks, hashes and ages. Keep the output private.
2. Check the chain ID, transaction hash, sender sequence or nonce, block finality and receipt using trusted independent sources. A timeout or missing receipt can also mean a delayed or accepted transfer. If uncertain, keep the record pending and investigate with the network operator. Never delete the ledger or resend a payment to clear a lock.
3. Use manual resolution only for a proven outcome that automatic checks cannot record. Pause payouts, stop **all** service processes using the ledger, back up the volume and record the verification evidence in a private incident ticket. Use a maintenance shell with the same persistent volume. Run `list` again and copy the exact identifiers. The command below assumes `CHAIN`, `REQUEST_ID`, `TX_HASH`, `OUTCOME` and `TICKET` are set. Choose `confirmed` for a successful payment or `failed` only after verifying the transfer failed and cannot settle later. Use a ticket ID such as `OPS-1234`.

```sh
FAUCET_PAUSED=true pnpm claims resolve --chain "$CHAIN" --id "$REQUEST_ID" \
  --hash "$TX_HASH" --status "$OUTCOME" --evidence "$TICKET" --offline-confirmed
```

In the runtime container, replace `pnpm claims` with `node /app/scripts/claims.mjs`. The flag attests to the checks above. The CLI cannot stop another process or verify the chain independently. It only updates an exact pending match, records the ticket and decision in `claim_resolutions` in the same transaction and sends no tokens. Review the result and restart paused before opening claims.

## Incident response

1. Set `FAUCET_PAUSED=true` and restart or redeploy. If you cannot verify that the pause took effect, stop the affected service. Already-broadcast transactions may still settle.
2. If any signer may have been exposed, retire it. Use your secure wallet process to generate a new dedicated test account, replace credentials and verify the new public address. Rotate affected RPC and verification credentials too.
3. Preserve restricted evidence and reconcile outstanding transfers. Review who had access to the release, logs, backups and build outputs. Removing a leaked value from the latest revision cannot revoke copies.
4. Run the checks again, verify persistence, confirm budgets and restore service only when the cause is addressed.
