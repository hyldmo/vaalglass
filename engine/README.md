# Vaalglass PoB2 engine

This directory builds a Linux container that runs [Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) headlessly. Use it only as the Linux reference in local tests and CI. Production runs on Workers and calculations run in the browser. The engine is a separate program with its own [notices](NOTICE.md).

## Layout

| Path | Purpose |
| --- | --- |
| `upstream.json` | Pinned PoB2 commit, game and tree versions, LuaJIT and luautf8 commits, known limitations |
| `Dockerfile` | Builds LuaJIT and luautf8, fetches PoB2 by commit hash, builds the engine trees, runs the bridge |
| `bridge/server.ts` | HTTP bridge on port 8080. Validates requests and queues jobs. |
| `bridge/run.ts` | Starts one LuaJIT process for each job |
| `bridge/calc.lua` | Loads one build in PoB2, applies the requested options and prints the result |
| `patches/manifest.json` | Ordered Vaalglass fixes with purpose, evidence, revisions and fixture |
| `patches/lua/` | Lua patches, applied with `git apply` |
| `patches/overrides.json` | Structured data corrections, shared with the catalog |
| `fixtures/` | Original test builds and the recorded regression baseline |
| `scripts/prepare.ts` | Builds the clean and patched trees and the version record |
| `scripts/evaluate.ts` | Checks each patch, the combination, drift and reproduction for a candidate |
| `scripts/author-fixtures.lua` | Writes the fixture builds through PoB2's own API |
| `test/engine.test.ts` | Contract tests against a running container |

## Build and run

Docker Desktop on Apple silicon builds for arm64. Add `--platform linux/amd64` to compare the Linux CI target.

```sh
docker build -t vaalglass-engine engine
docker run --rm --read-only --tmpfs /tmp -p 8080:8080 vaalglass-engine
node --test engine/test/*.test.ts
```

## HTTP API

`POST /calculate` takes JSON:

| Field | Type | Meaning |
| --- | --- | --- |
| `xml` | string, at most 2 MiB | PoB2 build XML. A DOCTYPE, entity declarations or nesting deeper than 64 levels is rejected. |
| `skill` | integer, optional | Skill group to use as the main skill, counted from 1 in the order the build saves them. PoB drops granted groups whose item or passive is missing, and the number still selects the same group. |
| `weaponSet` | 1, 2 or 3, optional | Weapon set. Set 3 needs a build that can use a third set. |
| `configuration` | object, optional | PoB configuration options by variable name, such as `enemyIsBoss` or `conditionLowLife`. Values must match the option type. Unknown names appear in `unsupported`. |
| `clean` | boolean, optional | Use clean upstream without Vaalglass fixes |

A success returns `{ stats, skill, weaponSet, version, assumptions, unsupported, options }`:

- `stats` holds every finite number in PoB's main output, plus `Minion.*` values. Non-finite values are left out.
- `version` is `{ upstream, game, revision, fixes }`. `revision` is `clean` or `vg-` with a hash of the applied patch content.
- `assumptions` lists the chosen skill, weapon set, tree, configuration and engine limitations. Saved statistics in the XML are always ignored.
- `unsupported` lists item modifier lines PoB cannot use, unrecognised gems by saved group number and unknown configuration options.
- `weaponSet` is the set PoB used. If the main skill is not in the requested set, PoB uses a set that has it, and `assumptions` says so.
- `options` maps each configuration option that PoB shows because of the build to the value PoB calculates with. An example is `multiplierLeviathanScale: 10` for The Leviathan. The value is the saved input, else PoB's placeholder, else its default. Options that PoB always shows are left out.

Errors return `{ error }` with status 400 for an invalid request or build, 413 for a body over 3 MiB, 422 when PoB fails while calculating the build or cannot calculate the chosen skill group, 503 when the queue is full, 504 after 45 seconds and 500 for an engine failure. A group with an unrecognised gem or a granted group that PoB drops returns 422. The engine never returns the numbers of another skill, such as Punch, in its place. `GET /health` returns the patched and clean versions.

## Isolation

