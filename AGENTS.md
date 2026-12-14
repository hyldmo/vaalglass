# Vaalglass

- `src/` is the React Router studio, `workers/src/` serves the API and MCP, and `packages/db/` owns the D1 schema and migrations.
- Keep filter building and MCP public. Require sign-in and scope saved filters to their owner.
- Run `yarn check` and `yarn test` for code changes. Prefer contract tests through the public API or MCP.
- Write commit messages and PR titles as `type(scope): subject`. Take the scope from `commitlint.config.js`. `feat` and `fix` on `main` publish a release.
- Keep `README.md` focused on players. Put setup and deployment in [CONTRIBUTING.md](CONTRIBUTING.md).
