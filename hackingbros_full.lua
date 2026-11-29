-- Hacking Bros: loader + modules (Discord button/splash removed)
local LOADER_URL = "https://raw.githubusercontent.com/ummarxfarooq/mystrix-hub/refs/heads/main/loader"

-- block clipboard copies (stops any auto-copy of the Discord link)
if setclipboard then setclipboard = function() end end
if toclipboard then toclipboard = function() end end

-- ============ YOUR LOADER ============
local function runLoader()
	local ok, err = pcall(function()
		loadstring(game:HttpGet(LOADER_URL))()
	end)
	if not ok then
		warn("[HackingBros] loader failed: " .. tostring(err))
	end
end
runLoader()

-- remove any Discord button the loader creates
local function killDiscordButton()
	local pg = game:GetService("Players").LocalPlayer:WaitForChild("PlayerGui")
	for _, g in ipairs(pg:GetChildren()) do
		if g:IsA("ScreenGui") and g.Name ~= "Modules" then
			for _, d in ipairs(g:GetDescendants()) do
				if (d:IsA("TextLabel") or d:IsA("TextButton")) then
					local t = d.Text:lower()
					if t:find("discord") or t:find("join dc") then g:Destroy() break end
				end
			end
		end
	end
end
task.delay(3, killDiscordButton)
task.spawn(function() while task.wait(2) do killDiscordButton() end end)

-- ============ MODULES ============
-- Module framework: each module = one add{} block. Toggle on/off in the panel; number box edits value.
local Players    = game:GetService("Players")
local RunService = game:GetService("RunService")
local UIS        = game:GetService("UserInputService")
local player     = Players.LocalPlayer

local function hum()  local c = player.Character return c and c:FindFirstChildOfClass("Humanoid") end
local function root() local c = player.Character return c and c:FindFirstChild("HumanoidRootPart") end

local modules = {}
local function add(def) def.on = false; table.insert(modules, def) end

-- ============ CONFIG (saved to <executor workspace>/HackingBros/config.json) ============
local HttpService = game:GetService("HttpService")
local CONFIG_DIR, CONFIG_FILE = "HackingBros", "HackingBros/config.json"
local config = { modules = {}, pos = { 20, 120 }, accent = { 220, 55, 55 }, title = "MODULES" }
local frame -- set when the panel is built

local function loadConfig()
	if not (isfile and readfile and isfile(CONFIG_FILE)) then return end
	local ok, data = pcall(function() return HttpService:JSONDecode(readfile(CONFIG_FILE)) end)
	if ok and type(data) == "table" then
		for k, v in pairs(data) do config[k] = v end
	end
end

local function saveConfig()
	if not (writefile and makefolder) then return end
	pcall(function()
		if isfolder and not isfolder(CONFIG_DIR) then makefolder(CONFIG_DIR) end
		config.modules = {}
		for _, m in ipairs(modules) do config.modules[m.name] = { on = m.on, value = m.value } end
		if frame then config.pos = { frame.Position.X.Offset, frame.Position.Y.Offset } end
		writefile(CONFIG_FILE, HttpService:JSONEncode(config))
	end)
end
loadConfig()
local accent = Color3.fromRGB(config.accent[1], config.accent[2], config.accent[3])

-- ============ MODULES (copy a block to add more) ============
add{ name = "Speed", value = 50, default = 50,
	enable = function(m)
		m.conn = RunService.Heartbeat:Connect(function()
			local h = hum(); if h then h.WalkSpeed = m.value end
		end)
	end,
	disable = function(m)
		if m.conn then m.conn:Disconnect() end
		local h = hum(); if h then h.WalkSpeed = 16 end
	end }

add{ name = "Jump Power", value = 100, default = 100,
	enable = function(m)
		m.conn = RunService.Heartbeat:Connect(function()
			local h = hum(); if h then h.UseJumpPower = true; h.JumpPower = m.value end
		end)
	end,
	disable = function(m)
		if m.conn then m.conn:Disconnect() end
		local h = hum(); if h then h.JumpPower = 50 end
	end }

add{ name = "Infinite Jump",
	enable  = function(m)
		m.conn = UIS.JumpRequest:Connect(function()
			local h = hum(); if h then h:ChangeState(Enum.HumanoidStateType.Jumping) end
		end)
	end,
	disable = function(m) if m.conn then m.conn:Disconnect() end end }

add{ name = "Noclip",
	enable = function(m)
		m.conn = RunService.Stepped:Connect(function()
			local c = player.Character; if not c then return end
			for _, p in ipairs(c:GetDescendants()) do
				if p:IsA("BasePart") then p.CanCollide = false end
			end
		end)
	end,
	disable = function(m) if m.conn then m.conn:Disconnect() end end }

