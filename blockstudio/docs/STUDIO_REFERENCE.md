# Studio reference for BlockStudio

This is the spec the editor UI is built against. It records how the desktop studio works, then
how BlockStudio adapts each piece for a touch screen.

**Sources**, marked on each line:
- **[docs]** Roblox Creator Docs, read 2026-11-30: `studio/overview.md` ("Studio interface"),
  `studio/explorer`, `studio/properties`, `studio/toolbox`, `studio/output`,
  `studio/testing-modes`, `parts.md`, `parts/materials.md`, `studio/pivot-tools.md`, and the
  engine reference pages for Part, BasePart, Studio, Workspace and Lighting.
- **[shot]** The owner's screenshots of the current Studio (start page, and the editor with
  Toolbox, Explorer and the mezzanine).
- **[known]** Common Studio behaviour that the docs show only as images. Treat these as best
  knowledge, not as quoted documentation.
- **[gap]** Not documented and not visible in the screenshots. Our choice is stated.

The docs pages `studio/home-tab`, `model-tab`, `test-tab`, `view-tab`, `transform-tools` and
`customization` returned 404, and there is no page on the start page.

---

## 1. Window layout

### Desktop
- The top **mezzanine** holds three areas [docs]:
  - left: the testing controls;
  - centre: the tabs **Home, Model, Avatar, UI, Script, Plugins**, plus a **"+"** button that adds
    a custom tab;
  - right: collaboration, sharing, Assistant, creator notifications and account.
- Under the mezzanine sits the **toolbar** with the active tab's tools [docs].
- Right-clicking an empty part of the toolbar opens these options [docs]:
  - **Manage tabs**: show/hide, reorder, delete custom tabs, and **Center** or **Left** tab
    alignment;
  - **Collapse toolbar**: hides the toolbar but keeps the mezzanine; hovering a tab shows its
    tools temporarily;
  - **Compact toolbar**: smaller icons and labels;
  - **Show labels**: turns the text under tools on or off.
- Windows (Explorer, Properties, Toolbox, Output, Asset Manager, Command Bar) open from the
  **Window** menu, and some also from tab buttons [docs]. Explorer and Properties are visible by
  default [docs].
- Docking [docs]:
  - drag a window's header to move it;
  - a position selector offers **center**, which groups windows as tabs, and side halves;
  - **collapse** pins a window to the edge, where its tab opens it temporarily;
  - dropping a window without picking a selector icon floats it.
- Resizing by dragging the sashes between docked windows: [gap] in the docs, [known] from use.
- In the owner's screenshot [shot]: Toolbox is docked left; Explorer is right, with a
  Properties/Explorer tab strip at the bottom; the 3D view fills the middle; the mezzanine reads
  `Test ▾ ▶ ⏸ ■ 🖥 | Home Avatar UI Script Model Plugins + | Update Collaborate …`.

### BlockStudio (touch)
- **Mezzanine, left:**
  - **FILE** menu: Home, Save, Export, Publish, and a **Window** submenu that toggles Explorer,
    Properties, Toolbox and Output;
  - test-mode dropdown (**Test / Test Here / Run**);
  - ▶ Play, ⏸ Pause/Resume and ■ Stop.
- **Mezzanine, centre:** tabs **Home** and **Model**. Avatar, UI, Script and Plugins are left out
  on purpose: BlockStudio has no avatar editor, GUI editor, scripting or plugins yet, and empty
  tabs would be fake.
- **Mezzanine, right:** Undo, Redo and **Publish**.
- **Toolbar options:** long-press an empty part of the toolbar (the touch version of
  right-click) to get **Collapse toolbar**, **Compact toolbar** and **Show labels**. Phones start
  with the compact toolbar.
- **Default layout in landscape:**
  - Toolbox is docked left (closed by default);
  - Explorer sits above Properties on the right;
  - Output sits under the 3D view (closed by default).
  - Every boundary has a draggable sash: dock widths, the Explorer/Properties split and the
    Output height.
- **Portrait:** the windows share a bottom sheet with tabs. Its top edge is a sash, so the sheet
  height can be dragged.
- Every window header has **×** to close it. Reopen windows from FILE → Window.
- **Floating windows and drag-to-dock** are left out: on a phone screen they would cover the
  scene.

## 2. Explorer

### Desktop [docs unless marked]
- It lists every instance in a tree. The top level is the services, and Workspace holds the 3D
  content.
