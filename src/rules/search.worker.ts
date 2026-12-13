import { type Observation, type ObservationQuery, searchObservations } from '../../workers/src/rules/jewels'

// Searches run here so large observation lists never block the page.
self.addEventListener(
	'message',
	(event: MessageEvent<{ id: number; observations: Observation[]; query: ObservationQuery }>) => {
		const { id, observations, query } = event.data
		self.postMessage({ id, ...searchObservations(observations, query) })
	}
)
