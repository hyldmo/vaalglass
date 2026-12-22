# Contributing to Vaalglass

The Yarn 4 workspaces contain a React Router, Vite, and Tailwind app, a Hono Worker with tRPC and Better Auth, and a Drizzle schema for Cloudflare D1. The Worker serves the app through Workers Static Assets. D1 stores accounts, sessions, saved filters, saved builds and gear plans. NeverSink metadata and raw filters use Cloudflare's Cache API with a six-hour TTL per location. The Cache API stores nothing on `workers.dev`, so production fetches NeverSink and poe.ninja on every request until it moves to a custom domain.

## Local development

Use Node.js 24 and Yarn 4.12.0. With Corepack enabled, the repository selects the Yarn version.

```sh
yarn install --immutable
yarn db:migrate
yarn dev
```

Open `http://localhost:1337`. The Vite server forwards `/api`, `/mcp`, `/filter`, and OAuth discovery to Wrangler on port 8788. Connect your MCP client using the same origin you set in `BETTER_AUTH_URL`.

For local sign-in, add these settings to the Git-ignored `workers/.dev.vars` file. Generate a local `BETTER_AUTH_SECRET` with `openssl rand -base64 32`. To enable Steam alongside username sign-in, set `STEAM_API_KEY` to a Steam Web API key. [Better Auth setup](https://better-auth.com/docs/installation) · [Steam Web API key](https://steamcommunity.com/dev/apikey)

```dotenv
BETTER_AUTH_URL=http://localhost:1337
BETTER_AUTH_SECRET=
STEAM_API_KEY=
```

`BETTER_AUTH_URL` is the browser origin used for account sign-in and OAuth. Use the same hostname and port when opening the studio and connecting an MCP client. If you omit the URL for local development, the Worker uses the incoming loopback origin. Filter building, validation, and downloads are available without auth settings.

```sh
yarn check
yarn test
yarn build
yarn deploy --dry-run
```

The tests run the Worker with a temporary D1 database and mock Steam locally. After changing the schema in `packages/db/schema.ts`, run `yarn db:generate` and `yarn db:migrate` to generate and apply the Drizzle migration. [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)

## Deploy to Cloudflare Workers

Production runs at https://vaalglass.hyldmo.workers.dev. Each push to `main` runs [the deploy workflow](.github/workflows/deploy.yml), which runs lint, the type check and the tests, applies D1 migrations and then deploys. The workflow needs a `CLOUDFLARE_API_TOKEN` repository secret with the Workers Scripts Edit, D1 Edit, and Account Settings Read permissions on the account in `workers/wrangler.jsonc`.

To set up a new Cloudflare account by hand:

1. Sign in with `yarn workspace @vaalglass/workers wrangler login`. Set `account_id` in `workers/wrangler.jsonc` to your account. Create the database once with `yarn workspace @vaalglass/workers wrangler d1 create vaalglass`, then set the returned `database_id` on the `DB` binding. Apply migrations with `yarn db:migrate:remote`. [D1 configuration](https://developers.cloudflare.com/workers/wrangler/configuration/#d1-databases)
2. Run `yarn deploy` from the repository root to build the SPA and publish the Worker and its assets.
3. Set the `BETTER_AUTH_URL` secret to the site's canonical HTTPS origin, such as `https://vaalglass.example.workers.dev`. It is a secret so that local `wrangler dev` keeps its loopback fallback. Set `BETTER_AUTH_SECRET` to a freshly generated secret to enable username sign-in. Set `STEAM_API_KEY` to a production Steam Web API key to enable Steam sign-in. An optional `GITHUB_TOKEN` raises GitHub's rate limit for NeverSink release metadata and is sent only to the GitHub API. F7 prices a rare item from the trade site's listings that the helper finds. When the trade site lists no item as good, the check needs `STASHSAGE_API_KEY`, a StashSage hosted API key. StashSage approves keys by hand through the "StashSage Serve" bot in its Discord. Without the key, such a check reports that pricing is not set up. [StashSage API](https://rheinze08.github.io/StashSage/#public-api) [Cloudflare Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

```sh
yarn workspace @vaalglass/workers wrangler secret put BETTER_AUTH_URL
yarn workspace @vaalglass/workers wrangler secret put BETTER_AUTH_SECRET
yarn workspace @vaalglass/workers wrangler secret put STEAM_API_KEY
yarn workspace @vaalglass/workers wrangler secret put STASHSAGE_API_KEY
```

Connect MCP clients to `/mcp` on the deployed origin using OAuth 2.1 with Dynamic Client Registration and S256 PKCE. Register and request `mcp:read` for access and `offline_access` for refresh tokens. Register and request additional scopes explicitly. Existing grants stay read-only. The deploy workflow applies new migrations before it deploys. For a manual deploy, run `yarn db:migrate:remote` first.

## Vaalglass Helper

`helper/` is a small Windows background program for players. It pairs with an account through the Better Auth device flow and polls `helper.files` every 10 seconds. Then it writes saved filters and builds into `Documents\My Games\Path of Exile 2`, its `buildplanner` folder and `Documents\Path of Building (PoE2)\Builds`. It never overwrites a file that the player made or changed. Instead it writes `<name> (Vaalglass)<ext>`. State and the token are in `%APPDATA%\Vaalglass Helper`, and the log is in `%LOCALAPPDATA%\Vaalglass Helper`. On Windows a tray icon shows the helper's status. Its menu opens Vaalglass, turns the in-game panels on or off, or quits the helper. A hidden PowerShell child owns the icon (`helper/tray.ts`), so the exe needs no native module. On Windows it also starts the F7 reader in `helper/runeshape.ts`. While Path of Exile 2 has focus and the player turned on **Price rares and check Waystones (F7)** in the tray, F7 makes a PowerShell child send one Ctrl+C to the game. It never reads or restores the old clipboard. It reads the new text once, and only if the game owns that clipboard update. The helper checks Waystone modifiers locally before the pricing path. If that copies rare gear, the helper sends the text to `helper.checkItem`. When the trade site lists nothing as good, it adds the estimate of `helper/stashsage.ts`. That file downloads the `mobile_pack` that StashSage's `update-manifest.json` names, only from StashSage's GitHub releases and only with a matching SHA-256, and keeps it in `%LOCALAPPDATA%\Vaalglass Helper\stashsage`. The pack holds plain numbers and JSON, and the author allows this use. The item parser there follows `prepare_item_features` in StashSage's `gui_utils.py`. Compare the two when StashSage changes that function, because the models misprice items that are read another way. Without that estimate, as for MCP clients and older helpers, the Worker uses the hosted API. It picks the one league that StashSage `/leagues` and poe.ninja both list. It asks StashSage `/predict` with `STASHSAGE_API_KEY` and stores the parsed check in `item_checks`, never the copied text. `price_cache` shares each answer for an hour per league and item-text hash. A claim there lets duplicate checks wait for one prediction. `price_calls` holds every Worker's predictions within StashSage's 30 per minute and its 429 cooldown. `workers/src/companion/price.ts` holds the matching rules that the helper tag and the **Price check** page share. If the game copies nothing, the child captures the game window, reads it with Windows OCR and draws a price tag beside each reward. The tags let mouse clicks through. F7 again, Esc or another window hides them. When the player turns the in-game panels off, the helper stops the reader and keeps `panels: false` in its state. `workers/src/companion/runeshape.ts` matches the OCR lines to the reward list from poe2db. For gems, the helper first asks the public `companion.quotes` route, which returns the median of each player's latest price from the last hour per league once three players reported it. It searches GGG's trade API on the player's PC only for the rest, one request at a time and within half of each limit GGG sends back, and sends the results to `helper.reportQuotes`. Build value and upgrade value read the same prices through `sharedQuotes` in `workers/src/companion/quotes.ts`. The Market page reads them from `companion.quotes`, and the MCP tools read them from the database.

The tray item **MCP calculator** is off by default, and the helper keeps it as `calculator: true` in its state. When it is on, the helper opens a WebSocket to `/api/mcp/calculator` with its bearer token in the handshake and no Origin header. It downloads the active calculator release from `/api/pob/active.json` and `/api/pob/<sha256>`, checks both SHA-256 digests before use and keeps the two files in `%LOCALAPPDATA%\Vaalglass Helper\calculator`. Each calculation runs in its own worker thread (`helper/pob.worker.ts`, a second build entry of the exe), one at a time, and stops after 10 minutes. The helper answers in the protocol of the Studio tab and never logs a job. A second helper on the same account replaces the first one, and the first one stays off until the player turns the setting off and on.

The helper uses only `node:` APIs, and Bun compiles it into one exe. To run it from source against the local server, use `node helper/main.ts --server http://localhost:1337`. On macOS and Linux it writes under `~/Documents`. [The helper workflow](.github/workflows/helper.yml) builds and smoke-tests the exe and the Inno Setup installer for each pull request that changes `helper/`. To build the exe locally, run `node --experimental-transform-types helper/build.ts exe 0.0.0`.

## Releases

Commits and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/) with a scope from [commitlint.config.js](commitlint.config.js), for example `fix(helper): keep the token after an update`. The husky `commit-msg` hook checks each commit, and [the commits workflow](.github/workflows/commits.yml) checks the commits and the PR title. On each push to `main`, [the release workflow](.github/workflows/release.yml) runs semantic-release. It runs lint, the type check and the tests before it builds or publishes. When a release fails after semantic-release pushed its tag, the workflow deletes the tag, its git note and the draft release, so the next push releases the same commits again. A `feat` commit publishes a minor version, a `fix` or `perf` commit publishes a patch, and a breaking change publishes a major version. Other types publish nothing.

Each release `v<version>` carries `helper.json` with the helper version, its identity and the installer URL. The identity is a hash of the helper bundle, its build, installer and signing scripts, the logo, the helper workflow and the Bun version. Get it with `node --experimental-transform-types helper/build.ts identity`. When the identity equals the identity in the latest `helper.json`, the release copies that manifest and builds no new helper. Otherwise the release calls the helper workflow, which signs the exe, Setup and the uninstaller and checks the signatures. The release then attaches `VaalglassHelperSetup.exe`. Signing needs the `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT` and `AZURE_SIGNING_PROFILE` secrets. The `vaalglass-signing` managed identity trusts only `main` of this repository.

The studio links `/api/helper/download`, which sends players to the installer in the latest `helper.json`. Installed helpers read the same manifest at start and every hour. They install a newer version only when its signer matches their own. Helper 1.0.0 reads no manifest. It installs the newest GitHub release whose tag starts with `helper-v`, so the `helper-v1.1.0` release carries the 1.1.0 installer for it.

## MCP tools

Call `get_mcp_access` and list tools after connecting. The consent page starts with optional scopes unchecked. The Worker verifies the token on each request and registers tools for its granted scopes. All account operations go through the same owner-scoped procedures as Studio and the helper.

| Account operation | Required scopes in addition to `mcp:read` |
| --- | --- |
| Read named files and gear plans (`list_build_plans`, `get_build_plan`), preview, export, validate, calculate with a connected calculator | None |
| `save_build`, `save_filter`, `save_build_plan`, `delete_saved_build`, `delete_saved_filter`, `delete_build_plan` | `mcp:write` |
| `get_studio_draft`, `get_synced_game_state`, `get_price_check`, `list_helper_sessions` | `mcp:studio` |
| `save_studio_draft`, `disconnect_helper`, `check_rare_item` | Both |

Read a named file with its ID. Updates and deletes require the exact string `version` returned by the last read. Omitting the ID creates a new file. Reload and review conflicts before retrying. Studio and helper replacements send the version too. Update older helpers before replacing an existing file. Delete affects the account copy and local copies can remain.

### Saved build workflow

1. Call `list_saved_builds` and `get_saved_build` with `view: "parsed"` to inspect set IDs, nodes, overrides, notes and gear. The default view returns XML.
2. Build a reference such as `{"id":"<build uuid>","version":"<version>","edits":[{"op":"activate","kind":"tree","id":"2"},{"op":"gem","set":"1","group":1,"index":5,"name":"Rapid Attacks II"}]}`. Set IDs are strings. Group and gem numbers start at one. Edits apply in order to a copy. Use `get_saved_build` with these arguments to preview.
3. Pass that object as `build` to `validate_build_constraints` with e.g. `sets: [{ "weapon_set": 1, "skill": 1 }, { "weapon_set": 2, "skill": 2 }]`. Inspect each result, missing stats, unsupported lines, catalog gaps and the actual selected skill. Compare the unchanged reference against this `candidate` with `compare_builds`. Other inputs include PoB codes, XML and `{content, edits}`. Vaalglass never fetches a poe.ninja build. The client or the player copies its PoB code from the page.
4. With approval, pass the same ID, version and edits to `save_build`. To fork, supply `name` and pass the reference as `build` without a destination ID. Reopen the returned ID and version. `export_pob` only exports a copy. Check omissions before using the in-game planner format. `import_build_planner` reports unmapped data.
5. The synced working copy has its own numeric version. `get_studio_draft` accepts `view: "metadata"`. Use `{draft: "build", version}` or `{draft: "baseline", version}` as a build reference. `save_studio_draft` checks `base` against that version, or null for a new draft. Omit fields to preserve them or pass null to clear them. Local pending edits and guest drafts stay in the browser.

### Gear plan workflow

1. Run `plan_gear` with the target build, the build of the player and a budget. Each step has a trade search, and the result has a `plan` with one slot per step.
2. Add a `name` to `plan` and pass it to `save_build_plan`. Give the player the returned `studio_path`, which opens the plan on `/plan`.
3. To change a plan, read it with `get_build_plan`, change the whole document and save it with the same `id` and `version`. A stale version returns a conflict.
4. The `search` of a slot holds the limits that the page sends to the weighted search when the player chooses **Refresh search**: `status`, `max_price`, `stats` by trade stat ID with an optional `label`, `any_of`, `equipment`, `exclude_corrupted` and `weights`. `derived` is the output of the last refresh. [The schema](workers/src/plan.ts) caps every field.

### Filter tools

| Tool | Result |
| --- | --- |
| `list_saved_builds`, `get_saved_build` | Builds in the signed-in account and individual PoB XML exports |
| `list_saved_filters`, `get_saved_filter` | Loot filters in the signed-in account and individual filter texts |
| `list_neversink_filters` | Strictness levels, style folders, and latest release metadata |
| `fetch_neversink_filter` | Raw GitHub URL, SHA-256, counts, and full `structuredContent.filter_text` |
| `inspect_filter_taxonomy` | Block groups by NeverSink type, tier, and visibility, with sample conditions and styles |
| `apply_theme_to_filter` | Match counts, warnings, preview, and full `structuredContent.patched_text` |
| `validate_poe2_filter` | Line-by-line syntax and console compatibility diagnostics |
| `diff_filters` | Added or removed groups and changes to visibility and base types |
| `generate_custom_rule_block` | A validated Show, Hide, or Minimal block with the chosen conditions and style |

MCP filter inputs accept a saved filter ID and version, inline text or `neversink:<strictness>[:<style>[:<ref>]]`. For example, `neversink:4-VERY-STRICT:DARKMODE:main`. Pass the contents of local files. Theme inputs accept starter IDs, inline Theme or ThemeBundle JSON, and public HTTPS URLs. Custom `header_regex` rules use case-insensitive RE2 syntax. The validator uses the bundled PoE 2 v1.0.0 reference and warns about unknown keywords.

Resources are `poe2://syntax/keywords`, `poe2://themes/starters`, and `poe2://schema/theme`. The prompts are `audit-my-filter` and `build-custom-theme`.

## Download a full filter

For inline text and NeverSink sources, POST the same JSON arguments as `apply_theme_to_filter` to `/filter` to download the complete file, including when an MCP client limits result size. The Worker generates the response on demand. Saved references work only on authenticated MCP. Use `save_filter` with `text` or `filter_source` and an optional starter or inline theme to persist a validated result.

```sh
curl --fail-with-body --silent --show-error \
  -H 'Content-Type: application/json' \
  --data '{"filter_source":"neversink:4-VERY-STRICT","theme":"obsidian_neon","console_safe":true}' \
  --output obsidian_neon.filter \
  http://localhost:8788/filter
```

## Build tools

| Studio and helper capability | MCP entry points and boundaries |
| --- | --- |
| Catalog and rules | `get_catalog_status`, `search_catalog`, `get_catalog_entry`, `validate_support_combination` with `candidates`, `inspect_jewel` for recorded outcomes and conflicts. Unseen seeds remain unknown. |
| Combat | `pob_get_calcs`, `calculate_character_dps`, `reconcile_defensive_stats`, `compare_builds`. Keep configurations and skills comparable. Recovery rates for one attack cannot establish sustain across a rotation. |
| Mapping | `plan_mapping` with `recalculate`, `rank_passive_paths`, `try_item`, `get_build_stat_sources`. Check the active tree and weapon set and any unverified or ignored effects. `try_item` takes one item or a list of up to 20 for one slot and runs one calculator job. Each result has `edits` for `export_pob`. Gear that is worn in every weapon set is checked on each set with an enabled skill. Cost per use and recovery count for the verdict, and cost per second is shown only. `get_build_stat_sources` returns each attribute with its requirement, multiplier and sources per weapon set, each resistance, and a suggestion of attribute node changes that PoB confirmed. |
| Market | `list_market_leagues`, `find_upgrades`, `compare_upgrade_value` with `recalculate`, `generate_weighted_trade_search`. PoB probes the selected slot. With `protect`, which is on by default, the tool calculates the build with the slot empty on each weapon set and derives the minimum bonuses and the highest raw requirements. `minimum_bonuses` and `maximum_requirements` override them. `stats` and `any_of` take trade stat IDs or stat text, which PoB resolves from `Data/TradeSiteStats`. `equipment` bounds item properties, `base` and `category` narrow the item type, `exclude_corrupted` leaves out corrupted and mirrored items, and `status` defaults to `available`. A derived attribute bonus counts the multiplier that PoB applies to the attribute. Validate the actual swap, including lost stats and augments. |
| Build composition | `copy_build_set` copies a tree, skill, item or config set from another build. `new_build` makes an empty build for a class. `set_tree_class` changes the class of a tree set and reports the nodes that the class cannot reach. `fit_passive_tree` cuts a tree to a level or a point count and lists the removed nodes in the order to take them back. With a connected calculator it ranks removals by PoB loss per point. The `jewel` and `class` edits work in every `edits` list. |
| Gear plans | `list_build_plans`, `get_build_plan`, `save_build_plan`, `delete_build_plan`. A plan belongs to one account and counts in its limits. See the gear plan workflow above. |
| Helper | `read_runeshape_rewards` accepts supplied text lines. `get_shared_quotes` uses the existing league, recency and median rules. `get_price_check` can filter the last check. `check_rare_item` requires `confirm_send: true`, can send item text to StashSage and replaces the account's latest check. |

MCP never pairs a PC, presses F7, writes local files, impersonates a helper report or executes live GGG trade searches. Device pairing and capture remain on the PC. Generated links leave search execution to the player.

The Mapping page combines local PoB calculations with the catalog. `analyze_passive_tree` and `rules.tree` return ordered node IDs in each nearby path. `plan_mapping` accepts a saved build or an unverified Combat snapshot and an optional English Waystone. It also accepts a Waystone alone. The web page and F7 share the [Waystone reader](workers/src/companion/waystones.ts). See the [1.0 clipboard format](https://github.com/Kvan7/Exiled-Exchange-2/issues/1109) and [penetration rules](https://poe2db.tw/us/Resistance_Penetration).

`plan_gear` takes a target build and optionally the player's own build, and returns the unique and rare items to buy in order. Uniques, socketed goods and gems get the same prices as `estimate_build_value`. A rare gets an official trade search built from its own rolls in [price.ts](workers/src/companion/price.ts), and no price. A rare weapon is searched by its trade category and the level of the player's build. A unique gets filters for its variable rolls at 90% of the target's rolls. `status` picks the listings and defaults to `available`. The result has a `plan` that `save_build_plan` accepts once it has a name. The Worker never runs that search itself. Stat and category IDs come from GGG's `api/trade2/data/stats` and `data/filters`.

`get_live_game_state` parses the submitted log excerpt, including visits grouped by map instance. The Windows helper sends a bounded summary via `helper.reportGame`. Keep seeds and raw lines out of reports. Earlier helpers omit `runs`.

The browser and authenticated MCP endpoint share the PoB parser, rules and calculation contracts. The menu routes are registered in [src/routes.ts](src/routes.ts). IndexedDB stores linked folder handles and local drafts, including the active build, comparison baseline and catalog revision. Explicit account saves use the owner-scoped `savedBuilds` router. Keep private content in POST bodies. Never put a build, raw game file or token in a query key, shared cache, issue draft or log.

Start with `health_check`, `check_tree_freshness`, `check_for_updates` and `pob_status`. Read `poe2://game-data/items`, `poe2://game-data/skills` and `poe2://game-data/passives`. Use `tools/list` to see the current input schemas. The prompts `analyze_build` and `optimize_for_goal` work with submitted content. `pob_load_build`, `pob_get_build`, `pob_get_passive_tree` and `pob_get_calcs` have no desktop side effects. `report_error` produces a draft for review and never sends it.

Leave GGG access, live listings and desktop control disconnected until the [external conditions](docs/vaalglass-expansion-plan.md#phase-4--external-dependencies-and-product-decisions) are met. The jewel explorer is development-only pending a release decision. Operator credentials and session cookies have no place in a public tool. To invalidate NeverSink entries across locations, change the Worker variable `CACHE_REVISION` to a fresh value during an authorized release. Existing entries expire on their normal TTL.

## Engine and catalog releases

The site and public APIs use one Worker. The default configuration uses D1, the `CALCULATORS` Durable Object binding and original catalog fixtures. The `production` environment in `workers/wrangler.jsonc` adds the `CATALOG` R2 bucket, and `yarn deploy` uses it. The [Linux LuaJIT reference](engine/README.md) is local and CI only. The browser loads a private or approved WebAssembly calculator on demand. MCP sends jobs through a WebSocket and a per-account Durable Object to the signed-in player's opt-in Integrations tab, or to the player's helper with **MCP calculator** on. A Studio tab signs in with its cookie and the same Origin. A helper sends no Origin and signs in with its bearer token, and its session must be a helper session. The object holds one socket of each kind, asks the tab first, rechecks the session before each job and holds no persistent jobs. A slow read returns `status: "pending"`. Repeat the same read while the tab stays open. Identical jobs share the result in memory for ten minutes. Closing the tab drops its cache. Results are client-reported. Server-side execution stays disabled.

Rebuild and review the browser bundle with `engine/bridge/calc.lua` and `wasm/trade.lua` for applied gems, passive checks and PoB trade weights. Older bundles can omit these fields. The bundle also carries `wasm/calculate.lua`, `wasm/trials.lua` and `wasm/sources.lua`. A release built before them still answers `try_item` and Try loot for up to five items, with two more jobs per item and one weapon set. A longer list, `get_build_stat_sources`, the Requirements panel of a gear plan and the `stats`, `any_of` and `exclude_corrupted` options of the weighted search answer that they need the next calculator release. Publish the new release to turn them on. Regenerate the catalog for secondary granted effects. Keep the existing publication checks and ship the Worker with its Durable Object migration.

Follow [the Wasm build guide](wasm/README.md#build-the-files) for local testing. Keep the files in `.context/wasm/`. With the matching catalog, run `node --experimental-transform-types workers/scripts/browser-release.ts .context/wasm .context/catalog.json` to generate the local manifest. The Vite preview only serves it to same-origin loopback requests. Remove the local manifest to exercise offline behavior. Never copy these files into public assets or upload private test bundles.

The daily [discovery workflow](.github/workflows/discovery.yml) checks version metadata and upstream checksums, builds a private catalog candidate, tests the engine and retains reports. An independent job builds the pinned interpreter with [Zig 0.16.0](https://ziglang.org/download/index.json) and tests the private bundle against both Linux baselines. It uploads the counts, coverage, checksums and engine comparison reports, and the `browser-calculator` artifact: the `runtime.wasm` and `bundle.bin` that it built and tested. It has read-only repository access. It cannot promote code or data. Run the same check locally with Node 24 from the repository root.

```sh
mkdir -p .context/releases
node --experimental-transform-types workers/scripts/discover.ts .context/releases/discovery.json
node --experimental-transform-types workers/scripts/export-pob.ts .context/wasm/build/engine .context/wasm/runtime.wasm .context/pob
node --experimental-transform-types workers/scripts/fetch-catalog.ts .context/releases/discovery.json .context/sources --pob .context/pob
node --experimental-transform-types catalog/import.ts .context/sources .context/catalog.json
```

`export-pob.ts` runs the pinned PoB2 data modules in the WebAssembly runtime and writes gems, skills and uniques in the shapes of RePoE's export. It needs a prepared engine directory from `engine/scripts/prepare.ts` and `runtime.wasm` from `wasm/build.ts`. The export must come from the commit that the discovery report names as `engine`, or the fetcher stops. Without `--pob`, the fetcher reads RePoE's export and records the version gap when that export is behind. For a unique with version history, the fetcher keeps the version that PoB2 selects.

To try the imported catalog in local dev, run `node --experimental-transform-types workers/scripts/local-catalog.ts .context/catalog.json`. It writes only to the local R2 state. Then start the studio with `CLOUDFLARE_ENV=production yarn dev`, or the "Studio (real catalog)" run in Farero. The passive tree art needs this catalog. The bundled fixtures have no icons.

Use a fresh directory for each fetch. On a PC without LuaJIT, prepare the engine directory for `export-pob.ts` with `--patches=none`, so no patch needs LuaJIT to regenerate ModCache. The export reads only the clean tree. Keep the [source bundle](catalog/README.md) private. The importer records unknown rights and partial coverage. Review data rights for hosting, display and redistribution separately. Keep the dated discovery report independent of active versions. After importing a candidate, compare its linked records and counts against the previous snapshot. Attach the clean, patched and desktop comparisons, evidence for every correction, and explanations for changes to the review.

```sh
node --experimental-transform-types workers/scripts/release.ts compare .context/releases .context/catalog.json
node --experimental-transform-types workers/scripts/release.ts stage .context/releases .context/catalog.json review.json
node --experimental-transform-types workers/scripts/release.ts activate .context/releases "$REVISION"
```

These commands only prepare local files. `browser-release.ts <dir> <catalog.json>` writes the `release` object for the review from the calculator files and the catalog. The comparison prints a SHA-256 digest. The signed-off review must contain that exact `sha256`, a `reviewer`, `passed` set to true, zero `conflicts` and `unexplainedChanges`, and evidence references for `rights`, `coverage`, `desktop`, `patches` and `regression`. The nested `release` records `revision`, `game`, `tree`, `engine` (full upstream commit), `engineGame` (PoB game version if the provider uses a longer patch number), `patchRevision`, `fixes` and `published`. When shipping the browser calculator, include `wasm.runtime` and `wasm.bundle` SHA-256 digests, supply `runtime.wasm` and `bundle.bin` beside the review file and provide `evidence.redistribution` for the interpreter, source and game data. See [the contract fixture](workers/test/release.test.ts). The [calculator workflow](.github/workflows/calculator.yml) writes the review with `workers/scripts/review.ts`, and the approval of its publish job is the sign-off. The script checks structure, compatibility and integrity.

Stage writes an immutable directory per revision including the D1 index SQL and report. Use a fresh revision for any change. The importer names a release after its own content, so a rebuilt catalog always gets a fresh revision. Activation rechecks the candidate and replaces only the local pointer. Roll back by activating the previous revision. Upload the gzip copies that stage writes to `browser/<sha256>.gz`. The Worker sends a gzip copy when one exists, because Cloudflare does not compress these files. Preserve older hashes for in-flight calculations and rollback. Keep internal review evidence private. Without `discovery.json` in the bucket, status shows the bundled check date.

### Publish a release

Publishing is an agent step, not a step for a person. When a change to `engine/`, `wasm/`, `engine/bridge/calc.lua`, the catalog fetcher or the catalog importer reaches `main`, the agent that landed it publishes a calculator and catalog release in the same task. The deployed Worker refuses a release whose engine differs from `engine/upstream.json`, so a change to the pin breaks the browser calculator until the release is live.

1. Run `gh workflow run calculator.yml --ref main`. The run calls the discovery workflow, which tests the patches and builds the calculator from the Linux reference image. Then it builds the catalog from the pinned PoB2 source, compares it with the live release, writes the review and stages the release under `staging/<run id>/` in R2. The Worker never serves that prefix. When the live release is the same, the run stops there.
2. Read the comparison in the run summary. It gives the changes per kind and every removed record.
3. Explain each change. Then approve the `calculator-release` environment, with the explanation as the comment. `gh api repos/hyldmo/vaalglass/actions/runs/<run id>/pending_deployments` gives the environment ID. `gh api -X POST repos/hyldmo/vaalglass/actions/runs/<run id>/pending_deployments -F 'environment_ids[]=<id>' -f state=approved -f comment='<explanation>'` approves it. If you cannot explain a change, reject the run and fix the cause.
4. The publish job loads the D1 index, uploads the catalog and the calculator files, checks their hashes on the live site and replaces `active.json` last. Then run a calculation on the live site.

When only the calculator changed, the catalog keeps its revision, and the publish job uploads only the calculator files and `active.json`. To roll back, put `staging/<run id>/previous.json` back as `active.json`. The workflow publishes only from `main`. It uses the `CLOUDFLARE_API_TOKEN` secret, which needs D1 and R2 edit permissions.

## Browser and Worker verification

After preparing the matching private manifest, run these from the repository root. The first check builds both inputs through the editor, round-trips their share codes and drives the browser adapter with only local file responses. The second runs a separate, precompiled Wasm test in local workerd. Neither command publishes files.

```sh
node_modules/.bin/esbuild workers/scripts/verify-browser.ts --bundle --platform=node --format=esm --packages=external --outfile=.context/verify-browser.ts
node --experimental-transform-types .context/verify-browser.ts
node --experimental-transform-types workers/scripts/benchmark.ts
```

On Windows, check out PoB2 with `core.eol=lf`, because the Lua patches need LF line ends. Set `GIT_CEILING_DIRECTORIES` to the parent of the checkout when `prepare.ts` writes inside this repository. `WASM_DIR=<dir> node --test wasm/test/runtime.test.ts` runs the runtime tests against another local build.

For the dedicated Worker experiment, use the same prepared engine directory or local reference image as the browser build. The commands below use a directory. They write separate private files and leave the browser release and production bindings untouched.

```sh
node wasm/build.ts --worker
node wasm/bundle.ts .context/wasm/build/engine --worker
node --experimental-transform-types workers/scripts/benchmark.ts --worker
```

The optimized run checks all clean and patched baselines, invalid input, memory exhaustion, recovery, repeated builds and overlapping submissions. With the separate local research fixtures, append `--references=.context/wasm-probe` to compare the support swap and three synthetic builds. That optional directory contains `edited-reference.json` plus XML and matching `<name>-reference.json` files for `medium`, `large` and `fifth`. Keep them private. See [results and outstanding gates](docs/vaalglass-expansion-plan.md#worker-feasibility).

The benchmark reports local startup, request wall time, process CPU, sampled process RSS and the peak Wasm memory per job. RSS includes workerd overhead and cannot establish isolate headroom. The marginal estimate uses [Workers Standard rates](https://developers.cloudflare.com/workers/platform/pricing/) above the included allowances. It excludes R2 and the base plan. See the [Workers memory limit](https://developers.cloudflare.com/workers/platform/limits/) and [precompiled module requirement](https://developers.cloudflare.com/workers/runtime-apis/webassembly/). Only a separate, authorized production test could establish actual billing and isolate behavior.
