# Vaalglass

Vaalglass is a collection of tools for Path of Exile 2. Its first release is a TypeScript Worker that exposes loot-filter tools over MCP Streamable HTTP at `/mcp`. It needs no database, Durable Object, or storage bucket. NeverSink metadata and raw filters use Cloudflare's Cache API with a six-hour TTL per location.

## Run and deploy

Use Node.js 24 and npm.

```sh
npm ci
npm run check
npm test
npm run dev
```

Connect an MCP client to `http://localhost:8787/mcp`. To deploy to your Cloudflare account, sign in with `npx wrangler login` and run `npm run deploy`. Use the `/mcp` path on the Workers URL printed by Wrangler.

The Worker is public by default. You can optionally set a `GITHUB_TOKEN` Worker secret with `npx wrangler secret put GITHUB_TOKEN` to raise GitHub's API quota for release metadata. The token goes only to the GitHub API. Deploy instructions follow the [Cloudflare remote MCP guide](https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/).

## MCP tools

| Tool | Result |
| --- | --- |
| `list_neversink_filters` | Strictness levels, style folders, and latest release metadata |
| `fetch_neversink_filter` | Raw GitHub URL, SHA-256, counts, and full `structuredContent.filter_text` |
| `inspect_filter_taxonomy` | Block groups by NeverSink type, tier, and visibility, with sample conditions and styles |
| `apply_theme_to_filter` | Match counts, warnings, preview, and full `structuredContent.patched_text` |
| `validate_poe2_filter` | Line-by-line syntax and console compatibility diagnostics |
| `diff_filters` | Added or removed groups and changes to visibility and base types |
| `generate_custom_rule_block` | A validated Show, Hide, or Minimal block with the chosen conditions and style |

Filter inputs accept inline text or `neversink:<strictness>[:<style>[:<ref>]]`. For example, `neversink:4-VERY-STRICT:DARKMODE:main`. Pass the contents of local files. Theme inputs accept starter IDs, inline Theme or ThemeBundle JSON, and public HTTPS URLs. Custom `header_regex` rules use case-insensitive RE2 syntax. The validator uses the bundled PoE 2 v1.0.0 reference and warns about unknown keywords.

Resources are `poe2://syntax/keywords`, `poe2://themes/starters`, and `poe2://schema/theme`. The prompts are `audit-my-filter` and `build-custom-theme`.

## Save a full filter

POST the same JSON arguments as `apply_theme_to_filter` to `/filter` to download the complete file, including when an MCP client limits result size. The Worker generates the response on demand.

```sh
curl --fail-with-body --silent --show-error \
  -H 'Content-Type: application/json' \
  --data '{"filter_source":"neversink:4-VERY-STRICT","theme":"obsidian_neon","console_safe":true}' \
  --output obsidian_neon.filter \
  http://localhost:8787/filter
```

## License

Adapted from Demonad112's [poe2-filter-mcp](https://github.com/Demonad112/poe2-filter-mcp/tree/08329afdcded3fea07beda151e4acceb0626bf4a), including its MIT-licensed keyword reference, starter themes, and theme schema. See [LICENSE](LICENSE). NeverSink filters are fetched from [NeverSink's repository](https://github.com/NeverSinkDev/NeverSink-Filter-for-PoE2) at runtime.
