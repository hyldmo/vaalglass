# Vaalglass

Build, theme, and download Path of Exile 2 loot filters in your browser. You can use the studio without an account.

## Build a loot filter

1. Choose a NeverSink filter by strictness and style, or upload a `.filter` file or paste filter text.
2. Pick a built-in theme or provide your own using JSON or an HTTPS URL. Turn on **Console-compatible sounds** to replace PC-only audio with built-in game sounds.
3. Build the filter, preview the result, and review any syntax errors or warnings. Download the full `.filter` file when you're ready.

Sign in with Steam or a username and password to save, download, and delete filters in your private library. Username accounts have no email-based password recovery.

## Use Vaalglass with an MCP client

Select **MCP URL** in the studio and add the copied URL to your client as a Streamable HTTP server. You can ask your client to find a NeverSink filter, apply a theme, explain what a filter shows or hides, check syntax and console sound compatibility, compare filters, or generate a custom rule. MCP works without signing in.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local development, deployment, and the MCP tool reference.

## Credits and license

Adapted from Demonad112's [poe2-filter-mcp](https://github.com/Demonad112/poe2-filter-mcp/tree/08329afdcded3fea07beda151e4acceb0626bf4a), including its MIT-licensed keyword reference, starter themes, and theme schema. See [LICENSE](LICENSE). NeverSink filters are fetched from [NeverSink's repository](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2) at runtime.
