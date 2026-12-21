// biome-ignore-all lint/suspicious/noMisplacedAssertion: Test helpers assert the results they receive.
import assert from 'node:assert/strict'
import { deflateSync } from 'node:zlib'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { test } from 'vitest'
import { buildEdit, editBuild, exportBuild, parseBuild, register, router, toNative } from '../src/build'
import { exportNative, parseNative } from '../src/build/native'

// An original three-weapon-set fixture with a custom section, alternate sets and outdated saved stats.
const xml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
	<Build level="68" targetVersion="0_1" className="Witch" ascendClassName="Infernalist" mainSocketGroup="1" characterLevelAutoMode="false">
		<PlayerStat stat="Life" value="1234"/>
		<PlayerStat stat="TotalDPS" value="999.5"/>
	</Build>
	<VaalglassFixture marker="kept">Custom &amp; section</VaalglassFixture>
	<Tree activeSpec="1">
		<Spec title="Leveling" treeVersion="0_3" classId="3" ascendClassId="1" ascendancyInternalId="Witch1" nodes="100,200,300,400" masteryEffects="">
			<URL>https://www.pathofexile.com/passive-skill-tree/AAAA</URL>
			<WeaponSet1 nodes="300"/>
			<WeaponSet2 nodes="400"/>
			<Sockets><Socket nodeId="200" itemId="4"/></Sockets>
			<Overrides><AttributeOverride strNodes="100" dexNodes="" intNodes=""/></Overrides>
		</Spec>
		<Spec title="Endgame" treeVersion="0_3" classId="3" ascendClassId="1" nodes="100,500"/>
	</Tree>
	<Skills activeSkillSet="1">
		<SkillSet id="1" title="Main">
			<Skill enabled="true" label="" slot="Weapon 1" set1="true" set2="false" set3="true" mainActiveSkill="1">
				<Gem nameSpec="Fireball" skillId="FireballPlayer" gemId="Metadata/Items/Gems/SkillGemFireball" level="20" quality="0" enabled="true"/>
				<Gem nameSpec="Pierce" skillId="SupportPiercePlayer" gemId="Metadata/Items/Gems/SupportGemPierce" level="1" quality="0" enabled="true"/>
			</Skill>
			<Skill enabled="true" label="Trigger">
				<Gem nameSpec="Cast on Critical" skillId="MetaCastOnCritPlayer" gemId="Metadata/Items/Gems/SkillGemCastOnCritical" level="20" quality="0" enabled="true"/>
			</Skill>
		</SkillSet>
		<SkillSet id="2" title="Swap">
			<Skill enabled="true">
				<Gem nameSpec="Spark" skillId="SparkPlayer" gemId="Metadata/Items/Gems/SkillGemSpark" level="18" quality="5" enabled="true"/>
			</Skill>
		</SkillSet>
	</Skills>
	<Items activeItemSet="1" weaponSet="3">
		<Item id="1">
Rarity: UNIQUE
Example Staff
Ashen Staff
		</Item>
		<Item id="2">
Rarity: RARE
Gale Cowl
Feathered Tiara
		</Item>
		<Item id="3">
Rarity: MAGIC
Sapphire Ring of Haste
		</Item>
		<Item id="4">
Rarity: RARE
Glimmer Eye
Sapphire
		</Item>
		<ItemSet id="1" title="Main" weaponSet="3">
			<Slot name="Weapon 1" itemId="1" itemPbURL=""/>
			<Slot name="Weapon 1 Swap" itemId="1" itemPbURL=""/>
			<Slot name="Weapon 1 Set 3" itemId="1" itemPbURL=""/>
			<Slot name="Helmet" itemId="2" itemPbURL=""/>
			<Slot name="Ring 3" itemId="3" itemPbURL=""/>
		</ItemSet>
		<ItemSet id="2" title="Budget" weaponSet="1">
			<Slot name="Helmet" itemId="2" itemPbURL=""/>
		</ItemSet>
	</Items>
	<Config activeConfigSet="1">
		<ConfigSet id="1" title="Boss">
			<Input name="enemyIsBoss" string="Pinnacle"/>
			<Input name="conditionStationary" boolean="true"/>
			<Input name="multiplierPoisonOnEnemy" number="5"/>
		</ConfigSet>
	</Config>
