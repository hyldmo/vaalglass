import { BuildError } from './xml'

export const MAX_XML_BYTES = 8 * 1024 * 1024
// Leave room for base64 and deflate overhead on incompressible XML.
export const MAX_CONTENT_CHARS = 12 * 1024 * 1024

async function readLimited(stream: ReadableStream<Uint8Array>, limit: number) {
	const reader = stream.getReader()
	const chunks: Uint8Array[] = []
	let size = 0
	for (;;) {
		const { done, value } = await reader.read()
		if (done) break
		size += value.byteLength
		if (size > limit) {
			await reader.cancel()
			throw new BuildError('The decompressed build is too large.')
		}
		chunks.push(value)
	}
	const bytes = new Uint8Array(size)
	let offset = 0
	for (const chunk of chunks) {
		bytes.set(chunk, offset)
		offset += chunk.byteLength
	}
	return bytes
}

/** Returns build XML from pasted XML or a URL-safe base64 zlib share code. */
export async function decodeContent(content: string, { preserveBOM = false } = {}) {
	if (content.length > MAX_CONTENT_CHARS) throw new BuildError('The build is too large.')
	const text = content.replace(/^﻿/, '').trim()
	if (!text) throw new BuildError('Paste a build code or XML.')
	if (text.startsWith('<')) {
		if (new TextEncoder().encode(text).byteLength > MAX_XML_BYTES) throw new BuildError('The build is too large.')
		return text
	}
	const code = text.replace(/\s+/g, '')
	if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(code)) throw new BuildError('This is not a build code or XML.')
	let compressed: Uint8Array<ArrayBuffer>
	try {
		compressed = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))
	} catch (cause) {
		throw new BuildError('The build code is not valid base64.', { cause })
	}
	try {
		const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate'))
		return new TextDecoder('utf-8', { fatal: true, ignoreBOM: preserveBOM }).decode(
			await readLimited(stream, MAX_XML_BYTES)
		)
	} catch (error) {
		if (error instanceof BuildError) throw error
		throw new BuildError('The build code could not be decompressed.', { cause: error })
	}
}

/** Encodes XML the way Path of Building shares builds. */
export async function encodeCode(xml: string) {
	const stream = new Blob([xml]).stream().pipeThrough(new CompressionStream('deflate'))
	const bytes = new Uint8Array(await new Response(stream).arrayBuffer())
	let binary = ''
	for (let index = 0; index < bytes.length; index += 0x8000)
		binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
	return btoa(binary).replaceAll('+', '-').replaceAll('/', '_')
}
