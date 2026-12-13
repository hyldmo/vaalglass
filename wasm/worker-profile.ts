// Local workerd candidate only. Fail closed when a pinned startup hook changes.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
export function workerSource(path: string, bytes: Buffer) {
	if (!path.endsWith('.lua')) return bytes
	let source = bytes.toString()
	function replace(needle: string, value: string) {
		if (source.indexOf(needle) < 0 || source.indexOf(needle) !== source.lastIndexOf(needle))
			throw new Error(`Review headless startup in ${path}: ${needle}`)
		source = source.replace(needle, () => value)
	}
	switch (path.replace(/^(clean|patched)\/src\//, '')) {
		case 'bridge/calc.lua':
			// Start the submitted build directly, skipping PoB's blank desktop build.
			replace('runCallback("OnInit")\nrunCallback("OnFrame")', 'runCallback("OnInit")')
			source = `${readFileSync(join(import.meta.dirname, 'worker-init.lua'), 'utf8')}\n${source}`
			break
		case 'Launch.lua':
			replace(
				'collectgarbage("setpause", 400)',
				'collectgarbage("setpause", 110)\ncollectgarbage("setstepmul", 400)'
			)
			break
		case 'Modules/Main.lua':
			replace('if not self.saveNewModCache then', 'if false then')
			break
		case 'Classes/CompareBuySimilar.lua':
			replace('tradeHelpers.getTradeStats()', '{}')
			break
		case 'Modules/Build.lua':
			replace(
				'-- Load Build section first',
				readFileSync(join(import.meta.dirname, 'worker-selection.lua'), 'utf8')
			)
			break
		case 'Classes/PassiveTree.lua':
			// Keep upstream's geometry. Populate each radius table on its first indexed read.
			for (const [key, end] of [
				['socket', '\n\t\tend\n\tend\n\n\tfor name, keystone in pairs(self.keystoneMap) do'],
				['keystone', '\n\t\tend\n\tend\n\n\tfor classId, class in pairs(self.classes) do']
			]) {
				const start = `${key}.nodesInRadius = { }`
				const from = source.indexOf(start),
					to = source.indexOf(end, from)
				if (from === -1 || to === -1) throw new Error(`Review ${key} radius initialization`)
				const body = source.slice(from + start.length, to)
				replace(
					start + body,
					`${key}.nodesInRadius = setmetatable({}, { __index = function(t, index)
 setmetatable(t, nil)
 ${body}
 return t[index]
 end })`
				)
			}
			break
		default:
			return bytes
	}
	return Buffer.from(source)
}
