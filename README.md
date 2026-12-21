# Vaalglass

Build a Path of Exile 2 loot filter or explore a Path of Building 2 build in your browser. Open the menu beside the Vaalglass gem to switch tools. A Vaalglass account lets you save filters and builds to your private library and connect an MCP client.

## Build a loot filter

1. Choose NeverSink by strictness and style, open a local `.filter` file, or paste filter text.
2. Pick a built-in theme or provide your own using JSON or an HTTPS URL. Turn on **Console-compatible sounds** to replace PC-only audio with built-in game sounds.
3. Build the filter, preview the result, and review any syntax errors or warnings. Save the filter to your linked PoE2 folder or download it, then refresh the item filter in the game.

Sign in with Steam or a username and password to save, download, and delete filters in your private library. Username accounts have no email-based password recovery. Each account holds up to 100 filters and 100 builds, 50 MB in total.

## Link local folders

In a browser with folder access, such as desktop Chrome or Edge, choose `Documents/My Games/Path of Exile 2` once. The studio opens and saves `.filter` files there. **Build editor** uses the same folder for `buildplanner/*.build`. Link your Path of Building 2 `Builds` folder separately for `.xml` files.

The browser remembers the folders and may ask for permission again. Saving writes a file only when you choose to save. You can disconnect a folder without deleting its files. File upload and download still work in other browsers.

## Work with a build

1. Open **Build editor**. Paste your PoB2 share code or XML, or open a PoB2 `.xml` or PoE2 planner `.build` file. Treat a share code as private if your build includes personal notes.
2. Keep a baseline before editing. Check **Skills & supports** and **Passive tree** for conflicts. Use **Compare** to see what changed and **Combat** to review assumptions.
3. Your active build and baseline save automatically in this browser. **Clear draft** removes both from this device. To keep a build across devices, sign in, name the active build and choose **Save to account**. Under **My builds**, choose a name to open that build or **Replace** to update it with your current edits.

PoB XML keeps the most detail. The in-game planner format leaves out character level, gem levels and item modifiers. Imported plans start at level 1. Check the import warnings and any export omissions before replacing a file.

For older builds, select **Catalog revision** on the Catalog or Mechanics page. This selection applies to lookups, checks and native export in the current tab. Fresh calculations require a matching calculator and tree revision.

**Service status** shows which data and calculations are available. An installation with example records has incomplete game coverage. Import, edits, export and PoB calculations run in your browser. The optional build validation check sends the build to Vaalglass. Without a reviewed calculator bundle you can still use formulas and compare saved stats. Stats saved by PoB can predate your edits.

**Game files** reads files you select in your browser. The jewel explorer shows recorded outcomes only and never predicts unseen seeds.

## Start mapping

Open **Mapping** with your current PoB2 draft. **Map check** recalculates it in your browser and shows which resistance to fix first, the damage that would save you, maximum hits, unmet requirements and mana use. It labels saved values if it cannot recalculate. Without a build you can enter resistances from your character sheet.

- **Check a Waystone.** Hover it in the game, press Ctrl+C and paste the English text. Paste another to compare revives, rewards and overlapping threats. Hit estimates isolate the resistance changes on the stone. Check unassessed lines, Atlas effects and boss mechanics separately.
- **Find gear.** Pick a slot to see what you need with the old item removed. Split large gaps across several purchases. Adjust the minimum resistance rolls and league before opening the trade site. The search uses explicit rolls and can stick to the same base for a replacement.
- **Try loot.** Paste an English item copy from the game or trade site. Check the slot, what you lose, unsatisfied requirements and any lines PoB skipped. Switch slots to try the other ring or weapon set.
- **Next passives.** Choose **Rank with PoB** to compare the nearest paths by main skill DPS or effective health per point. Check the cost, attribute choices and defence losses before adding a path.
- **Map runs.** Choose `logs/Client.txt` from your game folder to see the full log locally. On supported browsers the file refreshes while this view is open. The Windows helper syncs the latest 100 runs to your account. Re-entering a map counts as another visit to the same run. Deaths depend on identifying your character from a checkpoint respawn. The log cannot tell you what killed you or whether you cleared the map.

Trying gear and ranking paths leave your build alone. **Equip in draft** and **Add to draft** update your active draft. You can switch to **Map check**, review the result and **Undo** the last change while you stay in Mapping. Your comparison baseline stays pinned. Nothing spends points, equips items in game or makes a purchase.

## Find upgrades within a budget

In **Market**, choose your league and currency, import your build, and enter what you can spend. Choose main skill DPS, full DPS or effective health. **Find upgrades** uses the browser calculator to try unique items in your active equipment set. By default it protects maximum life and current resistances.

Each price shows the gain over your build and what the extra spend buys over the next cheaper setup. Select **Save … · View …** to inspect that cheaper setup. Expand an item to check its base and rolls.

