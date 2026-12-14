// Conventional Commits, enforced on commit-msg via husky (.husky/commit-msg) and in the PR workflow.
// semantic-release reads these commits on `main` to compute the next version:
//   fix: → patch, feat: → minor, `BREAKING CHANGE:` footer → major.
//
// Scopes are required on commits and PR titles, which become squash commits
// on `main`. Name one or several: `fix(helper,worker): ...`.

const prTitle = process.env.VAALGLASS_COMMITLINT_PR_TITLE === '1'

const SCOPES = [
	// Layers: where the code lives.
	'web', // src/, the studio shell
	'worker', // workers/src, the API and auth
	'mcp', // the MCP tools, resources and prompts
	'db', // packages/db, schema and migrations
	'engine', // engine/ and wasm/, the PoB calculation engine
	'helper', // helper/, the Windows desktop helper
	// Product areas: what players see.
	'filters',
	'build',
	'catalog',
	'combat',
	'rules',
	'companion',
	'accounts',
	// Plumbing. A `test` scope never cuts a release (.releaserc.json).
	'ci',
	'release',
	'deps',
	'test'
]

export default {
	extends: ['@commitlint/config-conventional'],
	// A branch that merges main carries no changelog entry, so skip merge commits.
	// A title is chosen by the author, so it never gets a generated-message exemption.
	defaultIgnores: !prTitle,
	ignores: prTitle ? [] : [message => /^merge\b/i.test(message)],
	rules: {
		// Body tables and runbook pointers lose information when wrapped.
		'body-max-line-length': [0],
		'scope-enum': [2, 'always', SCOPES],
		'scope-empty': [2, 'never']
	}
}
