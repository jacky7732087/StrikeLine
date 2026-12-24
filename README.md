# StrikeLine V14.1 — Monster Strike Pierce & Reflect Path Solver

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

## Core Features (V14.1)

### 1. Official Monster Strike Geometry & Multi-Device Auto-Calibration
- **Manual-Trigger 640×720 Multi-Device Auto-Walls (`Auto-Walls`):** Upload, paste (`Ctrl+V`), drag-and-drop a screenshot, or connect a live screen-mirror feed — StrikeLine waits until you enter battle and click **`Auto-Walls`** manually, then runs a 2-pass multi-device detector that strips black/grey/white mirror pillarboxes (iPad, iPhone 16, iPhone 12 mini, VDO.Ninja 16:9 tabs) and anchors onto Monster Strike's Golden Bottom HUD & green HP bar to lock exact `640×720` (`8:9`) walls, with manual corner handles for fine-tuning.
- **Exact Scale Units:** Fixed **30u** ally orb radius (strict `24:1` side-wall-to-orb-radius ratio) and **80×80u** standard tiles (`8×9` grid).
- **Auto Ally Lock-On (`◎ Lock Ally`):** Detects the raised active character card in the bottom 4-ally deck and snaps the starting orb onto that ally on the field.
- **Smooth Stage Zoom & Pan:** Zoom from `100%` to `400%` (`Fit`, `2×`, `3×`, or scroll wheel) and drag anywhere on the canvas to pan automatically.

### 2. Pierce & Reflect Physics Engine
- **Hit Type Switch (`Pierce` / `Reflect`, shortcut `R`) & `SS` Mode Toggle:**
  - **Pierce (Blue):** Passes through Enemies & Targets with strict parallel-angle preservation (`±|dx₀|, ±|dy₀|`) and exact slab-based square EC/Block vertex reflection.
  - **Reflect (Orange):** Collides and reflects off Enemies and Targets using Monster Strike's **smooth circular hitbox + Hybrid Ortho/Tangent Reflection Law** (Bahamut `snA=85638`): selects the outward Horizontal/Vertical reflection when within `90°` of true circular tangent, automatically switches to non-parallel **Tangent reflection (`⚠ IREHAN` / 謎反射)** when `>90°` (with canvas/flow warning badges and post-irehan angle tracking), and highlights grazing H↔V flip / Defect Angle zones (`⚡Edge`).
  - **SS Mode (`SS` button):** Locks the starting hit type for the entire shot and ignores all **Hit Type Change Panels (`TC`)** (matching in-game Strike Shot behavior) across trajectory preview and Route Solver sweeps.
  - **180° Back Aim Line:** Draws a **solid thin black** alignment line (regardless of hit type, keeping it distinct from blue/orange bounce lines) extending `180°` opposite the launch angle from the ally orb to the opposite wall so you can match the backend/tail of the in-game arrow while pulling back to shoot.
- **Reflect Sandwiching (`卡點`):** Models Reflect-type gap trapping across `Enemy⇄Enemy`, `Enemy⇄Target`, `Target⇄Target`, `Enemy/Target⇄Wall`, `Enemy/Target⇄Block` (AB OFF), and `Enemy/Target⇄EC` gaps (`0.18r ≤ gap ≤ 2r`), terminating the trajectory in the gap with a `卡點` impact badge.

### 3. Drag-and-Drop Stage Mechanics & Entities
- **Left Dock — Stage Mechanics (scrollable):**
  - **Energy Container (`EC`, 80×80u):** Reflective square (+1⚡ per bounce, −1⚡ per Enemy/Target contact).
  - **Block (`BLK`, 80×80u default, resizable):** Reflective square controlled by the **Anti-Block (`AB: ON / OFF`)** toggle — once placed, drag any of its **4 directional handles (`▲ ▼ ◄ ►`)** (or use the `+Side` D-pad) to paint flush side-by-side rows and columns of blocks in one swipe (up to 64 blocks).
  - **Photon (`PH`, 45u):** Selectable values `1–4`; stacks additively and resets to `0` on Enemy/Target contact.
  - **Mine (`MN`, 45u):** Swept up to max `4` held; consumes `−1` per Enemy/Target contact.
  - **Buff Panel (`BP`, 65u `▲`)** & **Debuff Panel (`DP`, 65u `▼`)** (avoidable in Route Planner).
  - **Hit Type Change Panel (`TC`, 65u `⇄`):** Flips Pierce ↔ Reflect mid-flight (supports multiple flips in one shot).
  - **Power-Up Wall (`PUW`):** Zero-thickness luminous line that snaps to any wall with adjustable length (`8%–100%`); each hit adds `+1 LV` and turns that wall segment OFF, resetting to `0` on Enemy/Target contact.
  - **Vision-Based Cannon (`Vision` / `VC1, VC2…`, 80×80u):** Place 2 or more square pads on the map — touching one immediately launches **dashed-line Vision trajectories** from the dead centre of all other Vision Bases at the exact contact angle & hit type (Pierce = dashed Blue, Reflect = dashed Orange). Visions ignore map mechanics (Mines/Photons/Panels/PUW/Tunnels) while still bouncing off ECs and (when `AB: OFF`) Blocks.
  - **Tele-Tunnels (`Tunnel` / `R1/R2`, `B1/B2`…, 80u):** Auto-pairing colored portals (Red, Blue, Yellow, Purple) — entering an unused tunnel cuts off the path and teleports cleanly to the partner tunnel's dead centre at the exact same angle & hit type (solid lines before & after, 1× per color per turn, fully supported in the Route Planner & Solver).
  - **Detection Lines (`Detect` / `DL1, DL2…`):** Pass-through magenta laser lines placed anywhere on the map at any **length** (`8%–120%`) and **orientation** (`0°–179°`, including diagonal angles) via draggable endpoints or angle presets; triggers 1× per line (non-stacking) with full Route Planner & Solver support (`Pass Detection Line × N`).
  - **Invis Panels (`Invis` / `IP1, IP2…`, 80u):** 80×80u floor switch pads (1× trigger per panel, turns OFF after stepping on) that toggle all Enemies and Targets between **Invisible** (pass straight through — no bounce, no hit, no resource drain) and **Visible** (hittable/solid), with full Reflect/Pierce physics and visibility-aware Route Solver support.
