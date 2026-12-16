-- Keep the cheapest way to reach each new high score. Recalculate each surviving combination in PoB.
local function frontier(plans, goal, list)
	table.sort(plans, function(a, b)
		if a.cost ~= b.cost then return a.cost < b.cost end
		return a.stats[goal] > b.stats[goal]
	end)
	local out = list()
	for _, plan in ipairs(plans) do
		if #out == 0 or plan.stats[goal] > out[#out].stats[goal] then
			out[#out+1] = plan
		end
	end
	return out
end

local function parseItem(text)
	local item = new("Item"):Item(text)
	if not item.base or item.rarity ~= "UNIQUE" then return end
	for _, lines in ipairs({ item.implicitModLines, item.explicitModLines }) do
		for _, line in ipairs(lines) do
			if line.extra then return end
		end
	end
	return item
end

return function(build, search, list)
	local tab = build.itemsTab
	local set = tab.activeItemSet
	local calc, base = build.calcsTab:GetMiscCalculator()
	local goal = search.goal
	local group = build.skillsTab.socketGroupList[build.mainSocketGroup]
	local slots, original, offhand = {}, {}
	for _, slot in ipairs(tab.orderedSlots) do
		local name = slot.slotName
		if not slot.nodeId and not slot.parentSlot and not slot.inactive and slot:IsShown() and set[name] then
			if name:match("^Weapon 2") then offhand = name end
			if not (group and group.sourceItem and group.slot == name) then
				slots[#slots+1] = name
				original[name] = slot.selItemId or 0
			end
		end
	end

	local tested, skipped = 0, 0
	local items = {}
	for index, quote in ipairs(search.items) do
		if quote.price <= search.budget then
			local ok, item = pcall(parseItem, quote.text)
			if not ok or not item then
				skipped = skipped + 1
			elseif (item.requirements.level or 0) <= build.characterLevel then
				items[#items+1] = index
				tab.items[-index] = item
			end
		end
	end

	local function eligible(output)
		local score = output[goal]
		if not score or not (score > (base[goal] or 0) and score < math.huge) then return false end
		if (base.CombinedDPS or 0) > 0 and (output.CombinedDPS or 0) <= 0 then return false end
		if search.keepLife and output.Life < base.Life then return false end
		if search.noLifeCost and (output.LifeCost or 0) > 0 then return false end
		-- A shortfall the current build already has is not the swap's fault.
		if (output.SpiritUnreserved or 0) < math.min(0, base.SpiritUnreserved or 0) then return false end
		for _, attr in ipairs({"Str", "Dex", "Int"}) do
			local short = (output["Req"..attr] or 0) - output[attr]
			if short > 0 and short > (base["Req"..attr] or 0) - base[attr] then return false end
		end
		if search.keepResists then
			for _, attr in ipairs({"FireResist", "ColdResist", "LightningResist", "ChaosResist"}) do
				if output[attr] < base[attr] then return false end
			end
		end
		return true
	end

	local function evaluate()
		local second = offhand and tab.items[set[offhand].selItemId]
		if second and not tab:IsItemValidForSlot(second, offhand) then return end
		tested = tested + 1
		local output = calc({}, goal == "FullDPS")
		if not eligible(output) then return end
		local stats = {}
		for _, key in ipairs({goal, "CombinedDPS", "TotalEHP", "Life", "EnergyShield", "ManaCost", "LifeCost", "SpiritUnreserved", "FireResist", "ColdResist", "LightningResist", "ChaosResist"}) do
			local value = output[key] or 0
			if math.abs(value) < math.huge then stats[key] = value end
		end
		return stats
	end

	-- The calculator reads selected IDs from the slot controls and the weapon rules read the active set.
	local function equip(swaps, restore)
		for name, id in pairs(swaps) do
			local selected = restore and original[name] or -(id+1)
			tab.slots[name].selItemId = selected
			set[name].selItemId = selected
		end
	end
	local function tryPlan(swaps, cost)
		equip(swaps, false)
		local ok, stats = pcall(evaluate)
		equip(swaps, true)
		if not ok then
			skipped = skipped + 1
		elseif stats then
			return { cost = cost, swaps = swaps, stats = stats }
		end
	end

	local singles, plans = list(), list()
	for _, name in ipairs(slots) do
		local current = tab.items[original[name]]
		local choices = {}
		for _, index in ipairs(items) do
			local item = tab.items[-index]
			if (not current or current.name ~= item.name) and tab:IsItemValidForSlot(item, name) then
				local single = tryPlan({[name] = index-1}, search.items[index].price)
				if single then
					choices[#choices+1] = single
					singles[#singles+1] = single
				end
			end
		end
		if search.combine and #choices > 0 then
			-- shortcut: prune dominated single swaps and partial sets, revisit for items with joint-only effects.
			local nextPlans = {}
			for _, plan in ipairs(plans) do nextPlans[#nextPlans+1] = plan end
			for _, choice in ipairs(frontier(choices, goal, list)) do
				nextPlans[#nextPlans+1] = choice
				for _, plan in ipairs(plans) do
					local cost = plan.cost + choice.cost
					if cost <= search.budget then
						local swaps = { [name] = choice.swaps[name] }
						for slot, id in pairs(plan.swaps) do swaps[slot] = id end
						local combined = tryPlan(swaps, cost)
						if combined then nextPlans[#nextPlans+1] = combined end
					end
				end
			end
			plans = frontier(nextPlans, goal, list)
		end
	end
	return { singles = frontier(singles, goal, list), plans = plans, tested = tested, skipped = skipped }
end
