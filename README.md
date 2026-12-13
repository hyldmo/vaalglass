# Vaalglass

Build a Path of Exile 2 loot filter or explore a Path of Building 2 build in your browser. Open the menu beside the Vaalglass gem to switch tools. Only saving filters requires a Vaalglass account.

## Build a loot filter

1. Choose a NeverSink filter by strictness and style, or upload a `.filter` file or paste filter text.
2. Pick a built-in theme or provide your own using JSON or an HTTPS URL. Turn on **Console-compatible sounds** to replace PC-only audio with built-in game sounds.
3. Build the filter, preview the result, and review any syntax errors or warnings. Download the full `.filter` file when you're ready.

Sign in with Steam or a username and password to save, download, and delete filters in your private library. Username accounts have no email-based password recovery.

## Work with a build

1. Open **Build editor**. Paste your PoB2 share code or XML, or choose a file. Treat a share code as private if your build includes personal notes.
2. Keep a baseline before editing. Check **Skills & supports** and **Passive tree** for conflicts. Use **Compare** to see what changed and **Combat** to review assumptions.
3. Export before refreshing or closing the tab. Vaalglass keeps the active build in memory. Use PoB export to preserve build details and review any omissions before using the in-game planner format.

For older builds, select **Catalog revision** on the Catalog or Mechanics page. This selection applies to lookups, checks and native export in the current tab. Fresh calculations require a matching calculator and tree revision.

**Service status** shows which data and calculations are available. An installation with example records has incomplete game coverage. Import, edits, export and PoB calculations run in your browser. The optional build validation check sends the build to Vaalglass. Without a reviewed calculator bundle you can still use formulas and compare saved stats. Stats saved by PoB can predate your edits.

**Game files** reads files you select in your browser. **Market** uses price observations for estimates. Live seller search and GGG account syncing are unavailable. Never paste session cookies. The jewel explorer awaits release approval.

## Use Vaalglass with an MCP client

Select **MCP URL** in the studio and add the copied URL to your client as a Streamable HTTP server. You can ask your client to find a NeverSink filter, apply a theme, explain what a filter shows or hides, check syntax and console sound compatibility, compare filters, or generate a custom rule. MCP works without signing in.

For builds, start with `health_check` and choose `analyze_build` or `optimize_for_goal`. Your client sends submitted content to the server. Remote recalculation is unavailable. For fresh stats, use **Combat** with a compatible calculator, export a snapshot and pass it to `pob_get_calcs` as `snapshot`. It cannot reach an open desktop PoB window. Share only the information you want your client and the service to process.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local development, deployment, and the MCP tool reference.

## Credits and license

Adapted from Demonad112's [poe2-filter-mcp](https://github.com/Demonad112/poe2-filter-mcp/tree/08329afdcded3fea07beda151e4acceb0626bf4a), including its MIT-licensed keyword reference, starter themes, and theme schema. See [LICENSE](LICENSE). NeverSink filters are fetched from [NeverSink's repository](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2) at runtime.
