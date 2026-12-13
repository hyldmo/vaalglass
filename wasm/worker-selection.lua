-- Modify only PoB's parsed calculation copy. Keep references from all sets and sockets.
local referenced = {}
local function scan(node)
	if type(node) ~= "table" then return end
	local id = node.attrib and tonumber(node.attrib.itemId)
	if id then referenced[id] = true end
	for _, child in ipairs(node) do scan(child) end
end
scan(dbXML[1])
for _, section in ipairs(dbXML[1]) do
	if type(section) == "table" and section.elem == "Tree" and section.attrib then
		local index = tonumber(section.attrib.activeSpec) or 1
		local specs = {}
		for _, entry in ipairs(section) do
			if entry.elem == "Spec" then table.insert(specs, entry) end
		end
		if specs[index] then
			for i = #section, 1, -1 do
				if section[i].elem == "Spec" and section[i] ~= specs[index] then table.remove(section, i) end
			end
			section.attrib.activeSpec = "1"
		end
	elseif type(section) == "table" and section.elem == "Items" then
		for i = #section, 1, -1 do
			local entry = section[i]
			local id = entry.elem == "Item" and entry.attrib and tonumber(entry.attrib.id)
			if id and not referenced[id] then table.remove(section, i) end
		end
	end
end
