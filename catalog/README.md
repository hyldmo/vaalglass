# Catalog importer

`import.ts` turns a source bundle into one immutable catalog release. It runs offline with Node 24 and has no dependencies.

The revision is the manifest revision plus the first 8 hex digits of the entries checksum. The same sources and the same importer rebuild the same release, and any change to the records gets a fresh revision.

```sh
node --experimental-transform-types catalog/import.ts <source-dir> out/releases/<revision>/catalog.json
```

| Option | Use |
| --- | --- |
| `--overrides <file>` | Shared corrections. The default is `engine/patches/overrides.json`. |
| `--previous <catalog.json>` | Reject the release if a kind loses more than 10% of its records. |
| `--allow-drop` | Accept a reviewed drop. |

The importer prints a report with counts, coverage, gaps and checksums. It exits with status 1 and writes nothing when a reference is broken, an ID repeats, the revision is invalid or an override targets a missing record.

## Bundled fixtures

`fixtures/source` holds original sample records written for Vaalglass. They are not game data. The Worker bundles the release built from them, so the catalog works without R2. After you change the sources or the shared overrides, rebuild it:

```sh
node --experimental-transform-types catalog/import.ts catalog/fixtures/source workers/src/catalog/fixture.json
yarn biome format --write workers/src/catalog/fixture.json
```

`workers/test/catalog.test.ts` fails when the bundled file differs from a fresh build.

## Source bundle

| File | Shape |
| --- | --- |
| `manifest.json` | `revision`, `game`, `tree`, declared `coverage` per kind, and `sources`. Each source has `url`, `revision`, `retrievedAt`, `rights`, `attribution`, `permittedUses` and its `files`. |
| `gems.json` | Gems by ID: `name`, `type` (`spell` or `support`), `tags`, `description`, `stats`, `requires`, `excludes`, `family`, `effects`, `levels` and other values. |
| `tree.json` | Passive tree export: `classes`, `groups`, `constants.orbitRadii`, `constants.skillsPerOrbit` and `nodes` with `group`, `orbit`, `orbitIndex`, `out`, `in`, node flags and stat lines. A node whose text names a jewel radius, such as the Medium Radius of Entwined Realities, has `radius` in tree units from PoB2's radius table. `statIds` lists the stats that the game's passive table gives the node. |
| `mods.json` | Mods by ID: `name`, `generation_type`, `domain`, `groups`, `required_level`, ordered `spawn_weights`, `stats` and `text`. |
| `base_items.json` | Bases by ID: `name`, `item_class`, `tags`, `drop_level`, `prefixes`, `suffixes`, `implicits`, `requirements` and `properties`. |
| `uniques.json` | Uniques by ID: `name`, `base` (ID or name), `mods` lines, `statIds`, `grants`, `variants` and `flavour`. `statIds` lists the stats of the item's own modifiers. |
| `effects.json` | Original mechanic explanations: `name`, `text`, `interpretation`, `stats`, `formula` and `verified`. |
| `stat_translations.json` | `ids` and `English[]` templates with `string` and `format`. The importer uses them to find stat IDs for passive and unique lines. Lines without a match become gaps and make that kind partial. |
| `passive_stat_translations.json` | The game's passive skill descriptions in the same shape. The tree text comes from them. |
| `art.json` | Inventory art by entry ID: `path` (the RePoE `Art/...` path without `.dds`) plus `width` and `height` in inventory cells. The build page loads the images from RePoE's GitHub Pages. When RePoE lags the game or fails to load, the fetch keeps what it can get and lists the gap in `manifest.json`. |

The [candidate fetcher](../workers/scripts/fetch-catalog.ts) checks the game manifest and file digests, the official tree release and the PoB export version. It records missing effects and unresolved unique bases. It uses the explicit coordinates and shared class starts in the official tree when present. Base IDs have a `base/` prefix so an item and the skill it grants can coexist. Record the upstream revision and rights in the manifest. The fetcher marks every source for hosted processing and public display. GGG publishes the tree export for tool developers, and the other sources extract GGG-owned game data on the same basis as other fan tools. That basis needs the non-affiliation notice on every page and no commercial use. Redistribution stays off, so bulk MCP resources leave these records out. Review these rights again when a source or GGG's developer policy changes.

