# StrikeLine V17.0 — Monster Strike Pierce & Reflect Path Solver

A zero-dependency web app for plotting exact multi-bounce trajectories, simulating stage mechanics, planning routes, and saving stage folders on Monster Strike screenshots or live screen-mirror feeds.

**Live App:** [https://jacky7732087.github.io/StrikeLine/](https://jacky7732087.github.io/StrikeLine/)  
**Test Suite:** [https://jacky7732087.github.io/StrikeLine/tests.html](https://jacky7732087.github.io/StrikeLine/tests.html)

---

## Quick Start

### Option A — Use Online (Windows, Mac, iPhone / iPad)
Open **[https://jacky7732087.github.io/StrikeLine/](https://jacky7732087.github.io/StrikeLine/)**.  
On iPhone/iPad, tap **Share → Add to Home Screen** to launch StrikeLine full-screen like a native app.

### Option B — Run Locally
- **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File .\serve.ps1
  ```
- **macOS:** Double-click `Start StrikeLine.command` (or run `python3 -m http.server 8080`).
- Then open **http://localhost:8080** in Chrome, Edge, or Safari *(local server unlocks Live Screen Capture)*.

---

## Core Features (V17.0)

### 1. Official Monster Strike Geometry & Multi-Device Auto-Calibration
- **Manual-Trigger 640×720 Pinpoint Multi-Device Auto-Walls (`Auto-Walls`):** Upload, paste (`Ctrl+V`), drag-and-drop a screenshot, or connect a live screen-mirror feed — StrikeLine waits until you enter battle and click **`Auto-Walls`** manually, then runs a 2-pass multi-device detector that strips black/grey/white mirror pillarboxes (iPad, iPhone 16, iPhone 12 mini, VDO.Ninja 16:9 tabs) and locks the bottom wall directly onto the crisp black separator right above Monster Strike's Golden Bottom HUD & Ally HP bar (completely immune to vivid orange/red/blue/green/purple bottom Damage Walls or gimmicks) for exact `640×720` (`8:9`) walls, with manual corner handles for fine-tuning.
- **Exact Scale Units:** Fixed **30u** ally orb radius (strict `24:1` side-wall-to-orb-radius ratio) and **80×80u** standard tiles (`8×9` grid).
- **Dedicated Auto-Lock Ally (`◎ Lock Ally` on Top Bar, shortcut `F`):** Detects the raised active character card in the bottom 4-ally deck and snaps the starting orb onto that ally between turns without altering calibrated walls or any placed map objects.
- **Smooth Stage Zoom & Pan:** Zoom from `100%` to `400%` (`Fit`, `2×`, `3×`, or scroll wheel) and drag anywhere on the canvas to pan automatically.

### 2. Pierce & Reflect Physics Engine
- **Hit Type Switch (`Pierce` / `Reflect`, shortcut `R`) & `SS` Mode Toggle:**
  - **Pierce (Blue):** Passes through Enemies & Targets with strict parallel-angle preservation (`±|dx₀|, ±|dy₀|`) and exact slab-based square EC/Block vertex reflection.
  - **Reflect (Orange):** Collides and reflects off Enemies and Targets using Monster Strike's **smooth circular hitbox + Hybrid Ortho/Tangent Reflection Law** (Bahamut `snA=85638`): selects the outward Horizontal/Vertical reflection when within `90°` of true circular tangent, automatically switches to non-parallel **Tangent reflection (`⚠ IREHAN` / 謎反射)** when `>90°` (with canvas/flow warning badges and post-irehan angle tracking), and highlights grazing H↔V flip / Defect Angle zones (`⚡Edge`).
  - **SS Mode (`SS` button):** Locks the starting hit type for the entire shot and ignores all **Hit Type Change Panels (`TC`)** (matching in-game Strike Shot behavior) across trajectory preview and Route Solver sweeps.
  - **180° Back Aim Line:** Draws a **solid thin black** alignment line (regardless of hit type, keeping it distinct from blue/orange bounce lines) extending `180°` opposite the launch angle from the ally orb to the opposite wall so you can match the backend/tail of the in-game arrow while pulling back to shoot.
- **Reflect Sandwiching (`卡點`):** Models Reflect-type gap trapping across `Enemy⇄Enemy`, `Enemy⇄Target`, `Target⇄Target`, `Enemy/Target⇄Wall`, `Enemy/Target⇄Block` (AB OFF), and `Enemy/Target⇄EC` gaps (`0.18r ≤ gap ≤ 2r`), terminating the trajectory in the gap with a `卡點` impact badge.
- **Start-Inside Block(s) & EC Phase-Through:** If the ally starts overlapping a Block, a contiguous drag-placed series of Blocks, or an Energy Container (EC), the first trajectory cleanly phases out of them; subsequent contacts follow normal EC & Anti-Block reflection rules.

### 3. Drag-and-Drop Stage Mechanics & Entities
- **Left Dock — Stage Mechanics (scrollable):**
  - **Energy Container (`EC`, 80×80u):** Reflective square (+1⚡ per bounce, −1⚡ per Enemy/Target contact).
  - **Block (`BLK`, 80×80u default, resizable):** Reflective square controlled by the **Anti-Block (`AB: ON / OFF`)** toggle — once placed, drag any of its **4 directional handles (`▲ ▼ ◄ ►`)** (or use the `+Side` D-pad) to paint flush side-by-side rows and columns of blocks in one swipe (up to 64 blocks).
  - **Photon (`PH`, 45u):** Selectable values `1–4`; stacks additively and resets to `0` on Enemy/Target contact.
  - **Mine (`MN`, 45u):** Swept up to max `4` held; consumes `−1` per Enemy/Target contact.
  - **Buff Panel (`BP`, 65u `▲`)** & **Debuff Panel (`DP`, 65u `▼`)** (avoidable in Route Planner).
  - **Hit Type Change Panel (`TC`, 65u `⇄`):** Flips Pierce ↔ Reflect mid-flight (supports multiple flips in one shot).
  - **Power-Up Wall (`PUW`):** Zero-thickness luminous line that snaps to any wall with adjustable length (`8%–100%`); each hit adds `+1 LV` and turns that wall segment OFF, resetting to `0` on Enemy/Target contact.
  - **Vision-Based Cannon (`Vision` / `VC1, VC2…`, 80×80u):** Place 2 or more square pads on the map — touching one immediately launches **Vision trajectories** from the dead centre of all other Vision Bases at the exact contact angle & hit type. Vision paths use **hit-type-matched palettes** (**Cool tones** for Pierce: Purple, Green, Teal, Indigo…; **Warm tones** for Reflect: Yellow, Red, Rose, Amber…) with unique dash patterns, **`V1 · P` / `V1 · R`** origin tags, color-matched firing VC pads, **hover spotlighting**, and a floating **multi-toggle** **`All | Ally | V1 | V2 …`** path bar (toggle any combo like `Ally + V1`, `Shift+click` to solo, `V` to cycle). Visions ignore map mechanics (Mines/Photons/Panels/PUW/Tunnels) while still bouncing off ECs and (when `AB: OFF`) Blocks.
  - **Tele-Tunnels (`Tunnel` / `R1/R2`, `B1/B2`…, 80u):** Auto-pairing colored portals (Red, Blue, Yellow, Purple) — entering an unused tunnel cuts off the path and teleports cleanly to the partner tunnel's dead centre at the exact same angle & hit type (solid lines before & after, 1× per color per turn, fully supported in the Route Planner & Solver).
  - **Detection Lines (`Detect` / `DL1, DL2…`):** Pass-through magenta laser lines placed anywhere on the map at any **length** (`8%–120%`) and **orientation** (`0°–179°`, including diagonal angles) via draggable endpoints or angle presets; triggers 1× per line (non-stacking) with full Route Planner & Solver support (`Pass Detection Line × N`).
  - **Invis Panels (`Invis` / `IP1, IP2…`, 80u):** 80×80u floor switch pads (1× trigger per panel, turns OFF after stepping on) that toggle all Enemies and Targets between **Invisible** (pass straight through — no bounce, no hit, no resource drain) and **Visible** (hittable/solid), with full Reflect/Pierce physics and visibility-aware Route Solver support.
  - **Launcher Panels (`Launcher` / `LP1–LP8`, 80×80u):** Floor launch pads with a stage-wide Launch Angle rule (**`180° Flip`**, **`Reflect Y`** `180°−θ`, **`Reflect X`** `360°−θ`). Click any panel to load a single orb dead-center with its own **Pierce / Reflect** and **AB ON/OFF** toggle. The launched orb picks up & consumes **Mines (`-1` per hit)** while ignoring Energy gain, Photons, Panels, Tele-Tunnels, PUW, Detection Lines, and Arena Wall gimmicks — rendered in **Deep Blue (`#2563eb`)** for Pierce and **Deep Red (`#dc2626`)** for Reflect inside the floating **`Paths`** filter bar (`All | Ally | 🚀 LP#`). The last panel contacted by the active ally highlights with an amber **`NEXT TURN`** badge (with a 1-click **`↻ Use Last Touched`** button).
- **Right Dock — Entities:**
  - **Enemy Hitbox (`E1, E2…`)** — Resizable up to `40%`, with per-enemy **`◐ Invis`** (initial visibility toggle) and 3-way Hitbox Mode (**`Solid`**, **`◌ 1× Hit`**, and **`✕ Off`** to turn off dead enemies mid-battle without deleting them — never reset by Invis Panels).
  - **Shield / Biton (`S1, S2…`, 70u default)** & **Fan / Warp Shield (`F1, F2…`, 80u default)** — Always-visible entities immune to **Invis Panels** with all enemy physics (absorbs Energy/Photons/Mines/PUW, Reflect bounces, `卡點` sandwiching, plus **`◌ 1× Hit`** and **`✕ Off`** dead toggle).
  - **Target / Weak Point (`T1, T2…`)** — Distinct from Enemy Hitboxes with per-target **`◐ Invis`** visibility toggle and **`Solid` / `◌ 1× Hit` / `✕ Off`** vanish/dead controls (immune to Invis Panels when Off/Vanished).
  - **Teammate Ally Orbs (`Ally` / `A1–A3`, 60u):** Pass-through teammate orbs (max 3) that do not bounce or consume resources; repeat touches count as 1 distinct ally. Placing ≥1 teammate unlocks **`Touch Ally (1 / 2 / All 3)`** in the Route Planner & Solver.
- **Easier On-Map Aiming QoL:** The Aim Handle renders on top with priority over overlapping entities/mechanics; hold **`Alt + Drag`** anywhere on the canvas or toggle **`🎯 Aim`** (shortcut `Q`) in the zoom bar to adjust the launch angle freely without accidentally dragging placed items.
- **Live Path Resource Flow:** Chronological readout of every pickup, bounce, type-flip, PUW/HCW charge, PCW color change, SCW slip/rotation, resource drain, target delivery, and `卡點` sandwich.
- **Arena Wall Mechanics (`Default` / `Power Change` / `Hit-Charge` / `Slip-Change`, hidden during Live Screen Share):**
  - **Power Change Walls (`PCW`):** `Start: Blue Lv1 | Yellow Lv2 | Red Lv3`; cycles `B→Y→R→B` (1 change per wall per turn), color preserved across enemy hits.
  - **Hit-Charge Walls (`HCW`):** 4 distinct walls charge `LV1→LV4`; visible hitbox contact consumes charge and re-arms all 4 walls for repeatable cycles.
  - **Slip-Change Walls (`SCW`):** `Start Slip: Top | Right | Bottom | Left`; unlimited slip on active Slip-Side (0 bounces, exit wall does not rotate, safety-capped against infinite loops) + clockwise 1-hit Change-Side rotation.

### 4. Manual Route Planner & Automated Route Solver
- Build multi-step plans combining **Photons** (bounded range `Min–Max`, `>N`, `≥N`), **Mines**, **Teammate Allies (`Touch Ally 1–3`)**, **EC bounces**, **PUW LV 1–4** (auto-avoids mid-charge enemy resets on LV 2+), **Buff Panels**, **Type Panels**, **Invis Panels** (with automatic Enemy/Target visibility tracking), **Tele-Tunnels**, **Detection Lines** (`Pass x Detection Lines`), **Wall bounces** (with parallel pickups), **multi-tick Enemy selection** (`All Ticked` / `Any 1`), **Targets with resource delivery** (`Hit T w/ ⚡ Energy`, `💣 Mine`, and/or `✨ Photons`), **tickable 2-entity `Sandwich (卡點)` pairs** (e.g. `E1 ⇄ E2`, `S1 ⇄ T1`, `E1 ⇄ Wall`), and **multi-actor `Active Ally | 🚀 Launched Ally`** Launcher Panel routes solved simultaneously via inverse-transformed angle seeds.
- **Interchangeable Steps (`⇄`):** Group adjacent steps to allow any-order completion.
- **Avoidance Rules:** Per-step `No E`, `No T`, `No E/T`, and `No Debuff` constraints.
- **Alternate Route Plans (`Route A`, `Route B`, …) & Standard vs. Irehan Separation:** Compare multiple strategies simultaneously — the automated solver sweeps launch angles, lists diversified matching routes with bounce count, flow, wall sequence, and angular margin (`±°`), and automatically separates clean **Standard Routes (No Irehan)** from **`⚠ Irehan Routes`** (collapsed by default when clean routes exist).

### 5. Stage Library (Nested Folders, Stage Rename & Live-Screen Overlay Templates) + Cross-PC Sync
- **Embedded Nested Folders, Move & Rename (`Stages` button):** Organize saves into unlimited **nested folders** (e.g. `Star Tomb` → `Paranovia` → `Battle 5`) with `+ Sub` buttons on every folder, **`Move`** to place existing folders inside another folder (or back to Root Level) with cycle protection, inline **`✎` Rename** for both folders and individual stages, and auto-collapse of all folders whenever opening the Saved Stages tab.
- **Pure Map-Object Overlays (No Screenshots):** Stage templates store map objects only (no compressed screenshots), so loading a stage overlays your gimmicks & hitboxes directly onto an active **Live Screen Share** without stopping the stream — click **`Auto-Walls`** anytime to re-align.
- **Cross-PC Sync (Work PC ↔ Home Mac):**
  - **Portable Sync:** Export/Import `.json` files or copy/paste individual folders, battles, or your full library via clipboard.
  - **GitHub Gist Cloud Sync:** Optional 1-click 2-way sync (`☁ Sync Now`, `↓ Pull`, `↑ Push`) using a personal GitHub Gist with timestamp-aware merging and deletion tombstones.

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `F` | **Lock Ally** — snap orb onto the currently active ally without changing walls or map objects |
| `Q` | Toggle **Aim Lock (`🎯 Aim`)** to rotate angle anywhere on canvas without dragging entities |
| `Alt + Drag` | Rotate launch angle immediately from anywhere on the canvas |
| `R` | Switch starting hit type (**Pierce** ↔ **Reflect**) |
| `L` | Hide / show trajectory line & aim orb |
| `Ctrl+V` | Paste screenshot from clipboard |
| `Del` / `Backspace` | Delete currently selected item (or right-click item) |
| `Esc` | Close floating popover / Stage Library drawer |

---

## Project Structure

```text
├── index.html                   # App UI shell
├── styles.css                   # Dark glassmorphic styling & docks
├── manifest.json                # PWA manifest (Add to Home Screen)
├── js/
│   ├── physics.js               # 640×720 Pierce/Reflect engine, Hybrid Ortho/Tangent Irehan, Vision Bases, 卡點 & Route Solver
│   ├── vision.js                # Auto 640×720 wall calibration & active ally detection
│   ├── backdrop.js              # Screenshot upload, paste, live screen capture & zoom/pan
│   ├── renderer.js              # High-DPI Canvas 2D renderer
│   ├── stage-library.js         # Stage Folders, Battles, JSON export & GitHub Gist sync
│   └── app.js                   # Interactive canvas controls, docks, planner & state management
├── tests.html                   # Automated unit test suite (167 tests)
├── CHANGELOG.txt                # Full version history (V1.0 – V17.0)
├── serve.ps1                    # Local Windows static server (port 8080)
├── Start StrikeLine.command     # Local macOS launcher
└── archive/
    └── auto_enemy_detection.js  # Archived V3 auto-detection module
```

See [CHANGELOG.txt](CHANGELOG.txt) for the full V1.0–V17.0 update history.
