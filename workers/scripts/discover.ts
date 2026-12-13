import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'

const github = 'https://api.github.com/repos/'
async function read<T>(url: string, schema: z.ZodType<T>) {
	const response = await fetch(url, {
		headers: { 'User-Agent': 'vaalglass-release-check' },
		signal: AbortSignal.timeout(30000)
	})
	if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
	return schema.parse(await response.json())
}
const tag = z.object({ tag_name: z.string(), prerelease: z.literal(false) })
const commit = z.object({ sha: z.string().regex(/^[a-f0-9]{40}$/) })
const pob = `${github}PathOfBuildingCommunity/PathOfBuilding-PoE2/`
const [live, index, tree, release, exporter] = await Promise.all([
	read('https://data.exiledata.dev/current.json', z.object({ games: z.object({ poe2: z.string() }) })),
	read(
		'https://data.exiledata.dev/index.json',
		z.object({ games: z.object({ poe2: z.object({ latest: z.string().regex(/^[0-9.]+$/) }) }) })
	),
	read(`${github}grindinggear/poe2-skilltree-export/releases/latest`, tag),
	read(`${pob}releases/latest`, tag),
	read(`${github}repoe-fork/pob-data/commits/HEAD`, commit)
])
const game = index.games.poe2.latest
const engine = await read(`${pob}commits/${encodeURIComponent(release.tag_name)}`, commit)
const url = `https://data.exiledata.dev/poe2/${game}/manifest.json`
const manifest = await fetch(url, { signal: AbortSignal.timeout(30000) })
if (!manifest.ok) throw new Error(`Missing manifest for ${game}`)
const data = await manifest.text()
JSON.parse(data)
const result = {
	checked: new Date().toISOString(),
	game,
	live: live.games.poe2,
	tree: tree.tag_name,
	pob: release.tag_name,
	engine: engine.sha,
	exporter: exporter.sha,
	manifest: url,
	checksum: createHash('sha256').update(data).digest('hex')
}
const report = JSON.stringify(result, null, 2)
if (process.argv[2]) await writeFile(process.argv[2], `${report}\n`)
console.info(report)
