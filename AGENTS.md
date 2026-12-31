# Testnet Faucet

Use the relevant project skill for operator requests.

- [First fork, network setup and branding](.agents/skills/faucet-setup/SKILL.md)
- [Security review](.agents/skills/faucet-security/SKILL.md)
- [Docker and Railway deployment](.agents/skills/faucet-deploy/SKILL.md)
- [Sync upstream and migrate a fork](.agents/skills/faucet-sync/SKILL.md)

Follow the [fork workflow](docs/fork.md) for installations. Keep `main` aligned with upstream. On a fork, put public instance settings in `config/site.json` and `config/chains.json` on `deploy` and give new artwork unique filenames in `public/branding/`. Preserve the example files. Pushing to a connected deployment branch can trigger a rollout.

Keep wallet credentials out of source, command arguments, chat and build inputs. Refer to the variable names from the example configuration. Use mock mode for local previews and tests. A live claim transfers funds and consumes fees.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