The manifest calls a kind `complete` when no record and no value of it is missing. A gap that the fetcher finds, such as an unresolved unique base, makes its kind `partial`, and so does a line without a stat ID in the importer. Missing art is listed as a gap and leaves the kind complete.

### Gems, skills and uniques from the pinned engine

RePoE's PoB export can be days behind a PoB2 release. Gems that it lacks drop out of the candidate. To take gems, skills and uniques from the engine pin, export them from a prepared engine directory and pass the export to the fetcher:

```sh
node --experimental-transform-types workers/scripts/export-pob.ts <engine dir> <runtime.wasm> .context/pob
node --experimental-transform-types workers/scripts/fetch-catalog.ts .context/releases/discovery.json .context/sources --pob .context/pob
```

The engine directory comes from `engine/scripts/prepare.ts`, and `runtime.wasm` from `wasm/build.ts`. The export runs PoB's own data modules in the WebAssembly runtime with [`export-catalog.lua`](../engine/scripts/export-catalog.lua) and writes `Gems.json`, `Skills/<group>.json` and `Uniques/<file>.json` in RePoE's shapes. It reads only the clean tree, so Vaalglass overrides still apply in the importer. `version.json` names the upstream commit and the SHA-256 of each Lua file. Each hash matches the raw file on GitHub at that commit. The fetcher rejects an export when its commit differs from the engine in the discovery report. The manifest then names Path of Building 2 at that commit as the `pob` source, and the RePoE version gap does not apply. Without `--pob`, the fetcher uses RePoE as before.

### Stat IDs for passive and unique lines

The importer compares each line with the templates after it removes game markup, PoB tags such as `{variant:1}` or `{desecrated}`, letter case and line breaks. A number can stand for a placeholder, also as a range with a sign, such as `+(10-15)`. The plus must agree with the template's format: `Has 2 Charm Slots` and `Has +2 Charm Slots` are two stats.

- A tree line uses the passive and the general descriptions. It never takes an item-only `local_` stat. A unique line uses the general descriptions.
- Many stats share one text, such as the local and the global `increased Attack Speed`. The record's `statIds` say which of them it has, and a line takes only those. The fetcher reads them from the game's passive table and from PoB2's `Export/Uniques` files, which name each modifier of a unique by its game ID. The implicits of a unique's base count too.
- The game has no record for a class version of a node. Its shared texts take the stat that other passives have.
- PoB wraps a long modifier over up to four lines, and one of those lines can fit another stat alone. The longest run of lines that names a stat of the record wins.
- A line that fits one template takes its stats when `statIds` names none of them, because PoB writes a few lines by hand. When several templates fit and `statIds` does not settle it, the line is a gap that says `several stat IDs fit`.
- PoB2's item parser reads some unique lines as item properties: `Requires Level`, variant choices, `Sockets`, `Radius`, `Limited to`, `Base Type Id`, `Crafted`, `Corrupted` and `Mirrored`. They have no stat ID and are no gaps. The record text keeps them.

PoB2 keeps the history of a unique as `Version:` lines. A `{version:...}` line, the base line too, applies only to the versions it lists. The fetcher keeps the version that PoB selects: the last one, unless the item names a `Selected Version`.

## Overrides

`engine/patches/overrides.json` is an array of `{ kind, id, changes }`. Keys in `changes` are dotted paths, such as `fields.castTime`. An override with a catalog kind changes that record, or adds it when `changes.name` is set. A PoB `skill` override applies to matching granted effects on gems. The importer translates Lua stat-set indices to array offsets. Records absent from this catalog are listed under `engineOnly`.

## Releases

Follow [the release procedure](../CONTRIBUTING.md#engine-and-catalog-releases). The staging script generates the D1 index for the [Drizzle schema](../packages/db/schema.ts) after review. The Worker caches one immutable snapshot per isolate. With no R2 binding it uses the bundled fixtures. A missing active pointer in a configured bucket is an error. A specific historical revision can still be requested. Bulk MCP resources include only records with redistribution permission.
