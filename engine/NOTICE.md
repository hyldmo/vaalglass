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

PoB2's data files carry "(c) Grinding Gear Games" notices. They are kept unchanged. The browser calculator sends these files to each player's browser, as PoB2's own [public releases](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases) and the browser ports [pob.cool](https://github.com/atty303/pob-web) and [pob.awx.at](https://github.com/krauthaufen/pob-web) already do. GGG's [developer docs](https://www.pathofexile.com/developer/docs) ask third-party tools to stay non-commercial and show "This product isn't affiliated with or endorsed by Grinding Gear Games in any way." Vaalglass is free and shows that notice on every page. If Vaalglass ever earns money, check the [Terms of Use](https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy) (sections 6 and 7) again.
