---
name: faucet-sync
description: Update an existing Testnet Faucet fork from upstream, resolve merge conflicts, migrate public settings and verify a candidate deployment in mock mode. 用于同步水龙头 Fork 的上游版本、处理合并冲突、迁移实例配置并验证升级。
---

# Update a faucet fork

Reply in the user's language. Locate the operator's Git checkout. A downloaded skill or source ZIP alone has no upstream history. For a first fork use `docs/fork.md` or `$faucet-setup` if available. For a review-only request, report the gap and recommended steps without changing branches or remotes.

## Establish the target

1. Check the working tree, branch and remote identities without printing credentials or private URLs. In the standard workflow `origin` is the operator's fork, `upstream` is the public source, `main` tracks upstream and `deploy` holds the instance settings. Respect explicit alternative names. Resolve an ambiguous target first. Use a clean checkout or separate worktree. Preserve local changes.
2. Read `docs/fork.md` and the relevant `CHANGELOG.md` entries. Check the requested revision, deployment trigger and previous deployed commit. A push, PR or merge can trigger CI or deployment. Perform external changes only within the user's authorization. Keep live credentials, private environment files and the production database out of the upgrade workspace.

## Prepare the update

For the current upstream release line, use GitHub **Sync fork** on the fork's `main` only, then fetch `origin`. Alternatively, in a clean clone with a verified mirror branch, use the following sequence if authorized to update the remote mirror.

```sh
git fetch origin
git fetch upstream
git switch main
git merge --ff-only origin/main
git merge --ff-only upstream/main
```

Verify that `git rev-parse HEAD` equals `git rev-parse upstream/main`. A fast-forward check alone can leave a local branch ahead. If the mirror has unique commits or a fast-forward fails, inspect the divergence and stop. Never force-push, discard commits or reset the user's branch. Run `pnpm check:upstream` on the trusted upstream checkout when available. Once verified, use `git push origin main` then `git fetch origin`.

Start from the latest `origin/deploy` and choose a fresh branch name. Skip the update if the target is already an ancestor of `origin/deploy`. For a pinned upgrade substitute the verified upstream commit for `origin/main`.

```sh
git switch --no-track -c sync-upstream origin/deploy
git merge --no-ff --no-commit origin/main
```

List conflicts with `git diff --name-only --diff-filter=U`. Preserve the instance's `config/site.json`, `config/chains.json` and custom artwork. Compare changed examples and schema with the changelog. Migrate required fields deliberately. Check stable network IDs, units, limits, symbol, fee, signer variable names and asset paths. Resolve and stage paths individually. Avoid reinitializing files, printing secrets or resolving everything with one side of the merge. If a decision is needed, stop before publishing. Only abort your own merge when it is safe to discard that attempt.

Live deployments require both JSON files. Check existing `features.turnstile` explicitly. It defaults on, but a prior `false` remains effective. For enabled sites check the site key, secret and exact host list in `TURNSTILE_HOSTNAMES` by name only. Review `claim.dailyFeeBudget` in atomic units of the fee currency, including the fallback when omitted. Keep prior fees and pending payments in mind when setting the new limit.

Use the updated `.agents/skills/` from the merged source. For separately installed skills, run `pnpm skills:pack` on the reviewed revision to refresh the ZIPs in `artifacts/`. CI checks packaging without uploading the archives.

## Validate and deliver

Review incoming build scripts, CI and dependency changes before executing them. In a clean mock environment with the repository's pinned pnpm, run these commands on the candidate.

```sh
pnpm install --frozen-lockfile
pnpm check:instance
pnpm typecheck
pnpm test
pnpm build
pnpm test:instance
pnpm check:deploy
```

Use `pnpm test:e2e` for example networks and `pnpm test:docker` for container recreation with a disposable volume. Verify the fork's own network, amounts, branding and current chain selection separately. No live transfers. Record skipped or failed checks.

After checks pass, commit only reviewed changes. If authorized, push the update branch with `git push -u origin sync-upstream` and open a PR targeting **the fork's own `deploy`**. Use **Create a merge commit** to retain upstream ancestry. Squashing loses this link. Leave rollout pending unless requested. Report old and new revisions, migrated settings, tests and blockers.

For release, verify the rollback revision and persistent `/data` volume. Pause claims, stop writers and back up before a ledger migration. The first startup adds `settled_at` and `fee_upper`. New cooldowns run from recorded confirmation. Legacy entries use reservation time and zero historical fees. Check the prior 24 hours separately. For failed rollouts preserve the ledger, reconcile pending claims and follow `docs/security.md` and `docs/deployment.md` under the operator's authorization.
