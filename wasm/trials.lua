-- Tries copied items in one slot on each requested weapon set, in the loaded build. A control run with the slot empty
-- proves that PoB used each item. The first set is the item's own set and the only one with a control run.
local calculate = dofile("/bridge/calculate.lua")

local function same(a, b)
	for _, pair in ipairs({ { a, b }, { b, a } }) do
		for key, value in pairs(pair[1]) do
			if type(value) == "number" and value == value and pair[2][key] ~= value then return false end
		end
	end
	return true
end

return function(build, request, list, loaded)
	local tab = build.itemsTab
	local set = tab.activeItemSet
	local fullDPS = (build.calcsTab.mainOutput.FullDPS or 0) > 0
	local original = {}
	local function keep(name)
		assert(tab.slots[name] and set[name], "Unknown equipment slot " .. tostring(name) .. ".")
		original[name] = tab.slots[name].selItemId or 0
	end
	keep(request.slot)
	for _, candidate in ipairs(request.items) do
		for _, name in ipairs(candidate.clear or {}) do keep(name) end
	end

	local function pick(output)
		local stats = {}
		for _, key in ipairs(request.stats) do
			local value = output[key]
			if type(value) == "number" and value == value and math.abs(value) < math.huge then stats[key] = value end
		end
		return stats
	end
	local function run(entry)
		local result, err = calculate(build, loaded, entry.weaponSet, entry.skill, fullDPS)
		if not result then return { weaponSet = entry.weaponSet, error = err } end
		return { weaponSet = entry.weaponSet, skill = result.skill, stats = pick(result.output) }, result.output
	end
	-- The calculator reads selected IDs from the slot controls and the weapon rules read the active set.
	local function equip(swaps)
		for name, id in pairs(swaps) do
			tab.slots[name].selItemId = id
			set[name].selItemId = id
		end
	end
	local function runAll(swaps)
		equip(swaps)
		local sets, main = list(), nil
		for index, entry in ipairs(request.sets) do
			local result, output = run(entry)
			sets[index] = result
			if index == 1 then main = output end
		end
		equip(original)
		return sets, main
	end

	local baseline, baseOutput = runAll({})
	local items = list()
	for index, candidate in ipairs(request.items) do
		local unsupported = list()
		local ok, item = pcall(function() return new("Item"):Item(candidate.text) end)
		if ok and item and item.base then
			for _, lines in ipairs({ item.enchantModLines, item.runeModLines, item.implicitModLines, item.explicitModLines }) do
				for _, modLine in ipairs(lines or {}) do
					if modLine.extra then unsupported[#unsupported + 1] = modLine.line end
				end
			end
		end
		if not (ok and item and item.base) then
			items[index] = { error = "PoB does not recognise this item or its base.", verified = false, unsupported = unsupported }
		elseif not tab:IsItemValidForSlot(item, request.slot) then
			items[index] = { error = "PoB cannot equip this item in " .. request.slot .. ".", verified = false, unsupported = unsupported }
		else
			local id = -index
			tab.items[id] = item
			local cleared = {}
			for _, name in ipairs(candidate.clear or {}) do cleared[name] = 0 end
			local swaps = { [request.slot] = id }
			for name in pairs(cleared) do swaps[name] = 0 end
			local sets, output = runAll(swaps)
			local empty = baseOutput
			if original[request.slot] ~= 0 or next(cleared) then
				cleared[request.slot] = 0
				equip(cleared)
				local result = calculate(build, loaded, request.sets[1].weaponSet, request.sets[1].skill, fullDPS)
				equip(original)
				empty = result and result.output
			end
			tab.items[id] = nil
			items[index] = { sets = sets, verified = not not (output and empty and not same(output, empty)), unsupported = unsupported }
		end
	end
	return { baseline = baseline, items = items }
end
