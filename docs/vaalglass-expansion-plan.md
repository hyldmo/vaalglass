# Vaalglass expansion plan

**Planning baseline — 13 December 2026.** Implementation on this branch is approved. The external gates in Phase 4 still apply. Deployment, remote migrations and changes to archived workspaces are outside this task.

## Goal and decisions

Give players and remote MCP clients a hosted Path of Exile 2 build editor and calculation engine alongside the existing loot-filter studio. Players should be able to import a build, explain its mechanics, compare upgrades, recalculate and export it without installing Python, PoB or a desktop companion.

**Workers Paid is acceptable. Production must run without a Linux VM, Cloudflare Containers or a separate paid compute host.** Use Cloudflare Workers for the API, MCP, catalog access, validation and standalone TypeScript formulas. Run full Path of Building 2 (PoB2) calculations in the player's browser using WebAssembly (Wasm). Test the same engine on Workers for browser-independent MCP calculations.

Inherit **both game data and calculation changes**. The TypeScript importer consumes versioned JSON. A Lua interpreter compiled to Wasm runs the pinned PoB2 calculation code with Vaalglass patches. Keep the existing Linux/LuaJIT engine for local and CI comparisons only.

GPT-6.3 Astra coordinates the work in the existing `south-stack` workspace on `hyldmo/vaalglass-feature-plan`. All helpers share that workspace and branch. The ten archived feature chats informed this plan. Leave their workspaces and stashes untouched.

## Baseline and feature coverage

