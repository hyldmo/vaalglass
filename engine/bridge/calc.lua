-- Vaalglass calculation job for the Path of Building 2 engine.
-- Runs once per process with the engine's src directory as the working directory.
-- Reads one JSON job on stdin and writes one JSON result on stdout. PoB console output goes to stderr.
-- Exit codes: 0 result, 2 invalid input, 3 PoB failed on this build, 1 engine failure.

local stdout, stderr = io.stdout, io.stderr
io.output(stderr)
function print(...)
	local parts = { }
	for i = 1, select("#", ...) do
		parts[i] = tostring(select(i, ...))
	end
	stderr:write(table.concat(parts, "\t"), "\n")
end

local json = require("dkjson")

-- Numbers keep full precision so that repeated runs compare exactly.
local function encode(value)
	local kind = type(value)
	if kind == "number" then
		return string.format("%.17g", value)
	elseif kind == "string" then
		return json.quotestring(value)
	elseif kind == "boolean" then
		return tostring(value)
	elseif kind == "table" then
		local parts = { }
		if value[1] ~= nil or next(value) == nil and getmetatable(value) == "array" then
			for i, item in ipairs(value) do
				parts[i] = encode(item)
			end
			return "[" .. table.concat(parts, ",") .. "]"
		end
		local keys = { }
		for key in pairs(value) do
			keys[#keys + 1] = key
		end
		table.sort(keys)
		for i, key in ipairs(keys) do
			parts[i] = json.quotestring(key) .. ":" .. encode(value[key])
		end
		return "{" .. table.concat(parts, ",") .. "}"
	end
	return "null"
end

local function list()
	return setmetatable({ }, { __metatable = "array" })
end

local function finish(code, result)
	stdout:write(encode(result))
	stdout:flush()
	os.exit(code)
end

-- Drops PoB colour codes and the desktop prompt around an error message.
local function fail(code, message)
	local text = tostring(message):gsub("%^x%x%x%x%x%x%x", ""):gsub("%^%d", "")
	text = text:gsub("^Error:%s*", ""):gsub("\n[^\n]*\nPress Enter/Escape.*$", "")
	finish(code, { error = text })
end

local job = json.decode(io.stdin:read("*a"))
if type(job) ~= "table" or type(job.xml) ~= "string" then
	fail(2, "The job must contain build XML.")
end

-- Isolation: the job can only describe a build. No shell, FFI or file writes.
-- LUA_CPATH holds only lua-utf8, so no other native module can load.
os.execute = nil
io.popen = nil
package.loadlib = nil
package.preload.ffi = nil
package.loaded.ffi = nil
os.remove = function()
	return nil, "The engine is read-only."
end
os.rename = os.remove
local openFile = io.open
io.open = function(path, mode)
	if mode and mode:find("[wa+]") then
		return nil, "The engine is read-only."
	end
	return openFile(path, mode)
end
local loadRequire = require
function require(name)
	if name == "lcurl.safe" then
		return
	end
	return loadRequire(name)
end

-- Headless SimpleGraphic, as in upstream HeadlessWrapper.lua.
dofile("_SimpleGraphic.def.lua")
function GetVirtualScreenSize()
	return 1920, 1080
end
__callbackTable__ = { }
function runCallback(name, ...)
	if __callbackTable__[name] then
		return __callbackTable__[name](...)
	elseif __mainObject__ and __mainObject__[name] then
		return __mainObject__[name](__mainObject__, ...)
	end
end

-- Structured data overrides ship only in the patched tree. They apply where PoB loads each data module,
-- so upstream post-processing still runs on the corrected records.
local overrides = { }
local overrideFile = openFile("VaalglassOverrides.json", "r")
if overrideFile then
	local text = overrideFile:read("*a")
	overrideFile:close()
	overrides = json.decode(text, 1, json.null)
end

local function toLua(value)
	if value == json.null then
		return nil
	elseif type(value) ~= "table" then
		return value
	end
	local result = { }
	for key, item in pairs(value) do
		local index = type(key) == "string" and key:match("^[1-9]%d*$") and tonumber(key) or key
		result[index] = toLua(item)
	end
	return result
end

local function applyChange(record, path, value)
	local keys = { }
	for key in path:gmatch("[^%.]+") do
		keys[#keys + 1] = key:match("^[1-9]%d*$") and tonumber(key) or key
	end
	local target = record
	for i = 1, #keys - 1 do
		target = target[keys[i]]
		if type(target) ~= "table" then
			error("Override path '" .. path .. "' does not exist.")
		end
	end
	target[keys[#keys]] = toLua(value)
end

local function applyOverrides(kind, records)
	for _, override in ipairs(overrides) do
		if override.kind == kind and not override.applied and type(records) == "table" and records[override.id] then
			for path, value in pairs(override.changes) do
				applyChange(records[override.id], path, value)
			end
			override.applied = true
		end
	end
end

if #overrides > 0 then
	local loadModule = LoadModule
	function LoadModule(name, ...)
		local kind = name:match("^Data/Skills/") and "skill" or name:match("^Data/Bases/") and "base" or name == "Data/Gems" and "gem"
		if not kind then
			return loadModule(name, ...)
		end
		local result = loadModule(name, ...)
		if type(result) == "function" then
			return function(records, ...)
				result(records, ...)
				applyOverrides(kind, records)
			end
		end
		applyOverrides(kind, result)
		return result
	end
end

dofile("Launch.lua")
runCallback("OnInit")
runCallback("OnFrame")
if launch.promptMsg then
	fail(1, "PoB failed to start: " .. launch.promptMsg)
end
for _, override in ipairs(overrides) do
	if not override.applied then
		fail(1, "Override " .. override.kind .. ":" .. override.id .. " did not match an engine record.")
	end
end

-- Skill numbers count the groups as saved in the build. PoB's first calculation drops granted groups whose item
-- or passive is gone and renumbers the rest, so select the group as soon as it loads and let PoB follow it.
local loaded, selected = { }, nil
if not common.classes.SkillsTab then
	LoadModule("Classes/SkillsTab")
end
local skillsTabClass = common.classes.SkillsTab
local loadSkills = skillsTabClass.Load
function skillsTabClass:Load(...)
	local result = loadSkills(self, ...)
	local groups = self.socketGroupList
	if job.skill ~= nil then
		if not groups[job.skill] then
			fail(2, string.format("Skill %d does not exist. The build has %d skill groups.", job.skill, #groups))
		end
		self.build.mainSocketGroup = job.skill
	end
	for index, group in ipairs(groups) do
		loaded[index] = group
	end
	-- Same clamp as CalcSetup when the saved main group is out of range.
	local number = math.min(math.max(#groups, 1), self.build.mainSocketGroup or 1)
	selected = groups[number] and { group = groups[number], number = number }
	return result
end

local main = launch.main
main:SetMode("BUILD", false, "", job.xml)
runCallback("OnFrame")
if main.mode ~= "BUILD" or main.newMode then
	fail(2, launch.promptMsg or "PoB could not load the build XML.")
end
if launch.promptMsg then
	fail(3, launch.promptMsg)
end
local build = main.modes["BUILD"]

local function recalculate()
	build.buildFlag = true
	runCallback("OnFrame")
	if launch.promptMsg then
		fail(3, launch.promptMsg)
	end
end

local assumptions = list()
local unsupported = list()
local function note(target, fmt, ...)
	target[#target + 1] = string.format(fmt, ...)
end

if job.skill ~= nil and not selected then
	fail(2, string.format("Skill %d does not exist. The build has no skill groups.", job.skill))
end

if job.weaponSet ~= nil then
	local itemSet = build.itemsTab.activeItemSet
	local available = build.itemsTab:GetWeaponSetCount(build.calcsTab.mainEnv and build.calcsTab.mainEnv.player.modDB)
	if job.weaponSet > available then
		fail(2, string.format("Weapon set %d is not available. The build has %d weapon sets.", job.weaponSet, available))
	end
	itemSet.weaponSet = job.weaponSet
end

if type(job.configuration) == "table" then
	local configTab = build.configTab
	local input = configTab.configSets[configTab.activeConfigSetId].input
	local options = { }
	for _, varData in ipairs(require("Modules.ConfigOptions")) do
		if varData.var then
			options[varData.var] = varData
		end
	end
	local keys = { }
	for key in pairs(job.configuration) do
		keys[#keys + 1] = key
	end
	table.sort(keys)
	for _, key in ipairs(keys) do
		local value, varData = job.configuration[key], options[key]
		local kind = varData and varData.type
		if not varData or kind == "text" or kind == nil then
			note(unsupported, "Configuration option '%s' is not supported by this engine version.", key)
		elseif kind == "check" then
			if type(value) ~= "boolean" then
				fail(2, "Configuration option '" .. key .. "' needs true or false.")
			end
			input[key] = value
		elseif kind == "list" then
			local match
			for _, entry in ipairs(varData.list) do
				if tostring(entry.val) == tostring(value) then
					match = entry
				end
			end
			if not match then
				fail(2, "Configuration option '" .. key .. "' has no choice '" .. tostring(value) .. "'.")
			end
			input[key] = match.val
		else
			local number = tonumber(value)
			if type(value) ~= "number" or (kind ~= "float" and number % 1 ~= 0) or (kind == "count" and number < 0) then
				fail(2, "Configuration option '" .. key .. "' needs a " .. (kind == "float" and "number." or "whole number."))
			end
			input[key] = number
		end
		if input[key] ~= nil then
			note(assumptions, "Configuration %s = %s", key, tostring(input[key]))
		end
	end
	configTab:BuildModList()
end

recalculate()

local env = build.calcsTab.mainEnv
local stats = { }
local function collect(output, prefix)
	for key, value in pairs(output or { }) do
		if type(value) == "number" and value == value and value ~= math.huge and value ~= -math.huge then
			stats[prefix .. key] = value
		end
	end
end
collect(build.calcsTab.mainOutput, "")
collect(build.calcsTab.mainOutput.Minion, "Minion.")

local groups = build.skillsTab.socketGroupList
local group = groups[build.mainSocketGroup]
local mainSkill = env.player.mainSkill
local skillName = mainSkill and mainSkill.activeEffect and mainSkill.activeEffect.grantedEffect.name or "None"
local function unrecognised(socketGroup)
	local names = { }
	for _, gem in ipairs(socketGroup.gemList or { }) do
		if not gem.gemData and not gem.grantedEffect then
			names[#names + 1] = "'" .. (gem.nameSpec or "?") .. "'"
		end
	end
	return names
end
-- Never return another skill's numbers for the group the caller chose.
if selected then
	local wanted, number = selected.group, selected.number
	local kept = false
	for _, socketGroup in ipairs(groups) do
		kept = kept or socketGroup == wanted
	end
	-- CalcSetup merges a saved duplicate of a granted skill into the group it keeps, and selects that group.
	local merged = not kept and group and group.gemList[1] and wanted.gemList[1]
		and group.gemList[1].skillId == wanted.gemList[1].skillId
	if group ~= wanted and not merged then
		fail(3, kept and string.format("PoB selected another skill group in place of group %d.", number)
			or string.format("PoB removed skill group %d while loading the build, because the item or passive that grants it is missing.", number))
	end
	if not (mainSkill and mainSkill.socketGroup == group) then
		local unknown = unrecognised(wanted)
		fail(3, string.format("PoB cannot calculate skill group %d (%s)%s. No result was returned, because PoB would calculate %s instead.",
			number, group.displayLabel or "no label",
			#unknown > 0 and ": unrecognised gem " .. table.concat(unknown, ", ") or ": it has no enabled active skill for this weapon set",
			skillName))
	end
end
note(assumptions, "Saved statistics in the XML were ignored. Every value is a fresh calculation.")
note(assumptions, "Main skill: group %d (%s), active skill %s.", selected and selected.number or build.mainSocketGroup, group and group.displayLabel or "none", skillName)
if job.weaponSet ~= nil and env.weaponSet ~= job.weaponSet then
	note(assumptions, "The main skill is not used in weapon set %d, so PoB used weapon set %d.", job.weaponSet, env.weaponSet)
end
note(assumptions, "Weapon set %d.", env.weaponSet)
note(assumptions, "Passive tree %s, as saved in the build.", build.spec.treeVersion)
local configSet = build.configTab.configSets[build.configTab.activeConfigSetId]
note(assumptions, "Configuration set '%s'.", configSet and configSet.title or "Default")

-- Options that PoB's Configuration tab shows because of this build, such as # of Leviathan Scales for The Leviathan,
-- with the value PoB calculates with. Options that PoB always shows are left out.
local options = { }
for _, varData in ipairs(require("Modules.ConfigOptions")) do
	local control = varData.var and build.configTab.varControls[varData.var]
	local gated = false
	for key in pairs(varData) do
		gated = gated or key:match("^if") ~= nil
	end
	if configSet and gated and control and type(control.shown) == "function" then
		-- A visibility check that fails on this build hides the option, as it would in PoB.
		local ok, shown = pcall(control.shown)
		if ok and shown then
			local value = configSet.input[varData.var]
			if value == nil then
				value = configSet.placeholder[varData.var]
			end
			if value == nil then
				value = build.configTab.defaultState[varData.var]
			end
			options[varData.var] = value
		end
	end
end

local slotNames = { }
for slotName in pairs(env.player.itemList) do
	slotNames[#slotNames + 1] = slotName
end
table.sort(slotNames)
for _, slotName in ipairs(slotNames) do
	local item = env.player.itemList[slotName]
	for _, lines in ipairs({ item.enchantModLines, item.runeModLines, item.implicitModLines, item.explicitModLines, item.buffModLines }) do
		for _, modLine in ipairs(lines or { }) do
			if modLine.extra then
				note(unsupported, "%s (%s): %s", item.name or "Item", slotName, modLine.line)
			end
		end
	end
end
-- Tree loading can silently discard allocations and choices the calculator does not know.
if job.expectedTree then
	local spec, expected = build.spec, job.expectedTree
	if tonumber(expected.id) ~= build.treeTab.activeSpec then
		fail(3, "PoB selected a different passive tree.")
	end
	local sets, choices = {}, {}
	for set, nodes in pairs(expected.weaponSets) do
		for _, id in ipairs(nodes) do sets[id] = tonumber(set) end
	end
	for _, name in ipairs({ "Strength", "Dexterity", "Intelligence" }) do
		for _, id in ipairs(expected.overrides[name:lower()]) do choices[id] = name end
	end
	for _, id in ipairs(expected.nodes) do
		local node = spec.allocNodes[tonumber(id)]
		local override = spec.hashOverrides[tonumber(id)] or {}
		local variant = expected.overrides.variants[id]
		if not node then
			note(unsupported, "Passive tree: PoB did not allocate node %s.", id)
		elseif (node.allocMode or 0) ~= (sets[id] or 0) then
			note(unsupported, "Passive tree: weapon allocation differs at node %s.", id)
		elseif choices[id] and override.dn ~= choices[id] then
			note(unsupported, "Passive tree: PoB did not apply %s at node %s.", choices[id], id)
		elseif variant and override.variantEffectId ~= tonumber(variant) then
			note(unsupported, "Passive tree: PoB did not apply effect %s at node %s.", variant, id)
		end
	end
end
-- Numbered as saved, like the skill option.
local gems = list()
for number, socketGroup in ipairs(loaded) do
	for _, name in ipairs(unrecognised(socketGroup)) do
		note(unsupported, "Group %d: unrecognised gem %s.", number, name)
	end
	for index, gem in ipairs(socketGroup.gemList or {}) do
		local effects = list()
		for _, active in ipairs(socketGroup.displaySkillList or {}) do
			for _, effect in ipairs(active.effectList or {}) do
				if effect.srcInstance == gem then
					effects[#effects+1] = active.activeEffect.grantedEffect.name
					break
				end
			end
		end
		gems[#gems+1] = { group = number, index = index, name = gem.nameSpec or "", recognized = not not (gem.gemData or gem.grantedEffect), effects = effects }
	end
end

local trade
if job.trade then
	local ok, result = pcall(dofile("/bridge/trade.lua"), build, job.trade, list)
	if not ok then fail(3, "PoB could not generate trade weights: " .. tostring(result)) end
	trade = result
end

finish(0, {
	gems = gems,
	trade = trade,
	stats = stats,
	skill = skillName,
	weaponSet = env.weaponSet,
	assumptions = assumptions,
	unsupported = unsupported,
	options = options,
	upgrades = job.upgrades and dofile("/bridge/upgrades.lua")(build, job.upgrades, list) or nil,
	trials = job.trials and dofile("/bridge/trials.lua")(build, job.trials, list, loaded) or nil,
	sources = job.sources and dofile("/bridge/sources.lua")(build, job.sources, list, loaded) or nil,
})
