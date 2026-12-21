-- Calculates the loaded build on one weapon set with one skill group, numbered as saved, like calc.lua's main pass.
-- Item, slot and tree changes made before the call take effect. The build's selected set and skill stay unchanged.
return function(build, loaded, weaponSet, number, fullDPS)
	local itemSet, calcs, groups = build.itemsTab.activeItemSet, build.calcsTab.calcs, build.skillsTab.socketGroupList
	local savedSet, savedGroup = itemSet.weaponSet, build.mainSocketGroup
	local available = build.itemsTab:GetWeaponSetCount(build.calcsTab.mainEnv.player.modDB)
	if weaponSet > available then
		return nil, string.format("Weapon set %d is not available. The build has %d weapon sets.", weaponSet, available)
	end
	local wanted = number and loaded[number]
	if number and not wanted then return nil, string.format("Skill group %d does not exist.", number) end
	local found = not wanted
	for index, group in ipairs(groups) do
		if group == wanted then build.mainSocketGroup, found = index, true end
	end
	if not found then return nil, string.format("PoB removed skill group %d while loading the build.", number) end
	itemSet.weaponSet = weaponSet
	local ok, env = pcall(calcs.initEnv, build, "CALCULATOR", {})
	local err = not ok and env
	if ok then ok, err = pcall(calcs.perform, env) end
	if ok and fullDPS then
		local done, full = pcall(calcs.calcFullDPS, build, "CALCULATOR", {}, {})
		if done then env.player.output.FullDPS = full.combinedDPS else ok, err = false, full end
	end
	itemSet.weaponSet, build.mainSocketGroup = savedSet, savedGroup
	if not ok then return nil, "PoB failed: " .. tostring(err) end
	if env.weaponSet ~= weaponSet then
		return nil, string.format("PoB used weapon set %d instead of %d.", env.weaponSet, weaponSet)
	end
	local skill = env.player.mainSkill
	if wanted and not (skill and skill.socketGroup == wanted) then
		return nil, string.format("PoB cannot calculate skill group %d on weapon set %d.", number, weaponSet)
	end
	return { env = env, output = env.player.output, skill = skill and skill.activeEffect and skill.activeEffect.grantedEffect.name or "None" }
end
