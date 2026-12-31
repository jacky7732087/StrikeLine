(function (global) {
  'use strict';

  const MSAssistant = (global.MSAssistant = global.MSAssistant || {});

  const PIERCE_PATH_COLOR = '#38bdf8';  // Strictly Blue during Pierce type
  const REFLECT_PATH_COLOR = '#fb923c'; // Strictly Orange during Reflect type

  // V17.0 Launcher Panel orb path colors (deep blue for Pierce, deep red for Reflect)
  const LAUNCHER_PIERCE_COLOR = '#2563eb';
  const LAUNCHER_REFLECT_COLOR = '#dc2626';

  function getLauncherPathColor(hitType) {
    return hitType === 'reflect' ? LAUNCHER_REFLECT_COLOR : LAUNCHER_PIERCE_COLOR;
  }

  // V15.4 Cool tones for Pierce Visions & Warm tones for Reflect Visions (unique dash patterns, never colliding with Ally #38bdf8 / #fb923c)
  const VISION_PIERCE_STYLES = [
    { label: 'V1', color: '#c084fc', tint: 'rgba(192, 132, 252, 0.16)', dash: [11, 6] },                // Purple / Violet
    { label: 'V2', color: '#34d399', tint: 'rgba(52, 211, 153, 0.16)', dash: [11, 5, 2.5, 5] },         // Emerald Green
    { label: 'V3', color: '#2dd4bf', tint: 'rgba(45, 212, 191, 0.16)', dash: [6, 5] },                  // Aqua Teal
    { label: 'V4', color: '#818cf8', tint: 'rgba(129, 140, 248, 0.16)', dash: [14, 5, 2.5, 4, 2.5, 5] },// Indigo
    { label: 'V5', color: '#a3e635', tint: 'rgba(163, 230, 53, 0.16)', dash: [8, 4, 8, 4, 2.5, 4] },    // Lime Mint
    { label: 'V6', color: '#67e8f9', tint: 'rgba(103, 232, 249, 0.16)', dash: [4, 4] },                 // Ice Cyan
  ];

  const VISION_REFLECT_STYLES = [
    { label: 'V1', color: '#facc15', tint: 'rgba(250, 204, 21, 0.16)', dash: [11, 6] },                 // Yellow / Gold
    { label: 'V2', color: '#f87171', tint: 'rgba(248, 113, 113, 0.16)', dash: [11, 5, 2.5, 5] },        // Crimson Red
    { label: 'V3', color: '#f472b6', tint: 'rgba(244, 114, 182, 0.16)', dash: [6, 5] },                 // Warm Rose
    { label: 'V4', color: '#fbbf24', tint: 'rgba(251, 191, 36, 0.16)', dash: [14, 5, 2.5, 4, 2.5, 5] }, // Amber Gold
    { label: 'V5', color: '#fb7185', tint: 'rgba(251, 113, 133, 0.16)', dash: [8, 4, 8, 4, 2.5, 4] },   // Coral Red
    { label: 'V6', color: '#fde047', tint: 'rgba(253, 224, 71, 0.16)', dash: [4, 4] },                  // Lemon Yellow
  ];

  const VISION_PATH_STYLES = VISION_PIERCE_STYLES;

  function getVisionPathStyle(index, hitType) {
    const idx = Math.max(0, Math.floor(Number(index) || 0));
    const palette = hitType === 'reflect' ? VISION_REFLECT_STYLES : VISION_PIERCE_STYLES;
    const base = palette[idx % palette.length];
    return { ...base, label: `V${idx + 1}` };
  }

  /**
   * V15.4 Multi-toggle visibility resolver for Original Ally vs. individual Vision-Based Cannon rays.
   * Accepts `hiddenPaths` as an Array or Set of hidden keys ('ally', 'v:0', 'v:1', ...);
   * empty/null means ALL paths are toggled ON. Also gracefully accepts legacy single-view strings.
   */
  function resolveVisionPathVisibility(hiddenPaths, hoverKey, visionCount, hasLauncher) {
    const hover = typeof hoverKey === 'string' && hoverKey ? hoverKey : null;
    const count = Math.max(0, Math.floor(Number(visionCount) || 0));
    const launcherPresent = !!hasLauncher;
    const hiddenSet = new Set();

    if (hiddenPaths instanceof Set || Array.isArray(hiddenPaths)) {
      hiddenPaths.forEach((k) => {
        if (typeof k === 'string' && k) hiddenSet.add(k);
      });
    } else if (typeof hiddenPaths === 'string' && hiddenPaths && hiddenPaths !== 'all') {
      if (hiddenPaths === 'ally') {
        for (let i = 0; i < count; i++) hiddenSet.add(`v:${i}`);
        if (launcherPresent) hiddenSet.add('launcher');
      } else if (hiddenPaths === 'launcher') {
        hiddenSet.add('ally');
        for (let i = 0; i < count; i++) hiddenSet.add(`v:${i}`);
      } else {
        const vm = /^v:(\d+)$/.exec(hiddenPaths);
        if (vm) {
          const targetIdx = Number(vm[1]);
          hiddenSet.add('ally');
          if (launcherPresent) hiddenSet.add('launcher');
          for (let i = 0; i < count; i++) {
            if (i !== targetIdx) hiddenSet.add(`v:${i}`);
          }
        }
      }
    }

    const allyVisible = !hiddenSet.has('ally');
    const launcherVisible = launcherPresent && !hiddenSet.has('launcher');
    const visVisible = [];
    let visibleVisions = 0;
    for (let i = 0; i < count; i++) {
      const on = !hiddenSet.has(`v:${i}`);
      visVisible.push(on);
      if (on) visibleVisions++;
    }
    const totalVisible = (allyVisible ? 1 : 0) + (launcherVisible ? 1 : 0) + visibleVisions;

    // Fallback: if nothing is currently visible (all toggled off or enabled vision not fired), show faint Ally guide
    if (totalVisible === 0) {
      return {
        showAlly: true,
        allyAlpha: 0.30,
        allyEmphasized: false,
        visionStates: visVisible.map(() => ({ visible: false, alpha: 0, emphasized: false, isolated: false })),
        launcherState: { visible: false, alpha: 0, emphasized: false, isolated: false },
        isolatedFallback: true,
        spotlightVisionOnTop: false,
        spotlightLauncherOnTop: false,
      };
    }

    // Single isolated path (numbered bounce markers & full emphasis)
    if (totalVisible === 1) {
      if (allyVisible) {
        return {
          showAlly: true,
          allyAlpha: 1,
          allyEmphasized: true,
          visionStates: visVisible.map(() => ({ visible: false, alpha: 0, emphasized: false, isolated: false })),
          launcherState: { visible: false, alpha: 0, emphasized: false, isolated: false },
          isolatedFallback: false,
          spotlightVisionOnTop: false,
          spotlightLauncherOnTop: false,
        };
      }
      if (launcherVisible) {
        return {
          showAlly: false,
          allyAlpha: 0,
          allyEmphasized: false,
          visionStates: visVisible.map(() => ({ visible: false, alpha: 0, emphasized: false, isolated: false })),
          launcherState: { visible: true, alpha: 1, emphasized: true, isolated: true },
          isolatedFallback: false,
          spotlightVisionOnTop: false,
          spotlightLauncherOnTop: false,
        };
      }
      return {
        showAlly: false,
        allyAlpha: 0,
        allyEmphasized: false,
        visionStates: visVisible.map((on) =>
          on
            ? { visible: true, alpha: 1, emphasized: true, isolated: true }
            : { visible: false, alpha: 0, emphasized: false, isolated: false }
        ),
        launcherState: { visible: false, alpha: 0, emphasized: false, isolated: false },
        isolatedFallback: false,
        spotlightVisionOnTop: false,
        spotlightLauncherOnTop: false,
      };
    }

    // Multiple paths visible with optional hover spotlight
    if (hover === 'ally' && allyVisible) {
      return {
        showAlly: true,
        allyAlpha: 1,
        allyEmphasized: true,
        visionStates: visVisible.map((on) =>
          on
            ? { visible: true, alpha: 0.18, emphasized: false, isolated: false }
            : { visible: false, alpha: 0, emphasized: false, isolated: false }
        ),
        launcherState: launcherVisible
          ? { visible: true, alpha: 0.18, emphasized: false, isolated: false }
          : { visible: false, alpha: 0, emphasized: false, isolated: false },
        isolatedFallback: false,
        spotlightVisionOnTop: false,
        spotlightLauncherOnTop: false,
      };
    }

    if (hover === 'launcher' && launcherVisible) {
      return {
        showAlly: allyVisible,
        allyAlpha: allyVisible ? 0.18 : 0,
        allyEmphasized: false,
        visionStates: visVisible.map((on) =>
          on
            ? { visible: true, alpha: 0.18, emphasized: false, isolated: false }
            : { visible: false, alpha: 0, emphasized: false, isolated: false }
        ),
        launcherState: { visible: true, alpha: 1, emphasized: true, isolated: false },
        isolatedFallback: false,
        spotlightVisionOnTop: false,
        spotlightLauncherOnTop: true,
      };
    }

    const hMatch = hover ? /^v:(\d+)$/.exec(hover) : null;
    if (hMatch) {
      const hIdx = Number(hMatch[1]);
      if (hIdx < count && visVisible[hIdx]) {
        return {
          showAlly: allyVisible,
          allyAlpha: allyVisible ? 0.18 : 0,
          allyEmphasized: false,
          visionStates: visVisible.map((on, i) =>
            !on
              ? { visible: false, alpha: 0, emphasized: false, isolated: false }
              : i === hIdx
                ? { visible: true, alpha: 1, emphasized: true, isolated: false }
                : { visible: true, alpha: 0.18, emphasized: false, isolated: false }
          ),
          launcherState: launcherVisible
            ? { visible: true, alpha: 0.18, emphasized: false, isolated: false }
            : { visible: false, alpha: 0, emphasized: false, isolated: false },
          isolatedFallback: false,
          spotlightVisionOnTop: true,
          spotlightLauncherOnTop: false,
        };
      }
    }

    return {
      showAlly: allyVisible,
      allyAlpha: allyVisible ? 1 : 0,
      allyEmphasized: false,
      visionStates: visVisible.map((on) =>
        on
          ? { visible: true, alpha: 0.88, emphasized: false, isolated: false }
          : { visible: false, alpha: 0, emphasized: false, isolated: false }
      ),
      launcherState: launcherVisible
        ? { visible: true, alpha: 0.94, emphasized: false, isolated: false }
        : { visible: false, alpha: 0, emphasized: false, isolated: false },
      isolatedFallback: false,
      spotlightVisionOnTop: false,
      spotlightLauncherOnTop: false,
    };
  }

  const SEGMENT_COLORS = [
    '#38bdf8', // 0: Launch - Pierce Blue
    '#facc15', // 1: Bounce 1 - Strike Gold
    '#fb923c', // 2: Bounce 2 - Reflect Orange
    '#f472b6', // 3: Bounce 3 - Neon Magenta
    '#a78bfa', // 4: Bounce 4 - Arcane Violet
    '#34d399', // 5: Bounce 5 - Emerald Mint
    '#60a5fa', // 6: Bounce 6 - Sky Blue
    '#f87171', // 7: Bounce 7 - Coral Red
  ];

  function getSegmentColor(index) {
    return SEGMENT_COLORS[index % SEGMENT_COLORS.length];
  }

  function getHitTypePathColor(hitType) {
    return hitType === 'reflect' ? REFLECT_PATH_COLOR : PIERCE_PATH_COLOR;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  class CanvasRenderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.cssWidth = 0;
      this.cssHeight = 0;
      this.dpr = 1;
    }

    resize() {
      const rect = this.canvas.getBoundingClientRect();
      const dpr = Math.min(global.devicePixelRatio || 1, 2.5);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));

      if (this.cssWidth !== w || this.cssHeight !== h || this.dpr !== dpr) {
        this.cssWidth = w;
        this.cssHeight = h;
        this.dpr = dpr;
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
      }
      return { width: this.cssWidth, height: this.cssHeight };
    }

    /**
     * Render full scene: backdrop, outer mask, arena frame, grid, enemies & weak points,
     * trajectory, bounce badges, monster orb, aim handle, and compact HUD pill.
     */
    render(scene) {
      const ctx = this.ctx;
      const { width, height } = this.resize();

      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      // 1. Canvas Stage Background
      ctx.fillStyle = '#070b12';
      ctx.fillRect(0, 0, width, height);
      this._drawSubtleStagePattern(ctx, width, height);

      const { mediaRect, arenaRect, trajectory, state, backdrop, handlePos, enemiesPx, weakPointsPx, rejectedPx, targetPinsPx, targetEval, obstaclesPx, blockExtendHandles, blockExtendPreview, pickupsPx, puwsPx, visionBasesPx, visionEval, tunnelsPx, launcherPanelsPx, launcherEval, alliesPx, detectionLinesPx, mechEval } = scene;

      // 2. Backdrop Layer (Demo Arena or Screenshot / Live Stream)
      if (backdrop.mode === 'demo') {
        this._drawDemoPhoneBackdrop(ctx, mediaRect, arenaRect);
      } else {
        const drawable = backdrop.getDrawable();
        if (drawable) {
          ctx.save();
          ctx.drawImage(drawable, mediaRect.x, mediaRect.y, mediaRect.width, mediaRect.height);
          // V13.1: While waiting for user to enter battle & click Auto-Walls, keep live screen 100% unobstructed!
          if (state.wallsCalibrated !== false && state.backdropDim > 0) {
            ctx.fillStyle = `rgba(6, 10, 18, ${state.backdropDim})`;
            ctx.fillRect(mediaRect.x, mediaRect.y, mediaRect.width, mediaRect.height);
          }
          ctx.restore();
        }
      }

      // V13.1: Do not draw stale walls or trajectories over live screen / newly loaded image until user clicks Auto-Walls!
      if (backdrop.mode !== 'demo' && state.wallsCalibrated === false) {
        ctx.restore();
        return;
      }

      // 3. Dim outside the calibrated arena bounds
      this._drawOutsideArenaMask(ctx, mediaRect, arenaRect, state.editWalls);

      // 4. Optional Alignment Grid inside arena
      if (state.gridDivisions > 0) {
        this._drawGrid(ctx, arenaRect, state.gridDivisions);
      }

      // 5. Effective inner bounce boundary (when ballRadius > 0 and trajectory is visible)
      if (state.showTrajectory !== false && state.showHitboxInset && trajectory.ballRadius > 1) {
        this._drawEffectiveBounds(ctx, trajectory.effectiveBounds);
      }

      // 6. Optional Filtered Gimmicks & Own-Character Diagnostic Overlay
      if (state.showFilteredGimmicks && rejectedPx) {
        this._drawRejectedOverlay(ctx, rejectedPx);
      }

      // 6B. Stage Obstacles: Strict-square Blocks & Energy Containers
      if (obstaclesPx && obstaclesPx.length > 0) {
        this._drawObstacles(ctx, obstaclesPx, trajectory, state);
      }

      // 6B-2. V11.2 Block 4-Direction Drag-Extend Ghost Preview
      if (blockExtendPreview) {
        this._drawBlockExtendPreview(ctx, blockExtendPreview);
      }

      const visionCount = visionEval && visionEval.visions ? visionEval.visions.length : 0;
      const hasLauncherPath = !!(launcherEval && launcherEval.trajectory && launcherEval.trajectory.segments && launcherEval.trajectory.segments.length > 0);
      const visVisibility = resolveVisionPathVisibility(
        state.visionHiddenPaths,
        state.hoveredVisionPathView,
        visionCount,
        hasLauncherPath
      );

      // 6B-3. V11.3 Vision-Based Cannons (80x80u square floor pads)
      if (visionBasesPx && visionBasesPx.length > 0) {
        this._drawVisionBases(
          ctx,
          visionBasesPx,
          state.showTrajectory !== false ? visionEval : null,
          state,
          visVisibility
        );
      }

      // 6B-4. V12.2 Tele-Tunnels (80u paired color portals)
      if (tunnelsPx && tunnelsPx.length > 0) {
        this._drawTunnels(ctx, tunnelsPx, state.showTrajectory !== false ? trajectory : null, state);
      }

      // 6B-5. V17.0 Launcher Panels (80x80u floor launch pads w/ Ready orb & last-contact NEXT badge)
      if (launcherPanelsPx && launcherPanelsPx.length > 0) {
        this._drawLauncherPanels(
          ctx,
          launcherPanelsPx,
          state.showTrajectory !== false ? mechEval : null,
          state.showTrajectory !== false ? launcherEval : null,
          state,
          trajectory ? trajectory.ballRadius : 16
        );
      }

      // 6C. V7.0 Stage Pickups: Photons (35u orb, value 1-4) & Mines (45u spiked mine)
      if (pickupsPx && pickupsPx.length > 0) {
        this._drawPickups(ctx, pickupsPx, state.showTrajectory !== false ? mechEval : null, trajectory, state);
      }

      // 6D. V7.1 Manual Enemy Hitboxes (distinct from Targets/WPs; drawn under Targets so WP inside Enemy stays crisp!)
      if (enemiesPx && enemiesPx.length > 0) {
        this._drawManualEnemyHitboxes(ctx, enemiesPx, state.showTrajectory !== false ? mechEval : null, state);
      }

      // 6D-2. V17.0 Teammate Ally Orbs (A1..A3 — pass-through orbs for Touch Ally condition)
      if (alliesPx && alliesPx.length > 0) {
        this._drawTeammateAllies(ctx, alliesPx, state.showTrajectory !== false ? mechEval : null, state);
      }

      // 7. Arena Border, V16.0 Wall Gimmick Visuals (hidden during Live Screen Share!) & Calibration Handles
      const isScreenSharing = !!(backdrop && backdrop.mode === 'stream');
      this._drawArenaFrame(ctx, arenaRect, state.editWalls, state.activeDrag, state, mechEval, isScreenSharing);

      // 7B. V9.0 Wall-Mounted Power-Up Walls (zero-thickness glowing wall lines)
      if (puwsPx && puwsPx.length > 0) {
        this._drawPowerUpWalls(ctx, puwsPx, arenaRect, state.showTrajectory !== false ? mechEval : null, state);
      }

      // 7B-2. V13.0 Free-Orientation Detection Lines (pass-through laser sensors, any angle)
      if (detectionLinesPx && detectionLinesPx.length > 0) {
        this._drawDetectionLines(ctx, detectionLinesPx, state.showTrajectory !== false ? mechEval : null, state);
      }

      // 7C. V11.2 4-Direction Block Extend Handles (drawn above neighboring blocks & arena border)
      if (blockExtendHandles && blockExtendHandles.length > 0) {
        this._drawBlockExtendHandles(ctx, blockExtendHandles);
      }

      // 8–10. Trajectory Rays, Back Aim Line (180°), Vision Rays, Aim Handle & Monster Orb (hidden when user toggles Hide Line)
      if (state.showTrajectory !== false) {
        if (state.showBackLine !== false && visVisibility.showAlly && trajectory && trajectory.clampedStart) {
          this._drawBackAimLine(ctx, trajectory, arenaRect, state);
        }

        const spotlightVisionOnTop = !!visVisibility.spotlightVisionOnTop;
        const spotlightLauncherOnTop = !!visVisibility.spotlightLauncherOnTop;
        const lState = visVisibility.launcherState || { visible: false, alpha: 0, emphasized: false, isolated: false };
        const drawLauncherNow = () => {
          if (hasLauncherPath && lState.visible) {
            this._drawLauncherTrajectory(ctx, launcherEval, state, lState.alpha, lState.emphasized || lState.isolated);
          }
        };

        if (spotlightLauncherOnTop) {
          if (visionEval && visionEval.visions && visionEval.visions.length > 0) {
            this._drawVisionTrajectories(ctx, visionEval, state, visVisibility);
          }
          if (visVisibility.showAlly && trajectory && trajectory.segments.length > 0) {
            this._drawTrajectory(ctx, trajectory, state, visVisibility.allyAlpha, visVisibility.allyEmphasized);
          }
          drawLauncherNow();
        } else if (spotlightVisionOnTop) {
          // Hover spotlighting a Vision ray in All mode: dimmed Ally & Launcher underneath, spotlighted Vision on top!
          drawLauncherNow();
          if (visVisibility.showAlly && trajectory && trajectory.segments.length > 0) {
            this._drawTrajectory(ctx, trajectory, state, visVisibility.allyAlpha, visVisibility.allyEmphasized);
          }
          if (visionEval && visionEval.visions && visionEval.visions.length > 0) {
            this._drawVisionTrajectories(ctx, visionEval, state, visVisibility);
          }
        } else {
          // Default hierarchy: Vision rays underneath, Launcher deep blue/red, Original Ally crisp on top
          if (visionEval && visionEval.visions && visionEval.visions.length > 0) {
            this._drawVisionTrajectories(ctx, visionEval, state, visVisibility);
          }
          drawLauncherNow();
          if (visVisibility.showAlly && trajectory && trajectory.segments.length > 0) {
            this._drawTrajectory(ctx, trajectory, state, visVisibility.allyAlpha, visVisibility.allyEmphasized);
          }
        }

        if (targetPinsPx && targetPinsPx.length > 0) {
          this._drawTargetPins(ctx, targetPinsPx, targetEval, state);
        }

        // V14.1 Draw Aim Handle ON TOP of entities/targets so it is always clearly visible & grabbable!
        if (!state.editWalls && state.interactionTool === 'aim' && handlePos) {
          this._drawAimHandle(ctx, trajectory.clampedStart, handlePos, state);
        }

        this._drawMonsterOrb(ctx, trajectory.clampedStart, trajectory.ballRadius, state);
      } else if (targetPinsPx && targetPinsPx.length > 0) {
        this._drawTargetPins(ctx, targetPinsPx, null, state);
      }

      ctx.restore();
    }

    _drawSubtleStagePattern(ctx, w, h) {
      ctx.save();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.06)';
      const step = 28;
      for (let y = step / 2; y < h; y += step) {
        for (let x = step / 2; x < w; x += step) {
          ctx.fillRect(x, y, 1.5, 1.5);
        }
      }
      ctx.restore();
    }

    _drawDemoPhoneBackdrop(ctx, mediaRect, arenaRect) {
      ctx.save();

      drawRoundedRect(ctx, mediaRect.x, mediaRect.y, mediaRect.width, mediaRect.height, 22);
      const bgGrad = ctx.createLinearGradient(mediaRect.x, mediaRect.y, mediaRect.x, mediaRect.y + mediaRect.height);
      bgGrad.addColorStop(0, '#111827');
      bgGrad.addColorStop(0.5, '#0f172a');
      bgGrad.addColorStop(1, '#0c1220');
      ctx.fillStyle = bgGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      const topBarH = Math.max(24, arenaRect.y - mediaRect.y - 12);
      if (topBarH > 20) {
        ctx.fillStyle = 'rgba(30, 41, 59, 0.55)';
        drawRoundedRect(ctx, mediaRect.x + 12, mediaRect.y + 10, mediaRect.width - 24, topBarH - 6, 10);
        ctx.fill();

        ctx.fillStyle = 'rgba(148, 163, 184, 0.5)';
        ctx.font = '600 10.5px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('UPLOAD / PASTE SCREENSHOT TO AUTO-CALIBRATE', mediaRect.x + mediaRect.width / 2, mediaRect.y + 10 + (topBarH - 6) / 2);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(arenaRect.x, arenaRect.y, arenaRect.width, arenaRect.height);
      ctx.clip();

      const tileGrad = ctx.createRadialGradient(
        arenaRect.x + arenaRect.width / 2,
        arenaRect.y + arenaRect.height / 2,
        arenaRect.width * 0.1,
        arenaRect.x + arenaRect.width / 2,
        arenaRect.y + arenaRect.height / 2,
        arenaRect.height * 0.75
      );
      tileGrad.addColorStop(0, '#182438');
      tileGrad.addColorStop(1, '#0e1624');
      ctx.fillStyle = tileGrad;
      ctx.fillRect(arenaRect.x, arenaRect.y, arenaRect.width, arenaRect.height);

      const cols = 8;
      const tileSize = arenaRect.width / cols;
      const rows = Math.ceil(arenaRect.height / tileSize);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.024)';
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if ((r + c) % 2 === 0) {
            ctx.fillRect(arenaRect.x + c * tileSize, arenaRect.y + r * tileSize, tileSize, tileSize);
          }
        }
      }
      ctx.restore();

      const bottomY = arenaRect.y + arenaRect.height + 12;
      const bottomH = mediaRect.y + mediaRect.height - bottomY - 12;
      if (bottomH > 32) {
        const slotGap = 8;
        const innerW = mediaRect.width - 24;
        const slotW = (innerW - slotGap * 3) / 4;
        for (let i = 0; i < 4; i++) {
          const sx = mediaRect.x + 12 + i * (slotW + slotGap);
          drawRoundedRect(ctx, sx, bottomY, slotW, Math.min(bottomH, 68), 8);
          ctx.fillStyle = i === 0 ? 'rgba(34, 211, 238, 0.10)' : 'rgba(30, 41, 59, 0.45)';
          ctx.fill();
          ctx.strokeStyle = i === 0 ? 'rgba(34, 211, 238, 0.35)' : 'rgba(148, 163, 184, 0.16)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }

      ctx.restore();
    }

    _drawOutsideArenaMask(ctx, mediaRect, arenaRect, editWalls) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(mediaRect.x, mediaRect.y, mediaRect.width, mediaRect.height);
      ctx.rect(arenaRect.x, arenaRect.y, arenaRect.width, arenaRect.height);
      ctx.fillStyle = editWalls ? 'rgba(2, 6, 15, 0.56)' : 'rgba(2, 6, 15, 0.34)';
      ctx.fill('evenodd');
      ctx.restore();
    }

    _drawGrid(ctx, arenaRect, divisions) {
      ctx.save();
      const stepX = arenaRect.width / divisions;
      const stepY = arenaRect.height / divisions;

      ctx.lineWidth = 1;
      for (let i = 1; i < divisions; i++) {
        const x = arenaRect.x + stepX * i;
        const y = arenaRect.y + stepY * i;
        const isMid = i * 2 === divisions;

        ctx.beginPath();
        ctx.strokeStyle = isMid ? 'rgba(56, 189, 248, 0.30)' : 'rgba(148, 163, 184, 0.15)';
        ctx.setLineDash(isMid ? [5, 5] : []);
        ctx.moveTo(x, arenaRect.y);
        ctx.lineTo(x, arenaRect.y + arenaRect.height);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(arenaRect.x, y);
        ctx.lineTo(arenaRect.x + arenaRect.width, y);
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawEffectiveBounds(ctx, eff) {
      ctx.save();
      ctx.strokeStyle = 'rgba(34, 211, 238, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(eff.x, eff.y, eff.width, eff.height);
      ctx.restore();
    }

    _drawRejectedOverlay(ctx, rejectedPx) {
      ctx.save();
      const labels = {
        warp: 'WARP',
        mine: 'MINE',
        panel: 'PANEL',
        damage_wall: 'DW',
        gravity_barrier: 'GB',
      };

      for (const a of rejectedPx.allies || []) {
        ctx.beginPath();
        ctx.arc(a.x, a.y, a.radius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '700 8.5px ui-monospace, Consolas, monospace';
        ctx.fillStyle = '#bae6fd';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`ALLY P${a.slot || ''}`, a.x, a.y + a.radius + 9);
      }

      for (const g of rejectedPx.gimmicks || []) {
        ctx.beginPath();
        ctx.arc(g.x, g.y, g.radius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(167, 139, 250, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.font = '700 8.5px ui-monospace, Consolas, monospace';
        ctx.fillStyle = '#ddd6fe';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labels[g.kind] || 'GIMMICK', g.x, g.y + g.radius + 9);
      }
      ctx.restore();
    }

    _drawObstacles(ctx, obstaclesPx, trajectory, state) {
      if (!obstaclesPx || !obstaclesPx.length) return;
      const hitIds = new Set((trajectory && trajectory.hitObstacleIds) || []);
      const antiBlock = !!state.antiBlock;
      let blkIdx = 0;
      let ecIdx = 0;

      ctx.save();
      for (let i = 0; i < obstaclesPx.length; i++) {
        const obs = obstaclesPx[i];
        const isEC = obs.kind === 'energy_container';
        if (isEC) ecIdx++;
        else blkIdx++;
        const isPhased = !isEC && antiBlock;
        const isHit = hitIds.has(obs.id);
        const isSelected = state.selectedObstacleId === obs.id;

        const baseStroke = isEC
          ? (isHit ? '#fef08a' : '#facc15')
          : isPhased
            ? 'rgba(148, 163, 184, 0.45)'
            : (isHit ? '#f8fafc' : '#94a3b8');
        const strokeColor = isSelected ? '#38bdf8' : baseStroke;
        const fillColor = isEC
          ? (isHit ? 'rgba(250, 204, 21, 0.28)' : 'rgba(250, 204, 21, 0.16)')
          : isPhased
            ? (isSelected ? 'rgba(56, 189, 248, 0.10)' : 'rgba(148, 163, 184, 0.05)')
            : (isHit ? 'rgba(226, 232, 240, 0.22)' : 'rgba(148, 163, 184, 0.15)');

        // Strict sharp square fill & outline (no rounded corners)
        ctx.lineJoin = 'miter';
        ctx.fillStyle = fillColor;
        ctx.fillRect(obs.x, obs.y, obs.width, obs.height);

        // Dark contrast halo for solid or selected obstacles
        if (!isPhased || isSelected) {
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
          ctx.lineWidth = 4.4;
          ctx.strokeRect(obs.x, obs.y, obs.width, obs.height);
        }

        // Main strict square outline (dashed when phased by Anti-Block, crisp solid otherwise)
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected || isHit ? 2.6 : isPhased ? 1.5 : 2.1;
        if (isPhased) ctx.setLineDash([5, 4]);
        ctx.strokeRect(obs.x, obs.y, obs.width, obs.height);
        ctx.setLineDash([]);

        // For Energy Containers, display charge number (1, 2, 3, 4) centered inside the yellow square
        if (isEC) {
          const charges = Math.max(1, Math.round(obs.charges || 1));
          const fontSize = Math.max(11, Math.min(24, Math.round(obs.width * 0.44)));
          ctx.font = `900 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = 'rgba(9, 13, 22, 0.85)';
          ctx.strokeText(String(charges), obs.x + obs.width / 2, obs.y + obs.height / 2 + 1);
          ctx.fillStyle = '#fef08a';
          ctx.fillText(String(charges), obs.x + obs.width / 2, obs.y + obs.height / 2 + 1);
        }

        // Subtle strict-AABB reflection envelope when hit (straight edges only, matching MS physics)
        if (!isPhased && isHit && trajectory && trajectory.ballRadius > 2) {
          const r = trajectory.ballRadius;
          ctx.strokeStyle = isEC ? 'rgba(250, 204, 21, 0.34)' : 'rgba(226, 232, 240, 0.28)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(obs.x - r, obs.y - r, obs.width + r * 2, obs.height + r * 2);
          ctx.setLineDash([]);
        }

        // V11.2 Draggable bottom-right corner resize dot when a Block is selected in Aim mode
        // (moved to corner so all 4 edge midpoints stay clear for the 4-direction extend handles)
        const showBlockHandles = !isEC && isSelected && !state.editWalls && state.interactionTool === 'aim';
        if (showBlockHandles) {
          const hx = obs.x + obs.width;
          const hy = obs.y + obs.height;
          ctx.beginPath();
          ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#38bdf8';
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }

        // Compact label pill ("B1", "B1 · AB", or "EC1")
        // When a Block is selected with 4-direction handles active, center the pill inside the block so it never overlaps the Top ▲ handle
        const tag = isEC ? `EC${ecIdx}` : isPhased ? `B${blkIdx} · AB` : `B${blkIdx}`;
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 8;
        const ph = 14;
        const px = obs.x + obs.width / 2 - pw / 2;
        const py = showBlockHandles && obs.height >= 24 ? obs.y + obs.height / 2 - ph / 2 : obs.y - ph / 2;

        drawRoundedRect(ctx, px, py, pw, ph, 6);
        ctx.fillStyle = isEC
          ? (isHit ? 'rgba(250, 204, 21, 0.96)' : 'rgba(9, 13, 22, 0.90)')
          : isPhased
            ? 'rgba(9, 13, 22, 0.72)'
            : 'rgba(9, 13, 22, 0.90)';
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = isEC ? (isHit ? '#090d16' : '#fef08a') : isPhased ? 'rgba(148, 163, 184, 0.85)' : '#e2e8f0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, obs.x + obs.width / 2, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawBlockExtendHandles(ctx, handles) {
      if (!handles || !handles.length) return;
      ctx.save();
      for (let i = 0; i < handles.length; i++) {
        const h = handles[i];
        const isHot = !!(h.active || h.hovered);
        const r = isHot ? 10.5 : 9;

        // Short connector stem from the block edge to the handle pill
        if (Number.isFinite(h.edgeX) && Number.isFinite(h.edgeY)) {
          ctx.beginPath();
          ctx.moveTo(h.edgeX, h.edgeY);
          ctx.lineTo(h.x, h.y);
          ctx.strokeStyle = isHot ? 'rgba(125, 211, 252, 0.9)' : 'rgba(56, 189, 248, 0.45)';
          ctx.lineWidth = isHot ? 2 : 1.4;
          ctx.stroke();
        }

        // Outer shadow halo for contrast on bright screenshots
        ctx.beginPath();
        ctx.arc(h.x, h.y, r + 1.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(4, 7, 14, 0.72)';
        ctx.fill();

        // Main circular pill
        ctx.beginPath();
        ctx.arc(h.x, h.y, r, 0, Math.PI * 2);
        ctx.fillStyle = h.active
          ? '#38bdf8'
          : h.hovered
            ? 'rgba(56, 189, 248, 0.92)'
            : 'rgba(15, 23, 42, 0.92)';
        ctx.fill();
        ctx.strokeStyle = isHot ? '#e0f2fe' : '#38bdf8';
        ctx.lineWidth = isHot ? 1.8 : 1.5;
        ctx.stroke();

        // Crisp outward directional chevron/triangle
        const a = isHot ? 4.3 : 3.8;
        ctx.beginPath();
        if (h.dir === 'up') {
          ctx.moveTo(h.x, h.y - a);
          ctx.lineTo(h.x + a, h.y + a * 0.72);
          ctx.lineTo(h.x - a, h.y + a * 0.72);
        } else if (h.dir === 'down') {
          ctx.moveTo(h.x, h.y + a);
          ctx.lineTo(h.x + a, h.y - a * 0.72);
          ctx.lineTo(h.x - a, h.y - a * 0.72);
        } else if (h.dir === 'left') {
          ctx.moveTo(h.x - a, h.y);
          ctx.lineTo(h.x + a * 0.72, h.y - a);
          ctx.lineTo(h.x + a * 0.72, h.y + a);
        } else {
          ctx.moveTo(h.x + a, h.y);
          ctx.lineTo(h.x - a * 0.72, h.y - a);
          ctx.lineTo(h.x - a * 0.72, h.y + a);
        }
        ctx.closePath();
        ctx.fillStyle = isHot ? '#090d16' : '#7dd3fc';
        ctx.fill();
      }
      ctx.restore();
    }

    _drawBlockExtendPreview(ctx, preview) {
      if (!preview) return;
      const slots = preview.slots || [];
      ctx.save();
      ctx.lineJoin = 'miter';

      let lastNewSlot = null;
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i];
        if (s.occupied) {
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([4, 4]);
          ctx.strokeRect(s.x, s.y, s.width, s.height);
          ctx.setLineDash([]);
          continue;
        }
        lastNewSlot = s;

        // Glowing preview square
        ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
        ctx.fillRect(s.x, s.y, s.width, s.height);

        ctx.strokeStyle = 'rgba(4, 7, 14, 0.8)';
        ctx.lineWidth = 4;
        ctx.strokeRect(s.x, s.y, s.width, s.height);

        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.setLineDash([5, 3]);
        ctx.strokeRect(s.x, s.y, s.width, s.height);
        ctx.setLineDash([]);

        // Step number inside each ghost block ("+1", "+2", ...)
        const fs = Math.max(10, Math.min(16, Math.round(s.width * 0.28)));
        ctx.font = `800 ${fs}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#e0f2fe';
        ctx.fillText(`+${s.addNumber}`, s.cx, s.cy);
      }

      // Floating counter pill near the tip of the drag preview
      const newCount = preview.newCount || 0;
      const badgeAnchor = lastNewSlot || preview.originPx;
      if (badgeAnchor && (preview.dragged || newCount > 0)) {
        const txt = newCount > 0 ? `+${newCount} Block${newCount === 1 ? '' : 's'}` : 'Cancel (0)';
        ctx.font = '800 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(txt).width;
        const pw = tw + 14;
        const ph = 19;
        const bx = badgeAnchor.cx - pw / 2;
        const by =
          preview.dir === 'up'
            ? badgeAnchor.y - ph - 8
            : preview.dir === 'down'
              ? badgeAnchor.y + badgeAnchor.height + 8
              : badgeAnchor.y - ph - 8;

        drawRoundedRect(ctx, bx, by, pw, ph, 8);
        ctx.fillStyle = newCount > 0 ? 'rgba(14, 165, 233, 0.95)' : 'rgba(30, 41, 59, 0.92)';
        ctx.fill();
        ctx.strokeStyle = newCount > 0 ? '#e0f2fe' : 'rgba(148, 163, 184, 0.6)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = newCount > 0 ? '#082f49' : '#cbd5e1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, bx + pw / 2, by + ph / 2 + 0.5);
      }

      ctx.restore();
    }

    _drawDetectionLines(ctx, detectionLinesPx, mechEval, state) {
      if (!detectionLinesPx || !detectionLinesPx.length) return;
      const hitSet = new Set((mechEval && mechEval.triggeredDetectionLineIds) || []);

      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < detectionLinesPx.length; i++) {
        const dl = detectionLinesPx[i];
        const isHit = hitSet.has(dl.id);
        const isSelected = state.selectedDetectionLineId === dl.id;
        const mainColor = isSelected ? '#38bdf8' : isHit ? '#f9a8d4' : '#ec4899';

        // Soft laser glow aura
        ctx.beginPath();
        ctx.moveTo(dl.x1, dl.y1);
        ctx.lineTo(dl.x2, dl.y2);
        ctx.strokeStyle = isSelected
          ? 'rgba(56, 189, 248, 0.34)'
          : isHit
            ? 'rgba(244, 114, 182, 0.42)'
            : 'rgba(236, 72, 153, 0.32)';
        ctx.lineWidth = isSelected || isHit ? 10 : 8;
        ctx.stroke();

        // Dark contrast halo
        ctx.beginPath();
        ctx.moveTo(dl.x1, dl.y1);
        ctx.lineTo(dl.x2, dl.y2);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
        ctx.lineWidth = 5;
        ctx.stroke();

        // Main laser beam (crisp solid when active, crisp dashed glow when crossed)
        ctx.beginPath();
        ctx.moveTo(dl.x1, dl.y1);
        ctx.lineTo(dl.x2, dl.y2);
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = isSelected || isHit ? 2.8 : 2.3;
        if (isHit) ctx.setLineDash([7, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Glowing sensor node caps at both ends (larger draggable handles when selected!)
        const showHandles = isSelected && !state.editWalls && state.interactionTool === 'aim';
        const capR = showHandles ? 6.0 : 4.0;
        const ends = [
          { x: dl.x1, y: dl.y1 },
          { x: dl.x2, y: dl.y2 },
        ];
        for (let k = 0; k < 2; k++) {
          ctx.beginPath();
          ctx.arc(ends[k].x, ends[k].y, capR, 0, Math.PI * 2);
          ctx.fillStyle = showHandles ? '#38bdf8' : isHit ? '#fdf2f8' : '#f472b6';
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }

        // Compact midpoint pill badge ("DL1" or "DL1 · HIT")
        const mx = (dl.x1 + dl.x2) / 2;
        const my = (dl.y1 + dl.y2) / 2;
        const tag = isHit ? `${dl.label} · HIT` : dl.label;
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 8;
        const ph = 14;
        const px = mx - pw / 2;
        const py = my - ph / 2 - 11;

        drawRoundedRect(ctx, px, py, pw, ph, 6);
        ctx.fillStyle = isHit ? 'rgba(190, 24, 93, 0.94)' : 'rgba(9, 13, 22, 0.92)';
        ctx.fill();
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.fillStyle = isHit ? '#fdf2f8' : '#fbcfe8';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, mx, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawTunnels(ctx, tunnelsPx, trajectory, state) {
      if (!tunnelsPx || !tunnelsPx.length) return;
      const transits = (trajectory && trajectory.tunnelTransits) || [];
      const usedColors = new Set((trajectory && trajectory.usedTunnelColors) || []);
      const entryIds = new Set(transits.map((t) => t.entryId));
      const exitIds = new Set(transits.map((t) => t.exitId));

      const palettes = {
        red: { stroke: '#f87171', bright: '#fecaca', fill: 'rgba(239, 68, 68, 0.24)', glow: 'rgba(239, 68, 68, 0.45)', pillBg: 'rgba(153, 27, 27, 0.94)' },
        blue: { stroke: '#60a5fa', bright: '#dbeafe', fill: 'rgba(59, 130, 246, 0.24)', glow: 'rgba(59, 130, 246, 0.45)', pillBg: 'rgba(30, 64, 175, 0.94)' },
        yellow: { stroke: '#facc15', bright: '#fef9c3', fill: 'rgba(234, 179, 8, 0.24)', glow: 'rgba(234, 179, 8, 0.45)', pillBg: 'rgba(133, 77, 14, 0.94)' },
        purple: { stroke: '#c084fc', bright: '#f3e8ff', fill: 'rgba(168, 85, 247, 0.24)', glow: 'rgba(168, 85, 247, 0.45)', pillBg: 'rgba(88, 28, 135, 0.94)' },
      };

      ctx.save();
      for (let i = 0; i < tunnelsPx.length; i++) {
        const tn = tunnelsPx[i];
        const pal = palettes[tn.color] || palettes.red;
        const r = Math.max(8, tn.radius || 20);
        const isSelected = state.selectedTunnelId === tn.id;
        const isEntry = entryIds.has(tn.id);
        const isExit = exitIds.has(tn.id);
        const isUsed = usedColors.has(tn.color);

        // Outer luminous vortex aura
        const grad = ctx.createRadialGradient(tn.x, tn.y, r * 0.15, tn.x, tn.y, r * 1.28);
        grad.addColorStop(0, isUsed ? 'rgba(15, 23, 42, 0.35)' : pal.glow);
        grad.addColorStop(0.68, pal.fill);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(tn.x, tn.y, r * 1.28, 0, Math.PI * 2);
        ctx.fill();

        // Dark outer contrast halo
        ctx.beginPath();
        ctx.arc(tn.x, tn.y, r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.90)';
        ctx.lineWidth = 4.2;
        ctx.stroke();

        // Main 80u portal ring
        ctx.beginPath();
        ctx.arc(tn.x, tn.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isUsed ? 'rgba(9, 13, 22, 0.45)' : pal.fill;
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : pal.stroke;
        ctx.lineWidth = isSelected || isEntry || isExit ? 2.6 : 2.1;
        if (isUsed && !isEntry && !isExit) ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Inner concentric portal swirl ring
        ctx.beginPath();
        ctx.arc(tn.x, tn.y, r * 0.62, 0, Math.PI * 2);
        ctx.strokeStyle = pal.bright;
        ctx.globalAlpha = isUsed ? 0.48 : 0.72;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;

        // Dead-centre crosshair & dot (exact teleport exit point!)
        const ch = Math.max(4, r * 0.28);
        ctx.beginPath();
        ctx.moveTo(tn.x - ch, tn.y);
        ctx.lineTo(tn.x + ch, tn.y);
        ctx.moveTo(tn.x, tn.y - ch);
        ctx.lineTo(tn.x, tn.y + ch);
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.55)';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(tn.x, tn.y, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = pal.bright;
        ctx.fill();
        ctx.strokeStyle = '#090d16';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // Compact top pill badge ("R1", "R2 · OUT", etc.)
        const stateTag = isEntry ? ' · IN' : isExit ? ' · OUT' : '';
        const tag = `${tn.label || 'TN'}${stateTag}`;
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 8;
        const ph = 14;
        const px = tn.x - pw / 2;
        const py = tn.y - r - ph / 2 - 2;

        drawRoundedRect(ctx, px, py, pw, ph, 6);
        ctx.fillStyle = isEntry || isExit ? pal.pillBg : 'rgba(9, 13, 22, 0.92)';
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : pal.stroke;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.fillStyle = pal.bright;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, tn.x, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawLauncherPanels(ctx, launcherPanelsPx, mechEval, launcherEval, state, ballRadius) {
      if (!launcherPanelsPx || !launcherPanelsPx.length) return;
      const lastLpId = mechEval && mechEval.lastLauncherPanelId ? mechEval.lastLauncherPanelId : null;
      const modeShort = { flip180: '↻180°', reflectY: '⇄Y', reflectX: '⇅X' };
      const modeGlyph = modeShort[state.launcherAngleMode] || '↻180°';

      ctx.save();
      for (let i = 0; i < launcherPanelsPx.length; i++) {
        const lp = launcherPanelsPx[i];
        const isSelected = state.selectedLauncherPanelId === lp.id;
        const isReady = !!lp.ready;
        const isNext = lastLpId === lp.id;
        const lColor = isReady ? getLauncherPathColor(lp.hitType) : '#64748b';
        const lGlow = isReady
          ? (lp.hitType === 'reflect' ? 'rgba(220, 38, 38, 0.30)' : 'rgba(37, 99, 235, 0.30)')
          : 'rgba(100, 116, 139, 0.14)';

        // NEXT turn outer ring glow when active ally touches this launcher LAST
        if (isNext) {
          ctx.save();
          drawRoundedRect(ctx, lp.x - 4, lp.y - 4, lp.width + 8, lp.height + 8, 12);
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2.2;
          ctx.shadowColor = 'rgba(251, 191, 36, 0.65)';
          ctx.shadowBlur = 10;
          ctx.stroke();
          ctx.restore();
        }

        // Pad body (80x80u square)
        drawRoundedRect(ctx, lp.x, lp.y, lp.width, lp.height, 9);
        ctx.fillStyle = isReady ? lGlow : 'rgba(15, 23, 42, 0.62)';
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : isReady ? lColor : 'rgba(148, 163, 184, 0.58)';
        ctx.lineWidth = isSelected ? 2.4 : isReady ? 2.2 : 1.5;
        ctx.stroke();

        // Inner corner L-ticks
        const inset = Math.max(4, lp.width * 0.12);
        const tk = Math.max(5, lp.width * 0.16);
        ctx.beginPath();
        ctx.moveTo(lp.x + inset, lp.y + inset + tk);
        ctx.lineTo(lp.x + inset, lp.y + inset);
        ctx.lineTo(lp.x + inset + tk, lp.y + inset);
        ctx.moveTo(lp.x + lp.width - inset - tk, lp.y + inset);
        ctx.lineTo(lp.x + lp.width - inset, lp.y + inset);
        ctx.lineTo(lp.x + lp.width - inset, lp.y + inset + tk);
        ctx.moveTo(lp.x + inset, lp.y + lp.height - inset - tk);
        ctx.lineTo(lp.x + inset, lp.y + lp.height - inset);
        ctx.lineTo(lp.x + inset + tk, lp.y + lp.height - inset);
        ctx.moveTo(lp.x + lp.width - inset - tk, lp.y + lp.height - inset);
        ctx.lineTo(lp.x + lp.width - inset, lp.y + lp.height - inset);
        ctx.lineTo(lp.x + lp.width - inset, lp.y + lp.height - inset - tk);
        ctx.strokeStyle = isReady ? 'rgba(248, 250, 252, 0.55)' : 'rgba(148, 163, 184, 0.42)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Loaded orb dead-center when Ready to Launch
        if (isReady) {
          const orbR = Math.max(8, (ballRadius || lp.width * 0.34) * 0.72);
          ctx.save();
          ctx.beginPath();
          ctx.arc(lp.cx, lp.cy, orbR + 3.5, 0, Math.PI * 2);
          ctx.fillStyle = lp.hitType === 'reflect' ? 'rgba(220, 38, 38, 0.25)' : 'rgba(37, 99, 235, 0.25)';
          ctx.fill();

          ctx.beginPath();
          ctx.arc(lp.cx, lp.cy, orbR, 0, Math.PI * 2);
          ctx.fillStyle = lp.hitType === 'reflect' ? '#7f1d1d' : '#1e3a8a';
          ctx.fill();
          ctx.strokeStyle = lColor;
          ctx.lineWidth = 2.4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(lp.cx, lp.cy, orbR * 0.35, 0, Math.PI * 2);
          ctx.fillStyle = lp.hitType === 'reflect' ? '#fecaca' : '#bfdbfe';
          ctx.fill();

          // Directional launch arrow stub pointing along computed launch angle
          if (launcherEval && launcherEval.panelId === lp.id) {
            const rad = (launcherEval.angleDeg * Math.PI) / 180;
            const ux = Math.cos(rad);
            const uy = -Math.sin(rad);
            const ax = lp.cx + ux * (orbR + 12);
            const ay = lp.cy + uy * (orbR + 12);
            ctx.beginPath();
            ctx.moveTo(lp.cx + ux * orbR, lp.cy + uy * orbR);
            ctx.lineTo(ax, ay);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2.0;
            ctx.stroke();
            const headLen = 5.5;
            const hx = Math.atan2(uy, ux);
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(ax - headLen * Math.cos(hx - 0.55), ay - headLen * Math.sin(hx - 0.55));
            ctx.moveTo(ax, ay);
            ctx.lineTo(ax - headLen * Math.cos(hx + 0.55), ay - headLen * Math.sin(hx + 0.55));
            ctx.stroke();
          }
          ctx.restore();
        } else {
          // Center crosshair & angle-mode glyph
          ctx.font = '700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(modeGlyph, lp.cx, lp.cy);
        }

        // Top pill badge ("LP1", "LP1 · P", "LP1 · R")
        const lpTag = isReady ? `${lp.label} · ${lp.hitType === 'reflect' ? 'R' : 'P'}` : lp.label;
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(lpTag).width;
        const pw = tw + 8;
        const ph = 13.5;
        const px = lp.cx - pw / 2;
        const py = lp.y - ph / 2 - 2;
        drawRoundedRect(ctx, px, py, pw, ph, 5);
        ctx.fillStyle = isReady ? lColor : 'rgba(9, 13, 22, 0.92)';
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : isReady ? '#e2e8f0' : 'rgba(148, 163, 184, 0.6)';
        ctx.lineWidth = 1.0;
        ctx.stroke();
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lpTag, lp.cx, py + ph / 2 + 0.5);

        // Bottom "NEXT" pill badge on the last-contacted Launcher Panel
        if (isNext) {
          const nTag = 'NEXT TURN';
          ctx.font = '900 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          const nw = ctx.measureText(nTag).width + 8;
          const nh = 13;
          const nx = lp.cx - nw / 2;
          const ny = lp.y + lp.height - nh / 2 + 2;
          drawRoundedRect(ctx, nx, ny, nw, nh, 5);
          ctx.fillStyle = '#f59e0b';
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.fillStyle = '#090d16';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(nTag, lp.cx, ny + nh / 2 + 0.5);
        }
      }
      ctx.restore();
    }

    _drawTeammateAllies(ctx, alliesPx, mechEval, state) {
      if (!alliesPx || !alliesPx.length) return;
      const touchedSet = new Set((mechEval && mechEval.touchedAllyIds) || []);

      ctx.save();
      for (let i = 0; i < alliesPx.length; i++) {
        const al = alliesPx[i];
        const r = Math.max(8, al.radius || 16);
        const isTouched = touchedSet.has(al.id);
        const isSelected = state.selectedAllyId === al.id;

        if (isTouched) {
          ctx.beginPath();
          ctx.arc(al.x, al.y, r + 4.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.24)';
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(al.x, al.y, r, 0, Math.PI * 2);
        ctx.fillStyle = isTouched ? 'rgba(16, 185, 129, 0.34)' : 'rgba(16, 185, 129, 0.16)';
        ctx.fill();
        ctx.lineWidth = isSelected ? 2.6 : isTouched ? 2.3 : 1.7;
        ctx.setLineDash(isTouched ? [] : [5, 3]);
        ctx.strokeStyle = isSelected ? '#38bdf8' : isTouched ? '#34d399' : 'rgba(52, 211, 153, 0.78)';
        ctx.stroke();
        ctx.setLineDash([]);

        // Label badge inside teammate orb
        const lbl = isTouched ? `${al.label} ✓` : al.label;
        ctx.font = '800 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        ctx.fillStyle = isTouched ? '#ecfdf5' : '#a7f3d0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, al.x, al.y + 0.5);
      }
      ctx.restore();
    }

    _drawLauncherTrajectory(ctx, launcherEval, state, alpha, emphasized) {
      const traj = launcherEval && launcherEval.trajectory;
      if (!traj || !Array.isArray(traj.segments) || traj.segments.length === 0) return;

      const color = getLauncherPathColor(launcherEval.hitType);
      const baseWidth = Math.max(1.8, (state.lineWidth || 2.8) * (emphasized ? 1.15 : 0.96));
      const drawAlpha = Math.max(0.08, Math.min(1, alpha != null ? alpha : 0.94));

      ctx.save();
      ctx.globalAlpha = drawAlpha;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Dark outer casing for high contrast over live screenshots & blue/orange active paths
      for (let i = 0; i < traj.segments.length; i++) {
        const seg = traj.segments[i];
        const segAlpha = state.fadeLateBounces ? Math.max(0.38, 1 - i * 0.085) : 1;
        ctx.save();
        ctx.globalAlpha = drawAlpha * segAlpha;
        ctx.beginPath();
        ctx.moveTo(seg.from.x, seg.from.y);
        ctx.lineTo(seg.to.x, seg.to.y);
        ctx.strokeStyle = 'rgba(9, 13, 22, 0.85)';
        ctx.lineWidth = baseWidth + 2.8;
        ctx.stroke();

        ctx.strokeStyle = color;
        ctx.lineWidth = baseWidth;
        if (emphasized) {
          ctx.shadowColor = color;
          ctx.shadowBlur = 9;
        }
        ctx.stroke();
        ctx.restore();

        // Direction chevron on sufficiently long segments
        const vx = seg.to.x - seg.from.x;
        const vy = seg.to.y - seg.from.y;
        const len = Math.hypot(vx, vy);
        if (len > 42) {
          const mx = seg.from.x + vx * 0.5;
          const my = seg.from.y + vy * 0.5;
          const ang = Math.atan2(vy, vx);
          const sz = Math.max(5.5, baseWidth * 2.1);
          ctx.save();
          ctx.globalAlpha = drawAlpha * segAlpha;
          ctx.translate(mx, my);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.moveTo(-sz * 0.65, -sz * 0.52);
          ctx.lineTo(sz * 0.48, 0);
          ctx.lineTo(-sz * 0.65, sz * 0.52);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Bounce ghosts & compact "L1", "L2" badges
      const showNums = state.showBounceNumbers !== false && (emphasized || drawAlpha >= 0.5);
      const showGhosts = state.showBounceGhosts !== false;
      for (let i = 0; i < (traj.bounces || []).length; i++) {
        const b = traj.bounces[i];
        const pt = b.point || b;
        if (showGhosts && traj.ballRadius > 2) {
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, traj.ballRadius, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.globalAlpha = drawAlpha * 0.28;
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = drawAlpha;
        }
        if (showNums) {
          const rBadge = 7.5;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, rBadge, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.font = '800 7.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`L${b.bounceNumber}`, pt.x, pt.y + 0.5);
        }
      }

      // Sandwich badge if launched orb gets sandwiched (卡點)
      if (traj.sandwiched && traj.sandwiched.point) {
        const sp = traj.sandwiched.point;
        const lbl = `🚀 卡點`;
        ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(lbl).width + 10;
        drawRoundedRect(ctx, sp.x - tw / 2, sp.y - 22, tw, 16, 6);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, sp.x, sp.y - 13.5);
      }

      ctx.restore();
    }

    _drawVisionBases(ctx, visionBasesPx, visionEval, state, visVisibility) {
      if (!visionBasesPx || !visionBasesPx.length) return;
      const triggeredSet = new Set((visionEval && visionEval.triggeredIds) || []);
      const firingSet = new Set((visionEval && visionEval.firingIds) || []);
      const visionsList = (visionEval && visionEval.visions) || [];
      // Map each firing Vision Base ID to the style color of its first visible Vision ray
      const firingColorById = new Map();
      for (let vi = 0; vi < visionsList.length; vi++) {
        const vState =
          visVisibility && visVisibility.visionStates && visVisibility.visionStates[vi]
            ? visVisibility.visionStates[vi]
            : { visible: true };
        if (!vState.visible) continue;
        const vis = visionsList[vi];
        if (vis && vis.launcherId && !firingColorById.has(vis.launcherId)) {
          firingColorById.set(vis.launcherId, getVisionPathStyle(vi, vis.hitType));
        }
      }

      ctx.save();
      ctx.lineJoin = 'miter';
      for (let i = 0; i < visionBasesPx.length; i++) {
        const vc = visionBasesPx[i];
        const isSelected = state.selectedVisionBaseId === vc.id;
        const isTriggered = triggeredSet.has(vc.id);
        const isFiring = firingSet.has(vc.id);
        const launchStyle = firingColorById.get(vc.id) || null;
        const w = vc.width;
        const h = vc.height;
        const cx = vc.cx;
        const cy = vc.cy;

        // Subtle outer glow when triggered or firing (color-matched to launched Vision ray!)
        if (isTriggered || isFiring || isSelected) {
          ctx.save();
          ctx.strokeStyle = isSelected
            ? 'rgba(56, 189, 248, 0.55)'
            : launchStyle
              ? launchStyle.color
              : isFiring
                ? 'rgba(167, 139, 250, 0.55)'
                : 'rgba(34, 211, 238, 0.55)';
          ctx.globalAlpha = isSelected ? 1 : launchStyle ? 0.52 : 1;
          ctx.lineWidth = 6;
          ctx.strokeRect(vc.x - 1, vc.y - 1, w + 2, h + 2);
          ctx.restore();
        }

        // Translucent cyan-violet square pad fill (80x80u matching Blocks & ECs)
        const grad = ctx.createLinearGradient(vc.x, vc.y, vc.x + w, vc.y + h);
        if (isFiring) {
          grad.addColorStop(0, launchStyle ? launchStyle.tint : 'rgba(34, 211, 238, 0.30)');
          grad.addColorStop(1, launchStyle ? launchStyle.tint : 'rgba(139, 92, 246, 0.34)');
        } else if (isTriggered) {
          grad.addColorStop(0, 'rgba(34, 211, 238, 0.28)');
          grad.addColorStop(1, 'rgba(14, 165, 233, 0.26)');
        } else {
          grad.addColorStop(0, 'rgba(34, 211, 238, 0.14)');
          grad.addColorStop(1, 'rgba(139, 92, 246, 0.16)');
        }
        ctx.fillStyle = grad;
        ctx.fillRect(vc.x, vc.y, w, h);

        // Dark contrast halo + main crisp square border
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
        ctx.lineWidth = 4.2;
        ctx.strokeRect(vc.x, vc.y, w, h);

        const borderColor = isSelected
          ? '#38bdf8'
          : launchStyle
            ? launchStyle.color
            : isFiring
              ? '#c4b5fd'
              : isTriggered
                ? '#67e8f9'
                : '#22d3ee';
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = isSelected || isTriggered || isFiring ? 2.5 : 1.9;
        ctx.strokeRect(vc.x, vc.y, w, h);

        // Inner concentric portal circle & diagonal diamond marks
        const innerR = Math.max(8, w * 0.30);
        ctx.beginPath();
        ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = launchStyle
          ? launchStyle.color
          : isFiring
            ? 'rgba(221, 214, 254, 0.85)'
            : 'rgba(103, 232, 249, 0.72)';
        ctx.lineWidth = launchStyle ? 1.8 : 1.4;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Dead-centre crosshair & dot (exact Vision launch origin!)
        const ch = Math.max(5, w * 0.16);
        ctx.beginPath();
        ctx.moveTo(cx - ch, cy);
        ctx.lineTo(cx + ch, cy);
        ctx.moveTo(cx, cy - ch);
        ctx.lineTo(cx, cy + ch);
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.65)';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 3.0, 0, Math.PI * 2);
        ctx.fillStyle = launchStyle ? launchStyle.color : isFiring ? '#f5f3ff' : '#67e8f9';
        ctx.fill();
        ctx.strokeStyle = '#090d16';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // Top pill badge ("VC1", "VC2", ...)
        const tag = vc.label || `VC${i + 1}`;
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 8;
        const ph = 14;
        const px = cx - pw / 2;
        const py = vc.y - ph / 2;

        drawRoundedRect(ctx, px, py, pw, ph, 6);
        ctx.fillStyle = launchStyle
          ? launchStyle.color
          : isFiring
            ? 'rgba(139, 92, 246, 0.96)'
            : isTriggered
              ? 'rgba(6, 182, 212, 0.96)'
              : 'rgba(9, 13, 22, 0.92)';
        ctx.fill();
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.fillStyle = launchStyle || isFiring || isTriggered ? '#090d16' : '#a5f3fc';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, cx, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawVisionTrajectories(ctx, visionEval, state, visVisibility) {
      const visions = (visionEval && visionEval.visions) || [];
      if (!visions.length) return;
      const baseWidth = state.lineWidth || 2.8;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Draw dimmed/normal visions first, spotlighted/emphasized vision last so it sits cleanly on top
      const drawOrder = visions.map((_, idx) => idx);
      drawOrder.sort((a, b) => {
        const sa = (visVisibility && visVisibility.visionStates && visVisibility.visionStates[a]) || {};
        const sb = (visVisibility && visVisibility.visionStates && visVisibility.visionStates[b]) || {};
        return (sa.emphasized ? 1 : 0) - (sb.emphasized ? 1 : 0);
      });

      for (let oi = 0; oi < drawOrder.length; oi++) {
        const vIdx = drawOrder[oi];
        const visState =
          visVisibility && visVisibility.visionStates && visVisibility.visionStates[vIdx]
            ? visVisibility.visionStates[vIdx]
            : { visible: true, alpha: 0.86, emphasized: false, isolated: false };
        if (!visState.visible) continue;

        const vis = visions[vIdx];
        const traj = vis.trajectory;
        if (!traj || !Array.isArray(traj.segments) || traj.segments.length === 0) continue;

        const style = getVisionPathStyle(vIdx, vis.hitType);
        const color = style.color;
        const typeColor = getHitTypePathColor(vis.hitType);
        const typeChar = vis.hitType === 'reflect' ? 'R' : 'P';
        const lineW = baseWidth * (visState.isolated || visState.emphasized ? 1.05 : 0.84);
        const segs = traj.segments;
        const bounces = traj.bounces || [];
        const ballRadius = traj.ballRadius || 0;

        // 1. Distinct color & dash-pattern Vision segments (with Pierce/Reflect badge at launch)
        for (let i = segs.length - 1; i >= 0; i--) {
          const seg = segs[i];
          const colorIdx = seg.bounceIndex != null ? seg.bounceIndex : seg.index;
          const fade = state.fadeLateBounces ? Math.max(0.46, 0.96 - colorIdx * 0.08) : 0.94;
          const alpha = fade * visState.alpha;

          ctx.save();
          ctx.globalAlpha = alpha;

          // Dark contrast dashed halo
          ctx.beginPath();
          ctx.moveTo(seg.from.x, seg.from.y);
          ctx.lineTo(seg.to.x, seg.to.y);
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
          ctx.lineWidth = lineW + 2.8;
          ctx.setLineDash(style.dash);
          ctx.stroke();

          // Distinct colored & dash-patterned vision path
          ctx.beginPath();
          ctx.moveTo(seg.from.x, seg.from.y);
          ctx.lineTo(seg.to.x, seg.to.y);
          ctx.strokeStyle = color;
          ctx.lineWidth = lineW;
          ctx.setLineDash(style.dash);
          ctx.stroke();
          ctx.setLineDash([]);

          // Directional chevron along segment
          if (seg.length > 44) {
            this._drawDirectionChevron(ctx, seg, color, lineW * 0.92);
          }
          ctx.restore();
        }

        // 2. Bounce markers (numbered badges when isolated/spotlighted, compact hollow rings in All mode)
        for (let bi = 0; bi < bounces.length; bi++) {
          const b = bounces[bi];
          ctx.save();
          ctx.globalAlpha = Math.max(0.20, visState.alpha);
          if (ballRadius > 2 && state.showBounceGhosts && (visState.isolated || visState.emphasized || visState.alpha > 0.5)) {
            ctx.beginPath();
            ctx.arc(b.center.x, b.center.y, ballRadius, 0, Math.PI * 2);
            ctx.strokeStyle = color;
            ctx.globalAlpha = (visState.isolated || visState.emphasized ? 0.36 : 0.20) * visState.alpha;
            ctx.lineWidth = 1.1;
            ctx.setLineDash([3, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = Math.max(0.20, visState.alpha);
          }

          if (visState.isolated || visState.emphasized) {
            const br = b.irehan ? 8.5 : 7.8;
            ctx.beginPath();
            ctx.arc(b.center.x, b.center.y, br, 0, Math.PI * 2);
            ctx.fillStyle = b.irehan ? '#4c0519' : '#090d16';
            ctx.fill();
            ctx.strokeStyle = b.irehan ? '#f43f5e' : color;
            ctx.lineWidth = 1.9;
            ctx.stroke();
            ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
            ctx.fillStyle = b.irehan ? '#fecdd3' : color;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(bi + 1), b.center.x, b.center.y + 0.5);
          } else {
            ctx.beginPath();
            ctx.arc(b.center.x, b.center.y, b.irehan ? 5.6 : 4.2, 0, Math.PI * 2);
            ctx.fillStyle = b.irehan ? '#4c0519' : '#090d16';
            ctx.fill();
            ctx.strokeStyle = b.irehan ? '#f43f5e' : color;
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
          ctx.restore();
        }

        // 3. Dead-centre dashed Vision Ghost Orb at the firing Vision Base
        const origin = traj.clampedStart;
        if (origin && ballRadius > 2) {
          ctx.save();
          ctx.globalAlpha = Math.max(0.22, visState.alpha);
          ctx.beginPath();
          ctx.arc(origin.x, origin.y, ballRadius, 0, Math.PI * 2);
          ctx.fillStyle = style.tint;
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = visState.isolated || visState.emphasized ? 2.1 : 1.7;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // 4. Launch Origin Pill Badge ("V1 · P" or "V1 · R" with Pierce Blue / Reflect Orange dot!)
        const seg0 = segs[0];
        if (seg0 && seg0.length > 18) {
          const offset = Math.min(32, seg0.length * 0.45);
          const ux = (seg0.to.x - seg0.from.x) / seg0.length;
          const uy = (seg0.to.y - seg0.from.y) / seg0.length;
          const lx = seg0.from.x + ux * offset;
          const ly = seg0.from.y + uy * offset;
          const lbl = `${style.label} · ${typeChar}`;

          ctx.save();
          ctx.globalAlpha = Math.max(0.25, visState.alpha);
          ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          const tw = ctx.measureText(lbl).width;
          const pw = tw + 18;
          const ph = 15;
          const px = lx - pw / 2;
          const py = ly - ph / 2;

          drawRoundedRect(ctx, px, py, pw, ph, 7.5);
          ctx.fillStyle = 'rgba(9, 13, 22, 0.94)';
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = visState.isolated || visState.emphasized ? 1.6 : 1.25;
          ctx.stroke();

          // Tiny Pierce/Reflect indicator dot inside the pill
          ctx.beginPath();
          ctx.arc(px + 6.5, py + ph / 2, 2.7, 0, Math.PI * 2);
          ctx.fillStyle = typeColor;
          ctx.fill();

          ctx.fillStyle = color;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, px + 12, py + ph / 2 + 0.5);
          ctx.restore();
        }

        // 5. Compact Vision Sandwich (卡點) marker if a Reflect Vision sandwiches in a gap
        if (traj.sandwiched) {
          const sw = traj.sandwiched;
          ctx.save();
          ctx.globalAlpha = Math.max(0.25, visState.alpha);
          ctx.beginPath();
          ctx.arc(sw.x, sw.y, Math.max(10, ballRadius * 0.65), 0, Math.PI * 2);
          ctx.fillStyle = style.tint;
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.9;
          ctx.setLineDash([3, 2]);
          ctx.stroke();
          ctx.setLineDash([]);

          const lbl = `👁 ${style.label} 卡點`;
          ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          const tw = ctx.measureText(lbl).width;
          const pw = tw + 10;
          const ph = 16;
          drawRoundedRect(ctx, sw.x - pw / 2, sw.y - ph - 8, pw, ph, 6);
          ctx.fillStyle = 'rgba(9, 13, 22, 0.94)';
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.3;
          ctx.stroke();
          ctx.fillStyle = '#fef08a';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, sw.x, sw.y - ph / 2 - 7.5);
          ctx.restore();
        }
      }

      ctx.restore();
    }

    _drawPickups(ctx, pickupsPx, mechEval, trajectory, state) {
      if (!pickupsPx || !pickupsPx.length) return;
      const collectedSet = new Set((mechEval && mechEval.collectedPickupIds) || []);
      const ballR = (trajectory && trajectory.ballRadius) || 0;

      ctx.save();
      for (let i = 0; i < pickupsPx.length; i++) {
        const pk = pickupsPx[i];
        const isPhoton = pk.kind === 'photon';
        const isTypePanel = pk.kind === 'panel_type';
        const isInvisPanel = pk.kind === 'panel_invis';
        const isDebuffPanel = pk.kind === 'panel_debuff';
        const isBuffPanel = pk.kind === 'panel_buff' || pk.kind === 'panel';
        const isPanel = isBuffPanel || isDebuffPanel || isTypePanel || isInvisPanel;
        const isCollected = collectedSet.has(pk.id);
        const isSelected = state.selectedPickupId === pk.id;
        const r = Math.max(5, pk.radius || 10);

        // Subtle pickup reach ring (ally orb contact radius) when a Photon or Mine is selected
        if (isSelected && !isPanel && ballR > 2) {
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r + ballR, 0, Math.PI * 2);
          ctx.strokeStyle = isPhoton ? 'rgba(56, 189, 248, 0.34)' : 'rgba(248, 113, 113, 0.34)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (isInvisPanel) {
          // V14.0 Invis Panel (80×80u rounded-square floor switch; 1× trigger per panel, flips enemy/target visibility!)
          const sz = r * 2;
          const x0 = pk.x - r;
          const y0 = pk.y - r;
          const radCorner = Math.max(4, Math.min(9, r * 0.28));

          ctx.save();
          if (isCollected) ctx.globalAlpha = 0.52;

          // Indigo/violet glow aura (dims once panel has been triggered & turned OFF)
          const glowR = r * (isCollected ? 1.18 : 1.48);
          const glow = ctx.createRadialGradient(pk.x, pk.y, r * 0.15, pk.x, pk.y, glowR);
          glow.addColorStop(0, isCollected ? 'rgba(148, 163, 184, 0.25)' : 'rgba(129, 140, 248, 0.44)');
          glow.addColorStop(1, 'rgba(99, 102, 241, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          // Dark contrast halo around the 80×80u square pad
          drawRoundedRect(ctx, x0, y0, sz, sz, radCorner);
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.90)';
          ctx.lineWidth = 4;
          ctx.stroke();

          // Pad body (split translucent-indigo / ghosted-slate fill representing Invis <-> Visible toggle)
          drawRoundedRect(ctx, x0, y0, sz, sz, radCorner);
          ctx.fillStyle = isCollected ? 'rgba(51, 65, 85, 0.34)' : 'rgba(79, 70, 229, 0.28)';
          ctx.fill();
          ctx.strokeStyle = isSelected ? '#ffffff' : isCollected ? '#94a3b8' : '#818cf8';
          ctx.lineWidth = isSelected ? 2.5 : isCollected ? 1.7 : 2.1;
          if (isCollected) ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Inner inset frame
          const inset = Math.max(3, r * 0.22);
          drawRoundedRect(ctx, x0 + inset, y0 + inset, sz - inset * 2, sz - inset * 2, Math.max(2, radCorner - 2));
          ctx.strokeStyle = isCollected ? 'rgba(148, 163, 184, 0.42)' : 'rgba(199, 210, 254, 0.52)';
          ctx.lineWidth = 1.1;
          ctx.stroke();

          // Center phase emblem (◐ half-solid / half-transparent circle)
          const emR = Math.max(5, r * 0.42);
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, emR, Math.PI / 2, (Math.PI * 3) / 2);
          ctx.closePath();
          ctx.fillStyle = isCollected ? '#cbd5e1' : '#e0e7ff';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, emR, -Math.PI / 2, Math.PI / 2);
          ctx.closePath();
          ctx.fillStyle = isCollected ? 'rgba(148, 163, 184, 0.25)' : 'rgba(99, 102, 241, 0.28)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, emR, 0, Math.PI * 2);
          ctx.strokeStyle = isCollected ? '#94a3b8' : '#c7d2fe';
          ctx.lineWidth = 1.4;
          ctx.stroke();

          ctx.restore();
        } else if (isTypePanel) {
          // V9.2 Hit Type Change Panel (~65u): dual-tone cyan (Pierce) / amber-red (Reflect) disc with ⇄ glyph
          // V13.1 SS Mode: dimmed & marked OFF/SS when Strike Shot ignores Hit Type Change Panels
          const isSsIgnored = !!state.ssMode;
          ctx.save();
          if (isSsIgnored) ctx.globalAlpha = 0.38;

          const glowR = r * (isCollected && !isSsIgnored ? 1.52 : 1.24);
          const glow = ctx.createRadialGradient(pk.x, pk.y, r * 0.2, pk.x, pk.y, glowR);
          glow.addColorStop(0, isSsIgnored ? 'rgba(148, 163, 184, 0.20)' : isCollected ? 'rgba(250, 204, 21, 0.50)' : 'rgba(56, 189, 248, 0.32)');
          glow.addColorStop(1, 'rgba(249, 115, 22, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.90)';
          ctx.lineWidth = 4;
          ctx.stroke();

          // Left semicircle (Pierce cyan) + Right semicircle (Reflect orange-red)
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, Math.PI / 2, (Math.PI * 3) / 2);
          ctx.closePath();
          ctx.fillStyle = isCollected && !isSsIgnored ? 'rgba(14, 165, 233, 0.42)' : 'rgba(14, 165, 233, 0.24)';
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, -Math.PI / 2, Math.PI / 2);
          ctx.closePath();
          ctx.fillStyle = isCollected && !isSsIgnored ? 'rgba(249, 115, 22, 0.42)' : 'rgba(249, 115, 22, 0.24)';
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = isSelected ? '#ffffff' : isSsIgnored ? '#94a3b8' : isCollected ? '#fde047' : '#38bdf8';
          ctx.lineWidth = isSelected || (isCollected && !isSsIgnored) ? 2.5 : 1.8;
          if (isSsIgnored) ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Inner split ring + ⇄ symbol
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r * 0.70, 0, Math.PI * 2);
          ctx.strokeStyle = isCollected && !isSsIgnored ? 'rgba(254, 240, 138, 0.78)' : 'rgba(226, 232, 240, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          const gFont = Math.max(10, Math.min(17, Math.round(r * 0.86)));
          ctx.font = `900 ${gFont}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.90)';
          ctx.strokeText('⇄', pk.x, pk.y + 0.5);
          ctx.fillStyle = isCollected && !isSsIgnored ? '#fef08a' : '#f8fafc';
          ctx.fillText('⇄', pk.x, pk.y + 0.5);
          ctx.restore();
        } else if (isDebuffPanel) {
          // V9.0 Debuff Floor Panel (~65u diameter): crimson-rose hazard disc with downward chevron (▼)
          const glowR = r * (isCollected ? 1.55 : 1.25);
          const glow = ctx.createRadialGradient(pk.x, pk.y, r * 0.2, pk.x, pk.y, glowR);
          glow.addColorStop(0, isCollected ? 'rgba(244, 63, 94, 0.56)' : 'rgba(244, 63, 94, 0.30)');
          glow.addColorStop(1, 'rgba(244, 63, 94, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.90)';
          ctx.lineWidth = 4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.fillStyle = isCollected ? 'rgba(225, 29, 72, 0.38)' : 'rgba(190, 18, 60, 0.22)';
          ctx.fill();
          ctx.strokeStyle = isSelected ? '#38bdf8' : isCollected ? '#fda4af' : '#fb7185';
          ctx.lineWidth = isSelected || isCollected ? 2.5 : 1.9;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r * 0.70, 0, Math.PI * 2);
          ctx.strokeStyle = isCollected ? 'rgba(254, 205, 211, 0.80)' : 'rgba(251, 113, 133, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Downward warning triangle (▼)
          const dr = Math.max(4.5, r * 0.36);
          ctx.beginPath();
          ctx.moveTo(pk.x - dr, pk.y - dr * 0.65);
          ctx.lineTo(pk.x + dr, pk.y - dr * 0.65);
          ctx.lineTo(pk.x, pk.y + dr * 0.95);
          ctx.closePath();
          ctx.fillStyle = isCollected ? '#fff1f2' : '#fda4af';
          ctx.fill();
        } else if (isBuffPanel) {
          // V9.0 Buff Floor Panel (~65u diameter): emerald-cyan concentric disc with upward triangle (▲)
          const glowR = r * (isCollected ? 1.48 : 1.22);
          const glow = ctx.createRadialGradient(pk.x, pk.y, r * 0.25, pk.x, pk.y, glowR);
          glow.addColorStop(0, isCollected ? 'rgba(52, 211, 153, 0.48)' : 'rgba(16, 185, 129, 0.28)');
          glow.addColorStop(1, 'rgba(16, 185, 129, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
          ctx.lineWidth = 4;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.fillStyle = isCollected ? 'rgba(16, 185, 129, 0.32)' : 'rgba(20, 184, 166, 0.18)';
          ctx.fill();
          ctx.strokeStyle = isSelected ? '#38bdf8' : isCollected ? '#fde047' : '#2dd4bf';
          ctx.lineWidth = isSelected || isCollected ? 2.4 : 1.9;
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r * 0.70, 0, Math.PI * 2);
          ctx.strokeStyle = isCollected ? 'rgba(254, 240, 138, 0.72)' : 'rgba(94, 234, 212, 0.55)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Upward buff triangle (▲)
          const dr = Math.max(4.5, r * 0.36);
          ctx.beginPath();
          ctx.moveTo(pk.x, pk.y - dr * 0.95);
          ctx.lineTo(pk.x + dr, pk.y + dr * 0.65);
          ctx.lineTo(pk.x - dr, pk.y + dr * 0.65);
          ctx.closePath();
          ctx.fillStyle = isCollected ? '#fef08a' : '#99f6e4';
          ctx.fill();
        } else if (isPhoton) {
          // Luminous cyan-violet Photon orb (~35u diameter) with value 1..4 inside
          const glowR = r * (isCollected ? 1.85 : 1.5);
          const glow = ctx.createRadialGradient(pk.x, pk.y, r * 0.2, pk.x, pk.y, glowR);
          glow.addColorStop(0, isCollected ? 'rgba(250, 204, 21, 0.55)' : 'rgba(56, 189, 248, 0.45)');
          glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          // Dark contrast halo
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.90)';
          ctx.lineWidth = 3.8;
          ctx.stroke();

          // Luminous inner gradient fill
          const orbGrad = ctx.createRadialGradient(pk.x - r * 0.28, pk.y - r * 0.28, r * 0.1, pk.x, pk.y, r);
          if (isCollected) {
            orbGrad.addColorStop(0, '#fef9c3');
            orbGrad.addColorStop(0.55, '#38bdf8');
            orbGrad.addColorStop(1, '#0284c7');
          } else {
            orbGrad.addColorStop(0, '#e0f2fe');
            orbGrad.addColorStop(0.5, '#0ea5e9');
            orbGrad.addColorStop(1, '#1d4ed8');
          }
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r, 0, Math.PI * 2);
          ctx.fillStyle = orbGrad;
          ctx.fill();

          ctx.strokeStyle = isSelected ? '#ffffff' : isCollected ? '#fde047' : '#7dd3fc';
          ctx.lineWidth = isSelected || isCollected ? 2.2 : 1.6;
          ctx.stroke();

          // Crisp value number (1, 2, 3, 4) centered inside the 35u Photon orb
          const valFont = Math.max(9, Math.min(16, Math.round(r * 1.18)));
          ctx.font = `900 ${valFont}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.lineWidth = 3;
          ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
          ctx.strokeText(String(pk.value || 1), pk.x, pk.y + 0.5);
          ctx.fillStyle = isCollected ? '#fef08a' : '#ffffff';
          ctx.fillText(String(pk.value || 1), pk.x, pk.y + 0.5);
        } else {
          // Spiked circular Mine (~45u diameter)
          const glowR = r * (isCollected ? 1.75 : 1.4);
          const glow = ctx.createRadialGradient(pk.x, pk.y, r * 0.2, pk.x, pk.y, glowR);
          glow.addColorStop(0, isCollected ? 'rgba(251, 146, 60, 0.55)' : 'rgba(239, 68, 68, 0.36)');
          glow.addColorStop(1, 'rgba(239, 68, 68, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, glowR, 0, Math.PI * 2);
          ctx.fill();

          // 8 outer spikes
          const spikeInner = r * 0.82;
          const spikeOuter = r * 1.24;
          ctx.strokeStyle = isSelected ? '#38bdf8' : isCollected ? '#fde047' : '#ef4444';
          ctx.lineWidth = 2.4;
          ctx.lineCap = 'round';
          for (let k = 0; k < 8; k++) {
            const ang = (k * Math.PI) / 4;
            ctx.beginPath();
            ctx.moveTo(pk.x + Math.cos(ang) * spikeInner, pk.y + Math.sin(ang) * spikeInner);
            ctx.lineTo(pk.x + Math.cos(ang) * spikeOuter, pk.y + Math.sin(ang) * spikeOuter);
            ctx.stroke();
          }

          // Dark metallic mine casing + rim
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r * 0.86, 0, Math.PI * 2);
          ctx.fillStyle = isCollected ? '#451a03' : '#18181b';
          ctx.fill();
          ctx.strokeStyle = isSelected ? '#38bdf8' : isCollected ? '#fde047' : '#f87171';
          ctx.lineWidth = isSelected || isCollected ? 2.2 : 1.8;
          ctx.stroke();

          // Glowing orange-red core
          ctx.beginPath();
          ctx.arc(pk.x, pk.y, r * 0.36, 0, Math.PI * 2);
          ctx.fillStyle = isCollected ? '#fde047' : '#f97316';
          ctx.fill();
        }

        // Compact label pill above pickup ("P1", "M1", "BP1", "DP1", or "TC1")
        const tag =
          (pk.label ||
            (isPhoton
              ? `P${i + 1}`
              : isInvisPanel
                ? `IP${i + 1}`
                : isTypePanel
                  ? `TC${i + 1}`
                  : isDebuffPanel
                    ? `DP${i + 1}`
                    : isBuffPanel
                      ? `BP${i + 1}`
                      : `M${i + 1}`)) + (isInvisPanel && isCollected ? ' · OFF' : '');
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 8;
        const ph = 13;
        const px = pk.x - pw / 2;
        const py = pk.y - r - ph - 3;

        drawRoundedRect(ctx, px, py, pw, ph, 5);
        ctx.fillStyle = isCollected
          ? (isPhoton
              ? 'rgba(14, 165, 233, 0.94)'
              : isInvisPanel
                ? 'rgba(79, 70, 229, 0.92)'
                : isTypePanel
                  ? 'rgba(234, 88, 12, 0.95)'
                  : isDebuffPanel
                    ? 'rgba(225, 29, 72, 0.95)'
                    : isBuffPanel
                      ? 'rgba(16, 185, 129, 0.94)'
                      : 'rgba(249, 115, 22, 0.94)')
          : 'rgba(9, 13, 22, 0.86)';
        ctx.fill();
        ctx.strokeStyle = isSelected
          ? '#38bdf8'
          : isCollected
            ? (isDebuffPanel ? '#fda4af' : isInvisPanel ? '#c7d2fe' : '#fef08a')
            : isPhoton
              ? '#38bdf8'
              : isInvisPanel
                ? '#818cf8'
                : isTypePanel
                  ? '#fb923c'
                  : isDebuffPanel
                    ? '#fb7185'
                    : isBuffPanel
                      ? '#2dd4bf'
                      : '#f87171';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = isCollected
          ? (isDebuffPanel || isTypePanel || isInvisPanel ? '#eef2ff' : '#090d16')
          : isPhoton
            ? '#bae6fd'
            : isInvisPanel
              ? '#c7d2fe'
              : isTypePanel
                ? '#fed7aa'
                : isDebuffPanel
                  ? '#fecdd3'
                  : isBuffPanel
                  ? '#99f6e4'
                  : '#fecaca';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, pk.x, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawPowerUpWalls(ctx, puwsPx, arenaRect, mechEval, state) {
      if (!puwsPx || !puwsPx.length) return;
      const usedSet = new Set((mechEval && mechEval.usedPuwIds) || []);

      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < puwsPx.length; i++) {
        const pw = puwsPx[i];
        const isUsed = usedSet.has(pw.id);
        const isSelected = state.selectedPuwId === pw.id;

        // Soft outer luminous glow along the wall segment (zero physical width)
        ctx.beginPath();
        ctx.moveTo(pw.x1, pw.y1);
        ctx.lineTo(pw.x2, pw.y2);
        ctx.strokeStyle = isSelected
          ? 'rgba(56, 189, 248, 0.45)'
          : isUsed
            ? 'rgba(148, 163, 184, 0.25)'
            : 'rgba(245, 158, 11, 0.48)';
        ctx.lineWidth = isSelected ? 11 : isUsed ? 6 : 9;
        ctx.stroke();

        // Dark contrast stroke
        ctx.beginPath();
        ctx.moveTo(pw.x1, pw.y1);
        ctx.lineTo(pw.x2, pw.y2);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.90)';
        ctx.lineWidth = 6.5;
        ctx.stroke();

        // Core Power-Up Wall bar (bright neon amber-gold when ON, dimmed dashed slate-gold when OFF)
        ctx.beginPath();
        ctx.moveTo(pw.x1, pw.y1);
        ctx.lineTo(pw.x2, pw.y2);
        ctx.strokeStyle = isSelected ? '#38bdf8' : isUsed ? '#94a3b8' : '#fbbf24';
        ctx.lineWidth = isUsed ? 3.2 : 4.4;
        if (isUsed) ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Inner hot white-gold highlight when active
        if (!isUsed) {
          ctx.beginPath();
          ctx.moveTo(pw.x1, pw.y1);
          ctx.lineTo(pw.x2, pw.y2);
          ctx.strokeStyle = isSelected ? '#e0f2fe' : '#fef9c3';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }

        // Draggable end-cap handles when selected
        if (isSelected && !state.editWalls) {
          const ends = [
            { x: pw.x1, y: pw.y1 },
            { x: pw.x2, y: pw.y2 },
          ];
          for (let e = 0; e < ends.length; e++) {
            ctx.beginPath();
            ctx.arc(ends[e].x, ends[e].y, 5, 0, Math.PI * 2);
            ctx.fillStyle = '#38bdf8';
            ctx.fill();
            ctx.strokeStyle = '#090d16';
            ctx.lineWidth = 1.8;
            ctx.stroke();
          }
        }

        // Compact label pill just outside the wall edge ("PUW1" or "PUW1 · OFF")
        const tag = isUsed ? `${pw.label} · OFF` : pw.label;
        ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pillW = tw + 8;
        const pillH = 13;
        let lx = pw.midX - pillW / 2;
        let ly = pw.midY - pillH / 2;
        if (pw.wall === 'top') ly = arenaRect.y - pillH - 4;
        else if (pw.wall === 'bottom') ly = arenaRect.y + arenaRect.height + 4;
        else if (pw.wall === 'left') lx = arenaRect.x + 6;
        else if (pw.wall === 'right') lx = arenaRect.x + arenaRect.width - pillW - 6;

        drawRoundedRect(ctx, lx, ly, pillW, pillH, 5);
        ctx.fillStyle = isUsed ? 'rgba(30, 41, 59, 0.90)' : 'rgba(9, 13, 22, 0.92)';
        ctx.fill();
        ctx.strokeStyle = isSelected ? '#38bdf8' : isUsed ? '#64748b' : '#f59e0b';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = isUsed ? '#94a3b8' : '#fde68a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, lx + pillW / 2, ly + pillH / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawManualEnemyHitboxes(ctx, enemiesPx, mechEval, state) {
      if (!enemiesPx || !enemiesPx.length) return;
      const perEnemy = (mechEval && mechEval.perEnemy) || [];

      ctx.save();
      for (let i = 0; i < enemiesPx.length; i++) {
        const en = enemiesPx[i];
        const info = perEnemy[i] || null;
        const isHit = !!(info && info.hit);
        const isShield = en.kind === 'shield';
        const isFanShield = en.kind === 'fan_shield';
        const isAnyShield = isShield || isFanShield;
        const isDefeated = !!en.defeated;
        const isVanishType = !isDefeated && !!en.vanishOnHit;
        const isStartInvis = !isDefeated && !isAnyShield && !!en.startInvisible;
        const isVanished = isDefeated || !!(info && info.vanished);
        const isSelected = state.selectedEnemyId === en.id;
        const isDragging =
          state.activeDrag &&
          (state.activeDrag.type === 'enemy' || state.activeDrag.type === 'enemyResize') &&
          state.activeDrag.enemyId === en.id;
        const r = Math.max(8, en.radius || 22);
        const baseLbl = en.label || (isFanShield ? `F${i + 1}` : isShield ? `S${i + 1}` : `E${i + 1}`);

        const baseColor = isDragging
          ? '#ffffff'
          : isDefeated
            ? 'rgba(100, 116, 139, 0.56)'
            : isVanished
              ? 'rgba(148, 163, 184, 0.58)'
              : isFanShield
                ? (isHit ? '#5eead4' : '#14b8a6')
                : isShield
                  ? (isHit ? '#fde047' : '#eab308')
                  : isStartInvis && !isHit
                    ? 'rgba(165, 180, 252, 0.72)'
                    : isVanishType
                      ? '#c084fc'
                      : isHit
                        ? '#fb923c'
                        : '#f97316';
        const ringColor = isSelected ? '#38bdf8' : baseColor;

        // Soft aura (ghosted/dimmed once vanished or while starting invisible without hit)
        if (!isVanished && !(isStartInvis && !isHit)) {
          const glow = ctx.createRadialGradient(en.x, en.y, r * 0.25, en.x, en.y, r * 1.32);
          if (isFanShield) {
            glow.addColorStop(0, isHit ? 'rgba(45, 212, 191, 0.30)' : 'rgba(20, 184, 166, 0.18)');
            glow.addColorStop(1, 'rgba(20, 184, 166, 0)');
          } else if (isShield) {
            glow.addColorStop(0, isHit ? 'rgba(250, 204, 21, 0.30)' : 'rgba(234, 179, 8, 0.18)');
            glow.addColorStop(1, 'rgba(234, 179, 8, 0)');
          } else if (isVanishType) {
            glow.addColorStop(0, 'rgba(168, 85, 247, 0.22)');
            glow.addColorStop(1, 'rgba(168, 85, 247, 0)');
          } else {
            glow.addColorStop(0, isHit ? 'rgba(249, 115, 22, 0.28)' : 'rgba(249, 115, 22, 0.16)');
            glow.addColorStop(1, 'rgba(249, 115, 22, 0)');
          }
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(en.x, en.y, r * 1.32, 0, Math.PI * 2);
          ctx.fill();
        }

        // V12.0 Smooth-Circle Enemy / Shield / Fan-Warp Hitbox (Bahamut snA=85638: circular profile + hybrid ortho/tangent reflection)
        const traceEnemyShape = () => {
          ctx.beginPath();
          ctx.arc(en.x, en.y, r, 0, Math.PI * 2);
        };

        // Dark outer contrast halo
        traceEnemyShape();
        ctx.strokeStyle = isVanished || (isStartInvis && !isHit) ? 'rgba(4, 7, 14, 0.48)' : 'rgba(4, 7, 14, 0.88)';
        ctx.lineWidth = isVanished || (isStartInvis && !isHit) ? 2.8 : 4.2;
        ctx.stroke();

        // Primary Enemy / Shield / Fan-Warp Hitbox smooth circle perimeter
        traceEnemyShape();
        ctx.fillStyle = isVanished
          ? 'rgba(148, 163, 184, 0.05)'
          : isFanShield
            ? (isSelected ? 'rgba(56, 189, 248, 0.14)' : 'rgba(13, 148, 136, 0.18)')
            : isShield
              ? (isSelected ? 'rgba(56, 189, 248, 0.14)' : 'rgba(202, 138, 4, 0.18)')
              : isStartInvis && !isHit
                ? 'rgba(129, 140, 248, 0.07)'
                : isSelected
                  ? 'rgba(56, 189, 248, 0.10)'
                  : isVanishType
                    ? 'rgba(168, 85, 247, 0.10)'
                    : 'rgba(249, 115, 22, 0.14)';
        ctx.fill();
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = isVanished ? 1.5 : isSelected || isHit || isDragging ? 2.3 : 2.0;
        const isReflectVisual = state.monsterType === 'reflect';
        ctx.setLineDash(
          isVanished
            ? [3, 5]
            : isAnyShield
              ? []
              : isStartInvis && !isHit
                ? [2, 4]
                : isVanishType
                  ? [4, 3]
                  : isReflectVisual
                    ? []
                    : [5, 3]
        );
        ctx.stroke();
        ctx.setLineDash([]);

        // V14.1 Faint diagonal ✕ cross inside defeated/vanished entity (clearly distinct from indigo ◐ Invis!)
        if (isDefeated) {
          const cr = Math.max(4.5, r * 0.36);
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(en.x - cr, en.y - cr);
          ctx.lineTo(en.x + cr, en.y + cr);
          ctx.moveTo(en.x + cr, en.y - cr);
          ctx.lineTo(en.x - cr, en.y + cr);
          ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.75)' : 'rgba(148, 163, 184, 0.50)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }

        // V14.1 Crisp inner shield emblem for 70u Shield/Biton entities
        if (isShield && !isVanished) {
          const sr = Math.max(5.5, r * 0.44);
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(en.x, en.y - sr);
          ctx.lineTo(en.x + sr * 0.84, en.y - sr * 0.56);
          ctx.lineTo(en.x + sr * 0.72, en.y + sr * 0.36);
          ctx.lineTo(en.x, en.y + sr * 0.96);
          ctx.lineTo(en.x - sr * 0.72, en.y + sr * 0.36);
          ctx.lineTo(en.x - sr * 0.84, en.y - sr * 0.56);
          ctx.closePath();
          ctx.fillStyle = isHit ? 'rgba(250, 204, 21, 0.30)' : 'rgba(234, 179, 8, 0.22)';
          ctx.fill();
          ctx.strokeStyle = isSelected ? '#7dd3fc' : '#fde047';
          ctx.lineWidth = 1.3;
          ctx.stroke();
          ctx.restore();
        }

        // V15.0 Crisp 4-blade Fan/Warp emblem for 80u Fan/Warp Shield entities
        if (isFanShield && !isVanished) {
          const fr = Math.max(6.5, r * 0.46);
          ctx.save();
          ctx.translate(en.x, en.y);
          for (let b = 0; b < 4; b++) {
            ctx.rotate(Math.PI / 2);
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.quadraticCurveTo(fr * 0.62, -fr * 0.25, fr * 0.92, -fr * 0.72);
            ctx.quadraticCurveTo(fr * 0.25, -fr * 0.95, 0, -fr * 0.22);
            ctx.closePath();
            ctx.fillStyle = isHit ? 'rgba(94, 234, 212, 0.34)' : 'rgba(20, 184, 166, 0.26)';
            ctx.fill();
            ctx.strokeStyle = isSelected ? '#7dd3fc' : '#5eead4';
            ctx.lineWidth = 1.1;
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.arc(0, 0, Math.max(2.2, fr * 0.20), 0, Math.PI * 2);
          ctx.fillStyle = '#ccfbf1';
          ctx.fill();
          ctx.restore();
        }

        // Draggable right-edge resize handle when selected in Aim mode
        if (isSelected && !state.editWalls && state.interactionTool === 'aim') {
          const hx = en.x + r;
          const hy = en.y;
          ctx.beginPath();
          ctx.arc(hx, hy, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = '#38bdf8';
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }

        // Top label pill ("E1", "S1", "E1 ◐", "E1 ◌", "E1 · OFF", "S1 · -1⚡", etc.)
        let tag = isDefeated
          ? `${baseLbl} · ✕ OFF`
          : `${baseLbl}${isStartInvis ? ' ◐' : ''}${isVanishType ? ' ◌' : ''}`;
        if (!isDefeated && isHit && info) {
          const drained = [];
          if (info.energyConsumed > 0) drained.push(`-${info.energyConsumed}⚡`);
          if (info.photonsConsumed > 0) drained.push(`-${info.photonsConsumed}✨`);
          if (info.minesConsumed > 0) drained.push(`-${info.minesConsumed}💣`);
          if (info.puwConsumed > 0) drained.push(`-LV${info.puwConsumed}🔥`);
          if (isVanished) {
            tag = drained.length > 0 ? `${baseLbl} · ${drained.join(' ')} · OFF` : `${baseLbl} · VANISHED`;
          } else if (drained.length > 0) {
            tag = `${baseLbl} · ${drained.join(' ')}`;
          } else {
            tag = `${baseLbl} · HIT`;
          }
        }
        ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 10;
        const ph = 14;
        const px = en.x - pw / 2;
        const py = en.y - r - ph - 3;

        drawRoundedRect(ctx, px, py, pw, ph, 6);
        ctx.fillStyle = isVanished
          ? 'rgba(30, 41, 59, 0.86)'
          : isFanShield
            ? (isHit ? 'rgba(17, 94, 89, 0.95)' : 'rgba(15, 23, 42, 0.92)')
            : isShield
              ? (isHit ? 'rgba(133, 77, 14, 0.95)' : 'rgba(15, 23, 42, 0.92)')
              : isHit
                ? 'rgba(154, 52, 18, 0.94)'
                : 'rgba(9, 13, 22, 0.90)';
        ctx.fill();
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        ctx.fillStyle = isVanished
          ? '#cbd5e1'
          : isFanShield
            ? '#99f6e4'
            : isShield
              ? '#fef08a'
              : isVanishType
                ? '#e9d5ff'
                : isHit
                  ? '#ffedd5'
                  : '#fdba74';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, en.x, py + ph / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawEnemyHitboxes(ctx, enemiesPx, trajectory, state) {
      if (!enemiesPx.length) return;
      const hitIds = new Set(trajectory.hitEnemyIds || []);
      const isEditEntities = state.interactionTool === 'edit_entities';

      ctx.save();
      for (let i = 0; i < enemiesPx.length; i++) {
        const en = enemiesPx[i];
        const isBoss = en.kind === 'boss';
        const isHit = hitIds.has(en.id);
        const isSelected = state.selectedEntity && state.selectedEntity.type === 'enemy' && state.selectedEntity.id === en.id;

        const baseColor = isBoss ? '#f43f5e' : '#fb923c';
        const strokeColor = isSelected ? '#ffffff' : isHit ? '#fda4af' : baseColor;
        const fillAlpha = isSelected ? 0.24 : isHit ? 0.20 : 0.12;

        // Subtle Minkowski reflection halo in Reflect mode when selected or hit
        if (state.monsterType === 'reflect' && trajectory.ballRadius > 2 && (isSelected || isHit)) {
          ctx.beginPath();
          ctx.arc(en.x, en.y, en.radius + trajectory.ballRadius, 0, Math.PI * 2);
          ctx.strokeStyle = isBoss ? 'rgba(244, 63, 94, 0.35)' : 'rgba(251, 146, 60, 0.32)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // Translucent fill
        ctx.beginPath();
        ctx.arc(en.x, en.y, en.radius, 0, Math.PI * 2);
        ctx.fillStyle = isBoss ? `rgba(244, 63, 94, ${fillAlpha})` : `rgba(251, 146, 60, ${fillAlpha})`;
        ctx.fill();

        // Dark outer halo for readability on any screenshot background
        ctx.beginPath();
        ctx.arc(en.x, en.y, en.radius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
        ctx.lineWidth = isBoss ? 4.8 : 4.2;
        ctx.stroke();

        // Crisp hitbox circle outline
        ctx.beginPath();
        ctx.arc(en.x, en.y, en.radius, 0, Math.PI * 2);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isSelected ? 2.8 : isBoss ? 2.4 : 2.0;
        ctx.stroke();

        // Subtle center dot
        ctx.beginPath();
        ctx.arc(en.x, en.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();

        // Compact pill label at top of circle
        const label = isBoss ? 'BOSS' : `E${i + 1}`;
        ctx.font = '700 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(label).width;
        const pw = tw + 10;
        const ph = 15;
        const px = en.x - pw / 2;
        const py = en.y - en.radius - ph / 2;

        drawRoundedRect(ctx, px, py, pw, ph, 7.5);
        ctx.fillStyle = 'rgba(9, 13, 22, 0.90)';
        ctx.fill();
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = isBoss ? '#fecdd3' : '#fed7aa';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, en.x, py + ph / 2 + 0.5);

        // Interactive resize handle on right perimeter when selected or in Edit Hitboxes mode
        if (isSelected || isEditEntities) {
          const hx = en.x + en.radius;
          const hy = en.y;
          ctx.beginPath();
          ctx.arc(hx, hy, isSelected ? 6.5 : 5, 0, Math.PI * 2);
          ctx.fillStyle = isSelected ? '#ffffff' : strokeColor;
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    _drawWeakPoints(ctx, weakPointsPx, trajectory, state) {
      if (!weakPointsPx.length) return;
      const hitIds = new Set(trajectory.hitWeakPointIds || []);
      const isEditEntities = state.interactionTool === 'edit_entities';

      ctx.save();
      for (let i = 0; i < weakPointsPx.length; i++) {
        const wp = weakPointsPx[i];
        const isHit = hitIds.has(wp.id);
        const isSelected = state.selectedEntity && state.selectedEntity.type === 'weakPoint' && state.selectedEntity.id === wp.id;

        const mainColor = isSelected ? '#ffffff' : isHit ? '#fde047' : '#34d399';
        const glowColor = isHit ? 'rgba(253, 224, 71, 0.42)' : 'rgba(52, 211, 153, 0.30)';

        // Outer soft target glow
        const grad = ctx.createRadialGradient(wp.x, wp.y, wp.radius * 0.2, wp.x, wp.y, wp.radius * 1.65);
        grad.addColorStop(0, glowColor);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(wp.x, wp.y, wp.radius * 1.65, 0, Math.PI * 2);
        ctx.fill();

        // Dark contrast halo
        ctx.beginPath();
        ctx.arc(wp.x, wp.y, wp.radius, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.92)';
        ctx.lineWidth = 4.5;
        ctx.stroke();

        // Primary weak-point circle
        ctx.beginPath();
        ctx.arc(wp.x, wp.y, wp.radius, 0, Math.PI * 2);
        ctx.fillStyle = isHit ? 'rgba(253, 224, 71, 0.24)' : 'rgba(52, 211, 153, 0.16)';
        ctx.fill();
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = isHit || isSelected ? 2.5 : 2.0;
        ctx.stroke();

        // Inner concentric bullseye ring
        if (wp.radius >= 8) {
          ctx.beginPath();
          ctx.arc(wp.x, wp.y, wp.radius * 0.45, 0, Math.PI * 2);
          ctx.strokeStyle = mainColor;
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        // 4 subtle reticle ticks
        const tickIn = wp.radius * 0.72;
        const tickOut = wp.radius * 1.28;
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = 1.5;
        const dirs = [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ];
        for (const [dx, dy] of dirs) {
          ctx.beginPath();
          ctx.moveTo(wp.x + dx * tickIn, wp.y + dy * tickIn);
          ctx.lineTo(wp.x + dx * tickOut, wp.y + dy * tickOut);
          ctx.stroke();
        }

        // Badge label ("WP" or "WP HIT")
        const tag = isHit ? 'WP HIT' : 'WP';
        ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 8;
        const ph = 14;
        const px = wp.x - pw / 2;
        const py = wp.y + wp.radius + 3;

        drawRoundedRect(ctx, px, py, pw, ph, 6);
        ctx.fillStyle = isHit ? 'rgba(250, 204, 21, 0.95)' : 'rgba(9, 13, 22, 0.9)';
        ctx.fill();
        ctx.strokeStyle = mainColor;
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = isHit ? '#090d16' : '#a7f3d0';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, wp.x, py + ph / 2 + 0.5);

        if (isSelected || isEditEntities) {
          ctx.beginPath();
          ctx.arc(wp.x + wp.radius, wp.y, 5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    _drawArenaFrame(ctx, arenaRect, editWalls, activeDrag, state, mechEval, isScreenSharing) {
      ctx.save();
      const x1 = arenaRect.x;
      const y1 = arenaRect.y;
      const x2 = arenaRect.x + arenaRect.width;
      const y2 = arenaRect.y + arenaRect.height;
      const wallMode = (state && state.wallMode) || 'default';
      const showWallGimmickVisuals = !editWalls && !isScreenSharing && wallMode !== 'default';

      if (showWallGimmickVisuals) {
        const sides = [
          { name: 'top', ax: x1, ay: y1, bx: x2, by: y1, mx: (x1 + x2) / 2, my: y1 },
          { name: 'right', ax: x2, ay: y1, bx: x2, by: y2, mx: x2, my: (y1 + y2) / 2 },
          { name: 'bottom', ax: x1, ay: y2, bx: x2, by: y2, mx: (x1 + x2) / 2, my: y2 },
          { name: 'left', ax: x1, ay: y1, bx: x1, by: y2, mx: x1, my: (y1 + y2) / 2 },
        ];
        const drawWallBadge = (cx, cy, text, fg, border, bg) => {
          ctx.save();
          ctx.font = '800 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          const tw = ctx.measureText(text).width;
          const pw = tw + 12;
          const ph = 16;
          drawRoundedRect(ctx, cx - pw / 2, cy - ph / 2, pw, ph, 7);
          ctx.fillStyle = bg || 'rgba(9, 13, 22, 0.94)';
          ctx.fill();
          ctx.strokeStyle = border;
          ctx.lineWidth = 1.25;
          ctx.stroke();
          ctx.fillStyle = fg;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(text, cx, cy + 0.5);
          ctx.restore();
        };

        if (wallMode === 'power_change') {
          const pcwColors = { 1: '#38bdf8', 2: '#facc15', 3: '#f87171' };
          const pcwNames = { 1: 'Blue Lv1', 2: 'Yellow Lv2', 3: 'Red Lv3' };
          const startLv = (state && state.pcwStartLevel) || 1;
          const endLv = (mechEval && mechEval.endingPcwLevel) || startLv;
          const usedSet = new Set((mechEval && mechEval.pcwUsedWalls) || []);
          const baseCol = pcwColors[startLv] || '#38bdf8';

          for (const sd of sides) {
            const isUsed = usedSet.has(sd.name);
            ctx.beginPath();
            ctx.moveTo(sd.ax, sd.ay);
            ctx.lineTo(sd.bx, sd.by);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
            ctx.lineWidth = 6;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(sd.ax, sd.ay);
            ctx.lineTo(sd.bx, sd.by);
            ctx.strokeStyle = baseCol;
            ctx.globalAlpha = isUsed ? 0.55 : 0.96;
            ctx.lineWidth = 3.0;
            if (isUsed) ctx.setLineDash([6, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.globalAlpha = 1;
          }
          drawWallBadge(
            (x1 + x2) / 2,
            y1 - 11,
            endLv !== startLv
              ? `PCW · ${pcwNames[startLv]} → ${pcwNames[endLv]}`
              : `PCW · ${pcwNames[startLv]}`,
            pcwColors[endLv] || baseCol,
            pcwColors[endLv] || baseCol
          );
        } else if (wallMode === 'hit_charge') {
          const chargedSet = new Set((mechEval && mechEval.hcwChargedWalls) || []);
          const endLv = (mechEval && mechEval.endingHcwLevel) || 0;
          for (const sd of sides) {
            const isChg = chargedSet.has(sd.name);
            ctx.beginPath();
            ctx.moveTo(sd.ax, sd.ay);
            ctx.lineTo(sd.bx, sd.by);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
            ctx.lineWidth = 6;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(sd.ax, sd.ay);
            ctx.lineTo(sd.bx, sd.by);
            ctx.strokeStyle = isChg ? '#fbbf24' : '#34d399';
            ctx.lineWidth = isChg ? 3.2 : 2.5;
            ctx.stroke();
          }
          drawWallBadge(
            (x1 + x2) / 2,
            y1 - 11,
            endLv > 0 ? `HCW · 4-Wall Charge (End LV${endLv})` : 'HCW · 4-Wall Charge (LV1→4)',
            endLv > 0 ? '#fde68a' : '#6ee7b7',
            endLv > 0 ? '#fbbf24' : '#34d399'
          );
        } else if (wallMode === 'slip_change') {
          const startSlip = (state && state.scwStartSide) || 'left';
          const endSlip = (mechEval && mechEval.endingSlipSide) || startSlip;
          const cap = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' };
          for (const sd of sides) {
            const isSlip = sd.name === startSlip;
            ctx.beginPath();
            ctx.moveTo(sd.ax, sd.ay);
            ctx.lineTo(sd.bx, sd.by);
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.80)';
            ctx.lineWidth = isSlip ? 7 : 5.5;
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(sd.ax, sd.ay);
            ctx.lineTo(sd.bx, sd.by);
            ctx.strokeStyle = isSlip ? '#22d3ee' : '#f59e0b';
            ctx.lineWidth = isSlip ? 3.4 : 2.3;
            if (isSlip) ctx.setLineDash([10, 6]);
            ctx.stroke();
            ctx.setLineDash([]);
            if (isSlip) {
              drawWallBadge(sd.mx, sd.my, '↷ SLIP', '#a5f3fc', '#22d3ee', 'rgba(8, 47, 73, 0.94)');
            } else {
              drawWallBadge(sd.mx, sd.my, '↻', '#fde68a', '#f59e0b', 'rgba(69, 26, 3, 0.90)');
            }
          }
          if (endSlip && endSlip !== startSlip) {
            drawWallBadge(
              (x1 + x2) / 2,
              y1 - 11,
              `SCW · Slip ${cap[startSlip]} → ${cap[endSlip]}`,
              '#a5f3fc',
              '#22d3ee'
            );
          }
        }
      } else {
        const borderColor = editWalls ? '#fbbf24' : 'rgba(56, 189, 248, 0.78)';

        ctx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
        ctx.lineWidth = editWalls ? 4.5 : 3.5;
        ctx.strokeRect(arenaRect.x, arenaRect.y, arenaRect.width, arenaRect.height);

        ctx.strokeStyle = borderColor;
        ctx.lineWidth = editWalls ? 2.2 : 1.6;
        if (editWalls) ctx.setLineDash([8, 5]);
        ctx.strokeRect(arenaRect.x, arenaRect.y, arenaRect.width, arenaRect.height);
        ctx.setLineDash([]);
      }

      const bLen = Math.min(18, arenaRect.width * 0.08, arenaRect.height * 0.08);
      ctx.strokeStyle = editWalls ? '#fef08a' : showWallGimmickVisuals ? 'rgba(226, 232, 240, 0.85)' : '#38bdf8';
      ctx.lineWidth = editWalls ? 3 : 2.2;

      const corners = [
        [x1, y1, 1, 1],
        [x2, y1, -1, 1],
        [x1, y2, 1, -1],
        [x2, y2, -1, -1],
      ];
      for (const [cx, cy, sx, sy] of corners) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * bLen, cy);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx, cy + sy * bLen);
        ctx.stroke();
      }

      if (editWalls) {
        const handles = [
          { id: 'tl', x: x1, y: y1, corner: true },
          { id: 'tr', x: x2, y: y1, corner: true },
          { id: 'bl', x: x1, y: y2, corner: true },
          { id: 'br', x: x2, y: y2, corner: true },
          { id: 'top', x: (x1 + x2) / 2, y: y1, corner: false },
          { id: 'bottom', x: (x1 + x2) / 2, y: y2, corner: false },
          { id: 'left', x: x1, y: (y1 + y2) / 2, corner: false },
          { id: 'right', x: x2, y: (y1 + y2) / 2, corner: false },
        ];

        for (const h of handles) {
          const isHot = activeDrag && activeDrag.type === 'wall' && activeDrag.handle === h.id;
          ctx.beginPath();
          ctx.arc(h.x, h.y, h.corner ? (isHot ? 9 : 7.5) : isHot ? 7.5 : 6, 0, Math.PI * 2);
          ctx.fillStyle = isHot ? '#fef08a' : '#f59e0b';
          ctx.fill();
          ctx.strokeStyle = '#0b0f17';
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        const msg = 'Drag yellow handles to fine-tune the map walls';
        ctx.font = '600 11.5px Inter, system-ui, sans-serif';
        const tw = ctx.measureText(msg).width;
        const pillW = tw + 22;
        const pillH = 26;
        const px = (x1 + x2) / 2 - pillW / 2;
        const py = y2 + 10;
        drawRoundedRect(ctx, px, py, pillW, pillH, 13);
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.8)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.fillStyle = '#fde68a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(msg, (x1 + x2) / 2, py + pillH / 2);
      }

      ctx.restore();
    }

    /**
     * V13.1 180°-Flipped Back Aim Line: solid thin black guide extending straight behind the ally orb
     * to the opposite arena wall (neutral color regardless of hit type so it never blends with blue/orange bounces).
     */
    _drawBackAimLine(ctx, trajectory, arenaRect, state) {
      const origin = trajectory && trajectory.clampedStart;
      if (!origin || !arenaRect) return;
      const angleDeg =
        trajectory.angleInfo && Number.isFinite(trajectory.angleInfo.angleDeg)
          ? trajectory.angleInfo.angleDeg
          : state.angleDeg;
      const backRay =
        MSAssistant.Physics && typeof MSAssistant.Physics.computeBackAimRay === 'function'
          ? MSAssistant.Physics.computeBackAimRay(origin, angleDeg, arenaRect)
          : null;
      if (!backRay) return;

      const baseWidth = state.lineWidth || 2.8;
      const thinWidth = Math.max(1.4, baseWidth * 0.50);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = 0.94;

      // Subtle light hairline outline so the solid black line stays crisp on dark battle floors too
      ctx.beginPath();
      ctx.moveTo(backRay.from.x, backRay.from.y);
      ctx.lineTo(backRay.to.x, backRay.to.y);
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
      ctx.lineWidth = thinWidth + 1.5;
      ctx.stroke();

      // Solid thin black back-aim line (strictly black regardless of Pierce/Reflect hit type)
      ctx.beginPath();
      ctx.moveTo(backRay.from.x, backRay.from.y);
      ctx.lineTo(backRay.to.x, backRay.to.y);
      ctx.strokeStyle = '#04060a';
      ctx.lineWidth = thinWidth;
      ctx.stroke();

      // Compact black wall-alignment dot with crisp light rim
      ctx.beginPath();
      ctx.arc(backRay.to.x, backRay.to.y, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#04060a';
      ctx.fill();
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.78)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.restore();
    }

    _drawTrajectory(ctx, trajectory, state, alphaScale = 1, emphasized = false) {
      const { segments, bounces, ballRadius } = trajectory;
      const baseWidth = (state.lineWidth || 2.8) + (emphasized ? 0.4 : 0);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (let i = segments.length - 1; i >= 0; i--) {
        const seg = segments[i];
        const colorIdx = seg.bounceIndex != null ? seg.bounceIndex : seg.index;
        // V9.2.1: Strictly Blue during Pierce type, strictly Orange during Reflect type
        const color = getHitTypePathColor(seg.monsterTypeAtSeg);
        const alpha = (state.fadeLateBounces ? Math.max(0.45, 1 - colorIdx * 0.08) : 0.96) * alphaScale;

        ctx.save();
        ctx.globalAlpha = alpha;

        ctx.beginPath();
        ctx.moveTo(seg.from.x, seg.from.y);
        ctx.lineTo(seg.to.x, seg.to.y);
        ctx.strokeStyle = 'rgba(4, 7, 14, 0.88)';
        ctx.lineWidth = baseWidth + 3.4;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(seg.from.x, seg.from.y);
        ctx.lineTo(seg.to.x, seg.to.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = baseWidth;
        if (colorIdx >= 4 && state.dashLateBounces) {
          ctx.setLineDash([8, 6]);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        if (seg.length > 46) {
          this._drawDirectionChevron(ctx, seg, color, baseWidth);
        }

        ctx.restore();
      }

      for (const b of bounces) {
        const nextColor = b.irehan ? '#f43f5e' : getHitTypePathColor(b.monsterTypeAtBounce);
        ctx.save();
        if (alphaScale < 1) ctx.globalAlpha = alphaScale;

        if (ballRadius > 2 && state.showBounceGhosts) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(b.center.x, b.center.y, ballRadius, 0, Math.PI * 2);
          ctx.fillStyle = b.irehan ? 'rgba(244, 63, 94, 0.10)' : 'rgba(255, 255, 255, 0.06)';
          ctx.fill();
          ctx.strokeStyle = nextColor;
          ctx.globalAlpha = b.irehan ? 0.65 : 0.45;
          ctx.lineWidth = b.irehan ? 1.5 : 1.25;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.restore();

          ctx.beginPath();
          ctx.arc(b.contactPoint.x, b.contactPoint.y, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = nextColor;
          ctx.fill();
          ctx.strokeStyle = '#05080f';
          ctx.lineWidth = 1.2;
          ctx.stroke();
        }

        // V12.0 Subtle amber caution ring when a Reflect bounce lands within ~8° of H↔V flip / Defect Angle
        if (b.nearDefectEdge && !b.irehan) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(b.center.x, b.center.y, 14, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.restore();
        }

        // V12.0 Irehan (>90° Tangent Switch) highlight ring & pill badge
        if (b.irehan) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(b.center.x, b.center.y, 15.5, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.85)';
          ctx.lineWidth = 1.8;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          const iLabel = '⚠ IREHAN';
          ctx.font = '800 8.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          const tw = ctx.measureText(iLabel).width;
          const pw = tw + 10;
          const ph = 15;
          const px = b.center.x - pw / 2;
          const py = b.center.y - 28;
          drawRoundedRect(ctx, px, py, pw, ph, 6);
          ctx.fillStyle = 'rgba(136, 19, 55, 0.94)';
          ctx.fill();
          ctx.strokeStyle = '#fb7185';
          ctx.lineWidth = 1.1;
          ctx.stroke();
          ctx.fillStyle = '#ffe4e6';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(iLabel, b.center.x, py + ph / 2 + 0.5);
          ctx.restore();
        }

        if (state.showBounceNumbers) {
          const badgeR = 10;
          ctx.beginPath();
          ctx.arc(b.center.x, b.center.y, badgeR, 0, Math.PI * 2);
          ctx.fillStyle = b.irehan ? '#4c0519' : '#090d16';
          ctx.fill();
          ctx.strokeStyle = nextColor;
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = b.irehan ? '#ffe4e6' : '#f8fafc';
          ctx.font = '700 10.5px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(b.bounceNumber), b.center.x, b.center.y + 0.5);
        } else {
          ctx.beginPath();
          ctx.arc(b.center.x, b.center.y, 4.2, 0, Math.PI * 2);
          ctx.fillStyle = nextColor;
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
        ctx.restore();
      }

      if (alphaScale < 1) ctx.globalAlpha = alphaScale;

      // V12.2 Clean solid cut-off & dead-centre exit dots for Tele-Tunnel transits (no dashed jump line!)
      const tunnelTransits = (trajectory && trajectory.tunnelTransits) || [];
      for (let ti = 0; ti < tunnelTransits.length; ti++) {
        const tr = tunnelTransits[ti];
        const tColor = getHitTypePathColor(tr.hitType);
        if (tr.entryPoint) {
          ctx.beginPath();
          ctx.arc(tr.entryPoint.x, tr.entryPoint.y, 4.6, 0, Math.PI * 2);
          ctx.fillStyle = '#090d16';
          ctx.fill();
          ctx.strokeStyle = tColor;
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
        if (tr.exitPoint) {
          ctx.beginPath();
          ctx.arc(tr.exitPoint.x, tr.exitPoint.y, 4.6, 0, Math.PI * 2);
          ctx.fillStyle = tColor;
          ctx.fill();
          ctx.strokeStyle = '#090d16';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }

      // V16.0 Clean entry/exit portal dots for Slip-Change Wall transits (no cross-map connecting line!)
      const slipTransits = (trajectory && trajectory.slipTransits) || [];
      for (let si = 0; si < slipTransits.length; si++) {
        const tr = slipTransits[si];
        const sColor = getHitTypePathColor(tr.hitType);
        if (tr.entryPoint) {
          ctx.beginPath();
          ctx.arc(tr.entryPoint.x, tr.entryPoint.y, 4.8, 0, Math.PI * 2);
          ctx.fillStyle = '#090d16';
          ctx.fill();
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }
        if (tr.exitPoint) {
          ctx.beginPath();
          ctx.arc(tr.exitPoint.x, tr.exitPoint.y, 4.8, 0, Math.PI * 2);
          ctx.fillStyle = sColor;
          ctx.fill();
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }

      const lastSeg = segments[segments.length - 1];
      if (trajectory.sandwiched) {
        const sw = trajectory.sandwiched;
        const sx = sw.x;
        const sy = sw.y;

        // V10 Sandwich (卡點) Impact Burst & Gap Marker
        const burstR = Math.max(16, ballRadius * 0.95);
        const burstGrad = ctx.createRadialGradient(sx, sy, 2, sx, sy, burstR * 1.45);
        burstGrad.addColorStop(0, 'rgba(254, 240, 138, 0.78)');
        burstGrad.addColorStop(0.5, 'rgba(249, 115, 22, 0.42)');
        burstGrad.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = burstGrad;
        ctx.beginPath();
        ctx.arc(sx, sy, burstR * 1.45, 0, Math.PI * 2);
        ctx.fill();

        // 8-point kinetic impact starburst inside the gap
        ctx.save();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2.0;
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4;
          const inner = 5;
          const outer = k % 2 === 0 ? 14 : 10;
          ctx.beginPath();
          ctx.moveTo(sx + Math.cos(ang) * inner, sy + Math.sin(ang) * inner);
          ctx.lineTo(sx + Math.cos(ang) * outer, sy + Math.sin(ang) * outer);
          ctx.stroke();
        }
        ctx.restore();

        // Core sandwiched orb marker
        ctx.beginPath();
        ctx.arc(sx, sy, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = '#fb923c';
        ctx.fill();
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        // Crisp "卡點 SANDWICH" label pill above the gap
        const tag = `卡點 ${sw.pairLabel}`;
        ctx.font = '800 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        const tw = ctx.measureText(tag).width;
        const pw = tw + 12;
        const ph = 17;
        const px = sx - pw / 2;
        const py = sy - 26 - ph / 2;
        drawRoundedRect(ctx, px, py, pw, ph, 7);
        ctx.fillStyle = 'rgba(154, 52, 18, 0.96)';
        ctx.fill();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.fillStyle = '#fef08a';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, sx, py + ph / 2 + 0.5);
      } else if (lastSeg) {
        const endColor = getHitTypePathColor(lastSeg.monsterTypeAtSeg);
        ctx.beginPath();
        ctx.arc(lastSeg.to.x, lastSeg.to.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#090d16';
        ctx.fill();
        ctx.strokeStyle = endColor;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.restore();
    }

    _drawDirectionChevron(ctx, seg, color, lineWidth) {
      const mx = (seg.from.x + seg.to.x) / 2;
      const my = (seg.from.y + seg.to.y) / 2;
      const angle = Math.atan2(seg.dy, seg.dx);
      const size = Math.max(6, lineWidth * 2.3);

      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(angle);

      ctx.beginPath();
      ctx.moveTo(-size * 0.7, -size * 0.65);
      ctx.lineTo(size * 0.55, 0);
      ctx.lineTo(-size * 0.7, size * 0.65);

      ctx.strokeStyle = 'rgba(4, 7, 14, 0.9)';
      ctx.lineWidth = lineWidth + 2.6;
      ctx.stroke();

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.8, lineWidth * 0.85);
      ctx.stroke();
      ctx.restore();
    }

    _drawAimHandle(ctx, start, handlePos, state) {
      ctx.save();
      const isDraggingAim = state.activeDrag && state.activeDrag.type === 'aim';
      const isHovered = !!state.aimHandleHovered || !!state.aimOnlyMode;
      const r = isDraggingAim ? 14.5 : isHovered ? 13 : 11.5;

      const isReflect = state.monsterType === 'reflect';
      const handleColor = isReflect ? REFLECT_PATH_COLOR : PIERCE_PATH_COLOR;

      if (isDraggingAim || isHovered) {
        ctx.beginPath();
        ctx.arc(handlePos.x, handlePos.y, r + 5, 0, Math.PI * 2);
        ctx.fillStyle = isReflect ? 'rgba(251, 146, 60, 0.22)' : 'rgba(56, 189, 248, 0.22)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(handlePos.x, handlePos.y, r, 0, Math.PI * 2);
      ctx.fillStyle = isReflect ? 'rgba(251, 146, 60, 0.26)' : 'rgba(56, 189, 248, 0.24)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(4, 7, 14, 0.92)';
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(handlePos.x, handlePos.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = isDraggingAim || isHovered ? '#ffffff' : handleColor;
      ctx.lineWidth = isDraggingAim || isHovered ? 2.6 : 2.2;
      ctx.stroke();

      // Subtle crosshair ticks inside knob so it stands out cleanly over overlapping entities
      ctx.beginPath();
      ctx.moveTo(handlePos.x - r * 0.55, handlePos.y);
      ctx.lineTo(handlePos.x - 4.2, handlePos.y);
      ctx.moveTo(handlePos.x + 4.2, handlePos.y);
      ctx.lineTo(handlePos.x + r * 0.55, handlePos.y);
      ctx.moveTo(handlePos.x, handlePos.y - r * 0.55);
      ctx.lineTo(handlePos.x, handlePos.y - 4.2);
      ctx.moveTo(handlePos.x, handlePos.y + 4.2);
      ctx.lineTo(handlePos.x, handlePos.y + r * 0.55);
      ctx.strokeStyle = handleColor;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(handlePos.x, handlePos.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.restore();
    }

    _drawMonsterOrb(ctx, start, ballRadius, state) {
      ctx.save();
      const isDraggingBall = state.activeDrag && state.activeDrag.type === 'ball';
      const displayR = Math.max(12, ballRadius);

      const isReflect = state.monsterType === 'reflect';
      const orbColor = isReflect ? REFLECT_PATH_COLOR : PIERCE_PATH_COLOR;
      const glow = ctx.createRadialGradient(start.x, start.y, displayR * 0.2, start.x, start.y, displayR * 1.65);
      glow.addColorStop(
        0,
        isReflect
          ? (isDraggingBall ? 'rgba(251, 146, 60, 0.45)' : 'rgba(249, 115, 22, 0.28)')
          : (isDraggingBall ? 'rgba(56, 189, 248, 0.42)' : 'rgba(34, 211, 238, 0.26)')
      );
      glow.addColorStop(1, isReflect ? 'rgba(249, 115, 22, 0)' : 'rgba(34, 211, 238, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(start.x, start.y, displayR * 1.65, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(start.x, start.y, displayR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(4, 7, 14, 0.9)';
      ctx.lineWidth = 4.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(start.x, start.y, displayR, 0, Math.PI * 2);
      ctx.strokeStyle = isDraggingBall ? '#fde047' : orbColor;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      const ch = 6;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(start.x - ch, start.y);
      ctx.lineTo(start.x + ch, start.y);
      ctx.moveTo(start.x, start.y - ch);
      ctx.lineTo(start.x, start.y + ch);
      ctx.stroke();

      ctx.restore();
    }

    _drawTargetPins(ctx, pinsPx, targetEval, state) {
      if (!pinsPx || !pinsPx.length) return;
      ctx.save();

      // Subtle dashed guide arrows connecting T1 -> T2 -> ... in strict order mode
      if (state.targetOrderMode === 'ordered' && pinsPx.length >= 2) {
        ctx.save();
        ctx.strokeStyle = 'rgba(52, 211, 153, 0.34)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 5]);
        for (let i = 0; i < pinsPx.length - 1; i++) {
          const a = pinsPx[i];
          const b = pinsPx[i + 1];
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();

          // Small directional arrowhead at midpoint
          const mx = (a.x + b.x) / 2;
          const my = (a.y + b.y) / 2;
          const ang = Math.atan2(b.y - a.y, b.x - a.x);
          ctx.save();
          ctx.translate(mx, my);
          ctx.rotate(ang);
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(-5, -4);
          ctx.lineTo(4, 0);
          ctx.lineTo(-5, 4);
          ctx.strokeStyle = 'rgba(110, 231, 183, 0.65)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }
        ctx.restore();
      }

      const perTarget = (targetEval && targetEval.perTarget) || [];
      for (let i = 0; i < pinsPx.length; i++) {
        const pin = pinsPx[i];
        const hitInfo = perTarget[i] || null;
        this._drawTargetPin(ctx, pin, i, pinsPx.length, hitInfo, state);
      }
      ctx.restore();
    }

    _drawTargetPin(ctx, pin, index, totalCount, hitInfo, state) {
      ctx.save();
      const isDragging =
        state.activeDrag &&
        (state.activeDrag.type === 'targetPin' || state.activeDrag.type === 'targetPinResize') &&
        state.activeDrag.pinId === pin.id;
      const isSelected = state.selectedTargetPinId === pin.id;
      const isEnergyMode = !!(hitInfo && hitInfo.energyNeeded != null);
      const energyNeeded = isEnergyMode ? hitInfo.energyNeeded : 0;
      const isDrainOnly = isEnergyMode && energyNeeded === 0;
      const isHit = !!(hitInfo && hitInfo.hit);
      const isDefeated = !!pin.defeated;
      const isVanishType = !isDefeated && !!pin.vanishOnHit;
      const isVanished = isDefeated || !!(hitInfo && hitInfo.vanished);
      const isStartInvis = !isDefeated && !!pin.startInvisible;
      const isSatisfied = !isDefeated && (isEnergyMode ? (energyNeeded > 0 ? !!(hitInfo && hitInfo.satisfied) : false) : isHit);

      // True adjustable target radius — exact match to V4.4 strict line-touch hitRadius
      const targetR = Math.max(2.5, pin.displayToleranceR || 12);
      const mainColor = isDragging
        ? '#ffffff'
        : isDefeated
          ? 'rgba(100, 116, 139, 0.56)'
          : isVanished && !isSatisfied
            ? 'rgba(148, 163, 184, 0.62)'
            : isDrainOnly
              ? (hitInfo && hitInfo.energizedHits > 0 ? '#fb923c' : '#f97316')
              : isSatisfied
                ? '#fde047'
                : isStartInvis
                  ? '#a5b4fc'
                  : isVanishType
                    ? '#c084fc'
                    : '#34d399';
      const ringColor = isSelected ? '#38bdf8' : mainColor;
      const glowColor = isDefeated
        ? 'rgba(100, 116, 139, 0)'
        : isDrainOnly
          ? 'rgba(249, 115, 22, 0.30)'
          : isSatisfied
            ? 'rgba(250, 204, 21, 0.38)'
            : isStartInvis
              ? 'rgba(129, 140, 248, 0.22)'
              : isVanishType
                ? 'rgba(192, 132, 252, 0.24)'
                : 'rgba(52, 211, 153, 0.28)';

      // Soft outer glow proportional to true target size
      if (!isDefeated) {
        const glowR = Math.max(10, targetR * 1.45);
        const glow = ctx.createRadialGradient(pin.x, pin.y, targetR * 0.15, pin.x, pin.y, glowR);
        glow.addColorStop(0, glowColor);
        glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(pin.x, pin.y, glowR, 0, Math.PI * 2);
        ctx.fill();
      }

      // V12.0 Smooth-Circle Target Hitbox (Bahamut snA=85638: circular profile + hybrid ortho/tangent reflection)
      const traceTargetShape = () => {
        ctx.beginPath();
        ctx.arc(pin.x, pin.y, targetR, 0, Math.PI * 2);
      };

      // Dark outer contrast halo at exact smooth target perimeter
      traceTargetShape();
      ctx.strokeStyle = isDefeated ? 'rgba(4, 7, 14, 0.45)' : 'rgba(4, 7, 14, 0.90)';
      ctx.lineWidth = targetR < 8 ? 3.2 : isDefeated ? 2.8 : 4.2;
      ctx.stroke();

      // Primary smooth target perimeter
      traceTargetShape();
      ctx.fillStyle = isDefeated
        ? 'rgba(100, 116, 139, 0.05)'
        : isDrainOnly
          ? 'rgba(249, 115, 22, 0.16)'
          : isSatisfied
            ? 'rgba(250, 204, 21, 0.20)'
            : isStartInvis
              ? 'rgba(129, 140, 248, 0.08)'
              : isSelected
                ? 'rgba(56, 189, 248, 0.16)'
                : isVanishType
                  ? 'rgba(168, 85, 247, 0.14)'
                  : 'rgba(16, 185, 129, 0.16)';
      ctx.fill();
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = isDefeated ? 1.4 : isSelected || isSatisfied || isDragging ? 2.2 : 1.8;
      if (isDefeated) ctx.setLineDash([3, 5]);
      else if (isDrainOnly) ctx.setLineDash([4, 3]);
      else if (isStartInvis && !isSatisfied) ctx.setLineDash([2, 4]);
      else if (isVanishType) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Subtle inner precision crosshair (or diagonal ✕ when defeated/vanished off field!)
      if (isDefeated) {
        const cr = Math.max(3.5, Math.min(targetR * 0.55, 8));
        ctx.strokeStyle = isSelected ? 'rgba(56, 189, 248, 0.78)' : 'rgba(148, 163, 184, 0.52)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(pin.x - cr, pin.y - cr);
        ctx.lineTo(pin.x + cr, pin.y + cr);
        ctx.moveTo(pin.x + cr, pin.y - cr);
        ctx.lineTo(pin.x - cr, pin.y + cr);
        ctx.stroke();
      } else {
        const crossR = Math.min(targetR * 0.55, 7);
        if (crossR >= 2.2) {
          ctx.strokeStyle = mainColor;
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(pin.x - crossR, pin.y);
          ctx.lineTo(pin.x + crossR, pin.y);
          ctx.moveTo(pin.x, pin.y - crossR);
          ctx.lineTo(pin.x, pin.y + crossR);
          ctx.stroke();
        }

        // Center pinpoint dot (or crisp number when circle is roomy enough)
        if (targetR >= 12) {
          ctx.fillStyle = isDrainOnly ? '#ffedd5' : isSatisfied ? '#fef9c3' : '#ecfdf5';
          ctx.font = '800 10.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(index + 1), pin.x, pin.y + 0.5);
        } else {
          ctx.beginPath();
          ctx.arc(pin.x, pin.y, Math.min(2.2, Math.max(1.2, targetR * 0.3)), 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        }
      }

      // Draggable edge resize handle on the selected target pin's right perimeter
      if (isSelected && !state.editWalls && state.interactionTool === 'aim') {
        const hx = pin.x + targetR;
        const hy = pin.y;
        ctx.beginPath();
        ctx.arc(hx, hy, targetR < 8 ? 4.2 : 5.2, 0, Math.PI * 2);
        ctx.fillStyle = '#38bdf8';
        ctx.fill();
        ctx.strokeStyle = '#090d16';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Compact label pill below circle
      let tag;
      if (isDefeated) {
        tag = `T${index + 1} · ✕ OFF`;
      } else if (isEnergyMode) {
        if (isDrainOnly) {
          tag = hitInfo.energizedHits > 0 ? `E${index + 1} -${hitInfo.energizedHits}⚡` : `E${index + 1}`;
        } else {
          const gotE = hitInfo.energizedHits || 0;
          tag = isSatisfied ? `★ T${index + 1} ${gotE}/${energyNeeded}⚡` : `T${index + 1} ${gotE}/${energyNeeded}⚡`;
        }
      } else if (isHit && hitInfo && (hitInfo.energyDelivered > 0 || hitInfo.photonsDelivered > 0 || hitInfo.minesDelivered > 0)) {
        const resParts = [];
        if (hitInfo.energyDelivered > 0) resParts.push(`${hitInfo.energyDelivered}⚡`);
        if (hitInfo.photonsDelivered > 0) resParts.push(`${hitInfo.photonsDelivered}✨`);
        if (hitInfo.minesDelivered > 0) resParts.push(`${hitInfo.minesDelivered}💣`);
        tag = `★ T${index + 1} · ${resParts.join(' ')}${isVanished ? ' · OFF' : ''}`;
      } else {
        const labelBase = `T${index + 1}${isStartInvis ? ' ◐' : ''}${isVanishType ? ' ◌' : ''}`;
        tag = isHit ? `★ ${labelBase} · ${hitInfo.bouncesBeforeHit}B${isVanished ? ' · OFF' : ''}` : labelBase;
      }
      ctx.font = '800 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      const tw = ctx.measureText(tag).width;
      const pw = tw + 10;
      const ph = 15;
      const px = pin.x - pw / 2;
      const py = pin.y + targetR + 5;

      drawRoundedRect(ctx, px, py, pw, ph, 7);
      ctx.fillStyle = isDefeated
        ? 'rgba(30, 41, 59, 0.88)'
        : isDrainOnly
          ? 'rgba(9, 13, 22, 0.90)'
          : isSatisfied
            ? 'rgba(250, 204, 21, 0.95)'
            : 'rgba(9, 13, 22, 0.92)';
      ctx.fill();
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.fillStyle = isDefeated ? '#94a3b8' : isDrainOnly ? '#fdba74' : isSatisfied ? '#090d16' : '#a7f3d0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, pin.x, py + ph / 2 + 0.5);

      ctx.restore();
    }

    _drawCanvasHudPill(ctx, arenaRect, trajectory, state) {
      ctx.save();
      const angleInfo = trajectory.angleInfo;
      const wpHits = (trajectory.hitWeakPointIds || []).length;
      const wpSuffix = wpHits > 0 ? `  ·  ★ ${wpHits} WP HIT` : '';

      let text = `${angleInfo.angleDeg.toFixed(1)}°  ·  ${angleInfo.fromHorizontalDeg.toFixed(1)}° H  ·  ${state.maxBounces}B${wpSuffix}`;
      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      let tw = ctx.measureText(text).width;
      if (tw + 32 > arenaRect.width) {
        text = `${angleInfo.angleDeg.toFixed(1)}° · ${state.maxBounces}B${wpHits > 0 ? ` · ★${wpHits}` : ''}`;
        tw = ctx.measureText(text).width;
      }
      const pillW = tw + 18;
      const pillH = 25;
      const px = arenaRect.x + 10;
      const py = arenaRect.y + 10;

      drawRoundedRect(ctx, px, py, pillW, pillH, 8);
      ctx.fillStyle = 'rgba(9, 13, 22, 0.85)';
      ctx.fill();
      ctx.strokeStyle = wpHits > 0 ? 'rgba(250, 204, 21, 0.75)' : 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = wpHits > 0 ? '#fef08a' : '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, px + 9, py + pillH / 2 + 0.5);
      ctx.restore();
    }
  }

  MSAssistant.Renderer = {
    CanvasRenderer,
    PIERCE_PATH_COLOR,
    REFLECT_PATH_COLOR,
    LAUNCHER_PIERCE_COLOR,
    LAUNCHER_REFLECT_COLOR,
    SEGMENT_COLORS,
    VISION_PIERCE_STYLES,
    VISION_REFLECT_STYLES,
    VISION_PATH_STYLES,
    getSegmentColor,
    getHitTypePathColor,
    getLauncherPathColor,
    getVisionPathStyle,
    resolveVisionPathVisibility,
  };
})(window);
