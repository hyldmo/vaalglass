import { SaxesParser } from 'saxes'

export interface XmlElement {
	name: string
	attrs: Record<string, string>
	children: XmlChild[]
}
export type XmlChild = XmlElement | string

/** A message that is safe to show to the player. */
export class BuildError extends Error {}

const MAX_DEPTH = 32
const MAX_ELEMENTS = 200_000

/** Parses build XML without DTDs, external entities or unbounded nesting. */
export function parseXml(text: string): XmlElement {
	const parser = new SaxesParser({ position: false })
	const stack: XmlElement[] = []
	let root: XmlElement | undefined
	let count = 0
	parser.on('doctype', () => {
		throw new BuildError('Build XML must not contain a DOCTYPE or entity declarations.')
	})
	// Namespace processing is off, so attribute values are plain strings.
	parser.on('opentag', tag => {
		if (++count > MAX_ELEMENTS) throw new BuildError('Build XML has too many elements.')
		if (stack.length >= MAX_DEPTH) throw new BuildError('Build XML is nested too deeply.')
		const element: XmlElement = {
			name: tag.name,
			attrs: { ...(tag.attributes as Record<string, string>) },
			children: []
		}
		const parent = stack.at(-1)
		if (parent) parent.children.push(element)
		else root = element
		stack.push(element)
	})
	parser.on('closetag', () => stack.pop())
	const addText = (text: string) => stack.at(-1)?.children.push(text)
	parser.on('text', addText)
	parser.on('cdata', addText)
	parser.on('error', error => {
		throw new BuildError(`Build XML is not valid: ${error.message}`)
	})
	parser.write(text).close()
	if (!root) throw new BuildError('Build XML has no root element.')
	return root
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const entity = (char: string) => ENTITIES[char] ?? `&#${char.charCodeAt(0)};`
const escapeText = (text: string) => text.replace(/[&<>\r]/g, entity)
const escapeAttr = (text: string) => text.replace(/[&<>"\t\n\r]/g, entity)

function write(element: XmlElement): string {
	const attrs = Object.entries(element.attrs)
		.map(([key, value]) => ` ${key}="${escapeAttr(value)}"`)
		.join('')
	if (!element.children.length) return `<${element.name}${attrs}/>`
	const body = element.children.map(child => (typeof child === 'string' ? escapeText(child) : write(child))).join('')
	return `<${element.name}${attrs}>${body}</${element.name}>`
}

export const serializeXml = (root: XmlElement) => `<?xml version="1.0" encoding="UTF-8"?>\n${write(root)}\n`

export const elements = (parent: XmlElement | undefined, name?: string) =>
	(parent?.children ?? []).filter(
		(child): child is XmlElement => typeof child !== 'string' && (!name || child.name === name)
	)

export const first = (parent: XmlElement | undefined, name: string) => elements(parent, name)[0]

export const textOf = (element: XmlElement) => element.children.filter(child => typeof child === 'string').join('')

export function ensure(parent: XmlElement, name: string) {
	let element = first(parent, name)
	if (!element) {
		element = { name, attrs: {}, children: [] }
		parent.children.push(element)
	}
	return element
}
