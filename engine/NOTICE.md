# Engine notices

The local and CI reference engine is a separate program from the Vaalglass web application. It runs Path of Building Community (PoE2) in a container and adds a small HTTP bridge.

## Components

| Component | License | Where the full notice is |
| --- | --- | --- |
| Vaalglass bridge, scripts and patch records (`engine/`) | MIT | `LICENSE` at the repository root |
| [Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) at the commit in `upstream.json`. Copyright (c) 2016 David Gowor. | MIT | `LICENSE.md` in each engine tree (`/opt/vaalglass/engine/clean` and `/patched`). The file is unchanged and includes upstream's notices for its bundled dependencies. |
| [LuaJIT](https://github.com/LuaJIT/LuaJIT). Copyright (C) 2005-2026 Mike Pall. | MIT | `/opt/luajit/COPYRIGHT` |
| [luautf8](https://github.com/starwing/luautf8). Copyright (c) 2018 Xavier Wang. | MIT | `/opt/vaalglass/lib/lua-utf8.LICENSE` |
| Node.js, from the `node:24-alpine` base image | MIT and others | `/usr/local/share/doc/node` in the image |

## Changes to Path of Building

The clean tree is upstream source with these files left out, because the headless engine cannot use them: images, fonts, Windows binaries, the Windows runtime archive, tests, `src/Export` and documentation. Every Lua and data file that remains is byte-identical to upstream.

The patched tree is the clean tree plus the active entries in `patches/manifest.json`:

- **Lua patches** in `patches/lua/`, applied with `git apply`. Each one names the upstream commit it comes from, where one exists.
- **Data overrides** in `patches/overrides.json`, applied in memory when PoB loads the data module.
- **ModCache entries** that the Lua patches change. Only those entries differ from the upstream file.

## Game data

PoB2's data files carry "(c) Grinding Gear Games" notices. They are kept unchanged. Whether Vaalglass may process this data on a hosted service, show it publicly or redistribute it in bulk has not been checked against [GGG's terms](https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy). Check this before a public deployment.
