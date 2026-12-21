import type { FormEvent } from 'react'
import { Button } from '../ui/button'
import { Textarea } from '../ui/textarea'
import type { EditorProps } from './Build'

/** The build's notes, as Path of Building shows them on its Notes tab. */
export function Notes({ build, apply }: EditorProps) {
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		const text = String(new FormData(event.currentTarget).get('notes'))
		if (text !== build.notes) apply({ op: 'notes', text })
	}
	return (
		<form className="build-form" key={build.notes} onSubmit={submit}>
			<Textarea label="Build notes" name="notes" rows={12} defaultValue={build.notes} />
			<div className="actions">
				<Button type="submit" variant="outline">
					Save notes
				</Button>
			</div>
		</form>
	)
}
