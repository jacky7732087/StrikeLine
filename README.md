# StrikeLine V3 — Monster Strike Angle & Hitbox Assistant

A zero-dependency web app for plotting accurate multi-bounce trajectories on Monster Strike screenshots or live emulator/screen-mirror feeds — with **automatic map boundary calibration**, **gimmick-aware enemy/boss detection**, and **rotating double-triangle weak-point detection**.

## Quick Start

### Option A: Open directly (Upload / Paste / Drag & Drop screenshots)
Double-click `index.html` to open it in any desktop or mobile browser.

### Option B: Local server (Unlocks Live Screen Capture)
```powershell
powershell -ExecutionPolicy Bypass -File .\serve.ps1
```
Then open **http://localhost:8080** in Chrome or Edge.

## V3 Features

- **Automatic Map Boundary Calibration**: Immediately detects and aligns Monster Strike arena walls when you upload, paste (`Ctrl+V`), or drop a screenshot — handling top HP HUDs, bottom 4-card decks, and emulator pillarboxes.
- **HP-Bar-Anchored Mob & Boss Detection**:
  - Anchors non-boss enemies via the thin horizontal HP bars directly beneath them.
  - Detects large bosses via dense solid sprite cores while stripping away surrounding translucent **Gravity Barriers**.
- **Own-Character & Gimmick Rejection**:
  - Extracts the 4 character portraits from the bottom deck to exclude your own 4 allies on the battlefield.
  - Explicitly filters out **Warps**, **Mines**, **Damage Walls**, **Gravity Barriers**, and **Deceleration Panels (`減速床`)** / floor panels.
  - Enable **Show filtered gimmicks & allies** in the sidebar to visually inspect what was filtered out.
- **Rotating Double-Triangle Weak Point Detection**: Uses 60°-periodic angular edge symmetry and an 18-phase rotating double-triangle template bank (`0°`, `30°`, `60°` inner phases) to locate weak points across normal, boosted, and blue/down color states.
- **Reflect / Pierce / Walls-Only Physics & Interactive Circle Editing**: Drag/resize any circle in **Edit** mode, add circles with **+ Enemy** / **+ WP**, or right-click / press `Del` to remove.