- Service order in the owner's screenshot [shot]: Workspace, Players, Lighting, MaterialService,
  ReplicatedFirst, ReplicatedStorage, ServerScriptService, ServerStorage, StarterGui,
  StarterPack, StarterPlayer, Teams, SoundService, TextChatService, VoiceChatService.
- Some services, such as VoiceChatService, are hidden by default. Right-click → **Show
  Services…** shows them, and right-click a service → **Hide Service in Explorer** hides it.
- **Expanding and collapsing:**
  - the arrow next to a parent expands or collapses it;
  - **Shift+arrow** expands or collapses the whole nested hierarchy;
  - → and ← expand or collapse the branch and move between parent and child.
- **Selection:**
  - click selects;
  - **Shift-click** selects a range at the same level;
  - Ctrl/⌘-click adds to the selection [known];
  - **Ctrl+A** selects all, or every search match while searching;
  - dragging from an empty area draws a selection box;
  - **Home / End / PageUp / PageDown** navigate the list.
- **Reparent** by dragging items onto the new parent.
- The **context menu** changes with the object type. Documented items: Copy, Duplicate,
  Ungroup (on Models), **Copy as JSON**, **Paste Options → Paste Into At Original Location**,
  **Group As a Folder** (Alt+Ctrl+G), **Hierarchy → Select Children / Select Parent(s)**, Show
  Services…, and Hide Service in Explorer. Rename and Delete are there too [known].
- **Inserting:**
  - **⊕** on the row under the pointer opens Insert Object (Ctrl+I);
  - **⋯** next to the search box has the options **Increment names for new instances** and
    **Expand hierarchy when selecting**.
- **Keyboard:** Duplicate is Ctrl+D; Paste is Ctrl+V and goes to the top of Workspace; **Paste
  Into** is Ctrl+Shift+V and pastes into the selection.
- **Search** (Ctrl+Shift+X):
  - plain text is a case-insensitive substring match on names;
  - `Prop = value` or `==` matches properties, with partial, case-insensitive values, e.g.
    `Material == plas`;
  - `is:Class` matches a class, including subclasses such as `is:BasePart`;
  - `tag:Name` matches tags;
  - ancestry uses `.`, e.g. `workspace.Model`; `*` matches one level and `**` matches all
    descendants;
  - terms separated by a space or `and` are combined with AND; `or` and parentheses are
    supported;
  - quote names that contain spaces.
- **Row look** [known, from the screenshot]: dense rows about 22 px tall, an expand arrow, a
  coloured class icon, then the name. Indentation is about 16 px per level, and the selection is
  highlighted in blue.

### BlockStudio (touch)
- **Rows** are **28 pt** tall with 13 pt text and 14 pt indent per level. The whole row width is
  tappable, and the expand arrow has its own 28 pt wide target. This replaces the earlier 44 pt
  rows, which left large gaps.
- Services shown, in the order of the screenshot: Workspace, Players, Lighting, MaterialService,
  ReplicatedFirst, ReplicatedStorage, ServerScriptService, ServerStorage, StarterGui,
  StarterPack, StarterPlayer, Teams, SoundService, TextChatService. VoiceChatService is hidden,
  as on desktop.
  - Only Workspace contents are rendered and simulated.
  - The other services hold instances, which the Publish loader recreates in the place.
- **Tapping:**
  - tap a row to select it;
  - with **Multi** on in the toolbar, taps add or remove items (the Ctrl-click equivalent);
  - **Shift-range** is the menu item **Select Range To Here**.
- **Long-press** a row to open the **context menu**, the touch version of right-click: Rename,
  Cut, Copy, Paste Into, Duplicate, Delete, Group (as Model), Group As a Folder, Ungroup, Select
  Children, Select Parent(s), Insert Object ▸, Expand All / Collapse All, and Copy as JSON (to
  the Output log).
- **Rename** is inline: the row becomes a text field.
- **Drag to reparent:** long-press, then drag without lifting. The target row is highlighted;
  releasing over it reparents the selection. Cycles are refused.
- **⊕** shows on the selected row and on service rows. It opens **Insert Object** (Part,
  SpawnLocation, Model, Folder), which inserts into that row.
- The **search bar** at the top implements the syntax above: names, `Prop=value`, `is:Class`,
  `.` paths with `*` and `**`, AND (space or `and`) and `or`. Results show the matches with their
  ancestors. `tag:` matches nothing, because BlockStudio has no tags yet.

## 3. Properties

