import { useEffect, useRef, useState } from 'react'
import type { Calculator } from '../../workers/src/engine'
import { useBuild } from '../lib/build'
import type { Reply, Request } from './pob.worker'

export function browserCalculator(signal: AbortSignal, revision?: string): Calculator {
	return jobs =>
		new Promise((resolve, reject) => {
			signal.throwIfAborted()
			const worker = new Worker(new URL('./pob.worker.ts', import.meta.url), { type: 'module' })
			const abort = () => {
				worker.terminate()
				reject(signal.reason)
			}
			signal.addEventListener('abort', abort, { once: true })
			const finish = () => {
				signal.removeEventListener('abort', abort)
				worker.terminate()
			}
			worker.onerror = () => {
				finish()
				reject(new Error('The browser calculator stopped. Check available memory and WebAssembly support.'))
			}
			worker.onmessage = ({ data }: MessageEvent<Reply>) => {
				finish()
				if ('error' in data) reject(new Error(data.error))
				else resolve(data.results)
			}
			worker.postMessage({ jobs, revision } satisfies Request)
		})
}

export function useCalculation<Input, Output>(
	action: (input: Input, calculate: Calculator) => Promise<Output>,
	settings: object,
	field = '',
	extra = ''
) {
	const { build, baseline, revision } = useBuild()
	const controller = useRef<AbortController | null>(null)
	const [state, setState] = useState<{ data?: Output; error?: Error; isPending?: boolean }>({})
	// biome-ignore lint/correctness/useExhaustiveDependencies: Discard results whenever their source inputs change.
	useEffect(() => {
		setState({})
		return () => controller.current?.abort()
	}, [build, baseline, revision, settings, field, extra])
	function reset() {
		controller.current?.abort()
		setState({})
	}
	async function mutate(input: Input) {
		controller.current?.abort()
		const request = new AbortController()
		controller.current = request
		setState({ isPending: true })
		try {
			const data = await action(input, browserCalculator(request.signal, revision))
			if (!request.signal.aborted) setState({ data })
		} catch (error) {
			if (!request.signal.aborted)
				setState({ error: error instanceof Error ? error : new Error('Calculation failed.') })
		}
	}
	return { ...state, mutate, reset }
}
