-- Run PoB's own modifier probes. Capture the query before any trade network step.
-- Named stats resolve against PoB's copy of the trade site's stat list, before the slow probes start.

-- Lower case with numbers as #, so "+2 to Level of all Melee Skills" reads like "# to Level of all Melee Skills".
local function normal(text)
	return (text:lower():gsub("%d+%.?%d*", "#"):gsub("[^%w#%%]+", " "):gsub("^ ", ""):gsub(" $", ""))
end

local function describe(found, limit)
	local parts = { }
	for i = 1, math.min(#found, limit) do
		parts[i] = string.format("%s: %s (%s)", found[i].type, found[i].text, found[i].id)
	end
	return table.concat(parts, "; ")
end

local function lookup(entries, byId, spec)
	local name = tostring(spec.name)
	if name:match("^[%w_]+%.[%w_]+$") then
		return byId[name], string.format("Unknown trade stat id '%s'.", name)
	end
	local kind, query = spec.type or "explicit", normal(name)
	local wanted = { }
	for word in query:gmatch("%S+") do
		if word ~= "#" and word ~= "#%" then wanted[#wanted + 1] = word end
	end
	local exact, partial = { }, { }
	for _, entry in ipairs(entries) do
		if entry.type == kind then
			local all = true
			for _, word in ipairs(wanted) do all = all and entry.words[word] end
			if entry.normal == query then exact[#exact + 1] = entry
			elseif all then partial[#partial + 1] = entry end
		end
	end
	local found = #exact > 0 and exact or partial
	table.sort(found, function(a, b) return #a.text < #b.text or #a.text == #b.text and a.id < b.id end)
	if #found == 1 then return found[1] end
	if #found > 1 then
		return nil, string.format("Trade stat '%s' (%s) matches %d stats: %s.", name, kind, #found, describe(found, 8))
	end
	-- Nothing of this type contains every word. Suggest the stats of any type that share the most words.
	local scored = { }
	for _, entry in ipairs(entries) do
		local score = 0
		for _, word in ipairs(wanted) do score = score + (entry.words[word] and 1 or 0) end
		if score > 0 then scored[#scored + 1] = { entry = entry, score = score + (entry.type == kind and 0.5 or 0) } end
	end
	table.sort(scored, function(a, b)
		if a.score ~= b.score then return a.score > b.score end
		return #a.entry.text < #b.entry.text or #a.entry.text == #b.entry.text and a.entry.id < b.entry.id
	end)
	local nearest = { }
	for i = 1, math.min(#scored, 5) do nearest[i] = scored[i].entry end
	return nil, string.format("Unknown trade stat '%s' (%s).%s", name, kind, #nearest > 0 and " Nearest: " .. describe(nearest, 5) .. "." or "")
end

return function(build, request, list)
	local entries, byId = { }, { }
	for _, category in ipairs(require("Data.TradeSiteStats")) do
		for _, entry in ipairs(category.entries) do
			local record = { id = entry.id, text = entry.text, type = category.id, normal = normal(entry.text), words = { } }
			for word in record.normal:gmatch("%S+") do record.words[word] = true end
			entries[#entries + 1] = record
			byId[entry.id] = record
		end
	end
	local stats, problems = list(), { }
	for _, spec in ipairs(request.stats or { }) do
		local entry, problem = lookup(entries, byId, spec)
		if entry then
			stats[#stats + 1] = { id = entry.id, label = entry.text, type = entry.type }
		else
			problems[#problems + 1] = problem
		end
	end
	if #problems > 0 then error(table.concat(problems, " "), 0) end

	if not common.classes.TradeQueryGenerator then LoadModule("Classes/TradeQueryGenerator") end
	local tab = build.itemsTab
	local slot = assert(tab.slots[request.slot], "Unknown equipment slot.")
	assert(not slot.inactive and slot:IsShown(), "Select the weapon set containing this slot.")
	local gen = new("TradeQueryGenerator"):TradeQueryGenerator({itemsTab = tab})
	gen.tradeTypeIndex = 1
	local result
	gen.requesterCallback = function(_, query, message)
		assert(not message, message)
		local weights = list()
		for _, filter in ipairs(query.stats[1].filters) do
			weights[#weights+1] = { id = filter.id, weight = filter.value.weight, label = byId[filter.id] and byId[filter.id].text }
		end
		result = { category = query.filters.type_filters.filters.category.option, minimum = query.stats[1].value.min, weights = weights, stats = stats }
	end
	-- Without corrupted items, PoB skips the modifiers that only corruption adds.
	gen:StartQuery(slot, {maxLevel = build.characterLevel, includeRunes = true, includeMirrored = true, includeCorrupted = request.includeCorrupted ~= false, statWeights = request.statWeights})
	local co = assert(gen.calcContext and gen.calcContext.co, "PoB cannot weight this slot.")
	while coroutine.status(co) ~= "dead" do
		local ok, err = coroutine.resume(co, gen)
		assert(ok, err)
	end
	gen:FinishQuery()
	return assert(result, "No weighted query returned.")
end
