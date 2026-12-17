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
| `tree.json` | Passive tree export: `classes`, `groups`, `constants.orbitRadii`, `constants.skillsPerOrbit` and `nodes` with `group`, `orbit`, `orbitIndex`, `out`, `in`, node flags and stat lines. |
| `mods.json` | Mods by ID: `name`, `generation_type`, `domain`, `groups`, `required_level`, ordered `spawn_weights`, `stats` and `text`. |
| `base_items.json` | Bases by ID: `name`, `item_class`, `tags`, `drop_level`, `prefixes`, `suffixes`, `implicits`, `requirements` and `properties`. |
| `uniques.json` | Uniques by ID: `name`, `base` (ID or name), `mods` lines, `grants`, `variants` and `flavour`. |
| `effects.json` | Original mechanic explanations: `name`, `text`, `interpretation`, `stats`, `formula` and `verified`. |
| `stat_translations.json` | `ids` and `English[].string` templates. The importer uses them to find stat IDs for passive and unique lines. Lines without a match become gaps and keep that kind partial. |
| `art.json` | Inventory art by entry ID: `path` (the RePoE `Art/...` path without `.dds`) plus `width` and `height` in inventory cells. The build page loads the images from RePoE's GitHub Pages. When RePoE lags the game or fails to load, the fetch keeps what it can get and lists the gap in `manifest.json`. |

The [candidate fetcher](../workers/scripts/fetch-catalog.ts) checks the game manifest and file digests, the official tree release and the PoB export version. It records missing effects and unresolved unique bases. It uses the explicit coordinates and shared class starts in the official tree when present. Base IDs have a `base/` prefix so an item and the skill it grants can coexist. Record the upstream revision and rights in the manifest. The fetcher marks every source for hosted processing and public display. GGG publishes the tree export for tool developers, and the other sources extract GGG-owned game data on the same basis as other fan tools. That basis needs the non-affiliation notice on every page and no commercial use. Redistribution stays off, so bulk MCP resources leave these records out. Review these rights again when a source or GGG's developer policy changes.

## Overrides

`engine/patches/overrides.json` is an array of `{ kind, id, changes }`. Keys in `changes` are dotted paths, such as `fields.castTime`. An override with a catalog kind changes that record, or adds it when `changes.name` is set. A PoB `skill` override applies to matching granted effects on gems. The importer translates Lua stat-set indices to array offsets. Records absent from this catalog are listed under `engineOnly`.

## Releases

Follow [the release procedure](../CONTRIBUTING.md#engine-and-catalog-releases). The staging script generates the D1 index for the [Drizzle schema](../packages/db/schema.ts) after review. The Worker caches one immutable snapshot per isolate. With no R2 binding it uses the bundled fixtures. A missing active pointer in a configured bucket is an error. A specific historical revision can still be requested. Bulk MCP resources include only records with redistribution permission.
