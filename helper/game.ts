// Reads Client.txt and the game config on this PC. Only the gameState and readGameConfig summaries leave it.
import { execFile } from 'node:child_process'
import { openAsBlob } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gameState, readGameConfig, readLogFile, syncedRuns } from '../workers/src/companion/game.ts'

const LOG = join('Path of Exile 2', 'logs', 'Client.txt')
let steam: Promise<string | undefined> | undefined
let cursor: ({ path: string } & Awaited<ReturnType<typeof readLogFile>>) | undefined
let sent: string | undefined

async function steamLibraries() {
	steam ??= promisify(execFile)('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], {
		windowsHide: true
	}).then(
		({ stdout }) => /SteamPath\s+REG_SZ\s+(.+)/.exec(stdout)?.[1].trim(),
		() => undefined
	)
	const root = await steam
	if (!root) return []
	const folders = await readFile(join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8').catch(() => '')
	return [root, ...Array.from(folders.matchAll(/"path"\s+"([^"]+)"/g), ([, path]) => path.replaceAll('\\\\', '\\'))]
}

/** The most recently written Client.txt of the standalone and Steam installs. */
async function findLog() {
	const roots = [
		...[process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
			.filter(dir => dir !== undefined)
			.map(dir => join(dir, 'Grinding Gear Games')),
		...(await steamLibraries()).map(library => join(library, 'steamapps', 'common'))
	]
	const found = await Promise.all(
		roots.map(root =>
			stat(join(root, LOG)).then(
				info => ({ path: join(root, LOG), time: info.mtimeMs }),
				() => undefined
			)
		)
	)
	return found.reduce((latest, log) => (log && (!latest || log.time > latest.time) ? log : latest), undefined)?.path
}

/** Reads only the new part of Client.txt and sends the redacted state when it changed. */
export async function syncGame(documents: string, send: (report: object) => Promise<unknown>) {
	const path = await findLog()
	cursor = path
		? { path, ...(await readLogFile(await openAsBlob(path), cursor?.path === path ? cursor : undefined)) }
		: undefined
	const config = await readFile(join(documents, 'My Games', 'Path of Exile 2', 'poe2_production_Config.ini'), 'utf8')
		.then(readGameConfig)
		.catch(() => null)
	if (!(cursor || config)) return
	const report = { game: cursor ? gameState(cursor.state, cursor.state.runs.slice(-syncedRuns)) : null, config }
	// lines_read grows on almost every poll during play, and that alone is not worth a database write.
	const json = JSON.stringify(report, (key, value) => (key === 'lines_read' ? undefined : value))
	if (json === sent) return
	await send(report)
	sent = json
}
