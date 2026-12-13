# Vaalglass

Vaalglass is a hosted loot-filter studio for Path of Exile 2. Build, validate, and download filters in your browser or connect an MCP client to `/mcp` over Streamable HTTP. Both are public. Sign in with Steam or a username and password to save, download, and delete filters in your private library.

Username accounts require only a username and password. Keep your password in a password manager, since email-based recovery is unavailable. A new username account has its own library.

The Yarn 4 workspaces contain a React Router, Vite, and Tailwind app, a Hono Worker with tRPC and Better Auth, and a Drizzle schema for Cloudflare D1. The Worker serves the app through Workers Static Assets. D1 stores accounts, sessions, and saved filters. NeverSink metadata and raw filters use Cloudflare's Cache API with a six-hour TTL per location.

## Local development

Use Node.js 24 and Yarn 4.12.0. With Corepack enabled, the repository selects the Yarn version.

```sh
yarn install --immutable
yarn generate
yarn db:migrate
yarn dev
```

Open `http://localhost:1337`. The Vite server forwards `/api`, `/mcp`, and `/filter` to Wrangler on port 8788. You can connect your MCP client directly to `http://localhost:8788/mcp`.

For local sign-in, add these settings to the Git-ignored `workers/.dev.vars` file. Generate a local `BETTER_AUTH_SECRET` with `openssl rand -base64 32`. To enable Steam alongside username sign-in, set `STEAM_API_KEY` to a Steam Web API key. [Better Auth setup](https://better-auth.com/docs/installation) · [Steam Web API key](https://steamcommunity.com/dev/apikey)

```dotenv
BETTER_AUTH_URL=http://localhost:1337
BETTER_AUTH_SECRET=
STEAM_API_KEY=
```

`BETTER_AUTH_URL` is the browser origin that receives the Steam callback at `/api/auth/steam/callback`. Use the same hostname and port when opening the studio. If you omit the URL for local development, the Worker uses the incoming loopback origin. Build, validate, download, and MCP are available without auth settings.

```sh
yarn check
yarn deploy --dry-run
```

`yarn check` runs Biome, TypeScript, and Vitest. Pull requests run the same checks in GitHub Actions. Use `yarn format` to format files and `yarn lint` to check formatting and lint rules. `yarn generate` refreshes the React Router and Wrangler declarations. Wrangler reads `workers/.dev.vars.template` for binding names during generation.

`yarn test` builds the app, runs the Worker with a temporary D1 database, and mocks Steam locally. After changing `packages/db/schema.ts`, run `yarn db:generate` and `yarn db:migrate` to generate and apply the Drizzle migration. [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)

## Deploy to Cloudflare Workers

1. Sign in with `yarn workspace @vaalglass/workers wrangler login`. Create the database once with `yarn workspace @vaalglass/workers wrangler d1 create vaalglass`, then add the returned `database_id` to the existing `DB` binding in `workers/wrangler.jsonc`. Apply migrations with `yarn db:migrate:remote`. [D1 configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#d1-databases)
2. Set `vars.BETTER_AUTH_URL` in `workers/wrangler.jsonc` to the site's canonical HTTPS origin, such as `https://vaalglass-mcp.example.workers.dev`. Run `yarn deploy` from the repository root to build the SPA and publish the Worker and its assets.
3. Set `BETTER_AUTH_SECRET` to a freshly generated secret to enable username sign-in. Set `STEAM_API_KEY` to a production Steam Web API key to enable Steam sign-in. An optional `GITHUB_TOKEN` raises GitHub's rate limit for NeverSink release metadata and is sent only to the GitHub API. [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

```sh
yarn workspace @vaalglass/workers wrangler secret put STEAM_API_KEY
yarn workspace @vaalglass/workers wrangler secret put BETTER_AUTH_SECRET
```

Connect MCP clients to `/mcp` on the deployed origin. Run `yarn db:migrate:remote` before deploying code that needs a new migration.

## MCP tools

| Tool | Result |
| --- | --- |
| `list_neversink_filters` | Strictness levels, style folders, and latest release metadata |
| `fetch_neversink_filter` | Raw GitHub URL, SHA-256, counts, and full `structuredContent.filter_text` |
| `inspect_filter_taxonomy` | Block groups by NeverSink type, tier, and visibility, with sample conditions and styles |
| `apply_theme_to_filter` | Match counts, warnings, preview, and full `structuredContent.patched_text` |
| `validate_poe2_filter` | Line-by-line syntax and console compatibility diagnostics |
| `diff_filters` | Added or removed groups and changes to visibility and base types |
| `generate_custom_rule_block` | A validated Show, Hide, or Minimal block with the chosen conditions and style |

Filter inputs accept inline text or `neversink:<strictness>[:<style>[:<ref>]]`. For example, `neversink:4-VERY-STRICT:DARKMODE:main`. Pass the contents of local files. Theme inputs accept starter IDs, inline Theme or ThemeBundle JSON, and public HTTPS URLs. Custom `header_regex` rules use case-insensitive RE2 syntax. The validator uses the bundled PoE 2 v1.0.0 reference and warns about unknown keywords.

Resources are `poe2://syntax/keywords`, `poe2://themes/starters`, and `poe2://schema/theme`. The prompts are `audit-my-filter` and `build-custom-theme`.

## Download a full filter

POST the same JSON arguments as `apply_theme_to_filter` to `/filter` to download the complete file, including when an MCP client limits result size. The Worker generates the response on demand.

```sh
curl --fail-with-body --silent --show-error \
  -H 'Content-Type: application/json' \
  --data '{"filter_source":"neversink:4-VERY-STRICT","theme":"obsidian_neon","console_safe":true}' \
  --output obsidian_neon.filter \
  http://localhost:8788/filter
```

## License

Adapted from Demonad112's [poe2-filter-mcp](https://github.com/Demonad112/poe2-filter-mcp/tree/08329afdcded3fea07beda151e4acceb0626bf4a), including its MIT-licensed keyword reference, starter themes, and theme schema. See [LICENSE](LICENSE). NeverSink filters are fetched from [NeverSink's repository](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2) at runtime.