</PathOfBuilding2>
`

test('imports XML and its share code to the same normalized build', async () => {
	const build = await parseBuild(xml)
	assert.equal(build.xml, xml.trim())
	assert.equal(build.className, 'Witch')
	assert.equal(build.ascendancy, 'Infernalist')
	assert.equal(build.level, 68)
	assert.equal(build.treeVersion, '0_3')
	assert.deepEqual(build.nodes, ['100', '200', '300', '400'])
	assert.deepEqual(build.treeSets[0].weaponSets, { 1: ['300'], 2: ['400'] })
	assert.deepEqual(
		build.treeSets[0].jewels.map(jewel => [jewel.nodeId, jewel.name]),
		[['200', 'Glimmer Eye']]
	)
	assert.deepEqual(build.skills, [
		{ name: 'Fireball', supports: ['Pierce'], enabled: true },
		{ name: 'Cast on Critical', supports: [], enabled: true }
	])
	assert.deepEqual(build.skillSets[0].groups[0].weaponSets, [1, 3])
	assert.deepEqual(build.mainSkill, { index: 1, name: 'Fireball' })
	assert.deepEqual(
		build.items.map(item => [item.slot, item.name]),
		[
			['Weapon 1', 'Example Staff'],
			['Weapon 1 Swap', 'Example Staff'],
			['Weapon 1 Set 3', 'Example Staff'],
			['Helmet', 'Gale Cowl'],
			['Ring 3', 'Sapphire Ring of Haste']
		]
	)
	assert.equal(build.itemSets[0].weaponSet, 3)
	assert.deepEqual(build.config, { enemyIsBoss: 'Pinnacle', conditionStationary: true, multiplierPoisonOnEnemy: 5 })
	assert.deepEqual(build.stats, { Life: 1234, TotalDPS: 999.5 })
	assert.ok(build.sections.includes('VaalglassFixture'))

	const { content: code } = await exportBuild(build.xml, 'code')
	assert.match(code, /^[A-Za-z0-9_-]+=*$/)
	assert.deepEqual(await parseBuild(`\n${code.slice(0, 40)}\n${code.slice(40)}\n`), build)
})

test('edits change only their target and survive export and reimport', async () => {
	const original = await parseBuild(xml)
	const edited = editBuild(xml, [
		{ op: 'level', level: 70 },
		{ op: 'copySet', kind: 'skills', id: '2', title: 'Swap copy' },
		{
			op: 'group',
			set: '3',
			index: 1,
			group: {
				label: 'Swap',
				slot: '',
				enabled: true,
				weaponSets: [2],
				gems: [
					{ name: 'Spark', level: 19, quality: 5, enabled: true },
					{ name: 'Faster Projectiles', level: 1, quality: 0, enabled: true }
				]
			}
		},
		{
			op: 'item',
			set: '1',
			slot: 'Helmet',
			text: 'Rarity: RARE\nStorm Crown\nFeathered Tiara\n+40 to maximum Life'
		},
		{ op: 'nodes', id: '2', nodes: ['100', '600'], weaponSets: { 2: ['700'] } },
		{ op: 'config', set: '1', name: 'conditionStationary', value: null },
		{ op: 'config', set: '1', name: 'enemyLevel', value: 83 },
		{ op: 'activate', kind: 'tree', id: '2' }
	])
	const reimported = await parseBuild((await exportBuild(edited.xml, 'code')).content)
	assert.deepEqual(reimported, edited)

	assert.equal(reimported.level, 70)
	assert.deepEqual(reimported.skillSets.slice(0, 2), original.skillSets)
	assert.deepEqual(
		reimported.skillSets[2].groups[0].gems.map(gem => [gem.name, gem.gemId, gem.level, gem.support]),
		[
			['Spark', 'Metadata/Items/Gems/SkillGemSpark', 19, false],
			['Faster Projectiles', '', 1, true]
		]
	)
	assert.equal(reimported.active.skills, '3')
	assert.deepEqual(reimported.nodes, ['100', '600', '700'])
	assert.deepEqual(reimported.treeSets[1].weaponSets, { 2: ['700'] })
	assert.deepEqual(reimported.treeSets[0], original.treeSets[0])
	assert.deepEqual(reimported.itemSets[0].items.find(item => item.slot === 'Helmet')?.name, 'Storm Crown')
	assert.deepEqual(reimported.itemSets[1], original.itemSets[1])
	assert.deepEqual(
		reimported.itemSets[0].items.filter(item => item.slot.startsWith('Weapon')),
		original.itemSets[0].items.filter(item => item.slot.startsWith('Weapon'))
	)
	assert.deepEqual(reimported.config, { enemyIsBoss: 'Pinnacle', multiplierPoisonOnEnemy: 5, enemyLevel: 83 })
	assert.ok(reimported.xml.includes('<VaalglassFixture marker="kept">Custom &amp; section</VaalglassFixture>'))
	assert.deepEqual(reimported.stats, original.stats)
})

test('native export uses game IDs and lists every omission', async () => {
	const result = await exportBuild(xml, 'native')
	assert.equal(result.filename, 'Infernalist-68.build')
	const native = JSON.parse(result.content)
	assert.equal(native.ascendancy, 'Witch1')
	assert.deepEqual(native.passives, [])
	assert.deepEqual(native.skills, [
		{ id: 'Metadata/Items/Gems/SkillGemFireball', support_skills: ['Metadata/Items/Gems/SupportGemPierce'] }
	])
	assert.deepEqual(native.inventory_slots, [
		{ inventory_id: 'Weapon1', unique_name: 'Example Staff' },
		{ inventory_id: 'Helm1', additional_text: '<silver>{Feathered Tiara}' }
	])
	for (const omission of ['4 allocated passives', 'Cast on Critical is a meta gem', 'Weapon 1 Swap', 'Ring 3'])
		assert.ok(
			result.omissions.some(entry => entry.includes(omission)),
			omission
		)

	const { native: mapped } = toNative(await parseBuild(xml), {
		passiveIds: { 100: 'strength1', 200: 'jewel_slot1', 300: 'fire1', 400: 'cold1' }
	})
	assert.deepEqual(mapped.passives, [
		'strength1',
		'jewel_slot1',
		{ id: 'fire1', weapon_set: 1 },
		{ id: 'cold1', weapon_set: 2 }
	])
})

// An original Build Planner file. IDs follow the documented shapes but are not game data.
const planner = {
	name: 'Ember Witch',
	author: 'Vaalglass',
	description: 'Original fixture.',
	ascendancy: 'Witch1',
	passives: [
		'kindled_mind',
		{ id: 'spell_damage_small1', weapon_set: 1, level_interval: [1, 30] },
		{ id: 'quiet_reservoir', weapon_set: 2 },
		'unlisted_passive7'
	],
	skills: [
		'Metadata/Items/Gems/SkillGemBoneWard',
		{
			id: 'Metadata/Items/Gems/SkillGemCinderField',
			additional_text: '<red>{Main skill}',
			support_skills: ['Metadata/Items/Gems/SupportGemAshenHeritage', { id: 'FastForward', level_interval: 12 }]
		}
	],
	inventory_slots: [
		{ inventory_id: 'Helm1', additional_text: '<silver>{Feathered Tiara}' },
		{ inventory_id: 'Ring1', unique_name: 'Cinder Loop', level_interval: [10, 100] },
		{ inventory_id: 'Flask1', additional_text: 'Any life flask' }
	]
}
const plannerIds = {
	tree: '1.0',
	passiveIds: { 101: 'spell_damage_small1', 103: 'kindled_mind', 105: 'quiet_reservoir' },
	gemIds: [],
	gemNames: {
		'Metadata/Items/Gems/SkillGemBoneWard': 'Bone Ward',
		'Metadata/Items/Gems/SkillGemCinderField': 'Cinder Field',
		'Metadata/Items/Gems/SupportGemAshenHeritage': 'Ashen Heritage'
	},
	ascendancies: { Witch1: 'Infernalist' }
}

test('Build Planner files import as editable builds and export without silent loss', () => {
	const build = parseNative(`﻿${JSON.stringify(planner)}`, plannerIds)
	assert.equal(build.className, 'Witch')
	assert.equal(build.ascendancy, 'Infernalist')
	assert.equal(build.treeSets[0].ascendancyId, 'Witch1')
	assert.deepEqual(build.nodes, ['103', '101', '105'])
	assert.deepEqual(build.treeSets[0].weaponSets, { 1: ['101'], 2: ['105'] })
	assert.deepEqual(build.skills, [
		{ name: 'Bone Ward', supports: [], enabled: true },
		{ name: 'Cinder Field', supports: ['Ashen Heritage', 'Fast Forward'], enabled: true }
	])
	assert.deepEqual(
		build.items.map(item => [item.slot, item.rarity, item.name]),
		[
			['Helmet', 'NORMAL', 'Feathered Tiara'],
			['Ring 1', 'UNIQUE', 'Cinder Loop']
		]
	)
	for (const warning of ['1 passive has no node', 'Flask1', '1 gem name', 'character level'])
		assert.ok(
			build.warnings.some(entry => entry.includes(warning)),
			warning
		)

	const unchanged = exportNative(editBuild(build.xml, [{ op: 'level', level: 70 }]), {}, plannerIds)
	assert.equal(unchanged.filename, 'Infernalist-70.build')
	assert.deepEqual(JSON.parse(unchanged.content), planner)
	assert.deepEqual(JSON.parse(exportNative(build, {}, null).content), planner)

	const edited = editBuild(build.xml, [
		{ op: 'nodes', id: '1', nodes: ['103'], weaponSets: {} },
		{ op: 'item', set: '1', slot: 'Ring 1', text: null }
	])
	const exported = JSON.parse(exportNative(edited, {}, plannerIds).content)
	assert.deepEqual(exported.passives, ['kindled_mind', 'unlisted_passive7'])
	assert.deepEqual(exported.inventory_slots, [planner.inventory_slots[0], planner.inventory_slots[2]])

	// Without a catalog nothing is editable in the tree, yet the file still exports unchanged.
	const offline = parseNative(JSON.stringify(planner), null)
	assert.deepEqual(offline.nodes, [])
	assert.deepEqual(JSON.parse(exportNative(offline, {}, null).content), planner)
})

test('rejects malformed Build Planner files', () => {
	const rejects = (content: string, message: RegExp) => assert.throws(() => parseNative(content, plannerIds), message)
	rejects('{"name":', /must contain JSON/)
	rejects('[]', /not valid/)
	rejects(
		JSON.stringify({ ...planner, passives: [{ id: 'kindled_mind', weapon_set: 3 }] }),
		/passives\.0\.weapon_set/
	)
	rejects(
		JSON.stringify({ ...planner, inventory_slots: [{ inventory_id: 'Helm1', unique_name: 'A\nRarity: RARE' }] }),
		/inventory_slots\.0\.unique_name/
	)
	rejects(JSON.stringify({ ...planner, skills: [{ id: 'Metadata/Items/Gems/Bad\u0001' }] }), /cannot store/)
})

test('rejects unsafe, malformed and oversized builds', async () => {
	const rejects = (content: string, message: RegExp) => assert.rejects(parseBuild(content), message)
	await rejects(
		'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY e SYSTEM "file:///etc/passwd">]><PathOfBuilding2>&e;</PathOfBuilding2>',
		/DOCTYPE/
	)
	await rejects('<PathOfBuilding2>&e;</PathOfBuilding2>', /not valid/)
	await rejects(`<PathOfBuilding2>${'<a>'.repeat(40)}${'</a>'.repeat(40)}</PathOfBuilding2>`, /nested too deeply/)
	await rejects('<PathOfBuilding2><Build>', /not valid/)
	await rejects('<PathOfBuilding><Build/></PathOfBuilding>', /Path of Exile 1/)
	await rejects('not a build!', /not a build code/)
	await rejects('QUJDREVGR0g', /could not be decompressed/)
	const bomb = deflateSync(`<PathOfBuilding2>${' '.repeat(9 * 1024 * 1024)}</PathOfBuilding2>`).toString('base64url')
	await rejects(bomb, /too large/)
	assert.throws(() => editBuild(xml, [{ op: 'removeSet', kind: 'config', id: '1' }]), /at least one set/)
})

test('tRPC and MCP adapters import, edit and export the same build', async () => {
	const caller = router.createCaller({} as never)
	assert.equal((await caller.import({ content: xml })).className, 'Witch')
	await assert.rejects(caller.import({ content: '<Nope/>' }), {
		code: 'BAD_REQUEST',
		message: /not a Path of Building 2/
	})

	const mcp = new McpServer({ name: 'build-test', version: '1.0.0' })
	register(mcp, {} as never)
	const client = new Client({ name: 'build-test', version: '1.0.0' })
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
	await mcp.connect(serverTransport)
	await client.connect(clientTransport)
	try {
		const { content: code } = await exportBuild(xml, 'code')
		const imported = await client.callTool({ name: 'import_pob', arguments: { content: code } })
		assert.equal((imported.structuredContent as { ascendancy: string }).ascendancy, 'Infernalist')
		const exported = await client.callTool({
			name: 'export_pob',
			arguments: { content: code, format: 'xml', edits: [{ op: 'level', level: 90 }] }
		})
		assert.equal((await parseBuild((exported.structuredContent as { content: string }).content)).level, 90)
	} finally {
		await client.close()
	}
})

test('new_build and copy_build_set put a copied reference tree and item set next to a fresh build', async () => {
	const mcp = new McpServer({ name: 'build-test', version: '1.0.0' })
	register(mcp, {} as never)
	const client = new Client({ name: 'build-test', version: '1.0.0' })
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
	await mcp.connect(serverTransport)
	await client.connect(clientTransport)
	const call = async (name: string, args: Record<string, unknown>) =>
		(await client.callTool({ name, arguments: args })).structuredContent as Record<string, any>
	try {
		const fresh = await call('new_build', { class_name: 'witch', ascendancy: 'lich', level: 68 })
		assert.deepEqual(
			[fresh.className, fresh.ascendancy, fresh.level, fresh.treeVersion, fresh.nodes, fresh.warnings],
			['Witch', 'Lich', 68, '1_0', [], []]
		)
		assert.deepEqual(await parseBuild(fresh.xml), { ...fresh, xml: fresh.xml.trim() })

		const tree = await call('copy_build_set', {
			build: fresh.xml,
			from: xml,
			kind: 'tree',
			id: '1',
			title: 'Reference'
		})
		assert.equal(tree.build.active.tree, '1')
		assert.deepEqual(
			[tree.copied.id, tree.copied.title, tree.copied.nodes],
			['2', 'Reference', ['100', '200', '300', '400']]
		)
		assert.deepEqual(
			tree.copied.jewels.map((jewel: { nodeId: string; itemId: string; name: string }) => [
				jewel.nodeId,
				jewel.itemId,
				jewel.name
			]),
			[['200', '1', 'Glimmer Eye']]
		)
		assert.deepEqual(tree.warnings, [
			'The copied tree uses tree version 0_3, but the active tree uses 1_0.',
			'The copied tree is for Witch Infernalist, but the active tree is for Witch Lich.'
		])

		const items = await call('copy_build_set', { build: tree.build.xml, from: xml, kind: 'items', id: '1' })
		assert.deepEqual([items.copied.id, items.copied.title, items.build.active.items], ['2', 'Main', '1'])
		assert.deepEqual(
			items.copied.items.map((item: { slot: string; itemId: string; name: string }) => [
				item.slot,
				item.itemId,
				item.name
			]),
			[
				['Weapon 1', '2', 'Example Staff'],
				['Weapon 1 Swap', '2', 'Example Staff'],
				['Weapon 1 Set 3', '2', 'Example Staff'],
				['Helmet', '3', 'Gale Cowl'],
				['Ring 3', '4', 'Sapphire Ring of Haste']
			]
		)
		assert.deepEqual((await parseBuild(items.build.xml)).treeSets[1].jewels[0].name, 'Glimmer Eye')
	} finally {
		await client.close()
	}
})

test('jewel and class edits change one tree set', () => {
	const edit = (...edits: unknown[]) =>
		editBuild(
			xml,
			edits.map(entry => buildEdit.parse(entry))
		)
	const edited = edit(
		{ op: 'jewel', id: '1', node: '300', text: 'Rarity: MAGIC\nBright Ruby of Fire' },
		{ op: 'jewel', id: '1', node: '200', text: null },
		{ op: 'class', id: '2', className: 'ranger', ascendancy: 'Deadeye' },
		{ op: 'class', id: '1', className: 'Witch', ascendancy: null }
	)
	assert.deepEqual(
		edited.treeSets[0].jewels.map(jewel => [jewel.nodeId, jewel.name]),
		[['300', 'Bright Ruby of Fire']]
	)
	assert.deepEqual(
		edited.treeSets.map(set => [set.classId, set.ascendClassId, set.ascendancyId, set.nodes.length]),
		[
			['1', '0', '', 4],
			['2', '1', 'Ranger1', 2]
		]
	)
	assert.deepEqual([edited.className, edited.ascendancy], ['Witch', ''])
	assert.throws(() => edit({ op: 'jewel', id: '2', node: '200', text: 'Rarity: MAGIC\nRuby' }), /not allocated/)
	assert.throws(
		() => edit({ op: 'class', id: '1', className: 'Witch', ascendancy: 'Deadeye' }),
		/no ascendancy Deadeye/
	)
})
