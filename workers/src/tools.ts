import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { z } from 'zod'

export function addTool<S extends z.ZodRawShape>(
	mcp: McpServer,
	name: string,
	description: string,
	shape: S,
	run: (input: z.output<z.ZodObject<S>>) => object | Promise<object>
) {
	mcp.registerTool<z.ZodRawShape, z.ZodRawShape>(
		name,
		{ description, inputSchema: shape, annotations: { readOnlyHint: true } },
		async input => {
			const result = await run(input as z.output<z.ZodObject<S>>)
			const structuredContent = Array.isArray(result) ? { items: result } : { ...result }
			return { content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent }
		}
	)
}
