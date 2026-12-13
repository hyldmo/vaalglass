-- Reclaim temporary module data before the next large allocation.
local originalLoadfile = loadfile
local collectBefore = {
	["Classes/Control.lua"] = true,
	["Modules/CalcBreakdown.lua"] = true,
	["Modules/ItemTools.lua"] = true,
	["Data/ModCache.lua"] = true,
	["Modules/BuildDisplayStats.lua"] = true,
	["Classes/ItemsTab.lua"] = true,
}
function loadfile(name, ...)
	if collectBefore[name] then collectgarbage("collect") end
	return originalLoadfile(name, ...)
end
