import { Button } from '../ui/button'

/** Shared by every calculation on the plan page, so a change of inputs only discards its own result. */
export const settings = {}
export const callout = 'map-callout border-l-2 border-l-gold border-solid bg-[#281912] px-[14px] py-[11px]'

/** A calculator release built before the plan page's checks names itself in its error. */
const tooOld = (error: Error) => /^This calculator release/.test(error.message)

/** Progress with a Cancel button, then the error of a calculation started by a click. */
export function Progress({
	calculation,
	working,
	feature
}: {
	calculation: { isPending?: boolean; error?: Error; reset: () => void }
	working: string
	feature: string
}) {
	const { isPending, error, reset } = calculation
	return (
		<>
			{isPending && (
				<div className="actions">
					<p role="status">{working}</p>
					<Button type="button" variant="quiet" onClick={reset}>
						Cancel
					</Button>
				</div>
			)}
			{error &&
				(tooOld(error) ? (
					<p role="status" className="muted text-muted">
						{feature} needs the next calculator release of Vaalglass. It works once that release is out.
					</p>
				) : (
					<p role="alert" className="error text-[#ffb0a7]">
						No result. {error.message}
					</p>
				))}
		</>
	)
}