Prices are poe.ninja estimates. The search uses mid-range rolls and skips items it cannot model. It checks promising swaps together, so it can miss combinations that only work as a set. Market searches unique items. Use **Mapping → Try loot** to check a specific rare. Your draft stays unchanged. Update your gear after a purchase and run the search again.

## Price runeshape rewards

Install the desktop helper from **Integrations** on a Windows PC. Open the **Runeshape Combinations** panel in Path of Exile 2 and press F7. A price tag appears beside each reward, and the most valuable reward has a gold frame. Press F7 again or Esc to hide the tags. To stop the helper from reading the game, clear **In-game panels (F7)** in the helper's tray menu. Exchange items use poe.ninja prices. For runic gems, Vaalglass shares the prices that players' helpers found in the last hour. A shared price appears once three players' helpers found it. Your helper searches GGG's trade site from your PC only for gems without a shared price, and it shares what it finds. Vaalglass stores those prices with your account and never shows other players who sent them. Build value and upgrade value on the **Market** page also use these shared gem prices. The helper uses at most half of the trade site's request limits, so your own searches keep the rest. A reward shows `?` when it has no price, for example a random unique item or a Verisium Pile. The helper reads English game text only.

## Price rare items

Turn on **Price rares and check Waystones (F7)** in the helper's tray menu first. Then hover a rare item in Path of Exile 2 and press F7. The helper presses Ctrl+C once, so the item text replaces your clipboard. Over a Waystone, F7 shows tier, warnings and whether you have no revives. The Waystone stays on your PC. Over rare gear, the helper searches the official trade site for items that are at least as good as yours. A card beside the cursor shows the price of the cheapest of them and how many are listed. Below it, your item's stats stand next to those listings and their asking prices. When no such item is listed, the card shows StashSage's price estimate and its similar listings. Under the listings, the card shows each filter of the search with a check box. Click a filter to turn it off or on, and the card searches again with the filters that are on. To see the items on the official trade site, press F7 again on the same item, or click **Search trade** on the card. The search opens in your browser with your item's rolls, each at 95% of your value. For a weapon or an armour piece, it covers every base of that kind with at least your damage per second or your defences. Other items keep their exact base. Fire, cold and lightning resistance count as one total. Filler rolls such as Light Radius stay out, and so does an added elemental damage roll that is far below another one. You can add them on the trade site. Open the **Price check** page on a second monitor for the full check. It updates by itself after each F7. On that page you can turn any stat on or off and change its minimum and maximum. Hover or focus a listing to compare its rolls with yours, and click it to keep the comparison open. These changes filter the saved listings and send no new requests. **Open live trade** opens the official trade site with the same filters. It lists the filters that you must enter by hand.

Each F7 on a rare item sends one search and one listing request from your PC to the official trade site, inside half of its rate limits. A second check of the same item within an hour sends none. A change of the filters on the card sends one more of each, after your last click. Vaalglass stores the parsed stats and those listings with your account, without the sellers. When the trade site lists no item as good, Vaalglass sends the copied item text and the league to [StashSage](https://rheinze08.github.io/StashSage/) for an estimate. StashSage learns from the asking prices of unsold items, so its estimate can be high for a low-value item, and its data can be days old. With fewer than four matching listings on the same base or class, the page shows each ask and no range.

## Use Vaalglass with an MCP client

In **Integrations**, select **Copy MCP URL**. Add it to ChatGPT as a custom MCP server with **OAuth** and **Dynamic Client Registration**. Use `mcp:read offline_access` if your client asks for default scopes. Sign in to Vaalglass and approve access. Then ask your client to find a build or loot filter saved to your account, inspect the build's gear and skills, or edit a copy of the filter. Give it a build you want to copy, such as a poe.ninja character, and it can plan what to buy first.

For builds, start with `health_check` and choose `analyze_build` or `optimize_for_goal`. Your client sends submitted content to the server. For fresh stats, use **Combat** with a compatible calculator, export a snapshot and pass it to `pob_get_calcs` as `snapshot`. Share only the information you want your client and the service to process.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local development, deployment, and the MCP tool reference.

## Credits and license

Adapted from Demonad112's [poe2-filter-mcp](https://github.com/Demonad112/poe2-filter-mcp/tree/08329afdcded3fea07beda151e4acceb0626bf4a), including its MIT-licensed keyword reference, starter themes, and theme schema. See [LICENSE](LICENSE). NeverSink filters are fetched from [NeverSink's repository](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2) at runtime.

The browser calculator runs [Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) (MIT, copyright 2016 David Gowor) on [Lua 5.2.4](https://www.lua.org/license.html) (MIT, copyright 1994–2015 Lua.org, PUC-Rio) and [luautf8](https://github.com/starwing/luautf8) (MIT, copyright 2018 Xavier Wang). Its data bundle carries PoB2's full `LICENSE.md`. PoB2's game data is copyright Grinding Gear Games.
