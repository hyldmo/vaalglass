// Builds the Vaalglass Helper into helper/dist. Bun is only the compiler; the helper uses node: APIs.
//   node --experimental-transform-types helper/build.ts exe <version>
//   node --experimental-transform-types helper/build.ts installer <version>   (Windows, Inno Setup's iscc on PATH)
//   node --experimental-transform-types helper/build.ts identity   (prints the helper's content identity)
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const [step, version = ''] = process.argv.slice(2)
if (
	step !== 'identity' &&
	((step !== 'exe' && step !== 'installer') || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
)
	throw new Error('Usage: build.ts exe|installer <MAJOR.MINOR.PATCH> | identity')
const here = import.meta.dirname
const dist = join(here, 'dist')
// main.ts starts the calculator thread from its own file, so Bun must compile that file too.
const entries = [join(here, 'main.ts'), join(here, 'pob.worker.ts')]
mkdirSync(dist, { recursive: true })

// Like Farero's component identities: a release rebuilds the helper only when the bytes that make it change.
// The bundle holds exactly the code the exe runs, including files it imports from outside helper/.
if (step === 'identity') {
	const bundle = join(dist, 'identity')
	const define = '--define=HELPER_VERSION="0.0.0"'
	rmSync(bundle, { recursive: true, force: true })
	execFileSync('bun', ['build', ...entries, '--target=bun', define, `--outdir=${bundle}`], { stdio: 'ignore' })
	const hash = createHash('sha256').update(execFileSync('bun', ['--version']))
	// helper.yml pins Bun and Inno Setup and holds the signing steps.
	const inputs = [
		join(bundle, 'main.js'),
		join(bundle, 'pob.worker.js'),
		import.meta.filename,
		join(here, 'installer.iss'),
		join(here, 'OFL.txt'),
		join(here, 'sign.ps1'),
		join(here, '..', 'public', 'logo.png'),
		join(here, '..', '.github', 'workflows', 'helper.yml')
	]
	for (const file of inputs) hash.update(readFileSync(file))
	process.stdout.write(`${hash.digest('hex')}\n`)
	process.exit(0)
}

// An .ico entry may hold a PNG as is, so the logo needs no image tools.
function icon(png: Buffer) {
	const header = Buffer.alloc(22)
	header.writeUInt16LE(1, 2) // icon
	header.writeUInt16LE(1, 4) // one image
	header.writeUInt8(png.readUInt32BE(16) % 256, 6) // width, 0 means 256
	header.writeUInt8(png.readUInt32BE(20) % 256, 7) // height
	header.writeUInt16LE(1, 10) // planes
	header.writeUInt16LE(32, 12) // bits per pixel
	header.writeUInt32LE(png.length, 14)
	header.writeUInt32LE(header.length, 18)
	return Buffer.concat([header, png])
}

if (step === 'exe') {
	const ico = join(dist, 'helper.ico')
	writeFileSync(ico, icon(readFileSync(join(here, '..', 'public', 'logo.png'))))
	// Bun accepts the icon and version details only when it compiles on Windows.
	const details =
		process.platform === 'win32'
			? [
					`--windows-icon=${ico}`,
					'--windows-title=Vaalglass Helper',
					'--windows-publisher=Vaalglass',
					'--windows-description=Vaalglass Helper',
					`--windows-version=${version}.0`
				]
			: []
	execFileSync(
		'bun',
		[
			'build',
			...entries,
			'--compile',
			'--target=bun-windows-x64',
			'--windows-hide-console',
			...details,
			`--define=HELPER_VERSION=${JSON.stringify(version)}`,
			`--outfile=${join(dist, 'VaalglassHelper.exe')}`
		],
		{ stdio: 'inherit' }
	)
} else {
	// With WINDOWS_SIGNED=true the compiler signs Setup and its uninstaller through sign.ps1.
	// Inno replaces $q with a quote and $f with the quoted file name.
	const signing =
		process.env.WINDOWS_SIGNED === 'true'
			? [
					'/DSignToolName=vaalglass',
					`/Svaalglass=pwsh.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $q${join(here, 'sign.ps1')}$q $f`
				]
			: []
	execFileSync(
		'iscc',
		[
			`/DMyAppVersion=${version}`,
			`/DSourceDir=${dist}`,
			`/DOutputDir=${dist}`,
			...signing,
			join(here, 'installer.iss')
		],
		{ stdio: 'inherit' }
	)
}
