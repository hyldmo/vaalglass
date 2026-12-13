import { useMutation } from '@tanstack/react-query'
import { Upload } from 'lucide-react'
import { useState } from 'react'
import type { NormalizedBuild } from '../../workers/src/build'
import { parseBuild } from '../../workers/src/build/model'
import { parseNative } from '../../workers/src/build/native'
import { useBuild } from '../lib/build'
import { trpcClient } from '../lib/trpc'

export async function importBuild(raw: string, revision?: string) {
	if (!raw.trimStart().startsWith('{')) return parseBuild(raw)
	return parseNative(raw, await trpcClient.build.ids.query({ revision }).catch(() => null))
}

export function BuildImport({
	onImport,
	secondaryAction,
	primaryLabel = 'Import build',
	compact = false,
	onCancel
}: {
	onImport: (build: NormalizedBuild) => void
	secondaryAction?: { label: string; onImport: (build: NormalizedBuild) => void }
	primaryLabel?: string
	compact?: boolean
	onCancel?: () => void
}) {
	const { revision } = useBuild()
	const [content, setContent] = useState('')
	const [fileError, setFileError] = useState('')
	const parser = useMutation({
		networkMode: 'always',
		gcTime: 0,
		mutationFn: (raw: string) => importBuild(raw, revision)
	})

	function run(raw: string, target: (build: NormalizedBuild) => void) {
		setFileError('')
		parser.mutate(raw, {
			onSuccess: parsed => {
				setContent('')
				target(parsed)
			}
		})
	}

	async function handleFile(file: File | undefined) {
		if (!file) return
		setFileError('')
		try {
			const text = await file.text()
			if (secondaryAction) {
				setContent(text)
			} else {
				run(text, onImport)
			}
		} catch {
			setFileError('Could not read file.')
		}
	}

	const error = fileError || parser.error?.message

	return (
		<div className={compact ? 'import-box import-box-compact' : 'import-box'}>
			<label>
				{!compact && 'PoB2 share code, XML or PoE2 .build'}
				<textarea
					rows={compact ? 2 : 4}
					value={content}
					placeholder="Paste PoB2 share code, XML or .build JSON"
					aria-label={compact ? 'PoB2 share code, XML or PoE2 .build' : undefined}
					onChange={event => setContent(event.target.value)}
					onDragOver={event => event.preventDefault()}
					onDrop={event => {
						event.preventDefault()
						handleFile(event.dataTransfer.files?.[0])
					}}
					spellCheck={false}
				/>
			</label>
			<div className="actions">
				<button
					type="button"
					className="primary-button"
					disabled={!content.trim() || parser.isPending}
					onClick={() => run(content, onImport)}
				>
					{parser.isPending ? 'Importing…' : primaryLabel}
				</button>
				{secondaryAction && (
					<button
						type="button"
						className="outline-button"
						disabled={!content.trim() || parser.isPending}
						onClick={() => run(content, secondaryAction.onImport)}
					>
						{secondaryAction.label}
					</button>
				)}
				<label className="file-button outline-button">
					<Upload size={15} aria-hidden="true" /> Choose file
					<input
						className="sr-only"
						type="file"
						accept=".build,.xml,.txt,text/plain,text/xml"
						onChange={event => {
							handleFile(event.target.files?.[0])
							event.currentTarget.value = ''
						}}
					/>
				</label>
				{onCancel && (
					<button type="button" className="quiet-button" onClick={onCancel}>
						Cancel
					</button>
				)}
			</div>
			{error && (
				<p role="alert" className="error">
					{error}
				</p>
			)}
		</div>
	)
}
