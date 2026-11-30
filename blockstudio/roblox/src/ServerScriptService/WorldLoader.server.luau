--!strict
-- BlockStudio world loader. Runs once when a server starts: reads the world published by the
-- BlockStudio Worker from a DataStore and builds it under the matching services.
--
-- DataStore "BlockStudioWorlds" (change DATASTORE_NAME to match the Worker):
--   key "<worldId>"               -> manifest { format, version, worldId, publishVersion, chunkCount, instanceCount }
--   key "<worldId>/<version>/<n>" -> { i = { instance, ... } }
-- Set the attribute "WorldId" on this script (default "world1").
-- Game scripts wait for workspace:GetAttribute("BlockStudioLoaded") == true, or listen on
-- ServerStorage.BlockStudioWorldLoaded (BindableEvent).

local DataStoreService = game:GetService("DataStoreService")
local ServerStorage = game:GetService("ServerStorage")

local DATASTORE_NAME = "BlockStudioWorlds"
local WORLD_ID: string = script:GetAttribute("WorldId") or "world1"
local MAX_RETRIES = 5

local loadedEvent = Instance.new("BindableEvent")
loadedEvent.Name = "BlockStudioWorldLoaded"
loadedEvent.Parent = ServerStorage

local store = DataStoreService:GetDataStore(DATASTORE_NAME)

local function getWithRetry(key: string): any
	for attempt = 1, MAX_RETRIES do
		local ok, result = pcall(function()
			return store:GetAsync(key)
		end)
		if ok then
			return result
		end
		warn(("[BlockStudio] GetAsync(%s) failed (attempt %d): %s"):format(key, attempt, tostring(result)))
		task.wait(2 ^ attempt)
	end
	return nil
end

-- Any service name BlockStudio writes as a parent (Workspace, Lighting, ReplicatedStorage,
-- ServerStorage, StarterPack, ...). Unknown names resolve to nil and fall back to workspace.
local function serviceFor(name: string): Instance?
	if name == "Workspace" then
		return workspace
	end
	local ok, svc = pcall(function()
		return game:GetService(name)
	end)
	return ok and svc or nil
end

local SHAPES = {
	Block = Enum.PartType.Block,
	Ball = Enum.PartType.Ball,
	Cylinder = Enum.PartType.Cylinder,
}

local function v3(t: any, default: Vector3): Vector3
	if type(t) == "table" and #t == 3 then
		return Vector3.new(t[1], t[2], t[3])
	end
	return default
end

local function makeInstance(d: any): Instance?
	local class = d.class
	local inst: Instance
	if class == "Model" or class == "Folder" then
		inst = Instance.new(class)
	elseif class == "Part" or class == "SpawnLocation" then
		local part: BasePart
		if class == "SpawnLocation" then
			part = Instance.new("SpawnLocation")
			;(part :: SpawnLocation).Duration = 0
		elseif d.shape == "Wedge" then
			part = Instance.new("WedgePart")
		elseif d.shape == "CornerWedge" then
			part = Instance.new("CornerWedgePart")
		else
			local p = Instance.new("Part")
			p.Shape = SHAPES[d.shape] or Enum.PartType.Block
			part = p
		end
		part.Size = v3(d.size, Vector3.new(4, 1, 2))
		local o = v3(d.orientation, Vector3.zero)
		-- CFrame.fromOrientation applies Y, X, Z: the same order as BasePart.Orientation and BlockStudio.
		part.CFrame = CFrame.new(v3(d.position, Vector3.zero)) * CFrame.fromOrientation(math.rad(o.X), math.rad(o.Y), math.rad(o.Z))
		if type(d.color) == "string" then
			local ok, c = pcall(Color3.fromHex, d.color)
			if ok then
				part.Color = c
			end
		end
		local okMat, mat = pcall(function()
			return (Enum.Material :: any)[d.material]
		end)
		part.Material = (okMat and mat) or Enum.Material.Plastic
		part.Transparency = tonumber(d.transparency) or 0
		part.Anchored = d.anchored == true
		part.CanCollide = d.canCollide ~= false
		part.Locked = d.locked == true
		part.TopSurface = Enum.SurfaceType.Smooth
		part.BottomSurface = Enum.SurfaceType.Smooth
		inst = part
	else
		warn("[BlockStudio] unknown class " .. tostring(class))
		return nil
	end
	inst.Name = tostring(d.name or class)
	inst:SetAttribute("BlockStudioId", d.id)
	return inst
end

local function load()
	local manifest = getWithRetry(WORLD_ID)
	if type(manifest) ~= "table" or manifest.format ~= "blockstudio.manifest" then
		warn("[BlockStudio] no world published under key " .. WORLD_ID)
		return false
	end
	local byId: { [string]: Instance } = {}
	local count = 0
	-- Build everything detached first, then parent it in one pass.
	local pending: { { inst: Instance, parent: string } } = {}
	for n = 0, manifest.chunkCount - 1 do
		local key = ("%s/%s/%d"):format(WORLD_ID, manifest.publishVersion, n)
		local chunk = getWithRetry(key)
		if type(chunk) ~= "table" or type(chunk.i) ~= "table" then
			warn("[BlockStudio] missing chunk " .. key)
			return false
		end
		for _, d in ipairs(chunk.i) do
			local inst = makeInstance(d)
			if inst then
				byId[d.id] = inst
				table.insert(pending, { inst = inst, parent = d.parent })
				count += 1
			end
		end
	end
	if count ~= manifest.instanceCount then
		warn(("[BlockStudio] instance count mismatch: %d vs %d"):format(count, manifest.instanceCount))
	end
	-- Instances arrive parent-first, so parents always exist by the time children attach.
	for _, item in ipairs(pending) do
		local parent = byId[item.parent]
		if parent then
			item.inst.Parent = parent
		end
	end
	for _, item in ipairs(pending) do
		local service = if byId[item.parent] then nil else serviceFor(item.parent)
		if service then
			item.inst.Parent = service
		elseif not byId[item.parent] then
			item.inst.Parent = workspace
		end
	end
	print(("[BlockStudio] loaded %s v%s: %d instances"):format(WORLD_ID, manifest.publishVersion, count))
	return true
end

local ok = load()
workspace:SetAttribute("BlockStudioLoaded", ok)
loadedEvent:Fire(ok)
