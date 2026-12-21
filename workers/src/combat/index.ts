import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { type Calculator, calculation, remoteCalculator } from '../engine'
import { addTool } from '../tools'
import { publicProcedure, t } from '../trpc'
import { evaluateFormula, formulas } from './formulas'
import {
	calculateBuild,
	calculationShape,
	compareBuilds,
	compareShape,
	reconcileDefences,
	reconcileShape
} from './service'

export const router = t.router({
	calculate: publicProcedure.input(z.object(calculationShape)).mutation(({ input }) => calculateBuild(input)),
	compare: publicProcedure.input(z.object(compareShape)).mutation(({ input }) => compareBuilds(input)),
	reconcile: publicProcedure.input(z.object(reconcileShape)).mutation(({ input }) => reconcileDefences(input))
})

const describeFormula = ({ evaluate, ...formula }: (typeof formulas)[number]) => formula

export function register(
	mcp: McpServer,
	source: z.ZodType<string> = calculationShape.build,
	calculate: Calculator = remoteCalculator
) {
	const shape = { ...calculationShape, build: source }
	addTool(
		mcp,
		'get_formula',
		'List the combat formulas, or show one with its PoB2 source lines and evaluate it. Covers hit damage, critical hits, conversion, armour, resistances, ignite, poison, bleeding, damage over time, accuracy, evasion, stun and maximum hits. Missing inputs use the listed defaults.',
		{
			formula: z
				.enum(formulas.map(entry => entry.id) as [string, ...string[]])
				.optional()
				.describe('Formula ID. Omit to list all formulas.'),
			inputs: z.record(z.string(), z.number()).optional().describe('Input values by name.')
		},
		({ formula, inputs }) => {
			if (!formula) return { formulas: formulas.map(({ id, name, expression }) => ({ id, name, expression })) }
			return {
				...describeFormula(formulas.find(entry => entry.id === formula)!),
				...evaluateFormula(formula, inputs)
			}
		}
	)

	addTool(
		mcp,
		'calculate_character_dps',
		'Recalculate a submitted Path of Building build with the connected PoB2 calculator. Check pob_status first. Returns selected-skill hit, damage over time, ailment and combined DPS, full DPS across included skills, and the saved values from the build for comparison.',
		shape,
		async input => {
			const { stats, defence, saved, ...result } = await calculateBuild(input, calculate)
			return { ...result, saved_dps: saved.dps }
		}
	)

	addTool(
		mcp,
		'compare_builds',
		'Compare two submitted builds or configurations with a single engine release. Returns changes and separately labeled saved values when recalculation is unavailable.',
		{ ...compareShape, build: source, candidate: source.optional() },
		input => compareBuilds(input, calculate)
	)

	addTool(
		mcp,
		'reconcile_defensive_stats',
		'Compare defensive values seen in game with a PoB2 recalculation of the build, using a tolerance per stat. When the engine is unavailable, compares with the build’s saved values and says so.',
		{ ...reconcileShape, build: source },
		input => reconcileDefences(input, calculate)
	)

	addTool(
		mcp,
		'pob_get_calcs',
		'Inspect an exported browser calculation as an unverified snapshot, or request fresh results for a submitted build with the connected PoB2 calculator.',
		{ ...shape, build: source.optional(), snapshot: calculation.optional() },
		input => {
			if (input.snapshot && !input.build) return { source: 'user-provided snapshot', ...input.snapshot }
			if (!input.build || input.snapshot) throw new Error('Supply either a build or an exported snapshot.')
			return calculateBuild({ ...input, build: input.build }, calculate)
		}
	)
}
