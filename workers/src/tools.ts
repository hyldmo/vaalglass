import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { z } from 'zod'
import { CalculationPending } from './engine'

export function addTool<S extends z.ZodRawShape>(
	mcp: McpServer,
	name: string,
	description: string,
	shape: S,
	run: (input: z.output<z.ZodObject<S>>) => object | Promise<object>,
	effect?: 'write' | 'delete' | 'external'
) {
	mcp.registerTool<z.ZodRawShape, z.ZodRawShape>(
		name,
		{
			description,
			inputSchema: shape,
			annotations: effect
				? {
						readOnlyHint: false,
						destructiveHint: true,
						idempotentHint: effect === 'delete',
						openWorldHint: effect === 'external'
					}
				: { readOnlyHint: true }
		},
		async input => {
			const result = await Promise.resolve()
				.then(() => run(input as z.output<z.ZodObject<S>>))
				.catch(error => {
					if (error instanceof CalculationPending)
						return {
							status: 'pending',
							next: 'The calculator is working. Repeat this read with the same arguments to get the result. Keep the calculator tab or the Vaalglass Helper open.'
						}
					throw error
				})
			const structuredContent = Array.isArray(result) ? { items: result } : { ...result }
			return { content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }], structuredContent }
		}
	)
}
