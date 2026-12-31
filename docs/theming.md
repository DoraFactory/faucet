# Brand the claim page

[中文](theming.zh-CN.md) · [All defaults](../config/site.example.json) · [Network settings](configuration.md)

Save the following as `config/site.json` in a new checkout to try a purple theme. In an existing file, edit the corresponding keys. The server fills in omitted fields.

```json
{
  "name": "My Network",
  "title": "Get test tokens",
  "description": "Get {symbol} tokens for transactions on {network}.",
  "language": "en",
  "colorMode": "system",
  "announcement": "Testnet maintenance on Friday at 12:00 UTC.",
  "refresh": { "balanceSeconds": 60 },
  "theme": { "primary": "#6348D8" }
}
```

## Network-specific subtitle

Omit `description` to use the template above in English. With `language` set to `zh-CN`, the default English title and subtitle are localized even if you kept the exact defaults. Custom copy, brand and network names and announcements stay as entered.

The first visit selects the first enabled chain in `config/chains.json`. Returning visitors can resume on the network they last selected. When users switch networks, `{symbol}` takes the selected chain's `token.symbol` and `{network}` takes its `name`. Keep both placeholders even for a single chain so the subtitle follows configuration changes. Text without placeholders stays the same across networks.

In the mock preview with the example chains, switch from Atlas Testnet to Orbit Testnet. The subtitle should change from “Get TEST tokens for transactions on Atlas Testnet.” to “Get ORB tokens for transactions on Orbit Testnet.” without a reload.

## Logos and links

Place trusted, static artwork in `public/branding/`. For example, save `network.png` there and set both `logo` and `favicon` to `"/branding/network.png"`. A chain entry can override its own `logo` in `config/chains.json`. Use a flat path, a filename made of letters, digits, underscores or hyphens, and an SVG, PNG, ICO, WebP or JPEG extension. Review SVG files for scripts and external references before publishing. Leave the default Dora `logo.svg` in place so upgrades can update it. Add your own or licensed artwork under a unique filename and set both `logo` and `favicon` to the new path. The software license excludes brand marks. The primary color controls the interface independently of the logo.

Keep `name` and `title` within 80 characters and `description` within 240. For `links`, supply public HTTPS URLs for `website`, `documentation`, `github` or `discord`. Omit unused links or leave them empty.

## Theme and features

| Setting | Default | Controls |
| --- | --- | --- |
| `theme.primary` | `#FF6600` | Main action and accent |
| `theme.background` | `#F7F7F9` | Page canvas |
| `theme.surface` | `#FFFFFF` | Card surface |
| `theme.text` | `#21212C` | Main text |
| `theme.border` | `#E4E4EA` | Outlines and dividers |
| `theme.success`, `theme.error` | `#087854`, `#BE123C` | Claim feedback |
| `theme.radius` | `20` | Corner radius in pixels, integer from 0 to 40 |
| `features.showBalance`, `features.showFaucetAddress`, `features.showFooter` | `true` | Visibility of the corresponding UI |
| `language` | `en` | Choose English (`en`) or Simplified Chinese (`zh-CN`) |
| `colorMode` | `light` | Choose `light`, `dark` or `system` to follow the device. Dark mode retains the brand accent and radius and uses preset dark surfaces, text, borders and feedback colors |
| `announcement` | `""` | Optional plain text above the form, up to 300 characters. A notice alone does not pause claims |
| `refresh.balanceSeconds` | `60` | Refresh status and balance on a visible page every 15–600 seconds, in whole seconds |
| `features.showClaimCountdown` | `true` | Show the remaining wait when the server provides a next claim or retry time. Hiding it leaves server limits intact |
| `features.rememberNetwork` | `true` | Store the last selected network ID in browser `localStorage`. Disable to start on the first enabled chain after each reload |
| `features.turnstile` | `true` | Mock mode skips verification. For [live operation](deployment.md), set `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` and `TURNSTILE_HOSTNAMES`. Keep secrets out of JSON |

Use six-digit hex colors. Text on the main button, card and page may switch to a light or dark fallback when the requested pair has low contrast. For a simple rebrand, change only the primary color. If you change the page or panel colors, check normal text, focus rings, pending, error and success messages on both mobile and desktop. Aim for [at least 4.5:1 for normal text](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html).

## Balance and claim status

Refocusing the page refreshes network status. The balance row also has a manual refresh control. The timestamp shows when the server read the balance, which can be cached for ten seconds. Mock mode shows a fixed balance. Live mode queries the RPC and checks fees and reserves before transfers. A low balance warning is advisory. Insufficient funds, maintenance, unavailable networks, pending transactions and exhausted budgets can pause new claims. The page still checks availability when both balance and address are hidden.

Before submitting, the page records the request ID, public recipient, displayed claim amount and time in this tab’s `sessionStorage` for the selected chain. It adds the transaction hash when available. Verification tokens are never saved. Mock and live histories stay separate. If browser storage is blocked, state survives only while this page stays open.

Reloading or returning to a network checks the original ID without automatically requesting more tokens. A missing record can be temporary. Check your wallet first. For a request under 24 hours old without a known hash, **Retry same request** is available after a missing record response. It checks the ID again and only resubmits with that ID if the record is still absent. Dismissing a record cannot cancel a transaction. Save any hash you need before closing the tab or choosing **Back to faucet**.

Run `pnpm check:instance`, restart the mock preview, switch networks, reload and test a claim. Rebuild the Docker image after changing bundled JSON or assets.