[Vaalglass main at f0e8555](https://github.com/hyldmo/vaalglass/tree/f0e85559317586b4e98d881fedbd4f83765215ad) has a React Router filter studio, NeverSink integration, themes, validation, downloads, seven MCP tools, three resources and two prompts. Steam and username accounts have private filter libraries. Keep `/`, `/filter`, `/api/trpc` and `/mcp` compatible. Anonymous filter building and MCP must keep working even when the catalog, engine or account integrations are unavailable.

The [poe2-mcp registry and dispatcher at 9363bf1](https://github.com/HivemindOverlord/poe2-mcp/blob/9363bf18ced7b0a136b2d22434e5ae6f6ac4b686/src/mcp_server.py#L448-L1740) agree on 48 tool names. Four disabled poe.ninja integrations are excluded from live parity — `analyze_character`, `compare_to_top_players`, `get_pob_code` and `import_poe_ninja_url`. The remaining 44 capabilities are gaps in the baseline.

| Area | Count | Reference tools | Hosted approach |
| --- | ---: | --- | --- |
| Gems | 4 | `inspect_support_gem`, `inspect_spell_gem`, `list_all_supports`, `list_all_spells` | Search by tags, cost, element and effects, with per-level detail |
| Passives | 4 | `list_all_keystones`, `inspect_keystone`, `list_all_notables`, `inspect_passive_node` | Versioned graph and node lookup |
| Items | 5 | `search_items`, `list_all_uniques`, `inspect_unique`, `list_all_base_items`, `inspect_base_item` | Ranked search, variants, slots, bases, granted skills and source evidence |
| Modifiers | 5 | `inspect_mod`, `list_all_mods`, `search_mods_by_stat`, `get_mod_tiers`, `get_available_mods` | Families, ranges, generation types, tiers and eligible pools |
| Mechanics | 2 | `explain_mechanic`, `find_stat_sources` | Original explanations with reverse stat lookup |
| Build exchange | 2 | `import_pob`, `export_pob` | Share codes, XML and browser-selected files |
| Rules and paths | 4 | `validate_support_combination`, `validate_build_constraints`, `validate_item_mods`, `analyze_passive_tree` | Shared validation and legal paths |
| Combat | 3 | `get_formula`, `calculate_character_dps`, `reconcile_defensive_stats` | Worker formulas, browser PoB2 calculations and snapshot comparison |
| Diagnostics | 5 | `health_check`, `check_tree_freshness`, `check_for_updates`, `report_error`, `clear_cache` | Public status and report drafts, operator-only invalidation |
| Trade | 2 | `setup_trade_auth`, `search_trade_items` | Official authorization required for listing search |
| Live PoB | 6 | `pob_status`, `pob_install_addon`, `pob_get_passive_tree`, `pob_get_build`, `pob_load_build`, `pob_get_calcs` | Submitted builds and explicit engine availability. Desktop installation and control require a separate connector |
| Local game | 2 | `get_live_game_state`, `get_game_config` | Browser-selected snapshots and permission-based refresh |

The [companion web app](https://github.com/HivemindOverlord/poe2-mcp/blob/9363bf18ced7b0a136b2d22434e5ae6f6ac4b686/web/src/App.svelte) also includes a Skill & Support Interaction Explorer and an Undying Hate calculator. Implement both independently in React. Add the reference's three game-data resources and two build prompts alongside the existing filter resources and prompts.

The 44 entries measure reference coverage. Track each as a direct equivalent, a hosted or browser adaptation, an operator action or a blocked integration. For example, loading submitted XML covers a hosted build session. It cannot load a player's desktop application. Count a capability as working only after exercising its public entry point.

### Checks before implementation

Checked on 13 December 2026 with Node 24.14.0 and Yarn 4.12.0. HEAD and `origin/main` both resolved to `f0e8555`. The workspace already had a change in [workers/package.json](../workers/package.json) consolidating duplicate scripts. Both versions select Node's test runner.

| Check | Observed result | Phase 0 action |
| --- | --- | --- |
| `yarn build` and `yarn typecheck` | Both passed | Preserve SPA output in `workers/dist/client` and both TypeScript checks. |
| `yarn test` | Failed at `beforeAll` before any contract ran. [The suite](../workers/test/worker.test.ts#L11) imports Vitest. | Use the installed `vitest run` in the Worker test script. Preserve the root build before tests. |
| `yarn workspace @vaalglass/workers vitest run` | React Router looked for `app/root.tsx` from the Worker workspace. A temporary copy of [vite.config.ts](../vite.config.ts) with `plugins: isTest ? [] : [reactRouter(), tailwind()]` passed all four contracts. | Use the existing `isTest` flag to skip the browser plugins during Vitest. Repeat the unmodified commands after the change. |
| `yarn check` | Failed. Biome also reported formatting in [Vite](../vite.config.ts) and [Farero](../.farero/config.json) plus the unused `isTest` variable. | Format those files, preserve port and proxy settings and run the [PR checks](../.github/workflows/pr.yml) locally. |

The passing run used temporary D1 storage, a local Worker bundle and mocked Steam. It exercised MCP discovery and origin rejection, a complete filter download, and private libraries for Steam and username accounts. It provides no evidence yet for hosted calculations or new integrations.

## Architecture and shared interfaces

```mermaid
flowchart TD
    Web[React Router and Tailwind] --> API[Hono and tRPC]
    Client[Remote MCP client] --> MCP[Streamable HTTP MCP]
    API --> Core[Cloudflare Workers Paid]
    MCP --> Core
    Core --> Catalog[Catalog and rules]
    Web --> Builds[Build editor and comparisons]
    Core --> Economy[Market intelligence]
    Builds --> Engine[Browser Web Worker running PoB2 in Wasm]
    MCP -. After resource and parity checks .-> Compute[PoB2 Wasm on Cloudflare Workers]
    Catalog --> D1[(Drizzle and D1 indexes)]
    Catalog --> R2[(R2 immutable assets)]
    Update[Offline update pipeline] --> Catalog
    Update --> Bundle[Versioned Lua and Wasm bundle]
    Bundle --> Engine
    Bundle -. Same tested release .-> Compute
    Economy --> Prices[GGG exchange and poe.ninja economy]
    Core -. Approved OAuth .-> Account[GGG account APIs]
    Web --> Local[Local file processing]
```

Use shared Zod schemas and TypeScript services for web and MCP adapters. Keep personal builds transient by default, carry the active build across views and exclude raw builds from URLs, logs and shared caches. Load heavy routes and data on demand.

| Contract | Required information |
| --- | --- |
| `CatalogSnapshot` | Game patch, tree and source revisions, checksums, coverage and counts by dataset, freshness and last check |
| `CatalogEntry` | Stable ID, kind, name, typed fields, relationships, stat IDs when known, values, text and source references |
| `PassiveGraph` | Numeric node IDs, game string IDs where known, coordinates, kinds, adjacency, class starts and ascendancy restrictions |
| `NormalizedBuild` | Class, ascendancies, level, tree version, allocation sets, masteries, overrides, jewels, alternate equipment and skills, selected skill, configuration, saved stats and original XML |
| `EngineVersion` and `EnginePatch` | Pinned PoB commit, compatible game and tree revisions, Vaalglass revision, ordered fixes and evidence |
| `CalculationResult` | Source (browser PoB2, Worker PoB2, TypeScript formula or saved snapshot), inputs, chosen skill and weapon set, assumptions, outputs, engine version, applicable fixes and unsupported interactions |
| `AnalysisResult` | Findings, severity, supporting evidence, patch and checks skipped for missing data |

Expose `catalog.search`, `catalog.get`, `catalog.tree` and `catalog.freshness` through tRPC. Give MCP clients `poe2://game-data/items`, `poe2://game-data/passives` and `poe2://game-data/skills`, plus working `analyze_build` and `optimize_for_goal` prompts. Preserve useful reference tool names where the behavior matches. Clearly identify hosted operations, local observations and unavailable integrations.

### Integration decisions and tradeoffs

| Decision | Benefit and cost | How to check it |
| --- | --- | --- |
| Keep the active build in memory above the [route outlet](../src/root.tsx). Add pages through [React Router](../src/routes.ts). | Navigation preserves edits. A reload loses the draft, so offer export before leaving with unsaved edits. | Move from build to tree to compare and back. Confirm the same selection and edits, then start a fresh tab and check that it has no build. |
| Keep browser recalculation local. For operations that require a server, use POST mutations with the existing [tRPC client](../src/lib/trpc.ts) or pass content explicitly through MCP. | Avoid persistent build IDs and cross-client state. Apply `no-store` to personal API and MCP responses. | Use a unique marker. Confirm local recalculation sends no build content and the marker stays out of URLs, logs, public resources, shared caches and other clients' results. |
| Register features alongside [existing MCP handlers](../workers/src/index.ts#L30-L166) and [tRPC procedures](../workers/src/router.ts#L17-L90). Resolve optional services only when called. | Each adapter must handle missing dependencies. An engine outage cannot block a filter download or force a sign-in. | Run the baseline contracts with optional bindings absent. Check the existing origin guard and owner predicates independently of new account consent. |
| Pin the catalog, Wasm runtime, Lua bundle and patches in one release manifest. Use content hashes for immutable assets and index by snapshot in D1. | Retaining releases costs storage. Rollback selects the prior compatible set without rewriting rows. | Switch releases mid-comparison. Both sides must use the original versions, even with a cached browser bundle. |

## Data sources, updates and licensing

| Source | Role and checks |
| --- | --- |
| [RePoE PoB2 JSON](https://repoe-fork.github.io/pob-data/poe2/) | Import gems, effects, bases, mods, stat descriptions and curated unique definitions. Its [daily export](https://github.com/repoe-fork/pob-data/blob/275a1631b48f146f6361b61f148588f482b6627a/.github/workflows/export.yml) follows tagged releases. Its [converter removes Lua functions](https://github.com/repoe-fork/pob-data/blob/275a1631b48f146f6361b61f148588f482b6627a/lua/Generate.lua#L106-L119). |
| [ExileData downloads](https://docs.exiledata.dev/downloads) | Use patch manifests, checksums and [documented joins](https://docs.exiledata.dev/file-map) for eligible game records. Retain approved snapshots because the provider keeps only two per game. |
| [RePoE game export](https://repoe-fork.github.io/poe2/) | Cross-check game records at matching revisions. Unique names alone cannot establish complete effects. |
| [GGG passive tree](https://github.com/grindinggear/poe2-skilltree-export) | Prefer the [official export](https://www.pathofexile.com/developer/docs/data) for topology and coordinates. Distinguish previews from released trees. |
| [PoB2 releases](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases) | Pin calculations and verify catalog compatibility. Track development fixes for selective backports. |
| [poe.ninja economy](https://poe.ninja/docs/api) | Use supported pricing, listing counts, variants and trends by league. Keep market observations separate from canonical item definitions. |

Keep Vaalglass MIT-licensed. Treat [poe2-mcp's AGPL code](https://github.com/HivemindOverlord/poe2-mcp/blob/9363bf18ced7b0a136b2d22434e5ae6f6ac4b686/LICENSE) and its companion UI as behavioral references. Write the application independently. Preserve [PoB2's license and dependency notices](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/v0.25.0/LICENSE.md) for the separate engine and its modifications.

Record each source's URL, revision, retrieval time, checksum, rights, attribution and permitted uses. [ExileData](https://docs.exiledata.dev/sources) and PoB2's [gem](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/v0.25.0/src/Data/Gems.lua) and [item](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/v0.25.0/src/Data/ModItem.lua) records credit GGG. Verify hosted processing, public display and bulk redistribution separately against [GGG's terms](https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy). Use original fixtures while rights are unresolved. Show partial or unknown coverage explicitly.

Run scheduled discovery and ingestion outside interactive requests. Track game build, tree revision, PoB release, exporter commit and schema independently. Validate identifiers, relationships, coverage and unexpected changes before publishing. Retain approved historical snapshots for older builds. Never silently upgrade an imported tree or combine incompatible releases.

## PoB2 without a production VM

### Browser calculations

Start with [PoB2 v0.25.0 at 9a094f8](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/9a094f80853e72e5ca4a71530363dd5ea478dcb0). Use the same clean and patched Lua sources as the existing reference engine. Compile a compatible Lua interpreter to Wasm and provide only the required LuaJIT compatibility functions, UTF-8 support, read-only bundled files and headless callbacks. [A browser port](https://github.com/krauthaufen/pob-web) demonstrates this approach. Verify the 1.0 tree and third weapon set independently. Porting the desktop UI is unnecessary.

1. Verify browser redistribution rights for the interpreter, PoB2 code and game data before publishing assets. Cleared 16 December 2026: Lua 5.2.4, luautf8 and PoB2 are MIT, and the bundle carries PoB2's full `LICENSE.md`. GGG's game data already ships in PoB2's public releases and in the public browser ports pob.cool and pob.awx.at. Vaalglass meets GGG's [developer conditions](https://www.pathofexile.com/developer/docs): it is non-commercial and shows the non-affiliation notice. See [engine notices](../engine/NOTICE.md#game-data). Serve the bundle from R2 because it exceeds the [Workers Static Assets file limit](https://developers.cloudflare.com/workers/platform/limits/).
2. Lazy-load the verified bundle on first calculation. Run it in a dedicated browser Web Worker so the editor stays responsive. Reuse the [calculation contract](../engine/README.md#http-api) through typed messages. TypeScript handles bounded decoding and XML validation. Set the main skill, weapon set and configuration explicitly.
3. Use a fresh Lua state per calculation because the [headless wrapper](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/v0.25.0/src/HeadlessWrapper.lua) uses global state. Give the interpreter no network, shell, native extension or user filesystem access. Treat build content strictly as data. Cancel obsolete work and discard late responses after edits.
4. If loading, validation or calculation fails, show the reason and preserve editing, import, export and standalone formulas. Keep saved statistics distinct from fresh results. Never fall back automatically to paid compute infrastructure.

### Remote MCP on Workers Paid

Keep catalog, rules, import/export, saved-stat comparisons and supported TypeScript formulas available to anonymous MCP clients with no open browser. A remote call cannot access a player's browser Web Worker automatically.

For full browser-independent recalculation, test a [precompiled Wasm module on Workers](https://developers.cloudflare.com/workers/runtime-apis/webassembly/) with the same Lua sources and request contract. Workers Paid provides more CPU time, but the [128 MB isolate limit](https://developers.cloudflare.com/workers/platform/limits/) includes JavaScript and Wasm memory across concurrent requests. The [local Linux measurement](../engine/README.md#verification) of roughly 272 MiB per job motivates a separate Wasm benchmark. It does not predict Wasm usage.

Measure startup, peak memory, CPU per request and estimated cost for representative builds and overlapping requests. Load only the required tree and calculation data. Enable full Worker calculations only after verifying output parity, isolation and resource headroom. Use the same Worker adapter for MCP and server-side tRPC. Keep the production configuration independent of `ENGINE`, `ENGINE_B` and the private container Worker.

Until that check passes, `pob_status` must report remote recalculation as unavailable. A request for fresh PoB results must return an explicit limitation and point to the browser calculator. A player may export a result for MCP to inspect as a snapshot. Full headless MCP parity remains open if the module cannot fit. A paired browser relay would require separate approval and an active, consenting session.

### Patch ownership

Keep `engine/upstream.json` for the exact revision and `engine/patches/`, `engine/fixtures/` and `engine/scripts/` for corrections and verification. Fetch the pinned upstream source during the build. Apply patches in deterministic order to a clean copy. Keep `engine/Dockerfile` and the LuaJIT bridge as the local and CI reference. Regenerate ModCache with the reference engine and unset `CI` when checking the release cache.

Use structured overrides for missing gems, wrong values, item effects or passive records. Apply shared corrections to both the catalog and the engine. Use focused Lua patches for new mechanics, calculation or parsing fixes, configuration changes and selective backports. Regenerate derived files such as ModCache using the pinned engine's build procedure.

Each patch records its purpose, evidence, applicable game and upstream revisions, affected behavior and reproduction fixture. Show the game version, PoB version, Vaalglass revision, active fixes and known limitations on results. Allow comparison with clean upstream output.

```mermaid
flowchart TD
    Discover[Discover game and PoB releases] --> Pin[Pin source and catalog revisions]
    Pin --> Clean[Run fixtures against clean upstream]
    Clean --> Fixed{Does upstream now pass the patch fixture?}
    Fixed -->|Yes| Retire[Mark patch for retirement]
    Fixed -->|No| Apply[Apply applicable corrections]
    Apply -->|Conflict| Hold[Keep current release and report]
    Apply -->|Applied| Candidate[Rebuild caches and Lua and Wasm bundle]
    Retire --> Candidate
    Candidate --> Test[Compare Wasm and LuaJIT results and verify catalog]
    Test -->|Failure or unexplained change| Hold
    Test -->|Pass| Review[Review executable changes and retirements]
    Review --> Publish[Promote compatible catalog and engine together]
    Publish --> Monitor[Monitor failures and coverage]
    Monitor -->|Regression| Revert[Restore previous compatible pair]
```

For a new fix, reproduce the failure on clean upstream, establish the expected outcome from credible evidence and verify the smallest correction against unrelated builds. On upgrades, evaluate every patch independently, then test the complete combination. Retire a fix only when upstream covers its behavior. A failed patch application always requires review.

Automate discovery, candidate builds and regression reports. Once production updates are authorized, compatible data-only changes may promote automatically. Require review for executable changes, breaking schemas and unexplained result drift. Keep the previous working release available if upstream stalls. Compare patch notes, changed records, engine coverage and unsupported modifiers to identify gaps. AI-assisted proposals remain optional and subject to the same evidence and tests.

## Implementation order and helper boundaries

### Phase 0 — Coordinator

Verify the four existing Worker contracts and reconcile the Worker test script with the Vitest suite. Preserve the origin guard, public MCP, anonymous filter use and owner-only saved filters. Establish the shared schemas, feature registration and navigation. The coordinator owns shared files, dependency changes, migrations, integration and final checks. Each helper owns its feature modules, UI, adapters and contract fixtures. Coordinate shared edits centrally.

The [MCP discovery contract](../workers/test/worker.test.ts#L62-L101) compares complete sorted inventories. Extend its expected lists with each working registration. Keep every original name, the prompt and resource reads and the cross-origin 403. Verify both the old and new handlers through the same transport. Keep operator actions and unavailable integrations out of the public tool list.

### Phase 1 — Foundations

| Helper | Deliverable | Dependency |
| --- | --- | --- |
| A · Catalog | Offline TypeScript adapters, indexes, source rights, version selection and the 18 catalog operations | Shared contracts |
| B · PoB runtime | Browser Wasm adapter, isolation, Worker feasibility benchmark and comparison against local LuaJIT and desktop PoB | Shared build contract |
| C · Engine patches | Patch manifests, deterministic application, cache regeneration, regression comparisons and retirement | B for clean runtime, A for shared data corrections |
| D · Build formats | Share-code and XML parser, serializer, normalized builds, editor and native game export | Shared build contract |
| E · Updates and diagnostics | Discovery, candidate orchestration, compatibility reports, rollback and status | A–D for integrated candidates |

Start A, B and D together. C and E can prepare fixtures and interfaces while their dependencies land. Demonstrate one complete gem-to-effect lookup, one base-to-mod lookup, a matching clean PoB calculation, one data correction and one calculation fix before building on those contracts.

Accept pasted XML, URL-safe base64/zlib share codes and selected XML or text files. MCP accepts content. Reject unsafe XML, external entities, excessive nesting and decompression abuse. Preserve unknown sections, alternate sets and socket order through round trips. Add [native PoE2 Build Planner](https://www.pathofexile.com/developer/docs/game) JSON export using string passive IDs, skills, supports and equipment hints. Report unsupported meta gems and other lossy conversions.

#### First end-to-end proof

Use one independently authored three-weapon-set build with a known skill, one support, one equipped base, an alternate skill set, a custom XML section and deliberately outdated saved stats. Record the source versions, selected skill, active set, combat configuration and matching desktop outputs alongside it. Use the same fixture on both interfaces.

1. Import XML in the browser and its share code through MCP. Resolve the same gem, effect, base and eligible modifier at the imported revision. A missing revision must return an explicit gap and preserve export.
2. Recalculate with clean PoB2 in browser Wasm and local LuaJIT. Run the same fixture on the Worker candidate without an open browser. Compare life, resistances, selected-skill DPS and full DPS against the desktop capture. Require exact discrete values and document any rounding tolerance per metric before comparison. Change one support on set three and compare the delta against a second capture.
3. Export and reimport the edit. Confirm all unchanged sets, socket order and the custom section survived. Check that native export lists omissions. Disconnect the engine and repeat import and export. Saved values must remain visibly distinct from fresh results.
4. Run the data correction and Lua fix separately against failing clean fixtures, then together with the unchanged control build. Record the expected and actual differences. Reject an unrelated difference, a broken patch or a mismatched tree. Restore the previous release and reproduce its output.

This proof establishes the contracts for analysis work. It does not establish complete data coverage. Without a matching desktop capture, keep the calculation comparison open and continue independent catalog, exchange and UI work.

### Phase 2 — Analysis and integrations

| Helper | Deliverable | Dependency |
| --- | --- | --- |
| F · Mechanics | Exact and lexical stat search, related stats and source-attributed explanations | A |
| G · Validation | Build rules, passive graph and interactive skill/support explorer | A, D |
| H · Combat | Standalone formulas, full calculations, defensive reconciliation and comparisons | A–D |
| I · Timeless Jewels | Socket geometry, tribute effects and verified transformations | A and evidence for outcomes |
| J · Economy | Price history, valuations and upgrade analysis | A, D and H for calculated gains |
| K · Game state | Browser log/config processing and authorized account adapters | D for character imports, approved scopes for account access |

- **Mechanics.** Resolve stat IDs, fragments and text to gems, passives, ascendancies, uniques and mods. Distinguish verified effects from interpretation and link explanations to formulas.
- **Rules.** Evaluate skill-type conditions, minions, trigger ownership, duplicate families, Lineage exceptions and ineffective supports. Show compatible supports and conflicts as the player assembles a setup. Check requirements, resistances, survivability and Spirit. Skip missing fields. Use explicit mod groups, ordered spawn weights, item-specific affix limits and level requirements.
- **Graph.** Find connected allocations, shortest legal paths and nearby unallocated notables. Respect class, ascendancy, item-granted nodes, each weapon set, terminal masteries and traversal restrictions on sockets and keystones.
- **Combat.** Use PoB for configured builds. Provide TypeScript formulas for manual inputs and explanations. Cover hit damage, critical strikes, conversion, mitigation, ignite, poison, bleed, skill damage over time, accuracy and stun. Distinguish selected, combined and full DPS. Calculate life, Energy Shield, armour, evasion, resistances, block, EHP, maximum hits, Spirit, mana sustain, leech and charges. Compare gear, supports, paths and configuration changes. Reconcile defensive snapshots with per-stat tolerances.
- **Jewels.** Select an Undying Hate socket, tribute and displayed seed. Show radius, eligible nodes and verified effects. Index observations by game build, tree, jewel, tribute, seed, socket and node. Flag conflicts. Run searches in a Web Worker. The [reference's real-game tests are skipped](https://github.com/HivemindOverlord/poe2-mcp/blob/9363bf18ced7b0a136b2d22434e5ae6f6ac4b686/tests/test_tinymt32.py#L292-L315) and [PoB2 lacks seed data](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/868135ae474ee4014a32e3bd6a4a1d7a6e1ad4e9/src/Classes/PassiveSpec.lua#L1805-L1816). Require independent, cross-player and multi-socket verification before predicting unseen seeds.
- **Economy.** Use historical GGG exchange data and permitted poe.ninja economy overviews. Respect cache headers and validators, identify the application and show league, variant, currency, source and observation time. Estimate build value and improvement per currency. Keep seller listings separate from estimated prices.
- **Game files.** Parse selected `Client.txt` and `poe2_production_Config.ini` locally. Show last observed identity, level, area, deaths, AFK status, gateway, input and graphics settings where available. Support explicit refresh and permitted file handles, handle rotation and revoked access, and keep private chat, addresses and raw settings out of shared output.
- **Diagnostics.** Show service health, engine compatibility, snapshot freshness and safe version information. Let players review redacted issue drafts before submission. Keep cache invalidation operator-only and account for [Cloudflare's per-location cache](https://developers.cloudflare.com/workers/runtime-apis/cache/). Public MCP cannot modify service code or clear shared caches.

### Phase 3 — Integrated player experience

| Route | Experience |
| --- | --- |
| `/` | Existing loot-filter studio |
| `/build` and `/compare` | Import, edit, recalculate, compare and export |
| `/catalog` and `/mechanics` | Game records, explanations and reverse lookup |
| `/interactions` and `/tree` | Skill/support combinations and passive paths |
| `/combat` and `/jewels` | Formulas, calculations and verified jewel outcomes |
| `/trade` and `/game` | Market intelligence, local snapshots and available account integrations |
| `/status` and `/changelog` | Coverage, freshness, upstream revisions and Vaalglass corrections |

Keep README guidance player-focused. Put developer setup and operational instructions in [CONTRIBUTING.md](../CONTRIBUTING.md).

### Phase 4 — External dependencies and product decisions

- **GGG accounts.** The [API reference](https://www.pathofexile.com/developer/docs/reference) supports owner-authorized character equipment, skills and passives through `account:characters`, and filter validation and synchronization through `account:item_filter`. Use separate GGG OAuth consent and scoped server-side tokens. The [revocation endpoint](https://www.pathofexile.com/developer/docs/authorization) requires `oauth:revoke`. On disconnect, stop access locally even if remote revocation fails and tell the player how to revoke from their profile. Keep filters private by default. Public visibility is irreversible. League and ladder access require their service scopes. [GGG's policy](https://www.pathofexile.com/developer/docs) reported a pause on new applications at planning time. Recheck before integration.
- **Live listings.** No documented [OAuth scope](https://www.pathofexile.com/developer/docs/authorization) grants PoE2 listing search. Public stashes cover PoE1. Keep league, equipment needs, budget and listing results gated on supported access. Never ingest session cookies or call undocumented trade endpoints. A manual search handoff requires separate product approval.
- **Desktop access.** The browser engine calculates submitted builds. Inspecting or loading another running PoB instance, installing an add-on and continuous background monitoring require a separately approved, explicitly paired local connector. A full desktop-style PoB interface remains optional. The approved connector is the Vaalglass Helper: a signed Windows program that pairs with a device code at `/helper` and writes the owner's saved filters and builds into the PoE2 and PoB2 folders. It holds a revocable Vaalglass session and no game credentials.
- **Jewel coverage.** A recorded-outcomes-only release requires a product decision while prediction remains unverified. Never present observations as predictions.
- **Build storage.** Owner-scoped saved builds are optional. Preserve the existing private filter library independently.

## Acceptance and verification

Use one or two contract tests per feature through rendered components, MCP, tRPC or the calculation adapter. Keep additional guards for privacy, unsafe inputs, data loss and broken updates.

| Area | Acceptance criteria |
| --- | --- |
| Existing studio | All four baseline contracts pass. Filter creation, downloads, existing MCP tools, resources, prompts, origin checks and account isolation remain intact. |
| Data and updates | A known snapshot resolves linked records. Partial coverage is explicit. Corrupt or incompatible candidates preserve the previous working pair. |
| Engine and patches | Clean results match same-version desktop fixtures. Each patch fixes a demonstrated gap. Upstream fixes retire cleanly, unresolved conflicts halt promotion and rollback restores prior results. |
| VM-free operation | Run the production-shaped studio with no container bindings. Browser calculations must work on desktop and mobile without uploading XML. Verify cancellation, corrupted bundles and a revision mismatch. Exercise remote MCP with the browser closed and check both supported and unavailable responses. |
| Build exchange | Representative codes and XML preserve alternate sets, unknown sections and all three weapon sets. Malformed and oversized inputs fail safely. Native exports disclose omissions. |
| Rules and graph | Explanations identify sources. An incompatible support pair, excluded mod and invalid path through an ineligible socket yield actionable findings. Missing inputs remain unknown. |
| Combat and isolation | Verify opted-in DPS groups, weapon swaps, defenses, maximum hits and resources under explicit assumptions. Jobs cannot access another player's state or execute submitted code. |
| Jewels and economy | Verify geometry and observed outcomes. Check league, currency, variant, price dates and unavailable listing behavior. |
| Accounts and files | Check scope denial, revocation, filter privacy, log rotation and local redaction. Public diagnostics cannot expose private inputs or invoke privileged operations. |

### Verification sequence

1. **Baseline and every integrated change.** Run `yarn check`, `yarn test` and `yarn build` from the repository root. Match CI with `yarn biome ci` and `yarn typecheck`. Require the Worker test report to include all four original contracts. Use temporary D1 databases and local fixtures.
2. **Candidate release.** Keep the input checksums, catalog counts and gaps, clean and patched engine revisions, desktop comparisons, patch outcomes and rollback result with the candidate. Run build A, unrelated build B and A again. A must reproduce its original outputs and B must contain none of A's private fields. Exercise malformed XML, excessive decompression, an unavailable engine and a rejected candidate before promotion.
3. **Browser and MCP.** At desktop and phone widths, open each route directly, navigate by keyboard and complete import → edit → compare → export. Check the two interactive explorers, local file permission loss and filter creation from inline text with the catalog and engine unavailable. From a fresh anonymous MCP client, read the three new resources, resolve both new prompts and follow their tool calls. Verify the API and MCP agree on IDs, versions, findings and unavailable data.
4. **Review.** Compare `git diff origin/main...HEAD`, `git diff HEAD` and `git status --short` so uncommitted and new files are accounted for. Report which checks used fixtures, which used real integrations and which remain blocked. Keep deployment and remote migrations out of this work.

## Implementation evidence on 13 December 2026

**Before the Wasm migration.** The [studio Worker](../workers/wrangler.jsonc) runs without an engine binding or R2 account. An earlier adapter targeted a private Worker and Linux container. That deployment path was removed. Retain the measurements below as reference evidence only. The [later measurements](#worker-feasibility) cover browser Wasm and local workerd. The studio alone supports import, editing, export, formulas, saved comparisons, market lookups and the original filter studio. No production binding, migration or deployment was applied.

| Reference capability | Branch behavior and evidence |
| --- | --- |
| 18 catalog tools and 2 mechanics tools | All 20 ran through anonymous MCP with original fixtures. [Catalog contracts](../workers/test/catalog.test.ts) cover missing revisions, linked records and importer failures. |
| 2 build exchange tools | [HTTP contract](../workers/test/worker.test.ts) imports the engine fixture by share code, edits it, and verifies preserved custom XML, weapon set three, native IDs and missing-revision reporting. |
| 4 rules tools | All ran through MCP. [Rules contracts](../workers/test/rules.test.ts) cover skill types, support conflicts, ordered spawn weights, blocked paths and separate weapon allocations. |
| 3 combat tools | Formula and saved-stat reconciliation worked without an engine. The local Linux image provided fresh DPS through the MCP adapter. [Combat contracts](../workers/test/combat.test.ts) also exercise configured comparisons and unavailable calculations. |
| 5 diagnostics | Four read-only or draft tools ran through MCP. Cache invalidation stays with the operator through CACHE_REVISION. |
| 6 desktop tools | Five operate on submitted content or report hosted engine status. The add-on installer remains absent. No desktop control was attempted. |
| 2 local game tools | Both ran with synthetic excerpts. The browser reads files locally. [Game and market contracts](../workers/test/companion.test.ts) cover redaction, rotation, currency, variants and trends. |
| 2 trade tools | Both remain blocked. Five separate market tools returned economy data and estimates through MCP, including GGG exchange history and poe.ninja observations. |

The HTTP inventory has 53 tools, six resources and four prompts. It includes 40 equivalents or adaptations of the 44 reference capabilities, the seven original filter tools, five market tools and build comparison. An unavailable engine returns an explicit error for fresh calculations. The browser and MCP comparison services keep saved statistics separately labeled.

### Reproducible private candidate

[The importer](../catalog/README.md) resolved 32,139 records for game 1.0.0.3.3, tree 1.0.0 and PoB2 v0.25.0. It recorded 1,257 gaps, including unresolved names and stat text. The candidate stayed in ignored local storage. Staging rejected the unreviewed rights. No upstream catalog is bundled with the app.

Using these private files behind an in-memory R2 adapter, tRPC resolved Fireball and its effect, Controlled Destruction, Iron Ring with 100 eligible prefixes, the Twister correction and all four passive string IDs from the three-set fixture. Undying Hate had five tribute options and 24 eligible nodes within radius 1,800 of socket 36634. The geometry uses the [pinned radius table](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/9a094f80853e72e5ca4a71530363dd5ea478dcb0/src/Modules/Data.lua#L648-L685) and [distance multiplier](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/9a094f80853e72e5ca4a71530363dd5ea478dcb0/src/Data/Misc.lua). No observed transformation was treated as a prediction. The explorer stays in development pending a product decision.

### Calculation and remaining verification

The browser imported [three-sets.xml](../engine/fixtures/three-sets.xml) and identified a level 85 Duelist with Fireball, Controlled Destruction and weapon set three. The checks showed a mismatched fixture tree and skipped missing data at phone width. A separate edit from level 76 to 77 survived navigation and comparison, and the browser produced a share code.

For the Linux comparison, use the same three-set fixture with its saved configuration, main group 1 and weapon set 3. Include group 1 in full DPS, then replace only Controlled Destruction with level 1 Elemental Focus. The read-only AMD64 container ran without networking. Both clean and patched MCP handlers gave 146.5969 full DPS before the change. The clean tRPC comparison returned the following values.

| Metric | Controlled Destruction | Elemental Focus | Desktop acceptance |
| --- | ---: | ---: | --- |
| Life | 1195 | 1195 | Exact |
| Selected hit DPS | 145.8333 | 156.0417 | Within half of the desktop display's last digit |
| Full DPS | 146.5969 | 156.0417 | Within half of the desktop display's last digit |

Desktop parity: on 16 December 2026, a public level 90 Master at Arms build exported by PoB2 recalculated in the v0.26.0 browser calculator to its saved PoB stats exactly, including life, resistances, attributes, armour, evasion, combined DPS and effective health. No same-version desktop screenshot exists yet, because PoB2 opened no window under Wine on macOS. To add one, capture both cases with clean desktop PoB2 at the pinned version, compare the metrics above and require exact integer resistances. Keep the screenshots or exported desktop results and the unrounded engine outputs with release evidence. Any unexplained difference holds promotion. [Engine verification](../engine/README.md#verification) covers Linux reproducibility, patch behavior and isolation. Local measurements do not establish Cloudflare cost or throughput. Real GGG consent, live listings, desktop pairing, player file permissions and cross-player jewel observations remain unverified.

### Workers-only migration

The [production configuration](../workers/wrangler.jsonc) has no container, compute service or fallback binding. Browser import, edits, share codes and XML export use the shared build parser locally. Native export asks for the selected catalog’s public ID map. The optional validation button identifies the build submission explicitly. Market estimates request only public price categories. The [calculator](../src/combat/bundle.ts) checks the selected catalog revision, tree, upstream, SHA-256 digests and the interpreter’s returned version and fixes. Both sides of a comparison use the same module and data. Only reviewed, content-addressed assets can be published. The Linux reference remains local and CI only.

The first phone-width check imported the three-set fixture, enabled full DPS, switched the support, and exported and reimported the resulting code. The network log showed the manifest and two calculator file GETs without a build submission. With a failing engine the browser preserved the support change and displayed the saved comparison. An anonymous MCP run with the test page closed exercised 46 added tools. Both fresh-calculation tools returned the browser guidance. The remaining 44 worked with original fixtures, synthetic local excerpts or live exchange data. The example jewel and seed 7 outcome are invented for local testing. They provide no evidence about real predictions.

[Verification commands](../CONTRIBUTING.md#browser-and-worker-verification) reproduce the private support-swap and precompiled Worker checks. Use the same tree and patch manifest as the Linux reference. Preserve the remote limitation unless the resource, isolation, parity and release gates all pass.

The corrected private calculator ran at 1280 and 390 CSS pixels in Farero’s desktop browser. Clean and patched results for Fireball on set 3 matched the Linux support comparison above. The smaller bundle with only the 1.0 passive tree reproduced the comparison in the adapter test and in the patched browser. Changing options cleared the prior result. Cancelling an in-progress comparison left no late output. The four calculator requests generated twelve GETs for manifests and hashed files with no XML, share code or player identifier. A phone-width viewport does not measure memory pressure on a physical phone.

### Worker feasibility

**A dedicated calculation Worker looks feasible locally.** The [optimized build](../wasm/README.md#local-worker-experiment) ran PoB2 without a connected browser, container or external compute service. Keep the studio separate and leave remote MCP and tRPC recalculation disabled until the rollout checks below pass.

#### Optimized Worker results

The [benchmark](../workers/scripts/benchmark.ts) uses the application build parser, pinned interpreter, clean and patched Lua sources, and a fresh Wasm instance per calculation. A 4.47 MiB compressed data module replaces the full in-memory bundle. The Worker skips desktop setup and loads only the selected passive tree and explicitly referenced items from a private copy of the build. The linker limits Wasm to 104 MiB.

| Local workerd check | Result |
| --- | --- |
| Seven cases in clean and patched modes | 14/14 passed, including 241 numeric comparisons, skill, weapon set and unsupported lines |
| Controlled Destruction to Elemental Focus, saved stats untouched | Fireball TotalDPS increased from 145.83 to 156.04. All 839 numeric fields matched the Linux LuaJIT result |
| Three synthetic inputs, including five trees and 125 items | All 855 numeric fields per case matched the full native LuaJIT calculation. Selecting tree five and item 125 changed life from 1,195 to 1,273 |
| Failure and recovery | Bad XML and a missing skill returned 400. Adding 5 MiB of notes exhausted Wasm and returned 422. The same local Worker then returned correct results for A, B and A again |
| Two requests submitted together | Both matched in 7.50 s total. This is consistent with sequential calculation and does not establish simultaneous memory headroom |

Two local runs each measured 21 successful single requests plus an overlapping pair. Startup took 109–128 ms. Wasm peaked at 101.13–102.13 MiB per successful job. Median wall times were 3.84 and 3.92 seconds. Median process CPU was 3.80 and 3.85 seconds, but two requests in the first run consumed over 25 seconds each. At [Workers Standard marginal rates](https://developers.cloudflare.com/workers/platform/pricing/), the run means of 4.08–5.85 CPU seconds would cost about $82–117 per million calculations above included usage, excluding base and storage charges. Local process time cannot predict billed CPU.

For two large requests, 65 debugger samples each paired Wasm size with allocated V8 heap, backing storage and reported embedder heap from `Runtime.getHeapUsage`. The highest sampled sums were 115.97 and 116.41 MiB. Separate output-only samples reached about 121 MiB. Sampling affects garbage collection, misses peaks and omits some overhead. Cloudflare’s [128 MB limit](https://developers.cloudflare.com/workers/platform/limits/) covers the entire isolate across concurrent requests.

#### Before enabling remote calculation

1. Compare real endgame builds against full LuaJIT and desktop PoB2, including summons, radius jewels, unique requirements, hidden item references, alternate sets and configurations. Investigate every mismatch and retain the original XML.
2. After approval for a private deployed test, measure CPU tails and isolate memory under bursts, large inputs, repeated failures and recovery. Verify job isolation, bounded input handling and explicit unavailability on resource failure. Keep the browser calculator available.
3. Require reviewed release and distribution rights, parity and resource headroom before wiring the same dedicated Worker into MCP and tRPC. No deployment or public engine release is part of this benchmark.

#### Earlier browser build in workerd

Local workerd accepted the precompiled browser Wasm module. The 33.4 MiB data bundle includes only the pinned passive tree. Startup of the local harness and runtime took 112 ms. The [benchmark](../workers/scripts/benchmark.ts) verified the Linux reference stats for A, B, A again and two overlapping requests. Both runs of A returned 1,195 life and B returned 1,124. The [128 MB isolate budget](https://developers.cloudflare.com/workers/platform/limits/) includes JS and Wasm. The Wasm allocation alone exceeded that budget on every request.

| Local workerd case | Wall time | CPU per request | Peak Wasm per job | Sampled process RSS |
| --- | ---: | ---: | ---: | ---: |
| Three sets (A) | 6,266 ms | 6,290 ms | 367.7 MiB | 542 MiB |
| Control (B) | 5,641 ms | 5,580 ms | 354.1 MiB | 594 MiB |
| Three sets again | 5,961 ms | 5,890 ms | 374.4 MiB | 617 MiB |
| A and B together | 11,900 ms | 5,890 ms | 366.6 and 364.9 MiB | 635 MiB |

RSS includes the entire process. The CPU estimates come from the local workerd process and depend on hardware and other local activity. Applying [Workers Standard marginal rates](https://developers.cloudflare.com/workers/platform/pricing/) above the included allowances gives roughly $112–126 per million calculations, excluding base charges, storage and reads. This is a sizing estimate only. No paid Worker was deployed or measured. The optimized build above reduces this working set.

The final private bundle passed both [Wasm contracts](../wasm/test/runtime.test.ts), including all seven fixtures in clean and patched modes, repeatability and rejected inputs. The 31 application tests passed across eight suites, including the original filter and account contracts. The local build, Biome and TypeScript checks passed. The new scheduled job has not run on GitHub. No production assets, account integrations, remote schema changes or desktop results were published.
