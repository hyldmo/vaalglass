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

if job.skill ~= nil then
	if not build.skillsTab.socketGroupList[job.skill] then
		fail(2, string.format("Skill %d does not exist. The build has %d skill groups.", job.skill, #build.skillsTab.socketGroupList))
	end
	build.mainSocketGroup = job.skill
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

local group = build.skillsTab.socketGroupList[build.mainSocketGroup]
local mainSkill = env.player.mainSkill
local skillName = mainSkill and mainSkill.activeEffect and mainSkill.activeEffect.grantedEffect.name or "None"
note(assumptions, "Saved statistics in the XML were ignored. Every value is a fresh calculation.")
note(assumptions, "Main skill: group %d (%s), active skill %s.", build.mainSocketGroup, group and group.displayLabel or "none", skillName)
note(assumptions, "Weapon set %d.", build.itemsTab.activeItemSet.weaponSet)
note(assumptions, "Passive tree %s, as saved in the build.", build.spec.treeVersion)
local configSet = build.configTab.configSets[build.configTab.activeConfigSetId]
note(assumptions, "Configuration set '%s'.", configSet and configSet.title or "Default")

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
for index, socketGroup in ipairs(build.skillsTab.socketGroupList) do
	for _, gem in ipairs(socketGroup.gemList or { }) do
		if not gem.gemData and not gem.grantedEffect then
			note(unsupported, "Group %d: unrecognised gem '%s'.", index, gem.nameSpec or "?")
		end
	end
end

finish(0, {
	stats = stats,
	skill = skillName,
	weaponSet = build.itemsTab.activeItemSet.weaponSet,
	assumptions = assumptions,
	unsupported = unsupported,
	upgrades = job.upgrades and dofile("/bridge/upgrades.lua")(build, job.upgrades, list) or nil,
})
