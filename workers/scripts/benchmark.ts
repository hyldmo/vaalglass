// biome-ignore-all lint/suspicious/noMisplacedAssertion: Standalone integration benchmark.
// Local workerd only. No endpoint, bindings or test assets are added to the deployed Worker.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import baseline from '../../engine/fixtures/baseline.json' with { type: 'json' }

const optimized = process.argv.includes('--worker')
const dir = process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.context/wasm'
const probe = process.argv.find(arg => arg.startsWith('--references='))?.slice('--references='.length)

const code = buildSync({
	stdin: {
		contents: `
 import module from './runtime.wasm'
 ${optimized ? "import packed from './worker.bin'; import {inflateRawSync} from 'node:zlib';const bundle=new Uint8Array(packed)" : ''}
 import {run, CalculationError} from './wasm/runtime'
 import {parseBuild} from './workers/src/build/model'
 import {engineOptions} from './workers/src/combat/service'
 export default {
 async fetch(request,env){
 const input=await request.json()
 let build
 try {build=await parseBuild(input.xml)} catch {return new Response('Invalid build',{status:400})}
 try {
 ${optimized ? '' : "const data=await env.DATA.fetch('https://fixture.invalid/bundle');const bundle=new Uint8Array(await data.arrayBuffer())"}
 const result=await run(module,bundle,engineOptions(build,{build:input.xml,clean:input.clean,weapon_set:input.weaponSet,skill:input.skill,configuration:input.configuration}),${optimized ? 'inflateRawSync' : 'undefined'})
 return Response.json({skill:result.skill,weaponSet:result.weaponSet,memoryBytes:result.memoryBytes,stats:result.stats,unsupported:result.unsupported,version:result.version})
 } catch (error) {
   if (!(error instanceof CalculationError)) throw error
   return new Response(error.message,{status:error.status})
 }
 }
 }`,
		resolveDir: process.cwd()
	},
	bundle: true,
	write: false,
	format: 'esm',
	external: ['./runtime.wasm', './worker.bin', 'node:zlib']
}).outputFiles[0].text
const bytes = readFileSync(join(dir, optimized ? 'worker.bin' : 'bundle.bin'))
const start = performance.now()
const worker = new Miniflare(
	convertV4MiniflareOptions({
		compatibilityDate: '2026-12-01',
		compatibilityFlags: optimized ? ['nodejs_compat'] : [],
		modules: [
			{ type: 'ESModule', path: 'test.js', contents: code },
			{
				type: 'CompiledWasm',
				path: 'runtime.wasm',
				contents: readFileSync(join(dir, optimized ? 'worker.wasm' : 'runtime.wasm'))
			},
			...(optimized ? [{ type: 'Data' as const, path: 'worker.bin', contents: bytes }] : [])
		],
		serviceBindings: optimized ? {} : { DATA: () => new Response(bytes) }
	})
)
// Count the workerd child only, excluding the Node harness. RSS includes V8 and the runtime.
function sample() {
	const rows = execFileSync('ps', ['-ax', '-o', 'ppid=,rss=,time=,comm='], { encoding: 'utf8' }).trim().split('\n')
	const row = rows.find(row => row.trim().startsWith(`${process.pid} `) && row.trim().endsWith('workerd'))
	if (!row) throw new Error('Cannot find the local workerd child.')
	const [, rss, time] = row.trim().split(/\s+/)
	const cpuMs = Math.round(time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) * 1000)
	return { rssMiB: Number(rss) / 1024, cpuMs }
}
async function measure(names: string[], clean = true, index?: number) {
	const before = sample()
	let peak = before.rssMiB
	const timer = setInterval(() => {
		peak = Math.max(peak, sample().rssMiB)
	}, 100)
	const start = performance.now()
	try {
		const results = await Promise.all(
			names.map(async name => {
				const external = !name.endsWith('.xml')
				const fixture =
					baseline.outputs[
						index ?? baseline.outputs.findIndex(f => f.build === (external ? 'three-sets.xml' : name))
					]
				assert.ok(fixture)
				const expected = external
					? JSON.parse(readFileSync(join(probe!, `${name}-reference.json`), 'utf8'))
					: clean
						? fixture.clean
						: fixture.patched
				let xml = readFileSync(
					external && name !== 'edited'
						? join(probe!, `${name}.xml`)
						: join('engine/fixtures', fixture.build),
					'utf8'
				)
				if (name === 'edited')
					xml = xml
						.replaceAll('ControlledDestruction', 'ElementalFocus')
						.replaceAll('Controlled Destruction', 'Elemental Focus')
				const response = await worker.dispatchFetch('https://test.invalid/', {
					method: 'POST',
					body: JSON.stringify({ xml, ...fixture.request, clean })
				})
				if (!response.ok) throw new Error((await response.text()).slice(0, 400))
				const output = (await response.json()) as typeof fixture.clean & { memoryBytes: number }
				assert.equal(output.skill, expected.skill)
				assert.deepEqual(output.unsupported, expected.unsupported)
				if (external) assert.deepEqual(Object.keys(output.stats).sort(), Object.keys(expected.stats).sort())
				if (optimized) assert.ok(output.memoryBytes <= 104 * 1048576)
				assert.equal(output.weaponSet, expected.weaponSet)
				for (const [key, reference] of Object.entries(expected.stats as Record<string, number>)) {
					const value = output.stats[key as keyof typeof output.stats]
					assert.ok(
						typeof value === 'number' &&
							Math.abs(value - reference) <= (Number.isInteger(reference) ? 0 : 1e-8),
						`${key} outside tolerance`
					)
				}
				return {
					name,
					clean,
					stats: Object.keys(expected.stats).length,
					peakWasmMiB: output.memoryBytes / 1048576,
					life: output.stats.Life,
					dps: output.stats.CombinedDPS
				}
			})
		)
		const after = sample()
		const cpuMs = (after.cpuMs - before.cpuMs) / names.length
		console.info({
			results,
			wallMs: Math.round(performance.now() - start),
			cpuMsPerRequest: cpuMs,
			peakProcessMiB: Math.ceil(Math.max(peak, after.rssMiB)),
			marginalUSDPerMillion: 0.3 + cpuMs * 0.02
		})
		return results
	} finally {
		clearInterval(timer)
	}
}
try {
	await worker.ready
	console.info({
		localStartupMs: Math.round(performance.now() - start),
		initial: sample(),
		bundleBytes: bytes.length,
		optimized
	})
	if (optimized) {
		for (const clean of [true, false]) {
			for (const [i, fixture] of baseline.outputs.entries()) await measure([fixture.build], clean, i)
		}
		if (probe) for (const name of ['edited', 'medium', 'large', 'fifth']) await measure([name], false)
		// Pressure the capped interpreter, then verify that the next jobs still match the references.
		const xml = readFileSync('engine/fixtures/control.xml', 'utf8')
		const pressure = xml.replace('<Notes>', `<Notes>${'x'.repeat(5 * 1024 * 1024)}`)
		for (const [input, status, message] of [
			[{ xml: '<bad>' }, 400, /Invalid build/],
			[{ xml, skill: 9999 }, 400, /Skill 9999 does not exist/],
			[{ xml: pressure }, 422, /not enough memory/]
		] as const) {
			const response = await worker.dispatchFetch('https://test.invalid/', {
				method: 'POST',
				body: JSON.stringify(input)
			})
			assert.equal(response.status, status)
			assert.match(await response.text(), message)
		}
		console.info('Malformed XML, invalid skill and Wasm memory exhaustion rejected.')
	}
	const a = await measure(['three-sets.xml'])
	await measure(['control.xml'])
	const repeat = await measure(['three-sets.xml'])
	assert.equal(repeat[0].life, a[0].life)
	assert.equal(repeat[0].dps, a[0].dps)
	await measure(['three-sets.xml', 'control.xml'])
} finally {
	await worker.dispose()
}
