(function (global) {
  'use strict';

  const { Physics, Vision, Backdrop, Renderer, StageLibrary } = global.MSAssistant;

  const STORAGE_KEY = 'strikeline_ms_state_v7_2';

  // Official Monster Strike Stage Unit Geometry (exact ratios independent of screenshot resolution)
  const MS_ARENA_W_UNITS = 640; // Upper/bottom wall span
  const MS_ARENA_H_UNITS = 720; // Side wall span (9:8 H:W, 8:9 W:H)
  const MS_ARENA_W_TO_H = MS_ARENA_W_UNITS / MS_ARENA_H_UNITS; // 8 / 9 = 0.888888...
  const MS_ARENA_H_TO_W = MS_ARENA_H_UNITS / MS_ARENA_W_UNITS; // 9 / 8 = 1.125
  const MS_ALLY_RADIUS_UNITS = 30; // Strict 24:1 side-wall-to-orb-radius ratio (720 / 30 = 24)
  const MS_SIDE_WALL_TO_ORB_RATIO = MS_ARENA_H_UNITS / MS_ALLY_RADIUS_UNITS; // 24
  const FIXED_ALLY_RADIUS_PCT = (MS_ALLY_RADIUS_UNITS / MS_ARENA_W_UNITS) * 100; // 4.6875% of 640u width
  const MS_TILE_UNITS = 80; // Standard 80x80u square tile (EC & Block)
  const FIXED_EC_SIZE_PCT = (MS_TILE_UNITS / MS_ARENA_W_UNITS) * 100; // 12.5% of 640u width (1/8 W, 1/9 H)
  const DEFAULT_BLOCK_SIZE_PCT = (MS_TILE_UNITS / MS_ARENA_W_UNITS) * 100; // 12.5% (80x80u)
  const MAX_OBSTACLES = 64; // Supports full dense 8x9 block layouts (V11.2)
  // Stage Pickups & Floor Mechanics (ratio-scaled to 640u arena width)
  const MS_PHOTON_DIAMETER_UNITS = 45; // 45u diameter Photon orb (matches Mine, values 1..4)
  const MS_PHOTON_RADIUS_UNITS = MS_PHOTON_DIAMETER_UNITS / 2; // 22.5u radius
  const MS_MINE_DIAMETER_UNITS = 45; // 45u diameter Mine (max 4 held, uses 1 per enemy hit)
  const MS_MINE_RADIUS_UNITS = MS_MINE_DIAMETER_UNITS / 2; // 22.5u radius
  const MS_PANEL_DIAMETER_UNITS = 65; // ~65u diameter Floor Panel
  const MS_PANEL_RADIUS_UNITS = MS_PANEL_DIAMETER_UNITS / 2; // 32.5u radius
  const MS_INVIS_PANEL_DIAMETER_UNITS = 80; // V14.0 80u Invis Panel (1x visibility toggle)
  const MS_INVIS_PANEL_RADIUS_UNITS = MS_INVIS_PANEL_DIAMETER_UNITS / 2; // 40u half-width
  const MS_SHIELD_DIAMETER_UNITS = 70; // V14.1 70u default Shield / Biton diameter (always visible)
  const DEFAULT_SHIELD_RADIUS_PCT = Number((((MS_SHIELD_DIAMETER_UNITS / 2) / MS_ARENA_W_UNITS) * 100).toFixed(1)); // 5.5% radius (~70u)
  const MS_FAN_SHIELD_DIAMETER_UNITS = 80; // V15.0 80u default Fan / Warp Shield diameter (identical to Shield/Biton, larger size)
  const DEFAULT_FAN_SHIELD_RADIUS_PCT = Number((((MS_FAN_SHIELD_DIAMETER_UNITS / 2) / MS_ARENA_W_UNITS) * 100).toFixed(2)); // 6.25% radius (exact 80u)

  const DEFAULT_ARENA_9_16 = { left: 0.03, top: 0.145, right: 0.97, bottom: 0.73984 };

  const ROUTE_PLAN_COLORS = ['#38bdf8', '#c084fc', '#fb923c', '#34d399', '#f472b6'];
  const VALID_STEP_TYPES = ['pickup_photon', 'pickup_mine', 'touch_ally', 'hit_ec', 'charge_puw', 'reach_pcw', 'charge_hcw', 'slip_wall', 'hit_panel', 'hit_type_panel', 'hit_invis_panel', 'use_tunnel', 'hit_detection_line', 'hit_wall', 'hit_enemy', 'hit_target', 'sandwich'];
  const VALID_LAUNCHER_MODES = ['flip180', 'reflectY', 'reflectX'];
  const LAUNCHER_MODE_LABELS = { flip180: '180° Flip', reflectY: 'Reflect Y', reflectX: 'Reflect X' };
  const TUNNEL_COLORS = ['red', 'blue', 'yellow', 'purple'];
  const TUNNEL_COLOR_LABELS = { red: 'R', blue: 'B', yellow: 'Y', purple: 'P' };
  const TUNNEL_COLOR_NAMES = { red: 'Red', blue: 'Blue', yellow: 'Yellow', purple: 'Purple' };

  function sanitizeRouteStep(st, idx) {
    const rawRefs = Array.isArray(st.refs)
      ? st.refs.filter((r) => typeof r === 'string' && r && r !== 'any')
      : [];
    const uniqueRefs = Array.from(new Set(rawRefs));
    const ref = typeof st.ref === 'string' && st.ref ? st.ref : 'any';
    const count = Physics.clamp(Math.round(Number(st.minCount != null ? st.minCount : st.count) || 1), 1, 16);
    const rangeMode =
      st.type === 'pickup_photon' && ['range', 'gt', 'gte'].includes(st.rangeMode)
        ? st.rangeMode
        : st.type === 'pickup_photon' && st.maxCount != null
          ? 'range'
          : null;
    const maxCount =
      st.type === 'pickup_photon' && rangeMode === 'range'
        ? Physics.clamp(Math.round(Number(st.maxCount != null ? st.maxCount : count)), count, 16)
        : null;
    const reqEnergy = st.type === 'hit_target' && !!st.reqEnergy;
    const reqMine = st.type === 'hit_target' && !!st.reqMine;
    const reqPhoton = st.type === 'hit_target' && !!st.reqPhoton;
    const reqPhotonMode =
      reqPhoton && ['gte', 'exact', 'range'].includes(st.reqPhotonMode) ? st.reqPhotonMode : 'gte';
    const reqPhotonMin = reqPhoton ? Physics.clamp(Math.round(Number(st.reqPhotonMin) || 1), 1, 16) : 1;
    const reqPhotonMax =
      reqPhoton && reqPhotonMode === 'range'
        ? Physics.clamp(Math.round(Number(st.reqPhotonMax != null ? st.reqPhotonMax : reqPhotonMin)), reqPhotonMin, 16)
        : null;
    const canHaveWallReq = st.type === 'hit_target' || st.type === 'hit_enemy' || st.type === 'sandwich';
    const reqPcwLevel = canHaveWallReq && st.reqPcwLevel ? Physics.clamp(Math.round(Number(st.reqPcwLevel) || 0), 0, 3) : 0;
    const reqHcwLevel = canHaveWallReq && st.reqHcwLevel ? Physics.clamp(Math.round(Number(st.reqHcwLevel) || 0), 0, 4) : 0;
    const clampedCount =
      st.type === 'charge_puw' || st.type === 'charge_hcw'
        ? Physics.clamp(count, 1, 4)
        : st.type === 'reach_pcw' || st.type === 'touch_ally'
          ? Physics.clamp(count, 1, 3)
          : count;
    const actor = st.actor === 'launcher' ? 'launcher' : 'ally';
    return {
      id: typeof st.id === 'string' && st.id ? st.id : `rp_${idx}_${Date.now()}`,
      actor,
      type: st.type,
      count: clampedCount,
      minCount: clampedCount,
      maxCount,
      rangeMode,
      ref,
      refs: st.type === 'hit_enemy' ? uniqueRefs : st.type === 'sandwich' ? uniqueRefs.slice(0, 2) : [],
      matchMode: st.matchMode === 'any' ? 'any' : 'all',
      reqEnergy,
      reqMine,
      reqPhoton,
      reqPhotonMode,
      reqPhotonMin,
      reqPhotonMax,
      reqPcwLevel,
      reqHcwLevel,
      anyOrderWithPrev: idx > 0 && !!st.anyOrderWithPrev,
      avoidEnemy: !!st.avoidEnemy,
      avoidTarget: !!st.avoidTarget,
      avoidDebuff: !!st.avoidDebuff,
      alsoType: ['none', 'mine', 'photon', 'ec', 'puw', 'panel', 'invis_panel', 'detection_line'].includes(st.alsoType) ? st.alsoType : 'none',
      alsoCount: Physics.clamp(Math.round(Number(st.alsoCount) || 1), 1, 6),
    };
  }

  function createDefaultRoutePlans() {
    return [{ id: 'route_a', name: 'Route A', steps: [] }];
  }

  function getDefaultState() {
    return {
      arenaNorm: { ...DEFAULT_ARENA_9_16 },
      ballNorm: { u: 0.32, v: 0.78 },
      angleDeg: 54.0,
      maxBounces: 5,
      monsterType: 'pierce', // 'pierce' (Blue) | 'reflect' (Orange, stepped hitboxes & Sandwiching 卡點)
      ssMode: false, // V13.1 SS Mode: ignores Hit Type Change Panels (TC) while Strike Shot is active
      wallMode: 'default', // V16.0 'default' | 'power_change' | 'hit_charge' | 'slip_change'
      pcwStartLevel: 1, // 1=Blue, 2=Yellow, 3=Red
      scwStartSide: 'left', // 'top' | 'right' | 'bottom' | 'left'
      ballRadiusPct: FIXED_ALLY_RADIUS_PCT,
      // V7.1 Separate Targets / Weak Points (route goals) vs Enemy Hitboxes (drain resources before WP inside)
      targetPins: [], // [{ id, u, v, radiusPct }, ...] up to 8
      selectedTargetPinId: null,
      enemies: [], // [{ id, u, v, radiusPct }, ...] up to 12
      selectedEnemyId: null,
      // Manual Strict-Square Blocks & Energy Containers (80x80u = 12.5% W, Anti-Block ON by default)
      obstacles: [], // [{ id, kind: 'block'|'energy_container', u, v, sizePct, charges }]
      selectedObstacleId: null,
      antiBlock: true,
      // Manual Stage Pickups & Split Floor Panels: Photons (45u), Mines (45u), Buff/Debuff Panels (65u)
      pickups: [], // [{ id, kind: 'photon'|'mine'|'panel_buff'|'panel_debuff', u, v, value: 1|2|3|4 }]
      selectedPickupId: null,
      // V9.0 Wall-Mounted Power-Up Walls (zero thickness, sticks to wall)
      puws: [], // [{ id, wall: 'top'|'bottom'|'left'|'right', pos: 0..1, lengthPct: 0.08..1.0 }]
      selectedPuwId: null,
      // V11.3 Vision-Based Cannons (80x80u square pads; touching 1 fires dashed visions from dead centre of all other VCs)
      visionBases: [], // [{ id, u, v }] up to 8
      selectedVisionBaseId: null,
      // V12.2 Tele-Tunnels (80u paired color portals: cuts off path on entry & teleports to matching partner dead centre)
      tunnels: [], // [{ id, color: 'red'|'blue'|'yellow'|'purple', u, v }] up to 8
      selectedTunnelId: null,
      // V13.0 Detection Lines (pass-through laser lines at any orientation/length; non-stacking 1x trigger per line)
      detectionLines: [], // [{ id, u1, v1, u2, v2 }] up to 12
      selectedDetectionLineId: null,
      // V17.0 Teammate Ally Orbs (max 3: A1..A3, pass-through; enables Touch Ally condition)
      allies: [], // [{ id, u, v }] up to 3
      selectedAllyId: null,
      // V17.0 Launcher Panels (80x80u floor launch pads; max 1 ready orb at a time; stage-wide angle rule)
      launcherPanels: [], // [{ id, u, v, ready, hitType, antiBlock }] up to 8
      selectedLauncherPanelId: null,
      launcherAngleMode: 'flip180', // 'flip180' | 'reflectY' | 'reflectX'
      // V7.4 Multiple Alternate Route Plans (interchangeable steps + multi-select enemies)
      routePlans: createDefaultRoutePlans(),
      activeRoutePlanId: 'route_a',
      solverRouteFilter: 'all',
      // Display options
      showTrajectory: true,
      showBackLine: true, // V13.1 180°-flipped thin back aim line for aligning arrow tail
      backdropDim: 0.25,
      lineWidth: 2.8,
      gridDivisions: 0,
      showBounceNumbers: true,
      showBounceGhosts: true,
      showHitboxInset: true,
      fadeLateBounces: true,
      dashLateBounces: false,
      // Transient UI state
      wallsCalibrated: true, // V13.1: false on fresh screen-share / image upload until user clicks Auto-Walls manually
      editWalls: false,
      aimOnlyMode: false, // V14.1 QoL: drag anywhere on map strictly rotates angle without grabbing entities
      aimHandleHovered: false,
      interactionTool: 'aim', // 'aim' | 'set_target' | 'add_enemy' | 'add_block' | 'add_ec' | 'add_photon' | 'add_mine'
      activeDrag: null,
      // Stage Zoom & Auto-Pan + Floating Popover (transient)
      viewZoom: 1.0,
      viewPanX: 0,
      viewPanY: 0,
      spacePanning: false,
      showTargetPopover: false,
      popoverTargetType: null, // 'target' | 'enemy' | 'obstacle' | 'pickup' | null
      // V15.4 Vision-Based Cannon multi-toggle hidden keys (empty = All ON; e.g. ['v:1'] shows Ally + V1)
      visionHiddenPaths: [],
      hoveredVisionPathView: null,
    };
  }

  function loadPersistedState() {
    const base = getDefaultState();
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const saved = JSON.parse(raw);
      if (saved && typeof saved === 'object') {
        if (saved.arenaNorm) {
          const left = Number(saved.arenaNorm.left);
          const top = Number(saved.arenaNorm.top);
          const right = Number(saved.arenaNorm.right);
          const bottom = Number(saved.arenaNorm.bottom);
          if ([left, top, right, bottom].every(Number.isFinite) && right - left >= 0.15 && bottom - top >= 0.15) {
            base.arenaNorm = {
              left: Physics.clamp(left, 0, 0.85),
              top: Physics.clamp(top, 0, 0.85),
              right: Physics.clamp(right, 0.15, 1),
              bottom: Physics.clamp(bottom, 0.15, 1),
            };
          }
        }
        if (saved.ballNorm) {
          const u = Number(saved.ballNorm.u);
          const v = Number(saved.ballNorm.v);
          base.ballNorm = {
            u: Number.isFinite(u) ? Physics.clamp(u, 0, 1) : 0.32,
            v: Number.isFinite(v) ? Physics.clamp(v, 0, 1) : 0.78,
          };
        }
        if (Number.isFinite(saved.angleDeg)) base.angleDeg = Physics.normalizeAngle(saved.angleDeg);
        if (Number.isFinite(saved.maxBounces)) base.maxBounces = Physics.clamp(Math.round(saved.maxBounces), 0, 12);
        if (saved.monsterType === 'reflect' || saved.monsterType === 'pierce') base.monsterType = saved.monsterType;
        if (typeof saved.ssMode === 'boolean') base.ssMode = saved.ssMode;
        base.ballRadiusPct = FIXED_ALLY_RADIUS_PCT;
        if (typeof saved.antiBlock === 'boolean') base.antiBlock = saved.antiBlock;

        if (Array.isArray(saved.targetPins)) {
          base.targetPins = saved.targetPins
            .filter((p) => p && Number.isFinite(Number(p.u)) && Number.isFinite(Number(p.v)))
            .slice(0, 8)
            .map((p, idx) => ({
              id: typeof p.id === 'string' && p.id ? p.id : `tp_${idx}_${Date.now()}`,
              u: Physics.clamp(Number(p.u), 0.02, 0.98),
              v: Physics.clamp(Number(p.v), 0.02, 0.98),
              radiusPct: Number.isFinite(Number(p.radiusPct))
                ? Physics.clamp(Number(p.radiusPct), 0.8, 40.0)
                : 3.4,
              vanishOnHit: !!p.vanishOnHit,
              defeated: !!p.defeated,
              startInvisible: !!p.startInvisible,
            }));
          if (base.targetPins.length > 0) {
            base.selectedTargetPinId = base.targetPins[base.targetPins.length - 1].id;
          }
        }

        if (Array.isArray(saved.enemies)) {
          base.enemies = saved.enemies
            .filter((en) => en && Number.isFinite(Number(en.u)) && Number.isFinite(Number(en.v)))
            .slice(0, 18)
            .map((en, idx) => {
              const kind =
                en.kind === 'fan_shield' ? 'fan_shield' : en.kind === 'shield' ? 'shield' : 'enemy';
              const isShieldLike = kind === 'shield' || kind === 'fan_shield';
              const defaultR =
                kind === 'fan_shield'
                  ? DEFAULT_FAN_SHIELD_RADIUS_PCT
                  : kind === 'shield'
                    ? DEFAULT_SHIELD_RADIUS_PCT
                    : 8.5;
              const prefix = kind === 'fan_shield' ? 'fs' : kind === 'shield' ? 'sh' : 'en';
              return {
                id: typeof en.id === 'string' && en.id ? en.id : `${prefix}_${idx}_${Date.now()}`,
                kind,
                u: Physics.clamp(Number(en.u), 0.02, 0.98),
                v: Physics.clamp(Number(en.v), 0.02, 0.98),
                radiusPct: Number.isFinite(Number(en.radiusPct))
                  ? Physics.clamp(Number(en.radiusPct), 2.0, 40.0)
                  : defaultR,
                vanishOnHit: !!en.vanishOnHit,
                defeated: !!en.defeated,
                startInvisible: isShieldLike ? false : !!en.startInvisible,
              };
            });
          if (base.enemies.length > 0) {
            base.selectedEnemyId = base.enemies[base.enemies.length - 1].id;
          }
        }

        if (Array.isArray(saved.obstacles)) {
          base.obstacles = saved.obstacles
            .filter((o) => o && Number.isFinite(Number(o.u)) && Number.isFinite(Number(o.v)))
            .slice(0, MAX_OBSTACLES)
            .map((o, idx) => {
              const isEC = o.kind === 'energy_container';
              return {
                id: typeof o.id === 'string' && o.id ? o.id : `obs_${idx}_${Date.now()}`,
                kind: isEC ? 'energy_container' : 'block',
                u: Physics.clamp(Number(o.u), 0.02, 0.98),
                v: Physics.clamp(Number(o.v), 0.02, 0.98),
                sizePct: isEC
                  ? FIXED_EC_SIZE_PCT
                  : Number.isFinite(Number(o.sizePct))
                    ? Physics.clamp(Number(o.sizePct), 6.0, 25.0)
                    : DEFAULT_BLOCK_SIZE_PCT,
                charges: Number.isFinite(Number(o.charges))
                  ? Physics.clamp(Math.round(Number(o.charges)), 1, 4)
                  : 1,
              };
            });
          if (base.obstacles.length > 0) {
            base.selectedObstacleId = base.obstacles[base.obstacles.length - 1].id;
          }
        }

        if (Array.isArray(saved.pickups)) {
          base.pickups = saved.pickups
            .filter((pk) => pk && Number.isFinite(Number(pk.u)) && Number.isFinite(Number(pk.v)))
            .slice(0, 36)
            .map((pk, idx) => {
              const kind =
                pk.kind === 'photon'
                  ? 'photon'
                  : pk.kind === 'panel_invis'
                    ? 'panel_invis'
                    : pk.kind === 'panel_type'
                      ? 'panel_type'
                      : pk.kind === 'panel_debuff'
                        ? 'panel_debuff'
                        : pk.kind === 'panel_buff' || pk.kind === 'panel'
                          ? 'panel_buff'
                          : 'mine';
              return {
                id: typeof pk.id === 'string' && pk.id ? pk.id : `pk_${idx}_${Date.now()}`,
                kind,
                u: Physics.clamp(Number(pk.u), 0.02, 0.98),
                v: Physics.clamp(Number(pk.v), 0.02, 0.98),
                value: kind === 'photon'
                  ? Physics.clamp(Math.round(Number(pk.value != null ? pk.value : 1)), 1, 4)
                  : 1,
              };
            });
          if (base.pickups.length > 0) {
            base.selectedPickupId = base.pickups[base.pickups.length - 1].id;
          }
        }

        if (Array.isArray(saved.puws)) {
          base.puws = saved.puws
            .filter((pw) => pw && ['top', 'bottom', 'left', 'right'].includes(pw.wall))
            .slice(0, 12)
            .map((pw, idx) => {
              const len = Physics.clamp(Number(pw.lengthPct != null ? pw.lengthPct : 0.28), 0.08, 1.0);
              const pos = Physics.clamp(Number(pw.pos != null ? pw.pos : 0.5), len / 2, 1 - len / 2);
              return {
                id: typeof pw.id === 'string' && pw.id ? pw.id : `puw_${idx}_${Date.now()}`,
                wall: pw.wall,
                pos: Number(pos.toFixed(4)),
                lengthPct: Number(len.toFixed(4)),
              };
            });
          if (base.puws.length > 0) {
            base.selectedPuwId = base.puws[base.puws.length - 1].id;
          }
        }

        if (Array.isArray(saved.visionBases)) {
          base.visionBases = saved.visionBases
            .filter((vc) => vc && Number.isFinite(Number(vc.u)) && Number.isFinite(Number(vc.v)))
            .slice(0, 8)
            .map((vc, idx) => ({
              id: typeof vc.id === 'string' && vc.id ? vc.id : `vc_${idx}_${Date.now()}`,
              u: Physics.clamp(Number(vc.u), 0.02, 0.98),
              v: Physics.clamp(Number(vc.v), 0.02, 0.98),
            }));
          if (base.visionBases.length > 0) {
            base.selectedVisionBaseId = base.visionBases[base.visionBases.length - 1].id;
          }
        }

        if (Array.isArray(saved.tunnels)) {
          base.tunnels = saved.tunnels
            .filter((tn) => tn && Number.isFinite(Number(tn.u)) && Number.isFinite(Number(tn.v)))
            .slice(0, 8)
            .map((tn, idx) => ({
              id: typeof tn.id === 'string' && tn.id ? tn.id : `tn_${idx}_${Date.now()}`,
              color: TUNNEL_COLORS.includes(tn.color) ? tn.color : 'red',
              u: Physics.clamp(Number(tn.u), 0.02, 0.98),
              v: Physics.clamp(Number(tn.v), 0.02, 0.98),
            }));
          if (base.tunnels.length > 0) {
            base.selectedTunnelId = base.tunnels[base.tunnels.length - 1].id;
          }
        }

        if (Array.isArray(saved.detectionLines)) {
          base.detectionLines = saved.detectionLines
            .filter(
              (dl) =>
                dl &&
                Number.isFinite(Number(dl.u1)) &&
                Number.isFinite(Number(dl.v1)) &&
                Number.isFinite(Number(dl.u2)) &&
                Number.isFinite(Number(dl.v2))
            )
            .slice(0, 12)
            .map((dl, idx) => ({
              id: typeof dl.id === 'string' && dl.id ? dl.id : `dl_${idx}_${Date.now()}`,
              u1: Number(Physics.clamp(Number(dl.u1), 0.01, 0.99).toFixed(4)),
              v1: Number(Physics.clamp(Number(dl.v1), 0.01, 0.99).toFixed(4)),
              u2: Number(Physics.clamp(Number(dl.u2), 0.01, 0.99).toFixed(4)),
              v2: Number(Physics.clamp(Number(dl.v2), 0.01, 0.99).toFixed(4)),
            }));
          if (base.detectionLines.length > 0) {
            base.selectedDetectionLineId = base.detectionLines[base.detectionLines.length - 1].id;
          }
        }

        if (Array.isArray(saved.allies)) {
          base.allies = saved.allies
            .filter((a) => a && Number.isFinite(Number(a.u)) && Number.isFinite(Number(a.v)))
            .slice(0, 3)
            .map((a, idx) => ({
              id: typeof a.id === 'string' && a.id ? a.id : `al_${idx}_${Date.now()}`,
              u: Number(Physics.clamp(Number(a.u), 0.02, 0.98).toFixed(4)),
              v: Number(Physics.clamp(Number(a.v), 0.02, 0.98).toFixed(4)),
            }));
          if (base.allies.length > 0) {
            base.selectedAllyId = base.allies[base.allies.length - 1].id;
          }
        }

        if (VALID_LAUNCHER_MODES.includes(saved.launcherAngleMode)) {
          base.launcherAngleMode = saved.launcherAngleMode;
        }
        if (Array.isArray(saved.launcherPanels)) {
          let lpReadySeen = false;
          base.launcherPanels = saved.launcherPanels
            .filter((lp) => lp && Number.isFinite(Number(lp.u)) && Number.isFinite(Number(lp.v)))
            .slice(0, 8)
            .map((lp, idx) => {
              const wantReady = !!lp.ready && !lpReadySeen;
              if (wantReady) lpReadySeen = true;
              return {
                id: typeof lp.id === 'string' && lp.id ? lp.id : `lp_${idx}_${Date.now()}`,
                u: Number(Physics.clamp(Number(lp.u), 0.02, 0.98).toFixed(4)),
                v: Number(Physics.clamp(Number(lp.v), 0.02, 0.98).toFixed(4)),
                ready: wantReady,
                hitType: lp.hitType === 'reflect' ? 'reflect' : 'pierce',
                antiBlock: lp.antiBlock !== false,
              };
            });
          if (base.launcherPanels.length > 0) {
            base.selectedLauncherPanelId = base.launcherPanels[base.launcherPanels.length - 1].id;
          }
        }

        // V7.5: Always start the Route Planner empty with no preset or carried-over steps
        base.routePlans = createDefaultRoutePlans();
        base.activeRoutePlanId = 'route_a';

        if (typeof saved.showTrajectory === 'boolean') base.showTrajectory = saved.showTrajectory;
        if (typeof saved.showBackLine === 'boolean') base.showBackLine = saved.showBackLine;
        if (['default', 'power_change', 'hit_charge', 'slip_change'].includes(saved.wallMode)) base.wallMode = saved.wallMode;
        if (Number.isFinite(Number(saved.pcwStartLevel))) base.pcwStartLevel = Physics.clamp(Math.round(Number(saved.pcwStartLevel)), 1, 3);
        if (['top', 'right', 'bottom', 'left'].includes(saved.scwStartSide)) base.scwStartSide = saved.scwStartSide;
        if (Number.isFinite(saved.backdropDim)) base.backdropDim = Physics.clamp(saved.backdropDim, 0, 0.75);
        if (Number.isFinite(saved.lineWidth)) base.lineWidth = Physics.clamp(saved.lineWidth, 1.5, 5);
        if ([0, 4, 6, 8].includes(saved.gridDivisions)) base.gridDivisions = saved.gridDivisions;
        if (typeof saved.showBounceNumbers === 'boolean') base.showBounceNumbers = saved.showBounceNumbers;
        if (typeof saved.showBounceGhosts === 'boolean') base.showBounceGhosts = saved.showBounceGhosts;
        if (typeof saved.showHitboxInset === 'boolean') base.showHitboxInset = saved.showHitboxInset;
        if (typeof saved.fadeLateBounces === 'boolean') base.fadeLateBounces = saved.fadeLateBounces;
      }
    } catch (_) {
      // Ignore storage errors
    }
    return base;
  }

  function savePersistedState(state) {
    try {
      const payload = {
        arenaNorm: state.arenaNorm,
        ballNorm: state.ballNorm,
        angleDeg: state.angleDeg,
        maxBounces: state.maxBounces,
        monsterType: state.monsterType,
        ssMode: state.ssMode,
        wallMode: state.wallMode || 'default',
        pcwStartLevel: state.pcwStartLevel || 1,
        scwStartSide: state.scwStartSide || 'left',
        ballRadiusPct: state.ballRadiusPct,
        targetPins: state.targetPins,
        enemies: state.enemies,
        obstacles: state.obstacles,
        antiBlock: state.antiBlock,
        pickups: state.pickups,
        puws: state.puws,
        visionBases: state.visionBases,
        tunnels: state.tunnels,
        detectionLines: state.detectionLines,
        allies: state.allies,
        launcherPanels: state.launcherPanels,
        launcherAngleMode: state.launcherAngleMode || 'flip180',
        showTrajectory: state.showTrajectory,
        showBackLine: state.showBackLine,
        backdropDim: state.backdropDim,
        lineWidth: state.lineWidth,
        gridDivisions: state.gridDivisions,
        showBounceNumbers: state.showBounceNumbers,
        showBounceGhosts: state.showBounceGhosts,
        showHitboxInset: state.showHitboxInset,
        fadeLateBounces: state.fadeLateBounces,
      };
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (_) {
      // Ignore storage errors
    }
  }

  class StrikeLineApp {
    constructor() {
      this.state = loadPersistedState();
      this.canvas = document.getElementById('stageCanvas');
      this.renderer = new Renderer.CanvasRenderer(this.canvas);
      this.rafId = null;
      this.lastScene = null;
      this.saveTimer = null;
      this._dockDrag = null;
      this._hoveredBlockExtend = null;
      this._planSolveCacheKey = '';
      this._planSolveCache = { byPlan: {}, all: [] };
      this._builderEnemyTicks = new Set();
      this._builderEnemyMode = 'all';
      this._builderEnemyDefaulted = false;
      this._builderSandwichTicks = [];
      this._builderPuwLevel = 1;
      this._builderPcwLevel = 3;
      this._builderHcwLevel = 4;
      this._builderReqPcwLevel = 3;
      this._builderReqHcwLevel = 0;
      this._builderActor = 'ally';
      this._builderAllyCount = 1;
      this.stageLibrary = StageLibrary ? StageLibrary.loadLibrary() : { schemaVersion: 11, folders: [], stages: [], deletedIds: {}, deletedFolderIds: {} };
      this.cloudConfig = StageLibrary ? StageLibrary.loadCloudConfig() : { token: '', gistId: '', lastSyncAt: null };
      this.activeLoadedStageId = null;
      this.selectedFolderId = (this.stageLibrary.folders && this.stageLibrary.folders[0] && this.stageLibrary.folders[0].id) || '';
      this.expandedFolderIds = new Set();
      this.renamingFolderId = null;
      this.renamingStageId = null;
      this.creatingSubfolderParentId = null;
      this.movingFolderId = null;
      this.isStageLibOpen = false;

      this.backdrop = new Backdrop.BackdropManager({
        onChange: (info) => this._onBackdropChange(info),
        onStatus: (msg, type) => this.setStatus(msg, type),
      });

      this._cacheDom();
      this._bindUI();
      this._bindRoutePlannerUI();
      this._bindStageLibraryUI();
      this._bindDockDragAndDrop();
      this._bindCanvasPointerEvents();
      this._bindDragDropAndPaste();
      this._bindKeyboard();

      this._syncControlsFromState();
      this._syncStageLibBadge();
      this.renderNow();

      const ro = new ResizeObserver(() => this.renderNow());
      ro.observe(this.canvas.parentElement || this.canvas);
    }

    _cacheDom() {
      this.dom = {
        fileInput: document.getElementById('fileInput'),
        versionPill: document.getElementById('versionPill'),
        btnModePierce: document.getElementById('btnModePierce'),
        btnModeReflect: document.getElementById('btnModeReflect'),
        btnSsMode: document.getElementById('btnSsMode'),
        btnUpload: document.getElementById('btnUpload'),
        btnPaste: document.getElementById('btnPaste'),
        btnLiveScreen: document.getElementById('btnLiveScreen'),
        btnLiveScreenLabel: document.getElementById('btnLiveScreenLabel'),
        btnSampleStage: document.getElementById('btnSampleStage'),
        btnFreeze: document.getElementById('btnFreeze'),
        btnClearBackdrop: document.getElementById('btnClearBackdrop'),
        btnAutoScan: document.getElementById('btnAutoScan'),
        btnLockAllyTop: document.getElementById('btnLockAllyTop'),
        wallWaitBanner: document.getElementById('wallWaitBanner'),
        btnWallWaitAuto: document.getElementById('btnWallWaitAuto'),
        btnEditWalls: document.getElementById('btnEditWalls'),
        btnEditWallsLabel: document.getElementById('btnEditWallsLabel'),
        btnToggleLine: document.getElementById('btnToggleLine'),
        btnToggleLineLabel: document.getElementById('btnToggleLineLabel'),
        btnStageLibrary: document.getElementById('btnStageLibrary'),
        stageLibCountBadge: document.getElementById('stageLibCountBadge'),
        btnClearAllTop: document.getElementById('btnClearAllTop'),
        // V11.0 Stage Library & Cross-PC Cloud Sync Drawer
        stageLibOverlay: document.getElementById('stageLibOverlay'),
        stageLibDrawer: document.getElementById('stageLibDrawer'),
        stageLibDrawerCount: document.getElementById('stageLibDrawerCount'),
        btnCloseStageLib: document.getElementById('btnCloseStageLib'),
        stageFolderSelect: document.getElementById('stageFolderSelect'),
        btnToggleNewFolder: document.getElementById('btnToggleNewFolder'),
        newFolderRow: document.getElementById('newFolderRow'),
        newFolderParentSelect: document.getElementById('newFolderParentSelect'),
        newFolderNameInput: document.getElementById('newFolderNameInput'),
        btnCreateFolderConfirm: document.getElementById('btnCreateFolderConfirm'),
        btnCreateFolderCancel: document.getElementById('btnCreateFolderCancel'),
        stageNameInput: document.getElementById('stageNameInput'),
        chkStageIncludeImg: document.getElementById('chkStageIncludeImg'),
        stageImgChkText: document.getElementById('stageImgChkText'),
        btnUpdateStageActive: document.getElementById('btnUpdateStageActive'),
        btnSaveStageNew: document.getElementById('btnSaveStageNew'),
        stageLibActiveNote: document.getElementById('stageLibActiveNote'),
        stageSearchInput: document.getElementById('stageSearchInput'),
        stageQuestFilter: document.getElementById('stageQuestFilter'),
        stageLibList: document.getElementById('stageLibList'),
        stageImportFileInput: document.getElementById('stageImportFileInput'),
        btnExportStages: document.getElementById('btnExportStages'),
        btnImportStages: document.getElementById('btnImportStages'),
        btnCopyStagesBackup: document.getElementById('btnCopyStagesBackup'),
        btnPasteStagesBackup: document.getElementById('btnPasteStagesBackup'),
        cloudSyncDetails: document.getElementById('cloudSyncDetails'),
        cloudSyncBadge: document.getElementById('cloudSyncBadge'),
        cloudTokenInput: document.getElementById('cloudTokenInput'),
        cloudGistIdInput: document.getElementById('cloudGistIdInput'),
        btnCloudSyncNow: document.getElementById('btnCloudSyncNow'),
        btnCloudPull: document.getElementById('btnCloudPull'),
        btnCloudPush: document.getElementById('btnCloudPush'),
        btnCloudClearCfg: document.getElementById('btnCloudClearCfg'),
        cloudSyncStatus: document.getElementById('cloudSyncStatus'),
        dropZone: document.getElementById('dropZone'),
        dropOverlay: document.getElementById('dropOverlay'),
        sourceBadge: document.getElementById('sourceBadge'),
        statusMessage: document.getElementById('statusMessage'),

        // Flanking Stage Drag Docks
        mechanicsDock: document.getElementById('mechanicsDock'),
        targetsDock: document.getElementById('targetsDock'),
        dockAntiBlockBtn: document.getElementById('dockAntiBlockBtn'),
        dockDragGhost: document.getElementById('dockDragGhost'),

        // Angle Telemetry (Manual Direct Aim)
        angleNumberInput: document.getElementById('angleNumberInput'),
        angleSlider: document.getElementById('angleSlider'),
        readoutHoriz: document.getElementById('readoutHoriz'),
        readoutVert: document.getElementById('readoutVert'),
        readoutSlope: document.getElementById('readoutSlope'),
        readoutLength: document.getElementById('readoutLength'),

        btnMirrorH: document.getElementById('btnMirrorH'),
        btnMirrorV: document.getElementById('btnMirrorV'),
        btnReverse: document.getElementById('btnReverse'),

        // Targets (WPs/Goals), Enemy Hitboxes & Path Resource Flow
        targetHitBadge: document.getElementById('targetHitBadge'),
        targetPinBadge: document.getElementById('targetPinBadge'),
        btnClearTarget: document.getElementById('btnClearTarget'),
        btnClearEnemies: document.getElementById('btnClearEnemies'),
        targetPinsStrip: document.getElementById('targetPinsStrip'),
        enemiesStrip: document.getElementById('enemiesStrip'),
        selectedTargetSizeBox: document.getElementById('selectedTargetSizeBox'),
        selectedTargetSizeLabel: document.getElementById('selectedTargetSizeLabel'),
        targetSizeSlider: document.getElementById('targetSizeSlider'),
        targetSizeValue: document.getElementById('targetSizeValue'),
        targetInvisHint: document.getElementById('targetInvisHint'),
        targetModeHint: document.getElementById('targetModeHint'),
        btnFloatingTargetInvis: document.getElementById('btnFloatingTargetInvis'),
        btnFloatingTargetVanish: document.getElementById('btnFloatingTargetVanish'),
        btnFloatingTargetDead: document.getElementById('btnFloatingTargetDead'),
        selectedEnemySizeBox: document.getElementById('selectedEnemySizeBox'),
        selectedEnemySizeLabel: document.getElementById('selectedEnemySizeLabel'),
        enemySizeSlider: document.getElementById('enemySizeSlider'),
        enemySizeValue: document.getElementById('enemySizeValue'),
        enemyInvisHint: document.getElementById('enemyInvisHint'),
        enemyInvisSegmented: document.getElementById('enemyInvisSegmented'),
        enemyVanishHint: document.getElementById('enemyVanishHint'),
        btnFloatingEnemyInvis: document.getElementById('btnFloatingEnemyInvis'),
        btnFloatingEnemyVanish: document.getElementById('btnFloatingEnemyVanish'),
        btnFloatingEnemyDead: document.getElementById('btnFloatingEnemyDead'),
        pathResourceSummary: document.getElementById('pathResourceSummary'),
        pathEventsStrip: document.getElementById('pathEventsStrip'),
        btnLockAlly: document.getElementById('btnLockAlly'),

        // V7.4 Route Planner (multi-route tabs, enemy ticks, interchangeable steps & solver)
        routePlanBadge: document.getElementById('routePlanBadge'),
        routeTabsBar: document.getElementById('routeTabsBar'),
        routeTabsList: document.getElementById('routeTabsList'),
        btnDupRoutePlan: document.getElementById('btnDupRoutePlan'),
        btnAddRoutePlan: document.getElementById('btnAddRoutePlan'),
        rpStepType: document.getElementById('rpStepType'),
        rpActorRow: document.getElementById('rpActorRow'),
        rpAllyCountRow: document.getElementById('rpAllyCountRow'),
        rpAllyAvailHint: document.getElementById('rpAllyAvailHint'),
        rpStepCountWrap: document.getElementById('rpStepCountWrap'),
        rpStepCount: document.getElementById('rpStepCount'),
        rpStepRef: document.getElementById('rpStepRef'),
        rpPhotonRangeRow: document.getElementById('rpPhotonRangeRow'),
        rpPhotonRangeMode: document.getElementById('rpPhotonRangeMode'),
        rpPhotonMinPrefix: document.getElementById('rpPhotonMinPrefix'),
        rpPhotonMin: document.getElementById('rpPhotonMin'),
        rpPhotonDash: document.getElementById('rpPhotonDash'),
        rpPhotonMaxWrap: document.getElementById('rpPhotonMaxWrap'),
        rpPhotonMax: document.getElementById('rpPhotonMax'),
        rpPuwLevelRow: document.getElementById('rpPuwLevelRow'),
        rpPuwAutoHint: document.getElementById('rpPuwAutoHint'),
        rpPcwLevelRow: document.getElementById('rpPcwLevelRow'),
        rpHcwLevelRow: document.getElementById('rpHcwLevelRow'),
        rpHcwAutoHint: document.getElementById('rpHcwAutoHint'),
        rpWallReqPcwRow: document.getElementById('rpWallReqPcwRow'),
        rpWallReqHcwRow: document.getElementById('rpWallReqHcwRow'),
        wallModeBadge: document.getElementById('wallModeBadge'),
        pcwStartRow: document.getElementById('pcwStartRow'),
        scwStartRow: document.getElementById('scwStartRow'),
        hcwHintRow: document.getElementById('hcwHintRow'),
        rpEnemyPickerRow: document.getElementById('rpEnemyPickerRow'),
        rpEnemyModeAll: document.getElementById('rpEnemyModeAll'),
        rpEnemyModeAny: document.getElementById('rpEnemyModeAny'),
        rpEnemyTicks: document.getElementById('rpEnemyTicks'),
        rpTargetDeliveryRow: document.getElementById('rpTargetDeliveryRow'),
        rpTargetReqEnergy: document.getElementById('rpTargetReqEnergy'),
        rpTargetReqMine: document.getElementById('rpTargetReqMine'),
        rpTargetReqPhoton: document.getElementById('rpTargetReqPhoton'),
        rpTargetPhotonWrap: document.getElementById('rpTargetPhotonWrap'),
        rpTargetPhotonMode: document.getElementById('rpTargetPhotonMode'),
        rpTargetPhotonPrefix: document.getElementById('rpTargetPhotonPrefix'),
        rpTargetPhotonMin: document.getElementById('rpTargetPhotonMin'),
        rpTargetPhotonDash: document.getElementById('rpTargetPhotonDash'),
        rpTargetPhotonMaxWrap: document.getElementById('rpTargetPhotonMaxWrap'),
        rpTargetPhotonMax: document.getElementById('rpTargetPhotonMax'),
        rpSandwichPickerRow: document.getElementById('rpSandwichPickerRow'),
        rpSandwichPairBadge: document.getElementById('rpSandwichPairBadge'),
        rpSandwichTicks: document.getElementById('rpSandwichTicks'),
        rpAlsoRow: document.getElementById('rpAlsoRow'),
        rpAlsoType: document.getElementById('rpAlsoType'),
        rpAlsoCountWrap: document.getElementById('rpAlsoCountWrap'),
        rpAlsoCount: document.getElementById('rpAlsoCount'),
        rpAvoidEnemy: document.getElementById('rpAvoidEnemy'),
        rpAvoidTarget: document.getElementById('rpAvoidTarget'),
        rpAvoidBoth: document.getElementById('rpAvoidBoth'),
        rpAvoidDebuff: document.getElementById('rpAvoidDebuff'),
        btnAddRouteStep: document.getElementById('btnAddRouteStep'),
        btnClearRoutePlan: document.getElementById('btnClearRoutePlan'),
        routePlanSummary: document.getElementById('routePlanSummary'),
        routePlanList: document.getElementById('routePlanList'),
        routeSolverBox: document.getElementById('routeSolverBox'),
        routeSolverCount: document.getElementById('routeSolverCount'),
        routeSolverFilterRow: document.getElementById('routeSolverFilterRow'),
        routeSolverList: document.getElementById('routeSolverList'),

        // Stage Mechanics Inspector (Blocks, ECs, Photons, Mines)
        mechanicsSummaryBadge: document.getElementById('mechanicsSummaryBadge'),
        antiBlockStateHint: document.getElementById('antiBlockStateHint'),
        btnAntiBlockOff: document.getElementById('btnAntiBlockOff'),
        btnAntiBlockOn: document.getElementById('btnAntiBlockOn'),
        btnClearObstacles: document.getElementById('btnClearObstacles'),
        btnClearPickups: document.getElementById('btnClearPickups'),
        btnClearPuws: document.getElementById('btnClearPuws'),
        btnClearAllies: document.getElementById('btnClearAllies'),
        alliesStrip: document.getElementById('alliesStrip'),
        obstaclesStrip: document.getElementById('obstaclesStrip'),
        pickupsStrip: document.getElementById('pickupsStrip'),
        puwsStrip: document.getElementById('puwsStrip'),
        visionBasesStrip: document.getElementById('visionBasesStrip'),
        tunnelsStrip: document.getElementById('tunnelsStrip'),
        detectionLinesStrip: document.getElementById('detectionLinesStrip'),
        launcherPanelsStrip: document.getElementById('launcherPanelsStrip'),
        selectedLauncherBox: document.getElementById('selectedLauncherBox'),
        selectedLpLabel: document.getElementById('selectedLpLabel'),
        btnLpApplyNextTurn: document.getElementById('btnLpApplyNextTurn'),
        btnLpToggleReady: document.getElementById('btnLpToggleReady'),
        lpOrbControlsRow: document.getElementById('lpOrbControlsRow'),
        selectedObstacleBox: document.getElementById('selectedObstacleBox'),
        obstacleSizeControls: document.getElementById('obstacleSizeControls'),
        selectedObstacleLabel: document.getElementById('selectedObstacleLabel'),
        obstacleSizeSlider: document.getElementById('obstacleSizeSlider'),
        obstacleSizeValue: document.getElementById('obstacleSizeValue'),
        ecChargeRow: document.getElementById('ecChargeRow'),
        selectedEcChargeLabel: document.getElementById('selectedEcChargeLabel'),
        selectedPickupBox: document.getElementById('selectedPickupBox'),
        selectedPhotonLabel: document.getElementById('selectedPhotonLabel'),
        selectedPuwBox: document.getElementById('selectedPuwBox'),
        selectedPuwLabel: document.getElementById('selectedPuwLabel'),
        puwLengthSlider: document.getElementById('puwLengthSlider'),
        puwLengthValue: document.getElementById('puwLengthValue'),
        selectedDetectionLineBox: document.getElementById('selectedDetectionLineBox'),
        selectedDlLabel: document.getElementById('selectedDlLabel'),
        dlLengthSlider: document.getElementById('dlLengthSlider'),
        dlLengthValue: document.getElementById('dlLengthValue'),
        dlAngleSlider: document.getElementById('dlAngleSlider'),
        dlAngleValue: document.getElementById('dlAngleValue'),

        // Stage Zoom & Aim Lock + Vision Path Filter + Floating Popover
        btnAimLock: document.getElementById('btnAimLock'),
        visionPathBar: document.getElementById('visionPathBar'),
        btnZoomOut: document.getElementById('btnZoomOut'),
        btnZoomReset: document.getElementById('btnZoomReset'),
        btnZoomIn: document.getElementById('btnZoomIn'),
        targetSizePopover: document.getElementById('targetSizePopover'),
        tspLabel: document.getElementById('tspLabel'),
        tspValue: document.getElementById('tspValue'),
        tspSliderTrack: document.getElementById('tspSliderTrack'),
        floatingTargetSizeSlider: document.getElementById('floatingTargetSizeSlider'),
        btnCloseTargetPopover: document.getElementById('btnCloseTargetPopover'),
        tspTargetPresets: document.getElementById('tspTargetPresets'),
        tspEnemyPresets: document.getElementById('tspEnemyPresets'),
        tspObstaclePresets: document.getElementById('tspObstaclePresets'),
        tspEcCharges: document.getElementById('tspEcCharges'),
        tspPhotonValues: document.getElementById('tspPhotonValues'),
        tspPuwPresets: document.getElementById('tspPuwPresets'),
        tspTunnelColors: document.getElementById('tspTunnelColors'),
        tspDetectPresets: document.getElementById('tspDetectPresets'),
        tspLauncherControls: document.getElementById('tspLauncherControls'),
        btnFloatingLpReady: document.getElementById('btnFloatingLpReady'),
        tspLpOrbOptions: document.getElementById('tspLpOrbOptions'),

        bounceBadge: document.getElementById('bounceBadge'),
        bounceValue: document.getElementById('bounceValue'),
        bounceSlider: document.getElementById('bounceSlider'),
        btnBounceDec: document.getElementById('btnBounceDec'),
        btnBounceInc: document.getElementById('btnBounceInc'),
        bounceSequence: document.getElementById('bounceSequence'),

        radiusValue: document.getElementById('radiusValue'),

        dimSlider: document.getElementById('dimSlider'),
        dimValue: document.getElementById('dimValue'),
        lineWidthSlider: document.getElementById('lineWidthSlider'),
        lineWidthValue: document.getElementById('lineWidthValue'),

        chkShowTrajectory: document.getElementById('chkShowTrajectory'),
        chkShowBackLine: document.getElementById('chkShowBackLine'),
        chkBounceNumbers: document.getElementById('chkBounceNumbers'),
        chkBounceGhosts: document.getElementById('chkBounceGhosts'),
        chkHitboxInset: document.getElementById('chkHitboxInset'),
        chkFadeBounces: document.getElementById('chkFadeBounces'),

        btnResetAll: document.getElementById('btnResetAll'),
      };
    }

    _scheduleSave() {
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => savePersistedState(this.state), 250);
    }

    setStatus(msg, type) {
      const el = this.dom.statusMessage;
      el.textContent = msg;
      el.className = 'status-message' + (type ? ' ' + type : '');
    }

    runActiveAllyLock(options) {
      const opts = options || {};
      const drawable = this.backdrop.getDrawable();
      if (!drawable) {
        if (!opts.silent) {
          this.setStatus('Upload, paste (Ctrl+V), or load Sample Stage first to lock onto the active ally.', 'warning');
        }
        return null;
      }

      const res = Vision.detectActiveAlly(drawable, this.state.arenaNorm);
      if (res && res.found) {
        this.state.ballNorm = { u: res.u, v: res.v };
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();

        const ord = ['1st', '2nd', '3rd', '4th'][res.activeSlot - 1] || `#${res.activeSlot}`;
        if (!opts.silent) {
          this.setStatus(
            `Locked onto active ${ord} ally (${Math.round(res.u * 100)}%, ${Math.round(res.v * 100)}%) from raised deck card.`,
            'success'
          );
        }
      } else if (!opts.silent) {
        const slotHint =
          res && res.activeSlot
            ? `Detected raised slot #${res.activeSlot}, but could not pinpoint on field.`
            : 'Could not detect a raised active card in the bottom deck.';
        this.setStatus(`${slotHint} Drag the cyan orb manually onto your character.`, 'warning');
      }
      return res;
    }

    runWallCalibrationOnly(options) {
      const opts = options || {};
      const drawable = this.backdrop.getDrawable();
      if (!drawable) {
        this.setStatus('Upload, paste (Ctrl+V), or click "Sample Stage" first to auto-calibrate walls.', 'warning');
        return null;
      }

      const boundsRes = Vision.detectArenaBounds(drawable);
      this.state.arenaNorm = { ...boundsRes.arenaNorm };
      this.state.wallsCalibrated = true;

      const allyRes = Vision.detectActiveAlly(drawable, this.state.arenaNorm);
      if (allyRes && allyRes.found) {
        this.state.ballNorm = { u: allyRes.u, v: allyRes.v };
      }

      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();

      const confPct = Math.round(boundsRes.confidence * 100);
      const prefix = opts.automatic ? 'Auto-calibrated 640×720 walls' : 'Calibrated 640×720 walls';
      const ord =
        allyRes && allyRes.found ? ['1st', '2nd', '3rd', '4th'][allyRes.activeSlot - 1] || `#${allyRes.activeSlot}` : null;
      const allySuffix = ord ? ` · Locked active ${ord} ally` : '';
      this.setStatus(`${prefix} (${confPct}%)${allySuffix}. Drag Mechanics (left) or Enemies/Targets (right) onto the map.`, 'success');
      return boundsRes;
    }

    _onBackdropChange(info) {
      this.dom.sourceBadge.textContent = info.sourceName;

      const isStream = info.mode === 'stream';
      const isCustom = info.mode !== 'demo';

      this.dom.btnFreeze.classList.toggle('hidden', !isStream);
      this.dom.btnFreeze.textContent = info.isFrozen ? 'Resume Live' : 'Freeze Frame';
      this.dom.btnClearBackdrop.classList.toggle('hidden', !isCustom);
      this.dom.btnLiveScreenLabel.textContent = isStream ? 'Switch Window' : 'Live Screen';

      if (info.reason === 'cleared') {
        this.state.wallsCalibrated = true;
        this.state.obstacles = [];
        this.state.selectedObstacleId = null;
        this.state.pickups = [];
        this.state.selectedPickupId = null;
        this.state.visionBases = [];
        this.state.selectedVisionBaseId = null;
        this.state.tunnels = [];
        this.state.selectedTunnelId = null;
        this.state.detectionLines = [];
        this.state.selectedDetectionLineId = null;
        this.state.enemies = [];
        this.state.selectedEnemyId = null;
        this.state.showTargetPopover = false;
        this.state.popoverTargetType = null;
        this.resetView(false);
        this._syncControlsFromState();
      } else if (info.reason === 'stage-loaded') {
        this.state.wallsCalibrated = true;
        this._syncControlsFromState();
      } else if (info.reason === 'image-loaded' || info.reason === 'stream-started') {
        // V13.1: Do NOT auto-run Auto-Walls OR show stale walls on startup/load/screen-share — wait for user to enter battle & click Auto-Walls!
        this.state.wallsCalibrated = false;
        this.state.editWalls = false;
        this.resetView(false);
        this._syncControlsFromState();
        this.setStatus(
          info.reason === 'stream-started'
            ? 'Live screen connected — enter your battle, then click "Auto-Walls" to lock the 640×720 map walls.'
            : 'Image loaded — once in battle, click "Auto-Walls" to lock the 640×720 map walls.',
          'info'
        );
      } else if (info.reason === 'stream-frozen') {
        this.setStatus(
          this.state.wallsCalibrated
            ? 'Live frame frozen — click "Auto-Walls" to re-calibrate walls if needed.'
            : 'Live frame frozen — click "Auto-Walls" to calibrate walls on this battle screen.',
          'info'
        );
      }

      if (this.backdrop.isLiveAnimating()) {
        this._startLiveLoop();
      } else {
        this._stopLiveLoop();
        this.renderNow();
      }
    }

    _startLiveLoop() {
      if (this.rafId !== null) return;
      const tick = () => {
        if (!this.backdrop.isLiveAnimating()) {
          this.rafId = null;
          return;
        }
        this.renderNow();
        this.rafId = global.requestAnimationFrame(tick);
      };
      this.rafId = global.requestAnimationFrame(tick);
    }

    _stopLiveLoop() {
      if (this.rafId !== null) {
        global.cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _getObstacleLabel(obsId) {
      let blkIdx = 0;
      let ecIdx = 0;
      for (let i = 0; i < this.state.obstacles.length; i++) {
        const o = this.state.obstacles[i];
        if (o.kind === 'energy_container') {
          ecIdx++;
          if (o.id === obsId) return `EC${ecIdx}`;
        } else {
          blkIdx++;
          if (o.id === obsId) return `B${blkIdx}`;
        }
      }
      return 'Box';
    }

    _getPickupLabel(pkId) {
      let phIdx = 0;
      let mnIdx = 0;
      let bpIdx = 0;
      let dpIdx = 0;
      let tcIdx = 0;
      let ipIdx = 0;
      for (let i = 0; i < this.state.pickups.length; i++) {
        const p = this.state.pickups[i];
        if (p.kind === 'photon') {
          phIdx++;
          if (p.id === pkId) return `P${phIdx}`;
        } else if (p.kind === 'panel_invis') {
          ipIdx++;
          if (p.id === pkId) return `IP${ipIdx}`;
        } else if (p.kind === 'panel_type') {
          tcIdx++;
          if (p.id === pkId) return `TC${tcIdx}`;
        } else if (p.kind === 'panel_debuff') {
          dpIdx++;
          if (p.id === pkId) return `DP${dpIdx}`;
        } else if (p.kind === 'panel_buff' || p.kind === 'panel') {
          bpIdx++;
          if (p.id === pkId) return `BP${bpIdx}`;
        } else {
          mnIdx++;
          if (p.id === pkId) return `M${mnIdx}`;
        }
      }
      return 'Pickup';
    }

    _getPuwLabel(puwId) {
      const idx = (this.state.puws || []).findIndex((w) => w.id === puwId);
      return idx >= 0 ? `PUW${idx + 1}` : 'PUW';
    }

    _getDetectionLineLabel(dlId) {
      const idx = (this.state.detectionLines || []).findIndex((d) => d.id === dlId);
      return idx >= 0 ? `DL${idx + 1}` : 'DL';
    }

    _computeScene() {
      const { width, height } = this.renderer.resize();
      const src = this.backdrop.getSourceDimensions();
      const baseMediaRect = Backdrop.computeContainRect(src.width, src.height, width, height, 14);

      const zoom = Physics.clamp(this.state.viewZoom || 1, 1, 4);
      this.state.viewZoom = zoom;
      const zW = baseMediaRect.width * zoom;
      const zH = baseMediaRect.height * zoom;
      const baseCx = baseMediaRect.x + baseMediaRect.width / 2;
      const baseCy = baseMediaRect.y + baseMediaRect.height / 2;

      if (zoom <= 1.001) {
        this.state.viewPanX = 0;
        this.state.viewPanY = 0;
      } else {
        const maxPanX = Math.max(40, (zW - width) / 2 + width * 0.25);
        const maxPanY = Math.max(40, (zH - height) / 2 + height * 0.25);
        this.state.viewPanX = Physics.clamp(this.state.viewPanX, -maxPanX, maxPanX);
        this.state.viewPanY = Physics.clamp(this.state.viewPanY, -maxPanY, maxPanY);
      }

      const mediaRect = {
        x: baseCx + this.state.viewPanX - zW / 2,
        y: baseCy + this.state.viewPanY - zH / 2,
        width: zW,
        height: zH,
      };

      const an = this.state.arenaNorm;
      const arenaRect = {
        x: mediaRect.x + an.left * mediaRect.width,
        y: mediaRect.y + an.top * mediaRect.height,
        width: Math.max(20, (an.right - an.left) * mediaRect.width),
        height: Math.max(20, (an.bottom - an.top) * mediaRect.height),
      };

      this.state.ballRadiusPct = FIXED_ALLY_RADIUS_PCT;
      const ballRadius = arenaRect.height / MS_SIDE_WALL_TO_ORB_RATIO;
      const start = {
        x: arenaRect.x + this.state.ballNorm.u * arenaRect.width,
        y: arenaRect.y + this.state.ballNorm.v * arenaRect.height,
      };

      // Validate selections
      if (this.state.obstacles.length > 0) {
        if (!this.state.obstacles.some((o) => o.id === this.state.selectedObstacleId)) {
          this.state.selectedObstacleId = this.state.obstacles[this.state.obstacles.length - 1].id;
        }
      } else {
        this.state.selectedObstacleId = null;
      }

      if (this.state.pickups.length > 0) {
        if (!this.state.pickups.some((p) => p.id === this.state.selectedPickupId)) {
          this.state.selectedPickupId = this.state.pickups[this.state.pickups.length - 1].id;
        }
      } else {
        this.state.selectedPickupId = null;
      }

      if (this.state.targetPins.length > 0) {
        if (!this.state.targetPins.some((p) => p.id === this.state.selectedTargetPinId)) {
          this.state.selectedTargetPinId = this.state.targetPins[this.state.targetPins.length - 1].id;
        }
      } else {
        this.state.selectedTargetPinId = null;
      }

      if (this.state.enemies.length > 0) {
        if (!this.state.enemies.some((en) => en.id === this.state.selectedEnemyId)) {
          this.state.selectedEnemyId = this.state.enemies[this.state.enemies.length - 1].id;
        }
      } else {
        this.state.selectedEnemyId = null;
      }

      if (this.state.puws && this.state.puws.length > 0) {
        if (!this.state.puws.some((w) => w.id === this.state.selectedPuwId)) {
          this.state.selectedPuwId = this.state.puws[this.state.puws.length - 1].id;
        }
      } else {
        this.state.selectedPuwId = null;
      }

      if (this.state.visionBases && this.state.visionBases.length > 0) {
        if (!this.state.visionBases.some((vc) => vc.id === this.state.selectedVisionBaseId)) {
          this.state.selectedVisionBaseId = this.state.visionBases[this.state.visionBases.length - 1].id;
        }
      } else {
        this.state.selectedVisionBaseId = null;
      }

      if (this.state.tunnels && this.state.tunnels.length > 0) {
        if (!this.state.tunnels.some((tn) => tn.id === this.state.selectedTunnelId)) {
          this.state.selectedTunnelId = this.state.tunnels[this.state.tunnels.length - 1].id;
        }
      } else {
        this.state.selectedTunnelId = null;
      }

      if (this.state.detectionLines && this.state.detectionLines.length > 0) {
        if (!this.state.detectionLines.some((dl) => dl.id === this.state.selectedDetectionLineId)) {
          this.state.selectedDetectionLineId = this.state.detectionLines[this.state.detectionLines.length - 1].id;
        }
      } else {
        this.state.selectedDetectionLineId = null;
      }

      // Project manual strict-square Blocks & Energy Containers (80x80u = 12.5% of 640u width)
      let blkCounter = 0;
      let ecCounter = 0;
      const obstaclesPx = (this.state.obstacles || []).map((obs) => {
        const isEC = obs.kind === 'energy_container';
        if (isEC) ecCounter++;
        else blkCounter++;
        const sizePct = isEC
          ? FIXED_EC_SIZE_PCT
          : Number.isFinite(obs.sizePct)
            ? Physics.clamp(obs.sizePct, 6.0, 25.0)
            : DEFAULT_BLOCK_SIZE_PCT;
        const sizePx = Math.max(12, (sizePct / 100) * arenaRect.width);
        const cx = arenaRect.x + obs.u * arenaRect.width;
        const cy = arenaRect.y + obs.v * arenaRect.height;
        return {
          id: obs.id,
          kind: isEC ? 'energy_container' : 'block',
          label: isEC ? `EC${ecCounter}` : `B${blkCounter}`,
          u: obs.u,
          v: obs.v,
          sizePct,
          charges: Math.max(1, Math.min(4, Math.round(obs.charges || 1))),
          cx,
          cy,
          x: cx - sizePx / 2,
          y: cy - sizePx / 2,
          width: sizePx,
          height: sizePx,
        };
      });

      // Project manual Photons (45u), Mines (45u), Buff/Debuff/Type Panels (65u) & Invis Panels (80u)
      let phCounter = 0;
      let mnCounter = 0;
      let bpCounter = 0;
      let dpCounter = 0;
      let tcCounter = 0;
      let ipCounter = 0;
      const pickupsPx = (this.state.pickups || []).map((pk) => {
        const kind =
          pk.kind === 'photon'
            ? 'photon'
            : pk.kind === 'panel_invis'
              ? 'panel_invis'
              : pk.kind === 'panel_type'
                ? 'panel_type'
                : pk.kind === 'panel_debuff'
                  ? 'panel_debuff'
                  : pk.kind === 'panel_buff' || pk.kind === 'panel'
                    ? 'panel_buff'
                    : 'mine';
        const label =
          kind === 'photon'
            ? `P${++phCounter}`
            : kind === 'panel_invis'
              ? `IP${++ipCounter}`
              : kind === 'panel_type'
                ? `TC${++tcCounter}`
                : kind === 'panel_debuff'
                  ? `DP${++dpCounter}`
                  : kind === 'panel_buff'
                    ? `BP${++bpCounter}`
                    : `M${++mnCounter}`;
        const radiusUnits =
          kind === 'photon'
            ? MS_PHOTON_RADIUS_UNITS
            : kind === 'panel_invis'
              ? MS_INVIS_PANEL_RADIUS_UNITS
              : kind === 'panel_buff' || kind === 'panel_debuff' || kind === 'panel_type'
                ? MS_PANEL_RADIUS_UNITS
                : MS_MINE_RADIUS_UNITS;
        const radius = Math.max(5, (radiusUnits / MS_ARENA_W_UNITS) * arenaRect.width);
        return {
          id: pk.id,
          kind,
          label,
          u: pk.u,
          v: pk.v,
          value: kind === 'photon' ? Physics.clamp(Math.round(pk.value != null ? pk.value : 1), 1, 4) : 1,
          x: arenaRect.x + pk.u * arenaRect.width,
          y: arenaRect.y + pk.v * arenaRect.height,
          radius,
        };
      });

      // V9.0 Project Wall-Mounted Power-Up Walls (zero-thickness luminous lines flush on arena borders)
      const puwsPx = (this.state.puws || []).map((pw, idx) => {
        const wall = ['top', 'bottom', 'left', 'right'].includes(pw.wall) ? pw.wall : 'top';
        const lengthPct = Physics.clamp(Number(pw.lengthPct != null ? pw.lengthPct : 0.28), 0.08, 1.0);
        const pos = Physics.clamp(Number(pw.pos != null ? pw.pos : 0.5), lengthPct / 2, 1 - lengthPct / 2);
        const startNorm = pos - lengthPct / 2;
        const endNorm = pos + lengthPct / 2;
        let x1, y1, x2, y2, startPx, endPx;
        if (wall === 'top' || wall === 'bottom') {
          const wy = wall === 'top' ? arenaRect.y : arenaRect.y + arenaRect.height;
          x1 = arenaRect.x + startNorm * arenaRect.width;
          x2 = arenaRect.x + endNorm * arenaRect.width;
          y1 = wy;
          y2 = wy;
          startPx = x1;
          endPx = x2;
        } else {
          const wx = wall === 'left' ? arenaRect.x : arenaRect.x + arenaRect.width;
          y1 = arenaRect.y + startNorm * arenaRect.height;
          y2 = arenaRect.y + endNorm * arenaRect.height;
          x1 = wx;
          x2 = wx;
          startPx = y1;
          endPx = y2;
        }
        return {
          id: pw.id,
          label: `PUW${idx + 1}`,
          wall,
          pos,
          lengthPct,
          startNorm,
          endNorm,
          x1,
          y1,
          x2,
          y2,
          startPx,
          endPx,
          midX: (x1 + x2) / 2,
          midY: (y1 + y2) / 2,
        };
      });

      // Project manual Enemy, 70u Shield/Biton & 80u Fan/Warp Shield Hitbox circles (distinct from Target/WP goals!)
      let enCounter = 0;
      let shCounter = 0;
      let fsCounter = 0;
      const enemiesPx = (this.state.enemies || []).map((en) => {
        const kind =
          en.kind === 'fan_shield' ? 'fan_shield' : en.kind === 'shield' ? 'shield' : 'enemy';
        const isShieldLike = kind === 'shield' || kind === 'fan_shield';
        const label =
          kind === 'fan_shield'
            ? `F${++fsCounter}`
            : kind === 'shield'
              ? `S${++shCounter}`
              : `E${++enCounter}`;
        const defaultR =
          kind === 'fan_shield'
            ? DEFAULT_FAN_SHIELD_RADIUS_PCT
            : kind === 'shield'
              ? DEFAULT_SHIELD_RADIUS_PCT
              : 8.5;
        const rPct = Number.isFinite(en.radiusPct) ? en.radiusPct : defaultR;
        const radius = Math.max(8, (rPct / 100) * arenaRect.width);
        return {
          id: en.id,
          kind,
          label,
          u: en.u,
          v: en.v,
          radiusPct: rPct,
          vanishOnHit: !!en.vanishOnHit,
          defeated: !!en.defeated,
          startInvisible: isShieldLike ? false : !!en.startInvisible,
          x: arenaRect.x + en.u * arenaRect.width,
          y: arenaRect.y + en.v * arenaRect.height,
          radius,
          hitRadius: radius,
        };
      });

      // Project manual Target / Weak Point stepped hitboxes (actual route goals; solid in Reflect mode!)
      const targetPinsPx = (this.state.targetPins || []).map((pin, idx) => {
        const rPct = Number.isFinite(pin.radiusPct) ? pin.radiusPct : 3.4;
        const radiusPx = Math.max(2.5, (rPct / 100) * arenaRect.width);
        return {
          id: pin.id,
          label: `T${idx + 1}`,
          u: pin.u,
          v: pin.v,
          radiusPct: rPct,
          vanishOnHit: !!pin.vanishOnHit,
          defeated: !!pin.defeated,
          startInvisible: !!pin.startInvisible,
          x: arenaRect.x + pin.u * arenaRect.width,
          y: arenaRect.y + pin.v * arenaRect.height,
          radius: radiusPx,
          hitRadius: radiusPx,
          displayToleranceR: radiusPx,
        };
      });

      // V12.2 Project Tele-Tunnels (80u diameter circular portal = 40u radius, matching Blocks/EC/Vision Base!)
      const tunnelRadiusPx = Math.max(8, ((FIXED_EC_SIZE_PCT / 2) / 100) * arenaRect.width);
      const tnColorCounts = {};
      const tunnelsPx = (this.state.tunnels || []).map((tn) => {
        const color = TUNNEL_COLORS.includes(tn.color) ? tn.color : 'red';
        tnColorCounts[color] = (tnColorCounts[color] || 0) + 1;
        return {
          id: tn.id,
          color,
          label: `${TUNNEL_COLOR_LABELS[color] || 'R'}${tnColorCounts[color]}`,
          u: tn.u,
          v: tn.v,
          x: arenaRect.x + tn.u * arenaRect.width,
          y: arenaRect.y + tn.v * arenaRect.height,
          radius: tunnelRadiusPx,
        };
      });

      // V13.0 Project Detection Lines (free-orientation pass-through laser lines; non-stacking 1× trigger per line)
      const detectionLinesPx = (this.state.detectionLines || []).map((dl, idx) => {
        const u1 = Physics.clamp(Number(dl.u1), 0.01, 0.99);
        const v1 = Physics.clamp(Number(dl.v1), 0.01, 0.99);
        const u2 = Physics.clamp(Number(dl.u2), 0.01, 0.99);
        const v2 = Physics.clamp(Number(dl.v2), 0.01, 0.99);
        const x1 = arenaRect.x + u1 * arenaRect.width;
        const y1 = arenaRect.y + v1 * arenaRect.height;
        const x2 = arenaRect.x + u2 * arenaRect.width;
        const y2 = arenaRect.y + v2 * arenaRect.height;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const lengthPx = Math.hypot(dx, dy);
        const lengthPct = Math.round(Physics.clamp((lengthPx / Math.max(1, arenaRect.width)) * 100, 8, 120));
        const rawDeg = (Math.atan2(-dy, dx) * 180) / Math.PI;
        const angleDeg = ((Math.round(rawDeg) % 180) + 180) % 180;
        return {
          id: dl.id,
          label: `DL${idx + 1}`,
          u1,
          v1,
          u2,
          v2,
          x1,
          y1,
          x2,
          y2,
          midX: (x1 + x2) / 2,
          midY: (y1 + y2) / 2,
          lengthPx,
          lengthPct,
          angleDeg,
        };
      });

      const typePanelsPx = pickupsPx.filter((p) => p.kind === 'panel_type');
      const invisPanelsPx = pickupsPx.filter((p) => p.kind === 'panel_invis');
      const startHitType = this.state.monsterType === 'reflect' ? 'reflect' : 'pierce';
      const trajectory = Physics.computeTrajectory({
        bounds: arenaRect,
        start,
        angleDeg: this.state.angleDeg,
        maxBounces: this.state.maxBounces,
        ballRadius,
        monsterType: startHitType,
        obstacles: obstaclesPx,
        enemies: enemiesPx,
        targets: targetPinsPx,
        typePanels: typePanelsPx,
        invisPanels: invisPanelsPx,
        tunnels: tunnelsPx,
        ssMode: !!this.state.ssMode,
        wallMode: this.state.wallMode || 'default',
        pcwStartLevel: this.state.pcwStartLevel || 1,
        scwStartSide: this.state.scwStartSide || 'left',
        antiBlock: this.state.antiBlock,
      });

      // V17.0 Project Teammate Ally Orbs (A1..A3, exact ally orb radius) & Launcher Panels (80x80u square)
      const alliesPx = (this.state.allies || []).map((al, idx) => ({
        id: al.id,
        label: `A${idx + 1}`,
        u: al.u,
        v: al.v,
        x: arenaRect.x + al.u * arenaRect.width,
        y: arenaRect.y + al.v * arenaRect.height,
        radius: ballRadius,
      }));
      const lpSizePx = Math.max(12, (FIXED_EC_SIZE_PCT / 100) * arenaRect.width);
      const launcherPanelsPx = (this.state.launcherPanels || []).map((lp, idx) => {
        const cx = arenaRect.x + lp.u * arenaRect.width;
        const cy = arenaRect.y + lp.v * arenaRect.height;
        return {
          id: lp.id,
          label: `LP${idx + 1}`,
          u: lp.u,
          v: lp.v,
          cx,
          cy,
          x: cx - lpSizePx / 2,
          y: cy - lpSizePx / 2,
          width: lpSizePx,
          height: lpSizePx,
          ready: !!lp.ready,
          hitType: lp.hitType === 'reflect' ? 'reflect' : 'pierce',
          antiBlock: lp.antiBlock !== false,
        };
      });

      // Unified chronological simulation: Photons, Mines, Buff/Debuff Panels, ECs, PUWs, Detection Lines, Allies, Launcher Panels, Walls, Enemy Hitboxes, Targets/WPs
      const defaultHitR = Math.max(2.5, arenaRect.width * 0.034);
      const mechEval = Physics.simulateStageMechanics(
        trajectory,
        targetPinsPx,
        obstaclesPx,
        pickupsPx,
        defaultHitR,
        enemiesPx,
        puwsPx,
        detectionLinesPx,
        { allies: alliesPx, launcherPanels: launcherPanelsPx }
      );

      // V17.0 Simulate the single Ready Launcher Panel orb independently (mines only; ignores other gimmicks)
      const launcherEval = Physics.computeLauncherTrajectory({
        bounds: arenaRect,
        activeAngleDeg: this.state.angleDeg,
        launcherPanels: launcherPanelsPx,
        launcherAngleMode: this.state.launcherAngleMode || 'flip180',
        maxBounces: this.state.maxBounces,
        ballRadius,
        defaultHitRadius: defaultHitR,
        obstacles: obstaclesPx,
        enemies: enemiesPx,
        targets: targetPinsPx,
        pickups: pickupsPx,
      });

      // V7.4 Evaluate all alternate Route Plans live against the current trajectory (+ Launched Orb if Ready)
      const plans = this.state.routePlans && this.state.routePlans.length > 0
        ? this.state.routePlans
        : createDefaultRoutePlans();
      const activePlan = this._getActiveRoutePlan();
      const routePlanEvalsById = {};
      for (let i = 0; i < plans.length; i++) {
        routePlanEvalsById[plans[i].id] = Physics.evaluateRoutePlan(
          mechEval,
          plans[i].steps,
          launcherEval ? launcherEval.mechEval : null
        );
      }
      const routePlanEval = routePlanEvalsById[activePlan.id] || {
        allMatched: false,
        matchedCount: 0,
        totalSteps: 0,
        failedIndex: -1,
        stepResults: [],
      };

      // V7.4 Solve launch angles across ALL non-empty Route Plans in one shared pass (cached so aiming stays 0ms)
      const nonEmptyPlans = plans
        .map((p, idx) => ({
          id: p.id,
          name: p.name,
          shortLabel: this._getPlanShortLabel(p, idx),
          steps: p.steps || [],
        }))
        .filter((p) => p.steps.length > 0);

      let solvedPlanResult = { byPlan: {}, all: [] };
      if (nonEmptyPlans.length > 0) {
        const solveKey = [
          arenaRect.x.toFixed(1),
          arenaRect.y.toFixed(1),
          arenaRect.width.toFixed(1),
          arenaRect.height.toFixed(1),
          trajectory.clampedStart.x.toFixed(1),
          trajectory.clampedStart.y.toFixed(1),
          ballRadius.toFixed(2),
          this.state.maxBounces,
          startHitType,
          this.state.ssMode ? 'SS1' : 'SS0',
          `wm:${this.state.wallMode || 'default'}:${this.state.pcwStartLevel || 1}:${this.state.scwStartSide || 'left'}`,
          this.state.antiBlock ? 'AB1' : 'AB0',
          obstaclesPx.map((o) => `${o.kind[0]}:${o.x.toFixed(0)},${o.y.toFixed(0)},${o.width.toFixed(0)},c${o.charges}`).join(';'),
          pickupsPx.map((p) => `${p.kind}:${p.x.toFixed(0)},${p.y.toFixed(0)},${p.radius.toFixed(0)},v${p.value}`).join(';'),
          puwsPx.map((w) => `${w.wall}:${w.startPx.toFixed(0)}-${w.endPx.toFixed(0)}`).join(';'),
          tunnelsPx.map((t) => `${t.color}:${t.x.toFixed(0)},${t.y.toFixed(0)}`).join(';'),
          detectionLinesPx.map((d) => `${d.x1.toFixed(0)},${d.y1.toFixed(0)}-${d.x2.toFixed(0)},${d.y2.toFixed(0)}`).join(';'),
          alliesPx.map((a) => `${a.x.toFixed(0)},${a.y.toFixed(0)}`).join(';'),
          launcherPanelsPx.map((lp) => `${lp.x.toFixed(0)},${lp.y.toFixed(0)},r${lp.ready ? 1 : 0},${lp.hitType[0]},ab${lp.antiBlock ? 1 : 0}`).join(';'),
          `lm:${this.state.launcherAngleMode || 'flip180'}`,
          enemiesPx.map((e) => `${e.kind[0]}:${e.x.toFixed(0)},${e.y.toFixed(0)},${e.radius.toFixed(0)},v${e.vanishOnHit ? 1 : 0},d${e.defeated ? 1 : 0},i${e.startInvisible ? 1 : 0}`).join(';'),
          targetPinsPx.map((t) => `${t.x.toFixed(0)},${t.y.toFixed(0)},${t.hitRadius.toFixed(0)},v${t.vanishOnHit ? 1 : 0},d${t.defeated ? 1 : 0},i${t.startInvisible ? 1 : 0}`).join(';'),
          nonEmptyPlans
            .map(
              (p) =>
                `${p.id}=[${p.steps
                  .map(
                    (s) =>
                      `${s.actor === 'launcher' ? 'L>' : ''}${s.type}:${s.count}:${s.rangeMode || ''}:${s.maxCount != null ? s.maxCount : ''}:${s.ref}:${(s.refs || []).join(',')}:${s.matchMode || 'all'}:re${s.reqEnergy ? 1 : 0}rm${s.reqMine ? 1 : 0}rp${s.reqPhoton ? `${s.reqPhotonMode || 'gte'}:${s.reqPhotonMin || 1}-${s.reqPhotonMax || ''}` : 0}:pw${s.reqPcwLevel || 0}:hw${s.reqHcwLevel || 0}:${s.anyOrderWithPrev ? 1 : 0}:${s.avoidEnemy ? 1 : 0}${s.avoidTarget ? 1 : 0}${s.avoidDebuff ? 1 : 0}:${s.alsoType}:${s.alsoCount}`
                  )
                  .join(';')}]`
            )
            .join('||'),
        ].join('|');

        if (this._planSolveCacheKey === solveKey) {
          solvedPlanResult = this._planSolveCache;
        } else if (this.state.activeDrag && this.state.activeDrag.type !== 'aim') {
          // Defer heavy re-solve while actively dragging objects on canvas; re-solves immediately on pointerup
          solvedPlanResult = this._planSolveCache;
        } else {
          solvedPlanResult = Physics.solveRoutePlans({
            bounds: arenaRect,
            start: trajectory.clampedStart,
            ballRadius,
            defaultHitRadius: defaultHitR,
            maxBounces: this.state.maxBounces,
            monsterType: startHitType,
            targets: targetPinsPx,
            enemies: enemiesPx,
            obstacles: obstaclesPx,
            pickups: pickupsPx,
            puws: puwsPx,
            tunnels: tunnelsPx,
            detectionLines: detectionLinesPx,
            allies: alliesPx,
            launcherPanels: launcherPanelsPx,
            launcherAngleMode: this.state.launcherAngleMode || 'flip180',
            ssMode: !!this.state.ssMode,
            wallMode: this.state.wallMode || 'default',
            pcwStartLevel: this.state.pcwStartLevel || 1,
            scwStartSide: this.state.scwStartSide || 'left',
            antiBlock: this.state.antiBlock,
            routePlans: nonEmptyPlans,
            maxPerPlan: 12,
            maxAll: 18,
          });
          this._planSolveCacheKey = solveKey;
          this._planSolveCache = solvedPlanResult;
        }
      } else {
        this._planSolveCacheKey = '';
        this._planSolveCache = { byPlan: {}, all: [] };
      }

      const handleDist = Math.min(115, Math.max(58, arenaRect.width * 0.24));
      const dir = Physics.directionFromAngle(this.state.angleDeg);
      const handlePos = {
        x: trajectory.clampedStart.x + dir.dx * handleDist,
        y: trajectory.clampedStart.y + dir.dy * handleDist,
      };

      // V11.2 Compute 4-direction Block Extend Handles & live Drag-Extend Ghost Preview
      const blockExtendHandles = [];
      let blockExtendPreview = null;
      const arenaAspect = arenaRect.height > 0 ? arenaRect.width / arenaRect.height : MS_ARENA_W_TO_H;
      const activeExtendDrag =
        this.state.activeDrag && this.state.activeDrag.type === 'blockExtend' ? this.state.activeDrag : null;

      if (!this.state.editWalls && this.state.interactionTool === 'aim' && this.state.selectedObstacleId) {
        const selObsPx = obstaclesPx.find(
          (o) => o.id === this.state.selectedObstacleId && o.kind !== 'energy_container'
        );
        if (selObsPx) {
          const avail = Physics.getBlockExtendHandleAvailability(
            selObsPx,
            arenaAspect,
            this.state.obstacles,
            MAX_OBSTACLES
          );
          const offset = 15;
          const dirs = [
            { dir: 'up', x: selObsPx.cx, y: selObsPx.y - offset, edgeX: selObsPx.cx, edgeY: selObsPx.y },
            { dir: 'down', x: selObsPx.cx, y: selObsPx.y + selObsPx.height + offset, edgeX: selObsPx.cx, edgeY: selObsPx.y + selObsPx.height },
            { dir: 'left', x: selObsPx.x - offset, y: selObsPx.cy, edgeX: selObsPx.x, edgeY: selObsPx.cy },
            { dir: 'right', x: selObsPx.x + selObsPx.width + offset, y: selObsPx.cy, edgeX: selObsPx.x + selObsPx.width, edgeY: selObsPx.cy },
          ];
          for (let i = 0; i < dirs.length; i++) {
            const d = dirs[i];
            const isActiveDir = !!(activeExtendDrag && activeExtendDrag.obstacleId === selObsPx.id && activeExtendDrag.dir === d.dir);
            if (!avail[d.dir] && !isActiveDir) continue;
            const isHoveredDir = !!(
              this._hoveredBlockExtend &&
              this._hoveredBlockExtend.obstacleId === selObsPx.id &&
              this._hoveredBlockExtend.dir === d.dir
            );
            blockExtendHandles.push({
              obstacleId: selObsPx.id,
              dir: d.dir,
              x: d.x,
              y: d.y,
              edgeX: d.edgeX,
              edgeY: d.edgeY,
              r: 9,
              active: isActiveDir,
              hovered: isHoveredDir,
            });
          }
        }
      }

      if (activeExtendDrag) {
        const originPx = obstaclesPx.find((o) => o.id === activeExtendDrag.obstacleId);
        if (originPx) {
          const rawSlots = activeExtendDrag.previewSlots || [];
          let addNum = 0;
          const slotsPx = rawSlots.map((sl) => {
            const szPx = Math.max(12, (sl.sizePct / 100) * arenaRect.width);
            const cx = arenaRect.x + sl.u * arenaRect.width;
            const cy = arenaRect.y + sl.v * arenaRect.height;
            const num = sl.occupied ? 0 : ++addNum;
            return {
              ...sl,
              cx,
              cy,
              x: cx - szPx / 2,
              y: cy - szPx / 2,
              width: szPx,
              height: szPx,
              addNumber: num,
            };
          });
          blockExtendPreview = {
            originPx,
            dir: activeExtendDrag.dir,
            dragged: !!activeExtendDrag.dragged,
            slots: slotsPx,
            newCount: addNum,
          };
        }
      }

      // V11.3 Project Vision-Based Cannons (fixed 80x80u square, exact same size as Blocks & ECs)
      const vcSizePx = Math.max(12, (FIXED_EC_SIZE_PCT / 100) * arenaRect.width);
      const visionBasesPx = (this.state.visionBases || []).map((vc, idx) => {
        const cx = arenaRect.x + vc.u * arenaRect.width;
        const cy = arenaRect.y + vc.v * arenaRect.height;
        return {
          id: vc.id,
          label: `VC${idx + 1}`,
          u: vc.u,
          v: vc.v,
          cx,
          cy,
          x: cx - vcSizePx / 2,
          y: cy - vcSizePx / 2,
          width: vcSizePx,
          height: vcSizePx,
        };
      });

      const visionEval = Physics.computeVisionTrajectories({
        trajectory,
        arena: arenaRect,
        visionBases: visionBasesPx,
        obstacles: obstaclesPx,
        antiBlock: this.state.antiBlock,
        enemies: enemiesPx,
        targets: targetPinsPx,
        maxBounces: this.state.maxBounces,
        defaultHitRadius: Math.max(8, arenaRect.width * 0.034),
      });

      return {
        baseMediaRect,
        mediaRect,
        arenaRect,
        trajectory,
        handlePos,
        obstaclesPx,
        blockExtendHandles,
        blockExtendPreview,
        pickupsPx,
        puwsPx,
        visionBasesPx,
        visionEval,
        tunnelsPx,
        launcherPanelsPx,
        launcherEval,
        alliesPx,
        detectionLinesPx,
        enemiesPx,
        targetPinsPx,
        targetEval: mechEval,
        mechEval,
        routePlanEval,
        routePlanEvalsById,
        solvedPlanResult,
        solvedPlanRoutes: solvedPlanResult.all || [],
        state: this.state,
        backdrop: this.backdrop,
      };
    }

    renderNow() {
      const scene = this._computeScene();
      this.lastScene = scene;
      this.renderer.render(scene);
      this._updateTelemetryDOM(scene);
    }

    _updateTelemetryDOM(scene) {
      const { trajectory } = scene;
      const info = trajectory.angleInfo;

      if (document.activeElement !== this.dom.angleNumberInput) {
        this.dom.angleNumberInput.value = info.angleDeg.toFixed(1);
      }
      this.dom.angleSlider.value = info.angleDeg.toFixed(1);

      this.dom.readoutHoriz.textContent = `${info.fromHorizontalDeg.toFixed(1)}°`;
      this.dom.readoutVert.textContent = `${info.fromVerticalDeg.toFixed(1)}°`;
      this.dom.readoutSlope.textContent = info.slopeLabel;
      this.dom.readoutLength.textContent = `${trajectory.totalLengthInWidths.toFixed(2)}× W`;

      this._renderTargetsEnemiesAndFlowDOM(scene);
      this._renderRoutePlannerDOM(scene);
      this._renderMechanicsInspectorDOM(scene);
      this._renderVisionPathBar(scene);
      this._syncFloatingPopover(scene);

      // Update bounce sequence tags
      const wallNames = {
        top: 'Top',
        bottom: 'Bottom',
        left: 'Left',
        right: 'Right',
        corner: 'Corner',
        block: 'Block',
        energy: 'Energy',
        enemy: 'Enemy',
        target: 'Target',
      };

      const seqEl = this.dom.bounceSequence;
      if (trajectory.bounces.length === 0 && !trajectory.sandwiched) {
        const startColor = Renderer.getHitTypePathColor(trajectory.startingHitType);
        seqEl.innerHTML =
          `<span class="bounce-tag"><span class="bounce-dot" style="background:${startColor}"></span>Direct Line (0 bounces)</span>`;
      } else {
        let html = '';
        for (const b of trajectory.bounces) {
          const color = b.irehan
            ? '#f43f5e'
            : b.hitType === 'energy'
              ? '#facc15'
              : b.hitType === 'block'
                ? '#cbd5e1'
                : Renderer.getHitTypePathColor(b.monsterTypeAtBounce);
          const irehanStyle = b.irehan ? ' style="border-color:rgba(244,63,94,0.75);color:#ffe4e6;"' : '';
          const suffix = b.irehan ? ' · ⚠ IREHAN' : b.nearDefectEdge ? ' · ⚡Edge' : '';
          const titleAttr = b.irehan
            ? ' title="Tangent reflection (>90° Irehan / 謎反射): angle deflected non-parallel"'
            : b.nearDefectEdge
              ? ' title="Near grazing H↔V flip / Defect Angle zone (~8° margin)"'
              : '';
          html += `<span class="bounce-tag"${irehanStyle}${titleAttr}><span class="bounce-dot" style="background:${color}"></span>#${b.bounceNumber} ${wallNames[b.wall] || b.wall}${suffix}</span>`;
        }
        if (trajectory.sandwiched) {
          html += `<span class="bounce-tag" style="border-color:rgba(251,146,60,0.65);color:#fef08a;"><span class="bounce-dot" style="background:#fb923c"></span>卡點 ${trajectory.sandwiched.pairLabel}</span>`;
        }
        seqEl.innerHTML = html;
      }
    }

    _renderTargetsEnemiesAndFlowDOM(scene) {
      const { targetPinsPx, enemiesPx, mechEval } = scene;
      const tStrip = this.dom.targetPinsStrip;
      const eStrip = this.dom.enemiesStrip;
      const pinCount = targetPinsPx.length;
      const enemyCount = enemiesPx.length;
      const alliesPx = scene.alliesPx || [];
      const allyCount = alliesPx.length;
      const hasPins = pinCount > 0;
      const hasEnemies = enemyCount > 0;
      const hitCount = mechEval ? mechEval.hitCount : 0;
      const allHit = !!(mechEval && mechEval.allHit);

      this.dom.btnClearTarget.disabled = !hasPins;
      this.dom.btnClearEnemies.disabled = !hasEnemies;
      if (this.dom.btnClearAllies) this.dom.btnClearAllies.disabled = allyCount === 0;
      tStrip.classList.toggle('hidden', !hasPins);
      eStrip.classList.toggle('hidden', !hasEnemies);
      if (this.dom.alliesStrip) {
        this.dom.alliesStrip.classList.toggle('hidden', allyCount === 0);
        if (allyCount > 0) {
          const touchedSet = new Set((mechEval && mechEval.touchedAllyIds) || []);
          const alSig =
            (this.state.selectedAllyId || '') +
            '|' +
            alliesPx.map((a) => `${a.id}:${a.label}:${touchedSet.has(a.id) ? 1 : 0}`).join('|');
          if (this.dom.alliesStrip.dataset.sig !== alSig) {
            this.dom.alliesStrip.dataset.sig = alSig;
            this.dom.alliesStrip.innerHTML = alliesPx
              .map((a) => {
                const isTouched = touchedSet.has(a.id);
                const isSel = a.id === this.state.selectedAllyId;
                return (
                  `<span class="target-chip ally-chip${isTouched ? ' touched' : ''}${isSel ? ' selected' : ''}" data-select-ally="${a.id}" title="Teammate ${a.label} (pass-through)">` +
                  `<span>${a.label}${isTouched ? ' ✓' : ''}</span>` +
                  `<button type="button" class="target-chip-del" data-remove-ally="${a.id}" title="Remove ${a.label}">×</button>` +
                  `</span>`
                );
              })
              .join('');
          }
        } else {
          this.dom.alliesStrip.dataset.sig = '';
          this.dom.alliesStrip.innerHTML = '';
        }
      }
      this.dom.selectedTargetSizeBox.classList.toggle(
        'hidden',
        !hasPins || (hasEnemies && this.state.popoverTargetType === 'enemy')
      );
      this.dom.selectedEnemySizeBox.classList.toggle(
        'hidden',
        !hasEnemies || (hasPins && this.state.popoverTargetType !== 'enemy')
      );

      // Render Target / WP chips
      if (hasPins) {
        const perTarget = (mechEval && mechEval.perTarget) || [];
        const selId = this.state.selectedTargetPinId;
        const sig =
          selId +
          '|' +
          targetPinsPx
            .map((p, i) => {
              const ev = perTarget[i];
              const stats = ev
                ? `${ev.hit ? 1 : 0}:${ev.energyDelivered}:${ev.photonsDelivered}:${ev.minesDelivered}:${ev.vanished ? 1 : 0}`
                : '0:0:0:0:0';
              return `${p.id}:${stats}:${p.radiusPct.toFixed(1)}:${p.startInvisible ? 1 : 0}:${p.vanishOnHit ? 1 : 0}:${p.defeated ? 1 : 0}`;
            })
            .join('|');

        if (tStrip.dataset.sig !== sig) {
          tStrip.dataset.sig = sig;
          tStrip.innerHTML = targetPinsPx
            .map((p, i) => {
              const ev = perTarget[i];
              const isDefeated = !!p.defeated;
              const isVanishMode = !isDefeated && !!p.vanishOnHit;
              const isHit = !isDefeated && !!(ev && ev.hit);
              const isSel = p.id === selId;
              const isInvis = !isDefeated && !!p.startInvisible;
              const extras = [];
              if (!isDefeated) {
                if (ev && ev.energyDelivered > 0) extras.push(`${ev.energyDelivered}⚡`);
                if (ev && ev.photonsDelivered > 0) extras.push(`${ev.photonsDelivered}✨`);
                if (ev && ev.minesDelivered > 0) extras.push(`${ev.minesDelivered}💣`);
                if (ev && ev.vanished) extras.push('OFF');
              } else {
                extras.push('✕ OFF');
              }
              const suffix = extras.length > 0 ? ` · ${extras.join(' ')}` : '';
              return (
                `<span class="target-chip${isDefeated ? ' defeated' : isHit ? ' hit' : ''}${isInvis ? ' invis-mode' : ''}${isVanishMode ? ' vanish-mode' : ''}${isSel ? ' selected' : ''}" data-select-pin="${p.id}" title="Select Target T${i + 1} (${p.radiusPct.toFixed(1)}%${isDefeated ? ', dead/off (immune to Invis Panels)' : isInvis ? ', starts Invisible' : ''}${isVanishMode ? ', vanishes on 1st hit' : ''})">` +
                `<span>${isHit ? '★ ' : ''}T${i + 1}${isInvis ? ' ◐' : ''}${isVanishMode ? ' ◌' : ''}${suffix}</span>` +
                `<button type="button" class="target-chip-del" data-remove-pin="${p.id}" title="Remove T${i + 1}">×</button>` +
                `</span>`
              );
            })
            .join('');
        }

        const selIdx = Math.max(0, targetPinsPx.findIndex((p) => p.id === selId));
        const selPin = targetPinsPx[selIdx];
        if (selPin) {
          this.dom.selectedTargetSizeLabel.textContent = `T${selIdx + 1} Size (WP/Goal)`;
          this.dom.targetSizeValue.textContent = `${selPin.radiusPct.toFixed(1)}%`;
          if (document.activeElement !== this.dom.targetSizeSlider) {
            this.dom.targetSizeSlider.value = selPin.radiusPct.toFixed(1);
          }
          if (this.dom.targetInvisHint) {
            this.dom.targetInvisHint.textContent = selPin.defeated
              ? 'Disabled (✕ Off — ignores Invis Panels)'
              : selPin.startInvisible
                ? 'Starts Invisible (◐)'
                : 'Visible';
          }
          this.dom.selectedTargetSizeBox.querySelectorAll('[data-target-invis]').forEach((btn) => {
            btn.classList.toggle('active', (btn.dataset.targetInvis === '1') === !!selPin.startInvisible);
          });
          const tMode = selPin.defeated ? 'dead' : selPin.vanishOnHit ? 'vanish' : 'solid';
          if (this.dom.targetModeHint) {
            this.dom.targetModeHint.textContent =
              tMode === 'dead'
                ? 'Vanished / Dead (ignores Invis Panels)'
                : tMode === 'vanish'
                  ? 'Vanishes after 1st hit'
                  : 'Stays solid';
          }
          this.dom.selectedTargetSizeBox.querySelectorAll('[data-target-mode]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.targetMode === tMode);
          });
        }
      } else {
        tStrip.dataset.sig = '';
        tStrip.innerHTML = '';
        if (this.state.popoverTargetType === 'target') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
      }

      // Render Enemy Hitbox chips
      if (hasEnemies) {
        const perEnemy = (mechEval && mechEval.perEnemy) || [];
        const selId = this.state.selectedEnemyId;
        const sig =
          selId +
          '|' +
          enemiesPx
            .map((en, i) => {
              const ev = perEnemy[i];
              const stats = ev
                ? `${ev.hit ? 1 : 0}:${ev.energyConsumed}:${ev.photonsConsumed}:${ev.minesConsumed}:${ev.puwConsumed || 0}:${ev.vanished ? 1 : 0}`
                : '0:0:0:0:0:0';
              return `${en.id}:${en.kind}:${en.label}:${stats}:${en.radiusPct.toFixed(1)}:${en.vanishOnHit ? 1 : 0}:${en.defeated ? 1 : 0}:${en.startInvisible ? 1 : 0}`;
            })
            .join('|');

        if (eStrip.dataset.sig !== sig) {
          eStrip.dataset.sig = sig;
          eStrip.innerHTML = enemiesPx
            .map((en, i) => {
              const ev = perEnemy[i];
              const isShield = en.kind === 'shield';
              const isFanShield = en.kind === 'fan_shield';
              const isAnyShield = isShield || isFanShield;
              const isDefeated = !!en.defeated;
              const isHit = !isDefeated && !!(ev && ev.hit);
              const isVanishMode = !isDefeated && !!en.vanishOnHit;
              const isStartInvis = !isDefeated && !isAnyShield && !!en.startInvisible;
              const isVanished = !isDefeated && !!(ev && ev.vanished);
              const isSel = en.id === selId;
              const drained = [];
              if (isDefeated) {
                drained.push('✕ OFF');
              } else {
                if (ev && ev.energyConsumed > 0) drained.push(`-${ev.energyConsumed}⚡`);
                if (ev && ev.photonsConsumed > 0) drained.push(`-${ev.photonsConsumed}✨`);
                if (ev && ev.minesConsumed > 0) drained.push(`-${ev.minesConsumed}💣`);
                if (ev && ev.puwConsumed > 0) drained.push(`-LV${ev.puwConsumed}🔥`);
                if (isVanished) drained.push('OFF');
              }
              const suffix = drained.length > 0 ? ` · ${drained.join(' ')}` : '';
              const invisGlyph = isStartInvis ? ' ◐' : '';
              const vanishGlyph = isVanishMode ? ' ◌' : '';
              const kindCls = isFanShield ? 'fan-shield' : isShield ? 'shield' : 'enemy';
              const cls =
                'target-chip ' +
                kindCls +
                (isDefeated ? ' defeated' : '') +
                (isStartInvis ? ' invis-mode' : '') +
                (isVanishMode ? ' vanish-mode' : '') +
                (isVanished ? ' vanished' : isHit ? ' hit' : '') +
                (isSel ? ' selected' : '');
              const diaU = Math.round(((en.radiusPct * 2) / 100) * MS_ARENA_W_UNITS);
              const tip = isDefeated
                ? `${en.label} is Vanished / Dead (off map — immune to Invis Panels; click to revive)`
                : isFanShield
                  ? `Select Fan/Warp Shield ${en.label} (${diaU}u, always visible)`
                  : isShield
                    ? `Select Shield/Biton ${en.label} (${diaU}u, always visible)`
                    : `Select Enemy Hitbox ${en.label} (${en.radiusPct.toFixed(1)}%${isStartInvis ? ', starts Invisible' : ''}${isVanishMode ? ', vanishes on 1st hit' : ''})`;
              const prefixIcon = isFanShield ? '❖ ' : isShield ? '🛡 ' : '';
              return (
                `<span class="${cls}" data-select-enemy="${en.id}" title="${tip}">` +
                `<span>${prefixIcon}${en.label}${invisGlyph}${vanishGlyph}${suffix}</span>` +
                `<button type="button" class="target-chip-del" data-remove-enemy="${en.id}" title="Remove ${en.label}">×</button>` +
                `</span>`
              );
            })
            .join('');
        }

        const selIdx = Math.max(0, enemiesPx.findIndex((en) => en.id === selId));
        const selEn = enemiesPx[selIdx];
        if (selEn) {
          const isSelShield = selEn.kind === 'shield';
          const isSelFanShield = selEn.kind === 'fan_shield';
          const isSelAnyShield = isSelShield || isSelFanShield;
          const diaU = Math.round(((selEn.radiusPct * 2) / 100) * MS_ARENA_W_UNITS);
          this.dom.selectedEnemySizeLabel.textContent = isSelFanShield
            ? `${selEn.label} Fan/Warp Shield (${diaU}u)`
            : isSelShield
              ? `${selEn.label} Shield/Biton (${diaU}u)`
              : `${selEn.label} Hitbox Size`;
          this.dom.enemySizeValue.textContent = `${selEn.radiusPct.toFixed(1)}%`;
          if (document.activeElement !== this.dom.enemySizeSlider) {
            this.dom.enemySizeSlider.value = selEn.radiusPct.toFixed(1);
          }
          if (this.dom.enemyInvisHint) {
            this.dom.enemyInvisHint.textContent = selEn.defeated
              ? 'Disabled (✕ Off — ignores Invis Panels)'
              : isSelAnyShield
                ? 'Always Visible (Immune to Invis)'
                : selEn.startInvisible
                  ? 'Starts Invisible (◐)'
                  : 'Visible';
          }
          if (this.dom.enemyInvisSegmented) {
            this.dom.enemyInvisSegmented.classList.toggle('hidden', isSelAnyShield);
          }
          this.dom.selectedEnemySizeBox.querySelectorAll('[data-enemy-invis]').forEach((btn) => {
            btn.classList.toggle('active', (btn.dataset.enemyInvis === '1') === !!selEn.startInvisible);
          });
          const eMode = selEn.defeated ? 'dead' : selEn.vanishOnHit ? 'vanish' : 'solid';
          this.dom.enemyVanishHint.textContent =
            eMode === 'dead'
              ? 'Vanished / Dead (ignores Invis Panels)'
              : eMode === 'vanish'
                ? 'Vanishes after 1st hit'
                : 'Stays solid';
          this.dom.selectedEnemySizeBox.querySelectorAll('[data-enemy-mode]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.enemyMode === eMode);
          });
        }
      } else {
        eStrip.dataset.sig = '';
        eStrip.innerHTML = '';
        if (this.state.popoverTargetType === 'enemy') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
      }

      // Header hit/count badge
      this.dom.targetHitBadge.classList.toggle('hidden', hitCount === 0);
      this.dom.targetPinBadge.classList.toggle('hidden', hitCount > 0);
      if (hitCount > 0) {
        const star = allHit ? '★ ' : '';
        this.dom.targetHitBadge.textContent =
          pinCount === 1 ? '★ T1 HIT' : `${star}${hitCount}/${pinCount} T HIT`;
      } else {
        const shieldCount = enemiesPx.filter((e) => e.kind === 'shield').length;
        const fanCount = enemiesPx.filter((e) => e.kind === 'fan_shield').length;
        const pureEnemyCount = enemyCount - shieldCount - fanCount;
        const badgeParts = [`${pinCount} T`, `${pureEnemyCount} E`];
        if (shieldCount > 0) badgeParts.push(`${shieldCount} S`);
        if (fanCount > 0) badgeParts.push(`${fanCount} F`);
        this.dom.targetPinBadge.textContent = badgeParts.join(' · ');
      }

      // Live Path Resource Summary & Chronological Path Events Strip
      const endE = mechEval ? mechEval.endingEnergy : 0;
      const endPh = mechEval ? mechEval.endingPhotons : 0;
      const endMn = mechEval ? mechEval.endingMines : 0;
      const endPuw = mechEval ? mechEval.endingPuwLevel || 0 : 0;
      const hasPuw = !!(mechEval && mechEval.hasPuw);
      const wm = this.state.wallMode || 'default';
      const baseRes = hasPuw || endPuw > 0
        ? `⚡${endE} · ✨${endPh} · 💣${endMn}/4 · 🔥LV${endPuw}`
        : `⚡${endE} · ✨${endPh} · 💣${endMn}/4`;
      let wmSuffix = '';
      if (wm === 'power_change' && mechEval) {
        const cNames = { 1: 'B1', 2: 'Y2', 3: 'R3' };
        wmSuffix = ` · PCW:${cNames[mechEval.endingPcwLevel || this.state.pcwStartLevel || 1]}`;
      } else if (wm === 'hit_charge' && mechEval) {
        wmSuffix = ` · HCW:LV${mechEval.endingHcwLevel || 0}`;
      } else if (wm === 'slip_change' && mechEval) {
        const sCap = { top: 'T', right: 'R', bottom: 'B', left: 'L' };
        wmSuffix = ` · SLIP:${sCap[mechEval.endingSlipSide || this.state.scwStartSide || 'left']}`;
      }
      if (mechEval && mechEval.hasAllies) {
        wmSuffix += ` · 🤝${mechEval.alliesTouchedCount}/${mechEval.totalAllies}`;
      }
      if (mechEval && mechEval.lastLauncherPanelLabel) {
        wmSuffix += ` · NEXT:${mechEval.lastLauncherPanelLabel}`;
      }
      this.dom.pathResourceSummary.textContent = baseRes + wmSuffix;

      const evStrip = this.dom.pathEventsStrip;
      const events = ((mechEval && mechEval.events) || []).filter((ev) => ev.type !== 'wall');
      const visionList = (scene.visionEval && scene.visionEval.visions) || [];
      const evSig =
        events
          .map((ev) => {
            if (ev.type === 'ally') return `AL:${ev.label}`;
            if (ev.type === 'launcher_panel') return `LP:${ev.label}`;
            if (ev.type === 'photon') return `P:${ev.label}:${ev.value}:${ev.photonsAfter}`;
            if (ev.type === 'mine') return `M:${ev.label}:${ev.minesAfter}:${ev.capped ? 1 : 0}`;
            if (ev.type === 'panel') return `NB:${ev.label}`;
            if (ev.type === 'debuff_panel') return `ND:${ev.label}`;
            if (ev.type === 'type_panel') return `TC:${ev.label}:${ev.fromType}:${ev.toType}`;
            if (ev.type === 'invis_panel') return `IP:${ev.label}:${ev.parityAfter}`;
            if (ev.type === 'tunnel') return `TN:${ev.color}:${ev.label}`;
            if (ev.type === 'detection_line') return `DL:${ev.label}`;
            if (ev.type === 'puw') return `W:${ev.label}:${ev.levelAfter}`;
            if (ev.type === 'pcw') return `PCW:${ev.wall}:${ev.levelAfter}`;
            if (ev.type === 'hcw') return `HCW:${ev.wall}:${ev.levelAfter}`;
            if (ev.type === 'slip') return `SLP:${ev.fromWall}:${ev.toWall}`;
            if (ev.type === 'ec') return `C:${ev.label}:${ev.energyAfter}`;
            if (ev.type === 'sandwich') return `SW:${ev.pairLabel}:p${ev.pcwLevelAtHit || 0}:h${ev.hcwUsed || 0}`;
            if (ev.type === 'enemy') return `E:${ev.label}:${ev.energyUsed}:${ev.photonsUsed}:${ev.minesUsed}:${ev.puwUsed || 0}:${ev.pcwLevelAtHit || 0}:${ev.hcwUsed || 0}:${ev.vanishedAfter ? 1 : 0}:${ev.irehan ? 1 : 0}`;
            return `T:${ev.label}:${ev.energyUsed}:${ev.photonsUsed}:${ev.minesUsed}:${ev.puwUsed || 0}:${ev.pcwLevelAtHit || 0}:${ev.hcwUsed || 0}:${ev.irehan ? 1 : 0}`;
          })
          .join('|') +
        '||V:' +
        visionList
          .map((v) => `${v.sourceLabel}>${v.launcherLabel}:${v.hitType}:${v.angleDeg.toFixed(1)}:${v.hitTargetIndices.join(',')}:${v.hitEnemyIndices.join(',')}:${v.sandwiched ? 1 : 0}`)
          .join('|');

      if (evStrip.dataset.sig !== evSig) {
        evStrip.dataset.sig = evSig;
        if (events.length === 0 && visionList.length === 0) {
          evStrip.innerHTML =
            '<p class="routes-empty" style="margin: 0;">Drag Mechanics (left dock) and Enemies / Targets (right dock) onto the arena to simulate exact resource drain &amp; delivery.</p>';
        } else {
          const evHtml = events
            .map((ev, idx) => {
              const arrow = idx > 0 ? '<span class="path-ev-arrow">→</span>' : '';
              if (ev.type === 'ally') {
                return `${arrow}<span class="path-ev-tag ev-ally" title="Touched teammate ${ev.label} (${ev.touchedCountAfter} distinct allies touched)">🤝 ${ev.label}</span>`;
              }
              if (ev.type === 'launcher_panel') {
                return `${arrow}<span class="path-ev-tag ev-lp" title="Passed over Launcher Panel ${ev.label} (last touched becomes next turn's launch pad)">🚀 ${ev.label}</span>`;
              }
              if (ev.type === 'photon') {
                return `${arrow}<span class="path-ev-tag ev-photon" title="Collected ${ev.label} (+${ev.value}, now holding ${ev.photonsAfter}✨)">${ev.label} +${ev.value}✨</span>`;
              }
              if (ev.type === 'mine') {
                const capText = ev.capped ? 'max 4' : `${ev.minesAfter}/4`;
                return `${arrow}<span class="path-ev-tag ev-mine" title="Swept ${ev.label} (holding ${ev.minesAfter}/4 mines)">${ev.label} +1💣(${capText})</span>`;
              }
              if (ev.type === 'panel') {
                return `${arrow}<span class="path-ev-tag ev-panel-buff" title="Stepped on Buff Panel ${ev.label} (65u)">${ev.label} ▲</span>`;
              }
              if (ev.type === 'debuff_panel') {
                return `${arrow}<span class="path-ev-tag ev-panel-debuff" title="Stepped on Debuff Panel ${ev.label} (65u)">${ev.label} ▼</span>`;
              }
              if (ev.type === 'type_panel') {
                const modeLabel = ev.fromType === 'pierce' ? 'P→R' : 'R→P';
                const modeTitle = ev.fromType === 'pierce' ? 'Pierce → Reflect' : 'Reflect → Pierce';
                return `${arrow}<span class="path-ev-tag ev-panel-type" title="Hit Type Change Panel ${ev.label} (${modeTitle})">${ev.label} ${modeLabel}</span>`;
              }
              if (ev.type === 'invis_panel') {
                return `${arrow}<span class="path-ev-tag ev-panel-invis" title="Invis Panel ${ev.label} (80u — toggled enemy/target visibility, panel turned OFF)">${ev.label} ◐</span>`;
              }
              if (ev.type === 'tunnel') {
                const cName = TUNNEL_COLOR_NAMES[ev.color] || ev.color;
                return `${arrow}<span class="path-ev-tag ev-tunnel tn-${ev.color}" title="Teleported via ${cName} Tele-Tunnel (${ev.label}) preserving exact angle">🌀 ${ev.label}</span>`;
              }
              if (ev.type === 'detection_line') {
                return `${arrow}<span class="path-ev-tag ev-detect-line" title="Passed through Detection Line ${ev.label} (non-stacking, pass-through)">╱ ${ev.label}</span>`;
              }
              if (ev.type === 'puw') {
                return `${arrow}<span class="path-ev-tag ev-puw" title="Hit ${ev.label} (now LV${ev.levelAfter}, wall turned OFF)">${ev.label} LV${ev.levelAfter}🔥</span>`;
              }
              if (ev.type === 'pcw') {
                return `${arrow}<span class="path-ev-tag ev-pcw-${ev.levelAfter}" title="Power Change Wall: ${ev.label} changed color to ${ev.colorName} (Lv${ev.levelAfter})">${ev.wall[0].toUpperCase()}→${ev.colorName[0]}${ev.levelAfter}</span>`;
              }
              if (ev.type === 'hcw') {
                return `${arrow}<span class="path-ev-tag ev-hcw" title="Hit-Charge Wall: ${ev.label} charged to LV${ev.levelAfter}/4">${ev.wall[0].toUpperCase()} HCW LV${ev.levelAfter}</span>`;
              }
              if (ev.type === 'slip') {
                return `${arrow}<span class="path-ev-tag ev-slip" title="Slip-Change Wall: slipped from ${ev.fromWall} wall to ${ev.toWall} wall (0 bounces)">${ev.label}</span>`;
              }
              if (ev.type === 'ec') {
                return `${arrow}<span class="path-ev-tag ev-ec" title="Bounced off ${ev.label} (holding ${ev.energyAfter}⚡)">${ev.label} +1⚡</span>`;
              }
              if (ev.type === 'sandwich') {
                return `${arrow}<span class="path-ev-tag ev-sandwich" title="Sandwiched (卡點) in gap ${ev.pairLabel} — path ends in gap">卡點 ${ev.pairLabel}</span>`;
              }
              if (ev.type === 'enemy') {
                const used = [];
                if (ev.energyUsed > 0) used.push(`-${ev.energyUsed}⚡`);
                if (ev.photonsUsed > 0) used.push(`-${ev.photonsUsed}✨`);
                if (ev.minesUsed > 0) used.push(`-${ev.minesUsed}💣`);
                if (ev.puwUsed > 0) used.push(`-LV${ev.puwUsed}🔥`);
                if (ev.hcwUsed > 0) used.push(`HCW${ev.hcwUsed}`);
                if (ev.hcwReset) used.push('↻HCW');
                if (ev.pcwLevelAtHit > 0) used.push(`PCW${ev.pcwLevelAtHit}`);
                if (ev.vanishedAfter) used.push('vanish');
                if (ev.irehan) used.push('⚠ IREHAN');
                const detail = used.length > 0 ? ` (${used.join(' ')})` : '';
                const irehanCls = ev.irehan ? ' irehan' : '';
                const isFanEv = ev.entityKind === 'fan_shield' || /^F\d+/.test(ev.label || '');
                const isShieldEv = !isFanEv && (ev.entityKind === 'shield' || /^S\d+/.test(ev.label || ''));
                const evCls = isFanEv ? 'ev-fan-shield' : isShieldEv ? 'ev-shield' : 'ev-enemy';
                const evTitle = isFanEv
                  ? `Fan/Warp Shield ${ev.label} contact${detail}`
                  : isShieldEv
                    ? `Shield/Biton ${ev.label} contact${detail}`
                    : `Enemy Hitbox ${ev.label} contact${detail}`;
                const evIcon = isFanEv ? '❖ ' : isShieldEv ? '🛡 ' : '';
                return `${arrow}<span class="path-ev-tag ${evCls}${irehanCls}" title="${evTitle}">${evIcon}${ev.label}${ev.vanishedAfter ? ' ◌' : ''}${detail}</span>`;
              }
              const used = [];
              if (ev.energyUsed > 0) used.push(`-${ev.energyUsed}⚡`);
              if (ev.photonsUsed > 0) used.push(`-${ev.photonsUsed}✨`);
              if (ev.minesUsed > 0) used.push(`-${ev.minesUsed}💣`);
              if (ev.puwUsed > 0) used.push(`-LV${ev.puwUsed}🔥`);
              if (ev.hcwUsed > 0) used.push(`HCW${ev.hcwUsed}`);
              if (ev.hcwReset) used.push('↻HCW');
              if (ev.pcwLevelAtHit > 0) used.push(`PCW${ev.pcwLevelAtHit}`);
              if (ev.irehan) used.push('⚠ IREHAN');
              const boosted = used.length > 0;
              const detail = boosted ? ` (${used.join(' ')})` : '';
              const irehanCls = ev.irehan ? ' irehan' : '';
              return `${arrow}<span class="path-ev-tag ev-target${boosted ? ' boosted' : ''}${irehanCls}" title="Target / WP ${ev.label} hit${detail}">${ev.label}${detail}</span>`;
            })
            .join('');

          const visHtml = visionList
            .map((v, vIdx) => {
              const hits = [];
              if (v.hitTargetIndices.length > 0) hits.push(v.hitTargetIndices.map((ti) => `T${ti + 1}`).join(','));
              if (v.hitEnemyIndices.length > 0) hits.push(v.hitEnemyIndices.map((ei) => `E${ei + 1}`).join(','));
              if (v.sandwiched) hits.push('卡點');
              const hitTxt = hits.length > 0 ? ` → ${hits.join('·')}` : '';
              const sep = events.length > 0 || vIdx > 0 ? '<span class="path-ev-arrow">·</span>' : '';
              const typeCls = v.hitType === 'reflect' ? ' reflect' : '';
              const typeLabel = v.hitType === 'reflect' ? 'Reflect' : 'Pierce';
              return `${sep}<span class="path-ev-tag ev-vision${typeCls}" title="Vision (${typeLabel}, ${v.angleDeg.toFixed(1)}°) fired from dead centre of ${v.launcherLabel} when ally touched ${v.sourceLabel}${hitTxt}">◎ ${v.sourceLabel}⇒${v.launcherLabel}${hitTxt}</span>`;
            })
            .join('');

          evStrip.innerHTML = evHtml + visHtml;
        }
      }
    }

    _renderVisionPathBar(scene) {
      const bar = this.dom.visionPathBar;
      if (!bar) return;
      const vcList = (scene && scene.visionBasesPx) || [];
      const lpEval = scene && scene.launcherEval;
      const hasLauncherPath = !!(lpEval && lpEval.trajectory && lpEval.trajectory.segments && lpEval.trajectory.segments.length > 0);
      if (vcList.length === 0 && !hasLauncherPath) {
        bar.classList.add('hidden');
        bar.dataset.sig = '';
        if (this.state.visionHiddenPaths && this.state.visionHiddenPaths.length > 0) {
          this.state.visionHiddenPaths = [];
        }
        if (this.state.hoveredVisionPathView !== null) this.state.hoveredVisionPathView = null;
        return;
      }

      bar.classList.remove('hidden');
      const visions = (scene.visionEval && scene.visionEval.visions) || [];
      const hiddenSet = new Set(this.state.visionHiddenPaths || []);
      const isAllyOn = !hiddenSet.has('ally');
      const isLauncherOn = !hasLauncherPath || !hiddenSet.has('launcher');
      const isAllOn = isAllyOn && isLauncherOn && visions.every((_, i) => !hiddenSet.has(`v:${i}`));
      const startType = (scene.trajectory && scene.trajectory.startingHitType) || this.state.monsterType || 'pierce';
      const allyColor = Renderer.getHitTypePathColor(startType);
      const lpColor = hasLauncherPath ? Renderer.getLauncherPathColor(lpEval.hitType) : '';
      const hiddenSig = Array.from(hiddenSet).sort().join(',');
      const sig = [
        hiddenSig,
        startType,
        hasLauncherPath ? `${lpEval.panelLabel}:${lpEval.hitType}` : 'nolp',
        visions.map((v) => `${v.id}:${v.sourceLabel}:${v.launcherLabel}:${v.hitType}`).join(','),
      ].join('|');

      if (bar.dataset.sig === sig) return;
      bar.dataset.sig = sig;

      let html =
        `<span class="vp-label" title="Toggle which trajectories are shown (click to toggle multiple, Shift+click to solo, shortcut: V)">👁 Paths</span>` +
        `<button type="button" class="vp-btn${isAllOn ? ' active' : ''}" data-vision-all="1" title="Show all paths">All</button>` +
        `<button type="button" class="vp-btn${isAllyOn ? ' active' : ' is-off'}" data-vision-toggle="ally" aria-pressed="${isAllyOn ? 'true' : 'false'}" style="--vp-color:${allyColor}" title="Toggle Original Ally path (Shift+click to solo)"><span class="vp-swatch solid" style="background:${allyColor}"></span>Ally</button>`;

      if (hasLauncherPath) {
        const lTypeLbl = lpEval.hitType === 'reflect' ? 'Reflect' : 'Pierce';
        html +=
          `<button type="button" class="vp-btn${isLauncherOn ? ' active' : ' is-off'}" data-vision-toggle="launcher" aria-pressed="${isLauncherOn ? 'true' : 'false'}" style="--vp-color:${lpColor}" ` +
          `title="Toggle Launched Orb path from ${lpEval.panelLabel} (${lTypeLbl}, ${lpEval.angleDeg.toFixed(1)}°) — Shift+click to solo">` +
          `<span class="vp-swatch solid" style="background:${lpColor}"></span>🚀 ${lpEval.panelLabel}</button>`;
      }

      let visibleVisionCount = 0;
      for (let i = 0; i < visions.length; i++) {
        const vis = visions[i];
        const st = Renderer.getVisionPathStyle(i, vis.hitType);
        const key = `v:${i}`;
        const isOn = !hiddenSet.has(key);
        if (isOn) visibleVisionCount++;
        const typeLbl = vis.hitType === 'reflect' ? 'Reflect' : 'Pierce';
        html +=
          `<button type="button" class="vp-btn${isOn ? ' active' : ' is-off'}" data-vision-toggle="${key}" aria-pressed="${isOn ? 'true' : 'false'}" style="--vp-color:${st.color}" ` +
          `title="Toggle Vision ${i + 1}: ${vis.sourceLabel} → ${vis.launcherLabel} (${typeLbl}) — Shift+click to solo">` +
          `<span class="vp-swatch dashed" style="border-color:${st.color}"></span>V${i + 1} · ${vis.launcherLabel}</button>`;
      }

      if (visions.length === 0 && vcList.length > 0 && !hasLauncherPath) {
        html += `<span class="vp-hint">Aim through a VC pad to fire visions</span>`;
      } else if (!isAllyOn && visibleVisionCount === 0 && (!hasLauncherPath || !isLauncherOn)) {
        html += `<span class="vp-hint">All paths hidden — showing faint Ally guide</span>`;
      }

      bar.innerHTML = html;
    }

    _renderMechanicsInspectorDOM(scene) {
      const obsList = scene.obstaclesPx || [];
      const pkList = scene.pickupsPx || [];
      const puwList = scene.puwsPx || [];
      const vcList = scene.visionBasesPx || [];
      const tnList = scene.tunnelsPx || [];
      const dlList = scene.detectionLinesPx || [];
      const lpList = scene.launcherPanelsPx || [];
      const collectedSet = new Set((scene.mechEval && scene.mechEval.collectedPickupIds) || []);
      const usedPuwSet = new Set((scene.mechEval && scene.mechEval.usedPuwIds) || []);
      const triggeredVcSet = new Set((scene.visionEval && scene.visionEval.triggeredIds) || []);
      const firingVcSet = new Set((scene.visionEval && scene.visionEval.firingIds) || []);
      const usedTnColors = new Set((scene.trajectory && scene.trajectory.usedTunnelColors) || []);
      const triggeredDlSet = new Set((scene.mechEval && scene.mechEval.triggeredDetectionLineIds) || []);
      const lastLpId = scene.mechEval && scene.mechEval.lastLauncherPanelId ? scene.mechEval.lastLauncherPanelId : null;

      const ecCount = obsList.filter((o) => o.kind === 'energy_container').length;
      const blkCount = obsList.filter((o) => o.kind === 'block').length;
      const phCount = pkList.filter((p) => p.kind === 'photon').length;
      const mnCount = pkList.filter((p) => p.kind === 'mine').length;
      const bpCount = pkList.filter((p) => p.kind === 'panel_buff' || p.kind === 'panel').length;
      const dpCount = pkList.filter((p) => p.kind === 'panel_debuff').length;
      const tcCount = pkList.filter((p) => p.kind === 'panel_type').length;
      const ipCount = pkList.filter((p) => p.kind === 'panel_invis').length;

      this.dom.mechanicsSummaryBadge.textContent = `${ecCount} EC · ${blkCount} BLK · ${phCount} PH · ${mnCount} MN · ${bpCount} BP · ${dpCount} DP · ${tcCount} TC · ${ipCount} IP · ${puwList.length} PUW · ${vcList.length} VC · ${tnList.length} TN · ${dlList.length} DL${lpList.length > 0 ? ` · ${lpList.length} LP` : ''}`;
      this.dom.btnClearObstacles.disabled = obsList.length === 0;
      this.dom.btnClearPickups.disabled = pkList.length === 0 && vcList.length === 0 && tnList.length === 0 && lpList.length === 0;
      this.dom.btnClearPuws.disabled = puwList.length === 0 && dlList.length === 0;

      // Obstacles chips & selected obstacle controls
      const obsStrip = this.dom.obstaclesStrip;
      const hasObs = obsList.length > 0;
      obsStrip.classList.toggle('hidden', !hasObs);

      if (hasObs) {
        const selId = this.state.selectedObstacleId;
        const sig =
          selId +
          '|' +
          obsList.map((o) => `${o.id}:${o.label}:${o.sizePct.toFixed(1)}:${o.charges}`).join('|');

        if (obsStrip.dataset.sig !== sig) {
          obsStrip.dataset.sig = sig;
          obsStrip.innerHTML = obsList
            .map((o) => {
              const isEC = o.kind === 'energy_container';
              const isSel = o.id === selId;
              const kindCls = isEC ? ' obs-ec' : ' obs-blk';
              const text = isEC ? `${o.label} (${o.charges}⚡)` : o.label;
              return (
                `<span class="target-chip${kindCls}${isSel ? ' selected' : ''}" data-select-obs="${o.id}" title="Select ${o.label}">` +
                `<span>${text}</span>` +
                `<button type="button" class="target-chip-del" data-remove-obs="${o.id}" title="Remove ${o.label}">×</button>` +
                `</span>`
              );
            })
            .join('');
        }

        const selObs = obsList.find((o) => o.id === selId) || obsList[0];
        this.dom.selectedObstacleBox.classList.toggle(
          'hidden',
          !selObs ||
            (pkList.length > 0 && this.state.popoverTargetType === 'pickup') ||
            (puwList.length > 0 && this.state.popoverTargetType === 'puw') ||
            (dlList.length > 0 && this.state.popoverTargetType === 'detection_line')
        );
        if (selObs) {
          const isEC = selObs.kind === 'energy_container';
          this.dom.obstacleSizeControls.classList.toggle('hidden', isEC);
          this.dom.ecChargeRow.classList.toggle('hidden', !isEC);

          if (!isEC) {
            const units = Math.round((selObs.sizePct / 100) * MS_ARENA_W_UNITS);
            this.dom.selectedObstacleLabel.textContent = `${selObs.label} Size`;
            this.dom.obstacleSizeValue.textContent = `${units}u (${selObs.sizePct.toFixed(1)}%)`;
            if (document.activeElement !== this.dom.obstacleSizeSlider) {
              this.dom.obstacleSizeSlider.value = selObs.sizePct.toFixed(2);
            }
          } else {
            this.dom.selectedEcChargeLabel.textContent = `${selObs.label} Energy Count (${MS_TILE_UNITS}×${MS_TILE_UNITS}u)`;
            this.dom.ecChargeRow.querySelectorAll('[data-ec-charge]').forEach((btn) => {
              btn.classList.toggle('active', Number(btn.dataset.ecCharge) === selObs.charges);
            });
          }
        }
      } else {
        obsStrip.dataset.sig = '';
        obsStrip.innerHTML = '';
        this.dom.selectedObstacleBox.classList.add('hidden');
      }

      // Pickups chips & selected Photon value controls
      const pkStrip = this.dom.pickupsStrip;
      const hasPk = pkList.length > 0;
      pkStrip.classList.toggle('hidden', !hasPk);

      if (hasPk) {
        const selId = this.state.selectedPickupId;
        const sig =
          selId +
          '|' +
          pkList
            .map((p) => `${p.id}:${p.label}:${p.value}:${collectedSet.has(p.id) ? 1 : 0}`)
            .join('|');

        if (pkStrip.dataset.sig !== sig) {
          pkStrip.dataset.sig = sig;
          pkStrip.innerHTML = pkList
            .map((p) => {
              const isPhoton = p.kind === 'photon';
              const isInvis = p.kind === 'panel_invis';
              const isType = p.kind === 'panel_type';
              const isDebuff = p.kind === 'panel_debuff';
              const isBuff = p.kind === 'panel_buff' || p.kind === 'panel';
              const isSel = p.id === selId;
              const isCol = collectedSet.has(p.id);
              const kindCls = isPhoton
                ? ' pk-photon'
                : isInvis
                  ? ' pk-panel-invis'
                  : isType
                    ? ' pk-panel-type'
                    : isDebuff
                      ? ' pk-panel-debuff'
                      : isBuff
                        ? ' pk-panel-buff'
                        : ' pk-mine';
              const cls = kindCls + (isCol ? ' collected' : '') + (isSel ? ' selected' : '');
              const text = isPhoton
                ? `${p.label} (${p.value}✨)`
                : isInvis
                  ? `${p.label} ◐${isCol ? ' · OFF' : ''}`
                  : isType
                    ? `${p.label} ⇄`
                    : isDebuff
                      ? `${p.label} ▼`
                      : isBuff
                        ? `${p.label} ▲`
                        : `${p.label} 💣`;
              return (
                `<span class="target-chip${cls}" data-select-pickup="${p.id}" title="Select ${p.label}">` +
                `<span>${text}</span>` +
                `<button type="button" class="target-chip-del" data-remove-pickup="${p.id}" title="Remove ${p.label}">×</button>` +
                `</span>`
              );
            })
            .join('');
        }

        const selPk = pkList.find((p) => p.id === selId) || pkList[0];
        const showPhotonVal =
          !!(selPk && selPk.kind === 'photon') &&
          ((!hasObs && puwList.length === 0) || this.state.popoverTargetType === 'pickup');
        this.dom.selectedPickupBox.classList.toggle('hidden', !showPhotonVal);
        if (selPk && selPk.kind === 'photon') {
          this.dom.selectedPhotonLabel.textContent = `${selPk.label} Photon Value (${MS_PHOTON_DIAMETER_UNITS}u)`;
          this.dom.selectedPickupBox.querySelectorAll('[data-photon-value]').forEach((btn) => {
            btn.classList.toggle('active', Number(btn.dataset.photonValue) === selPk.value);
          });
        }
      } else {
        pkStrip.dataset.sig = '';
        pkStrip.innerHTML = '';
        this.dom.selectedPickupBox.classList.add('hidden');
        if (this.state.popoverTargetType === 'pickup') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
      }

      // V9.0 Power-Up Walls (PUW) chips & length/wall controls
      const puwStrip = this.dom.puwsStrip;
      const hasPuw = puwList.length > 0;
      puwStrip.classList.toggle('hidden', !hasPuw);
      const wallShort = { top: 'Top', bottom: 'Bot', left: 'Left', right: 'Right' };

      if (hasPuw) {
        const selId = this.state.selectedPuwId;
        const sig =
          selId +
          '|' +
          puwList
            .map((w) => `${w.id}:${w.label}:${w.wall}:${Math.round(w.lengthPct * 100)}:${usedPuwSet.has(w.id) ? 1 : 0}`)
            .join('|');
        if (puwStrip.dataset.sig !== sig) {
          puwStrip.dataset.sig = sig;
          puwStrip.innerHTML = puwList
            .map((w) => {
              const isSel = w.id === selId;
              const isUsed = usedPuwSet.has(w.id);
              const pct = Math.round(w.lengthPct * 100);
              const cls = ' pk-puw' + (isUsed ? ' used' : '') + (isSel ? ' selected' : '');
              return (
                `<span class="target-chip${cls}" data-select-puw="${w.id}" title="Select ${w.label} (${wallShort[w.wall]} · ${pct}%)">` +
                `<span>${w.label} (${wallShort[w.wall]} ${pct}%${isUsed ? ' · OFF' : ''})</span>` +
                `<button type="button" class="target-chip-del" data-remove-puw="${w.id}" title="Remove ${w.label}">×</button>` +
                `</span>`
              );
            })
            .join('');
        }

        const selPuw = puwList.find((w) => w.id === selId) || puwList[0];
        const showPuwBox = !!selPuw && ((!hasObs && !hasPk && dlList.length === 0) || this.state.popoverTargetType === 'puw');
        this.dom.selectedPuwBox.classList.toggle('hidden', !showPuwBox);
        if (selPuw) {
          const pct = Math.round(selPuw.lengthPct * 100);
          this.dom.selectedPuwLabel.textContent = `${selPuw.label} Length (${wallShort[selPuw.wall]})`;
          this.dom.puwLengthValue.textContent = `${pct}%`;
          if (document.activeElement !== this.dom.puwLengthSlider) {
            this.dom.puwLengthSlider.value = String(pct);
          }
          this.dom.selectedPuwBox.querySelectorAll('[data-puw-wall]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.puwWall === selPuw.wall);
          });
        }
      } else {
        puwStrip.dataset.sig = '';
        puwStrip.innerHTML = '';
        this.dom.selectedPuwBox.classList.add('hidden');
        if (this.state.popoverTargetType === 'puw') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
      }

      // V11.3 Vision-Based Cannons (VC1, VC2, ...) chips
      const vcStrip = this.dom.visionBasesStrip;
      if (vcStrip) {
        const hasVc = vcList.length > 0;
        vcStrip.classList.toggle('hidden', !hasVc);
        if (hasVc) {
          const selVcId = this.state.selectedVisionBaseId;
          const sig =
            selVcId +
            '|' +
            vcList
              .map((v) => `${v.id}:${v.label}:${triggeredVcSet.has(v.id) ? 1 : 0}:${firingVcSet.has(v.id) ? 1 : 0}`)
              .join('|');
          if (vcStrip.dataset.sig !== sig) {
            vcStrip.dataset.sig = sig;
            vcStrip.innerHTML = vcList
              .map((v) => {
                const isSel = v.id === selVcId;
                const isTrig = triggeredVcSet.has(v.id);
                const isFire = firingVcSet.has(v.id);
                const tagState = isFire ? ' · FIRE' : isTrig ? ' · HIT' : '';
                const cls = ' vc-chip' + (isTrig ? ' triggered' : '') + (isFire ? ' firing' : '') + (isSel ? ' selected' : '');
                return (
                  `<span class="target-chip${cls}" data-select-vc="${v.id}" title="Select Vision Base ${v.label} (80×80u)">` +
                  `<span>◎ ${v.label}${tagState}</span>` +
                  `<button type="button" class="target-chip-del" data-remove-vc="${v.id}" title="Remove ${v.label}">×</button>` +
                  `</span>`
                );
              })
              .join('');
          }
        } else {
          vcStrip.dataset.sig = '';
          vcStrip.innerHTML = '';
        }
      }

      // V12.2 Tele-Tunnels (R1/R2, B1/B2...) chips
      const tnStrip = this.dom.tunnelsStrip;
      if (tnStrip) {
        const hasTn = tnList.length > 0;
        tnStrip.classList.toggle('hidden', !hasTn);
        if (hasTn) {
          const selTnId = this.state.selectedTunnelId;
          const sig =
            selTnId +
            '|' +
            tnList.map((t) => `${t.id}:${t.color}:${t.label}:${usedTnColors.has(t.color) ? 1 : 0}`).join('|');
          if (tnStrip.dataset.sig !== sig) {
            tnStrip.dataset.sig = sig;
            tnStrip.innerHTML = tnList
              .map((t) => {
                const isSel = t.id === selTnId;
                const isUsed = usedTnColors.has(t.color);
                const cName = TUNNEL_COLOR_NAMES[t.color] || t.color;
                const cls = ` tn-chip tn-${t.color}` + (isSel ? ' selected' : '');
                return (
                  `<span class="target-chip${cls}" data-select-tn="${t.id}" title="Select ${cName} Tele-Tunnel ${t.label} (80u — click to change color)">` +
                  `<span>🌀 ${t.label}${isUsed ? ' · USED' : ''}</span>` +
                  `<button type="button" class="target-chip-del" data-remove-tn="${t.id}" title="Remove ${t.label}">×</button>` +
                  `</span>`
                );
              })
              .join('');
          }
        } else {
          tnStrip.dataset.sig = '';
          tnStrip.innerHTML = '';
        }
      }

      // V13.0 Detection Lines (DL1, DL2...) chips & Length / Orientation controls
      const dlStrip = this.dom.detectionLinesStrip;
      if (dlStrip) {
        const hasDl = dlList.length > 0;
        dlStrip.classList.toggle('hidden', !hasDl);
        if (hasDl) {
          const selDlId = this.state.selectedDetectionLineId;
          const sig =
            selDlId +
            '|' +
            dlList
              .map((d) => `${d.id}:${d.label}:${d.lengthPct}:${d.angleDeg}:${triggeredDlSet.has(d.id) ? 1 : 0}`)
              .join('|');
          if (dlStrip.dataset.sig !== sig) {
            dlStrip.dataset.sig = sig;
            dlStrip.innerHTML = dlList
              .map((d) => {
                const isSel = d.id === selDlId;
                const isTrig = triggeredDlSet.has(d.id);
                const cls = ' dl-chip' + (isTrig ? ' triggered' : '') + (isSel ? ' selected' : '');
                return (
                  `<span class="target-chip${cls}" data-select-dl="${d.id}" title="Select Detection Line ${d.label} (${d.lengthPct}% · ${d.angleDeg}°)">` +
                  `<span>╱ ${d.label} (${d.angleDeg}°${isTrig ? ' · HIT' : ''})</span>` +
                  `<button type="button" class="target-chip-del" data-remove-dl="${d.id}" title="Remove ${d.label}">×</button>` +
                  `</span>`
                );
              })
              .join('');
          }

          const selDl = dlList.find((d) => d.id === selDlId) || dlList[0];
          const showDlBox =
            !!selDl &&
            ((!hasObs && !hasPk && !hasPuw) || this.state.popoverTargetType === 'detection_line');
          if (this.dom.selectedDetectionLineBox) {
            this.dom.selectedDetectionLineBox.classList.toggle('hidden', !showDlBox);
          }
          if (selDl && this.dom.selectedDlLabel) {
            this.dom.selectedDlLabel.textContent = `${selDl.label} Length`;
            this.dom.dlLengthValue.textContent = `${selDl.lengthPct}%`;
            if (document.activeElement !== this.dom.dlLengthSlider) {
              this.dom.dlLengthSlider.value = String(selDl.lengthPct);
            }
            this.dom.dlAngleValue.textContent = `${selDl.angleDeg}°`;
            if (document.activeElement !== this.dom.dlAngleSlider) {
              this.dom.dlAngleSlider.value = String(selDl.angleDeg);
            }
          }
        } else {
          dlStrip.dataset.sig = '';
          dlStrip.innerHTML = '';
          if (this.dom.selectedDetectionLineBox) this.dom.selectedDetectionLineBox.classList.add('hidden');
          if (this.state.popoverTargetType === 'detection_line') {
            this.state.showTargetPopover = false;
            this.state.popoverTargetType = null;
          }
        }
      }

      // V17.0 Launcher Panels chips & controls
      const lpStrip = this.dom.launcherPanelsStrip;
      if (lpStrip) {
        const hasLp = lpList.length > 0;
        lpStrip.classList.toggle('hidden', !hasLp);
        if (this.dom.selectedLauncherBox) this.dom.selectedLauncherBox.classList.toggle('hidden', !hasLp);
        if (hasLp) {
          const selLpId = this.state.selectedLauncherPanelId;
          const sig =
            selLpId +
            '|' +
            lpList
              .map((lp) => `${lp.id}:${lp.label}:${lp.ready ? 1 : 0}:${lp.hitType}:${lp.antiBlock ? 1 : 0}:${lastLpId === lp.id ? 1 : 0}`)
              .join('|');
          if (lpStrip.dataset.sig !== sig) {
            lpStrip.dataset.sig = sig;
            lpStrip.innerHTML = lpList
              .map((lp) => {
                const isSel = lp.id === selLpId;
                const isNext = lastLpId === lp.id;
                const rCls = lp.ready ? (lp.hitType === 'reflect' ? ' ready-reflect' : ' ready-pierce') : '';
                const status = lp.ready ? ` · ${lp.hitType === 'reflect' ? 'R' : 'P'}` : '';
                const nextTag = isNext ? ' · NEXT' : '';
                return (
                  `<span class="target-chip lp-chip${rCls}${isNext ? ' is-next' : ''}${isSel ? ' selected' : ''}" data-select-lp="${lp.id}" title="Select ${lp.label} (80×80u Launcher Panel)">` +
                  `<span>🚀 ${lp.label}${status}${nextTag}</span>` +
                  `<button type="button" class="target-chip-del" data-remove-lp="${lp.id}" title="Remove ${lp.label}">×</button>` +
                  `</span>`
                );
              })
              .join('');
          }

          const selLp = lpList.find((lp) => lp.id === selLpId) || lpList[0];
          if (selLp && this.dom.selectedLauncherBox) {
            this.dom.selectedLpLabel.textContent = `${selLp.label} Launcher Panel (80u)`;
            if (this.dom.btnLpApplyNextTurn) {
              this.dom.btnLpApplyNextTurn.classList.toggle('hidden', !lastLpId);
            }
            const curMode = this.state.launcherAngleMode || 'flip180';
            this.dom.selectedLauncherBox.querySelectorAll('[data-lp-angle-mode]').forEach((btn) => {
              btn.classList.toggle('active', btn.dataset.lpAngleMode === curMode);
            });
            if (this.dom.btnLpToggleReady) {
              this.dom.btnLpToggleReady.textContent = selLp.ready
                ? `🚀 ${selLp.label} Loaded (${selLp.hitType === 'reflect' ? 'Reflect' : 'Pierce'}) — Unload`
                : `🚀 Load Orb on ${selLp.label}`;
              this.dom.btnLpToggleReady.classList.toggle('active-pierce', selLp.ready && selLp.hitType !== 'reflect');
              this.dom.btnLpToggleReady.classList.toggle('active-reflect', selLp.ready && selLp.hitType === 'reflect');
            }
            if (this.dom.lpOrbControlsRow) {
              this.dom.lpOrbControlsRow.classList.toggle('hidden', !selLp.ready);
              if (selLp.ready) {
                this.dom.lpOrbControlsRow.querySelectorAll('[data-lp-hittype]').forEach((btn) => {
                  btn.classList.toggle('active', btn.dataset.lpHittype === selLp.hitType);
                });
                this.dom.lpOrbControlsRow.querySelectorAll('[data-lp-ab]').forEach((btn) => {
                  btn.classList.toggle('active', (btn.dataset.lpAb === '1') === !!selLp.antiBlock);
                });
              }
            }
          }
        } else {
          lpStrip.dataset.sig = '';
          lpStrip.innerHTML = '';
          if (this.state.popoverTargetType === 'launcher_panel') {
            this.state.showTargetPopover = false;
            this.state.popoverTargetType = null;
          }
        }
      }
    }

    _syncFloatingPopover(scene) {
      const pop = this.dom.targetSizePopover;
      if (!this.state.showTargetPopover) {
        pop.classList.add('hidden');
        return;
      }

      const mode = this.state.popoverTargetType;
      const obsList = scene.obstaclesPx || [];
      const pkList = scene.pickupsPx || [];
      const puwList = scene.puwsPx || [];
      const enemies = scene.enemiesPx || [];
      const pins = scene.targetPinsPx || [];

      const hideAllGroups = () => {
        this.dom.tspTargetPresets.classList.add('hidden');
        this.dom.tspEnemyPresets.classList.add('hidden');
        this.dom.tspObstaclePresets.classList.add('hidden');
        this.dom.tspEcCharges.classList.add('hidden');
        this.dom.tspPhotonValues.classList.add('hidden');
        this.dom.tspPuwPresets.classList.add('hidden');
        if (this.dom.tspTunnelColors) this.dom.tspTunnelColors.classList.add('hidden');
        if (this.dom.tspDetectPresets) this.dom.tspDetectPresets.classList.add('hidden');
        if (this.dom.tspLauncherControls) this.dom.tspLauncherControls.classList.add('hidden');
      };

      if (mode === 'launcher_panel') {
        const lpList = scene.launcherPanelsPx || [];
        const selLp = lpList.find((lp) => lp.id === this.state.selectedLauncherPanelId);
        if (!selLp) {
          this.state.showTargetPopover = false;
          pop.classList.add('hidden');
          return;
        }
        pop.classList.remove('hidden');
        hideAllGroups();
        this.dom.tspLabel.textContent = selLp.label;
        this.dom.tspValue.textContent = selLp.ready ? (selLp.hitType === 'reflect' ? 'Ready · R' : 'Ready · P') : 'Empty';
        this.dom.tspSliderTrack.classList.add('hidden');
        if (this.dom.tspLauncherControls) {
          this.dom.tspLauncherControls.classList.remove('hidden');
          if (this.dom.btnFloatingLpReady) {
            this.dom.btnFloatingLpReady.textContent = selLp.ready ? '🚀 Loaded ✓' : '🚀 Load Orb';
            this.dom.btnFloatingLpReady.classList.toggle('active-pierce', selLp.ready && selLp.hitType !== 'reflect');
            this.dom.btnFloatingLpReady.classList.toggle('active-reflect', selLp.ready && selLp.hitType === 'reflect');
          }
          if (this.dom.tspLpOrbOptions) {
            this.dom.tspLpOrbOptions.classList.toggle('hidden', !selLp.ready);
            if (selLp.ready) {
              this.dom.tspLpOrbOptions.querySelectorAll('[data-lp-hittype]').forEach((btn) => {
                btn.classList.toggle('active', btn.dataset.lpHittype === selLp.hitType);
              });
              this.dom.tspLpOrbOptions.querySelectorAll('[data-lp-ab]').forEach((btn) => {
                btn.classList.toggle('active', (btn.dataset.lpAb === '1') === !!selLp.antiBlock);
              });
            }
          }
          const curMode = this.state.launcherAngleMode || 'flip180';
          this.dom.tspLauncherControls.querySelectorAll('[data-lp-angle-mode]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.lpAngleMode === curMode);
          });
        }
        return;
      }

      if (mode === 'detection_line') {
        const dlList = scene.detectionLinesPx || [];
        const selDl = dlList.find((d) => d.id === this.state.selectedDetectionLineId);
        if (!selDl) {
          this.state.showTargetPopover = false;
          pop.classList.add('hidden');
          return;
        }
        pop.classList.remove('hidden');
        hideAllGroups();
        this.dom.tspLabel.textContent = selDl.label;
        this.dom.tspValue.textContent = `${selDl.lengthPct}% · ${selDl.angleDeg}°`;
        this.dom.tspSliderTrack.classList.remove('hidden');
        if (this.dom.tspDetectPresets) {
          this.dom.tspDetectPresets.classList.remove('hidden');
          this.dom.tspDetectPresets.querySelectorAll('[data-dl-angle-preset]').forEach((btn) => {
            const preset = parseInt(btn.dataset.dlAnglePreset, 10);
            const diff = Math.min(Math.abs(selDl.angleDeg - preset), 180 - Math.abs(selDl.angleDeg - preset));
            btn.classList.toggle('active', diff <= 2);
          });
        }
        const slider = this.dom.floatingTargetSizeSlider;
        slider.min = '8';
        slider.max = '120';
        slider.step = '1';
        if (document.activeElement !== slider) {
          slider.value = String(selDl.lengthPct);
        }
        return;
      }

      if (mode === 'tunnel') {
        const tnList = scene.tunnelsPx || [];
        const selTn = tnList.find((t) => t.id === this.state.selectedTunnelId);
        if (!selTn) {
          this.state.showTargetPopover = false;
          pop.classList.add('hidden');
          return;
        }
        pop.classList.remove('hidden');
        hideAllGroups();
        this.dom.tspLabel.textContent = selTn.label;
        this.dom.tspValue.textContent = `${MS_TILE_UNITS}u`;
        this.dom.tspSliderTrack.classList.add('hidden');
        if (this.dom.tspTunnelColors) {
          this.dom.tspTunnelColors.classList.remove('hidden');
          this.dom.tspTunnelColors.querySelectorAll('[data-tunnel-color]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.tunnelColor === selTn.color);
          });
        }
        return;
      }

      if (mode === 'puw') {
        const selPuw = puwList.find((w) => w.id === this.state.selectedPuwId);
        if (!selPuw) {
          this.state.showTargetPopover = false;
          pop.classList.add('hidden');
          return;
        }
        const pct = Math.round(selPuw.lengthPct * 100);
        pop.classList.remove('hidden');
        hideAllGroups();
        this.dom.tspLabel.textContent = selPuw.label;
        this.dom.tspValue.textContent = `${pct}%`;
        this.dom.tspSliderTrack.classList.remove('hidden');
        this.dom.tspPuwPresets.classList.remove('hidden');
        const slider = this.dom.floatingTargetSizeSlider;
        slider.min = '8';
        slider.max = '100';
        slider.step = '1';
        if (document.activeElement !== slider) {
          slider.value = String(pct);
        }
        return;
      }

      if (mode === 'pickup') {
        const selPk = pkList.find((p) => p.id === this.state.selectedPickupId);
        if (!selPk || selPk.kind !== 'photon') {
          this.state.showTargetPopover = false;
          pop.classList.add('hidden');
          return;
        }
        pop.classList.remove('hidden');
        hideAllGroups();
        this.dom.tspLabel.textContent = selPk.label;
        this.dom.tspValue.textContent = `${MS_PHOTON_DIAMETER_UNITS}u`;
        this.dom.tspSliderTrack.classList.add('hidden');
        this.dom.tspPhotonValues.classList.remove('hidden');
        this.dom.tspPhotonValues.querySelectorAll('[data-photon-value]').forEach((btn) => {
          btn.classList.toggle('active', Number(btn.dataset.photonValue) === selPk.value);
        });
        return;
      }

      if (mode === 'obstacle') {
        const selObs = obsList.find((o) => o.id === this.state.selectedObstacleId);
        if (!selObs) {
          this.state.showTargetPopover = false;
          pop.classList.add('hidden');
          return;
        }
        const isEC = selObs.kind === 'energy_container';
        const units = Math.round((selObs.sizePct / 100) * MS_ARENA_W_UNITS);
        pop.classList.remove('hidden');
        hideAllGroups();
        this.dom.tspLabel.textContent = selObs.label;
        this.dom.tspValue.textContent = isEC ? `${MS_TILE_UNITS}u` : `${units}u`;
        this.dom.tspSliderTrack.classList.toggle('hidden', isEC);

        if (!isEC) {
          this.dom.tspObstaclePresets.classList.remove('hidden');
          const slider = this.dom.floatingTargetSizeSlider;
          slider.min = '6.0';
          slider.max = '25.0';
          slider.step = '0.25';
          if (document.activeElement !== slider) {
            slider.value = selObs.sizePct.toFixed(2);
          }
        } else {
          this.dom.tspEcCharges.classList.remove('hidden');
          this.dom.tspEcCharges.querySelectorAll('[data-ec-charge]').forEach((btn) => {
            btn.classList.toggle('active', Number(btn.dataset.ecCharge) === selObs.charges);
          });
        }
        return;
      }

      if (mode === 'enemy') {
        const selIdx = enemies.findIndex((en) => en.id === this.state.selectedEnemyId);
        const selEn = selIdx >= 0 ? enemies[selIdx] : null;
        if (!selEn) {
          this.state.showTargetPopover = false;
          pop.classList.add('hidden');
          return;
        }
        const isSelAnyShield = selEn.kind === 'shield' || selEn.kind === 'fan_shield';
        pop.classList.remove('hidden');
        hideAllGroups();
        this.dom.tspLabel.textContent = selEn.label || `E${selIdx + 1}`;
        this.dom.tspValue.textContent = isSelAnyShield
          ? `${Math.round(((selEn.radiusPct * 2) / 100) * MS_ARENA_W_UNITS)}u`
          : `${selEn.radiusPct.toFixed(1)}%`;
        this.dom.tspSliderTrack.classList.remove('hidden');
        this.dom.tspEnemyPresets.classList.remove('hidden');
        if (this.dom.btnFloatingEnemyInvis) {
          this.dom.btnFloatingEnemyInvis.classList.toggle('hidden', isSelAnyShield);
          this.dom.btnFloatingEnemyInvis.classList.toggle('active', !isSelAnyShield && !selEn.defeated && !!selEn.startInvisible);
        }
        this.dom.btnFloatingEnemyVanish.classList.toggle('active', !selEn.defeated && !!selEn.vanishOnHit);
        if (this.dom.btnFloatingEnemyDead) {
          this.dom.btnFloatingEnemyDead.classList.toggle('active', !!selEn.defeated);
        }
        const slider = this.dom.floatingTargetSizeSlider;
        slider.min = '2.0';
        slider.max = '40.0';
        slider.step = '0.2';
        if (document.activeElement !== slider) {
          slider.value = selEn.radiusPct.toFixed(1);
        }
        return;
      }

      // Default: Target / WP popover
      const selIdx = pins.findIndex((p) => p.id === this.state.selectedTargetPinId);
      const selPin = selIdx >= 0 ? pins[selIdx] : null;
      if (!selPin) {
        this.state.showTargetPopover = false;
        pop.classList.add('hidden');
        return;
      }

      pop.classList.remove('hidden');
      hideAllGroups();
      this.dom.tspLabel.textContent = `T${selIdx + 1}`;
      this.dom.tspValue.textContent = `${selPin.radiusPct.toFixed(1)}%`;
      this.dom.tspSliderTrack.classList.remove('hidden');
      this.dom.tspTargetPresets.classList.remove('hidden');
      if (this.dom.btnFloatingTargetInvis) {
        this.dom.btnFloatingTargetInvis.classList.toggle('active', !selPin.defeated && !!selPin.startInvisible);
      }
      if (this.dom.btnFloatingTargetVanish) {
        this.dom.btnFloatingTargetVanish.classList.toggle('active', !selPin.defeated && !!selPin.vanishOnHit);
      }
      if (this.dom.btnFloatingTargetDead) {
        this.dom.btnFloatingTargetDead.classList.toggle('active', !!selPin.defeated);
      }
      const slider = this.dom.floatingTargetSizeSlider;
      slider.min = '0.8';
      slider.max = '40.0';
      slider.step = '0.1';
      if (document.activeElement !== slider) {
        slider.value = selPin.radiusPct.toFixed(1);
      }
    }

    // --- Target / Weak Point CRUD ---
    addTargetPin(u, v, stayInPlacementMode) {
      if (this.state.targetPins.length >= 8) {
        this.setStatus('Maximum of 8 Targets reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const id = 'tp_' + Date.now() + '_' + Math.floor(Math.random() * 1000);
      const lastPin = this.state.targetPins[this.state.targetPins.length - 1];
      const defaultRadiusPct = lastPin && Number.isFinite(lastPin.radiusPct) ? lastPin.radiusPct : 3.4;
      this.state.targetPins.push({
        id,
        u: Physics.clamp(u, 0.02, 0.98),
        v: Physics.clamp(v, 0.02, 0.98),
        radiusPct: defaultRadiusPct,
        vanishOnHit: false,
        defeated: false,
        startInvisible: false,
      });
      this.state.selectedTargetPinId = id;
      this.state.popoverTargetType = 'target';
      this.state.showTargetPopover = true;
      if (!stayInPlacementMode) {
        this.state.interactionTool = 'aim';
      }
      const idx = this.state.targetPins.length;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Placed Target / WP T${idx} — drag to position or resize on the floating bar.`, 'success');
    }

    selectTargetPin(id, openPopover) {
      if (this.state.targetPins.some((p) => p.id === id)) {
        this.state.selectedTargetPinId = id;
        this.state.popoverTargetType = 'target';
        if (openPopover !== false) this.state.showTargetPopover = true;
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    setSelectedTargetSize(radiusPct) {
      const pin = this.state.targetPins.find((p) => p.id === this.state.selectedTargetPinId);
      if (!pin) return;
      pin.radiusPct = Number(Physics.clamp(radiusPct, 0.8, 40.0).toFixed(1));
      const label = `${pin.radiusPct.toFixed(1)}%`;
      this.dom.targetSizeValue.textContent = label;
      this.dom.targetSizeSlider.value = pin.radiusPct.toFixed(1);
      if (this.state.popoverTargetType === 'target') {
        this.dom.tspValue.textContent = label;
        this.dom.floatingTargetSizeSlider.value = pin.radiusPct.toFixed(1);
      }
      this._scheduleSave();
      this.renderNow();
    }

    setSelectedTargetInvis(invis) {
      const idx = this.state.targetPins.findIndex((p) => p.id === this.state.selectedTargetPinId);
      if (idx < 0) return;
      const pin = this.state.targetPins[idx];
      pin.startInvisible = !!invis;
      if (pin.defeated && pin.startInvisible) pin.defeated = false;
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        pin.startInvisible
          ? `T${idx + 1} set to start Invisible (◐) — cannot be hit until an Invis Panel toggles it Visible.`
          : `T${idx + 1} set to start Visible.`,
        'info'
      );
    }

    setSelectedTargetMode(mode) {
      const idx = this.state.targetPins.findIndex((p) => p.id === this.state.selectedTargetPinId);
      if (idx < 0) return;
      const pin = this.state.targetPins[idx];
      if (mode === 'dead') {
        pin.defeated = true;
      } else if (mode === 'vanish') {
        pin.defeated = false;
        pin.vanishOnHit = true;
      } else {
        pin.defeated = false;
        pin.vanishOnHit = false;
      }
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        mode === 'dead'
          ? `T${idx + 1} toggled Vanished / Dead (✕ Off) — ignored by trajectory & NEVER reset by Invis Panels (click ✕ Off again to restore).`
          : mode === 'vanish'
            ? `T${idx + 1} set to Vanish after 1st hit (◌ 1×Hit — not reset by Invis Panels).`
            : `T${idx + 1} restored to Solid.`,
        'info'
      );
    }

    removeTargetPin(id) {
      const before = this.state.targetPins.length;
      this.state.targetPins = this.state.targetPins.filter((p) => p.id !== id);
      if (this.state.targetPins.length !== before) {
        if (this.state.selectedTargetPinId === id) {
          this.state.selectedTargetPinId =
            this.state.targetPins.length > 0 ? this.state.targetPins[this.state.targetPins.length - 1].id : null;
        }
        if (this.state.targetPins.length === 0 && this.state.popoverTargetType === 'target') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus('Removed Target / WP circle.', 'info');
      }
    }

    clearTargetPins() {
      this.state.targetPins = [];
      this.state.selectedTargetPinId = null;
      if (this.state.popoverTargetType === 'target') {
        this.state.showTargetPopover = false;
        this.state.popoverTargetType = null;
      }
      if (this.state.interactionTool === 'set_target') this.state.interactionTool = 'aim';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus('Cleared all Targets / WPs.', 'info');
    }

    // --- Separate Enemy, 70u Shield/Biton & 80u Fan/Warp Shield Hitbox CRUD ---
    addEnemyAt(u, v, stayInPlacementMode, kind) {
      const normKind =
        kind === 'fan_shield' ? 'fan_shield' : kind === 'shield' ? 'shield' : 'enemy';
      if (this.state.enemies.length >= 18) {
        this.setStatus('Maximum of 18 Enemies/Shields reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const prefix = normKind === 'fan_shield' ? 'fs' : normKind === 'shield' ? 'sh' : 'en';
      const id = `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const sameKind = [...this.state.enemies].reverse().find((e) => (e.kind || 'enemy') === normKind);
      const defaultRadiusPct =
        sameKind && Number.isFinite(sameKind.radiusPct)
          ? sameKind.radiusPct
          : normKind === 'fan_shield'
            ? DEFAULT_FAN_SHIELD_RADIUS_PCT
            : normKind === 'shield'
              ? DEFAULT_SHIELD_RADIUS_PCT
              : 8.5;
      this.state.enemies.push({
        id,
        kind: normKind,
        u: Physics.clamp(u, 0.02, 0.98),
        v: Physics.clamp(v, 0.02, 0.98),
        radiusPct: defaultRadiusPct,
        vanishOnHit: false,
        defeated: false,
        startInvisible: false,
      });
      this.state.selectedEnemyId = id;
      this.state.popoverTargetType = 'enemy';
      this.state.showTargetPopover = true;
      if (!stayInPlacementMode) {
        this.state.interactionTool = 'aim';
      }
      const sameCount = this.state.enemies.filter((e) => (e.kind || 'enemy') === normKind).length;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        normKind === 'fan_shield'
          ? `Placed Fan/Warp Shield F${sameCount} (${MS_FAN_SHIELD_DIAMETER_UNITS}u — always visible & immune to Invis Panels; absorbs -1⚡ / all ✨ / -1💣 / PUW).`
          : normKind === 'shield'
            ? `Placed Shield/Biton S${sameCount} (~${MS_SHIELD_DIAMETER_UNITS}u — always visible & immune to Invis Panels; absorbs -1⚡ / all ✨ / -1💣 / PUW).`
            : `Placed Enemy Hitbox E${sameCount} (consumes -1⚡ / all ✨ / -1💣 on contact).`,
        'success'
      );
    }

    selectEnemy(id, openPopover) {
      if (this.state.enemies.some((en) => en.id === id)) {
        this.state.selectedEnemyId = id;
        this.state.popoverTargetType = 'enemy';
        if (openPopover !== false) this.state.showTargetPopover = true;
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    setSelectedEnemySize(radiusPct) {
      const en = this.state.enemies.find((e) => e.id === this.state.selectedEnemyId);
      if (!en) return;
      en.radiusPct = Number(Physics.clamp(radiusPct, 2.0, 40.0).toFixed(1));
      const label = `${en.radiusPct.toFixed(1)}%`;
      this.dom.enemySizeValue.textContent = label;
      this.dom.enemySizeSlider.value = en.radiusPct.toFixed(1);
      if (this.state.popoverTargetType === 'enemy') {
        this.dom.tspValue.textContent = label;
        this.dom.floatingTargetSizeSlider.value = en.radiusPct.toFixed(1);
      }
      this._scheduleSave();
      this.renderNow();
    }

    setSelectedEnemyInvis(invis) {
      const idx = this.state.enemies.findIndex((e) => e.id === this.state.selectedEnemyId);
      if (idx < 0) return;
      const en = this.state.enemies[idx];
      if (en.kind === 'shield' || en.kind === 'fan_shield') {
        en.startInvisible = false;
        this.setStatus('Shields / Bitons & Fan/Warp Shields are always visible and immune to Invis Panels.', 'info');
        return;
      }
      en.startInvisible = !!invis;
      this._scheduleSave();
      this.renderNow();
      const lbl = (this.lastScene && this.lastScene.enemiesPx && this.lastScene.enemiesPx[idx] && this.lastScene.enemiesPx[idx].label) || `E${idx + 1}`;
      this.setStatus(
        en.startInvisible
          ? `${lbl} set to start Invisible (◐) — cannot be hit until an Invis Panel toggles it Visible.`
          : `${lbl} set to start Visible.`,
        'info'
      );
    }

    setSelectedEnemyMode(mode) {
      const idx = this.state.enemies.findIndex((e) => e.id === this.state.selectedEnemyId);
      if (idx < 0) return;
      const en = this.state.enemies[idx];
      if (mode === 'dead') {
        en.defeated = true;
      } else if (mode === 'vanish') {
        en.defeated = false;
        en.vanishOnHit = true;
      } else {
        en.defeated = false;
        en.vanishOnHit = false;
      }
      this._scheduleSave();
      this.renderNow();
      const lbl = (this.lastScene && this.lastScene.enemiesPx && this.lastScene.enemiesPx[idx] && this.lastScene.enemiesPx[idx].label) || `E${idx + 1}`;
      this.setStatus(
        mode === 'dead'
          ? `${lbl} toggled Vanished / Dead (✕ Off) — ignored by trajectory & NEVER reset by Invis Panels (click ✕ Off again to restore).`
          : mode === 'vanish'
            ? `${lbl} set to Vanish after 1st hit (◌ 1×Hit — hitbox disappears after 1st contact, not reset by Invis Panels).`
            : `${lbl} restored to Solid.`,
        'info'
      );
    }

    setSelectedEnemyVanish(vanish) {
      this.setSelectedEnemyMode(vanish ? 'vanish' : 'solid');
    }

    removeEnemy(id) {
      const before = this.state.enemies.length;
      this.state.enemies = this.state.enemies.filter((e) => e.id !== id);
      if (this.state.enemies.length !== before) {
        if (this.state.selectedEnemyId === id) {
          this.state.selectedEnemyId =
            this.state.enemies.length > 0 ? this.state.enemies[this.state.enemies.length - 1].id : null;
        }
        if (this.state.enemies.length === 0 && this.state.popoverTargetType === 'enemy') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus('Removed Enemy Hitbox.', 'info');
      }
    }

    clearEnemies() {
      this.state.enemies = [];
      this.state.selectedEnemyId = null;
      if (this.state.popoverTargetType === 'enemy') {
        this.state.showTargetPopover = false;
        this.state.popoverTargetType = null;
      }
      if (this.state.interactionTool === 'add_enemy' || this.state.interactionTool === 'add_shield' || this.state.interactionTool === 'add_fan_shield') this.state.interactionTool = 'aim';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus('Cleared all Enemy Hitboxes.', 'info');
    }

    // --- Photons, Mines & Split Buff/Debuff/Type/Invis Panels CRUD ---
    addPickupAt(uCenter, vCenter, kind) {
      if (this.state.pickups.length >= 36) {
        this.setStatus('Maximum of 36 Photons/Mines/Panels reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const normKind =
        kind === 'photon'
          ? 'photon'
          : kind === 'panel_invis'
            ? 'panel_invis'
            : kind === 'panel_type'
              ? 'panel_type'
              : kind === 'panel_debuff'
                ? 'panel_debuff'
                : kind === 'panel_buff' || kind === 'panel'
                  ? 'panel_buff'
                  : 'mine';
      const isPhoton = normKind === 'photon';
      const lastPh = [...this.state.pickups].reverse().find((p) => p.kind === 'photon');
      const defaultVal = isPhoton && lastPh && Number.isFinite(lastPh.value) ? lastPh.value : 1;
      const prefix =
        isPhoton
          ? 'ph'
          : normKind === 'panel_invis'
            ? 'ip'
            : normKind === 'panel_type'
              ? 'tc'
              : normKind === 'panel_debuff'
                ? 'dp'
                : normKind === 'panel_buff'
                  ? 'bp'
                  : 'mn';
      const id = `${prefix}_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.pickups.push({
        id,
        kind: normKind,
        u: Number(Physics.clamp(uCenter, 0.03, 0.97).toFixed(4)),
        v: Number(Physics.clamp(vCenter, 0.03, 0.97).toFixed(4)),
        value: isPhoton ? defaultVal : 1,
      });
      this.state.selectedPickupId = id;
      if (isPhoton) {
        this.state.popoverTargetType = 'pickup';
        this.state.showTargetPopover = true;
      } else if (this.state.popoverTargetType === 'pickup') {
        this.state.showTargetPopover = false;
      }
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const label = this._getPickupLabel(id);
      this.setStatus(
        isPhoton
          ? `Placed Photon ${label} (value ${defaultVal}, ${MS_PHOTON_DIAMETER_UNITS}u).`
          : normKind === 'panel_invis'
            ? `Placed Invis Panel ${label} (${MS_INVIS_PANEL_DIAMETER_UNITS}u — 1× trigger toggles Enemy/Target visibility).`
            : normKind === 'panel_type'
              ? `Placed Hit Type Change Panel ${label} (${MS_PANEL_DIAMETER_UNITS}u — flips Pierce ↔ Reflect on pass-through).`
              : normKind === 'panel_debuff'
                ? `Placed Debuff Panel ${label} (${MS_PANEL_DIAMETER_UNITS}u — toggle "No Debuff" in Route Planner to avoid).`
                : normKind === 'panel_buff'
                  ? `Placed Buff Panel ${label} (${MS_PANEL_DIAMETER_UNITS}u).`
                  : `Placed Mine ${label} (${MS_MINE_DIAMETER_UNITS}u, max 4 held).`,
        'success'
      );
    }

    selectPickup(id, openPopover) {
      const pk = this.state.pickups.find((p) => p.id === id);
      if (!pk) return;
      this.state.selectedPickupId = id;
      this.state.popoverTargetType = 'pickup';
      this.state.showTargetPopover = pk.kind === 'photon' && openPopover !== false;
      this._syncControlsFromState();
      this.renderNow();
    }

    setSelectedPhotonValue(val) {
      const pk = this.state.pickups.find((p) => p.id === this.state.selectedPickupId);
      if (!pk || pk.kind !== 'photon') return;
      pk.value = Physics.clamp(Math.round(val), 1, 4);
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Set ${this._getPickupLabel(pk.id)} value to ${pk.value}✨.`, 'info');
    }

    removePickup(id) {
      const label = this._getPickupLabel(id);
      const before = this.state.pickups.length;
      this.state.pickups = this.state.pickups.filter((p) => p.id !== id);
      if (this.state.pickups.length !== before) {
        if (this.state.selectedPickupId === id) {
          this.state.selectedPickupId =
            this.state.pickups.length > 0 ? this.state.pickups[this.state.pickups.length - 1].id : null;
        }
        if (this.state.pickups.length === 0 && this.state.popoverTargetType === 'pickup') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus(`Removed ${label}.`, 'info');
      }
    }

    clearPickups() {
      this.state.pickups = [];
      this.state.selectedPickupId = null;
      this.state.visionBases = [];
      this.state.selectedVisionBaseId = null;
      this.state.tunnels = [];
      this.state.selectedTunnelId = null;
      this.state.launcherPanels = [];
      this.state.selectedLauncherPanelId = null;
      if (this.state.popoverTargetType === 'pickup' || this.state.popoverTargetType === 'vision_base' || this.state.popoverTargetType === 'tunnel' || this.state.popoverTargetType === 'launcher_panel') {
        this.state.showTargetPopover = false;
        this.state.popoverTargetType = null;
      }
      if (
        this.state.interactionTool === 'add_photon' ||
        this.state.interactionTool === 'add_mine' ||
        this.state.interactionTool === 'add_panel_buff' ||
        this.state.interactionTool === 'add_panel_debuff' ||
        this.state.interactionTool === 'add_panel_type' ||
        this.state.interactionTool === 'add_panel_invis' ||
        this.state.interactionTool === 'add_vision_base' ||
        this.state.interactionTool === 'add_tunnel' ||
        this.state.interactionTool === 'add_launcher_panel'
      ) {
        this.state.interactionTool = 'aim';
      }
      this._planSolveCacheKey = '';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus('Cleared all Photons, Mines, Panels, Vision Bases, Tele-Tunnels & Launcher Panels.', 'info');
    }

    // --- V17.0 Teammate Ally Orbs CRUD (max 3: A1..A3) ---
    _getAllyLabel(id) {
      const idx = (this.state.allies || []).findIndex((a) => a.id === id);
      return idx >= 0 ? `A${idx + 1}` : 'A';
    }

    addAllyAt(uCenter, vCenter) {
      if (!Array.isArray(this.state.allies)) this.state.allies = [];
      if (this.state.allies.length >= 3) {
        this.setStatus('Maximum of 3 Teammate Ally orbs (A1–A3) reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const id = `al_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.allies.push({
        id,
        u: Number(Physics.clamp(uCenter, 0.04, 0.96).toFixed(4)),
        v: Number(Physics.clamp(vCenter, 0.04, 0.96).toFixed(4)),
      });
      this.state.selectedAllyId = id;
      this.state.interactionTool = 'aim';
      this._planSolveCacheKey = '';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const lbl = this._getAllyLabel(id);
      this.setStatus(`Placed teammate ${lbl}. "Touch Ally" is now available in the Route Planner.`, 'success');
    }

    selectAlly(id) {
      if ((this.state.allies || []).some((a) => a.id === id)) {
        this.state.selectedAllyId = id;
        this.renderNow();
      }
    }

    removeAlly(id) {
      const lbl = this._getAllyLabel(id);
      this.state.allies = (this.state.allies || []).filter((a) => a.id !== id);
      if (this.state.selectedAllyId === id) {
        this.state.selectedAllyId = this.state.allies.length > 0 ? this.state.allies[this.state.allies.length - 1].id : null;
      }
      this._planSolveCacheKey = '';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Removed teammate ${lbl}.`, 'info');
    }

    clearAllies() {
      this.state.allies = [];
      this.state.selectedAllyId = null;
      this._planSolveCacheKey = '';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus('Cleared all Teammate Ally orbs.', 'info');
    }

    // --- V17.0 Launcher Panels CRUD (80x80u, max 1 ready orb at a time) ---
    _getLauncherLabel(id) {
      const idx = (this.state.launcherPanels || []).findIndex((lp) => lp.id === id);
      return idx >= 0 ? `LP${idx + 1}` : 'LP';
    }

    addLauncherPanelAt(uCenter, vCenter) {
      if (!Array.isArray(this.state.launcherPanels)) this.state.launcherPanels = [];
      if (this.state.launcherPanels.length >= 8) {
        this.setStatus('Maximum of 8 Launcher Panels reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const id = `lp_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.launcherPanels.push({
        id,
        u: Number(Physics.clamp(uCenter, 0.04, 0.96).toFixed(4)),
        v: Number(Physics.clamp(vCenter, 0.04, 0.96).toFixed(4)),
        ready: false,
        hitType: this.state.monsterType === 'reflect' ? 'reflect' : 'pierce',
        antiBlock: this.state.antiBlock !== false,
      });
      this.state.selectedLauncherPanelId = id;
      this.state.popoverTargetType = 'launcher_panel';
      this.state.showTargetPopover = true;
      this.state.interactionTool = 'aim';
      this._planSolveCacheKey = '';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Placed ${this._getLauncherLabel(id)} (80×80u). Click it to load an ally orb & pick launch angle rule.`, 'success');
    }

    selectLauncherPanel(id, openPopover) {
      if ((this.state.launcherPanels || []).some((lp) => lp.id === id)) {
        this.state.selectedLauncherPanelId = id;
        this.state.popoverTargetType = 'launcher_panel';
        if (openPopover !== undefined) this.state.showTargetPopover = !!openPopover;
        this.renderNow();
      }
    }

    setLauncherPanelReady(id, ready) {
      const list = this.state.launcherPanels || [];
      const target = list.find((lp) => lp.id === id);
      if (!target) return;
      for (let i = 0; i < list.length; i++) {
        list[i].ready = list[i].id === id ? !!ready : false;
      }
      this._planSolveCacheKey = '';
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        ready
          ? `${this._getLauncherLabel(id)} loaded (${target.hitType === 'reflect' ? 'Reflect · Deep Red' : 'Pierce · Deep Blue'}).`
          : `Unloaded ${this._getLauncherLabel(id)}.`,
        'info'
      );
    }

    setLauncherPanelHitType(id, hitType) {
      const target = (this.state.launcherPanels || []).find((lp) => lp.id === id);
      if (!target) return;
      target.hitType = hitType === 'reflect' ? 'reflect' : 'pierce';
      this._planSolveCacheKey = '';
      this._scheduleSave();
      this.renderNow();
    }

    setLauncherPanelAntiBlock(id, antiBlock) {
      const target = (this.state.launcherPanels || []).find((lp) => lp.id === id);
      if (!target) return;
      target.antiBlock = !!antiBlock;
      this._planSolveCacheKey = '';
      this._scheduleSave();
      this.renderNow();
    }

    setLauncherAngleMode(mode) {
      if (!VALID_LAUNCHER_MODES.includes(mode)) return;
      this.state.launcherAngleMode = mode;
      this._planSolveCacheKey = '';
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Stage Launcher Angle rule set to ${LAUNCHER_MODE_LABELS[mode]}.`, 'info');
    }

    applyNextTurnLauncher() {
      const lastId = this.lastScene && this.lastScene.mechEval && this.lastScene.mechEval.lastLauncherPanelId;
      if (!lastId) return;
      const target = (this.state.launcherPanels || []).find((lp) => lp.id === lastId);
      if (!target) return;
      target.hitType = this.state.monsterType === 'reflect' ? 'reflect' : 'pierce';
      target.antiBlock = this.state.antiBlock !== false;
      this.state.selectedLauncherPanelId = lastId;
      this.setLauncherPanelReady(lastId, true);
    }

    removeLauncherPanel(id) {
      const lbl = this._getLauncherLabel(id);
      this.state.launcherPanels = (this.state.launcherPanels || []).filter((lp) => lp.id !== id);
      if (this.state.selectedLauncherPanelId === id) {
        this.state.selectedLauncherPanelId =
          this.state.launcherPanels.length > 0 ? this.state.launcherPanels[this.state.launcherPanels.length - 1].id : null;
      }
      if (this.state.launcherPanels.length === 0 && this.state.popoverTargetType === 'launcher_panel') {
        this.state.showTargetPopover = false;
        this.state.popoverTargetType = null;
      }
      this._planSolveCacheKey = '';
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Removed ${lbl}.`, 'info');
    }

    // --- V12.2 Tele-Tunnels CRUD (80u paired color portals) ---
    _pickNextTunnelColor() {
      const counts = { red: 0, blue: 0, yellow: 0, purple: 0 };
      const list = this.state.tunnels || [];
      for (let i = 0; i < list.length; i++) {
        const c = list[i].color;
        if (counts[c] != null) counts[c]++;
      }
      // Priority 1: complete an unpaired color (count === 1)
      for (let i = 0; i < TUNNEL_COLORS.length; i++) {
        if (counts[TUNNEL_COLORS[i]] === 1) return TUNNEL_COLORS[i];
      }
      // Priority 2: start a fresh unused color (count === 0)
      for (let i = 0; i < TUNNEL_COLORS.length; i++) {
        if (counts[TUNNEL_COLORS[i]] === 0) return TUNNEL_COLORS[i];
      }
      return 'red';
    }

    _getTunnelLabel(id) {
      const counts = {};
      const list = this.state.tunnels || [];
      for (let i = 0; i < list.length; i++) {
        const c = TUNNEL_COLORS.includes(list[i].color) ? list[i].color : 'red';
        counts[c] = (counts[c] || 0) + 1;
        if (list[i].id === id) return `${TUNNEL_COLOR_LABELS[c] || 'R'}${counts[c]}`;
      }
      return 'TN';
    }

    addTunnelAt(uCenter, vCenter, explicitColor) {
      if (!Array.isArray(this.state.tunnels)) this.state.tunnels = [];
      if (this.state.tunnels.length >= 8) {
        this.setStatus('Maximum of 8 Tele-Tunnels (4 color pairs) reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const color = TUNNEL_COLORS.includes(explicitColor) ? explicitColor : this._pickNextTunnelColor();
      const id = `tn_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.tunnels.push({
        id,
        color,
        u: Number(Physics.clamp(uCenter, 0.04, 0.96).toFixed(4)),
        v: Number(Physics.clamp(vCenter, 0.04, 0.96).toFixed(4)),
      });
      this.state.selectedTunnelId = id;
      this.state.popoverTargetType = 'tunnel';
      this.state.showTargetPopover = true;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const label = this._getTunnelLabel(id);
      const sameColorCount = this.state.tunnels.filter((t) => t.color === color).length;
      const cName = TUNNEL_COLOR_NAMES[color] || color;
      this.setStatus(
        sameColorCount < 2
          ? `Placed ${cName} Tele-Tunnel ${label} (80u) — drop 1 more Tunnel to complete the ${cName} pair!`
          : `Completed ${cName} Tele-Tunnel pair (${label}, 80u)! Entry teleports to partner's dead centre.`,
        'success'
      );
    }

    selectTunnel(id, openPopover) {
      if ((this.state.tunnels || []).some((t) => t.id === id)) {
        this.state.selectedTunnelId = id;
        this.state.popoverTargetType = 'tunnel';
        if (openPopover !== false) this.state.showTargetPopover = true;
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    setSelectedTunnelColor(color) {
      if (!TUNNEL_COLORS.includes(color)) return;
      const tn = (this.state.tunnels || []).find((t) => t.id === this.state.selectedTunnelId);
      if (!tn) return;
      tn.color = color;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Changed Tele-Tunnel to ${TUNNEL_COLOR_NAMES[color]} (${this._getTunnelLabel(tn.id)}).`, 'info');
    }

    removeTunnel(id) {
      const label = this._getTunnelLabel(id);
      const before = (this.state.tunnels || []).length;
      this.state.tunnels = (this.state.tunnels || []).filter((t) => t.id !== id);
      if (this.state.tunnels.length !== before) {
        if (this.state.selectedTunnelId === id) {
          this.state.selectedTunnelId =
            this.state.tunnels.length > 0 ? this.state.tunnels[this.state.tunnels.length - 1].id : null;
        }
        if (this.state.tunnels.length === 0 && this.state.popoverTargetType === 'tunnel') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus(`Removed Tele-Tunnel ${label}.`, 'info');
      }
    }

    // --- V11.3 Vision-Based Cannons CRUD (80x80u square pads) ---
    _getVisionBaseLabel(id) {
      const idx = (this.state.visionBases || []).findIndex((v) => v.id === id);
      return idx >= 0 ? `VC${idx + 1}` : 'VC';
    }

    addVisionBaseAt(uCenter, vCenter) {
      if (!Array.isArray(this.state.visionBases)) this.state.visionBases = [];
      if (this.state.visionBases.length >= 8) {
        this.setStatus('Maximum of 8 Vision Bases reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const id = `vc_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.visionBases.push({
        id,
        u: Number(Physics.clamp(uCenter, 0.04, 0.96).toFixed(4)),
        v: Number(Physics.clamp(vCenter, 0.04, 0.96).toFixed(4)),
      });
      this.state.selectedVisionBaseId = id;
      this.state.popoverTargetType = 'vision_base';
      this.state.showTargetPopover = false;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const label = this._getVisionBaseLabel(id);
      const count = this.state.visionBases.length;
      this.setStatus(
        count < 2
          ? `Placed Vision Base ${label} (80×80u) — place at least 1 more Vision Base to launch visions.`
          : `Placed Vision Base ${label} (80×80u). Touching any VC launches dashed visions from all other VCs!`,
        'success'
      );
    }

    selectVisionBase(id) {
      if ((this.state.visionBases || []).some((v) => v.id === id)) {
        this.state.selectedVisionBaseId = id;
        this.state.popoverTargetType = 'vision_base';
        this.state.showTargetPopover = false;
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    removeVisionBase(id) {
      const label = this._getVisionBaseLabel(id);
      const before = (this.state.visionBases || []).length;
      this.state.visionBases = (this.state.visionBases || []).filter((v) => v.id !== id);
      if (this.state.visionBases.length !== before) {
        if (this.state.selectedVisionBaseId === id) {
          this.state.selectedVisionBaseId =
            this.state.visionBases.length > 0 ? this.state.visionBases[this.state.visionBases.length - 1].id : null;
        }
        if (this.state.visionBases.length === 0 && this.state.popoverTargetType === 'vision_base') {
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus(`Removed Vision Base ${label}.`, 'info');
      }
    }

    // --- V9.0 Wall-Mounted Power-Up Wall (PUW) CRUD ---
    _snapToNearestWall(u, v, lengthPct) {
      const len = Physics.clamp(Number(lengthPct || 0.28), 0.08, 1.0);
      const dists = [
        { wall: 'top', d: Math.abs(v), coord: u },
        { wall: 'bottom', d: Math.abs(1 - v), coord: u },
        { wall: 'left', d: Math.abs(u), coord: v },
        { wall: 'right', d: Math.abs(1 - u), coord: v },
      ];
      dists.sort((a, b) => a.d - b.d);
      const best = dists[0];
      return {
        wall: best.wall,
        pos: Number(Physics.clamp(best.coord, len / 2, 1 - len / 2).toFixed(4)),
      };
    }

    addPuwAt(u, v) {
      if (!Array.isArray(this.state.puws)) this.state.puws = [];
      if (this.state.puws.length >= 12) {
        this.setStatus('Maximum of 12 Power-Up Walls reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const last = this.state.puws[this.state.puws.length - 1];
      const defaultLen = last && Number.isFinite(last.lengthPct) ? last.lengthPct : 0.28;
      const snapped = this._snapToNearestWall(u, v, defaultLen);
      const id = `puw_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.puws.push({
        id,
        wall: snapped.wall,
        pos: snapped.pos,
        lengthPct: Number(defaultLen.toFixed(4)),
      });
      this.state.selectedPuwId = id;
      this.state.popoverTargetType = 'puw';
      this.state.showTargetPopover = true;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const lbl = this._getPuwLabel(id);
      this.setStatus(
        `Placed ${lbl} on ${snapped.wall.toUpperCase()} wall (${Math.round(defaultLen * 100)}%) — drag along wall or adjust length slider.`,
        'success'
      );
    }

    selectPuw(id, openPopover) {
      if ((this.state.puws || []).some((w) => w.id === id)) {
        this.state.selectedPuwId = id;
        this.state.popoverTargetType = 'puw';
        if (openPopover !== false) this.state.showTargetPopover = true;
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    setSelectedPuwLength(lengthPct) {
      const pw = (this.state.puws || []).find((w) => w.id === this.state.selectedPuwId);
      if (!pw) return;
      const clampedLen = Physics.clamp(Number(lengthPct), 0.08, 1.0);
      pw.lengthPct = Number(clampedLen.toFixed(4));
      pw.pos = Number(Physics.clamp(pw.pos, clampedLen / 2, 1 - clampedLen / 2).toFixed(4));
      const pct = Math.round(clampedLen * 100);
      this.dom.puwLengthValue.textContent = `${pct}%`;
      this.dom.puwLengthSlider.value = String(pct);
      if (this.state.popoverTargetType === 'puw') {
        this.dom.tspValue.textContent = `${pct}%`;
        this.dom.floatingTargetSizeSlider.value = String(pct);
      }
      this._scheduleSave();
      this.renderNow();
    }

    setSelectedPuwWall(wall) {
      if (!['top', 'bottom', 'left', 'right'].includes(wall)) return;
      const pw = (this.state.puws || []).find((w) => w.id === this.state.selectedPuwId);
      if (!pw) return;
      pw.wall = wall;
      pw.pos = Number(Physics.clamp(pw.pos, pw.lengthPct / 2, 1 - pw.lengthPct / 2).toFixed(4));
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Moved ${this._getPuwLabel(pw.id)} to ${wall.toUpperCase()} wall.`, 'info');
    }

    removePuw(id) {
      const label = this._getPuwLabel(id);
      const before = (this.state.puws || []).length;
      this.state.puws = (this.state.puws || []).filter((w) => w.id !== id);
      if (this.state.puws.length !== before) {
        if (this.state.selectedPuwId === id) {
          this.state.selectedPuwId =
            this.state.puws.length > 0 ? this.state.puws[this.state.puws.length - 1].id : null;
        }
        if (this.state.puws.length === 0 && this.state.popoverTargetType === 'puw') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus(`Removed ${label}.`, 'info');
      }
    }

    clearPuws() {
      this.state.puws = [];
      this.state.selectedPuwId = null;
      this.state.detectionLines = [];
      this.state.selectedDetectionLineId = null;
      this.state.visionBases = [];
      this.state.selectedVisionBaseId = null;
      if (this.state.popoverTargetType === 'puw' || this.state.popoverTargetType === 'detection_line') {
        this.state.showTargetPopover = false;
        this.state.popoverTargetType = null;
      }
      if (this.state.interactionTool === 'add_puw' || this.state.interactionTool === 'add_detection_line') {
        this.state.interactionTool = 'aim';
      }
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus('Cleared all Power-Up Walls & Detection Lines.', 'info');
    }

    // --- V13.0 Detection Line CRUD (pass-through laser lines at any length/orientation; non-stacking) ---
    addDetectionLineAt(uCenter, vCenter, explicitLenPct, explicitAngleDeg) {
      if (!Array.isArray(this.state.detectionLines)) this.state.detectionLines = [];
      if (this.state.detectionLines.length >= 12) {
        this.setStatus('Maximum of 12 Detection Lines reached. Right-click one to remove.', 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const lenPct = Physics.clamp(Number(explicitLenPct != null ? explicitLenPct : 36), 8, 120);
      const angleDeg = ((Math.round(Number(explicitAngleDeg != null ? explicitAngleDeg : 0)) % 180) + 180) % 180;
      const rad = (angleDeg * Math.PI) / 180;
      const scene = this.lastScene || this._computeScene();
      const ar = scene && scene.arenaRect;
      const aspect = ar && ar.height > 0 ? ar.width / ar.height : MS_ARENA_W_TO_H;
      const du = (lenPct / 200) * Math.cos(rad);
      const dv = -(lenPct / 200) * Math.sin(rad) * aspect;
      const maxDu = Math.min(0.48, Math.abs(du));
      const maxDv = Math.min(0.48, Math.abs(dv));
      const cu = Physics.clamp(uCenter, 0.02 + maxDu, 0.98 - maxDu);
      const cv = Physics.clamp(vCenter, 0.02 + maxDv, 0.98 - maxDv);
      const id = `dl_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.detectionLines.push({
        id,
        u1: Number(Physics.clamp(cu - du, 0.01, 0.99).toFixed(4)),
        v1: Number(Physics.clamp(cv - dv, 0.01, 0.99).toFixed(4)),
        u2: Number(Physics.clamp(cu + du, 0.01, 0.99).toFixed(4)),
        v2: Number(Physics.clamp(cv + dv, 0.01, 0.99).toFixed(4)),
      });
      this.state.selectedDetectionLineId = id;
      this.state.popoverTargetType = 'detection_line';
      this.state.showTargetPopover = true;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const lbl = this._getDetectionLineLabel(id);
      this.setStatus(
        `Placed Detection Line ${lbl} — drag either endpoint handle to freely adjust length & angle, or use the Angle presets.`,
        'success'
      );
    }

    selectDetectionLine(id, openPopover) {
      if ((this.state.detectionLines || []).some((d) => d.id === id)) {
        this.state.selectedDetectionLineId = id;
        this.state.popoverTargetType = 'detection_line';
        if (openPopover !== false) this.state.showTargetPopover = true;
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    _setDetectionLineGeom(dl, nextLenPct, nextAngleDeg) {
      const scene = this.lastScene || this._computeScene();
      const ar = scene && scene.arenaRect;
      const aspect = ar && ar.height > 0 ? ar.width / ar.height : MS_ARENA_W_TO_H;
      const cu = (dl.u1 + dl.u2) / 2;
      const cv = (dl.v1 + dl.v2) / 2;
      const curDx = (dl.u2 - dl.u1) * (ar ? ar.width : MS_ARENA_W_UNITS);
      const curDy = (dl.v2 - dl.v1) * (ar ? ar.height : MS_ARENA_H_UNITS);
      const curLenPct = Physics.clamp(
        (Math.hypot(curDx, curDy) / Math.max(1, ar ? ar.width : MS_ARENA_W_UNITS)) * 100,
        8,
        120
      );
      const curAngleDeg = (((Math.atan2(-curDy, curDx) * 180) / Math.PI) % 180 + 180) % 180;

      const lenPct = Physics.clamp(nextLenPct != null ? nextLenPct : curLenPct, 8, 120);
      const angDeg = (((nextAngleDeg != null ? nextAngleDeg : curAngleDeg) % 180) + 180) % 180;
      const rad = (angDeg * Math.PI) / 180;
      const du = (lenPct / 200) * Math.cos(rad);
      const dv = -(lenPct / 200) * Math.sin(rad) * aspect;
      dl.u1 = Number(Physics.clamp(cu - du, 0.01, 0.99).toFixed(4));
      dl.v1 = Number(Physics.clamp(cv - dv, 0.01, 0.99).toFixed(4));
      dl.u2 = Number(Physics.clamp(cu + du, 0.01, 0.99).toFixed(4));
      dl.v2 = Number(Physics.clamp(cv + dv, 0.01, 0.99).toFixed(4));
    }

    setSelectedDetectionLineLength(lengthPct) {
      const dl = (this.state.detectionLines || []).find((d) => d.id === this.state.selectedDetectionLineId);
      if (!dl) return;
      this._setDetectionLineGeom(dl, Number(lengthPct), null);
      this._scheduleSave();
      this.renderNow();
    }

    setSelectedDetectionLineAngle(angleDeg) {
      const dl = (this.state.detectionLines || []).find((d) => d.id === this.state.selectedDetectionLineId);
      if (!dl) return;
      this._setDetectionLineGeom(dl, null, Number(angleDeg));
      this._scheduleSave();
      this.renderNow();
    }

    removeDetectionLine(id) {
      const label = this._getDetectionLineLabel(id);
      const before = (this.state.detectionLines || []).length;
      this.state.detectionLines = (this.state.detectionLines || []).filter((d) => d.id !== id);
      if (this.state.detectionLines.length !== before) {
        if (this.state.selectedDetectionLineId === id) {
          this.state.selectedDetectionLineId =
            this.state.detectionLines.length > 0
              ? this.state.detectionLines[this.state.detectionLines.length - 1].id
              : null;
        }
        if (this.state.detectionLines.length === 0 && this.state.popoverTargetType === 'detection_line') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus(`Removed Detection Line ${label}.`, 'info');
      }
    }

    // --- V7.4 Multi-Route Planner CRUD (Alternate Routes, Interchangeable Steps, Multi-E Ticks) ---
    _getActiveRoutePlan() {
      if (!Array.isArray(this.state.routePlans) || this.state.routePlans.length === 0) {
        this.state.routePlans = createDefaultRoutePlans();
        this.state.activeRoutePlanId = this.state.routePlans[0].id;
      }
      let found = this.state.routePlans.find((p) => p.id === this.state.activeRoutePlanId);
      if (!found) {
        found = this.state.routePlans[0];
        this.state.activeRoutePlanId = found.id;
      }
      return found;
    }

    _getPlanShortLabel(plan, idx) {
      if (plan && typeof plan.name === 'string') {
        const m = plan.name.match(/Route\s+([A-Z0-9]+)/i);
        if (m) return m[1].toUpperCase();
      }
      return String.fromCharCode(65 + (idx % 26));
    }

    _getPlanColor(planId) {
      const plans = this.state.routePlans || [];
      const idx = plans.findIndex((p) => p.id === planId);
      return ROUTE_PLAN_COLORS[(idx >= 0 ? idx : 0) % ROUTE_PLAN_COLORS.length];
    }

    addAlternateRoutePlan(duplicateCurrent) {
      if (!Array.isArray(this.state.routePlans)) {
        this.state.routePlans = createDefaultRoutePlans();
      }
      if (this.state.routePlans.length >= 5) {
        this.setStatus('Maximum of 5 alternate routes reached.', 'warning');
        return;
      }
      const usedLetters = new Set(this.state.routePlans.map((p, i) => this._getPlanShortLabel(p, i)));
      let letter = 'B';
      for (let code = 65; code <= 90; code++) {
        const ch = String.fromCharCode(code);
        if (!usedLetters.has(ch)) {
          letter = ch;
          break;
        }
      }
      const cur = this._getActiveRoutePlan();
      const clonedSteps = duplicateCurrent
        ? cur.steps.map((st, idx) => ({
            ...st,
            refs: Array.isArray(st.refs) ? [...st.refs] : [],
            id: `rp_${Date.now()}_${idx}_${Math.floor(Math.random() * 1000)}`,
          }))
        : [];
      const newPlan = {
        id: `route_${letter.toLowerCase()}_${Date.now()}`,
        name: `Route ${letter}`,
        steps: clonedSteps,
      };
      this.state.routePlans.push(newPlan);
      this.state.activeRoutePlanId = newPlan.id;
      this.state.solverRouteFilter = 'all';
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        duplicateCurrent
          ? `Duplicated ${cur.name} as ${newPlan.name} — edit steps to diversify solver options.`
          : `Added alternate plan ${newPlan.name} — solver will find angles for all routes.`,
        'success'
      );
    }

    selectRoutePlan(id) {
      if (this.state.routePlans.some((p) => p.id === id)) {
        this.state.activeRoutePlanId = id;
        this._scheduleSave();
        this.renderNow();
      }
    }

    removeRoutePlan(id) {
      if (!Array.isArray(this.state.routePlans) || this.state.routePlans.length <= 1) return;
      const target = this.state.routePlans.find((p) => p.id === id);
      this.state.routePlans = this.state.routePlans.filter((p) => p.id !== id);
      if (this.state.activeRoutePlanId === id) {
        this.state.activeRoutePlanId = this.state.routePlans[0].id;
      }
      if (this.state.solverRouteFilter === id) {
        this.state.solverRouteFilter = 'all';
      }
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Removed ${target ? target.name : 'alternate route'}.`, 'info');
    }

    _formatRouteStep(st, compact) {
      const n = st.count || 1;
      const ref = st.ref && st.ref !== 'any' ? st.ref : null;
      let core = '';
      if (st.type === 'pickup_photon') {
        if (st.rangeMode === 'gt') {
          core = compact ? `>${n}✨` : `Pickup >${n}✨ Photon`;
        } else if (st.rangeMode === 'gte') {
          core = compact ? `≥${n}✨` : `Pickup ≥${n}✨ Photon`;
        } else if (st.maxCount != null && st.maxCount > n) {
          core = compact ? `${n}–${st.maxCount}✨` : `Pickup ${n}–${st.maxCount}✨ Photon`;
        } else {
          core = compact ? `${n}✨` : `Pickup ${n}✨ Photon`;
        }
      }
      else if (st.type === 'pickup_mine') core = compact ? `${n}💣` : `Pickup ${n} Mine${n > 1 ? 's' : ''}`;
      else if (st.type === 'touch_ally') core = compact ? `🤝${n}A` : `Touch ${n >= 3 ? 'All 3' : n} All${n === 1 ? 'y' : 'ies'}`;
      else if (st.type === 'hit_ec') core = compact ? `${ref || 'EC'}${n > 1 ? `×${n}` : ''}` : `Bounce ${ref || 'Any EC'}${n > 1 ? ` ×${n}` : ''}`;
      else if (st.type === 'charge_puw') core = compact ? `PUW LV${n}` : `Charge PUW LV${n}${n >= 2 ? ' (No E/T mid)' : ''}`;
      else if (st.type === 'reach_pcw') {
        const pMap = { 1: 'Blue Lv1', 2: 'Yellow Lv2', 3: 'Red Lv3' };
        const pShort = { 1: 'B1', 2: 'Y2', 3: 'R3' };
        core = compact ? `PCW ${pShort[n] || 'R3'}` : `Reach PCW ${pMap[n] || 'Red Lv3'}`;
      }
      else if (st.type === 'charge_hcw') core = compact ? `HCW LV${n}` : `Charge HCW LV${n}${n >= 2 ? ' (No E/T mid)' : ''}`;
      else if (st.type === 'slip_wall') {
        const wMap = { top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right' };
        core = compact ? `↷${ref ? wMap[ref][0] : 'W'}${n > 1 ? `×${n}` : ''}` : `Slip ${ref ? wMap[ref] : 'Any'} Wall${n > 1 ? ` ×${n}` : ''}`;
      }
      else if (st.type === 'hit_panel') core = compact ? `${ref || 'BP'}${n > 1 ? `×${n}` : ''}` : `Step ${ref || 'Any Buff PN'}${n > 1 ? ` ×${n}` : ''}`;
      else if (st.type === 'hit_type_panel') core = compact ? `${ref || 'TC'}${n > 1 ? `×${n}` : ''}` : `Hit Type ${ref || 'Any Type PN'}${n > 1 ? ` ×${n}` : ''}`;
      else if (st.type === 'hit_invis_panel') core = compact ? `${ref || 'IP'}◐${n > 1 ? `×${n}` : ''}` : `Step ${ref || (n > 1 ? `${n} Invis Panels` : 'Any Invis PN')}${ref && n > 1 ? ` ×${n}` : ''}`;
      else if (st.type === 'use_tunnel') {
        const cLabel = ref && TUNNEL_COLOR_NAMES[ref] ? `${TUNNEL_COLOR_NAMES[ref]} TN` : 'Any Tunnel';
        core = compact ? `🌀${ref ? (TUNNEL_COLOR_LABELS[ref] || ref) : 'TN'}` : `Use ${cLabel}`;
      }
      else if (st.type === 'hit_detection_line') {
        core = compact
          ? `╱${ref || 'DL'}${n > 1 ? `×${n}` : ''}`
          : `Pass ${ref || (n > 1 ? `${n} Detection Lines` : 'Any Detection Line')}${ref && n > 1 ? ` ×${n}` : ''}`;
      }
      else if (st.type === 'hit_enemy' || st.type === 'hit_target' || st.type === 'sandwich') {
        const wp = [];
        if (st.reqPcwLevel > 0) wp.push(compact ? `PCW:${['', 'B1', 'Y2', 'R3'][st.reqPcwLevel]}` : `PCW ${['', 'Blue Lv1', 'Yellow Lv2', 'Red Lv3'][st.reqPcwLevel]}`);
        if (st.reqHcwLevel > 0) wp.push(compact ? `HCW≥${st.reqHcwLevel}` : `HCW ≥LV${st.reqHcwLevel}`);
        const wallReqSuffix = wp.length > 0 ? (compact ? `[${wp.join('+')}]` : ` @ ${wp.join(' + ')}`) : '';
        if (st.type === 'hit_enemy') {
          const refs = Array.isArray(st.refs) && st.refs.length > 0 ? st.refs : ref ? [ref] : [];
          if (refs.length > 1) {
            const isAny = st.matchMode === 'any';
            core = (compact
              ? refs.join(isAny ? '|' : '+')
              : `Hit ${refs.join(isAny ? ' / ' : ' & ')}${isAny ? ' (any 1)' : ''}`) + wallReqSuffix;
          } else if (refs.length === 1) {
            core = (compact ? refs[0] : `Hit ${refs[0]}`) + wallReqSuffix;
          } else {
            core = (compact ? 'Any E' : 'Hit Any Enemy') + wallReqSuffix;
          }
        } else if (st.type === 'hit_target') {
          const delParts = [];
          if (st.reqEnergy) delParts.push(compact ? '⚡' : '⚡ Energy');
          if (st.reqMine) delParts.push(compact ? '💣' : '💣 Mine');
          if (st.reqPhoton) {
            const pMin = st.reqPhotonMin || 1;
            const pMax = st.reqPhotonMax != null ? st.reqPhotonMax : pMin;
            const pTxt =
              st.reqPhotonMode === 'exact'
                ? `=${pMin}✨`
                : st.reqPhotonMode === 'range' && pMax > pMin
                  ? `${pMin}–${pMax}✨`
                  : `≥${pMin}✨`;
            delParts.push(pTxt);
          }
          const delSuffix = delParts.length > 0 ? (compact ? `[${delParts.join('+')}]` : ` w/ ${delParts.join(' + ')}`) : '';
          core = (compact ? `${ref || 'Any T'}${delSuffix}` : `Hit ${ref || 'Any Target'}${delSuffix}`) + wallReqSuffix;
        } else {
          const refs = Array.isArray(st.refs) && st.refs.length > 0 ? st.refs : ref ? [ref] : [];
          if (refs.length >= 2) {
            core = (compact ? `卡點(${refs[0]}⇄${refs[1]})` : `Sandwich ${refs[0]} ⇄ ${refs[1]} 卡點`) + wallReqSuffix;
          } else if (refs.length === 1) {
            core = (compact ? `卡點(${refs[0]})` : `Sandwich on ${refs[0]} 卡點`) + wallReqSuffix;
          } else {
            core = (compact ? '卡點' : 'Sandwich (Any Gap) 卡點') + wallReqSuffix;
          }
        }
      } else if (st.type === 'hit_wall') {
        const wMap = { top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right' };
        const wLbl = ref ? `${wMap[ref] || ref} ` : '';
        core = compact ? `${n}${wLbl ? wLbl[0] : 'W'}` : `${n} ${wLbl}Wall${n > 1 ? 's' : ''}`;
      }

      const mods = [];
      if (st.avoidEnemy && st.avoidTarget) mods.push('No E/T');
      else if (st.avoidEnemy) mods.push('No E');
      else if (st.avoidTarget) mods.push('No T');
      if (st.avoidDebuff) mods.push('No Debuff');

      if (st.type === 'hit_wall' && st.alsoType && st.alsoType !== 'none') {
        const ac = st.alsoCount || 1;
        const aMap = { mine: `${ac}💣`, photon: `${ac}✨`, ec: `${ac}⚡`, puw: `${ac}🔥`, panel: `${ac}▲`, invis_panel: `${ac}◐`, detection_line: `${ac}╱DL` };
        mods.push(`+${aMap[st.alsoType] || ac}`);
      }

      return mods.length > 0 ? `${core} (${mods.join(', ')})` : core;
    }

    _formatRouteStepWithActor(st, compact) {
      const base = this._formatRouteStep(st, compact);
      if (st && st.actor === 'launcher') {
        return compact ? `🚀${base}` : `🚀 ${base}`;
      }
      return base;
    }

    _formatRoutePlanSummary(steps) {
      if (!Array.isArray(steps) || steps.length === 0) return '';
      const groups = [];
      for (let i = 0; i < steps.length; i++) {
        if (i > 0 && steps[i].anyOrderWithPrev && groups.length > 0) {
          groups[groups.length - 1].push(steps[i]);
        } else {
          groups.push([steps[i]]);
        }
      }
      return groups
        .map((g) =>
          g.length > 1
            ? `(${g.map((st) => this._formatRouteStep(st, true)).join(' ⇄ ')})`
            : this._formatRouteStep(g[0], true)
        )
        .join(' → ');
    }

    _getSandwichTickOptions(scene) {
      const ens = (scene && scene.enemiesPx) || [];
      const tgts = (scene && scene.targetPinsPx) || [];
      const obs = (scene && scene.obstaclesPx) || [];
      const items = [];
      for (let i = 0; i < ens.length; i++) {
        const e = ens[i];
        const cls = e.kind === 'fan_shield' ? 'tick-fan-shield' : e.kind === 'shield' ? 'tick-shield' : 'tick-enemy';
        items.push({ label: e.label, cls, defeated: !!e.defeated });
      }
      for (let i = 0; i < tgts.length; i++) {
        const t = tgts[i];
        items.push({ label: t.label || `T${i + 1}`, cls: 'tick-target', defeated: !!t.defeated });
      }
      items.push({ label: 'Wall', cls: 'tick-surf', defeated: false });
      if (obs.some((o) => o.kind !== 'energy_container')) items.push({ label: 'Block', cls: 'tick-surf', defeated: false });
      if (obs.some((o) => o.kind === 'energy_container')) items.push({ label: 'EC', cls: 'tick-surf', defeated: false });
      return items;
    }

    _syncRouteBuilderOptions(scene) {
      const readyLp = ((scene && scene.launcherPanelsPx) || this.state.launcherPanels || []).find((lp) => lp && lp.ready) || null;
      const allyCount = ((scene && scene.alliesPx) || this.state.allies || []).length;
      if (!readyLp && this._builderActor === 'launcher') {
        this._builderActor = 'ally';
      }
      const isLauncherActor = !!readyLp && this._builderActor === 'launcher';

      if (this.dom.rpActorRow) {
        this.dom.rpActorRow.classList.toggle('hidden', !readyLp);
        if (readyLp) {
          this.dom.rpActorRow.querySelectorAll('[data-rp-actor]').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.rpActor === (isLauncherActor ? 'launcher' : 'ally'));
          });
        }
      }

      // Dynamically show/hide step options based on placed Allies & Active vs Launched Orb actor
      const allowedLauncherTypes = new Set(['pickup_mine', 'hit_wall', 'hit_enemy', 'hit_target', 'sandwich']);
      Array.from(this.dom.rpStepType.options).forEach((opt) => {
        const val = opt.value;
        if (val === 'touch_ally') {
          const hide = allyCount === 0 || isLauncherActor;
          opt.hidden = hide;
          opt.disabled = hide;
          opt.classList.toggle('hidden', hide);
        } else if (isLauncherActor) {
          const hide = !allowedLauncherTypes.has(val);
          opt.hidden = hide;
          opt.disabled = hide;
          opt.classList.toggle('hidden', hide);
        } else {
          opt.hidden = false;
          opt.disabled = false;
          opt.classList.remove('hidden');
        }
      });

      const curOpt = this.dom.rpStepType.options[this.dom.rpStepType.selectedIndex];
      if (!curOpt || curOpt.disabled || curOpt.hidden) {
        this.dom.rpStepType.value = 'hit_target';
      }

      const type = this.dom.rpStepType.value;
      const isPhoton = type === 'pickup_photon';
      const isTouchAlly = type === 'touch_ally';
      const isPuw = type === 'charge_puw';
      const isPcw = type === 'reach_pcw';
      const isHcw = type === 'charge_hcw';
      const isEnemy = type === 'hit_enemy';
      const isTarget = type === 'hit_target';
      const isSandwich = type === 'sandwich';
      const showCount = ['pickup_mine', 'hit_ec', 'hit_panel', 'hit_type_panel', 'hit_invis_panel', 'hit_detection_line', 'hit_wall', 'slip_wall'].includes(type);
      const showRef = ['hit_target', 'hit_ec', 'hit_panel', 'hit_type_panel', 'hit_invis_panel', 'use_tunnel', 'hit_detection_line', 'hit_wall', 'slip_wall'].includes(type);
      const showAlso = type === 'hit_wall';
      const canHaveWallReq = !isLauncherActor && (isTarget || isEnemy || isSandwich);
      const wm = this.state.wallMode || 'default';

      this.dom.rpStepCountWrap.classList.toggle('hidden', !showCount);
      this.dom.rpStepRef.classList.toggle('hidden', !showRef);
      this.dom.rpPhotonRangeRow.classList.toggle('hidden', !isPhoton);
      if (this.dom.rpAllyCountRow) {
        this.dom.rpAllyCountRow.classList.toggle('hidden', !isTouchAlly);
        if (isTouchAlly) {
          this._builderAllyCount = Physics.clamp(this._builderAllyCount || 1, 1, Math.max(1, allyCount));
          if (this.dom.rpAllyAvailHint) {
            this.dom.rpAllyAvailHint.textContent = `${allyCount} teammate${allyCount === 1 ? '' : 's'} placed`;
          }
          this.dom.rpAllyCountRow.querySelectorAll('[data-rp-ally-count]').forEach((btn) => {
            const cVal = Number(btn.dataset.rpAllyCount);
            btn.disabled = cVal > allyCount;
            btn.classList.toggle('active', cVal === this._builderAllyCount);
          });
        }
      }
      this.dom.rpPuwLevelRow.classList.toggle('hidden', !isPuw);
      if (this.dom.rpPcwLevelRow) {
        this.dom.rpPcwLevelRow.classList.toggle('hidden', !isPcw);
        if (isPcw) {
          this.dom.rpPcwLevelRow.querySelectorAll('[data-rp-pcw-lv]').forEach((btn) => {
            btn.classList.toggle('active', Number(btn.dataset.rpPcwLv) === this._builderPcwLevel);
          });
        }
      }
      if (this.dom.rpHcwLevelRow) {
        this.dom.rpHcwLevelRow.classList.toggle('hidden', !isHcw);
        if (isHcw) {
          this.dom.rpHcwLevelRow.querySelectorAll('[data-rp-hcw-lv]').forEach((btn) => {
            btn.classList.toggle('active', Number(btn.dataset.rpHcwLv) === this._builderHcwLevel);
          });
          if (this.dom.rpHcwAutoHint) this.dom.rpHcwAutoHint.classList.toggle('hidden', this._builderHcwLevel < 2);
        }
      }
      if (this.dom.rpWallReqPcwRow) {
        const showReqPcw = canHaveWallReq && wm === 'power_change';
        this.dom.rpWallReqPcwRow.classList.toggle('hidden', !showReqPcw);
        if (showReqPcw) {
          this.dom.rpWallReqPcwRow.querySelectorAll('[data-rp-req-pcw]').forEach((btn) => {
            btn.classList.toggle('active', Number(btn.dataset.rpReqPcw) === this._builderReqPcwLevel);
          });
        }
      }
      if (this.dom.rpWallReqHcwRow) {
        const showReqHcw = canHaveWallReq && wm === 'hit_charge';
        this.dom.rpWallReqHcwRow.classList.toggle('hidden', !showReqHcw);
        if (showReqHcw) {
          this.dom.rpWallReqHcwRow.querySelectorAll('[data-rp-req-hcw]').forEach((btn) => {
            btn.classList.toggle('active', Number(btn.dataset.rpReqHcw) === this._builderReqHcwLevel);
          });
        }
      }
      this.dom.rpEnemyPickerRow.classList.toggle('hidden', !isEnemy);
      if (this.dom.rpTargetDeliveryRow) {
        this.dom.rpTargetDeliveryRow.classList.toggle('hidden', !isTarget);
        if (isTarget) {
          if (this.dom.rpTargetReqEnergy) {
            this.dom.rpTargetReqEnergy.classList.toggle('hidden', isLauncherActor);
            if (isLauncherActor) this.dom.rpTargetReqEnergy.classList.remove('active');
          }
          if (this.dom.rpTargetReqPhoton) {
            this.dom.rpTargetReqPhoton.classList.toggle('hidden', isLauncherActor);
            if (isLauncherActor) this.dom.rpTargetReqPhoton.classList.remove('active');
          }
          const phOn = !isLauncherActor && this.dom.rpTargetReqPhoton && this.dom.rpTargetReqPhoton.classList.contains('active');
          if (this.dom.rpTargetPhotonWrap) this.dom.rpTargetPhotonWrap.classList.toggle('hidden', !phOn);
          if (phOn && this.dom.rpTargetPhotonMode) {
            const pMode = this.dom.rpTargetPhotonMode.value || 'gte';
            const isRange = pMode === 'range';
            if (this.dom.rpTargetPhotonPrefix) {
              this.dom.rpTargetPhotonPrefix.textContent = pMode === 'exact' ? '=' : pMode === 'range' ? '✨' : '≥';
            }
            if (this.dom.rpTargetPhotonDash) this.dom.rpTargetPhotonDash.classList.toggle('hidden', !isRange);
            if (this.dom.rpTargetPhotonMaxWrap) this.dom.rpTargetPhotonMaxWrap.classList.toggle('hidden', !isRange);
          }
        }
      }
      if (this.dom.rpSandwichPickerRow) {
        this.dom.rpSandwichPickerRow.classList.toggle('hidden', !isSandwich);
      }
      this.dom.rpAlsoRow.classList.toggle('hidden', !showAlso);
      if (showAlso && this.dom.rpAlsoType) {
        Array.from(this.dom.rpAlsoType.options).forEach((opt) => {
          const hide = isLauncherActor && opt.value !== 'none' && opt.value !== 'mine';
          opt.hidden = hide;
          opt.disabled = hide;
        });
        if (isLauncherActor && this.dom.rpAlsoType.value !== 'none' && this.dom.rpAlsoType.value !== 'mine') {
          this.dom.rpAlsoType.value = 'none';
        }
      }
      if (isPuw) {
        this.dom.rpPuwLevelRow.querySelectorAll('[data-rp-puw-lv]').forEach((btn) => {
          btn.classList.toggle('active', Number(btn.dataset.rpPuwLv) === this._builderPuwLevel);
        });
        this.dom.rpPuwAutoHint.classList.toggle('hidden', this._builderPuwLevel < 2);
      }
      if (isPhoton) {
        const mode = this.dom.rpPhotonRangeMode.value || 'range';
        const isRange = mode === 'range';
        this.dom.rpPhotonDash.classList.toggle('hidden', !isRange);
        this.dom.rpPhotonMaxWrap.classList.toggle('hidden', !isRange);
        this.dom.rpPhotonMinPrefix.textContent = mode === 'gt' ? '>' : mode === 'gte' ? '≥' : '✨';
      }
      if (showAlso) {
        this.dom.rpAlsoCountWrap.classList.toggle('hidden', this.dom.rpAlsoType.value === 'none');
      }

      if (isEnemy) {
        const enemies = (scene && scene.enemiesPx) || [];
        const validLabels = new Set(enemies.map((e) => e.label));
        for (const lbl of Array.from(this._builderEnemyTicks)) {
          if (!validLabels.has(lbl)) this._builderEnemyTicks.delete(lbl);
        }
        if (enemies.length > 0 && !this._builderEnemyDefaulted) {
          this._builderEnemyTicks.add(enemies[0].label);
          this._builderEnemyDefaulted = true;
        } else if (enemies.length === 0) {
          this._builderEnemyDefaulted = false;
        }

        this.dom.rpEnemyModeAll.classList.toggle('active', this._builderEnemyMode !== 'any');
        this.dom.rpEnemyModeAny.classList.toggle('active', this._builderEnemyMode === 'any');

        const tickSig =
          enemies.map((e) => `${e.label}:${this._builderEnemyTicks.has(e.label) ? 1 : 0}`).join('|');
        if (this.dom.rpEnemyTicks.dataset.sig !== tickSig) {
          this.dom.rpEnemyTicks.dataset.sig = tickSig;
          if (enemies.length === 0) {
            this.dom.rpEnemyTicks.innerHTML =
              '<span class="rp-enemy-empty">No E placed yet (defaults to Any E)</span>';
          } else {
            this.dom.rpEnemyTicks.innerHTML = enemies
              .map((e) => {
                const checked = this._builderEnemyTicks.has(e.label);
                return (
                  `<label class="rp-enemy-tick${checked ? ' checked' : ''}">` +
                  `<input type="checkbox" data-builder-enemy="${e.label}"${checked ? ' checked' : ''} />` +
                  `<span>${e.label}</span>` +
                  `</label>`
                );
              })
              .join('');
          }
        }
      }

      if (isSandwich && this.dom.rpSandwichTicks) {
        const swOpts = this._getSandwichTickOptions(scene);
        const validSet = new Set(swOpts.map((o) => o.label));
        this._builderSandwichTicks = (this._builderSandwichTicks || []).filter((lbl) => validSet.has(lbl)).slice(0, 2);
        const sel = this._builderSandwichTicks;
        if (this.dom.rpSandwichPairBadge) {
          this.dom.rpSandwichPairBadge.textContent =
            sel.length >= 2 ? `${sel[0]} ⇄ ${sel[1]}` : sel.length === 1 ? `${sel[0]} ⇄ Any` : 'Any Gap';
        }
        const swSig = swOpts.map((o) => `${o.label}:${o.defeated ? 1 : 0}:${sel.includes(o.label) ? 1 : 0}`).join('|');
        if (this.dom.rpSandwichTicks.dataset.sig !== swSig) {
          this.dom.rpSandwichTicks.dataset.sig = swSig;
          if (swOpts.length <= 1) {
            this.dom.rpSandwichTicks.innerHTML =
              '<span class="rp-enemy-empty">Place Enemies/Shields/Targets to pick a specific pair (defaults to Any Gap)</span>';
          } else {
            this.dom.rpSandwichTicks.innerHTML = swOpts
              .map((o) => {
                const checked = sel.includes(o.label);
                return (
                  `<label class="rp-enemy-tick ${o.cls}${checked ? ' checked' : ''}${o.defeated ? ' defeated' : ''}">` +
                  `<input type="checkbox" data-builder-sandwich="${o.label}"${checked ? ' checked' : ''} />` +
                  `<span>${o.label}</span>` +
                  `</label>`
                );
              })
              .join('');
          }
        }
      }

      if (showRef) {
        let opts = [];
        if (type === 'hit_target') {
          opts = [{ v: 'any', t: 'Any T' }, ...((scene && scene.targetPinsPx) || []).map((_, i) => ({ v: `T${i + 1}`, t: `T${i + 1}` }))];
        } else if (type === 'hit_ec') {
          const ecs = ((scene && scene.obstaclesPx) || []).filter((o) => o.kind === 'energy_container');
          opts = [{ v: 'any', t: 'Any EC' }, ...ecs.map((o) => ({ v: o.label, t: o.label }))];
        } else if (type === 'hit_panel') {
          const pns = ((scene && scene.pickupsPx) || []).filter((p) => p.kind === 'panel_buff' || p.kind === 'panel');
          opts = [{ v: 'any', t: 'Any Buff PN' }, ...pns.map((p) => ({ v: p.label, t: p.label }))];
        } else if (type === 'hit_type_panel') {
          const tcs = ((scene && scene.pickupsPx) || []).filter((p) => p.kind === 'panel_type');
          opts = [{ v: 'any', t: 'Any Type PN' }, ...tcs.map((p) => ({ v: p.label, t: p.label }))];
        } else if (type === 'hit_invis_panel') {
          const ips = ((scene && scene.pickupsPx) || []).filter((p) => p.kind === 'panel_invis');
          opts = [{ v: 'any', t: 'Any Invis PN' }, ...ips.map((p) => ({ v: p.label, t: p.label }))];
        } else if (type === 'use_tunnel') {
          opts = [
            { v: 'any', t: 'Any Tunnel' },
            { v: 'red', t: 'Red Tunnel' },
            { v: 'blue', t: 'Blue Tunnel' },
            { v: 'yellow', t: 'Yellow Tunnel' },
            { v: 'purple', t: 'Purple Tunnel' },
          ];
        } else if (type === 'hit_detection_line') {
          const dls = (scene && scene.detectionLinesPx) || [];
          opts = [{ v: 'any', t: 'Any Detect Line' }, ...dls.map((d) => ({ v: d.label, t: d.label }))];
        } else if (type === 'sandwich') {
          const ens = (scene && scene.enemiesPx) || [];
          const tgts = (scene && scene.targetPinsPx) || [];
          opts = [
            { v: 'any', t: 'Any Gap' },
            ...ens.map((e) => ({ v: e.label, t: e.label })),
            ...tgts.map((t, i) => ({ v: t.label || `T${i + 1}`, t: t.label || `T${i + 1}` })),
          ];
        } else if (type === 'hit_wall' || type === 'slip_wall') {
          opts = [
            { v: 'any', t: 'Any Wall' },
            { v: 'top', t: 'Top' },
            { v: 'bottom', t: 'Bottom' },
            { v: 'left', t: 'Left' },
            { v: 'right', t: 'Right' },
          ];
        }

        const sig = type + '|' + opts.map((o) => o.v).join(',');
        if (this.dom.rpStepRef.dataset.sig !== sig) {
          const prev = this.dom.rpStepRef.value;
          this.dom.rpStepRef.dataset.sig = sig;
          this.dom.rpStepRef.innerHTML = opts.map((o) => `<option value="${o.v}">${o.t}</option>`).join('');
          if (opts.some((o) => o.v === prev)) {
            this.dom.rpStepRef.value = prev;
          } else if (opts.length > 1 && type === 'hit_target') {
            this.dom.rpStepRef.value = opts[1].v;
          }
        }
      }
    }

    _syncAvoidToggleButtons() {
      const noE = this.dom.rpAvoidEnemy.classList.contains('active');
      const noT = this.dom.rpAvoidTarget.classList.contains('active');
      this.dom.rpAvoidBoth.classList.toggle('active', noE && noT);
    }

    addRouteStep() {
      const plan = this._getActiveRoutePlan();
      if (plan.steps.length >= 20) {
        this.setStatus('Maximum of 20 Route Planner steps reached for this route.', 'warning');
        return;
      }
      const type = this.dom.rpStepType.value;
      let count = Physics.clamp(parseInt(this.dom.rpStepCount.value, 10) || 1, 1, 12);
      let rangeMode = null;
      let maxCount = null;
      let ref = this.dom.rpStepRef.classList.contains('hidden') ? 'any' : this.dom.rpStepRef.value || 'any';
      let refs = [];
      let matchMode = 'all';
      let reqEnergy = false;
      let reqMine = false;
      let reqPhoton = false;
      let reqPhotonMode = 'gte';
      let reqPhotonMin = 1;
      let reqPhotonMax = null;

      if (type === 'pickup_photon') {
        rangeMode = this.dom.rpPhotonRangeMode.value || 'range';
        const minVal = Physics.clamp(parseInt(this.dom.rpPhotonMin.value, 10) || 1, 1, 16);
        count = minVal;
        if (rangeMode === 'range') {
          const rawMax = Physics.clamp(parseInt(this.dom.rpPhotonMax.value, 10) || minVal, 1, 16);
          maxCount = Math.max(minVal, rawMax);
          this.dom.rpPhotonMax.value = String(maxCount);
        } else {
          maxCount = null;
        }
      } else if (type === 'touch_ally') {
        const allyLen = Math.max(1, (this.state.allies || []).length);
        count = Physics.clamp(this._builderAllyCount || 1, 1, Math.min(3, allyLen));
      } else if (type === 'charge_puw') {
        count = Physics.clamp(this._builderPuwLevel || 1, 1, 4);
      } else if (type === 'reach_pcw') {
        count = Physics.clamp(this._builderPcwLevel || 3, 1, 3);
      } else if (type === 'charge_hcw') {
        count = Physics.clamp(this._builderHcwLevel || 4, 1, 4);
      } else if (type === 'hit_enemy') {
        const enemies = (this.lastScene && this.lastScene.enemiesPx) || [];
        refs = enemies.map((e) => e.label).filter((lbl) => this._builderEnemyTicks.has(lbl));
        ref = refs.length === 1 ? refs[0] : 'any';
        matchMode = this._builderEnemyMode === 'any' ? 'any' : 'all';
      } else if (type === 'hit_target') {
        reqEnergy = !!(this.dom.rpTargetReqEnergy && this.dom.rpTargetReqEnergy.classList.contains('active'));
        reqMine = !!(this.dom.rpTargetReqMine && this.dom.rpTargetReqMine.classList.contains('active'));
        reqPhoton = !!(this.dom.rpTargetReqPhoton && this.dom.rpTargetReqPhoton.classList.contains('active'));
        if (reqPhoton) {
          reqPhotonMode = (this.dom.rpTargetPhotonMode && this.dom.rpTargetPhotonMode.value) || 'gte';
          reqPhotonMin = Physics.clamp(parseInt(this.dom.rpTargetPhotonMin && this.dom.rpTargetPhotonMin.value, 10) || 1, 1, 16);
          if (reqPhotonMode === 'range') {
            const rawPMax = Physics.clamp(parseInt(this.dom.rpTargetPhotonMax && this.dom.rpTargetPhotonMax.value, 10) || reqPhotonMin, 1, 16);
            reqPhotonMax = Math.max(reqPhotonMin, rawPMax);
            if (this.dom.rpTargetPhotonMax) this.dom.rpTargetPhotonMax.value = String(reqPhotonMax);
          }
        }
      } else if (type === 'sandwich') {
        const validSet = new Set(this._getSandwichTickOptions(this.lastScene).map((o) => o.label));
        refs = (this._builderSandwichTicks || []).filter((lbl) => validSet.has(lbl)).slice(0, 2);
        ref = refs.length === 1 ? refs[0] : 'any';
      }

      const avoidEnemy = this.dom.rpAvoidEnemy.classList.contains('active');
      const avoidTarget = this.dom.rpAvoidTarget.classList.contains('active');
      const avoidDebuff = this.dom.rpAvoidDebuff.classList.contains('active');
      const alsoType = type === 'hit_wall' ? this.dom.rpAlsoType.value || 'none' : 'none';
      const alsoCount = alsoType !== 'none' ? Physics.clamp(parseInt(this.dom.rpAlsoCount.value, 10) || 1, 1, 6) : 1;

      const wm = this.state.wallMode || 'default';
      const readyLp = (this.state.launcherPanels || []).find((lp) => lp && lp.ready) || null;
      const actor = readyLp && this._builderActor === 'launcher' ? 'launcher' : 'ally';
      const canHaveWallReq = actor !== 'launcher' && ['hit_target', 'hit_enemy', 'sandwich'].includes(type);
      const reqPcwLevel = canHaveWallReq && wm === 'power_change' ? Physics.clamp(this._builderReqPcwLevel || 0, 0, 3) : 0;
      const reqHcwLevel = canHaveWallReq && wm === 'hit_charge' ? Physics.clamp(this._builderReqHcwLevel || 0, 0, 4) : 0;

      const step = {
        id: 'rp_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        actor,
        type,
        count: ['hit_enemy', 'hit_target', 'sandwich'].includes(type) ? 1 : count,
        minCount: ['hit_enemy', 'hit_target', 'sandwich'].includes(type) ? 1 : count,
        maxCount,
        rangeMode,
        ref,
        refs,
        matchMode,
        reqEnergy,
        reqMine,
        reqPhoton,
        reqPhotonMode,
        reqPhotonMin,
        reqPhotonMax,
        reqPcwLevel,
        reqHcwLevel,
        anyOrderWithPrev: false,
        avoidEnemy,
        avoidTarget,
        avoidDebuff,
        alsoType,
        alsoCount,
      };
      plan.steps.push(step);
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Added Step ${plan.steps.length} to ${plan.name}: ${this._formatRouteStep(step, false)}.`, 'success');
    }

    toggleRouteStepInterchangeable(id) {
      const plan = this._getActiveRoutePlan();
      const idx = plan.steps.findIndex((s) => s.id === id);
      if (idx <= 0) return;
      plan.steps[idx].anyOrderWithPrev = !plan.steps[idx].anyOrderWithPrev;
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        plan.steps[idx].anyOrderWithPrev
          ? `Linked Step ${idx} & Step ${idx + 1} as interchangeable (any order).`
          : `Unlinked Step ${idx + 1} back to strict sequential order.`,
        'info'
      );
    }

    toggleStepEnemyRef(stepId, enemyLabel) {
      const plan = this._getActiveRoutePlan();
      const st = plan.steps.find((s) => s.id === stepId);
      if (!st || st.type !== 'hit_enemy') return;
      const cur = new Set(Array.isArray(st.refs) && st.refs.length > 0 ? st.refs : st.ref && st.ref !== 'any' ? [st.ref] : []);
      if (cur.has(enemyLabel)) cur.delete(enemyLabel);
      else cur.add(enemyLabel);
      const enemies = (this.lastScene && this.lastScene.enemiesPx) || [];
      const ordered = enemies.map((e) => e.label).filter((lbl) => cur.has(lbl));
      st.refs = ordered;
      st.ref = ordered.length === 1 ? ordered[0] : 'any';
      this._scheduleSave();
      this.renderNow();
    }

    toggleStepEnemyMode(stepId) {
      const plan = this._getActiveRoutePlan();
      const st = plan.steps.find((s) => s.id === stepId);
      if (!st || st.type !== 'hit_enemy') return;
      st.matchMode = st.matchMode === 'any' ? 'all' : 'any';
      this._scheduleSave();
      this.renderNow();
    }

    toggleStepSandwichRef(stepId, label) {
      const plan = this._getActiveRoutePlan();
      const st = plan.steps.find((s) => s.id === stepId);
      if (!st || st.type !== 'sandwich') return;
      const cur = Array.isArray(st.refs) && st.refs.length > 0 ? [...st.refs] : st.ref && st.ref !== 'any' ? [st.ref] : [];
      const idx = cur.indexOf(label);
      if (idx >= 0) {
        cur.splice(idx, 1);
      } else {
        if (cur.length >= 2) cur.shift(); // Keep at most 2 ticked items for exact sandwich pair
        cur.push(label);
      }
      st.refs = cur;
      st.ref = cur.length === 1 ? cur[0] : 'any';
      this._scheduleSave();
      this.renderNow();
    }

    moveRouteStep(id, delta) {
      const plan = this._getActiveRoutePlan();
      const idx = plan.steps.findIndex((s) => s.id === id);
      if (idx < 0) return;
      const next = idx + delta;
      if (next < 0 || next >= plan.steps.length) return;
      const [item] = plan.steps.splice(idx, 1);
      plan.steps.splice(next, 0, item);
      if (plan.steps.length > 0) plan.steps[0].anyOrderWithPrev = false;
      this._scheduleSave();
      this.renderNow();
    }

    removeRouteStep(id) {
      const plan = this._getActiveRoutePlan();
      plan.steps = plan.steps.filter((s) => s.id !== id);
      if (plan.steps.length > 0) plan.steps[0].anyOrderWithPrev = false;
      this._scheduleSave();
      this.renderNow();
    }

    clearRoutePlan() {
      const plan = this._getActiveRoutePlan();
      plan.steps = [];
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Cleared steps in ${plan.name}.`, 'info');
    }

    clearStageAndPlan() {
      this.state.targetPins = [];
      this.state.selectedTargetPinId = null;
      this.state.enemies = [];
      this.state.selectedEnemyId = null;
      this.state.obstacles = [];
      this.state.selectedObstacleId = null;
      this.state.pickups = [];
      this.state.selectedPickupId = null;
      this.state.puws = [];
      this.state.selectedPuwId = null;
      this.state.visionBases = [];
      this.state.selectedVisionBaseId = null;
      this.state.tunnels = [];
      this.state.selectedTunnelId = null;
      this.state.detectionLines = [];
      this.state.selectedDetectionLineId = null;
      this.state.allies = [];
      this.state.selectedAllyId = null;
      this.state.launcherPanels = [];
      this.state.selectedLauncherPanelId = null;
      this.state.launcherAngleMode = 'flip180';
      this._builderActor = 'ally';
      this._builderAllyCount = 1;
      this.state.routePlans = createDefaultRoutePlans();
      this.state.activeRoutePlanId = 'route_a';
      this.state.solverRouteFilter = 'all';
      this.state.showTargetPopover = false;
      this.state.popoverTargetType = null;
      this.state.interactionTool = 'aim';
      this._planSolveCacheKey = '';
      this._planSolveCache = { byPlan: {}, all: [] };
      this._builderEnemyTicks = new Set();
      this._builderEnemyMode = 'all';
      this._builderEnemyDefaulted = false;
      this._builderSandwichTicks = [];
      this._builderPuwLevel = 1;
      this._builderPcwLevel = 3;
      this._builderHcwLevel = 4;
      this._builderReqPcwLevel = 3;
      this._builderReqHcwLevel = 0;
      this._builderActor = 'ally';
      this._builderAllyCount = 1;
      this.activeLoadedStageId = null;
      this._syncControlsFromState();
      savePersistedState(this.state);
      this.renderNow();
      if (this.isStageLibOpen) this._renderStageLibraryDOM();
      this.setStatus('Cleared all placed objects and Route Planner.', 'info');
    }

    _renderRoutePlannerDOM(scene) {
      this._syncRouteBuilderOptions(scene);
      const plans = this.state.routePlans || createDefaultRoutePlans();
      const activePlan = this._getActiveRoutePlan();
      const steps = activePlan.steps || [];
      const evalsById = scene.routePlanEvalsById || {};
      const evalRes = scene.routePlanEval || { allMatched: false, matchedCount: 0, totalSteps: 0, failedIndex: -1, stepResults: [] };
      const hasSteps = steps.length > 0;
      const anyPlanHasSteps = plans.some((p) => p.steps && p.steps.length > 0);
      const enemiesPx = (scene && scene.enemiesPx) || [];

      // Render Alternate Route Tabs
      this.dom.btnAddRoutePlan.disabled = plans.length >= 5;
      this.dom.btnDupRoutePlan.disabled = plans.length >= 5 || !hasSteps;

      const tabsSig =
        activePlan.id +
        '|' +
        plans
          .map((p, idx) => {
            const ev = evalsById[p.id];
            return `${p.id}:${p.name}:${p.steps.length}:${ev && ev.allMatched ? 1 : 0}:${idx}`;
          })
          .join('|');
      if (this.dom.routeTabsList.dataset.sig !== tabsSig) {
        this.dom.routeTabsList.dataset.sig = tabsSig;
        this.dom.routeTabsList.innerHTML = plans
          .map((p, idx) => {
            const isActive = p.id === activePlan.id;
            const ev = evalsById[p.id];
            const isMatched = !!(ev && ev.allMatched);
            const dotColor = ROUTE_PLAN_COLORS[idx % ROUTE_PLAN_COLORS.length];
            const delBtn =
              plans.length > 1
                ? `<span class="rp-tab-del" role="button" tabindex="0" data-rp-tab-del="${p.id}" title="Remove ${p.name}">×</span>`
                : '';
            return (
              `<button type="button" class="rp-tab${isActive ? ' active' : ''}${isMatched ? ' matched' : ''}" data-rp-tab="${p.id}" title="Switch to ${p.name}">` +
              `<span class="rp-tab-dot" style="background:${dotColor}"></span>` +
              `<span>${isMatched ? '★ ' : ''}${p.name}</span>` +
              `<span class="rp-tab-count">(${p.steps.length})</span>` +
              delBtn +
              `</button>`
            );
          })
          .join('');
      }

      this.dom.btnClearRoutePlan.disabled = !hasSteps;
      this.dom.routePlanSummary.classList.toggle('hidden', !hasSteps);
      this.dom.routeSolverBox.classList.toggle('hidden', !anyPlanHasSteps);

      // Header badge: active plan status, or highlight if another alternate plan matched!
      const badge = this.dom.routePlanBadge;
      badge.classList.remove('plan-ok', 'plan-fail');
      const otherMatchedPlan = !evalRes.allMatched
        ? plans.find((p) => p.id !== activePlan.id && evalsById[p.id] && evalsById[p.id].allMatched)
        : null;

      if (evalRes.allMatched) {
        badge.textContent = plans.length > 1 ? `★ ${activePlan.name.toUpperCase()} MATCHED` : '★ PLAN MATCHED';
        badge.classList.add('plan-ok');
      } else if (otherMatchedPlan) {
        badge.textContent = `★ ${otherMatchedPlan.name.toUpperCase()} MATCHED`;
        badge.classList.add('plan-ok');
      } else if (!hasSteps) {
        badge.textContent = '0 Steps';
      } else if (evalRes.failedIndex >= 0 && evalRes.stepResults[evalRes.failedIndex] && evalRes.stepResults[evalRes.failedIndex].status === 'failed') {
        badge.textContent = `✗ Step ${evalRes.failedIndex + 1} Blocked`;
        badge.classList.add('plan-fail');
      } else {
        badge.textContent = `${evalRes.matchedCount}/${evalRes.totalSteps} Steps`;
      }

      if (hasSteps) {
        this.dom.routePlanSummary.textContent = this._formatRoutePlanSummary(steps);
      }

      const listEl = this.dom.routePlanList;
      const swOptsAll = this._getSandwichTickOptions(scene);
      const enemyLabelsSig = enemiesPx.map((e) => e.label).join(',') + '|' + swOptsAll.map((o) => o.label).join(',');
      const sig =
        activePlan.id +
        '|' +
        enemyLabelsSig +
        '|' +
        steps
          .map((st, i) => {
            const r = evalRes.stepResults[i] || { status: 'pending', reason: '', progressText: '' };
            return `${st.actor === 'launcher' ? 'L>' : ''}${st.id}:${st.type}:${st.count}:${st.rangeMode || ''}:${st.maxCount != null ? st.maxCount : ''}:${st.ref}:${(st.refs || []).join(',')}:${st.matchMode || 'all'}:re${st.reqEnergy ? 1 : 0}rm${st.reqMine ? 1 : 0}rp${st.reqPhoton ? `${st.reqPhotonMode}:${st.reqPhotonMin}-${st.reqPhotonMax || ''}` : 0}:${st.anyOrderWithPrev ? 1 : 0}:${st.avoidEnemy ? 1 : 0}:${st.avoidTarget ? 1 : 0}:${st.avoidDebuff ? 1 : 0}:${st.alsoType}:${st.alsoCount}:${r.status}:${r.reason}:${r.progressText}`;
          })
          .join('|');

      if (listEl.dataset.sig !== sig) {
        listEl.dataset.sig = sig;
        if (!hasSteps) {
          listEl.innerHTML =
            '<p class="routes-empty" style="margin: 0;">Build your route steps (toggle <strong>⇄</strong> on a step for any-order, tick specific <strong>E</strong>s, or click <strong>+ Alt</strong> to add alternate plans). Auto-solves below.</p>';
        } else {
          listEl.innerHTML = steps
            .map((st, i) => {
              const res = evalRes.stepResults[i] || { status: 'pending', progressText: '', reason: '' };
              const icon = res.status === 'matched' ? '✓' : res.status === 'failed' ? '✗' : '○';
              const isLinked = i > 0 && !!st.anyOrderWithPrev;
              const isGroupHead = i < steps.length - 1 && !!steps[i + 1].anyOrderWithPrev && !isLinked;
              const isLauncherSt = st.actor === 'launcher';
              const readyLpSt = (this.state.launcherPanels || []).find((lp) => lp && lp.ready);
              const actorBadge = isLauncherSt
                ? `<span class="rp-actor-badge${readyLpSt && readyLpSt.hitType === 'reflect' ? ' reflect' : ''}" title="Launched Ally step">🚀 LP</span>`
                : '';
              const title = `${i + 1}. ${this._formatRouteStep(st, false)}`;
              const meta =
                res.status === 'matched'
                  ? `Matched (${res.progressText})`
                  : res.reason || 'Waiting on path';

              let inlineTicksHtml = '';
              if (st.type === 'hit_enemy' && enemiesPx.length > 0) {
                const selectedSet = new Set(
                  Array.isArray(st.refs) && st.refs.length > 0 ? st.refs : st.ref && st.ref !== 'any' ? [st.ref] : []
                );
                const ticks = enemiesPx
                  .map((en) => {
                    const checked = selectedSet.has(en.label);
                    return (
                      `<label class="rp-inline-tick${checked ? ' checked' : ''}" title="Tick ${en.label} for this step">` +
                      `<input type="checkbox" data-rp-step-enemy="${st.id}" data-enemy-label="${en.label}"${checked ? ' checked' : ''} />` +
                      `<span>${en.label}</span>` +
                      `</label>`
                    );
                  })
                  .join('');
                const modeBtn =
                  selectedSet.size > 1
                    ? `<button type="button" class="rp-mode-btn active" data-rp-step-emode="${st.id}" title="Switch between hitting ALL ticked enemies or ANY 1">${st.matchMode === 'any' ? 'Any 1' : 'All'}</button>`
                    : '';
                inlineTicksHtml = `<div class="rp-inline-ticks">${ticks}${modeBtn}</div>`;
              } else if (st.type === 'sandwich' && swOptsAll.length > 1) {
                const swSelected = new Set(
                  Array.isArray(st.refs) && st.refs.length > 0 ? st.refs : st.ref && st.ref !== 'any' ? [st.ref] : []
                );
                const swTicks = swOptsAll
                  .map((o) => {
                    const checked = swSelected.has(o.label);
                    return (
                      `<label class="rp-inline-tick ${o.cls}${checked ? ' checked' : ''}" title="Tick up to 2 surfaces for exact sandwich gap (${o.label})">` +
                      `<input type="checkbox" data-rp-step-sandwich="${st.id}" data-sandwich-label="${o.label}"${checked ? ' checked' : ''} />` +
                      `<span>${o.label}</span>` +
                      `</label>`
                    );
                  })
                  .join('');
                inlineTicksHtml = `<div class="rp-inline-ticks">${swTicks}</div>`;
              }

              const linkBtn =
                i > 0
                  ? `<button type="button" class="rp-mini-btn link-btn${isLinked ? ' active' : ''}" data-rp-link="${st.id}" title="${isLinked ? 'Interchangeable with step above (click for strict order)' : 'Make interchangeable (any order) with step above'}">⇄</button>`
                  : '';

              return (
                `<div class="rp-step-card status-${res.status}${isLinked ? ' is-interchangeable' : ''}${isGroupHead ? ' is-group-head' : ''}${isLauncherSt ? ' rp-actor-launcher-step' : ''}">` +
                `<span class="rp-step-icon">${icon}</span>` +
                `<div class="rp-step-body">` +
                `<span class="rp-step-title" title="${title}">${isLinked ? '<span class="rp-anyorder-pill">⇄</span>' : ''}${actorBadge}${title}</span>` +
                `<span class="rp-step-meta">${meta}</span>` +
                inlineTicksHtml +
                `</div>` +
                `<div class="rp-step-actions">` +
                linkBtn +
                `<button type="button" class="rp-mini-btn" data-rp-up="${st.id}" title="Move up"${i === 0 ? ' disabled' : ''}>↑</button>` +
                `<button type="button" class="rp-mini-btn" data-rp-down="${st.id}" title="Move down"${i === steps.length - 1 ? ' disabled' : ''}>↓</button>` +
                `<button type="button" class="rp-mini-btn del" data-rp-del="${st.id}" title="Remove step">×</button>` +
                `</div>` +
                `</div>`
              );
            })
            .join('');
        }
      }

      // Render V7.4 Diversified Solved Plan Routes list
      if (anyPlanHasSteps) {
        this._renderSolvedPlanRoutesDOM(scene);
      }
    }

    _renderSolvedPlanRoutesDOM(scene) {
      const plans = this.state.routePlans || createDefaultRoutePlans();
      const nonEmptyPlans = plans.filter((p) => p.steps && p.steps.length > 0);
      const solvedResult = scene.solvedPlanResult || { byPlan: {}, all: [] };
      const byPlan = solvedResult.byPlan || {};
      const allRoutes = solvedResult.all || [];

      // Validate active filter
      if (this.state.solverRouteFilter !== 'all' && !nonEmptyPlans.some((p) => p.id === this.state.solverRouteFilter)) {
        this.state.solverRouteFilter = 'all';
      }
      const filter = this.state.solverRouteFilter || 'all';
      const showFilters = nonEmptyPlans.length >= 2;
      this.dom.routeSolverFilterRow.classList.toggle('hidden', !showFilters);

      if (showFilters) {
        const fSig =
          filter +
          '|' +
          allRoutes.length +
          '|' +
          nonEmptyPlans.map((p) => `${p.id}:${(byPlan[p.id] || []).length}`).join('|');
        if (this.dom.routeSolverFilterRow.dataset.sig !== fSig) {
          this.dom.routeSolverFilterRow.dataset.sig = fSig;
          const allBtn = `<button type="button" class="rp-filter-btn${filter === 'all' ? ' active' : ''}" data-solver-filter="all">All (${allRoutes.length})</button>`;
          const planBtns = nonEmptyPlans
            .map((p) => {
              const cnt = (byPlan[p.id] || []).length;
              return `<button type="button" class="rp-filter-btn${filter === p.id ? ' active' : ''}" data-solver-filter="${p.id}">${p.name} (${cnt})</button>`;
            })
            .join('');
          this.dom.routeSolverFilterRow.innerHTML = allBtn + planBtns;
        }
      }

      const routes = filter === 'all' ? allRoutes : byPlan[filter] || [];
      const standardRoutes = routes.filter((r) => !r.usesIrehan);
      const irehanRoutes = routes.filter((r) => !!r.usesIrehan);
      const countEl = this.dom.routeSolverCount;
      const listEl = this.dom.routeSolverList;

      if (irehanRoutes.length > 0) {
        countEl.textContent = `${standardRoutes.length} clean · ${irehanRoutes.length} irehan`;
      } else {
        countEl.textContent = `${routes.length} found`;
      }
      countEl.classList.toggle('plan-ok', standardRoutes.length > 0);
      countEl.classList.toggle('subtle', standardRoutes.length === 0);

      const curAng = Physics.normalizeAngle(this.state.angleDeg);
      const sig =
        filter +
        '|' +
        (showFilters ? 1 : 0) +
        '|' +
        curAng.toFixed(1) +
        '|' +
        routes
          .map((r) => `${r.planId}:${r.bounces}:${r.wallLabel}:${r.flowLabel}:${r.angleDeg.toFixed(2)}:${r.marginDeg.toFixed(2)}:${r.usesIrehan ? 1 : 0}`)
          .join(';');

      if (listEl.dataset.sig === sig) return;
      const prevIrehanDetails = listEl.querySelector('.rp-cat-irehan');
      const wasIrehanOpen = prevIrehanDetails ? prevIrehanDetails.open : false;
      listEl.dataset.sig = sig;

      if (routes.length === 0) {
        listEl.innerHTML =
          '<p class="routes-empty" style="margin: 0;">No launch angle matches all planned steps within current bounces. Try increasing <strong>Wall Reflections</strong>, linking steps with <strong>⇄</strong>, or adding an <strong>+ Alt</strong> route.</p>';
        return;
      }

      const renderRouteChip = (r) => {
        const diff = Math.abs(r.angleDeg - curAng);
        const isActive = Math.min(diff, 360 - diff) < 0.35;
        const badgeColor = r.usesIrehan ? '#fb7185' : Renderer.getSegmentColor(r.bounces);
        const planColor = this._getPlanColor(r.planId);
        const planTagHtml = showFilters
          ? `<span class="route-plan-tag" style="color:${planColor}" title="${r.planName}">${r.planTag}</span>`
          : '';
        const irehanTagHtml = r.usesIrehan
          ? '<span class="route-irehan-pill" title="Uses >90° Tangent reflection (Irehan / 謎反射)">⚠ IREHAN</span>'
          : '';
        return (
          `<button type="button" class="route-chip${showFilters ? ' has-plan-tag' : ''}${r.usesIrehan ? ' route-chip-irehan' : ''}${isActive ? ' active' : ''}" data-plan-id="${r.planId}" data-plan-name="${r.planName}" data-plan-angle="${r.angleDeg.toFixed(3)}" data-plan-bounces="${r.bounces}" data-plan-walls="${r.wallLabel}" data-plan-flow="${r.flowLabel}" data-plan-irehan="${r.usesIrehan ? '1' : '0'}">` +
          planTagHtml +
          `<span class="route-bounces" style="color:${badgeColor}">${r.bounces}B</span>` +
          `<span class="route-meta">` +
          `<span class="route-walls">${r.flowLabel} ${irehanTagHtml}</span>` +
          `<span class="route-sub">${r.wallLabel} · ±${r.marginDeg.toFixed(1)}°</span>` +
          `</span>` +
          `<span class="route-angle">${r.angleDeg.toFixed(1)}°</span>` +
          `<span class="route-len">${r.lengthInWidths.toFixed(2)}×W</span>` +
          `</button>`
        );
      };

      if (irehanRoutes.length === 0) {
        listEl.innerHTML = standardRoutes.slice(0, 16).map(renderRouteChip).join('');
        return;
      }

      // V12.1 Separate Standard (No-Irehan) vs Irehan routes into two distinct categories
      const anyActiveIrehan = irehanRoutes.some((r) => {
        const diff = Math.abs(r.angleDeg - curAng);
        return Math.min(diff, 360 - diff) < 0.35;
      });
      const openIrehan = wasIrehanOpen || anyActiveIrehan || standardRoutes.length === 0;

      const stdBody =
        standardRoutes.length > 0
          ? standardRoutes.slice(0, 12).map(renderRouteChip).join('')
          : '<p class="routes-empty rp-cat-empty">No standard (non-Irehan) routes found — only Irehan routes match below.</p>';

      const stdSection =
        `<div class="rp-cat-group rp-cat-standard">` +
        `<div class="rp-cat-header">` +
        `<span class="rp-cat-title standard">✓ Standard Routes (${standardRoutes.length})</span>` +
        `<span class="rp-cat-hint">No Irehan</span>` +
        `</div>` +
        `<div class="rp-cat-items">${stdBody}</div>` +
        `</div>`;

      const irSection =
        `<details class="rp-cat-group rp-cat-irehan"${openIrehan ? ' open' : ''}>` +
        `<summary class="rp-cat-header rp-cat-summary">` +
        `<span class="rp-cat-title irehan">⚠ Irehan Routes (${irehanRoutes.length})</span>` +
        `<span class="rp-cat-hint">Usually avoided</span>` +
        `</summary>` +
        `<div class="rp-cat-items">${irehanRoutes.slice(0, 10).map(renderRouteChip).join('')}</div>` +
        `</details>`;

      listEl.innerHTML = stdSection + irSection;
    }

    _bindRoutePlannerUI() {
      // Alternate Route Tabs
      this.dom.routeTabsList.addEventListener('click', (e) => {
        const del = e.target.closest('[data-rp-tab-del]');
        if (del) {
          e.stopPropagation();
          this.removeRoutePlan(del.dataset.rpTabDel);
          return;
        }
        const tab = e.target.closest('[data-rp-tab]');
        if (tab) {
          this.selectRoutePlan(tab.dataset.rpTab);
        }
      });

      this.dom.btnAddRoutePlan.addEventListener('click', () => this.addAlternateRoutePlan(false));
      this.dom.btnDupRoutePlan.addEventListener('click', () => this.addAlternateRoutePlan(true));

      this.dom.rpStepType.addEventListener('change', () => {
        const type = this.dom.rpStepType.value;
        if (type === 'hit_wall') this.dom.rpStepCount.value = '4';
        else this.dom.rpStepCount.value = '1';
        this._syncRouteBuilderOptions(this.lastScene);
      });

      this.dom.rpPhotonRangeMode.addEventListener('change', () => {
        this._syncRouteBuilderOptions(this.lastScene);
      });

      this.dom.rpPhotonMin.addEventListener('change', () => {
        const minV = Physics.clamp(parseInt(this.dom.rpPhotonMin.value, 10) || 1, 1, 16);
        this.dom.rpPhotonMin.value = String(minV);
        const maxV = Physics.clamp(parseInt(this.dom.rpPhotonMax.value, 10) || minV, 1, 16);
        if (maxV < minV) this.dom.rpPhotonMax.value = String(minV);
      });

      this.dom.rpPhotonMax.addEventListener('change', () => {
        const minV = Physics.clamp(parseInt(this.dom.rpPhotonMin.value, 10) || 1, 1, 16);
        const maxV = Physics.clamp(parseInt(this.dom.rpPhotonMax.value, 10) || minV, minV, 16);
        this.dom.rpPhotonMax.value = String(maxV);
      });

      // Multi-Select Enemy Builder Ticks & Match Mode
      this.dom.rpEnemyTicks.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-builder-enemy]');
        if (!cb) return;
        const lbl = cb.dataset.builderEnemy;
        if (cb.checked) this._builderEnemyTicks.add(lbl);
        else this._builderEnemyTicks.delete(lbl);
        this._builderEnemyDefaulted = true;
        const wrap = cb.closest('.rp-enemy-tick');
        if (wrap) wrap.classList.toggle('checked', cb.checked);
      });

      this.dom.rpEnemyModeAll.addEventListener('click', () => {
        this._builderEnemyMode = 'all';
        this.dom.rpEnemyModeAll.classList.add('active');
        this.dom.rpEnemyModeAny.classList.remove('active');
      });

      this.dom.rpEnemyModeAny.addEventListener('click', () => {
        this._builderEnemyMode = 'any';
        this.dom.rpEnemyModeAny.classList.add('active');
        this.dom.rpEnemyModeAll.classList.remove('active');
      });

      // V14.1 Target Delivery Requirements (Hit T with Energy / Mine / Photons)
      if (this.dom.rpTargetReqEnergy) {
        this.dom.rpTargetReqEnergy.addEventListener('click', () => {
          this.dom.rpTargetReqEnergy.classList.toggle('active');
        });
      }
      if (this.dom.rpTargetReqMine) {
        this.dom.rpTargetReqMine.addEventListener('click', () => {
          this.dom.rpTargetReqMine.classList.toggle('active');
        });
      }
      if (this.dom.rpTargetReqPhoton) {
        this.dom.rpTargetReqPhoton.addEventListener('click', () => {
          this.dom.rpTargetReqPhoton.classList.toggle('active');
          this._syncRouteBuilderOptions(this.lastScene);
        });
      }
      if (this.dom.rpTargetPhotonMode) {
        this.dom.rpTargetPhotonMode.addEventListener('change', () => {
          this._syncRouteBuilderOptions(this.lastScene);
        });
      }
      if (this.dom.rpTargetPhotonMin) {
        this.dom.rpTargetPhotonMin.addEventListener('change', () => {
          const minV = Physics.clamp(parseInt(this.dom.rpTargetPhotonMin.value, 10) || 1, 1, 16);
          this.dom.rpTargetPhotonMin.value = String(minV);
          if (this.dom.rpTargetPhotonMax) {
            const maxV = Physics.clamp(parseInt(this.dom.rpTargetPhotonMax.value, 10) || minV, 1, 16);
            if (maxV < minV) this.dom.rpTargetPhotonMax.value = String(minV);
          }
        });
      }
      if (this.dom.rpTargetPhotonMax) {
        this.dom.rpTargetPhotonMax.addEventListener('change', () => {
          const minV = Physics.clamp(parseInt(this.dom.rpTargetPhotonMin && this.dom.rpTargetPhotonMin.value, 10) || 1, 1, 16);
          const maxV = Physics.clamp(parseInt(this.dom.rpTargetPhotonMax.value, 10) || minV, minV, 16);
          this.dom.rpTargetPhotonMax.value = String(maxV);
        });
      }

      // V14.1 Tickable Sandwich Pair Builder (up to 2 entities/surfaces)
      if (this.dom.rpSandwichTicks) {
        this.dom.rpSandwichTicks.addEventListener('change', (e) => {
          const cb = e.target.closest('[data-builder-sandwich]');
          if (!cb) return;
          const lbl = cb.dataset.builderSandwich;
          const cur = this._builderSandwichTicks || [];
          const idx = cur.indexOf(lbl);
          if (cb.checked) {
            if (idx < 0) {
              if (cur.length >= 2) cur.shift();
              cur.push(lbl);
            }
          } else if (idx >= 0) {
            cur.splice(idx, 1);
          }
          this._builderSandwichTicks = cur;
          this._syncRouteBuilderOptions(this.lastScene);
        });
      }

      this.dom.rpAlsoType.addEventListener('change', () => {
        this.dom.rpAlsoCountWrap.classList.toggle('hidden', this.dom.rpAlsoType.value === 'none');
      });

      this.dom.rpAvoidEnemy.addEventListener('click', () => {
        this.dom.rpAvoidEnemy.classList.toggle('active');
        this._syncAvoidToggleButtons();
      });

      this.dom.rpAvoidTarget.addEventListener('click', () => {
        this.dom.rpAvoidTarget.classList.toggle('active');
        this._syncAvoidToggleButtons();
      });

      this.dom.rpAvoidBoth.addEventListener('click', () => {
        const enable = !this.dom.rpAvoidBoth.classList.contains('active');
        this.dom.rpAvoidEnemy.classList.toggle('active', enable);
        this.dom.rpAvoidTarget.classList.toggle('active', enable);
        this._syncAvoidToggleButtons();
      });

      this.dom.rpAvoidDebuff.addEventListener('click', () => {
        this.dom.rpAvoidDebuff.classList.toggle('active');
      });

      this.dom.rpPuwLevelRow.querySelectorAll('[data-rp-puw-lv]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._builderPuwLevel = Physics.clamp(parseInt(btn.dataset.rpPuwLv, 10) || 1, 1, 4);
          this._syncRouteBuilderOptions(this.lastScene);
        });
      });

      // V17.0 Actor Toggle (Active Ally vs Launched Ally) & Teammate Ally Count Buttons
      if (this.dom.rpActorRow) {
        this.dom.rpActorRow.querySelectorAll('[data-rp-actor]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this._builderActor = btn.dataset.rpActor === 'launcher' ? 'launcher' : 'ally';
            this._syncRouteBuilderOptions(this.lastScene);
          });
        });
      }
      if (this.dom.rpAllyCountRow) {
        this.dom.rpAllyCountRow.querySelectorAll('[data-rp-ally-count]').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (btn.disabled) return;
            this._builderAllyCount = Physics.clamp(parseInt(btn.dataset.rpAllyCount, 10) || 1, 1, 3);
            this._syncRouteBuilderOptions(this.lastScene);
          });
        });
      }

      // V16.0 Arena Wall Mode Controls
      document.querySelectorAll('[data-wall-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = btn.dataset.wallMode || 'default';
          if (this.state.wallMode === nextMode) return;
          this.state.wallMode = nextMode;
          this._planSolveCacheKey = '';
          this._syncControlsFromState();
          this._scheduleSave();
          this.renderNow();
          const labels = {
            default: 'Standard bounce walls.',
            power_change: 'Power Change Walls active (Blue Lv1 → Yellow Lv2 → Red Lv3 → Blue, 1 change per wall).',
            hit_charge: 'Hit-Charge Walls active (4 distinct walls charge LV1→LV4; resets & re-arms on any hitbox).',
            slip_change: 'Slip-Change Walls active (Slip-Side wraps opposite, 0 bounce; Change-Sides rotate clockwise once).',
          };
          this.setStatus(labels[nextMode] || 'Wall mode updated.', 'info');
        });
      });
      document.querySelectorAll('[data-pcw-start]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.state.pcwStartLevel = Physics.clamp(parseInt(btn.dataset.pcwStart, 10) || 1, 1, 3);
          this._planSolveCacheKey = '';
          this._syncControlsFromState();
          this._scheduleSave();
          this.renderNow();
        });
      });
      document.querySelectorAll('[data-scw-start]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const side = btn.dataset.scwStart;
          if (['top', 'right', 'bottom', 'left'].includes(side)) {
            this.state.scwStartSide = side;
            this._planSolveCacheKey = '';
            this._syncControlsFromState();
            this._scheduleSave();
            this.renderNow();
          }
        });
      });
      if (this.dom.rpPcwLevelRow) {
        this.dom.rpPcwLevelRow.querySelectorAll('[data-rp-pcw-lv]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this._builderPcwLevel = Physics.clamp(parseInt(btn.dataset.rpPcwLv, 10) || 3, 1, 3);
            this._syncRouteBuilderOptions(this.lastScene);
          });
        });
      }
      if (this.dom.rpHcwLevelRow) {
        this.dom.rpHcwLevelRow.querySelectorAll('[data-rp-hcw-lv]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this._builderHcwLevel = Physics.clamp(parseInt(btn.dataset.rpHcwLv, 10) || 4, 1, 4);
            this._syncRouteBuilderOptions(this.lastScene);
          });
        });
      }
      if (this.dom.rpWallReqPcwRow) {
        this.dom.rpWallReqPcwRow.querySelectorAll('[data-rp-req-pcw]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this._builderReqPcwLevel = Physics.clamp(parseInt(btn.dataset.rpReqPcw, 10) || 0, 0, 3);
            this._syncRouteBuilderOptions(this.lastScene);
          });
        });
      }
      if (this.dom.rpWallReqHcwRow) {
        this.dom.rpWallReqHcwRow.querySelectorAll('[data-rp-req-hcw]').forEach((btn) => {
          btn.addEventListener('click', () => {
            this._builderReqHcwLevel = Physics.clamp(parseInt(btn.dataset.rpReqHcw, 10) || 0, 0, 4);
            this._syncRouteBuilderOptions(this.lastScene);
          });
        });
      }

      this.dom.btnAddRouteStep.addEventListener('click', () => this.addRouteStep());
      this.dom.btnClearRoutePlan.addEventListener('click', () => this.clearRoutePlan());

      this.dom.routePlanList.addEventListener('click', (e) => {
        const emode = e.target.closest('[data-rp-step-emode]');
        if (emode) {
          this.toggleStepEnemyMode(emode.dataset.rpStepEmode);
          return;
        }
        const link = e.target.closest('[data-rp-link]');
        if (link) {
          this.toggleRouteStepInterchangeable(link.dataset.rpLink);
          return;
        }
        const up = e.target.closest('[data-rp-up]');
        if (up) {
          this.moveRouteStep(up.dataset.rpUp, -1);
          return;
        }
        const down = e.target.closest('[data-rp-down]');
        if (down) {
          this.moveRouteStep(down.dataset.rpDown, 1);
          return;
        }
        const del = e.target.closest('[data-rp-del]');
        if (del) {
          this.removeRouteStep(del.dataset.rpDel);
        }
      });

      this.dom.routePlanList.addEventListener('change', (e) => {
        const cb = e.target.closest('[data-rp-step-enemy]');
        if (cb) {
          this.toggleStepEnemyRef(cb.dataset.rpStepEnemy, cb.dataset.enemyLabel);
          return;
        }
        const swCb = e.target.closest('[data-rp-step-sandwich]');
        if (swCb) {
          this.toggleStepSandwichRef(swCb.dataset.rpStepSandwich, swCb.dataset.sandwichLabel);
        }
      });

      this.dom.routeSolverFilterRow.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-solver-filter]');
        if (!btn) return;
        this.state.solverRouteFilter = btn.dataset.solverFilter || 'all';
        this.renderNow();
      });

      this.dom.routeSolverList.addEventListener('click', (e) => {
        const chip = e.target.closest('[data-plan-angle]');
        if (!chip) return;
        const angle = parseFloat(chip.dataset.planAngle);
        const bounces = parseInt(chip.dataset.planBounces, 10);
        const walls = chip.dataset.planWalls || 'Direct';
        const flow = chip.dataset.planFlow || '';
        const planId = chip.dataset.planId || '';
        const planName = chip.dataset.planName || 'Route';
        if (!Number.isFinite(angle)) return;

        this.state.angleDeg = Physics.normalizeAngle(angle);
        this.state.interactionTool = 'aim';
        if (planId && this.state.routePlans.some((p) => p.id === planId)) {
          this.state.activeRoutePlanId = planId;
        }
        if (Number.isFinite(bounces) && this.state.maxBounces < bounces) {
          this.state.maxBounces = bounces;
        }
        if (!this.state.showTrajectory) {
          this.state.showTrajectory = true;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        const isIrehan = chip.dataset.planIrehan === '1';
        this.setStatus(
          `Locked ${planName} ${bounces}B ${isIrehan ? '⚠ Irehan ' : ''}route (${flow} · ${walls}) at ${angle.toFixed(1)}°.`,
          isIrehan ? 'warning' : 'success'
        );
      });
    }

    // --- Blocks & Energy Containers CRUD ---
    addObstacleAt(uCenter, vCenter, kind) {
      if (this.state.obstacles.length >= MAX_OBSTACLES) {
        this.setStatus(`Maximum of ${MAX_OBSTACLES} Blocks/Energy Containers reached. Right-click one to remove.`, 'warning');
        this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.renderNow();
        return;
      }
      const isEC = kind === 'energy_container';
      const lastBlk = [...this.state.obstacles].reverse().find((o) => o.kind !== 'energy_container');
      const defaultSizePct = isEC
        ? FIXED_EC_SIZE_PCT
        : lastBlk && Number.isFinite(lastBlk.sizePct)
          ? lastBlk.sizePct
          : DEFAULT_BLOCK_SIZE_PCT;
      const id = `${isEC ? 'ec' : 'blk'}_m_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      this.state.obstacles.push({
        id,
        kind: isEC ? 'energy_container' : 'block',
        u: Number(Physics.clamp(uCenter, 0.04, 0.96).toFixed(4)),
        v: Number(Physics.clamp(vCenter, 0.04, 0.96).toFixed(4)),
        sizePct: defaultSizePct,
        charges: 1,
      });
      this.state.selectedObstacleId = id;
      this.state.popoverTargetType = 'obstacle';
      this.state.showTargetPopover = true;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const label = this._getObstacleLabel(id);
      this.setStatus(
        isEC
          ? `Placed ${label} (1⚡, 80×80u · 12.5%).`
          : `Placed Block ${label} (${Math.round((defaultSizePct / 100) * MS_ARENA_W_UNITS)}×${Math.round((defaultSizePct / 100) * MS_ARENA_W_UNITS)}u) — drag any ▲ ▼ ◄ ► handle to add blocks side by side.`,
        'success'
      );
    }

    /**
     * V11.2 Extend a Block in one of 4 directions ('up'|'down'|'left'|'right') by `steps` flush tiles.
     */
    extendBlockInDirection(obstacleId, dir, steps) {
      const origin = this.state.obstacles.find((o) => o.id === obstacleId && o.kind !== 'energy_container');
      if (!origin) return 0;
      const scene = this.lastScene || this._computeScene();
      const ar = scene && scene.arenaRect;
      const aspect = ar && ar.height > 0 ? ar.width / ar.height : MS_ARENA_W_TO_H;
      const res = Physics.computeBlockExtendSlots(
        origin,
        dir,
        Math.max(1, Math.floor(steps || 1)),
        aspect,
        this.state.obstacles,
        MAX_OBSTACLES
      );
      return this._commitBlockExtendSlots(obstacleId, res.slots, dir);
    }

    _commitBlockExtendSlots(originId, slots, dir) {
      const toAdd = (slots || []).filter((s) => !s.occupied);
      if (toAdd.length === 0) {
        if (this.state.obstacles.length >= MAX_OBSTACLES) {
          this.setStatus(`Maximum of ${MAX_OBSTACLES} Blocks/Energy Containers reached.`, 'warning');
        }
        return 0;
      }
      const now = Date.now();
      let lastId = originId;
      let firstLabel = '';
      let lastLabel = '';
      for (let i = 0; i < toAdd.length; i++) {
        if (this.state.obstacles.length >= MAX_OBSTACLES) break;
        const sl = toAdd[i];
        const id = `blk_m_${now}_${i}_${Math.floor(Math.random() * 1000)}`;
        this.state.obstacles.push({
          id,
          kind: 'block',
          u: Number(Physics.clamp(sl.u, 0.02, 0.98).toFixed(4)),
          v: Number(Physics.clamp(sl.v, 0.02, 0.98).toFixed(4)),
          sizePct: sl.sizePct,
          charges: 1,
        });
        lastId = id;
        const lbl = this._getObstacleLabel(id);
        if (!firstLabel) firstLabel = lbl;
        lastLabel = lbl;
      }
      this.state.selectedObstacleId = lastId;
      this.state.popoverTargetType = 'obstacle';
      this.state.showTargetPopover = true;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      const dirArrow = dir === 'up' ? '▲' : dir === 'down' ? '▼' : dir === 'left' ? '◄' : '►';
      const rangeTxt = toAdd.length === 1 ? firstLabel : `${firstLabel}–${lastLabel}`;
      this.setStatus(
        `Added ${toAdd.length} side-by-side Block${toAdd.length === 1 ? '' : 's'} ${dirArrow} (${rangeTxt}).`,
        'success'
      );
      return toAdd.length;
    }

    selectObstacle(id, openPopover) {
      if (this.state.obstacles.some((o) => o.id === id)) {
        this.state.selectedObstacleId = id;
        this.state.popoverTargetType = 'obstacle';
        if (openPopover !== false) this.state.showTargetPopover = true;
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    setSelectedObstacleSize(sizePct) {
      const obs = this.state.obstacles.find((o) => o.id === this.state.selectedObstacleId);
      if (!obs || obs.kind === 'energy_container') return;
      obs.sizePct = Number(Physics.clamp(sizePct, 6.0, 25.0).toFixed(2));
      const units = Math.round((obs.sizePct / 100) * MS_ARENA_W_UNITS);
      this.dom.obstacleSizeValue.textContent = `${units}u (${obs.sizePct.toFixed(1)}%)`;
      this.dom.obstacleSizeSlider.value = obs.sizePct.toFixed(2);
      if (this.state.popoverTargetType === 'obstacle') {
        this.dom.tspValue.textContent = `${units}u`;
        this.dom.floatingTargetSizeSlider.value = obs.sizePct.toFixed(2);
      }
      this._scheduleSave();
      this.renderNow();
    }

    setSelectedEcCharges(charges) {
      const obs = this.state.obstacles.find((o) => o.id === this.state.selectedObstacleId);
      if (!obs || obs.kind !== 'energy_container') return;
      obs.charges = Physics.clamp(Math.round(charges), 1, 4);
      this._scheduleSave();
      this.renderNow();
      this.setStatus(`Set ${this._getObstacleLabel(obs.id)} energy count to ${obs.charges}⚡.`, 'info');
    }

    removeObstacle(id) {
      const label = this._getObstacleLabel(id);
      const before = this.state.obstacles.length;
      this.state.obstacles = this.state.obstacles.filter((o) => o.id !== id);
      if (this.state.obstacles.length !== before) {
        if (this.state.selectedObstacleId === id) {
          this.state.selectedObstacleId =
            this.state.obstacles.length > 0 ? this.state.obstacles[this.state.obstacles.length - 1].id : null;
        }
        if (this.state.obstacles.length === 0 && this.state.popoverTargetType === 'obstacle') {
          this.state.showTargetPopover = false;
          this.state.popoverTargetType = null;
        }
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus(`Removed ${label}.`, 'info');
      }
    }

    clearObstacles() {
      this.state.obstacles = [];
      this.state.selectedObstacleId = null;
      if (this.state.popoverTargetType === 'obstacle') {
        this.state.showTargetPopover = false;
        this.state.popoverTargetType = null;
      }
      if (this.state.interactionTool === 'add_block' || this.state.interactionTool === 'add_ec') {
        this.state.interactionTool = 'aim';
      }
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus('Cleared all Blocks & Energy Containers.', 'info');
    }

    setZoom(newZoom, anchorPt) {
      const clamped = Physics.clamp(Math.round(newZoom * 100) / 100, 1.0, 4.0);
      if (clamped <= 1.005) {
        this.resetView(true);
        return;
      }

      const scene = this.lastScene || this._computeScene();
      const oldMr = scene.mediaRect;
      const baseMr = scene.baseMediaRect || oldMr;
      const anchor = anchorPt || {
        x: this.renderer.cssWidth / 2,
        y: this.renderer.cssHeight / 2,
      };

      const u = (anchor.x - oldMr.x) / Math.max(1, oldMr.width);
      const v = (anchor.y - oldMr.y) / Math.max(1, oldMr.height);
      const newW = baseMr.width * clamped;
      const newH = baseMr.height * clamped;
      const baseCx = baseMr.x + baseMr.width / 2;
      const baseCy = baseMr.y + baseMr.height / 2;
      const newCx = anchor.x - (u - 0.5) * newW;
      const newCy = anchor.y - (v - 0.5) * newH;

      this.state.viewZoom = clamped;
      this.state.viewPanX = newCx - baseCx;
      this.state.viewPanY = newCy - baseCy;
      this._syncControlsFromState();
      this.renderNow();
    }

    resetView(shouldRender) {
      this.state.viewZoom = 1.0;
      this.state.viewPanX = 0;
      this.state.viewPanY = 0;
      if (shouldRender !== false) {
        this._syncControlsFromState();
        this.renderNow();
      }
    }

    setMonsterType(type) {
      const next = type === 'reflect' ? 'reflect' : 'pierce';
      if (this.state.monsterType === next) return;
      this.state.monsterType = next;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        next === 'reflect'
          ? 'Reflect Type (Orange) — smooth-circle Hybrid Ortho/Tangent reflections & Sandwiching (卡點) active.'
          : 'Pierce Type (Blue) — passes straight through enemies.',
        'info'
      );
    }

    setSsMode(on) {
      const next = !!on;
      if (this.state.ssMode === next) return;
      this.state.ssMode = next;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        next
          ? 'SS Mode ON — Hit Type Change Panels (TC) are ignored (hit type stays locked for the entire shot).'
          : 'SS Mode OFF — Hit Type Change Panels (TC) flip Pierce ↔ Reflect normally.',
        'info'
      );
    }

    _toggleAntiBlock(on) {
      this.state.antiBlock = !!on;
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
      this.setStatus(
        this.state.antiBlock
          ? 'Anti-Block ON — trajectory phases through Blocks (Energy Containers still reflect).'
          : 'Anti-Block OFF — trajectory bounces off both Blocks and Energy Containers.',
        'info'
      );
    }

    setAimOnlyMode(on) {
      const next = !!on;
      if (this.state.aimOnlyMode === next) return;
      this.state.aimOnlyMode = next;
      if (next) {
        this.state.editWalls = false;
        this.state.interactionTool = 'aim';
      }
      this._syncControlsFromState();
      this.renderNow();
      this.setStatus(
        next
          ? 'Aim Lock ON — drag ANYWHERE on the map to adjust launch angle smoothly without touching entities (press Q or Esc to exit).'
          : 'Aim Lock OFF — normal drag mode restored (tip: hold Alt + drag anywhere to aim anytime).',
        'info'
      );
    }

    _syncControlsFromState() {
      const s = this.state;
      const isReflect = s.monsterType === 'reflect';
      const isSs = !!s.ssMode;
      if (this.dom.versionPill) {
        const baseMode = isReflect ? 'V17.0 · REFLECT' : 'V17.0 · PIERCE';
        this.dom.versionPill.textContent = isSs ? `${baseMode} · SS` : baseMode;
        this.dom.versionPill.classList.toggle('is-reflect', isReflect);
      }
      if (this.dom.btnModePierce) this.dom.btnModePierce.classList.toggle('active', !isReflect);
      if (this.dom.btnModeReflect) this.dom.btnModeReflect.classList.toggle('active', isReflect);
      if (this.dom.btnSsMode) {
        this.dom.btnSsMode.classList.toggle('active', isSs);
        this.dom.btnSsMode.setAttribute('aria-pressed', isSs ? 'true' : 'false');
      }

      // V16.0 Arena Wall Mode sync
      const wm = s.wallMode || 'default';
      document.querySelectorAll('[data-wall-mode]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.wallMode === wm);
      });
      if (this.dom.wallModeBadge) {
        const wmBadgeNames = { default: 'Default', power_change: 'PCW', hit_charge: 'HCW', slip_change: 'SCW' };
        this.dom.wallModeBadge.textContent = wmBadgeNames[wm] || 'Default';
      }
      if (this.dom.pcwStartRow) this.dom.pcwStartRow.classList.toggle('hidden', wm !== 'power_change');
      if (this.dom.scwStartRow) this.dom.scwStartRow.classList.toggle('hidden', wm !== 'slip_change');
      if (this.dom.hcwHintRow) this.dom.hcwHintRow.classList.toggle('hidden', wm !== 'hit_charge');
      document.querySelectorAll('[data-pcw-start]').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.pcwStart) === (s.pcwStartLevel || 1));
      });
      document.querySelectorAll('[data-scw-start]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.scwStart === (s.scwStartSide || 'left'));
      });

      this.dom.angleNumberInput.value = s.angleDeg.toFixed(1);
      this.dom.angleSlider.value = s.angleDeg.toFixed(1);

      this.dom.bounceSlider.value = String(s.maxBounces);
      this.dom.bounceValue.textContent = String(s.maxBounces);
      this.dom.bounceBadge.textContent = `${s.maxBounces} ${s.maxBounces === 1 ? 'Bounce' : 'Bounces'}`;

      this.dom.radiusValue.textContent = `${MS_ALLY_RADIUS_UNITS}u (${MS_SIDE_WALL_TO_ORB_RATIO}:1) · Fixed`;

      this.dom.dimSlider.value = String(Math.round(s.backdropDim * 100));
      this.dom.dimValue.textContent = `${Math.round(s.backdropDim * 100)}%`;

      this.dom.lineWidthSlider.value = s.lineWidth.toFixed(1);
      this.dom.lineWidthValue.textContent = `${s.lineWidth.toFixed(1)}px`;

      document.querySelectorAll('[data-grid]').forEach((btn) => {
        btn.classList.toggle('active', Number(btn.dataset.grid) === s.gridDivisions);
      });

      this.dom.btnAntiBlockOff.classList.toggle('active', !s.antiBlock);
      this.dom.btnAntiBlockOn.classList.toggle('active', !!s.antiBlock);
      this.dom.antiBlockStateHint.textContent = s.antiBlock ? 'Phase Through Blocks' : 'Blocks Solid';
      this.dom.antiBlockStateHint.classList.toggle('ab-on', !!s.antiBlock);
      this.dom.dockAntiBlockBtn.classList.toggle('active', !!s.antiBlock);
      this.dom.dockAntiBlockBtn.textContent = s.antiBlock ? 'AB: ON' : 'AB: OFF';

      // Sync active click-to-place highlight on Left/Right Dock tiles
      const toolToKind = {
        add_ec: 'energy_container',
        add_block: 'block',
        add_photon: 'photon',
        add_mine: 'mine',
        add_panel_buff: 'panel_buff',
        add_panel_debuff: 'panel_debuff',
        add_panel_type: 'panel_type',
        add_panel_invis: 'panel_invis',
        add_puw: 'puw',
        add_vision_base: 'vision_base',
        add_tunnel: 'tunnel',
        add_detection_line: 'detection_line',
        add_launcher_panel: 'launcher_panel',
        add_enemy: 'enemy',
        add_shield: 'shield',
        add_fan_shield: 'fan_shield',
        add_ally: 'ally_orb',
        set_target: 'target',
      };
      const activeKind = toolToKind[s.interactionTool] || null;
      document.querySelectorAll('[data-drag-kind]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.dragKind === activeKind);
      });

      this.dom.btnClearObstacles.disabled = s.obstacles.length === 0;
      this.dom.btnClearPickups.disabled = s.pickups.length === 0 && (s.visionBases || []).length === 0 && (s.tunnels || []).length === 0 && (s.launcherPanels || []).length === 0;
      this.dom.btnClearPuws.disabled = (s.puws || []).length === 0 && (s.detectionLines || []).length === 0;
      this.dom.btnClearTarget.disabled = s.targetPins.length === 0;
      this.dom.btnClearEnemies.disabled = s.enemies.length === 0;
      if (this.dom.btnClearAllies) this.dom.btnClearAllies.disabled = (s.allies || []).length === 0;

      this.dom.chkShowTrajectory.checked = s.showTrajectory;
      if (this.dom.chkShowBackLine) this.dom.chkShowBackLine.checked = s.showBackLine !== false;
      this.dom.chkBounceNumbers.checked = s.showBounceNumbers;
      this.dom.chkBounceGhosts.checked = s.showBounceGhosts;
      this.dom.chkHitboxInset.checked = s.showHitboxInset;
      this.dom.chkFadeBounces.checked = s.fadeLateBounces;

      const awaitingWalls = this.backdrop && this.backdrop.mode !== 'demo' && s.wallsCalibrated === false;
      if (this.dom.wallWaitBanner) {
        this.dom.wallWaitBanner.classList.toggle('hidden', !awaitingWalls);
      }
      if (this.dom.btnAutoScan) {
        this.dom.btnAutoScan.classList.toggle('needs-calibrate', awaitingWalls);
      }

      this.dom.btnEditWalls.classList.toggle('active', s.editWalls);
      this.dom.btnEditWallsLabel.textContent = s.editWalls ? 'Done Calibrating' : 'Calibrate Walls';
      this.dom.btnToggleLine.classList.toggle('active', !s.showTrajectory);
      this.dom.btnToggleLineLabel.textContent = s.showTrajectory ? 'Hide Line' : 'Show Line';

      if (this.dom.btnAimLock) {
        this.dom.btnAimLock.classList.toggle('active', !!s.aimOnlyMode);
        this.dom.btnAimLock.setAttribute('aria-pressed', s.aimOnlyMode ? 'true' : 'false');
      }

      this.dom.btnZoomReset.textContent = `${Math.round((s.viewZoom || 1) * 100)}%`;
      document.querySelectorAll('[data-zoom-preset]').forEach((btn) => {
        const z = parseFloat(btn.dataset.zoomPreset);
        btn.classList.toggle('active', Math.abs((s.viewZoom || 1) - z) < 0.08);
      });
    }

    setAngle(deg) {
      this.state.angleDeg = Physics.normalizeAngle(Math.round(deg * 10) / 10);
      this._scheduleSave();
      this.renderNow();
    }

    setBounces(n) {
      this.state.maxBounces = Physics.clamp(Math.round(n), 0, 12);
      this._syncControlsFromState();
      this._scheduleSave();
      this.renderNow();
    }

    setInteractionTool(tool) {
      this.state.interactionTool = tool;
      if (tool !== 'aim') {
        this.state.editWalls = false;
      }
      this._syncControlsFromState();
      const hints = {
        aim: 'Aim Mode: drag items from the left/right docks onto the map, or drag existing items to reposition.',
        set_target: 'Click inside the arena to place a Target / WP circle (or drag directly from the right dock; Esc when done).',
        add_enemy: 'Click inside the arena to place an Enemy Hitbox circle (or drag directly from the right dock; Esc when done).',
        add_shield: 'Click inside the arena to place a 70u Shield / Biton (always visible, absorbs resources like enemies; Esc when done).',
        add_fan_shield: 'Click inside the arena to place an 80u Fan / Warp Shield (always visible, absorbs resources like enemies; Esc when done).',
        add_block: 'Click inside the arena to place an 80×80u Block (or drag directly from the left dock; Esc when done).',
        add_ec: 'Click inside the arena to place an 80×80u Energy Container (or drag directly from the left dock; Esc when done).',
        add_photon: 'Click inside the arena to place a 45u Photon orb (or drag directly from the left dock; Esc when done).',
        add_mine: 'Click inside the arena to place a 45u Mine (or drag directly from the left dock; Esc when done).',
        add_panel_buff: 'Click inside the arena to place a 65u Buff Panel ▲ (or drag directly from the left dock; Esc when done).',
        add_panel_debuff: 'Click inside the arena to place a 65u Debuff Panel ▼ (or drag directly from the left dock; Esc when done).',
        add_panel_type: 'Click inside the arena to place a 65u Hit Type Change Panel ⇄ (flips Pierce ↔ Reflect; Esc when done).',
        add_panel_invis: 'Click inside the arena to place an 80u Invis Panel ◐ (1× trigger toggles Enemy/Target visibility; Esc when done).',
        add_puw: 'Click near any wall to place a wall-mounted Power-Up Wall (or drag directly from the left dock; Esc when done).',
        add_vision_base: 'Click inside the arena to place an 80×80u Vision Base Cannon (or drag directly from the left dock; Esc when done).',
        add_tunnel: 'Click inside the arena to place an 80u Tele-Tunnel portal (auto-pairs by color; Esc when done).',
        add_detection_line: 'Click inside the arena to place a Detection Line (pass-through; drag endpoints to adjust length & angle; Esc when done).',
      };
      if (hints[tool]) this.setStatus(hints[tool], 'info');
      this.renderNow();
    }

    _dropKindAt(kind, u, v, stayInPlacementMode) {
      if (kind === 'target') {
        this.addTargetPin(u, v, !!stayInPlacementMode);
      } else if (kind === 'enemy') {
        this.addEnemyAt(u, v, !!stayInPlacementMode, 'enemy');
      } else if (kind === 'shield') {
        this.addEnemyAt(u, v, !!stayInPlacementMode, 'shield');
      } else if (kind === 'fan_shield') {
        this.addEnemyAt(u, v, !!stayInPlacementMode, 'fan_shield');
      } else if (kind === 'block') {
        this.addObstacleAt(u, v, 'block');
      } else if (kind === 'energy_container') {
        this.addObstacleAt(u, v, 'energy_container');
      } else if (kind === 'photon') {
        this.addPickupAt(u, v, 'photon');
      } else if (kind === 'mine') {
        this.addPickupAt(u, v, 'mine');
      } else if (kind === 'panel_buff' || kind === 'panel') {
        this.addPickupAt(u, v, 'panel_buff');
      } else if (kind === 'panel_debuff') {
        this.addPickupAt(u, v, 'panel_debuff');
      } else if (kind === 'panel_type') {
        this.addPickupAt(u, v, 'panel_type');
      } else if (kind === 'panel_invis') {
        this.addPickupAt(u, v, 'panel_invis');
      } else if (kind === 'puw') {
        this.addPuwAt(u, v);
      } else if (kind === 'vision_base') {
        this.addVisionBaseAt(u, v);
      } else if (kind === 'tunnel') {
        this.addTunnelAt(u, v);
      } else if (kind === 'detection_line') {
        this.addDetectionLineAt(u, v);
      } else if (kind === 'launcher_panel') {
        this.addLauncherPanelAt(u, v);
      } else if (kind === 'ally_orb') {
        this.addAllyAt(u, v);
      }
    }

    // --- V11.1 Stage Folders & Individual Battles Library (+ Portable JSON & GitHub Gist Cloud Sync) ---
    _syncStageLibBadge() {
      const nBattles = (this.stageLibrary && this.stageLibrary.stages ? this.stageLibrary.stages.length : 0);
      const nFolders = (this.stageLibrary && this.stageLibrary.folders ? this.stageLibrary.folders.length : 0);
      if (this.dom.stageLibCountBadge) this.dom.stageLibCountBadge.textContent = String(nBattles);
      if (this.dom.stageLibDrawerCount) {
        this.dom.stageLibDrawerCount.textContent =
          nFolders > 0
            ? `${nFolders} folder${nFolders === 1 ? '' : 's'} · ${nBattles} battle${nBattles === 1 ? '' : 's'}`
            : `${nBattles} battle${nBattles === 1 ? '' : 's'}`;
      }
    }

    openStageLibrary() {
      if (!this.dom.stageLibOverlay) return;
      this.isStageLibOpen = true;
      this.dom.stageLibOverlay.classList.remove('hidden');
      this.dom.stageLibOverlay.setAttribute('aria-hidden', 'false');
      if (this.dom.cloudTokenInput) this.dom.cloudTokenInput.value = this.cloudConfig.token || '';
      if (this.dom.cloudGistIdInput) this.dom.cloudGistIdInput.value = this.cloudConfig.gistId || '';
      const active = this._getActiveLoadedStage();
      // V15.3: Always auto-collapse all folders whenever entering the Saved Stages tab
      this.expandedFolderIds.clear();
      this.renamingFolderId = null;
      this.renamingStageId = null;
      this.creatingSubfolderParentId = null;
      this.movingFolderId = null;
      if (active && active.folderId) {
        this.selectedFolderId = active.folderId;
      }
      this._renderStageLibraryDOM();
      this._syncCloudStatusUI();
      if (this.dom.stageNameInput && !this.dom.stageNameInput.value.trim() && active) {
        this.dom.stageNameInput.value = active.name;
      }
    }

    closeStageLibrary() {
      if (!this.dom.stageLibOverlay) return;
      this.isStageLibOpen = false;
      this.renamingFolderId = null;
      this.renamingStageId = null;
      this.creatingSubfolderParentId = null;
      this.movingFolderId = null;
      this.dom.stageLibOverlay.classList.add('hidden');
      this.dom.stageLibOverlay.setAttribute('aria-hidden', 'true');
    }

    _getActiveLoadedStage() {
      if (!this.activeLoadedStageId || !this.stageLibrary) return null;
      return (this.stageLibrary.stages || []).find((s) => s.id === this.activeLoadedStageId) || null;
    }

    _getFolderById(folderId) {
      if (!folderId || !this.stageLibrary) return null;
      return (this.stageLibrary.folders || []).find((f) => f.id === folderId) || null;
    }

    createStageFolder(rawName, explicitParentId) {
      if (!StageLibrary) return null;
      const name = String(rawName || '').trim().slice(0, 64);
      if (!name) {
        this.setStatus('Enter a Stage Folder name first (e.g., "Star Tomb" or "Paranovia").', 'warning');
        return null;
      }
      let parentId =
        explicitParentId !== undefined
          ? explicitParentId || null
          : (this.dom.newFolderParentSelect ? this.dom.newFolderParentSelect.value : '') || null;
      if (parentId && !this._getFolderById(parentId)) parentId = null;

      // Deduplicate only within the SAME parent folder (allows e.g. "Boss" inside multiple quests!)
      const existing = (this.stageLibrary.folders || []).find(
        (f) => (f.parentId || null) === parentId && f.name.toLowerCase() === name.toLowerCase()
      );
      if (existing) {
        this.selectedFolderId = existing.id;
        StageLibrary.getFolderAncestorChain(this.stageLibrary.folders || [], existing.id).forEach((f) =>
          this.expandedFolderIds.add(f.id)
        );
        this.creatingSubfolderParentId = null;
        if (this.dom.newFolderRow) this.dom.newFolderRow.classList.add('hidden');
        if (this.dom.newFolderNameInput) this.dom.newFolderNameInput.value = '';
        this._renderStageLibraryDOM();
        this.setStatus(`Selected existing folder "${StageLibrary.getFolderPathName(this.stageLibrary.folders, existing.id)}".`, 'info');
        return existing;
      }
      const folder = StageLibrary.buildFolderEntry({ name, parentId });
      const nextFolders = [folder, ...(this.stageLibrary.folders || [])];
      const nextDelFolders = { ...(this.stageLibrary.deletedFolderIds || {}) };
      delete nextDelFolders[folder.id];
      const res = StageLibrary.saveLibrary({
        ...this.stageLibrary,
        folders: nextFolders,
        deletedFolderIds: nextDelFolders,
      });
      if (!res.ok) {
        this.setStatus(res.error || 'Could not create stage folder.', 'error');
        return null;
      }
      this.stageLibrary = res.library;
      this.selectedFolderId = folder.id;
      this.creatingSubfolderParentId = null;
      StageLibrary.getFolderAncestorChain(this.stageLibrary.folders || [], folder.id).forEach((f) =>
        this.expandedFolderIds.add(f.id)
      );
      if (this.dom.newFolderRow) this.dom.newFolderRow.classList.add('hidden');
      if (this.dom.newFolderNameInput) this.dom.newFolderNameInput.value = '';
      this._syncStageLibBadge();
      this._renderStageLibraryDOM();
      const fullPath = StageLibrary.getFolderPathName(this.stageLibrary.folders, folder.id);
      this.setStatus(`Created folder "${fullPath}".`, 'success');
      return folder;
    }

    renameStageFolder(folderId, rawName) {
      if (!StageLibrary) return false;
      const name = String(rawName || '').trim().slice(0, 64);
      if (!name) {
        this.setStatus('Folder name cannot be empty.', 'warning');
        return false;
      }
      const folders = (this.stageLibrary.folders || []).map((f) =>
        f.id === folderId ? { ...f, name, updatedAt: Date.now() } : f
      );
      const stages = (this.stageLibrary.stages || []).map((st) =>
        st.folderId === folderId ? { ...st, quest: name, updatedAt: Date.now() } : st
      );
      const res = StageLibrary.saveLibrary({
        ...this.stageLibrary,
        folders,
        stages,
      });
      if (!res.ok) {
        this.setStatus(res.error || 'Could not rename folder.', 'error');
        return false;
      }
      this.stageLibrary = res.library;
      this.renamingFolderId = null;
      this._renderStageLibraryDOM();
      this.setStatus(`Renamed Stage Folder to "${name}".`, 'success');
      return true;
    }

    moveStageFolder(folderId, targetParentId) {
      if (!StageLibrary) return false;
      const folder = this._getFolderById(folderId);
      const res = StageLibrary.moveFolderInLibrary(this.stageLibrary, folderId, targetParentId);
      if (!res.ok) {
        this.setStatus(res.error || 'Could not move folder.', 'warning');
        return false;
      }
      if (!res.changed) {
        this.movingFolderId = null;
        this._renderStageLibraryDOM();
        return true;
      }
      const saved = StageLibrary.saveLibrary(res.library);
      if (!saved.ok) {
        this.setStatus(saved.error || 'Could not move folder.', 'error');
        return false;
      }
      this.stageLibrary = saved.library;
      this.movingFolderId = null;
      if (targetParentId) {
        StageLibrary.getFolderAncestorChain(this.stageLibrary.folders || [], targetParentId).forEach((f) =>
          this.expandedFolderIds.add(f.id)
        );
      }
      this._syncStageLibBadge();
      this._renderStageLibraryDOM();
      const destLabel = targetParentId
        ? StageLibrary.getFolderPathName(this.stageLibrary.folders || [], targetParentId)
        : 'Root Level';
      this.setStatus(
        `Moved folder "${folder ? folder.name : 'Folder'}" into "${destLabel}".`,
        'success'
      );
      return true;
    }

    renameSavedStage(stageId, rawName) {
      if (!StageLibrary) return false;
      const name = String(rawName || '').trim().slice(0, 80);
      if (!name) {
        this.setStatus('Stage name cannot be empty.', 'warning');
        return false;
      }
      const stages = (this.stageLibrary.stages || []).map((st) =>
        st.id === stageId ? { ...st, name, updatedAt: Date.now() } : st
      );
      const res = StageLibrary.saveLibrary({
        ...this.stageLibrary,
        stages,
      });
      if (!res.ok) {
        this.setStatus(res.error || 'Could not rename stage.', 'error');
        return false;
      }
      this.stageLibrary = res.library;
      this.renamingStageId = null;
      if (this.activeLoadedStageId === stageId && this.dom.stageNameInput) {
        this.dom.stageNameInput.value = name;
      }
      this._renderStageLibraryDOM();
      this.setStatus(`Renamed stage to "${name}".`, 'success');
      return true;
    }

    deleteStageFolder(folderId) {
      if (!StageLibrary) return;
      const folder = this._getFolderById(folderId);
      if (!folder) return;
      const now = Date.now();
      const subtreeIds = new Set(StageLibrary.getFolderDescendantIds(this.stageLibrary.folders || [], folderId));
      const removedBattles = (this.stageLibrary.stages || []).filter((s) => s.folderId && subtreeIds.has(s.folderId));
      const nextFolders = (this.stageLibrary.folders || []).filter((f) => !subtreeIds.has(f.id));
      const nextStages = (this.stageLibrary.stages || []).filter((s) => !s.folderId || !subtreeIds.has(s.folderId));
      const nextDeletedIds = { ...(this.stageLibrary.deletedIds || {}) };
      for (let i = 0; i < removedBattles.length; i++) {
        nextDeletedIds[removedBattles[i].id] = now;
        if (this.activeLoadedStageId === removedBattles[i].id) this.activeLoadedStageId = null;
      }
      const nextDeletedFolders = { ...(this.stageLibrary.deletedFolderIds || {}) };
      subtreeIds.forEach((fid) => {
        nextDeletedFolders[fid] = now;
        this.expandedFolderIds.delete(fid);
      });
      const res = StageLibrary.saveLibrary({
        schemaVersion: StageLibrary.SCHEMA_VERSION,
        folders: nextFolders,
        stages: nextStages,
        deletedIds: nextDeletedIds,
        deletedFolderIds: nextDeletedFolders,
      });
      if (res.ok) {
        this.stageLibrary = res.library;
        if (subtreeIds.has(this.renamingFolderId)) this.renamingFolderId = null;
        if (subtreeIds.has(this.creatingSubfolderParentId)) this.creatingSubfolderParentId = null;
        if (subtreeIds.has(this.movingFolderId)) this.movingFolderId = null;
        if (subtreeIds.has(this.selectedFolderId)) {
          this.selectedFolderId = (this.stageLibrary.folders[0] && this.stageLibrary.folders[0].id) || '';
        }
        this._syncStageLibBadge();
        this._renderStageLibraryDOM();
        const subCount = Math.max(0, subtreeIds.size - 1);
        this.setStatus(
          `Deleted folder "${folder.name}"${subCount > 0 ? ` (+${subCount} subfolder${subCount === 1 ? '' : 's'})` : ''}${removedBattles.length > 0 ? ` and ${removedBattles.length} stage(s)` : ''}.`,
          'info'
        );
      }
    }

    _buildCurrentStageSnapshot() {
      const s = this.state;
      return {
        arenaNorm: { ...s.arenaNorm },
        ballNorm: { ...s.ballNorm },
        angleDeg: s.angleDeg,
        maxBounces: s.maxBounces,
        monsterType: s.monsterType,
        antiBlock: s.antiBlock,
        ssMode: !!s.ssMode,
        wallMode: s.wallMode || 'default',
        pcwStartLevel: s.pcwStartLevel || 1,
        scwStartSide: s.scwStartSide || 'left',
        targetPins: (s.targetPins || []).map((p) => ({ ...p })),
        enemies: (s.enemies || []).map((e) => ({ ...e })),
        obstacles: (s.obstacles || []).map((o) => ({ ...o })),
        pickups: (s.pickups || []).map((p) => ({ ...p })),
        puws: (s.puws || []).map((w) => ({ ...w })),
        visionBases: (s.visionBases || []).map((v) => ({ ...v })),
        tunnels: (s.tunnels || []).map((t) => ({ ...t })),
        detectionLines: (s.detectionLines || []).map((d) => ({ ...d })),
        allies: (s.allies || []).map((a) => ({ ...a })),
        launcherPanels: (s.launcherPanels || []).map((lp) => ({ ...lp })),
        launcherAngleMode: s.launcherAngleMode || 'flip180',
        routePlans: (s.routePlans || createDefaultRoutePlans()).map((rp) => ({
          ...rp,
          steps: (rp.steps || []).map((st) => ({ ...st, refs: Array.isArray(st.refs) ? [...st.refs] : [] })),
        })),
        activeRoutePlanId: s.activeRoutePlanId,
      };
    }

    saveCurrentStage(overwriteId, explicitFolderId) {
      if (!StageLibrary) return null;
      // If the user typed a new folder name in the inline box without clicking Create, create it automatically!
      if (
        !overwriteId &&
        explicitFolderId === undefined &&
        this.dom.newFolderRow &&
        !this.dom.newFolderRow.classList.contains('hidden') &&
        this.dom.newFolderNameInput &&
        this.dom.newFolderNameInput.value.trim()
      ) {
        this.createStageFolder(this.dom.newFolderNameInput.value.trim());
      }

      const existing = overwriteId
        ? (this.stageLibrary.stages || []).find((st) => st.id === overwriteId)
        : null;

      let targetFolderId =
        explicitFolderId !== undefined
          ? explicitFolderId || null
          : existing
            ? existing.folderId || null
            : (this.dom.stageFolderSelect ? this.dom.stageFolderSelect.value : this.selectedFolderId) || null;

      const folderObj = targetFolderId ? this._getFolderById(targetFolderId) : null;
      if (!folderObj) targetFolderId = null;

      const battlesInFolder = (this.stageLibrary.stages || []).filter((s) => (s.folderId || null) === targetFolderId);
      const rawName = this.dom.stageNameInput ? this.dom.stageNameInput.value.trim() : '';
      const defaultName = `Battle ${battlesInFolder.length + 1}`;
      const name = rawName || (existing ? existing.name : defaultName);
      const quest = folderObj ? folderObj.name : '';

      // V15.0: Save ONLY map objects (never screenshots) so loading overlays cleanly onto Live Screen Share
      const entry = StageLibrary.buildStageEntry({
        id: existing ? existing.id : undefined,
        name,
        quest,
        folderId: targetFolderId,
        snapshot: this._buildCurrentStageSnapshot(),
        existingCreatedAt: existing ? existing.createdAt : undefined,
      });

      const nextStages = [entry, ...(this.stageLibrary.stages || []).filter((s) => s.id !== entry.id)];
      const nextFolders = (this.stageLibrary.folders || []).map((f) =>
        f.id === targetFolderId ? { ...f, updatedAt: Date.now() } : f
      );
      const nextDeleted = { ...(this.stageLibrary.deletedIds || {}) };
      delete nextDeleted[entry.id];

      const res = StageLibrary.saveLibrary({
        schemaVersion: StageLibrary.SCHEMA_VERSION,
        folders: nextFolders,
        stages: nextStages,
        deletedIds: nextDeleted,
        deletedFolderIds: this.stageLibrary.deletedFolderIds || {},
      });
      if (!res.ok) {
        this.setStatus(res.error || 'Could not save stage.', 'error');
        return null;
      }
      this.stageLibrary = res.library;
      this.activeLoadedStageId = entry.id;
      if (targetFolderId) {
        this.selectedFolderId = targetFolderId;
        StageLibrary.getFolderAncestorChain(this.stageLibrary.folders || [], targetFolderId).forEach((f) =>
          this.expandedFolderIds.add(f.id)
        );
      }
      if (this.dom.stageNameInput) this.dom.stageNameInput.value = '';
      this._syncStageLibBadge();
      this._renderStageLibraryDOM();
      const pathStr = targetFolderId ? StageLibrary.getFolderPathName(this.stageLibrary.folders, targetFolderId) : '';
      const locLabel = pathStr ? ` in "${pathStr}"` : '';
      this.setStatus(
        existing
          ? `Updated "${entry.name}"${locLabel} (map objects only).`
          : `Saved "${entry.name}"${locLabel} (map objects only).`,
        'success'
      );
      return entry;
    }

    loadSavedStage(id) {
      const st = (this.stageLibrary.stages || []).find((item) => item.id === id);
      if (!st || !st.snapshot) return false;
      const snap = StageLibrary.sanitizeSnapshot(st.snapshot);
      const folderPath = st.folderId ? StageLibrary.getFolderPathName(this.stageLibrary.folders || [], st.folderId) : '';
      const displayLabel = folderPath ? `${folderPath} — ${st.name}` : st.name;

      // V15.0 Pure Object Overlay: NEVER stop live screen sharing or replace the current screenshot!
      // Keep user's active screen/image wall alignment when on Live Screen or custom screenshot (allow Auto-Walls anytime to re-align).
      const hasLiveOrCustomBackdrop = this.backdrop && this.backdrop.mode !== 'demo';
      if (!hasLiveOrCustomBackdrop) {
        this.state.arenaNorm = { ...snap.arenaNorm };
        this.state.wallsCalibrated = true;
      } else if (this.state.wallsCalibrated === false) {
        // Show overlaid objects immediately on the screen so the user can click Auto-Walls to snap them into alignment
        this.state.wallsCalibrated = true;
      }
      this.state.ballNorm = { ...snap.ballNorm };
      this.state.angleDeg = snap.angleDeg;
      this.state.maxBounces = snap.maxBounces;
      this.state.monsterType = snap.monsterType;
      this.state.antiBlock = snap.antiBlock;
      this.state.ssMode = !!snap.ssMode;
      this.state.wallMode = snap.wallMode || 'default';
      this.state.pcwStartLevel = snap.pcwStartLevel || 1;
      this.state.scwStartSide = snap.scwStartSide || 'left';
      this.state.targetPins = snap.targetPins.map((p) => ({ ...p }));
      this.state.selectedTargetPinId =
        this.state.targetPins.length > 0 ? this.state.targetPins[this.state.targetPins.length - 1].id : null;
      this.state.enemies = snap.enemies.map((e) => ({ ...e }));
      this.state.selectedEnemyId =
        this.state.enemies.length > 0 ? this.state.enemies[this.state.enemies.length - 1].id : null;
      this.state.obstacles = snap.obstacles.map((o) => ({ ...o }));
      this.state.selectedObstacleId =
        this.state.obstacles.length > 0 ? this.state.obstacles[this.state.obstacles.length - 1].id : null;
      this.state.pickups = snap.pickups.map((p) => ({ ...p }));
      this.state.selectedPickupId =
        this.state.pickups.length > 0 ? this.state.pickups[this.state.pickups.length - 1].id : null;
      this.state.puws = snap.puws.map((w) => ({ ...w }));
      this.state.selectedPuwId =
        this.state.puws.length > 0 ? this.state.puws[this.state.puws.length - 1].id : null;
      this.state.visionBases = (snap.visionBases || []).map((v) => ({ ...v }));
      this.state.selectedVisionBaseId =
        this.state.visionBases.length > 0 ? this.state.visionBases[this.state.visionBases.length - 1].id : null;
      if (this.state.visionBases.length === 0) {
        this.state.visionHiddenPaths = [];
        this.state.hoveredVisionPathView = null;
      }
      this.state.tunnels = (snap.tunnels || []).map((t) => ({ ...t }));
      this.state.selectedTunnelId =
        this.state.tunnels.length > 0 ? this.state.tunnels[this.state.tunnels.length - 1].id : null;
      this.state.detectionLines = (snap.detectionLines || []).map((d) => ({ ...d }));
      this.state.selectedDetectionLineId =
        this.state.detectionLines.length > 0 ? this.state.detectionLines[this.state.detectionLines.length - 1].id : null;
      this.state.allies = (snap.allies || []).map((a) => ({ ...a }));
      this.state.selectedAllyId =
        this.state.allies.length > 0 ? this.state.allies[this.state.allies.length - 1].id : null;
      this.state.launcherAngleMode = VALID_LAUNCHER_MODES.includes(snap.launcherAngleMode) ? snap.launcherAngleMode : 'flip180';
      this.state.launcherPanels = (snap.launcherPanels || []).map((lp) => ({ ...lp }));
      this.state.selectedLauncherPanelId =
        this.state.launcherPanels.length > 0 ? this.state.launcherPanels[this.state.launcherPanels.length - 1].id : null;

      const restoredPlans = (snap.routePlans || []).map((rp, idx) => ({
        id: typeof rp.id === 'string' && rp.id ? rp.id : `route_${idx}`,
        name: typeof rp.name === 'string' && rp.name ? rp.name : `Route ${String.fromCharCode(65 + idx)}`,
        steps: Array.isArray(rp.steps)
          ? rp.steps.filter((step) => step && VALID_STEP_TYPES.includes(step.type)).map(sanitizeRouteStep)
          : [],
      }));
      this.state.routePlans = restoredPlans.length > 0 ? restoredPlans : createDefaultRoutePlans();
      this.state.activeRoutePlanId =
        this.state.routePlans.some((p) => p.id === snap.activeRoutePlanId)
          ? snap.activeRoutePlanId
          : this.state.routePlans[0].id;
      this.state.solverRouteFilter = 'all';
      this.state.showTargetPopover = false;
      this.state.popoverTargetType = null;
      this.state.interactionTool = 'aim';
      this._planSolveCacheKey = '';
      this._planSolveCache = { byPlan: {}, all: [] };
      this._builderEnemyTicks = new Set();
      this._builderEnemyDefaulted = false;
      this._builderSandwichTicks = [];

      this.activeLoadedStageId = st.id;
      if (st.folderId) {
        this.selectedFolderId = st.folderId;
        StageLibrary.getFolderAncestorChain(this.stageLibrary.folders || [], st.folderId).forEach((f) =>
          this.expandedFolderIds.add(f.id)
        );
      }
      if (this.dom.stageNameInput) this.dom.stageNameInput.value = st.name;
      this._syncControlsFromState();
      savePersistedState(this.state);
      this.renderNow();
      this.closeStageLibrary();
      const overlayHint = hasLiveOrCustomBackdrop
        ? ' (live screen preserved — click Auto-Walls to re-align or Lock Ally)'
        : '';
      this.setStatus(
        `Overlaid "${displayLabel}" (${snap.monsterType.toUpperCase()} · ${snap.enemies.length}E/S, ${snap.targetPins.length}T)${overlayHint}.`,
        'success'
      );
      return true;
    }

    deleteSavedStage(id) {
      if (!StageLibrary) return;
      const target = (this.stageLibrary.stages || []).find((s) => s.id === id);
      if (!target) return;
      const nextStages = this.stageLibrary.stages.filter((s) => s.id !== id);
      const nextDeleted = { ...(this.stageLibrary.deletedIds || {}), [id]: Date.now() };
      const res = StageLibrary.saveLibrary({
        schemaVersion: StageLibrary.SCHEMA_VERSION,
        folders: this.stageLibrary.folders || [],
        stages: nextStages,
        deletedIds: nextDeleted,
        deletedFolderIds: this.stageLibrary.deletedFolderIds || {},
      });
      if (res.ok) {
        this.stageLibrary = res.library;
        if (this.activeLoadedStageId === id) this.activeLoadedStageId = null;
        this._syncStageLibBadge();
        this._renderStageLibraryDOM();
        this.setStatus(`Deleted battle "${target.name}".`, 'info');
      }
    }

    exportStageLibraryFile() {
      if (!StageLibrary) return;
      const hasAny = (this.stageLibrary.stages || []).length > 0 || (this.stageLibrary.folders || []).length > 0;
      if (!hasAny) {
        this.setStatus('Stage Library is empty — save at least one stage before exporting.', 'warning');
        return;
      }
      const json = StageLibrary.exportLibraryPayload(this.stageLibrary, { includeScreenshots: true });
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      a.href = url;
      a.download = `strikeline-stages-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.setStatus(
        `Exported ${(this.stageLibrary.folders || []).length} folder(s) & ${(this.stageLibrary.stages || []).length} battle(s) to ${a.download}.`,
        'success'
      );
    }

    importStageLibraryText(rawText, sourceLabel) {
      if (!StageLibrary) return false;
      const parsed = StageLibrary.parseImportPayload(rawText);
      if (!parsed.ok) {
        this.setStatus(parsed.error || 'Failed to import stages.', 'error');
        return false;
      }
      const merged = StageLibrary.mergeLibraries(this.stageLibrary, parsed.library, { respectTombstones: false });
      const res = StageLibrary.saveLibrary(merged);
      if (!res.ok) {
        this.setStatus(res.error || 'Failed to save imported stages.', 'error');
        return false;
      }
      this.stageLibrary = res.library;
      (parsed.library.folders || []).forEach((f) => this.expandedFolderIds.add(f.id));
      this._syncStageLibBadge();
      this._renderStageLibraryDOM();
      this.setStatus(
        `Imported ${(parsed.library.folders || []).length} folder(s) & ${parsed.library.stages.length} battle(s) from ${sourceLabel || 'JSON'}.`,
        'success'
      );
      return true;
    }

    async copyFolderBackupToClipboard(folderId) {
      if (!StageLibrary) return;
      const folder = this._getFolderById(folderId);
      if (!folder) return;
      const json = StageLibrary.exportFolderPayload(this.stageLibrary, folderId, true);
      if (!json) return;
      try {
        await navigator.clipboard.writeText(json);
        this.setStatus(`Copied Stage Folder "${folder.name}" JSON to clipboard.`, 'success');
      } catch (_) {
        this.setStatus('Clipboard write blocked by browser — use "Export .json" instead.', 'warning');
      }
    }

    async copyStageBackupToClipboard(singleStageId) {
      if (!StageLibrary) return;
      let json = '';
      let label = 'library';
      if (singleStageId) {
        const st = (this.stageLibrary.stages || []).find((s) => s.id === singleStageId);
        if (!st) return;
        const folderChain = st.folderId ? StageLibrary.getFolderAncestorChain(this.stageLibrary.folders || [], st.folderId) : [];
        json = StageLibrary.exportSingleStagePayload(st, false, folderChain);
        label = `"${st.name}"`;
      } else {
        if ((this.stageLibrary.stages || []).length === 0 && (this.stageLibrary.folders || []).length === 0) {
          this.setStatus('Stage Library is empty.', 'warning');
          return;
        }
        json = StageLibrary.exportLibraryPayload(this.stageLibrary);
        label = `${(this.stageLibrary.folders || []).length} folder(s) / ${(this.stageLibrary.stages || []).length} stage(s)`;
      }
      try {
        await navigator.clipboard.writeText(json);
        this.setStatus(`Copied ${label} JSON to clipboard — paste on your other PC via "Paste".`, 'success');
      } catch (_) {
        this.setStatus('Clipboard write blocked by browser — use "Export .json" instead.', 'warning');
      }
    }

    async pasteStageBackupFromClipboard() {
      try {
        const text = await navigator.clipboard.readText();
        if (!text || !text.trim()) {
          this.setStatus('Clipboard is empty. Copy a StrikeLine stage JSON first.', 'warning');
          return;
        }
        this.importStageLibraryText(text, 'clipboard');
      } catch (_) {
        this.setStatus('Clipboard read blocked by browser — use "Import .json" file picker instead.', 'warning');
      }
    }

    _syncCloudStatusUI(message, stateClass) {
      const cfg = this.cloudConfig || {};
      const connected = !!(cfg.token && cfg.gistId);
      if (this.dom.cloudSyncBadge) {
        this.dom.cloudSyncBadge.textContent = connected ? 'Connected' : cfg.token ? 'Ready' : 'Off';
        this.dom.cloudSyncBadge.classList.toggle('connected', connected);
      }
      if (this.dom.cloudSyncStatus) {
        if (message) {
          this.dom.cloudSyncStatus.textContent = message;
          this.dom.cloudSyncStatus.className = 'cloud-sync-status' + (stateClass ? ' ' + stateClass : '');
        } else if (cfg.lastSyncAt) {
          const dt = new Date(cfg.lastSyncAt);
          this.dom.cloudSyncStatus.textContent = `Last synced: ${dt.toLocaleTimeString()} · Gist ${cfg.gistId.slice(0, 10)}…`;
          this.dom.cloudSyncStatus.className = 'cloud-sync-status ok';
        } else {
          this.dom.cloudSyncStatus.textContent = connected
            ? `Ready · Gist ${cfg.gistId.slice(0, 10)}…`
            : 'Not configured yet.';
          this.dom.cloudSyncStatus.className = 'cloud-sync-status';
        }
      }
    }

    async runCloudSync(mode) {
      if (!StageLibrary) return;
      const token = this.dom.cloudTokenInput ? this.dom.cloudTokenInput.value.trim() : this.cloudConfig.token;
      const gistId = this.dom.cloudGistIdInput ? this.dom.cloudGistIdInput.value.trim() : this.cloudConfig.gistId;
      this.cloudConfig = StageLibrary.saveCloudConfig({ token, gistId, lastSyncAt: this.cloudConfig.lastSyncAt });
      this._syncCloudStatusUI(mode === 'pull' ? 'Pulling from GitHub Gist...' : 'Syncing with GitHub Gist...', '');

      const res = await StageLibrary.syncGitHubGist({
        token,
        gistId,
        localLib: this.stageLibrary,
        mode,
        includeScreenshots: true,
      });

      if (!res.ok) {
        this._syncCloudStatusUI(res.error || 'Cloud sync failed.', 'err');
        this.setStatus(res.error || 'Cloud sync failed.', 'error');
        return;
      }

      const saveRes = StageLibrary.saveLibrary(res.library);
      if (saveRes.ok) {
        this.stageLibrary = saveRes.library;
        (this.stageLibrary.folders || []).slice(0, 3).forEach((f) => this.expandedFolderIds.add(f.id));
      }
      this.cloudConfig = { token, gistId: res.gistId, lastSyncAt: res.syncedAt };
      if (this.dom.cloudGistIdInput) this.dom.cloudGistIdInput.value = res.gistId;
      this._syncStageLibBadge();
      this._renderStageLibraryDOM();
      const fCnt = (this.stageLibrary.folders || []).length;
      const msg = `Synced ${fCnt} folder(s) · ${res.stageCount} battle(s) · Gist ID: ${res.gistId}`;
      this._syncCloudStatusUI(msg, 'ok');
      this.setStatus(`Cloud Sync complete (${fCnt} folder(s), ${res.stageCount} battle(s)). Save Gist ID "${res.gistId}" for your Mac!`, 'success');
    }

    _escapeHtml(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    _renderBattleCardHtml(st) {
      const sm = st.summary || StageLibrary.computeSummary(st.snapshot);
      const isAct = st.id === this.activeLoadedStageId;
      const isRef = sm.monsterType === 'reflect';
      const isRenaming = this.renamingStageId === st.id;
      const parts = [];
      if (sm.enemies > 0) parts.push(`${sm.enemies}E`);
      if (sm.shields > 0) parts.push(`${sm.shields}S`);
      if (sm.fanShields > 0) parts.push(`${sm.fanShields}F`);
      if (sm.targets > 0) parts.push(`${sm.targets}T`);
      if (sm.ecs > 0) parts.push(`${sm.ecs}EC`);
      if (sm.blocks > 0) parts.push(`${sm.blocks}BLK`);
      if (sm.photons > 0) parts.push(`${sm.photons}✨`);
      if (sm.mines > 0) parts.push(`${sm.mines}💣`);
      if (sm.buffPanels > 0) parts.push(`${sm.buffPanels}▲`);
      if (sm.debuffPanels > 0) parts.push(`${sm.debuffPanels}▼`);
      if (sm.typePanels > 0) parts.push(`${sm.typePanels}⇄`);
      if (sm.invisPanels > 0) parts.push(`${sm.invisPanels}◐`);
      if (sm.puws > 0) parts.push(`${sm.puws}PUW`);
      if (sm.visionBases > 0) parts.push(`${sm.visionBases}VC`);
      if (sm.tunnels > 0) parts.push(`${sm.tunnels}TN`);
      if (sm.detectionLines > 0) parts.push(`${sm.detectionLines}DL`);
      if (sm.routeSteps > 0) parts.push(`${sm.routeSteps}stp`);
      const statsText = parts.length > 0 ? parts.join(' · ') : 'Empty board';
      const dateStr = new Date(st.updatedAt).toLocaleDateString();
      const thumbHtml = `<span>${isRef ? 'REF' : 'PRC'}</span>`;
      const renameRowHtml = isRenaming
        ? `<div class="stage-battle-rename-row">` +
          `<input type="text" class="stage-input" data-stage-rename-input="${this._escapeHtml(st.id)}" value="${this._escapeHtml(st.name)}" maxlength="80" />` +
          `<button type="button" class="btn-xs stage-btn-save" data-stage-rename-save="${this._escapeHtml(st.id)}">Save</button>` +
          `<button type="button" class="btn-xs" data-stage-rename-cancel="1">Cancel</button>` +
          `</div>`
        : '';
      const wmTag =
        sm.wallMode === 'power_change'
          ? '<span class="stage-wall-pill wm-pcw">PCW</span>'
          : sm.wallMode === 'hit_charge'
            ? '<span class="stage-wall-pill wm-hcw">HCW</span>'
            : sm.wallMode === 'slip_change'
              ? '<span class="stage-wall-pill wm-scw">SCW</span>'
              : '';
      return (
        `<div class="stage-card${isAct ? ' active' : ''}" data-stage-card="${this._escapeHtml(st.id)}">` +
        `<div class="stage-thumb stage-thumb-badge">${thumbHtml}</div>` +
        `<div class="stage-card-body">` +
        `<div class="stage-card-top">` +
        `<span class="stage-card-name" title="${this._escapeHtml(st.name)}">${this._escapeHtml(st.name)}</span>` +
        wmTag +
        `<span class="stage-type-pill ${isRef ? 'reflect' : 'pierce'}">${isRef ? 'Reflect' : 'Pierce'}</span>` +
        `</div>` +
        `<div class="stage-card-meta"><span>${statsText}</span><span>· ${dateStr}</span></div>` +
        renameRowHtml +
        `<div class="stage-card-actions">` +
        `<button type="button" class="btn-xs btn-load" data-stage-load="${this._escapeHtml(st.id)}" title="Overlay map objects onto current screen without stopping Live Screen">Load</button>` +
        `<button type="button" class="btn-xs" data-stage-overwrite="${this._escapeHtml(st.id)}" title="Overwrite this stage with current board">Update</button>` +
        `<button type="button" class="btn-xs" data-stage-rename="${this._escapeHtml(st.id)}" title="Rename this stage">✎</button>` +
        `<button type="button" class="btn-xs" data-stage-copy="${this._escapeHtml(st.id)}" title="Copy this stage JSON to clipboard">Copy</button>` +
        `<button type="button" class="btn-xs btn-del" data-stage-del="${this._escapeHtml(st.id)}" title="Delete stage">×</button>` +
        `</div>` +
        `</div>` +
        `</div>`
      );
    }

    _renderStageLibraryDOM() {
      if (!this.dom.stageLibList) return;
      const folders = (this.stageLibrary && this.stageLibrary.folders) || [];
      const stages = (this.stageLibrary && this.stageLibrary.stages) || [];
      const treeList = StageLibrary.buildFolderTreeList(folders);
      this._syncStageLibBadge();

      // Sync target Stage Folder dropdown & New Folder Parent dropdown with depth-indented nested tree
      const treeSig = treeList.map((it) => `${it.folder.id}:${it.depth}:${it.folder.name}`).join('|');
      const treeOptionsHtml = treeList
        .map((it) => {
          const indent = it.depth > 0 ? `${'\u00A0\u00A0'.repeat(it.depth)}↳ ` : '';
          return `<option value="${this._escapeHtml(it.folder.id)}">${indent}📁 ${this._escapeHtml(it.folder.name)}</option>`;
        })
        .join('');

      if (this.dom.stageFolderSelect) {
        if (this.selectedFolderId && !folders.some((f) => f.id === this.selectedFolderId)) {
          this.selectedFolderId = (folders[0] && folders[0].id) || '';
        }
        if (this.dom.stageFolderSelect.dataset.sig !== treeSig) {
          this.dom.stageFolderSelect.dataset.sig = treeSig;
          this.dom.stageFolderSelect.innerHTML = treeOptionsHtml + '<option value="">— Unfiled —</option>';
        }
        this.dom.stageFolderSelect.value = this.selectedFolderId || '';
      }

      if (this.dom.newFolderParentSelect) {
        const prevParent = this.dom.newFolderParentSelect.value || '';
        if (this.dom.newFolderParentSelect.dataset.sig !== treeSig) {
          this.dom.newFolderParentSelect.dataset.sig = treeSig;
          this.dom.newFolderParentSelect.innerHTML = '<option value="">— Root Level —</option>' + treeOptionsHtml;
          if (prevParent && folders.some((f) => f.id === prevParent)) {
            this.dom.newFolderParentSelect.value = prevParent;
          }
        }
      }

      // Update active stage banner & "Update" button
      const active = this._getActiveLoadedStage();
      const activePath = active && active.folderId ? StageLibrary.getFolderPathName(folders, active.folderId) : '';
      if (this.dom.btnUpdateStageActive) {
        this.dom.btnUpdateStageActive.classList.toggle('hidden', !active);
        if (active) {
          this.dom.btnUpdateStageActive.textContent = '↻ Update';
          this.dom.btnUpdateStageActive.title = `Overwrite "${active.name}" with current board`;
        }
      }
      if (this.dom.stageLibActiveNote) {
        this.dom.stageLibActiveNote.classList.toggle('hidden', !active);
        if (active) {
          const pathTxt = activePath ? `${activePath} / ${active.name}` : active.name;
          this.dom.stageLibActiveNote.textContent = `Active stage: ${pathTxt} — click "↻ Update" to overwrite or "+ Save Stage" for a new one.`;
        }
      }

      // Sync Folder filter dropdown
      if (this.dom.stageQuestFilter) {
        const prev = this.dom.stageQuestFilter.value || 'all';
        const hasUnfiled = stages.some((s) => !s.folderId);
        const fSig = treeSig + `|u:${hasUnfiled ? 1 : 0}`;
        if (this.dom.stageQuestFilter.dataset.sig !== fSig) {
          this.dom.stageQuestFilter.dataset.sig = fSig;
          this.dom.stageQuestFilter.innerHTML =
            '<option value="all">All Folders</option>' +
            treeList
              .map((it) => {
                const indent = it.depth > 0 ? `${'\u00A0\u00A0'.repeat(it.depth)}↳ ` : '';
                return `<option value="${this._escapeHtml(it.folder.id)}">${indent}${this._escapeHtml(it.folder.name)}</option>`;
              })
              .join('') +
            (hasUnfiled ? '<option value="__unfiled__">Unfiled</option>' : '');
          const validVals = new Set(['all', ...folders.map((f) => f.id), ...(hasUnfiled ? ['__unfiled__'] : [])]);
          this.dom.stageQuestFilter.value = validVals.has(prev) ? prev : 'all';
        }
      }

      const query = (this.dom.stageSearchInput ? this.dom.stageSearchInput.value : '').trim().toLowerCase();
      const folderFilter = this.dom.stageQuestFilter ? this.dom.stageQuestFilter.value : 'all';

      if (folders.length === 0 && stages.length === 0) {
        this.dom.stageLibList.innerHTML =
          '<p class="routes-empty" style="margin: 8px 0;">No stage folders yet. Click <strong>+ New Folder</strong> to create a folder (you can also nest subfolders inside folders with <strong>+ Sub</strong>), then save stages inside.</p>';
        return;
      }

      // Pre-index child folders & battles for recursive tree rendering
      const validIds = new Set(folders.map((f) => f.id));
      const childrenMap = new Map();
      for (let i = 0; i < folders.length; i++) {
        const f = folders[i];
        const pid = f.parentId && validIds.has(f.parentId) && f.parentId !== f.id ? f.parentId : '__root__';
        if (!childrenMap.has(pid)) childrenMap.set(pid, []);
        childrenMap.get(pid).push(f);
      }
      childrenMap.forEach((arr) =>
        arr.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
      );

      const allowedSubtree =
        folderFilter !== 'all' && folderFilter !== '__unfiled__'
          ? new Set(StageLibrary.getFolderDescendantIds(folders, folderFilter))
          : null;

      const renderFolderNode = (f, depth, ancestorMatched) => {
        const subIds = StageLibrary.getFolderDescendantIds(folders, f.id);
        const subIdSet = new Set(subIds);
        const ownBattles = stages.filter((st) => st.folderId === f.id).sort(StageLibrary.compareBattleNames);
        const totalSubtreeBattles = stages.filter((st) => st.folderId && subIdSet.has(st.folderId)).length;
        const childFolders = childrenMap.get(f.id) || [];

        const nameMatches = !query || ancestorMatched || f.name.toLowerCase().includes(query);
        const visibleOwnBattles = query && !nameMatches
          ? ownBattles.filter((st) => st.name.toLowerCase().includes(query))
          : ownBattles;

        const childHtmlList = [];
        for (let ci = 0; ci < childFolders.length; ci++) {
          const chHtml = renderFolderNode(childFolders[ci], depth + 1, nameMatches);
          if (chHtml) childHtmlList.push(chHtml);
        }

        if (query && !nameMatches && visibleOwnBattles.length === 0 && childHtmlList.length === 0) {
          return '';
        }

        const isOpen =
          !!query ||
          this.expandedFolderIds.has(f.id) ||
          this.renamingFolderId === f.id ||
          this.creatingSubfolderParentId === f.id;
        const hasActive = stages.some((b) => b.id === this.activeLoadedStageId && b.folderId && subIdSet.has(b.folderId));
        const isRenaming = this.renamingFolderId === f.id;
        const isCreatingSub = this.creatingSubfolderParentId === f.id;
        const isMoving = this.movingFolderId === f.id;

        const renameHtml = isRenaming
          ? `<div class="stage-folder-rename-row">` +
            `<input type="text" class="stage-input" data-folder-rename-input="${this._escapeHtml(f.id)}" value="${this._escapeHtml(f.name)}" maxlength="64" />` +
            `<button type="button" class="btn-xs stage-btn-save" data-folder-rename-save="${this._escapeHtml(f.id)}">Save</button>` +
            `<button type="button" class="btn-xs" data-folder-rename-cancel="1">Cancel</button>` +
            `</div>`
          : '';

        const moveTargets = isMoving ? StageLibrary.getValidMoveTargets(folders, f.id) : [];
        const moveHtml = isMoving
          ? `<div class="stage-folder-move-row">` +
            `<select class="stage-input stage-folder-move-select" data-folder-move-select="${this._escapeHtml(f.id)}">` +
            `<option value=""${!f.parentId ? ' selected' : ''}>— Root Level —</option>` +
            moveTargets
              .map((it) => {
                const indent = it.depth > 0 ? `${'\u00A0\u00A0'.repeat(it.depth)}↳ ` : '';
                const sel = f.parentId === it.folder.id ? ' selected' : '';
                return `<option value="${this._escapeHtml(it.folder.id)}"${sel}>${indent}${this._escapeHtml(it.folder.name)}</option>`;
              })
              .join('') +
            `</select>` +
            `<button type="button" class="btn-xs stage-btn-save" data-folder-move-save="${this._escapeHtml(f.id)}">Move</button>` +
            `<button type="button" class="btn-xs" data-folder-move-cancel="1">Cancel</button>` +
            `</div>`
          : '';

        const subCreateHtml = isCreatingSub
          ? `<div class="stage-folder-subcreate-row">` +
            `<input type="text" class="stage-input" data-folder-sub-input="${this._escapeHtml(f.id)}" placeholder="New subfolder inside ${this._escapeHtml(f.name)}..." maxlength="64" />` +
            `<button type="button" class="btn-xs stage-btn-save" data-folder-sub-save="${this._escapeHtml(f.id)}">Create</button>` +
            `<button type="button" class="btn-xs" data-folder-sub-cancel="1">Cancel</button>` +
            `</div>`
          : '';

        const bodyHtml = isOpen
          ? `<div class="stage-folder-body">` +
            childHtmlList.join('') +
            (visibleOwnBattles.length > 0
              ? visibleOwnBattles.map((st) => this._renderBattleCardHtml(st)).join('')
              : childHtmlList.length === 0
                ? `<p class="stage-folder-empty">Empty folder — click <strong>+ Sub</strong> to nest a subfolder or <strong>+ Stage</strong> to save here.</p>`
                : '') +
            `</div>`
          : '';

        const countTag =
          childFolders.length > 0 ? `${childFolders.length}F·${totalSubtreeBattles}B` : `${totalSubtreeBattles}B`;

        return (
          `<div class="stage-folder-card${depth > 0 ? ' stage-folder-nested' : ''}${hasActive ? ' has-active' : ''}" data-folder-card="${this._escapeHtml(f.id)}">` +
          `<div class="stage-folder-header" data-folder-toggle="${this._escapeHtml(f.id)}">` +
          `<div class="stage-folder-left">` +
          `<span class="stage-folder-chevron">${isOpen ? '▾' : '▸'}</span>` +
          `<span class="stage-folder-icon">📁</span>` +
          `<span class="stage-folder-name" title="${this._escapeHtml(f.name)}">${this._escapeHtml(f.name)}</span>` +
          `<span class="stage-folder-count">${countTag}</span>` +
          `</div>` +
          `<div class="stage-folder-actions">` +
          `<button type="button" class="btn-xs" data-folder-add-sub="${this._escapeHtml(f.id)}" title="Create a nested subfolder inside ${this._escapeHtml(f.name)}">+ Sub</button>` +
          `<button type="button" class="btn-xs stage-btn-save" data-folder-save-here="${this._escapeHtml(f.id)}" title="Save current board inside ${this._escapeHtml(f.name)}">+ Stage</button>` +
          `<button type="button" class="btn-xs" data-folder-rename="${this._escapeHtml(f.id)}" title="Rename folder">✎</button>` +
          `<button type="button" class="btn-xs" data-folder-move="${this._escapeHtml(f.id)}" title="Move folder into another folder or root level">Move</button>` +
          `<button type="button" class="btn-xs" data-folder-copy="${this._escapeHtml(f.id)}" title="Copy folder (with subfolders &amp; stages) JSON">Copy</button>` +
          `<button type="button" class="btn-xs btn-del" data-folder-del="${this._escapeHtml(f.id)}" title="Delete folder, subfolders &amp; stages">×</button>` +
          `</div>` +
          `</div>` +
          renameHtml +
          moveHtml +
          subCreateHtml +
          bodyHtml +
          `</div>`
        );
      };

      const sectionsHtml = [];
      if (folderFilter === 'all') {
        const rootFolders = childrenMap.get('__root__') || [];
        for (let i = 0; i < rootFolders.length; i++) {
          const html = renderFolderNode(rootFolders[i], 0, false);
          if (html) sectionsHtml.push(html);
        }
      } else if (allowedSubtree) {
        const targetRoot = folders.find((f) => f.id === folderFilter);
        if (targetRoot) {
          const html = renderFolderNode(targetRoot, 0, false);
          if (html) sectionsHtml.push(html);
        }
      }

      // Render Unfiled battles section if any exist and match filter
      const unfiledAll = stages.filter((st) => !st.folderId).sort(StageLibrary.compareBattleNames);
      if (unfiledAll.length > 0 && (folderFilter === 'all' || folderFilter === '__unfiled__')) {
        const visibleUnfiled = query
          ? unfiledAll.filter((st) => st.name.toLowerCase().includes(query))
          : unfiledAll;
        if (visibleUnfiled.length > 0) {
          const isOpen = !!query || this.expandedFolderIds.has('__unfiled__') || folders.length === 0;
          sectionsHtml.push(
            `<div class="stage-folder-card" data-folder-card="__unfiled__">` +
            `<div class="stage-folder-header" data-folder-toggle="__unfiled__">` +
            `<div class="stage-folder-left">` +
            `<span class="stage-folder-chevron">${isOpen ? '▾' : '▸'}</span>` +
            `<span class="stage-folder-icon">🗂️</span>` +
            `<span class="stage-folder-name">Unfiled Stages</span>` +
            `<span class="stage-folder-count">${unfiledAll.length}B</span>` +
            `</div>` +
            `</div>` +
            (isOpen
              ? `<div class="stage-folder-body">${visibleUnfiled.map((st) => this._renderBattleCardHtml(st)).join('')}</div>`
              : '') +
            `</div>`
          );
        }
      }

      if (sectionsHtml.length === 0) {
        this.dom.stageLibList.innerHTML =
          '<p class="routes-empty" style="margin: 8px 0;">No stage folders or stages match your filter.</p>';
        return;
      }
      this.dom.stageLibList.innerHTML = sectionsHtml.join('');
    }

    _bindStageLibraryUI() {
      if (this.dom.btnStageLibrary) {
        this.dom.btnStageLibrary.addEventListener('click', () => {
          if (this.isStageLibOpen) this.closeStageLibrary();
          else this.openStageLibrary();
        });
      }
      if (this.dom.btnCloseStageLib) {
        this.dom.btnCloseStageLib.addEventListener('click', () => this.closeStageLibrary());
      }
      if (this.dom.stageLibOverlay) {
        this.dom.stageLibOverlay.addEventListener('click', (e) => {
          if (e.target === this.dom.stageLibOverlay) this.closeStageLibrary();
        });
      }
      if (this.dom.stageFolderSelect) {
        this.dom.stageFolderSelect.addEventListener('change', () => {
          this.selectedFolderId = this.dom.stageFolderSelect.value || '';
          if (this.selectedFolderId) this.expandedFolderIds.add(this.selectedFolderId);
        });
      }
      if (this.dom.btnToggleNewFolder && this.dom.newFolderRow) {
        this.dom.btnToggleNewFolder.addEventListener('click', () => {
          const willShow = this.dom.newFolderRow.classList.contains('hidden');
          this.dom.newFolderRow.classList.toggle('hidden', !willShow);
          if (willShow && this.dom.newFolderNameInput) {
            this.dom.newFolderNameInput.focus();
          }
        });
      }
      if (this.dom.btnCreateFolderConfirm) {
        this.dom.btnCreateFolderConfirm.addEventListener('click', () => {
          this.createStageFolder(this.dom.newFolderNameInput ? this.dom.newFolderNameInput.value : '');
        });
      }
      if (this.dom.btnCreateFolderCancel && this.dom.newFolderRow) {
        this.dom.btnCreateFolderCancel.addEventListener('click', () => {
          this.dom.newFolderRow.classList.add('hidden');
          if (this.dom.newFolderNameInput) this.dom.newFolderNameInput.value = '';
        });
      }
      if (this.dom.newFolderNameInput) {
        this.dom.newFolderNameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            this.createStageFolder(this.dom.newFolderNameInput.value);
          }
        });
      }
      if (this.dom.btnSaveStageNew) {
        this.dom.btnSaveStageNew.addEventListener('click', () => this.saveCurrentStage(null));
      }
      if (this.dom.btnUpdateStageActive) {
        this.dom.btnUpdateStageActive.addEventListener('click', () => {
          if (this.activeLoadedStageId) this.saveCurrentStage(this.activeLoadedStageId);
        });
      }
      if (this.dom.stageNameInput) {
        this.dom.stageNameInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            this.saveCurrentStage(null);
          }
        });
      }
      if (this.dom.stageSearchInput) {
        this.dom.stageSearchInput.addEventListener('input', () => this._renderStageLibraryDOM());
      }
      if (this.dom.stageQuestFilter) {
        this.dom.stageQuestFilter.addEventListener('change', () => this._renderStageLibraryDOM());
      }
      if (this.dom.stageLibList) {
        this.dom.stageLibList.addEventListener('click', (e) => {
          // Folder action buttons (check before header toggle!)
          const addSub = e.target.closest('[data-folder-add-sub]');
          if (addSub) {
            e.stopPropagation();
            const fid = addSub.dataset.folderAddSub;
            this.creatingSubfolderParentId = this.creatingSubfolderParentId === fid ? null : fid;
            this.renamingFolderId = null;
            this.expandedFolderIds.add(fid);
            this._renderStageLibraryDOM();
            const inp = this.dom.stageLibList.querySelector(`[data-folder-sub-input="${fid}"]`);
            if (inp) inp.focus();
            return;
          }
          const subSave = e.target.closest('[data-folder-sub-save]');
          if (subSave) {
            e.stopPropagation();
            const pid = subSave.dataset.folderSubSave;
            const inp = this.dom.stageLibList.querySelector(`[data-folder-sub-input="${pid}"]`);
            this.createStageFolder(inp ? inp.value : '', pid);
            return;
          }
          const subCancel = e.target.closest('[data-folder-sub-cancel]');
          if (subCancel) {
            e.stopPropagation();
            this.creatingSubfolderParentId = null;
            this._renderStageLibraryDOM();
            return;
          }
          const saveHere = e.target.closest('[data-folder-save-here]');
          if (saveHere) {
            e.stopPropagation();
            this.saveCurrentStage(null, saveHere.dataset.folderSaveHere);
            return;
          }
          const renBtn = e.target.closest('[data-folder-rename]');
          if (renBtn) {
            e.stopPropagation();
            const fid = renBtn.dataset.folderRename;
            this.renamingFolderId = this.renamingFolderId === fid ? null : fid;
            this.creatingSubfolderParentId = null;
            this.movingFolderId = null;
            this._renderStageLibraryDOM();
            const inp = this.dom.stageLibList.querySelector(`[data-folder-rename-input="${fid}"]`);
            if (inp) { inp.focus(); inp.select(); }
            return;
          }
          const moveBtn = e.target.closest('[data-folder-move]');
          if (moveBtn) {
            e.stopPropagation();
            const fid = moveBtn.dataset.folderMove;
            this.movingFolderId = this.movingFolderId === fid ? null : fid;
            this.renamingFolderId = null;
            this.creatingSubfolderParentId = null;
            this._renderStageLibraryDOM();
            const sel = this.dom.stageLibList.querySelector(`[data-folder-move-select="${fid}"]`);
            if (sel) sel.focus();
            return;
          }
          const moveSave = e.target.closest('[data-folder-move-save]');
          if (moveSave) {
            e.stopPropagation();
            const fid = moveSave.dataset.folderMoveSave;
            const sel = this.dom.stageLibList.querySelector(`[data-folder-move-select="${fid}"]`);
            this.moveStageFolder(fid, sel && sel.value ? sel.value : null);
            return;
          }
          const moveCancel = e.target.closest('[data-folder-move-cancel]');
          if (moveCancel) {
            e.stopPropagation();
            this.movingFolderId = null;
            this._renderStageLibraryDOM();
            return;
          }
          const renSave = e.target.closest('[data-folder-rename-save]');
          if (renSave) {
            e.stopPropagation();
            const fid = renSave.dataset.folderRenameSave;
            const inp = this.dom.stageLibList.querySelector(`[data-folder-rename-input="${fid}"]`);
            this.renameStageFolder(fid, inp ? inp.value : '');
            return;
          }
          const renCancel = e.target.closest('[data-folder-rename-cancel]');
          if (renCancel) {
            e.stopPropagation();
            this.renamingFolderId = null;
            this._renderStageLibraryDOM();
            return;
          }
          const fCopy = e.target.closest('[data-folder-copy]');
          if (fCopy) {
            e.stopPropagation();
            this.copyFolderBackupToClipboard(fCopy.dataset.folderCopy);
            return;
          }
          const fDel = e.target.closest('[data-folder-del]');
          if (fDel) {
            e.stopPropagation();
            this.deleteStageFolder(fDel.dataset.folderDel);
            return;
          }
          const fToggle = e.target.closest('[data-folder-toggle]');
          if (fToggle) {
            const fid = fToggle.dataset.folderToggle;
            if (this.expandedFolderIds.has(fid)) this.expandedFolderIds.delete(fid);
            else this.expandedFolderIds.add(fid);
            if (fid !== '__unfiled__') this.selectedFolderId = fid;
            this._renderStageLibraryDOM();
            return;
          }

          // Battle / Stage card actions
          const loadBtn = e.target.closest('[data-stage-load]');
          if (loadBtn) {
            this.loadSavedStage(loadBtn.dataset.stageLoad);
            return;
          }
          const owBtn = e.target.closest('[data-stage-overwrite]');
          if (owBtn) {
            this.saveCurrentStage(owBtn.dataset.stageOverwrite);
            return;
          }
          const stRenBtn = e.target.closest('[data-stage-rename]');
          if (stRenBtn) {
            const sid = stRenBtn.dataset.stageRename;
            this.renamingStageId = this.renamingStageId === sid ? null : sid;
            this._renderStageLibraryDOM();
            const inp = this.dom.stageLibList.querySelector(`[data-stage-rename-input="${sid}"]`);
            if (inp) { inp.focus(); inp.select(); }
            return;
          }
          const stRenSave = e.target.closest('[data-stage-rename-save]');
          if (stRenSave) {
            const sid = stRenSave.dataset.stageRenameSave;
            const inp = this.dom.stageLibList.querySelector(`[data-stage-rename-input="${sid}"]`);
            this.renameSavedStage(sid, inp ? inp.value : '');
            return;
          }
          const stRenCancel = e.target.closest('[data-stage-rename-cancel]');
          if (stRenCancel) {
            this.renamingStageId = null;
            this._renderStageLibraryDOM();
            return;
          }
          const copyBtn = e.target.closest('[data-stage-copy]');
          if (copyBtn) {
            this.copyStageBackupToClipboard(copyBtn.dataset.stageCopy);
            return;
          }
          const delBtn = e.target.closest('[data-stage-del]');
          if (delBtn) {
            this.deleteSavedStage(delBtn.dataset.stageDel);
          }
        });
        this.dom.stageLibList.addEventListener('keydown', (e) => {
          const subInp = e.target.closest('[data-folder-sub-input]');
          if (subInp) {
            if (e.key === 'Enter') {
              e.preventDefault();
              this.createStageFolder(subInp.value, subInp.dataset.folderSubInput);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              this.creatingSubfolderParentId = null;
              this._renderStageLibraryDOM();
            }
            return;
          }
          const stInp = e.target.closest('[data-stage-rename-input]');
          if (stInp) {
            if (e.key === 'Enter') {
              e.preventDefault();
              this.renameSavedStage(stInp.dataset.stageRenameInput, stInp.value);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              this.renamingStageId = null;
              this._renderStageLibraryDOM();
            }
            return;
          }
          const moveSel = e.target.closest('[data-folder-move-select]');
          if (moveSel) {
            if (e.key === 'Enter') {
              e.preventDefault();
              this.moveStageFolder(moveSel.dataset.folderMoveSelect, moveSel.value || null);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              this.movingFolderId = null;
              this._renderStageLibraryDOM();
            }
            return;
          }
          const inp = e.target.closest('[data-folder-rename-input]');
          if (!inp) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            this.renameStageFolder(inp.dataset.folderRenameInput, inp.value);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            this.renamingFolderId = null;
            this._renderStageLibraryDOM();
          }
        });
      }
      if (this.dom.btnExportStages) {
        this.dom.btnExportStages.addEventListener('click', () => this.exportStageLibraryFile());
      }
      if (this.dom.btnImportStages && this.dom.stageImportFileInput) {
        this.dom.btnImportStages.addEventListener('click', () => this.dom.stageImportFileInput.click());
        this.dom.stageImportFileInput.addEventListener('change', (e) => {
          const file = e.target.files && e.target.files[0];
          if (file) {
            const reader = new FileReader();
            reader.onload = () => this.importStageLibraryText(String(reader.result || ''), file.name);
            reader.readAsText(file);
          }
          e.target.value = '';
        });
      }
      if (this.dom.btnCopyStagesBackup) {
        this.dom.btnCopyStagesBackup.addEventListener('click', () => this.copyStageBackupToClipboard(null));
      }
      if (this.dom.btnPasteStagesBackup) {
        this.dom.btnPasteStagesBackup.addEventListener('click', () => this.pasteStageBackupFromClipboard());
      }
      if (this.dom.btnCloudSyncNow) {
        this.dom.btnCloudSyncNow.addEventListener('click', () => this.runCloudSync('sync'));
      }
      if (this.dom.btnCloudPull) {
        this.dom.btnCloudPull.addEventListener('click', () => this.runCloudSync('pull'));
      }
      if (this.dom.btnCloudPush) {
        this.dom.btnCloudPush.addEventListener('click', () => this.runCloudSync('push'));
      }
      if (this.dom.btnCloudClearCfg) {
        this.dom.btnCloudClearCfg.addEventListener('click', () => {
          if (!StageLibrary) return;
          this.cloudConfig = StageLibrary.saveCloudConfig({ token: '', gistId: '', lastSyncAt: null });
          if (this.dom.cloudTokenInput) this.dom.cloudTokenInput.value = '';
          if (this.dom.cloudGistIdInput) this.dom.cloudGistIdInput.value = '';
          this._syncCloudStatusUI('Cleared saved GitHub token & Gist ID from this browser.', '');
        });
      }
    }

    _bindDockDragAndDrop() {
      const ghost = this.dom.dockDragGhost;
      const ghostConfig = {
        energy_container: { cls: 'ghost-ec', text: '1' },
        block: { cls: 'ghost-block', text: 'BLK' },
        photon: { cls: 'ghost-photon', text: '1' },
        mine: { cls: 'ghost-mine', text: '' },
        panel_buff: { cls: 'ghost-panel-buff', text: '▲' },
        panel_debuff: { cls: 'ghost-panel-debuff', text: '▼' },
        panel_type: { cls: 'ghost-panel-type', text: '⇄' },
        panel_invis: { cls: 'ghost-panel-invis', text: '◐' },
        puw: { cls: 'ghost-puw', text: 'PUW' },
        vision_base: { cls: 'ghost-vision', text: '◎' },
        tunnel: { cls: 'ghost-tunnel', text: '🌀' },
        detection_line: { cls: 'ghost-detect-line', text: '╱' },
        launcher_panel: { cls: 'ghost-launcher', text: '🚀' },
        enemy: { cls: 'ghost-enemy', text: 'E' },
        shield: { cls: 'ghost-shield', text: '🛡' },
        fan_shield: { cls: 'ghost-fan-shield', text: '❖' },
        ally_orb: { cls: 'ghost-ally', text: 'A' },
        target: { cls: 'ghost-target', text: 'T' },
      };
      const kindToTool = {
        energy_container: 'add_ec',
        block: 'add_block',
        photon: 'add_photon',
        mine: 'add_mine',
        panel_buff: 'add_panel_buff',
        panel_debuff: 'add_panel_debuff',
        panel_type: 'add_panel_type',
        panel_invis: 'add_panel_invis',
        puw: 'add_puw',
        vision_base: 'add_vision_base',
        tunnel: 'add_tunnel',
        detection_line: 'add_detection_line',
        launcher_panel: 'add_launcher_panel',
        enemy: 'add_enemy',
        shield: 'add_shield',
        fan_shield: 'add_fan_shield',
        ally_orb: 'add_ally',
        target: 'set_target',
      };

      document.querySelectorAll('[data-drag-kind]').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          e.preventDefault();
          const kind = btn.dataset.dragKind;
          this._dockDrag = {
            kind,
            startX: e.clientX,
            startY: e.clientY,
            isDragging: false,
            pointerId: e.pointerId,
          };
        });
      });

      global.addEventListener('pointermove', (e) => {
        const dd = this._dockDrag;
        if (!dd) return;
        const moveDist = Math.hypot(e.clientX - dd.startX, e.clientY - dd.startY);
        if (!dd.isDragging && moveDist > 5) {
          dd.isDragging = true;
          const cfg = ghostConfig[dd.kind] || { cls: 'ghost-target', text: '' };
          ghost.className = `dock-drag-ghost ${cfg.cls}`;
          ghost.textContent = cfg.text;
          ghost.classList.remove('hidden');
          document.body.style.cursor = 'grabbing';
        }
        if (dd.isDragging) {
          ghost.style.left = `${e.clientX}px`;
          ghost.style.top = `${e.clientY}px`;
        }
      });

      const finishDockDrag = (e) => {
        const dd = this._dockDrag;
        if (!dd) return;
        this._dockDrag = null;
        ghost.classList.add('hidden');
        document.body.style.cursor = '';

        if (dd.isDragging && e.type === 'pointerup') {
          const rect = this.canvas.getBoundingClientRect();
          const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
          const scene = this.lastScene || this._computeScene();
          const ar = scene.arenaRect;
          const pad = 24;
          if (
            pt.x >= ar.x - pad &&
            pt.x <= ar.x + ar.width + pad &&
            pt.y >= ar.y - pad &&
            pt.y <= ar.y + ar.height + pad
          ) {
            const u = Physics.clamp((pt.x - ar.x) / ar.width, 0.02, 0.98);
            const v = Physics.clamp((pt.y - ar.y) / ar.height, 0.02, 0.98);
            this.state.interactionTool = 'aim';
            this._dropKindAt(dd.kind, u, v, false);
          } else {
            this.setStatus('Drop inside the arena walls to place the item.', 'info');
          }
        } else if (!dd.isDragging && e.type === 'pointerup') {
          // Simple click on a dock tile toggles click-to-place mode
          const tool = kindToTool[dd.kind];
          if (tool) {
            this.setInteractionTool(this.state.interactionTool === tool ? 'aim' : tool);
          }
        }
      };

      global.addEventListener('pointerup', finishDockDrag);
      global.addEventListener('pointercancel', finishDockDrag);
    }

    _bindUI() {
      this.dom.btnUpload.addEventListener('click', () => this.dom.fileInput.click());
      if (this.dom.btnModePierce) {
        this.dom.btnModePierce.addEventListener('click', () => this.setMonsterType('pierce'));
      }
      if (this.dom.btnModeReflect) {
        this.dom.btnModeReflect.addEventListener('click', () => this.setMonsterType('reflect'));
      }
      if (this.dom.btnSsMode) {
        this.dom.btnSsMode.addEventListener('click', () => this.setSsMode(!this.state.ssMode));
      }
      this.dom.fileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) this.backdrop.loadFile(file);
        e.target.value = '';
      });

      this.dom.btnPaste.addEventListener('click', () => this.backdrop.pasteFromClipboardAPI());
      this.dom.btnLiveScreen.addEventListener('click', () => this.backdrop.startScreenCapture());
      this.dom.btnSampleStage.addEventListener('click', () => this.backdrop.loadSampleStage());
      this.dom.btnFreeze.addEventListener('click', () => this.backdrop.toggleFreeze());
      this.dom.btnClearBackdrop.addEventListener('click', () => this.backdrop.clearToDemo());
      this.dom.btnClearAllTop.addEventListener('click', () => this.clearStageAndPlan());
      this.dom.btnAutoScan.addEventListener('click', () => this.runWallCalibrationOnly({ automatic: false }));
      if (this.dom.btnLockAllyTop) {
        this.dom.btnLockAllyTop.addEventListener('click', () => this.runActiveAllyLock({ silent: false }));
      }
      if (this.dom.btnWallWaitAuto) {
        this.dom.btnWallWaitAuto.addEventListener('click', () => this.runWallCalibrationOnly({ automatic: false }));
      }

      // Targets & Enemies chips + clear + sliders
      this.dom.btnClearTarget.addEventListener('click', () => this.clearTargetPins());
      this.dom.btnClearEnemies.addEventListener('click', () => this.clearEnemies());
      if (this.dom.btnClearAllies) {
        this.dom.btnClearAllies.addEventListener('click', () => this.clearAllies());
      }
      if (this.dom.alliesStrip) {
        this.dom.alliesStrip.addEventListener('click', (e) => {
          const delBtn = e.target.closest('[data-remove-ally]');
          if (delBtn) {
            this.removeAlly(delBtn.dataset.removeAlly);
            return;
          }
          const chip = e.target.closest('[data-select-ally]');
          if (chip) this.selectAlly(chip.dataset.selectAlly);
        });
      }

      this.dom.targetPinsStrip.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-remove-pin]');
        if (delBtn) {
          this.removeTargetPin(delBtn.dataset.removePin);
          return;
        }
        const chip = e.target.closest('[data-select-pin]');
        if (chip) this.selectTargetPin(chip.dataset.selectPin);
      });

      this.dom.enemiesStrip.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-remove-enemy]');
        if (delBtn) {
          this.removeEnemy(delBtn.dataset.removeEnemy);
          return;
        }
        const chip = e.target.closest('[data-select-enemy]');
        if (chip) this.selectEnemy(chip.dataset.selectEnemy);
      });

      this.dom.targetSizeSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (Number.isFinite(val)) this.setSelectedTargetSize(val);
      });

      document.querySelectorAll('[data-pin-size-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseFloat(btn.dataset.pinSizePreset);
          if (Number.isFinite(val)) this.setSelectedTargetSize(val);
        });
      });

      this.dom.enemySizeSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (Number.isFinite(val)) this.setSelectedEnemySize(val);
      });

      document.querySelectorAll('[data-enemy-size-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseFloat(btn.dataset.enemySizePreset);
          if (Number.isFinite(val)) this.setSelectedEnemySize(val);
        });
      });

      document.querySelectorAll('[data-target-invis]').forEach((btn) => {
        btn.addEventListener('click', () => this.setSelectedTargetInvis(btn.dataset.targetInvis === '1'));
      });

      if (this.dom.btnFloatingTargetInvis) {
        this.dom.btnFloatingTargetInvis.addEventListener('click', () => {
          const pin = this.state.targetPins.find((p) => p.id === this.state.selectedTargetPinId);
          if (pin) this.setSelectedTargetInvis(!pin.startInvisible);
        });
      }

      document.querySelectorAll('[data-target-mode]').forEach((btn) => {
        btn.addEventListener('click', () => this.setSelectedTargetMode(btn.dataset.targetMode));
      });

      if (this.dom.btnFloatingTargetVanish) {
        this.dom.btnFloatingTargetVanish.addEventListener('click', () => {
          const pin = this.state.targetPins.find((p) => p.id === this.state.selectedTargetPinId);
          if (pin) this.setSelectedTargetMode(!pin.defeated && pin.vanishOnHit ? 'solid' : 'vanish');
        });
      }

      if (this.dom.btnFloatingTargetDead) {
        this.dom.btnFloatingTargetDead.addEventListener('click', () => {
          const pin = this.state.targetPins.find((p) => p.id === this.state.selectedTargetPinId);
          if (pin) this.setSelectedTargetMode(pin.defeated ? 'solid' : 'dead');
        });
      }

      document.querySelectorAll('[data-enemy-invis]').forEach((btn) => {
        btn.addEventListener('click', () => this.setSelectedEnemyInvis(btn.dataset.enemyInvis === '1'));
      });

      if (this.dom.btnFloatingEnemyInvis) {
        this.dom.btnFloatingEnemyInvis.addEventListener('click', () => {
          const en = this.state.enemies.find((e) => e.id === this.state.selectedEnemyId);
          if (en) this.setSelectedEnemyInvis(!en.startInvisible);
        });
      }

      document.querySelectorAll('[data-enemy-mode]').forEach((btn) => {
        btn.addEventListener('click', () => this.setSelectedEnemyMode(btn.dataset.enemyMode));
      });

      this.dom.btnFloatingEnemyVanish.addEventListener('click', () => {
        const en = this.state.enemies.find((e) => e.id === this.state.selectedEnemyId);
        if (en) this.setSelectedEnemyMode(!en.defeated && en.vanishOnHit ? 'solid' : 'vanish');
      });

      if (this.dom.btnFloatingEnemyDead) {
        this.dom.btnFloatingEnemyDead.addEventListener('click', () => {
          const en = this.state.enemies.find((e) => e.id === this.state.selectedEnemyId);
          if (en) this.setSelectedEnemyMode(en.defeated ? 'solid' : 'dead');
        });
      }

      // Stage Mechanics inspector (Pickups + Obstacles + PUWs)
      this.dom.btnClearPickups.addEventListener('click', () => this.clearPickups());
      this.dom.btnClearObstacles.addEventListener('click', () => this.clearObstacles());
      this.dom.btnClearPuws.addEventListener('click', () => this.clearPuws());

      this.dom.puwsStrip.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-remove-puw]');
        if (delBtn) {
          this.removePuw(delBtn.dataset.removePuw);
          return;
        }
        const chip = e.target.closest('[data-select-puw]');
        if (chip) this.selectPuw(chip.dataset.selectPuw);
      });

      if (this.dom.visionBasesStrip) {
        this.dom.visionBasesStrip.addEventListener('click', (e) => {
          const delBtn = e.target.closest('[data-remove-vc]');
          if (delBtn) {
            this.removeVisionBase(delBtn.dataset.removeVc);
            return;
          }
          const chip = e.target.closest('[data-select-vc]');
          if (chip) this.selectVisionBase(chip.dataset.selectVc);
        });
      }

      if (this.dom.tunnelsStrip) {
        this.dom.tunnelsStrip.addEventListener('click', (e) => {
          const delBtn = e.target.closest('[data-remove-tn]');
          if (delBtn) {
            this.removeTunnel(delBtn.dataset.removeTn);
            return;
          }
          const chip = e.target.closest('[data-select-tn]');
          if (chip) this.selectTunnel(chip.dataset.selectTn, true);
        });
      }

      if (this.dom.detectionLinesStrip) {
        this.dom.detectionLinesStrip.addEventListener('click', (e) => {
          const delBtn = e.target.closest('[data-remove-dl]');
          if (delBtn) {
            this.removeDetectionLine(delBtn.dataset.removeDl);
            return;
          }
          const chip = e.target.closest('[data-select-dl]');
          if (chip) this.selectDetectionLine(chip.dataset.selectDl, true);
        });
      }

      // V17.0 Launcher Panels Inspector & Floating Popover controls
      if (this.dom.launcherPanelsStrip) {
        this.dom.launcherPanelsStrip.addEventListener('click', (e) => {
          const delBtn = e.target.closest('[data-remove-lp]');
          if (delBtn) {
            this.removeLauncherPanel(delBtn.dataset.removeLp);
            return;
          }
          const chip = e.target.closest('[data-select-lp]');
          if (chip) this.selectLauncherPanel(chip.dataset.selectLp, true);
        });
      }
      if (this.dom.btnLpToggleReady) {
        this.dom.btnLpToggleReady.addEventListener('click', () => {
          const lp = (this.state.launcherPanels || []).find((p) => p.id === this.state.selectedLauncherPanelId);
          if (lp) this.setLauncherPanelReady(lp.id, !lp.ready);
        });
      }
      if (this.dom.btnFloatingLpReady) {
        this.dom.btnFloatingLpReady.addEventListener('click', () => {
          const lp = (this.state.launcherPanels || []).find((p) => p.id === this.state.selectedLauncherPanelId);
          if (lp) this.setLauncherPanelReady(lp.id, !lp.ready);
        });
      }
      if (this.dom.btnLpApplyNextTurn) {
        this.dom.btnLpApplyNextTurn.addEventListener('click', () => this.applyNextTurnLauncher());
      }
      document.querySelectorAll('[data-lp-angle-mode]').forEach((btn) => {
        btn.addEventListener('click', () => this.setLauncherAngleMode(btn.dataset.lpAngleMode));
      });
      document.querySelectorAll('[data-lp-hittype]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this.state.selectedLauncherPanelId) {
            this.setLauncherPanelHitType(this.state.selectedLauncherPanelId, btn.dataset.lpHittype);
          }
        });
      });
      document.querySelectorAll('[data-lp-ab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (this.state.selectedLauncherPanelId) {
            this.setLauncherPanelAntiBlock(this.state.selectedLauncherPanelId, btn.dataset.lpAb === '1');
          }
        });
      });

      if (this.dom.dlLengthSlider) {
        this.dom.dlLengthSlider.addEventListener('input', (e) => {
          const val = parseFloat(e.target.value);
          if (Number.isFinite(val)) this.setSelectedDetectionLineLength(val);
        });
      }

      if (this.dom.dlAngleSlider) {
        this.dom.dlAngleSlider.addEventListener('input', (e) => {
          const val = parseFloat(e.target.value);
          if (Number.isFinite(val)) this.setSelectedDetectionLineAngle(val);
        });
      }

      document.querySelectorAll('[data-dl-angle-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseFloat(btn.dataset.dlAnglePreset);
          if (Number.isFinite(val)) this.setSelectedDetectionLineAngle(val);
        });
      });

      document.querySelectorAll('[data-tunnel-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const color = btn.dataset.tunnelColor;
          if (color) this.setSelectedTunnelColor(color);
        });
      });

      this.dom.puwLengthSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (Number.isFinite(val)) this.setSelectedPuwLength(val / 100);
      });

      document.querySelectorAll('[data-puw-len-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseFloat(btn.dataset.puwLenPreset);
          if (Number.isFinite(val)) this.setSelectedPuwLength(val / 100);
        });
      });

      document.querySelectorAll('[data-puw-wall]').forEach((btn) => {
        btn.addEventListener('click', () => this.setSelectedPuwWall(btn.dataset.puwWall));
      });

      this.dom.pickupsStrip.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-remove-pickup]');
        if (delBtn) {
          this.removePickup(delBtn.dataset.removePickup);
          return;
        }
        const chip = e.target.closest('[data-select-pickup]');
        if (chip) this.selectPickup(chip.dataset.selectPickup);
      });

      document.querySelectorAll('[data-photon-value]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseInt(btn.dataset.photonValue, 10);
          if (Number.isFinite(val)) this.setSelectedPhotonValue(val);
        });
      });

      this.dom.obstaclesStrip.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-remove-obs]');
        if (delBtn) {
          this.removeObstacle(delBtn.dataset.removeObs);
          return;
        }
        const chip = e.target.closest('[data-select-obs]');
        if (chip) this.selectObstacle(chip.dataset.selectObs);
      });

      this.dom.obstacleSizeSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (Number.isFinite(val)) this.setSelectedObstacleSize(val);
      });

      document.querySelectorAll('[data-obs-size-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseFloat(btn.dataset.obsSizePreset);
          if (Number.isFinite(val)) this.setSelectedObstacleSize(val);
        });
      });

      // V11.2 4-Direction Block quick-add D-pad inside floating popover
      document.querySelectorAll('[data-block-extend-dir]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const dir = btn.dataset.blockExtendDir;
          if (!dir || !this.state.selectedObstacleId) return;
          const added = this.extendBlockInDirection(this.state.selectedObstacleId, dir, 1);
          if (added === 0) {
            this.setStatus('No room to add an adjacent block in that direction.', 'info');
          }
        });
      });

      document.querySelectorAll('[data-ec-charge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = parseInt(btn.dataset.ecCharge, 10);
          if (Number.isFinite(val)) this.setSelectedEcCharges(val);
        });
      });

      // Anti-Block toggle (sidebar + left dock)
      document.querySelectorAll('[data-anti-block]').forEach((btn) => {
        btn.addEventListener('click', () => this._toggleAntiBlock(btn.dataset.antiBlock === '1'));
      });
      this.dom.dockAntiBlockBtn.addEventListener('click', () => this._toggleAntiBlock(!this.state.antiBlock));

      // Floating Popover slider & close
      this.dom.floatingTargetSizeSlider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (!Number.isFinite(val)) return;
        if (this.state.popoverTargetType === 'detection_line') {
          this.setSelectedDetectionLineLength(val);
        } else if (this.state.popoverTargetType === 'puw') {
          this.setSelectedPuwLength(val / 100);
        } else if (this.state.popoverTargetType === 'obstacle') {
          this.setSelectedObstacleSize(val);
        } else if (this.state.popoverTargetType === 'enemy') {
          this.setSelectedEnemySize(val);
        } else if (this.state.popoverTargetType === 'target') {
          this.setSelectedTargetSize(val);
        }
      });

      this.dom.btnCloseTargetPopover.addEventListener('click', () => {
        this.state.showTargetPopover = false;
        this.dom.targetSizePopover.classList.add('hidden');
      });

      // Stage Zoom & Aim Lock controls
      if (this.dom.btnAimLock) {
        this.dom.btnAimLock.addEventListener('click', () => this.setAimOnlyMode(!this.state.aimOnlyMode));
      }
      // V15.4 Floating Vision-Based Cannon Multi-Toggle Path Bar (click to toggle, Shift+click to solo, hover to spotlight)
      if (this.dom.visionPathBar) {
        this.dom.visionPathBar.addEventListener('click', (e) => {
          const allBtn = e.target.closest('[data-vision-all]');
          if (allBtn) {
            this.state.visionHiddenPaths = [];
            this.state.hoveredVisionPathView = null;
            this.renderNow();
            return;
          }
          const toggleBtn = e.target.closest('[data-vision-toggle]');
          if (!toggleBtn) return;
          const key = toggleBtn.dataset.visionToggle;
          const visCount =
            this.lastScene && this.lastScene.visionEval && Array.isArray(this.lastScene.visionEval.visions)
              ? this.lastScene.visionEval.visions.length
              : 0;
          const hasLauncherPath = !!(
            this.lastScene &&
            this.lastScene.launcherEval &&
            this.lastScene.launcherEval.trajectory &&
            this.lastScene.launcherEval.trajectory.segments &&
            this.lastScene.launcherEval.trajectory.segments.length > 0
          );
          if (e.shiftKey) {
            // Quick solo this path
            const nextHidden = [];
            if (key !== 'ally') nextHidden.push('ally');
            if (hasLauncherPath && key !== 'launcher') nextHidden.push('launcher');
            for (let i = 0; i < visCount; i++) {
              const vk = `v:${i}`;
              if (vk !== key) nextHidden.push(vk);
            }
            this.state.visionHiddenPaths = nextHidden;
          } else {
            const hiddenSet = new Set(this.state.visionHiddenPaths || []);
            if (hiddenSet.has(key)) hiddenSet.delete(key);
            else hiddenSet.add(key);
            this.state.visionHiddenPaths = Array.from(hiddenSet);
          }
          this.state.hoveredVisionPathView = null;
          this.renderNow();
        });
        this.dom.visionPathBar.addEventListener('mouseover', (e) => {
          const btn = e.target.closest('[data-vision-toggle]');
          const key = btn ? btn.dataset.visionToggle : null;
          const hiddenSet = new Set(this.state.visionHiddenPaths || []);
          const nextHover = key && !hiddenSet.has(key) ? key : null;
          if (this.state.hoveredVisionPathView !== nextHover) {
            this.state.hoveredVisionPathView = nextHover;
            this.renderNow();
          }
        });
        this.dom.visionPathBar.addEventListener('mouseleave', () => {
          if (this.state.hoveredVisionPathView !== null) {
            this.state.hoveredVisionPathView = null;
            this.renderNow();
          }
        });
      }
      this.dom.btnZoomIn.addEventListener('click', () => this.setZoom(this.state.viewZoom * 1.35));
      this.dom.btnZoomOut.addEventListener('click', () => this.setZoom(this.state.viewZoom / 1.35));
      this.dom.btnZoomReset.addEventListener('click', () => this.resetView(true));
      document.querySelectorAll('[data-zoom-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const z = parseFloat(btn.dataset.zoomPreset);
          if (Number.isFinite(z)) this.setZoom(z);
        });
      });

      this.dom.btnLockAlly.addEventListener('click', () => this.runActiveAllyLock({ silent: false }));

      this.dom.btnEditWalls.addEventListener('click', () => {
        if (this.state.wallsCalibrated === false) this.state.wallsCalibrated = true;
        this.state.editWalls = !this.state.editWalls;
        this.state.activeDrag = null;
        if (this.state.editWalls) this.state.interactionTool = 'aim';
        this._syncControlsFromState();
        this.setStatus(
          this.state.editWalls
            ? 'Calibration Mode: drag yellow corners/edges (locked to strict 640×720; hold Shift to unlock).'
            : 'Arena walls locked.',
          'info'
        );
        this.renderNow();
      });

      this.dom.btnToggleLine.addEventListener('click', () => {
        this.state.showTrajectory = !this.state.showTrajectory;
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
        this.setStatus(
          this.state.showTrajectory ? 'Trajectory line visible.' : 'Trajectory line hidden.',
          'info'
        );
      });

      // Manual Angle Telemetry controls
      this.dom.angleNumberInput.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        if (Number.isFinite(val)) {
          this.state.angleDeg = Physics.normalizeAngle(val);
          this._scheduleSave();
          this.renderNow();
        }
      });

      this.dom.angleNumberInput.addEventListener('blur', () => {
        this.dom.angleNumberInput.value = this.state.angleDeg.toFixed(1);
      });

      this.dom.angleSlider.addEventListener('input', (e) => this.setAngle(parseFloat(e.target.value)));

      document.querySelectorAll('[data-nudge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const delta = parseFloat(btn.dataset.nudge);
          this.setAngle(this.state.angleDeg + delta);
        });
      });

      this.dom.btnMirrorH.addEventListener('click', () => this.setAngle(Physics.mirrorHorizontal(this.state.angleDeg)));
      this.dom.btnMirrorV.addEventListener('click', () => this.setAngle(Physics.mirrorVertical(this.state.angleDeg)));
      this.dom.btnReverse.addEventListener('click', () => this.setAngle(Physics.reverseAngle(this.state.angleDeg)));

      this.dom.bounceSlider.addEventListener('input', (e) => this.setBounces(parseInt(e.target.value, 10)));
      this.dom.btnBounceDec.addEventListener('click', () => this.setBounces(this.state.maxBounces - 1));
      this.dom.btnBounceInc.addEventListener('click', () => this.setBounces(this.state.maxBounces + 1));

      this.dom.dimSlider.addEventListener('input', (e) => {
        this.state.backdropDim = parseInt(e.target.value, 10) / 100;
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
      });

      this.dom.lineWidthSlider.addEventListener('input', (e) => {
        this.state.lineWidth = parseFloat(e.target.value);
        this._syncControlsFromState();
        this._scheduleSave();
        this.renderNow();
      });

      document.querySelectorAll('[data-grid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.state.gridDivisions = Number(btn.dataset.grid);
          this._syncControlsFromState();
          this._scheduleSave();
          this.renderNow();
        });
      });

      const bindToggle = (el, key) => {
        el.addEventListener('change', () => {
          this.state[key] = el.checked;
          this._syncControlsFromState();
          this._scheduleSave();
          this.renderNow();
        });
      };
      bindToggle(this.dom.chkShowTrajectory, 'showTrajectory');
      if (this.dom.chkShowBackLine) bindToggle(this.dom.chkShowBackLine, 'showBackLine');
      bindToggle(this.dom.chkBounceNumbers, 'showBounceNumbers');
      bindToggle(this.dom.chkBounceGhosts, 'showBounceGhosts');
      bindToggle(this.dom.chkHitboxInset, 'showHitboxInset');
      bindToggle(this.dom.chkFadeBounces, 'fadeLateBounces');

      this.dom.btnResetAll.addEventListener('click', () => {
        this.state = getDefaultState();
        this._planSolveCacheKey = '';
        this._planSolveCache = { byPlan: {}, all: [] };
        this._builderEnemyTicks = new Set();
        this._builderEnemyMode = 'all';
        this._builderEnemyDefaulted = false;
        this.state.visionHiddenPaths = [];
        this.state.hoveredVisionPathView = null;
        this._syncControlsFromState();
        savePersistedState(this.state);
        this.renderNow();
        this.setStatus('All angle, target, enemy, pickup, obstacle, and wall settings reset.', 'info');
      });
    }

    _getPointerCanvasPos(e) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    }

    _hitTestWallHandle(pt, arenaRect) {
      const x1 = arenaRect.x;
      const y1 = arenaRect.y;
      const x2 = arenaRect.x + arenaRect.width;
      const y2 = arenaRect.y + arenaRect.height;

      const corners = [
        { id: 'tl', x: x1, y: y1 },
        { id: 'tr', x: x2, y: y1 },
        { id: 'bl', x: x1, y: y2 },
        { id: 'br', x: x2, y: y2 },
      ];
      for (const c of corners) {
        if (Math.hypot(pt.x - c.x, pt.y - c.y) <= 20) return c.id;
      }

      const edges = [
        { id: 'top', x: (x1 + x2) / 2, y: y1 },
        { id: 'bottom', x: (x1 + x2) / 2, y: y2 },
        { id: 'left', x: x1, y: (y1 + y2) / 2 },
        { id: 'right', x: x2, y: (y1 + y2) / 2 },
      ];
      for (const ed of edges) {
        if (Math.hypot(pt.x - ed.x, pt.y - ed.y) <= 20) return ed.id;
      }

      const edgeTol = 14;
      if (pt.x >= x1 - edgeTol && pt.x <= x2 + edgeTol) {
        if (Math.abs(pt.y - y1) <= edgeTol) return 'top';
        if (Math.abs(pt.y - y2) <= edgeTol) return 'bottom';
      }
      if (pt.y >= y1 - edgeTol && pt.y <= y2 + edgeTol) {
        if (Math.abs(pt.x - x1) <= edgeTol) return 'left';
        if (Math.abs(pt.x - x2) <= edgeTol) return 'right';
      }

      if (pt.x > x1 && pt.x < x2 && pt.y > y1 && pt.y < y2) {
        return 'move';
      }
      return null;
    }

    _hitTestTargetPin(pt, scene) {
      const pins = (scene && scene.targetPinsPx) || [];
      for (let i = pins.length - 1; i >= 0; i--) {
        const p = pins[i];
        if (p.id === this.state.selectedTargetPinId) {
          const targetR = Math.max(3, p.displayToleranceR || 12);
          if (Math.hypot(pt.x - (p.x + targetR), pt.y - p.y) <= 10) {
            return { pin: p, action: 'resize' };
          }
        }
      }
      for (let i = pins.length - 1; i >= 0; i--) {
        const p = pins[i];
        const hitR = Math.max(14, Math.min(26, (p.displayToleranceR || 12) + 4));
        if (Math.hypot(pt.x - p.x, pt.y - p.y) <= hitR) {
          return { pin: p, action: 'move' };
        }
      }
      return null;
    }

    _hitTestEnemy(pt, scene) {
      const enemies = (scene && scene.enemiesPx) || [];
      for (let i = enemies.length - 1; i >= 0; i--) {
        const en = enemies[i];
        if (en.id === this.state.selectedEnemyId) {
          if (Math.hypot(pt.x - (en.x + en.radius), pt.y - en.y) <= 11) {
            return { enemy: en, action: 'resize' };
          }
        }
      }
      for (let i = enemies.length - 1; i >= 0; i--) {
        const en = enemies[i];
        if (Math.hypot(pt.x - en.x, pt.y - en.y) <= Math.max(16, en.radius)) {
          return { enemy: en, action: 'move' };
        }
      }
      return null;
    }

    _hitTestPickup(pt, scene) {
      const pkList = (scene && scene.pickupsPx) || [];
      for (let i = pkList.length - 1; i >= 0; i--) {
        const pk = pkList[i];
        if (pk.kind === 'panel_invis') {
          const half = Math.max(12, pk.radius || 16);
          if (Math.abs(pt.x - pk.x) <= half && Math.abs(pt.y - pk.y) <= half) {
            return pk;
          }
          continue;
        }
        const hitR = Math.max(14, (pk.radius || 10) + 5);
        if (Math.hypot(pt.x - pk.x, pt.y - pk.y) <= hitR) {
          return pk;
        }
      }
      return null;
    }

    _hitTestObstacle(pt, scene) {
      const obsList = (scene && scene.obstaclesPx) || [];
      // 1. V11.2 4-direction Block Extend Handles first
      const extHandles = (scene && scene.blockExtendHandles) || [];
      for (let i = 0; i < extHandles.length; i++) {
        const h = extHandles[i];
        if (Math.hypot(pt.x - h.x, pt.y - h.y) <= 13) {
          const o = obsList.find((item) => item.id === h.obstacleId);
          if (o) return { obstacle: o, action: 'extend', dir: h.dir };
        }
      }
      // 2. Selected Block bottom-right corner resize handle
      for (let i = obsList.length - 1; i >= 0; i--) {
        const o = obsList[i];
        if (o.id === this.state.selectedObstacleId && o.kind !== 'energy_container') {
          const hx = o.x + o.width;
          const hy = o.y + o.height;
          if (Math.hypot(pt.x - hx, pt.y - hy) <= 11) {
            return { obstacle: o, action: 'resize' };
          }
        }
      }
      // 3. Obstacle square body
      for (let i = obsList.length - 1; i >= 0; i--) {
        const o = obsList[i];
        if (pt.x >= o.x && pt.x <= o.x + o.width && pt.y >= o.y && pt.y <= o.y + o.height) {
          return { obstacle: o, action: 'move' };
        }
      }
      return null;
    }

    _hitTestPuw(pt, scene) {
      const puwList = (scene && scene.puwsPx) || [];
      // 1. Selected PUW end-cap resize handles first
      for (let i = puwList.length - 1; i >= 0; i--) {
        const pw = puwList[i];
        if (pw.id === this.state.selectedPuwId) {
          if (Math.hypot(pt.x - pw.x1, pt.y - pw.y1) <= 12) return { puw: pw, action: 'resizeStart' };
          if (Math.hypot(pt.x - pw.x2, pt.y - pw.y2) <= 12) return { puw: pw, action: 'resizeEnd' };
        }
      }
      // 2. Wall bar segment hit test
      for (let i = puwList.length - 1; i >= 0; i--) {
        const pw = puwList[i];
        const chk = Physics.segmentCircleCheck({ x: pw.x1, y: pw.y1 }, { x: pw.x2, y: pw.y2 }, pt.x, pt.y, 12);
        if (chk.hit) return { puw: pw, action: 'move' };
      }
      return null;
    }

    _hitTestVisionBase(pt, scene) {
      const list = (scene && scene.visionBasesPx) || [];
      for (let i = list.length - 1; i >= 0; i--) {
        const vc = list[i];
        if (pt.x >= vc.x && pt.x <= vc.x + vc.width && pt.y >= vc.y && pt.y <= vc.y + vc.height) {
          return vc;
        }
      }
      return null;
    }

    _hitTestTunnel(pt, scene) {
      const list = (scene && scene.tunnelsPx) || [];
      for (let i = list.length - 1; i >= 0; i--) {
        const tn = list[i];
        if (Math.hypot(pt.x - tn.x, pt.y - tn.y) <= Math.max(14, tn.radius + 2)) {
          return tn;
        }
      }
      return null;
    }

    _hitTestDetectionLine(pt, scene) {
      const list = (scene && scene.detectionLinesPx) || [];
      // 1. Selected Detection Line endpoints first (so users can drag either tip to change length & angle!)
      for (let i = list.length - 1; i >= 0; i--) {
        const dl = list[i];
        if (dl.id === this.state.selectedDetectionLineId) {
          if (Math.hypot(pt.x - dl.x1, pt.y - dl.y1) <= 13) return { dl, action: 'end1' };
          if (Math.hypot(pt.x - dl.x2, pt.y - dl.y2) <= 13) return { dl, action: 'end2' };
        }
      }
      // 2. Any endpoint or line body
      for (let i = list.length - 1; i >= 0; i--) {
        const dl = list[i];
        if (Math.hypot(pt.x - dl.x1, pt.y - dl.y1) <= 11) return { dl, action: 'end1' };
        if (Math.hypot(pt.x - dl.x2, pt.y - dl.y2) <= 11) return { dl, action: 'end2' };
        const chk = Physics.segmentCircleCheck({ x: dl.x1, y: dl.y1 }, { x: dl.x2, y: dl.y2 }, pt.x, pt.y, 11);
        if (chk.hit) return { dl, action: 'move' };
      }
      return null;
    }

    _placeWithTool(tool, u, v) {
      if (tool === 'set_target') this.addTargetPin(u, v, true);
      else if (tool === 'add_enemy') this.addEnemyAt(u, v, true, 'enemy');
      else if (tool === 'add_shield') this.addEnemyAt(u, v, true, 'shield');
      else if (tool === 'add_fan_shield') this.addEnemyAt(u, v, true, 'fan_shield');
      else if (tool === 'add_block') this.addObstacleAt(u, v, 'block');
      else if (tool === 'add_ec') this.addObstacleAt(u, v, 'energy_container');
      else if (tool === 'add_photon') this.addPickupAt(u, v, 'photon');
      else if (tool === 'add_mine') this.addPickupAt(u, v, 'mine');
      else if (tool === 'add_panel_buff') this.addPickupAt(u, v, 'panel_buff');
      else if (tool === 'add_panel_debuff') this.addPickupAt(u, v, 'panel_debuff');
      else if (tool === 'add_panel_type') this.addPickupAt(u, v, 'panel_type');
      else if (tool === 'add_panel_invis') this.addPickupAt(u, v, 'panel_invis');
      else if (tool === 'add_puw') this.addPuwAt(u, v);
      else if (tool === 'add_vision_base') this.addVisionBaseAt(u, v);
      else if (tool === 'add_tunnel') this.addTunnelAt(u, v);
      else if (tool === 'add_detection_line') this.addDetectionLineAt(u, v);
      else if (tool === 'add_launcher_panel') this.addLauncherPanelAt(u, v);
      else if (tool === 'add_ally') this.addAllyAt(u, v);
    }

    _hitTestAlly(pt, scene) {
      const list = (scene && scene.alliesPx) || [];
      for (let i = list.length - 1; i >= 0; i--) {
        const al = list[i];
        if (Math.hypot(pt.x - al.x, pt.y - al.y) <= Math.max(14, al.radius + 4)) return al;
      }
      return null;
    }

    _hitTestLauncherPanel(pt, scene) {
      const list = (scene && scene.launcherPanelsPx) || [];
      for (let i = list.length - 1; i >= 0; i--) {
        const lp = list[i];
        if (pt.x >= lp.x && pt.x <= lp.x + lp.width && pt.y >= lp.y && pt.y <= lp.y + lp.height) return lp;
      }
      return null;
    }

    _bindCanvasPointerEvents() {
      const canvas = this.canvas;

      // Right-click removes PUW -> Target -> Pickup -> Enemy -> Obstacle
      canvas.addEventListener('contextmenu', (e) => {
        const scene = this.lastScene || this._computeScene();
        const pt = this._getPointerCanvasPos(e);
        const hitPuw = this._hitTestPuw(pt, scene);
        if (hitPuw) {
          e.preventDefault();
          this.removePuw(hitPuw.puw.id);
          return;
        }
        const hitPin = this._hitTestTargetPin(pt, scene);
        if (hitPin) {
          e.preventDefault();
          this.removeTargetPin(hitPin.pin.id);
          return;
        }
        const hitPk = this._hitTestPickup(pt, scene);
        if (hitPk) {
          e.preventDefault();
          this.removePickup(hitPk.id);
          return;
        }
        const hitEn = this._hitTestEnemy(pt, scene);
        if (hitEn) {
          e.preventDefault();
          this.removeEnemy(hitEn.enemy.id);
          return;
        }
        const hitObs = this._hitTestObstacle(pt, scene);
        if (hitObs && hitObs.action !== 'extend') {
          e.preventDefault();
          this.removeObstacle(hitObs.obstacle.id);
          return;
        }
        const hitVc = this._hitTestVisionBase(pt, scene);
        if (hitVc) {
          e.preventDefault();
          this.removeVisionBase(hitVc.id);
          return;
        }
        const hitTn = this._hitTestTunnel(pt, scene);
        if (hitTn) {
          e.preventDefault();
          this.removeTunnel(hitTn.id);
          return;
        }
        const hitDl = this._hitTestDetectionLine(pt, scene);
        if (hitDl) {
          e.preventDefault();
          this.removeDetectionLine(hitDl.dl.id);
          return;
        }
        const hitAl = this._hitTestAlly(pt, scene);
        if (hitAl) {
          e.preventDefault();
          this.removeAlly(hitAl.id);
          return;
        }
        const hitLp = this._hitTestLauncherPanel(pt, scene);
        if (hitLp) {
          e.preventDefault();
          this.removeLauncherPanel(hitLp.id);
        }
      });

      // Double-click inside the arena quickly adds a new Target / WP circle
      canvas.addEventListener('dblclick', (e) => {
        if (this.state.editWalls || this.state.interactionTool !== 'aim') return;
        const scene = this.lastScene || this._computeScene();
        const pt = this._getPointerCanvasPos(e);
        const ar = scene.arenaRect;
        if (pt.x >= ar.x && pt.x <= ar.x + ar.width && pt.y >= ar.y && pt.y <= ar.y + ar.height) {
          this.addTargetPin((pt.x - ar.x) / ar.width, (pt.y - ar.y) / ar.height, false);
        }
      });

      canvas.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
          this.setZoom(this.state.viewZoom * factor, this._getPointerCanvasPos(e));
        },
        { passive: false }
      );

      canvas.addEventListener('pointerdown', (e) => {
        const scene = this.lastScene || this._computeScene();
        const pt = this._getPointerCanvasPos(e);
        const ar = scene.arenaRect;

        if (e.button === 1 || (e.button === 0 && this.state.spacePanning)) {
          e.preventDefault();
          this.state.activeDrag = {
            type: 'pan',
            startPt: pt,
            startPanX: this.state.viewPanX,
            startPanY: this.state.viewPanY,
          };
          canvas.setPointerCapture(e.pointerId);
          this.canvas.style.cursor = 'grabbing';
          return;
        }

        if (e.button !== 0 && e.pointerType === 'mouse') return;

        // 1. Wall Calibration Mode
        if (this.state.editWalls) {
          const handle = this._hitTestWallHandle(pt, ar);
          if (handle) {
            this.state.activeDrag = {
              type: 'wall',
              handle,
              startPt: pt,
              startArena: { ...this.state.arenaNorm },
            };
            canvas.setPointerCapture(e.pointerId);
            this.renderNow();
            return;
          }
          if (this.state.viewZoom > 1.01) {
            this.state.activeDrag = {
              type: 'pan',
              startPt: pt,
              startPanX: this.state.viewPanX,
              startPanY: this.state.viewPanY,
            };
            canvas.setPointerCapture(e.pointerId);
            this.canvas.style.cursor = 'grabbing';
          }
          return;
        }

        // 2. Click-to-place modes (fallback when user clicks a dock icon instead of dragging)
        const placeTools = ['set_target', 'add_enemy', 'add_shield', 'add_fan_shield', 'add_ally', 'add_block', 'add_ec', 'add_photon', 'add_mine', 'add_panel_buff', 'add_panel_debuff', 'add_panel_type', 'add_panel_invis', 'add_puw', 'add_vision_base', 'add_tunnel', 'add_detection_line', 'add_launcher_panel'];
        if (placeTools.includes(this.state.interactionTool)) {
          if (this.state.viewZoom > 1.01) {
            this.state.activeDrag = {
              type: 'panOrPlace',
              tool: this.state.interactionTool,
              startPt: pt,
              startPanX: this.state.viewPanX,
              startPanY: this.state.viewPanY,
              isPanning: false,
            };
            canvas.setPointerCapture(e.pointerId);
          } else {
            const u = Physics.clamp((pt.x - ar.x) / ar.width, 0.02, 0.98);
            const v = Physics.clamp((pt.y - ar.y) / ar.height, 0.02, 0.98);
            this._placeWithTool(this.state.interactionTool, u, v);
          }
          return;
        }

        // 3. V14.1 QoL Aiming Priority:
        //    - If Aim Lock (🎯 Aim) is ON or user holds Alt: drag ANYWHERE on the map to adjust launch angle (never grabs entities!)
        //    - Otherwise: Ally Orb -> Aim Handle knob (ALWAYS wins over overlapping entities/mechanics!) -> Entities/Mechanics -> Pan/Aim
        if (this.state.aimOnlyMode || e.altKey) {
          this.state.activeDrag = { type: 'aim' };
          canvas.setPointerCapture(e.pointerId);
          this._updateAimFromPointer(pt, scene, e.shiftKey);
          return;
        }

        const start = scene.trajectory.clampedStart;
        const distBall = Math.hypot(pt.x - start.x, pt.y - start.y);
        const ballHitR = Math.max(24, scene.trajectory.ballRadius + 8);

        if (distBall <= ballHitR) {
          this.state.activeDrag = {
            type: 'ball',
            offsetX: start.x - pt.x,
            offsetY: start.y - pt.y,
          };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const overAimHandleFirst =
          this.state.showTrajectory !== false &&
          scene.handlePos &&
          Math.hypot(pt.x - scene.handlePos.x, pt.y - scene.handlePos.y) <= 24;
        if (overAimHandleFirst) {
          this.state.activeDrag = { type: 'aim' };
          canvas.setPointerCapture(e.pointerId);
          this._updateAimFromPointer(pt, scene, e.shiftKey);
          return;
        }

        const hitPin = this._hitTestTargetPin(pt, scene);
        if (hitPin) {
          this.state.selectedTargetPinId = hitPin.pin.id;
          this.state.popoverTargetType = 'target';
          this.state.showTargetPopover = true;
          this.state.activeDrag =
            hitPin.action === 'resize'
              ? { type: 'targetPinResize', pinId: hitPin.pin.id }
              : {
                  type: 'targetPin',
                  pinId: hitPin.pin.id,
                  offsetX: hitPin.pin.x - pt.x,
                  offsetY: hitPin.pin.y - pt.y,
                };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitPk = this._hitTestPickup(pt, scene);
        if (hitPk) {
          this.state.selectedPickupId = hitPk.id;
          this.state.popoverTargetType = 'pickup';
          this.state.showTargetPopover = hitPk.kind === 'photon';
          this.state.activeDrag = {
            type: 'pickup',
            pickupId: hitPk.id,
            offsetX: hitPk.x - pt.x,
            offsetY: hitPk.y - pt.y,
          };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitEn = this._hitTestEnemy(pt, scene);
        if (hitEn) {
          this.state.selectedEnemyId = hitEn.enemy.id;
          this.state.popoverTargetType = 'enemy';
          this.state.showTargetPopover = true;
          this.state.activeDrag =
            hitEn.action === 'resize'
              ? { type: 'enemyResize', enemyId: hitEn.enemy.id }
              : {
                  type: 'enemy',
                  enemyId: hitEn.enemy.id,
                  offsetX: hitEn.enemy.x - pt.x,
                  offsetY: hitEn.enemy.y - pt.y,
                };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitObs = this._hitTestObstacle(pt, scene);
        if (hitObs) {
          this.state.selectedObstacleId = hitObs.obstacle.id;
          this.state.popoverTargetType = 'obstacle';
          this.state.showTargetPopover = true;
          if (hitObs.action === 'extend') {
            const originObs = this.state.obstacles.find((o) => o.id === hitObs.obstacle.id);
            const aspect = ar.height > 0 ? ar.width / ar.height : MS_ARENA_W_TO_H;
            const initial = originObs
              ? Physics.computeBlockExtendSlots(originObs, hitObs.dir, 1, aspect, this.state.obstacles, MAX_OBSTACLES)
              : { slots: [] };
            this.state.activeDrag = {
              type: 'blockExtend',
              obstacleId: hitObs.obstacle.id,
              dir: hitObs.dir,
              startPt: pt,
              dragged: false,
              steps: 1,
              previewSlots: initial.slots,
            };
            this.canvas.style.cursor = 'grabbing';
          } else if (hitObs.action === 'resize') {
            this.state.activeDrag = { type: 'obstacleResize', obstacleId: hitObs.obstacle.id };
          } else {
            this.state.activeDrag = {
              type: 'obstacle',
              obstacleId: hitObs.obstacle.id,
              offsetX: hitObs.obstacle.cx - pt.x,
              offsetY: hitObs.obstacle.cy - pt.y,
            };
          }
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitPuw = this._hitTestPuw(pt, scene);
        if (hitPuw) {
          this.state.selectedPuwId = hitPuw.puw.id;
          this.state.popoverTargetType = 'puw';
          this.state.showTargetPopover = true;
          this.state.activeDrag = {
            type: hitPuw.action === 'move' ? 'puw' : hitPuw.action === 'resizeStart' ? 'puwResizeStart' : 'puwResizeEnd',
            puwId: hitPuw.puw.id,
          };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitVc = this._hitTestVisionBase(pt, scene);
        if (hitVc) {
          this.state.selectedVisionBaseId = hitVc.id;
          this.state.popoverTargetType = 'vision_base';
          this.state.showTargetPopover = false;
          this.state.activeDrag = {
            type: 'visionBase',
            vcId: hitVc.id,
            offsetX: hitVc.cx - pt.x,
            offsetY: hitVc.cy - pt.y,
          };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitAl = this._hitTestAlly(pt, scene);
        if (hitAl) {
          this.state.selectedAllyId = hitAl.id;
          this.state.activeDrag = {
            type: 'ally',
            allyId: hitAl.id,
            offsetX: hitAl.x - pt.x,
            offsetY: hitAl.y - pt.y,
          };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitLp = this._hitTestLauncherPanel(pt, scene);
        if (hitLp) {
          this.state.selectedLauncherPanelId = hitLp.id;
          this.state.popoverTargetType = 'launcher_panel';
          this.state.showTargetPopover = true;
          this.state.activeDrag = {
            type: 'launcherPanel',
            lpId: hitLp.id,
            offsetX: hitLp.cx - pt.x,
            offsetY: hitLp.cy - pt.y,
          };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitTn = this._hitTestTunnel(pt, scene);
        if (hitTn) {
          this.state.selectedTunnelId = hitTn.id;
          this.state.popoverTargetType = 'tunnel';
          this.state.showTargetPopover = true;
          this.state.activeDrag = {
            type: 'tunnel',
            tnId: hitTn.id,
            offsetX: hitTn.x - pt.x,
            offsetY: hitTn.y - pt.y,
          };
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const hitDl = this._hitTestDetectionLine(pt, scene);
        if (hitDl) {
          this.state.selectedDetectionLineId = hitDl.dl.id;
          this.state.popoverTargetType = 'detection_line';
          this.state.showTargetPopover = true;
          if (hitDl.action === 'end1' || hitDl.action === 'end2') {
            this.state.activeDrag = {
              type: hitDl.action === 'end1' ? 'dlEnd1' : 'dlEnd2',
              dlId: hitDl.dl.id,
            };
          } else {
            this.state.activeDrag = {
              type: 'dlMove',
              dlId: hitDl.dl.id,
              startPt: pt,
              origU1: hitDl.dl.u1,
              origV1: hitDl.dl.v1,
              origU2: hitDl.dl.u2,
              origV2: hitDl.dl.v2,
            };
          }
          canvas.setPointerCapture(e.pointerId);
          this.renderNow();
          return;
        }

        const overAimHandle =
          this.state.showTrajectory !== false &&
          scene.handlePos &&
          Math.hypot(pt.x - scene.handlePos.x, pt.y - scene.handlePos.y) <= 26;

        if (this.state.viewZoom > 1.01 && !overAimHandle) {
          this.state.activeDrag = {
            type: 'pan',
            startPt: pt,
            startPanX: this.state.viewPanX,
            startPanY: this.state.viewPanY,
          };
          canvas.setPointerCapture(e.pointerId);
          this.canvas.style.cursor = 'grabbing';
          return;
        }

        this.state.activeDrag = { type: 'aim' };
        canvas.setPointerCapture(e.pointerId);
        this._updateAimFromPointer(pt, scene, e.shiftKey);
      });

      canvas.addEventListener('pointermove', (e) => {
        const scene = this.lastScene || this._computeScene();
        const pt = this._getPointerCanvasPos(e);

        if (!this.state.activeDrag) {
          this._updateCursorStyle(pt, scene);
          return;
        }

        const drag = this.state.activeDrag;
        const ar = scene.arenaRect;

        if (drag.type === 'pan') {
          this.state.viewPanX = drag.startPanX + (pt.x - drag.startPt.x);
          this.state.viewPanY = drag.startPanY + (pt.y - drag.startPt.y);
          this.renderNow();
        } else if (drag.type === 'panOrPlace') {
          const moveDist = Math.hypot(pt.x - drag.startPt.x, pt.y - drag.startPt.y);
          if (!drag.isPanning && moveDist > 5) {
            drag.isPanning = true;
            this.canvas.style.cursor = 'grabbing';
          }
          if (drag.isPanning) {
            this.state.viewPanX = drag.startPanX + (pt.x - drag.startPt.x);
            this.state.viewPanY = drag.startPanY + (pt.y - drag.startPt.y);
            this.renderNow();
          }
        } else if (drag.type === 'wall') {
          this._updateWallFromDrag(pt, scene.mediaRect, drag, e.shiftKey);
        } else if (drag.type === 'ball') {
          const nx = pt.x + drag.offsetX;
          const ny = pt.y + drag.offsetY;
          this.state.ballNorm.u = Physics.clamp((nx - ar.x) / ar.width, 0, 1);
          this.state.ballNorm.v = Physics.clamp((ny - ar.y) / ar.height, 0, 1);
          this._scheduleSave();
          this.renderNow();
        } else if (drag.type === 'targetPin') {
          const pin = this.state.targetPins.find((p) => p.id === drag.pinId);
          if (pin) {
            pin.u = Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98);
            pin.v = Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98);
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'targetPinResize') {
          const pin = this.state.targetPins.find((p) => p.id === drag.pinId);
          if (pin) {
            const cx = ar.x + pin.u * ar.width;
            const cy = ar.y + pin.v * ar.height;
            pin.radiusPct = Number(Physics.clamp((Math.hypot(pt.x - cx, pt.y - cy) / ar.width) * 100, 0.8, 40.0).toFixed(1));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'enemy') {
          const en = this.state.enemies.find((it) => it.id === drag.enemyId);
          if (en) {
            en.u = Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98);
            en.v = Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98);
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'enemyResize') {
          const en = this.state.enemies.find((it) => it.id === drag.enemyId);
          if (en) {
            const cx = ar.x + en.u * ar.width;
            const cy = ar.y + en.v * ar.height;
            en.radiusPct = Number(Physics.clamp((Math.hypot(pt.x - cx, pt.y - cy) / ar.width) * 100, 2.0, 40.0).toFixed(1));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'pickup') {
          const pk = this.state.pickups.find((p) => p.id === drag.pickupId);
          if (pk) {
            pk.u = Number(Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98).toFixed(4));
            pk.v = Number(Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'obstacle') {
          const obs = this.state.obstacles.find((o) => o.id === drag.obstacleId);
          if (obs) {
            obs.u = Number(Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98).toFixed(4));
            obs.v = Number(Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'obstacleResize') {
          const obs = this.state.obstacles.find((o) => o.id === drag.obstacleId);
          if (obs && obs.kind !== 'energy_container') {
            const cx = ar.x + obs.u * ar.width;
            const cy = ar.y + obs.v * ar.height;
            const halfSize = Math.max(6, Math.max(Math.abs(pt.x - cx), Math.abs(pt.y - cy)));
            obs.sizePct = Number(Physics.clamp(((halfSize * 2) / ar.width) * 100, 6.0, 25.0).toFixed(2));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'blockExtend') {
          const originObs = this.state.obstacles.find((o) => o.id === drag.obstacleId && o.kind !== 'energy_container');
          const originPx = (scene.obstaclesPx || []).find((o) => o.id === drag.obstacleId);
          if (originObs && originPx) {
            if (!drag.dragged && Math.hypot(pt.x - drag.startPt.x, pt.y - drag.startPt.y) >= 5) {
              drag.dragged = true;
            }
            const tilePx = Math.max(12, originPx.width);
            const stepPx = tilePx * (1 + (Physics.BLOCK_EXTEND_GAP_RATIO || 0.05));
            const distAlongDir =
              drag.dir === 'right'
                ? pt.x - originPx.cx
                : drag.dir === 'left'
                  ? originPx.cx - pt.x
                  : drag.dir === 'down'
                    ? pt.y - originPx.cy
                    : originPx.cy - pt.y;
            const steps = drag.dragged
              ? (distAlongDir > tilePx * 0.5 ? Math.ceil((distAlongDir - tilePx * 0.5) / stepPx) : 0)
              : 1;
            const aspect = ar.height > 0 ? ar.width / ar.height : MS_ARENA_W_TO_H;
            const res = Physics.computeBlockExtendSlots(
              originObs,
              drag.dir,
              steps,
              aspect,
              this.state.obstacles,
              MAX_OBSTACLES
            );
            drag.steps = steps;
            drag.previewSlots = res.slots;
            this.renderNow();
          }
        } else if (drag.type === 'puw') {
          const pw = (this.state.puws || []).find((w) => w.id === drag.puwId);
          if (pw) {
            const u = Physics.clamp((pt.x - ar.x) / ar.width, 0, 1);
            const v = Physics.clamp((pt.y - ar.y) / ar.height, 0, 1);
            const snapped = this._snapToNearestWall(u, v, pw.lengthPct);
            pw.wall = snapped.wall;
            pw.pos = snapped.pos;
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'puwResizeStart' || drag.type === 'puwResizeEnd') {
          const pw = (this.state.puws || []).find((w) => w.id === drag.puwId);
          if (pw) {
            const isHoriz = pw.wall === 'top' || pw.wall === 'bottom';
            const coord = isHoriz
              ? Physics.clamp((pt.x - ar.x) / ar.width, 0, 1)
              : Physics.clamp((pt.y - ar.y) / ar.height, 0, 1);
            let sN = pw.pos - pw.lengthPct / 2;
            let eN = pw.pos + pw.lengthPct / 2;
            if (drag.type === 'puwResizeStart') {
              sN = Physics.clamp(coord, 0, Math.max(0, eN - 0.08));
            } else {
              eN = Physics.clamp(coord, Math.min(1, sN + 0.08), 1);
            }
            pw.lengthPct = Number(Physics.clamp(eN - sN, 0.08, 1.0).toFixed(4));
            pw.pos = Number(Physics.clamp((sN + eN) / 2, pw.lengthPct / 2, 1 - pw.lengthPct / 2).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'visionBase') {
          const vc = (this.state.visionBases || []).find((v) => v.id === drag.vcId);
          if (vc) {
            vc.u = Number(Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98).toFixed(4));
            vc.v = Number(Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'ally') {
          const al = (this.state.allies || []).find((a) => a.id === drag.allyId);
          if (al) {
            al.u = Number(Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98).toFixed(4));
            al.v = Number(Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'launcherPanel') {
          const lp = (this.state.launcherPanels || []).find((p) => p.id === drag.lpId);
          if (lp) {
            lp.u = Number(Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98).toFixed(4));
            lp.v = Number(Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'tunnel') {
          const tn = (this.state.tunnels || []).find((t) => t.id === drag.tnId);
          if (tn) {
            tn.u = Number(Physics.clamp((pt.x + drag.offsetX - ar.x) / ar.width, 0.02, 0.98).toFixed(4));
            tn.v = Number(Physics.clamp((pt.y + drag.offsetY - ar.y) / ar.height, 0.02, 0.98).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'dlMove') {
          const dl = (this.state.detectionLines || []).find((d) => d.id === drag.dlId);
          if (dl) {
            let du = (pt.x - drag.startPt.x) / ar.width;
            let dv = (pt.y - drag.startPt.y) / ar.height;
            const minU = Math.min(drag.origU1, drag.origU2);
            const maxU = Math.max(drag.origU1, drag.origU2);
            const minV = Math.min(drag.origV1, drag.origV2);
            const maxV = Math.max(drag.origV1, drag.origV2);
            du = Physics.clamp(du, 0.01 - minU, 0.99 - maxU);
            dv = Physics.clamp(dv, 0.01 - minV, 0.99 - maxV);
            dl.u1 = Number((drag.origU1 + du).toFixed(4));
            dl.v1 = Number((drag.origV1 + dv).toFixed(4));
            dl.u2 = Number((drag.origU2 + du).toFixed(4));
            dl.v2 = Number((drag.origV2 + dv).toFixed(4));
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'dlEnd1' || drag.type === 'dlEnd2') {
          const dl = (this.state.detectionLines || []).find((d) => d.id === drag.dlId);
          if (dl) {
            const nu = Physics.clamp((pt.x - ar.x) / ar.width, 0.01, 0.99);
            const nv = Physics.clamp((pt.y - ar.y) / ar.height, 0.01, 0.99);
            const anchorU = drag.type === 'dlEnd1' ? dl.u2 : dl.u1;
            const anchorV = drag.type === 'dlEnd1' ? dl.v2 : dl.v1;
            let dxPx = (nu - anchorU) * ar.width;
            let dyPx = (nv - anchorV) * ar.height;
            if (e.shiftKey) {
              // Hold Shift to snap Detection Line orientation to clean 15° steps
              const len = Math.hypot(dxPx, dyPx);
              const snappedRad = (Math.round(((Math.atan2(dyPx, dxPx) * 180) / Math.PI) / 15) * 15 * Math.PI) / 180;
              dxPx = Math.cos(snappedRad) * len;
              dyPx = Math.sin(snappedRad) * len;
            }
            const distPx = Math.hypot(dxPx, dyPx);
            const minPx = Math.max(12, ar.width * 0.08);
            let finalU = anchorU + dxPx / ar.width;
            let finalV = anchorV + dyPx / ar.height;
            if (distPx < minPx && distPx > 1e-4) {
              finalU = anchorU + ((dxPx / distPx) * minPx) / ar.width;
              finalV = anchorV + ((dyPx / distPx) * minPx) / ar.height;
            }
            finalU = Number(Physics.clamp(finalU, 0.01, 0.99).toFixed(4));
            finalV = Number(Physics.clamp(finalV, 0.01, 0.99).toFixed(4));
            if (drag.type === 'dlEnd1') {
              dl.u1 = finalU;
              dl.v1 = finalV;
            } else {
              dl.u2 = finalU;
              dl.v2 = finalV;
            }
            this._scheduleSave();
            this.renderNow();
          }
        } else if (drag.type === 'aim') {
          this._updateAimFromPointer(pt, scene, e.shiftKey);
        }
      });

      const endDrag = (e) => {
        if (this.state.activeDrag) {
          const finished = this.state.activeDrag;
          this.state.activeDrag = null;
          if (canvas.hasPointerCapture && canvas.hasPointerCapture(e.pointerId)) {
            canvas.releasePointerCapture(e.pointerId);
          }

          if (finished.type === 'blockExtend' && e.type === 'pointerup') {
            if (!finished.dragged) {
              this.extendBlockInDirection(finished.obstacleId, finished.dir, 1);
            } else if (finished.previewSlots && finished.previewSlots.length > 0) {
              this._commitBlockExtendSlots(finished.obstacleId, finished.previewSlots, finished.dir);
            } else {
              this.renderNow();
            }
            return;
          }

          if (finished.type === 'panOrPlace' && !finished.isPanning && e.type === 'pointerup') {
            const scene = this.lastScene || this._computeScene();
            const ar = scene.arenaRect;
            const pt = this._getPointerCanvasPos(e);
            const u = Physics.clamp((pt.x - ar.x) / ar.width, 0.02, 0.98);
            const v = Physics.clamp((pt.y - ar.y) / ar.height, 0.02, 0.98);
            this._placeWithTool(finished.tool, u, v);
            return;
          }

          this._scheduleSave();
          this.renderNow();
        }
      };

      canvas.addEventListener('pointerup', endDrag);
      canvas.addEventListener('pointercancel', endDrag);
    }

    _updateAimFromPointer(pt, scene, snapShift) {
      const start = scene.trajectory.clampedStart;
      if (Math.hypot(pt.x - start.x, pt.y - start.y) < 6) return;

      let angle = Physics.angleFromPoints(start, pt);
      if (snapShift) {
        angle = Math.round(angle / 5) * 5;
      }
      this.setAngle(angle);
    }

    _updateWallFromDrag(pt, mediaRect, drag, unlockShift) {
      const minSpan = 0.15;
      const u = Physics.clamp((pt.x - mediaRect.x) / mediaRect.width, 0, 1);
      const v = Physics.clamp((pt.y - mediaRect.y) / mediaRect.height, 0, 1);
      const an = this.state.arenaNorm;
      const mw = Math.max(1, mediaRect.width);
      const mh = Math.max(1, mediaRect.height);
      const lockRatio = !unlockShift;

      if (drag.handle === 'move') {
        const du = (pt.x - drag.startPt.x) / mw;
        const dv = (pt.y - drag.startPt.y) / mh;
        const w = drag.startArena.right - drag.startArena.left;
        const h = drag.startArena.bottom - drag.startArena.top;
        const newLeft = Physics.clamp(drag.startArena.left + du, 0, 1 - w);
        const newTop = Physics.clamp(drag.startArena.top + dv, 0, 1 - h);
        an.left = newLeft;
        an.right = newLeft + w;
        an.top = newTop;
        an.bottom = newTop + h;
      } else if (lockRatio) {
        const s = drag.startArena;
        const maxWNorm = Math.min(1, (mh * MS_ARENA_W_TO_H) / mw);
        const minWNorm = Math.min(maxWNorm, Math.max(minSpan, (minSpan * mh * MS_ARENA_W_TO_H) / mw));
        const hFromW = (wN) => (wN * mw * MS_ARENA_H_TO_W) / mh;

        let newLeft = s.left;
        let newRight = s.right;
        let newTop = s.top;
        let newBottom = s.bottom;

        if (drag.handle === 'left' || drag.handle === 'right') {
          const cy = (s.top + s.bottom) / 2;
          if (drag.handle === 'left') {
            newLeft = Physics.clamp(u, Math.max(0, s.right - maxWNorm), s.right - minWNorm);
            newRight = s.right;
          } else {
            newLeft = s.left;
            newRight = Physics.clamp(u, s.left + minWNorm, Math.min(1, s.left + maxWNorm));
          }
          const hN = hFromW(newRight - newLeft);
          newTop = Physics.clamp(cy - hN / 2, 0, Math.max(0, 1 - hN));
          newBottom = newTop + hN;
        } else if (drag.handle === 'top' || drag.handle === 'bottom') {
          const cx = (s.left + s.right) / 2;
          const maxHNorm = hFromW(maxWNorm);
          const minHNorm = hFromW(minWNorm);
          if (drag.handle === 'top') {
            newTop = Physics.clamp(v, Math.max(0, s.bottom - maxHNorm), s.bottom - minHNorm);
            newBottom = s.bottom;
          } else {
            newTop = s.top;
            newBottom = Physics.clamp(v, s.top + minHNorm, Math.min(1, s.top + maxHNorm));
          }
          const wN = ((newBottom - newTop) * mh * MS_ARENA_W_TO_H) / mw;
          newLeft = Physics.clamp(cx - wN / 2, 0, Math.max(0, 1 - wN));
          newRight = newLeft + wN;
        } else {
          const pinX = drag.handle.includes('l') ? s.right : s.left;
          const pinY = drag.handle.includes('t') ? s.bottom : s.top;
          const dirX = drag.handle.includes('l') ? -1 : 1;
          const dirY = drag.handle.includes('t') ? -1 : 1;
          const availW = dirX < 0 ? pinX : 1 - pinX;
          const availH = dirY < 0 ? pinY : 1 - pinY;
          const cornerMaxW = Math.min(availW, (availH * mh * MS_ARENA_W_TO_H) / mw);
          const cornerMinW = Math.min(cornerMaxW, minWNorm);
          const rawW = dirX < 0 ? pinX - u : u - pinX;
          const rawWFromY = ((dirY < 0 ? pinY - v : v - pinY) * mh * MS_ARENA_W_TO_H) / mw;
          const wN = Physics.clamp((rawW + rawWFromY) / 2, cornerMinW, cornerMaxW);
          const hN = hFromW(wN);
          newLeft = dirX < 0 ? pinX - wN : pinX;
          newRight = dirX < 0 ? pinX : pinX + wN;
          newTop = dirY < 0 ? pinY - hN : pinY;
          newBottom = dirY < 0 ? pinY : pinY + hN;
        }

        an.left = Physics.clamp(newLeft, 0, 1);
        an.right = Physics.clamp(newRight, 0, 1);
        an.top = Physics.clamp(newTop, 0, 1);
        an.bottom = Physics.clamp(newBottom, 0, 1);
      } else {
        if (drag.handle.includes('l') || drag.handle === 'left') an.left = Physics.clamp(u, 0, an.right - minSpan);
        if (drag.handle.includes('r') || drag.handle === 'right') an.right = Physics.clamp(u, an.left + minSpan, 1);
        if (drag.handle.includes('t') || drag.handle === 'top') an.top = Physics.clamp(v, 0, an.bottom - minSpan);
        if (drag.handle.includes('b') || drag.handle === 'bottom') an.bottom = Physics.clamp(v, an.top + minSpan, 1);
      }

      this._scheduleSave();
      this.renderNow();
    }

    _updateCursorStyle(pt, scene) {
      if (this.state.spacePanning) {
        this.canvas.style.cursor = 'grab';
        return;
      }

      if (this.state.editWalls) {
        const h = this._hitTestWallHandle(pt, scene.arenaRect);
        const map = {
          tl: 'nwse-resize',
          br: 'nwse-resize',
          tr: 'nesw-resize',
          bl: 'nesw-resize',
          top: 'ns-resize',
          bottom: 'ns-resize',
          left: 'ew-resize',
          right: 'ew-resize',
          move: 'move',
        };
        this.canvas.style.cursor = (h && map[h]) || (this.state.viewZoom > 1.01 ? 'grab' : 'default');
        return;
      }

      if (['set_target', 'add_enemy', 'add_shield', 'add_fan_shield', 'add_block', 'add_ec', 'add_photon', 'add_mine', 'add_panel_buff', 'add_panel_debuff', 'add_panel_type', 'add_panel_invis', 'add_puw', 'add_vision_base', 'add_tunnel', 'add_detection_line'].includes(this.state.interactionTool)) {
        this.canvas.style.cursor = 'copy';
        return;
      }

      if (this.state.aimOnlyMode) {
        this.canvas.style.cursor = 'crosshair';
        return;
      }

      const start = scene.trajectory.clampedStart;
      const distBall = Math.hypot(pt.x - start.x, pt.y - start.y);
      const ballHitR = Math.max(24, scene.trajectory.ballRadius + 8);
      const overAimHandle =
        this.state.showTrajectory !== false &&
        scene.handlePos &&
        Math.hypot(pt.x - scene.handlePos.x, pt.y - scene.handlePos.y) <= 24;

      if (!!this.state.aimHandleHovered !== !!overAimHandle) {
        this.state.aimHandleHovered = !!overAimHandle;
        this.renderNow();
      }

      const hitPin = this._hitTestTargetPin(pt, scene);
      const hitPk = this._hitTestPickup(pt, scene);
      const hitEn = this._hitTestEnemy(pt, scene);
      const hitObs = this._hitTestObstacle(pt, scene);
      const hitPuw = this._hitTestPuw(pt, scene);
      const hitVc = this._hitTestVisionBase(pt, scene);
      const hitAl = this._hitTestAlly(pt, scene);
      const hitLp = this._hitTestLauncherPanel(pt, scene);
      const hitTn = this._hitTestTunnel(pt, scene);
      const hitDl = this._hitTestDetectionLine(pt, scene);

      const nextHoverExt =
        !overAimHandle && hitObs && hitObs.action === 'extend'
          ? { obstacleId: hitObs.obstacle.id, dir: hitObs.dir }
          : null;
      const prevHoverExt = this._hoveredBlockExtend;
      const hoverChanged =
        (!!prevHoverExt !== !!nextHoverExt) ||
        (prevHoverExt && nextHoverExt && (prevHoverExt.obstacleId !== nextHoverExt.obstacleId || prevHoverExt.dir !== nextHoverExt.dir));
      if (hoverChanged) {
        this._hoveredBlockExtend = nextHoverExt;
        this.renderNow();
      }

      if (distBall <= ballHitR) {
        this.canvas.style.cursor = 'grab';
      } else if (overAimHandle) {
        this.canvas.style.cursor = 'crosshair';
      } else if (hitPin) {
        this.canvas.style.cursor = hitPin.action === 'resize' ? 'ew-resize' : 'grab';
      } else if (hitPk) {
        this.canvas.style.cursor = 'grab';
      } else if (hitEn) {
        this.canvas.style.cursor = hitEn.action === 'resize' ? 'ew-resize' : 'grab';
      } else if (hitObs) {
        this.canvas.style.cursor =
          hitObs.action === 'extend'
            ? (hitObs.dir === 'left' || hitObs.dir === 'right' ? 'ew-resize' : 'ns-resize')
            : hitObs.action === 'resize'
              ? 'nwse-resize'
              : 'grab';
      } else if (hitPuw) {
        const isHoriz = hitPuw.puw.wall === 'top' || hitPuw.puw.wall === 'bottom';
        this.canvas.style.cursor = hitPuw.action === 'move' ? 'grab' : isHoriz ? 'ew-resize' : 'ns-resize';
      } else if (hitVc || hitAl || hitLp) {
        this.canvas.style.cursor = 'grab';
      } else if (hitTn) {
        this.canvas.style.cursor = 'grab';
      } else if (hitDl) {
        this.canvas.style.cursor = hitDl.action === 'move' ? 'grab' : 'crosshair';
      } else if (overAimHandle) {
        this.canvas.style.cursor = 'crosshair';
      } else if (this.state.viewZoom > 1.01) {
        this.canvas.style.cursor = 'grab';
      } else {
        this.canvas.style.cursor = 'crosshair';
      }
    }

    _bindDragDropAndPaste() {
      global.addEventListener('paste', (e) => {
        if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
        const handled = this.backdrop.handlePasteEvent(e);
        if (handled) e.preventDefault();
      });

      let dragDepth = 0;
      const dz = this.dom.dropZone;

      dz.addEventListener('dragenter', (e) => {
        e.preventDefault();
        dragDepth += 1;
        this.dom.dropOverlay.classList.remove('hidden');
      });

      dz.addEventListener('dragover', (e) => {
        e.preventDefault();
      });

      dz.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) this.dom.dropOverlay.classList.add('hidden');
      });

      dz.addEventListener('drop', (e) => {
        e.preventDefault();
        dragDepth = 0;
        this.dom.dropOverlay.classList.add('hidden');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) this.backdrop.loadFile(file);
      });
    }

    _bindKeyboard() {
      global.addEventListener('keydown', (e) => {
        const tag = document.activeElement && document.activeElement.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;

        if (e.key === 'Delete' || e.key === 'Backspace') {
          if (this.state.popoverTargetType === 'detection_line' && this.state.selectedDetectionLineId) {
            e.preventDefault();
            this.removeDetectionLine(this.state.selectedDetectionLineId);
            return;
          }
          if (this.state.popoverTargetType === 'puw' && this.state.selectedPuwId) {
            e.preventDefault();
            this.removePuw(this.state.selectedPuwId);
            return;
          }
          if (this.state.popoverTargetType === 'tunnel' && this.state.selectedTunnelId) {
            e.preventDefault();
            this.removeTunnel(this.state.selectedTunnelId);
            return;
          }
          if (this.state.popoverTargetType === 'vision_base' && this.state.selectedVisionBaseId) {
            e.preventDefault();
            this.removeVisionBase(this.state.selectedVisionBaseId);
            return;
          }
          if (this.state.popoverTargetType === 'pickup' && this.state.selectedPickupId) {
            e.preventDefault();
            this.removePickup(this.state.selectedPickupId);
            return;
          }
          if (this.state.popoverTargetType === 'enemy' && this.state.selectedEnemyId) {
            e.preventDefault();
            this.removeEnemy(this.state.selectedEnemyId);
            return;
          }
          if (this.state.popoverTargetType === 'obstacle' && this.state.selectedObstacleId) {
            e.preventDefault();
            this.removeObstacle(this.state.selectedObstacleId);
            return;
          }
          if (this.state.popoverTargetType === 'target' && this.state.selectedTargetPinId) {
            e.preventDefault();
            this.removeTargetPin(this.state.selectedTargetPinId);
            return;
          }
        }

        const stepAngle = e.shiftKey ? 1 : 0.1;
        const stepPos = e.shiftKey ? 0.025 : 0.006;

        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          this.setAngle(this.state.angleDeg + stepAngle);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          this.setAngle(this.state.angleDeg - stepAngle);
        } else if (e.key === 'w' || e.key === 'W') {
          this.state.ballNorm.v = Physics.clamp(this.state.ballNorm.v - stepPos, 0, 1);
          this._scheduleSave();
          this.renderNow();
        } else if (e.key === 's' || e.key === 'S') {
          this.state.ballNorm.v = Physics.clamp(this.state.ballNorm.v + stepPos, 0, 1);
          this._scheduleSave();
          this.renderNow();
        } else if (e.key === 'a' || e.key === 'A') {
          this.state.ballNorm.u = Physics.clamp(this.state.ballNorm.u - stepPos, 0, 1);
          this._scheduleSave();
          this.renderNow();
        } else if (e.key === 'd' || e.key === 'D') {
          this.state.ballNorm.u = Physics.clamp(this.state.ballNorm.u + stepPos, 0, 1);
          this._scheduleSave();
          this.renderNow();
        } else if (e.key === '+' || e.key === '=') {
          this.setBounces(this.state.maxBounces + 1);
        } else if (e.key === '-' || e.key === '_') {
          this.setBounces(this.state.maxBounces - 1);
        } else if (e.key === 'l' || e.key === 'L') {
          this.state.showTrajectory = !this.state.showTrajectory;
          this._syncControlsFromState();
          this._scheduleSave();
          this.renderNow();
        } else if (e.key === 't' || e.key === 'T') {
          this.setInteractionTool(this.state.interactionTool === 'set_target' ? 'aim' : 'set_target');
        } else if (e.key === 'e' || e.key === 'E') {
          this.setInteractionTool(this.state.interactionTool === 'add_enemy' ? 'aim' : 'add_enemy');
        } else if (e.key === 'r' || e.key === 'R') {
          this.setMonsterType(this.state.monsterType === 'reflect' ? 'pierce' : 'reflect');
        } else if (e.key === 'f' || e.key === 'F') {
          this.runActiveAllyLock({ silent: false });
        } else if ((e.key === 'v' || e.key === 'V') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (this.state.visionBases && this.state.visionBases.length > 0) {
            const visCount =
              this.lastScene && this.lastScene.visionEval && Array.isArray(this.lastScene.visionEval.visions)
                ? this.lastScene.visionEval.visions.length
                : 0;
            const allKeys = ['ally'];
            for (let i = 0; i < visCount; i++) allKeys.push(`v:${i}`);
            const states = [
              [],
              ...allKeys.map((keep) => allKeys.filter((k) => k !== keep)),
            ];
            const curSig = (this.state.visionHiddenPaths || []).slice().sort().join(',');
            let curIdx = states.findIndex((st) => st.slice().sort().join(',') === curSig);
            if (curIdx < 0) curIdx = 0;
            this.state.visionHiddenPaths = states[(curIdx + 1) % states.length];
            this.state.hoveredVisionPathView = null;
            this.renderNow();
          }
        } else if (e.key === 'q' || e.key === 'Q') {
          this.setAimOnlyMode(!this.state.aimOnlyMode);
        } else if (e.key === ' ') {
          e.preventDefault();
          if (!this.state.spacePanning) {
            this.state.spacePanning = true;
            this.canvas.style.cursor = 'grab';
          }
        } else if (e.key === 'Escape') {
          if (this.isStageLibOpen) {
            this.closeStageLibrary();
          } else if (this.state.aimOnlyMode) {
            this.setAimOnlyMode(false);
          } else if (['set_target', 'add_enemy', 'add_shield', 'add_fan_shield', 'add_ally', 'add_block', 'add_ec', 'add_photon', 'add_mine', 'add_panel_buff', 'add_panel_debuff', 'add_panel_type', 'add_panel_invis', 'add_puw', 'add_vision_base', 'add_tunnel', 'add_detection_line', 'add_launcher_panel'].includes(this.state.interactionTool)) {
            this.setInteractionTool('aim');
          } else if (this.state.showTargetPopover) {
            this.state.showTargetPopover = false;
            this.dom.targetSizePopover.classList.add('hidden');
          }
        }
      });

      global.addEventListener('keyup', (e) => {
        if (e.key === ' ' && this.state.spacePanning) {
          this.state.spacePanning = false;
          this.canvas.style.cursor = 'crosshair';
        }
      });
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    global.strikeLineApp = new StrikeLineApp();
  });
})(window);
