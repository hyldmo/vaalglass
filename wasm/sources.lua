-- Explains each requested weapon set's attributes, attribute requirements and resistances by source. Then it looks for
-- the fewest attribute travel-node changes that meet every attribute requirement on every set, and recalculates every
-- set in PoB before it returns the changes.
local calculate = dofile("/bridge/calculate.lua")
local ORDER = { "Str", "Dex", "Int" }
local NAMES = { Str = "Strength", Dex = "Dexterity", Int = "Intelligence" }
local SHORT = { Strength = "Str", Dexterity = "Dex", Intelligence = "Int" }
local KEYS = { "Str", "Dex", "Int", "ReqStr", "ReqDex", "ReqInt", "Life", "Mana", "EnergyShield", "CombinedDPS" }

return function(build, request, list, loaded)
	local spec = build.spec

	-- Sums modifier values by source: character base, passive or travel node, equipped slot, or other.
	local function grouped(env, modType, names, runes)
		local slots = {}
		for slotName, item in pairs(env.player.itemList) do
			if item.modSource then slots[item.modSource] = slotName end
		end
		local rows, bySource = list(), {}
		for _, name in ipairs(names) do
			for _, entry in ipairs(env.player.modDB:Tabulate(modType, nil, name)) do
				local source = entry.mod.source or "Unknown"
				local row = bySource[source]
				if not row then
					row = { source = source, value = 0 }
					local kind, rest = source:match("^(%a+):(.*)$")
					local slot = slots[source]
					if source == "Base" then
						row.kind = "base"
					elseif kind == "Tree" then
						local node = spec.nodes[tonumber(rest)]
						row.kind = node and node.isAttribute and "travel" or "passive"
						row.node, row.name = rest, node and node.dn
						if node and (node.allocMode or 0) ~= 0 then row.weaponSet = node.allocMode end
					elseif kind == "Item" and slot then
						row.kind, row.slot, row.name = "item", slot, env.player.itemList[slot].name
						if slot:match("^Weapon %d$") then row.weaponSet = env.weaponSet end
						local value = 0
						for _, modLine in ipairs(runes and env.player.itemList[slot].runeModLines or {}) do
							for _, mod in ipairs(modLine.extra and {} or modLine.modList or {}) do
								for _, wanted in ipairs(names) do
									if mod.name == wanted and mod.type == modType and type(mod.value) == "number" then value = value + mod.value end
								end
							end
						end
						if value ~= 0 then row.runes = value end
					else
						row.kind = "other"
					end
					bySource[source] = row
					rows[#rows + 1] = row
				end
				row.value = row.value + entry.value
			end
		end
		return rows
	end

	local function requirements(env, attr, multipliers)
		local rows, binding = list(), env.player.output["Req" .. attr .. "Item"]
		for _, source in ipairs(env.requirementsTable) do
			local base = source[attr]
			if base and base > 0 then
				local row = { kind = source.source, base = base, multiplier = 1 }
				if source.source == "Item" then
					local weapon = source.sourceItem.base.weapon
					row.multiplier = weapon and multipliers.weapon or multipliers.item
					row.name, row.slot = source.sourceItem.name, source.sourceSlot
					if weapon or (source.sourceSlot or ""):match("^Weapon") then row.weaponSet = env.weaponSet end
				elseif source.source == "Gem" then
					row.multiplier, row.name = multipliers.gem, source.sourceGem.nameSpec
				end
				row.value = math.floor(base * row.multiplier)
				row.binding = source == binding
				rows[#rows + 1] = row
			end
		end
		return rows
	end

	local function describe(entry, result)
		local env, output, modDB = result.env, result.output, result.env.player.modDB
		local names = { "GlobalAttributeRequirements", "GlobalItemAttributeRequirements", "GlobalWeaponAttributeRequirements", "GlobalGemAttributeRequirements" }
		local multipliers = {
			item = calcLib.mod(modDB, nil, names[1], names[2]),
			weapon = calcLib.mod(modDB, nil, names[1], names[2], names[3]),
			gem = calcLib.mod(modDB, nil, names[1], names[4]),
			sources = list(),
		}
		for _, modType in ipairs({ "INC", "MORE" }) do
			for _, row in ipairs(grouped(env, modType, names)) do
				row.type = modType
				multipliers.sources[#multipliers.sources + 1] = row
			end
		end
		local attributes = list()
		for _, attr in ipairs(ORDER) do
			attributes[#attributes + 1] = {
				attribute = attr,
				have = output[attr] or 0,
				required = output["Req" .. attr] or 0,
				multiplier = calcLib.mod(modDB, nil, attr),
				sources = grouped(env, "BASE", { attr }, true),
				requirements = requirements(env, attr, multipliers),
			}
		end
		local resistances = list()
		for _, element in ipairs({ "Fire", "Cold", "Lightning", "Chaos" }) do
			resistances[#resistances + 1] = {
				resistance = element,
				value = output[element .. "Resist"],
				total = output[element .. "ResistTotal"],
				missing = output["Missing" .. element .. "Resist"],
				sources = grouped(env, "BASE", element == "Chaos" and { "ChaosResist" } or { element .. "Resist", "ElementalResist" }, true),
			}
		end
		return { weaponSet = entry.weaponSet, skill = result.skill, attributes = attributes, requirementMultipliers = multipliers, resistances = resistances }
	end

	local sets, usable = list(), {}
	for index, entry in ipairs(request.sets) do
		local result, err = calculate(build, loaded, entry.weaponSet, entry.skill)
		sets[index] = result and describe(entry, result) or { weaponSet = entry.weaponSet, error = err }
		if result then usable[#usable + 1] = entry end
	end

	-- Attribute margins (have minus required) on each set PoB could calculate, from a fresh calculation.
	local function measure()
		local margins = {}
		for index, entry in ipairs(usable) do
			local result, err = calculate(build, loaded, entry.weaponSet, entry.skill)
			if not result then return nil, err end
			local stats = {}
			for _, key in ipairs(KEYS) do stats[key] = result.output[key] or 0 end
			margins[index] = { weaponSet = entry.weaponSet, modDB = result.env.player.modDB, stats = stats }
			for _, attr in ipairs(ORDER) do margins[index][attr] = stats[attr] - stats["Req" .. attr] end
		end
		return margins
	end
	local function short(margins)
		for _, margin in ipairs(margins) do
			for _, attr in ipairs(ORDER) do
				if margin[attr] < 0 then return true end
			end
		end
		return false
	end

	if #usable == 0 then return { sets = sets, note = "PoB could not calculate any weapon set." } end
	local before, err = measure()
	if not before then return { sets = sets, note = err } end
	-- Never speak for a weapon set that PoB could not calculate.
	local failed = {}
	for _, entry in ipairs(sets) do
		if entry.error then failed[#failed + 1] = tostring(entry.weaponSet) end
	end
	local unchecked = #failed > 0 and ("PoB could not calculate weapon set " .. table.concat(failed, ", ") .. ", so it is not checked.") or nil
	local function with(text) return unchecked and (text .. " " .. unchecked) or text end
	if not short(before) then
		return { sets = sets, note = with((unchecked and "Each calculated weapon set" or "Every weapon set") .. " meets its attribute requirements.") }
	end

	local candidates = {}
	for id, node in pairs(spec.allocNodes) do
		local attr = node.isAttribute and SHORT[node.dn]
		if attr then
			candidates[#candidates + 1] = { id = id, node = node, from = attr, base = node.modList:Sum("BASE", nil, attr) }
		end
	end
	table.sort(candidates, function(a, b) return a.id < b.id end)

	local saved, chosen, plan = {}, {}, list()
	local function switch(candidate, attr)
		local id = candidate.id
		if saved[id] == nil then saved[id] = spec.hashOverrides[id] or false end
		spec:SwitchAttributeNode(id, spec:GetAttributeIndexForNodeId(id, NAMES[attr]))
		spec:ReplaceNode(candidate.node, spec.hashOverrides[id])
		wipeGlobalCache()
	end
	local function restore()
		for id, override in pairs(saved) do
			spec.hashOverrides[id] = override or nil
			spec:ReplaceNode(spec.nodes[id], override or spec.tree.nodes[id])
		end
		wipeGlobalCache()
	end
	local function affects(candidate, weaponSet)
		local mode = candidate.node.allocMode or 0
		return mode == 0 or mode == weaponSet
	end

	-- Plan with each node's estimated value, then let PoB check. Every travel node grants the same amount, so taking
	-- the most needed attribute from the attribute with the most to spare gives the fewest changes.
	local margins = before
	for _ = 1, 3 do
		if not short(margins) then break end
		local estimate = {}
		for index, margin in ipairs(margins) do
			estimate[index] = {}
			for _, attr in ipairs(ORDER) do estimate[index][attr] = margin[attr] end
		end
		local function value(index, candidate, attr)
			return candidate.base * calcLib.mod(margins[index].modDB, nil, attr)
		end
		local function shortest()
			for index in ipairs(margins) do
				for _, attr in ipairs(ORDER) do
					if estimate[index][attr] < 0 then return index, attr end
				end
			end
		end
		local index, wanted = shortest()
		while index do
			local best, bestSpare
			for _, candidate in ipairs(candidates) do
				if not chosen[candidate.id] and candidate.from ~= wanted and affects(candidate, margins[index].weaponSet)
					and spec:IsUnlockedAttributeForNodeId(candidate.id, NAMES[wanted]) then
					local spare = math.huge
					for other, margin in ipairs(margins) do
						if affects(candidate, margin.weaponSet) then
							spare = math.min(spare, estimate[other][candidate.from] - value(other, candidate, candidate.from))
						end
					end
					-- Prefer nodes on every set, then the attribute with the most to spare.
					local score = spare + ((candidate.node.allocMode or 0) == 0 and 1e6 or 0)
					if spare >= 0 and (not best or score > bestSpare) then best, bestSpare = candidate, score end
				end
			end
			if not best then break end
			switch(best, wanted)
			chosen[best.id] = true
			plan[#plan + 1] = { node = tostring(best.id), from = NAMES[best.from], to = NAMES[wanted] }
			for other, margin in ipairs(margins) do
				if affects(best, margin.weaponSet) then
					estimate[other][best.from] = estimate[other][best.from] - value(other, best, best.from)
					estimate[other][wanted] = estimate[other][wanted] + value(other, best, wanted)
				end
			end
			index, wanted = shortest()
		end
		local measured, failure = measure()
		if not measured then
			restore()
			return { sets = sets, note = failure }
		end
		margins = measured
		if index then break end
	end
	restore()
	if short(margins) then
		return { sets = sets, note = with("No set of attribute travel-node changes meets every requirement on every weapon set.") }
	end
	local verified = list()
	for index, margin in ipairs(margins) do
		verified[index] = { weaponSet = margin.weaponSet, before = before[index].stats, after = margin.stats }
	end
	return { sets = sets, note = unchecked, suggestion = { changes = plan, sets = verified } }
end
