-- Authors the original fixture builds through the pinned PoB2 engine's own API, so the XML is valid for that engine.
-- Usage, from a clean PoB2 src directory: luajit author-fixtures.lua <output directory>
-- The builds are written for Vaalglass tests. They contain no player data.
local outDir = assert(arg[1], "output directory required")
dofile("HeadlessWrapper.lua")

local function frame()
	runCallback("OnFrame")
	assert(not __mainObject__.promptMsg, __mainObject__.promptMsg)
end

local function start(level)
	newBuild()
	build.characterLevel = level
	build.characterLevelAutoMode = false
	build.configTab:UpdateLevel()
	frame()
end

local function addItem(raw, slotName)
	build.itemsTab:CreateDisplayItemFromRaw(raw)
	local item = build.itemsTab.displayItem
	build.itemsTab:AddDisplayItem(slotName ~= nil)
	if slotName then
		build.itemsTab.slots[slotName]:SetSelItemId(item.id)
	end
	frame()
	return item
end

local function save(name, edit)
	build.buildFlag = true
	frame()
	local xml = build:SaveDB(name)
	if edit then
		xml = edit(xml)
	end
	local file = assert(io.open(outDir .. "/" .. name, "w"))
	file:write(xml)
	file:close()
	print("wrote " .. name)
end

local cuirass = "Rarity: RARE\nFixture Shell\nRusted Cuirass\n+60 to maximum Life\n+30% to Fire Resistance\n+25% to Cold Resistance"
local ring = "Rarity: RARE\nFixture Loop\nIron Ring\n+20% to Lightning Resistance\n+40 to maximum Mana"

-- vg-0002: Twister on a spear. Its hit rate should follow the 660 ms hit interval.
start(90)
build.skillsTab:PasteSocketGroup("Twister 20/0  1")
addItem("Rarity: NORMAL\nHardwood Spear\nQuality: 0")
save("twister-spear.xml")

-- vg-0001: a belt whose thorns line clean PoB2 v0.25.0 cannot parse.
start(90)
build.skillsTab:PasteSocketGroup("Twister 20/0  1")
addItem("Rarity: NORMAL\nHardwood Spear\nQuality: 0")
addItem(table.concat({
	"Rarity: UNIQUE",
	"Cat O' Nine Tails",
	"Utility Belt",
	"Implicits: 1",
	"Has 2 Charm Slots",
	"20% of Flask Recovery applied Instantly",
	"+160 to maximum Life",
	"Regenerate 5% of maximum Life per second if you have been Hit Recently",
	"40% increased Life Recovery rate",
	"Life Recovery other than Flasks cannot Recover Life to above Low Life",
	"Gain Physical Thorns damage equal to 8% - 12% of maximum Life",
}, "\n"))
save("thorns-belt.xml")

-- Control: unrelated to every patch. Any change here between clean and patched engines is drift.
start(80)
build.skillsTab:PasteSocketGroup("Fireball 20/0  1\nControlled Destruction 20/0  1")
addItem("Rarity: NORMAL\nBone Wand\nQuality: 0")
addItem(cuirass)
addItem(ring)
save("control.xml")

-- Skill selection. Group 1 comes from a ring the build no longer has, so PoB drops it and renumbers the rest.
-- Group 2 is the main skill. Group 3 holds a gem this engine does not know, so it has no skill to calculate.
start(80)
build.skillsTab:PasteSocketGroup("Frostbolt 20/0  1")
build.skillsTab:PasteSocketGroup("Fireball 20/0  1\nControlled Destruction 20/0  1")
build.skillsTab:PasteSocketGroup("Spark 20/0  1")
addItem("Rarity: NORMAL\nBone Wand\nQuality: 0")
build.mainSocketGroup = 2
save("skill-groups.xml", function(xml)
	local count
	xml, count = xml:gsub("<Skill ", '<Skill source="Item:99:Fixture Missing Ring" slot="Ring 1" ', 1)
	assert(count == 1, "no skill group to mark as granted")
	local unknown = 'gemId="Metadata/Items/Gems/SkillGemVaalglassUnknown" level="20" nameSpec="Unknown Strike" quality="0" skillId="VaalglassUnknownPlayer" variantId="VaalglassUnknown"'
	xml, count = xml:gsub('gemId="[^"]*SkillGemSpark" level="20" nameSpec="Spark" quality="0" skillId="SparkPlayer" variantId="Spark"', unknown)
	assert(count == 1, "Spark gem not found")
	return xml
end)

-- First end-to-end proof: three weapon sets, an alternate skill set, a custom section and outdated saved stats.
start(85)
-- Manifold Master (Duelist, Master at Arms) grants the additional weapon set.
build.spec:SelectClass(3)
build.spec:SelectAscendClass(1)
for _, node in pairs(build.spec.nodes) do
	if node.type == "AscendClassStart" and node.ascendancyName == "Master at Arms" then
		build.spec:AllocNode(node)
	end
end
local keystone = build.spec.nodes[50042]
build.spec:AllocNode(keystone)
frame()
assert(build.spec.allocNodes[50042], "the additional weapon set keystone did not allocate")
build.skillsTab:PasteSocketGroup("Fireball 20/0  1\nControlled Destruction 20/0  1")
build.skillsTab:PasteSocketGroup("Twister 20/0  1")
addItem("Rarity: NORMAL\nBone Wand\nQuality: 0", weaponSetSlotName("Weapon 1", 1))
addItem("Rarity: NORMAL\nHardwood Spear\nQuality: 0", weaponSetSlotName("Weapon 1", 2))
addItem("Rarity: MAGIC\nSharp Hardwood Spear\nHardwood Spear\nQuality: 0\n20% increased Attack Speed", weaponSetSlotName("Weapon 1", 3))
addItem(cuirass)
addItem(ring)
build.skillsTab:NewSkillSet(2, "Alternate")
build.skillsTab:SetActiveSkillSet(2)
build.skillsTab:PasteSocketGroup("Fireball 20/0  1\nElemental Focus 20/0  1")
build.skillsTab:SetActiveSkillSet(1)
build.mainSocketGroup = 1
build.itemsTab.activeItemSet.weaponSet = 3
save("three-sets.xml", function(xml)
	xml = xml:gsub('(<PlayerStat stat="Life" value=")[^"]*"', '%11"', 1)
	return xml:gsub("</PathOfBuilding2>", '<VaalglassFixture purpose="Unknown section that exporters must keep."/>\n</PathOfBuilding2>')
end)