### Desktop
- **[docs]**
  - The header shows the selected object's class and name.
  - Properties are grouped into **sections**, such as Appearance and Transform. A section's arrow
    collapses it, and the collapsed state is remembered per class.
  - **Filter Properties** box (Ctrl+Shift+P): `velo` matches AssemblyLinearVelocity and so on.
  - **Vector3** values can be typed comma-separated in the parent row, or expanded to edit X, Y
    and Z separately.
  - **Tags** and **Attributes** sections have **+** buttons.
- **[known]**
  - Two columns, name and value, with thin row lines.
  - Booleans are checkboxes. Color3 shows a swatch plus `[R, G, B]`. Enums are dropdowns.
  - Part sections in order: Appearance (Color, Material, Reflectance, Transparency…); Data
    (ClassName, Name, Parent…); Behavior (Locked…); Collision (CanCollide, CanTouch…); Part
    (Anchored, Shape…); Transform (Size, Position/CFrame, Orientation, Pivot…).
- **Multi-selection** [gap]: we show a value when all selected parts share it, and leave it blank
  when they differ. Edits apply to all of them.

### BlockStudio
- Header: `Properties - <Class> "<Name>"`, or `<n> items` for a multi-selection.
- **Filter Properties** box at the top.
- Sections, in desktop order, each collapsible:
  - **Appearance:** Color, Material, Transparency;
  - **Data:** ClassName and Parent (read-only), Name;
  - **Behavior:** Locked;
  - **Collision:** CanCollide;
  - **Part:** Anchored, Shape;
  - **Transform:** Size, Position, Orientation.
- Rows are **28 pt** in two columns, about 42% name and 58% value, with hairlines between them.
- How each value is edited:
  - **Bool:** checkbox.
  - **Color:** swatch plus `R, G, B` text. Tapping the swatch opens the colour picker: a palette
    of studio colours plus an RGB field.
  - **Enums** (Material, Shape): show the current value with ▾ and open a list.
  - **Vector3** (Size, Position, Orientation): an editable `x, y, z` text field plus an expand
    arrow that reveals X, Y and Z rows.
  - **Numbers** commit on Done or blur.
- **Not built:** Tags, Attributes and the other Part properties (Reflectance, CanTouch, Massless,
  Pivot). The model doesn't have them yet. No fake rows are shown for them.

## 4. Toolbar tools

### Home tab
- **Desktop:** transform tools, part inserter, colour and material widgets, group and lock tools,
  anchor toggle, Terrain Editor [docs]. The screenshot reads [shot]: Select, Move, Scale, Rotate,
  Transform | snapping (☑ 0.125 studs, ☑ 1°) | Part ▾, Terrain, Character, GUI, Script,
  Import 3D | Material ▾, Color ▾ | Group ▾, Lock ▾, Anchor ▾ | Explorer, Properties, Toolbox,
  Asset Manager.
- **BlockStudio:**
  - Select, Move, Scale, Rotate, and a **World/Local** toggle (Ctrl+L on desktop [docs]);
  - snapping tiles for Move/Scale (studs) and Rotate (°), each with a checkbox;
  - **Part ▾** with Block, Sphere, Wedge, Corner Wedge, Cylinder, in the docs' order;
  - **Material ▾**: a picker with all 43 base materials [docs];
  - **Color ▾**: the picker;
  - **Group ▾**: Group (as Model) or Group as Folder; Ungroup;
  - **Lock ▾**;
  - **Anchor ▾**;
  - Explorer, Properties, Toolbox.
  - Terrain, Character, GUI, Script, Import 3D and Asset Manager are left out: the features don't
    exist yet.

### Split buttons [docs]
- **Color:** the main button applies the current colour to the selection. ▾ opens the picker,
  which has a **"Click object"** option that turns on paint mode: tap parts to colour them.
- **Material:** the main button applies the current material. ▾ opens the picker, with the same
  paint mode.
- **Anchor:** the main button toggles. ▾ offers **"Click object to anchor"**.
- **Lock:** the main button toggles **Locked**, which stops a part being selected in the 3D view.
  ▾ offers **"Click object to lock"** and **"Unlock All"**.
- **Group:** the main button groups as a Model (Ctrl+G). ▾ offers **Group as Folder**
  (Alt+Ctrl+G) and **Ungroup** (Ctrl+U).
- While a paint mode is on, a banner shows in the 3D view with **Done**.

### Model tab
- **Desktop:** transform tools, Pivot and Align, effect and constraint inserters, solid modelling
  [docs].
- **BlockStudio:**
  - transform tools and snapping;
  - Part shapes;
  - **Rotate 90° (Y)** (Ctrl+R) and **Tilt 90° (X)** (Ctrl+T) [docs];
  - Group, Ungroup, Model, Folder;
  - Anchor and **Collisions** (toggles CanCollide on the selection).
  - Pivot, Align, Constraints, Effects and solid modelling are left out: the features don't exist
    yet.