- Every job runs in a new LuaJIT process. Nothing from one build reaches the next.
- The bridge passes only data to PoB. `calc.lua` removes `os.execute`, `io.popen`, `package.loadlib`, FFI and file writes before PoB loads. Only `lua-utf8` can load as a native module.
- Engine files belong to root and are read-only. Jobs run as the `node` user. Run the container with `--read-only`.
- The engine needs no network. PoB's curl and socket modules are absent.
- The bridge never logs build content and discards PoB's console output. Responses use `Cache-Control: no-store`.
- Two jobs run at once and 16 can wait. A full queue returns 503. A queued job whose caller has gone away does not run.

## Fixes

Each manifest entry records its purpose, affected behaviour, evidence, the upstream revisions it was checked on, the upstream commit that fixed it and a fixture with an expectation. Nine fixes are active at v0.27.0 (`vg-0003`–`vg-0011`), backporting open upstream PoB2 fixes for PoE2 1.0 mechanics. Two earlier fixes from v0.25.0 are retired:

| Fix | Type | What it changed | Upstream | Status |
| --- | --- | --- | --- | --- |
| `vg-0001` | Lua | Parses "Gain Physical Thorns damage equal to 8% - 12% of maximum Life" | [1c90fe1](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/1c90fe157c7d2c19a7043cd622548b8bd47c69cd) | Retired in v0.26.0 |
| `vg-0002` | Data | Twister hit rate follows its hit interval | [9df80ed](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/commit/9df80edb0a3316fef3889fa1e73923f2bdda69cd) | Retired in v0.26.0 |
| `vg-0003` | Lua | Parses Treefingers' main hand Strength line and Ngamahu's Chosen's Rage line | [#2988](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2988) | Active |
| `vg-0004` | Lua | Counts Barrage repeats as extra hits; fixes Detonating Arrow and Sand Disk hit rates | [#2985](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2985) | Active |
| `vg-0005` | Lua | Applies Long Fuse I, Long Fuse II and Planned Fuse detonation damage | [#2961](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2961) | Active |
| `vg-0006` | Data | Maps Charge Regulation's Power Charge critical hit chance stat | [#2956](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2956) | Active |
| `vg-0007` | Lua | Uses PoE2 game constants for inherent Rage loss delay (4s) and rate (5/s) | [#2910](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2910) | Active |
| `vg-0008` | Lua | Lets Zenith I/II apply above 90% Mana (`conditionAbove90Mana`) without Full Mana | [#2939](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2939) | Active |
| `vg-0009` | Lua | Maps Uruk's Smelting Armour Break and Physical Damage taken debuff (`multiplierUruksSmeltingStacks`) | [#2883](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2883) | Active |
| `vg-0010` | Lua | Removes the extra base hit from Dark Effigy (Vile Effusion) DPS | [#2938](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2938) | Active |
| `vg-0011` | Lua | Maps Elemental Confluence damage per Elemental Ailment and caps Stoicism at 30% | [#2962](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2962) | Active |

### Overrides format

`patches/overrides.json` is an array of `{ kind, id, changes }`. The engine applies `skill` (records in `Data/Skills`), `gem` (`Data/Gems`) and `base` (`Data/Bases`). `id` is the PoB record key. Each key in `changes` is a dotted path inside the record. Numeric segments are Lua positions, counted from 1. Each value replaces the value at that path, and `null` removes it. In a JSON object value, keys made of digits become Lua positions. An active `data` patch in the manifest must claim every override. An override that matches no record stops the engine at startup.

### ModCache

Upstream's shipped `Data/ModCache.lua` at v0.25.0 no longer matches what its own regeneration produces. Regeneration adds 1,020 entries and removes 1,362. Desktop players use the shipped file, so the clean tree keeps it. For a Lua patch with `regenerateModCache`, `prepare.ts` regenerates the cache before and after the patch and changes only the entries that differ. For `vg-0001` that is two entries.

### Add, check and retire a fix

1. Reproduce the gap with a fixture on the clean engine. Add the patch or override and a manifest entry with evidence.
2. Run the evaluation. It writes `report.json`, `baseline.json`, `status` and `log.txt`:

   ```sh
   docker build --target report --output type=local,dest=engine/reports engine
   ```

   For each active fix alone, the report says `keep`, `retire` or `hold`. A fix is `retire` when upstream already contains the Lua patch or when the fix changes nothing. It is `hold` when it conflicts, misses its expectation, or clean upstream already meets the expectation. The script then applies every kept fix together, checks each expectation again and requires identical results on the control build. `status` is `1` for any hold.
3. Review the report. For a deliberate change, copy `reports/baseline.json` to `fixtures/baseline.json`. The same upstream and Vaalglass revision must reproduce the baseline exactly.
4. To check a new upstream revision, add `--build-arg POB_COMMIT=<full sha>`. A fix with status `retire` gets `"status": "retired"`, a `retiredIn` commit and, for a data fix, its overrides leave `overrides.json`.

The normal image build stops when a Lua patch conflicts or is already upstream, so no image ships with a broken patch.

### Rollback

`version.revision` names the exact patch content and `version.upstream` the PoB2 commit. To reproduce earlier results, use the corresponding pinned source tree and patch revision. See [release instructions](../CONTRIBUTING.md#engine-and-catalog-releases) for browser rollback.

## Verification

Checked on 13 December 2026 on Apple silicon with Docker 29.9.2. Rows that name v0.26.0 were checked on 16 December 2026; rows that name v0.27.0 were checked on 20 December 2026. Checks ran on arm64 unless a row says otherwise. No check used a desktop PoB capture.

| Check | Result |
| --- | --- |
| Runtime parity with upstream CI | Our LuaJIT and luautf8 build regenerates a ModCache byte-identical to the one from upstream's own amd64 test image, `ghcr.io/pathofbuildingcommunity/pathofbuilding-tests@sha256:171dc3da…` (SHA-256 `182befe0…`). |
| Contract tests | At v0.27.0 (`vg-737698a22074`), 7 of 7 pass against the built image in a `--read-only` container, including Leviathan build-conditional `options` |
| Patch evaluation at v0.27.0 | All 9 active fixes (`vg-0003`–`vg-0011`) fail on clean, pass alone and pass together with status `keep`. `control.xml` shows no drift. `leviathan.xml` calculates 10 scales by default and 0 Lightning Resistance. |
| Patch evaluation at v0.26.0 | `vg-0001` retires because upstream contains it and `vg-0002` retires because it changes nothing. The control build shows no drift. |
| Patch evaluation at v0.25.0 | Both fixes fail on clean, pass alone and pass together. The control build shows no drift. |
| Skill selection at v0.26.0 | `skill-groups.xml` drops its granted group 1 on load. Skill 2 still calculates Fireball, and skill 3, with an unrecognised gem, returns 422. The v0.25.0 engine returned Punch for skill 2. |
| Public build at v0.26.0 | A public level 90 Master at Arms build calculates Eviscerate from saved group 8. TotalDPS, CombinedDPS, average damage, speed and life cost equal the values that desktop PoB saved in its XML. |
| Reproduction | A second evaluation reproduces `fixtures/baseline.json` exactly |
| Candidate upstream | At dev head `868135a`, `vg-0001` retires because upstream contains it and `vg-0002` retires because it changes nothing. Status 0, no hold. |
| linux/amd64 | The image builds with `--platform linux/amd64` and reports the same revision. Three fixture cases give stats identical to the arm64 baseline. Jobs took about 13 s under emulation, so that time says nothing about native amd64. |
| No network | Calculations succeed with `--network none` |
| Hostile input | DOCTYPE, deep nesting, unknown fields, oversized bodies and malformed XML are rejected. Lua text inside XML stays data. |
| Time | 220 ms from container start to `/health`. About 3.3 s per job, almost all PoB start-up. Two parallel jobs give about 0.6 jobs per second. |
| Memory | About 272 MiB peak per job |

## Known gaps

- **Desktop parity is unverified.** No same-version desktop capture exists yet. The baseline records Linux results only. Compare it with the Windows desktop before trusting exact numbers.
- Timeless jewel seed effects, `text` configuration options and passive or modifier overrides are not supported.
- Rights for hosted processing of GGG data are unresolved. See [NOTICE.md](NOTICE.md).