add{ name = "Fly", value = 60, default = 60,
	enable = function(m)
		local r = root(); if not r then return end
		m.bv = Instance.new("BodyVelocity"); m.bv.MaxForce = Vector3.one * 1e9; m.bv.Parent = r
		m.bg = Instance.new("BodyGyro");     m.bg.MaxTorque = Vector3.one * 1e9; m.bg.P = 1e4; m.bg.Parent = r
		m.conn = RunService.RenderStepped:Connect(function()
			local h = hum(); if not h then return end
			local up = (UIS:IsKeyDown(Enum.KeyCode.Space) and 1 or 0) - (UIS:IsKeyDown(Enum.KeyCode.LeftShift) and 1 or 0)
			m.bv.Velocity = h.MoveDirection * m.value + Vector3.new(0, up * m.value, 0)
			m.bg.CFrame = workspace.CurrentCamera.CFrame
		end)
	end,
	disable = function(m)
		if m.conn then m.conn:Disconnect() end
		if m.bv then m.bv:Destroy() end
		if m.bg then m.bg:Destroy() end
	end }
-- ============================================================

-- ============ PANEL ============
local parent = (gethui and gethui()) or player:WaitForChild("PlayerGui")
local gui = Instance.new("ScreenGui"); gui.Name = "Modules"; gui.ResetOnSpawn = false; gui.Parent = parent

frame = Instance.new("Frame")
frame.Size = UDim2.fromOffset(240, 40 + #modules * 38)
frame.Position = UDim2.fromOffset(config.pos[1], config.pos[2])
frame.BackgroundColor3 = Color3.fromRGB(10, 8, 8)
frame.Active = true; frame.Draggable = true
frame.Parent = gui
Instance.new("UICorner", frame).CornerRadius = UDim.new(0, 10)

local title = Instance.new("TextLabel")
title.Size = UDim2.new(1, 0, 0, 34); title.BackgroundTransparency = 1
title.Text = tostring(config.title); title.Font = Enum.Font.GothamBold; title.TextSize = 14
title.TextColor3 = accent; title.Parent = frame

for i, m in ipairs(modules) do
	local y = 36 + (i - 1) * 38
	local btn = Instance.new("TextButton")
	btn.Size = UDim2.fromOffset(m.value and 140 or 220, 30)
	btn.Position = UDim2.fromOffset(10, y)
	btn.BackgroundColor3 = Color3.fromRGB(24, 10, 10)
	btn.Font = Enum.Font.Gotham; btn.TextSize = 13
	btn.TextColor3 = Color3.fromRGB(245, 235, 235)
	btn.Text = m.name .. ": OFF"; btn.AutoButtonColor = false; btn.Parent = frame
	Instance.new("UICorner", btn).CornerRadius = UDim.new(0, 6)

	function m.set(on)
		m.on = on
		btn.Text = m.name .. (on and ": ON" or ": OFF")
		btn.BackgroundColor3 = on and accent or Color3.fromRGB(24, 10, 10)
		local ok, err = pcall(on and m.enable or m.disable, m)
		if not ok then warn("[" .. m.name .. "] " .. tostring(err)) end
		saveConfig()
	end
	btn.Activated:Connect(function() m.set(not m.on) end)

	if m.value then
		local box = Instance.new("TextBox")
		box.Size = UDim2.fromOffset(70, 30); box.Position = UDim2.fromOffset(160, y)
		box.BackgroundColor3 = Color3.fromRGB(24, 10, 10)
		box.Font = Enum.Font.Code; box.TextSize = 13
		box.TextColor3 = Color3.fromRGB(245, 235, 235)
		local saved = config.modules[m.name]
		if saved and tonumber(saved.value) then m.value = tonumber(saved.value) end
		box.Text = tostring(m.value); box.Parent = frame
		Instance.new("UICorner", box).CornerRadius = UDim.new(0, 6)
		box.FocusLost:Connect(function()
			m.value = tonumber(box.Text) or m.default
			box.Text = tostring(m.value)
			saveConfig()
		end)
	end
end

-- restore saved on/off states, and save panel position after dragging
for _, m in ipairs(modules) do
	local saved = config.modules[m.name]
	if saved and saved.on then m.set(true) end
end
frame.InputEnded:Connect(saveConfig)

-- keep modules working after respawn
player.CharacterAdded:Connect(function()
	task.wait(1)
	for _, m in ipairs(modules) do
		if m.on then pcall(m.disable, m); pcall(m.enable, m) end
	end
end)
