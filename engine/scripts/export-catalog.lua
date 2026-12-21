-- Exports one PoB2 data module as JSON in the shape of RePoE's PoB export (repoe-fork/pob-data, lua/Generate.lua).
-- workers/scripts/export-pob.ts runs it as bridge/calc.lua of a private bundle on the clean tree. The job names the
-- module in configuration.module, such as "Gems", "Skills/act_int" or "Uniques/amulet".
-- The result carries the JSON text in "skill", because wasm/runtime.ts returns only calculator fields.

local json = require("dkjson")
local stdout = io.stdout
io.output(io.stderr)

-- dkjson sorts keys with globals that Lua 5.2 hides from it, so only encodes with a complete key order.
local function finish(code, field, text)
	stdout:write('{"assumptions":[],"unsupported":[],"', field, '":', json.quotestring(text), "}")
	stdout:flush()
	os.exit(code)
end

local job = json.decode(io.stdin:read("*a"))
local name = type(job) == "table" and type(job.configuration) == "table" and job.configuration.module
if type(name) ~= "string" or not name:match("^%w+$") and not name:match("^%w+/[%w_]+$") then
	finish(2, "error", "configuration.module must name a data module.")
end

-- Data/Global.lua needs copyTable, as in Generate.lua.
function copyTable(tbl, noRecurse)
	local out = { }
	for k, v in pairs(tbl) do
		out[k] = not noRecurse and type(v) == "table" and copyTable(v) or v
	end
	return out
end

local function makeSkillMod(modName, modType, modVal, flags, keywordFlags, ...)
	return { name = modName, type = modType, value = modVal, flags = flags or 0, keywordFlags = keywordFlags or 0, ... }
end
local function makeFlagMod(modName, ...)
	return makeSkillMod(modName, "FLAG", true, 0, 0, ...)
end
local function makeSkillDataMod(dataKey, dataValue, ...)
	return makeSkillMod("SkillData", "LIST", { key = dataKey, value = dataValue }, 0, 0, ...)
end

-- Drops functions and function or table keys. A table met again inside itself becomes a $ref, as in Generate.lua.
local function clean(map, visited, keys, path)
	if type(map) == "table" then
		for k, v in pairs(map) do
			keys[k] = k
			if type(k) == "table" or type(k) == "function" or type(v) == "function" then
				map[k] = nil
			elseif type(v) == "table" then
				local seen = visited[v]
				visited[v] = path .. "/" .. k
				if seen and path:find(seen, 1, true) then
					map[k] = { ["$ref"] = seen }
				else
					clean(v, visited, keys, path .. "/" .. k)
				end
			end
		end
	end
	return map
end

local ok, result = pcall(function()
	dofile("Data/Global.lua")
	local output = { }
	-- Skill modules at the pinned commit return a loader function. Older ones fill the table directly.
	local loaded = assert(loadfile("Data/" .. name .. ".lua"))(output, makeSkillMod, makeFlagMod, makeSkillDataMod)
	if type(loaded) == "function" then
		loaded = loaded(output, makeSkillMod, makeFlagMod, makeSkillDataMod)
	end
	local keys = { }
	local data = clean(loaded or output, { }, keys, "#")
	local order = { }
	for k in pairs(keys) do
		order[#order + 1] = k
	end
	table.sort(order, function(l, r)
		if type(l) == type(r) then
			return l < r
		end
		return type(l) > type(r)
	end)
	return assert(json.encode(data, { keyorder = order }))
end)
if not ok then
	finish(1, "error", tostring(result))
end
finish(0, "skill", result)