## 5. Transform tools
- **[docs]**
  - Move uses arrows along X, Y and Z. Scale uses handles along X, Y and Z. Rotate uses rings.
  - After a move, a distance indicator shows the value.
  - **Hold Shift** to turn snapping off temporarily.
  - Increments are in studs (Move/Scale) and degrees (Rotate).
  - **World/Local** is Ctrl+L; in Local mode the handles follow the part and an **"L"**
    indicator shows.
- **[known]** Axis colours: X red, Y green, Z blue. The selection box is light blue.
- **BlockStudio:**
  - the same draggers;
  - a **live readout** chip in the 3D view while dragging, e.g. `Move X +4 studs` or
    `Rotate Y 45°`;
  - Local mode moves along the part's own axes and shows an **L** badge;
  - Scale always uses the part's local axes, as on desktop.

## 6. Testing [docs]
- **Desktop modes:**
  - **Test** (F5): avatar at a SpawnLocation, or near (0, 100, 0) if there is none;
  - **Test Here**: avatar in front of the camera;
  - **Run** (F8): no avatar, the simulation runs from the camera position;
  - **Server & Clients**.
- **Desktop controls:** Pause/Resume, Step Forward (1/60 s), **Stop** (Shift+F5, which resets the
  place). Client mode has a blue viewport border.
- **BlockStudio:**
  - Test, Test Here and Run;
  - Pause/Resume and Stop;
  - Stop always resets: physics never changes the saved world;
  - Run has no avatar and no joystick, and the camera orbits freely;
  - Server & Clients, Team Test and Step Forward are left out.

## 7. Toolbox
- **[docs]**
  - Sections: **Creator Store, Inventory, Recent, Creations**.
  - Creator Store categories: Models, Plugins, Audio, Images (decals), Meshes, Videos, Fonts.
  - A search field, and an advanced filter.
  - Click an item, or drag it into the view, to insert it.
- **BlockStudio** (no online store):
  - sections **Basic Parts**, **Models** (prefabs), **Recent** (recently inserted);
  - a search field;
  - tap an item to insert it at the camera's focus point.

## 8. Output [docs]
- **Filters:** message type (Output, Info, Warning, Error), context (Client, Server, Plugin) and
  text.
- **Clear:** Ctrl+K.
- **Display options:** Show Timestamp (HH:MM:SS.SSS), Show Context, Show Source, and others.
- **BlockStudio:**
  - type filter chips: All, Info, Warning, Error;
  - a text filter;
  - **Clear**;
  - a **Timestamps** toggle, using HH:MM:SS.SSS;
  - warnings in amber and errors in red [known].

## 9. 3D view
- **Camera** [docs]: WASD and QE fly, right-drag looks around, the wheel zooms, F focuses, and
  middle-drag pans.
- **Touch equivalent:**
  - one finger orbits;
  - two fingers pinch to zoom and pan;
  - **Focus** is in the toolbar, as on desktop.
- **Defaults:**
  - new parts are Plastic [docs], colour (163, 162, 165) [docs: Plastic default colour], and
    unanchored;
  - transparency 0 [docs];
  - Lighting OutdoorAmbient (127, 127, 127) [docs];
  - gravity 196.2 [docs].
- **Not documented** [gap]:
  - the default part size, which we take as 4×1×2 from the brief;
  - where new parts are inserted. Workspace.InsertPoint exists, but its default isn't
    documented. We insert at the camera's focus point.

## 10. Start page [shot]
- **Sidebar:** **+ New File**, then Home, Experiences, Templates, Archive.
- **Home:**
  - **My Recent Experiences** row with **See All**. Each card has a thumbnail, a Public/Private
    badge, the name, `Modified MM/DD/YYYY h:mm AM`, the owner, and a ⋮ menu.
  - **Open a Template** row with **See All**: Baseplate, Classic Baseplate, Flat Terrain,
    Platformer, Laser Tag, FPS System.
  - **Discover Studio** tutorials row.
- **BlockStudio:**
  - the same structure;
  - templates: Baseplate, Classic Baseplate, Flat Terrain. Platformer, Laser Tag and FPS System
    are left out: they need scripting;
  - no Discover row: it links to Roblox's own tutorials, which would be off-brand to copy;
  - ⋮ menu: Open, Rename, Duplicate, Archive/Restore, Delete.
