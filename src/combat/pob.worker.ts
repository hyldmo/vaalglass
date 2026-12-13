import { run } from '../../wasm/runtime'
import type { Calculation, Job } from '../../workers/src/engine'
import { runBundle } from './bundle'
export type Request = { jobs: Job[]; revision?: string }
export type Reply = { results: Calculation[] } | { error: string }
self.onmessage = async ({ data }: MessageEvent<Request>) => {
	let reply: Reply
	try {
		reply = { results: await runBundle(data.jobs, data.revision, run) }
	} catch (error) {
		reply = { error: error instanceof Error ? error.message : 'Browser calculation failed.' }
	}
	self.postMessage(reply)
	self.close()
}
