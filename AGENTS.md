# Vaalglass

- `src/` is the React Router studio, `workers/src/` serves the API and MCP, and `packages/db/` owns the D1 schema and migrations.
- Keep filter building public. Require sign-in for MCP and scope saved builds and filters to their owner.
- Cache data the server can fetch itself, such as poe.ninja prices, on the server for every player. Crowdsource data that only a player's PC may fetch, such as GGG trade searches: the helper asks the server first (`companion.quotes`), fetches only what is missing, and reports it (`helper.reportQuotes`). Key entries by league, let them expire after an hour, accept only known names and serve the median of each player's latest report once three players reported a name, so one account cannot set a price. Never show who reported. Stay within half of each GGG rate limit. F7 on a rare item spends one trade search and one fetch from its owner's PC, and one more of each after the player changes the filters on the card. Its listings stay on the owner's check.
- Run `yarn check` and `yarn test` for code changes. Prefer contract tests through the public API or MCP.
- After a change to the engine, the calculator Lua or the catalog reaches `main`, publish the calculator and catalog release yourself, as [CONTRIBUTING.md](CONTRIBUTING.md#publish-a-release) describes. Do not leave it to a person.
- Write commit messages and PR titles as `type(scope): subject`. Take the scope from `commitlint.config.js`. `feat` and `fix` on `main` publish a release.
- Keep `README.md` focused on players. Put setup and deployment in [CONTRIBUTING.md](CONTRIBUTING.md).