- **Right Dock — Entities:**
  - **Enemy Hitbox (`E1, E2…`)** — Resizable up to `40%`, with per-enemy **`◐ Invis`** (initial visibility toggle) and 3-way Hitbox Mode (**`Solid`**, **`◌ 1× Hit`**, and **`✕ Off`** to turn off dead enemies mid-battle without deleting them — never reset by Invis Panels).
  - **Shield / Biton (`S1, S2…`, 70u default)** — Always-visible entity immune to **Invis Panels** with all enemy physics (absorbs Energy/Photons/Mines/PUW, Reflect bounces, `卡點` sandwiching, plus **`◌ 1× Hit`** and **`✕ Off`** dead toggle).
  - **Target / Weak Point (`T1, T2…`)** — Distinct from Enemy Hitboxes with per-target **`◐ Invis`** visibility toggle and **`Solid` / `◌ 1× Hit` / `✕ Off`** vanish/dead controls (immune to Invis Panels when Off/Vanished).
- **Easier On-Map Aiming QoL:** The Aim Handle renders on top with priority over overlapping entities/mechanics; hold **`Alt + Drag`** anywhere on the canvas or toggle **`🎯 Aim`** (shortcut `Q`) in the zoom bar to adjust the launch angle freely without accidentally dragging placed items.
- **Live Path Resource Flow:** Chronological readout of every pickup, bounce, type-flip, PUW charge, resource drain, target delivery, and `卡點` sandwich.

### 4. Manual Route Planner & Automated Route Solver
- Build multi-step plans combining **Photons** (bounded range `Min–Max`, `>N`, `≥N`), **Mines**, **EC bounces**, **PUW LV 1–4** (auto-avoids mid-charge enemy resets on LV 2+), **Buff Panels**, **Type Panels**, **Invis Panels** (with automatic Enemy/Target visibility tracking), **Tele-Tunnels**, **Detection Lines** (`Pass x Detection Lines`), **Wall bounces** (with parallel pickups), **multi-tick Enemy selection** (`All Ticked` / `Any 1`), **Targets with resource delivery** (`Hit T w/ ⚡ Energy`, `💣 Mine`, and/or `✨ Photons`), and **tickable 2-entity `Sandwich (卡點)` pairs** (e.g. `E1 ⇄ E2`, `S1 ⇄ T1`, `E1 ⇄ Wall`).
- **Interchangeable Steps (`⇄`):** Group adjacent steps to allow any-order completion.
- **Avoidance Rules:** Per-step `No E`, `No T`, `No E/T`, and `No Debuff` constraints.
- **Alternate Route Plans (`Route A`, `Route B`, …) & Standard vs. Irehan Separation:** Compare multiple strategies simultaneously — the automated solver sweeps launch angles, lists diversified matching routes with bounce count, flow, wall sequence, and angular margin (`±°`), and automatically separates clean **Standard Routes (No Irehan)** from **`⚠ Irehan Routes`** (collapsed by default when clean routes exist).

### 5. Stage Library (Stage Folders & Battles) + Cross-PC Sync
- **Stage Folders & Battles (`Stages` button):** Organize saves into collapsible **Stage Folders** (e.g., `Tenma 8`, `Garden 5`) containing individual **Battles** (`Battle 1`, `Battle 2`, `Boss 1`, …) with optional compressed screenshot thumbnails.
- **Cross-PC Sync (Work PC ↔ Home Mac):**
  - **Portable Sync:** Export/Import `.json` files or copy/paste individual folders, battles, or your full library via clipboard.
  - **GitHub Gist Cloud Sync:** Optional 1-click 2-way sync (`☁ Sync Now`, `↓ Pull`, `↑ Push`) using a personal GitHub Gist with timestamp-aware merging and deletion tombstones.

---

## Keyboard Shortcuts

| Key | Action |
| --- | --- |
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
├── tests.html                   # Automated unit test suite (139 tests)
├── CHANGELOG.txt                # Full version history (V1.0 – V14.1)
├── serve.ps1                    # Local Windows static server (port 8080)
├── Start StrikeLine.command     # Local macOS launcher
└── archive/
    └── auto_enemy_detection.js  # Archived V3 auto-detection module
```

See [CHANGELOG.txt](CHANGELOG.txt) for the full V1.0–V14.1 update history.
