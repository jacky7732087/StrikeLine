(function (global) {
  'use strict';

  const MSAssistant = (global.MSAssistant = global.MSAssistant || {});

  const LIB_STORAGE_KEY = 'strikeline_stage_library_v11';
  const CLOUD_STORAGE_KEY = 'strikeline_cloud_sync_v11';
  const SCHEMA_VERSION = 11;
  const GIST_FILENAME = 'strikeline-stages.json';
  const MAX_STAGES = 200;
  const MAX_FOLDERS = 120;

  function sanitizeFolderEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const now = Date.now();
    const id =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 80)
        : `fld_${now}_${Math.floor(Math.random() * 10000)}`;
    const name =
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 64)
        : 'Untitled Stage';
    const rawParent = typeof raw.parentId === 'string' && raw.parentId.trim() ? raw.parentId.trim().slice(0, 80) : null;
    const parentId = rawParent && rawParent !== id ? rawParent : null;
    const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now;
    const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
    return { id, name, parentId, createdAt, updatedAt };
  }

  function buildFolderEntry(opts) {
    const now = Date.now();
    const id =
      typeof opts.id === 'string' && opts.id.trim()
        ? opts.id.trim()
        : `fld_${now}_${Math.floor(Math.random() * 10000)}`;
    const rawParent = typeof opts.parentId === 'string' && opts.parentId.trim() ? opts.parentId.trim().slice(0, 80) : null;
    const parentId = rawParent && rawParent !== id ? rawParent : null;
    return {
      id,
      name: (opts.name || '').trim().slice(0, 64) || 'Untitled Stage',
      parentId,
      createdAt: Number.isFinite(Number(opts.existingCreatedAt)) ? Number(opts.existingCreatedAt) : now,
      updatedAt: now,
    };
  }

  function getFolderDescendantIds(folders, rootFolderId) {
    const list = Array.isArray(folders) ? folders : [];
    const out = [];
    const seen = new Set();
    const queue = [rootFolderId];
    while (queue.length > 0) {
      const cur = queue.shift();
      if (!cur || seen.has(cur)) continue;
      seen.add(cur);
      out.push(cur);
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        if (f && f.parentId === cur && !seen.has(f.id)) {
          queue.push(f.id);
        }
      }
    }
    return out;
  }

  function getFolderAncestorChain(folders, folderId) {
    const list = Array.isArray(folders) ? folders : [];
    const byId = new Map();
    for (let i = 0; i < list.length; i++) {
      if (list[i] && list[i].id) byId.set(list[i].id, list[i]);
    }
    const chain = [];
    const visited = new Set();
    let cur = byId.get(folderId);
    while (cur && !visited.has(cur.id)) {
      visited.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? byId.get(cur.parentId) : null;
    }
    return chain;
  }

  function getFolderPathName(folders, folderId) {
    const chain = getFolderAncestorChain(folders, folderId);
    return chain.map((f) => f.name).join(' / ');
  }

  function buildFolderTreeList(folders) {
    const list = Array.isArray(folders) ? folders : [];
    const byId = new Map();
    const childrenByParent = new Map();
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!f || !f.id) continue;
      byId.set(f.id, f);
    }
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (!f || !f.id) continue;
      const pid = f.parentId && byId.has(f.parentId) && f.parentId !== f.id ? f.parentId : '__root__';
      if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
      childrenByParent.get(pid).push(f);
    }
    childrenByParent.forEach((arr) => {
      arr.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
    });
    const out = [];
    const visited = new Set();
    const walk = (pid, depth, prefix) => {
      const kids = childrenByParent.get(pid) || [];
      for (let i = 0; i < kids.length; i++) {
        const f = kids[i];
        if (visited.has(f.id)) continue;
        visited.add(f.id);
        const pathName = prefix ? `${prefix} / ${f.name}` : f.name;
        out.push({ folder: f, depth, pathName });
        walk(f.id, depth + 1, pathName);
      }
    };
    walk('__root__', 0, '');
    return out;
  }

  function getValidMoveTargets(folders, folderId) {
    const excluded = new Set(getFolderDescendantIds(folders, folderId));
    return buildFolderTreeList(folders).filter((it) => !excluded.has(it.folder.id));
  }

  function moveFolderInLibrary(lib, folderId, targetParentId) {
    const clean = sanitizeLibrary(lib);
    const nextParent =
      typeof targetParentId === 'string' && targetParentId.trim()
        ? targetParentId.trim()
        : null;
    const folder = clean.folders.find((f) => f.id === folderId);
    if (!folder) {
      return { ok: false, error: 'Folder not found.' };
    }
    const subtree = new Set(getFolderDescendantIds(clean.folders, folderId));
    if (nextParent && subtree.has(nextParent)) {
      return { ok: false, error: 'Cannot move a folder into itself or one of its own subfolders.' };
    }
    if (nextParent && !clean.folders.some((f) => f.id === nextParent)) {
      return { ok: false, error: 'Destination folder not found.' };
    }
    if ((folder.parentId || null) === nextParent) {
      return { ok: true, changed: false, library: clean };
    }
    const now = Date.now();
    const updatedFolders = clean.folders.map((f) =>
      f.id === folderId ? { ...f, parentId: nextParent, updatedAt: now } : f
    );
    const nextLib = sanitizeLibrary({
      ...clean,
      folders: updatedFolders,
    });
    return { ok: true, changed: true, library: nextLib };
  }

  function compareBattleNames(a, b) {
    const na = (a && a.name) || '';
    const nb = (b && b.name) || '';
    const cmp = na.localeCompare(nb, undefined, { numeric: true, sensitivity: 'base' });
    if (cmp !== 0) return cmp;
    return ((a && a.createdAt) || 0) - ((b && b.createdAt) || 0);
  }

  function clampNum(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(lo, Math.min(hi, n));
  }

  function deepClone(obj) {
    try {
      return JSON.parse(JSON.stringify(obj));
    } catch (_) {
      return null;
    }
  }

  function sanitizeArenaNorm(an) {
    const def = { left: 0.03, top: 0.145, right: 0.97, bottom: 0.73984 };
    if (!an || typeof an !== 'object') return def;
    const left = clampNum(an.left, 0, 0.85, def.left);
    const top = clampNum(an.top, 0, 0.85, def.top);
    const right = clampNum(an.right, 0.15, 1, def.right);
    const bottom = clampNum(an.bottom, 0.15, 1, def.bottom);
    if (right - left < 0.15 || bottom - top < 0.15) return def;
    return { left, top, right, bottom };
  }

  function sanitizeSnapshot(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const arenaNorm = sanitizeArenaNorm(s.arenaNorm);
    const ballNorm = {
      u: clampNum(s.ballNorm && s.ballNorm.u, 0, 1, 0.32),
      v: clampNum(s.ballNorm && s.ballNorm.v, 0, 1, 0.78),
    };
    const angleDeg = ((Number.isFinite(Number(s.angleDeg)) ? Number(s.angleDeg) : 54.0) % 360 + 360) % 360;
    const maxBounces = Math.round(clampNum(s.maxBounces, 0, 12, 5));
    const monsterType = s.monsterType === 'reflect' ? 'reflect' : 'pierce';
    const antiBlock = s.antiBlock !== undefined ? !!s.antiBlock : true;
    const ssMode = !!s.ssMode;
    const validWallModes = ['default', 'power_change', 'hit_charge', 'slip_change'];
    const validWalls = ['top', 'right', 'bottom', 'left'];
    const wallMode = validWallModes.includes(s.wallMode) ? s.wallMode : 'default';
    const pcwStartLevel = Math.round(clampNum(s.pcwStartLevel, 1, 3, 1));
    const scwStartSide = validWalls.includes(s.scwStartSide) ? s.scwStartSide : 'left';

    const targetPins = Array.isArray(s.targetPins)
      ? s.targetPins
          .filter((p) => p && Number.isFinite(Number(p.u)) && Number.isFinite(Number(p.v)))
          .slice(0, 8)
          .map((p, idx) => ({
            id: typeof p.id === 'string' && p.id ? p.id : `tp_${idx}`,
            u: clampNum(p.u, 0.02, 0.98, 0.5),
            v: clampNum(p.v, 0.02, 0.98, 0.5),
            radiusPct: Number(clampNum(p.radiusPct, 0.8, 40.0, 3.4).toFixed(1)),
            vanishOnHit: !!p.vanishOnHit,
            defeated: !!p.defeated,
            startInvisible: !!p.startInvisible,
          }))
      : [];

    const enemies = Array.isArray(s.enemies)
      ? s.enemies
          .filter((en) => en && Number.isFinite(Number(en.u)) && Number.isFinite(Number(en.v)))
          .slice(0, 18)
          .map((en, idx) => {
            const kind =
              en.kind === 'fan_shield' ? 'fan_shield' : en.kind === 'shield' ? 'shield' : 'enemy';
            const isShieldLike = kind === 'shield' || kind === 'fan_shield';
            const defaultR = kind === 'fan_shield' ? 6.25 : kind === 'shield' ? 5.5 : 8.5;
            const prefix = kind === 'fan_shield' ? 'fs' : kind === 'shield' ? 'sh' : 'en';
            return {
              id: typeof en.id === 'string' && en.id ? en.id : `${prefix}_${idx}`,
              kind,
              u: clampNum(en.u, 0.02, 0.98, 0.5),
              v: clampNum(en.v, 0.02, 0.98, 0.5),
              radiusPct: Number(clampNum(en.radiusPct, 2.0, 40.0, defaultR).toFixed(2)),
              vanishOnHit: !!en.vanishOnHit,
              defeated: !!en.defeated,
              startInvisible: isShieldLike ? false : !!en.startInvisible,
            };
          })
      : [];

    const obstacles = Array.isArray(s.obstacles)
      ? s.obstacles
          .filter((o) => o && Number.isFinite(Number(o.u)) && Number.isFinite(Number(o.v)))
          .slice(0, 64)
          .map((o, idx) => {
            const isEC = o.kind === 'energy_container';
            return {
              id: typeof o.id === 'string' && o.id ? o.id : `obs_${idx}`,
              kind: isEC ? 'energy_container' : 'block',
              u: clampNum(o.u, 0.02, 0.98, 0.5),
              v: clampNum(o.v, 0.02, 0.98, 0.5),
              sizePct: isEC ? 12.5 : Number(clampNum(o.sizePct, 6.0, 25.0, 12.5).toFixed(2)),
              charges: Math.round(clampNum(o.charges, 1, 4, 1)),
            };
          })
      : [];

    const pickups = Array.isArray(s.pickups)
      ? s.pickups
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
              id: typeof pk.id === 'string' && pk.id ? pk.id : `pk_${idx}`,
              kind,
              u: clampNum(pk.u, 0.02, 0.98, 0.5),
              v: clampNum(pk.v, 0.02, 0.98, 0.5),
              value: kind === 'photon' ? Math.round(clampNum(pk.value, 1, 4, 1)) : 1,
            };
          })
      : [];

    const puws = Array.isArray(s.puws)
      ? s.puws
          .filter((pw) => pw && ['top', 'bottom', 'left', 'right'].includes(pw.wall))
          .slice(0, 12)
          .map((pw, idx) => {
            const lengthPct = Number(clampNum(pw.lengthPct, 0.08, 1.0, 0.28).toFixed(4));
            const pos = Number(clampNum(pw.pos, lengthPct / 2, 1 - lengthPct / 2, 0.5).toFixed(4));
            return {
              id: typeof pw.id === 'string' && pw.id ? pw.id : `puw_${idx}`,
              wall: pw.wall,
              pos,
              lengthPct,
            };
          })
      : [];

    const visionBases = Array.isArray(s.visionBases)
      ? s.visionBases
          .filter((vc) => vc && Number.isFinite(Number(vc.u)) && Number.isFinite(Number(vc.v)))
          .slice(0, 8)
          .map((vc, idx) => ({
            id: typeof vc.id === 'string' && vc.id ? vc.id : `vc_${idx}`,
            u: clampNum(vc.u, 0.02, 0.98, 0.5),
            v: clampNum(vc.v, 0.02, 0.98, 0.5),
          }))
      : [];

    const validTnColors = ['red', 'blue', 'yellow', 'purple'];
    const tunnels = Array.isArray(s.tunnels)
      ? s.tunnels
          .filter((tn) => tn && Number.isFinite(Number(tn.u)) && Number.isFinite(Number(tn.v)))
          .slice(0, 8)
          .map((tn, idx) => ({
            id: typeof tn.id === 'string' && tn.id ? tn.id : `tn_${idx}`,
            color: validTnColors.includes(tn.color) ? tn.color : 'red',
            u: clampNum(tn.u, 0.02, 0.98, 0.5),
            v: clampNum(tn.v, 0.02, 0.98, 0.5),
          }))
      : [];

    const detectionLines = Array.isArray(s.detectionLines)
      ? s.detectionLines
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
            id: typeof dl.id === 'string' && dl.id ? dl.id : `dl_${idx}`,
            u1: clampNum(dl.u1, 0.0, 1.0, 0.3),
            v1: clampNum(dl.v1, 0.0, 1.0, 0.5),
            u2: clampNum(dl.u2, 0.0, 1.0, 0.7),
            v2: clampNum(dl.v2, 0.0, 1.0, 0.5),
          }))
      : [];

    const validLpModes = ['flip180', 'reflectY', 'reflectX'];
    const launcherAngleMode = validLpModes.includes(s.launcherAngleMode) ? s.launcherAngleMode : 'flip180';

    const allies = Array.isArray(s.allies)
      ? s.allies
          .filter((a) => a && Number.isFinite(Number(a.u)) && Number.isFinite(Number(a.v)))
          .slice(0, 3)
          .map((a, idx) => ({
            id: typeof a.id === 'string' && a.id ? a.id : `al_${idx}`,
            u: clampNum(a.u, 0.02, 0.98, 0.5),
            v: clampNum(a.v, 0.02, 0.98, 0.5),
          }))
      : [];

    let lpReadySeen = false;
    const launcherPanels = Array.isArray(s.launcherPanels)
      ? s.launcherPanels
          .filter((lp) => lp && Number.isFinite(Number(lp.u)) && Number.isFinite(Number(lp.v)))
          .slice(0, 8)
          .map((lp, idx) => {
            const wantReady = !!lp.ready && !lpReadySeen;
            if (wantReady) lpReadySeen = true;
            return {
              id: typeof lp.id === 'string' && lp.id ? lp.id : `lp_${idx}`,
              u: clampNum(lp.u, 0.02, 0.98, 0.5),
              v: clampNum(lp.v, 0.02, 0.98, 0.5),
              ready: wantReady,
              hitType: lp.hitType === 'reflect' ? 'reflect' : 'pierce',
              antiBlock: lp.antiBlock !== false,
            };
          })
      : [];

    const routePlans = Array.isArray(s.routePlans) && s.routePlans.length > 0
      ? deepClone(s.routePlans.slice(0, 5))
      : [{ id: 'route_a', name: 'Route A', steps: [] }];
    const activeRoutePlanId =
      typeof s.activeRoutePlanId === 'string' && routePlans.some((p) => p.id === s.activeRoutePlanId)
        ? s.activeRoutePlanId
        : routePlans[0].id;

    return {
      arenaNorm,
      ballNorm,
      angleDeg: Number(angleDeg.toFixed(1)),
      maxBounces,
      monsterType,
      antiBlock,
      ssMode,
      wallMode,
      pcwStartLevel,
      scwStartSide,
      launcherAngleMode,
      targetPins,
      enemies,
      allies,
      obstacles,
      pickups,
      puws,
      visionBases,
      tunnels,
      launcherPanels,
      detectionLines,
      routePlans,
      activeRoutePlanId,
    };
  }

  function computeSummary(snapshot) {
    const snap = snapshot || {};
    const obs = snap.obstacles || [];
    const pks = snap.pickups || [];
    const plans = snap.routePlans || [];
    const routeSteps = plans.reduce((acc, p) => acc + (Array.isArray(p.steps) ? p.steps.length : 0), 0);
    return {
      monsterType: snap.monsterType === 'reflect' ? 'reflect' : 'pierce',
      antiBlock: snap.antiBlock !== false,
      wallMode: snap.wallMode || 'default',
      targets: (snap.targetPins || []).length,
      enemies: (snap.enemies || []).filter((e) => e.kind !== 'shield' && e.kind !== 'fan_shield').length,
      shields: (snap.enemies || []).filter((e) => e.kind === 'shield').length,
      fanShields: (snap.enemies || []).filter((e) => e.kind === 'fan_shield').length,
      allies: (snap.allies || []).length,
      ecs: obs.filter((o) => o.kind === 'energy_container').length,
      blocks: obs.filter((o) => o.kind !== 'energy_container').length,
      photons: pks.filter((p) => p.kind === 'photon').length,
      mines: pks.filter((p) => p.kind === 'mine').length,
      buffPanels: pks.filter((p) => p.kind === 'panel_buff' || p.kind === 'panel').length,
      debuffPanels: pks.filter((p) => p.kind === 'panel_debuff').length,
      typePanels: pks.filter((p) => p.kind === 'panel_type').length,
      invisPanels: pks.filter((p) => p.kind === 'panel_invis').length,
      puws: (snap.puws || []).length,
      visionBases: (snap.visionBases || []).length,
      tunnels: (snap.tunnels || []).length,
      launcherPanels: (snap.launcherPanels || []).length,
      detectionLines: (snap.detectionLines || []).length,
      routeSteps,
    };
  }

  function sanitizeStageEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const snap = sanitizeSnapshot(raw.snapshot || raw);
    const now = Date.now();
    const id =
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim().slice(0, 80)
        : `stg_${now}_${Math.floor(Math.random() * 10000)}`;
    const name =
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 80)
        : 'Battle 1';
    const quest = typeof raw.quest === 'string' ? raw.quest.trim().slice(0, 64) : '';
    const folderId = typeof raw.folderId === 'string' && raw.folderId.trim() ? raw.folderId.trim().slice(0, 80) : null;
    const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : now;
    const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt;
    // V15.0: Stage templates store ONLY map objects (never screenshots) so loading overlays cleanly onto live screen share
    return {
      id,
      name,
      quest,
      folderId,
      createdAt,
      updatedAt,
      snapshot: snap,
      summary: computeSummary(snap),
      backdropDataUrl: null,
      hasBackdrop: false,
    };
  }

  function buildStageEntry(opts) {
    const now = Date.now();
    const snapshot = sanitizeSnapshot(opts.snapshot);
    return {
      id:
        typeof opts.id === 'string' && opts.id.trim()
          ? opts.id.trim()
          : `stg_${now}_${Math.floor(Math.random() * 10000)}`,
      name: (opts.name || '').trim().slice(0, 80) || 'Battle 1',
      quest: (opts.quest || '').trim().slice(0, 64),
      folderId: typeof opts.folderId === 'string' && opts.folderId.trim() ? opts.folderId.trim().slice(0, 80) : null,
      createdAt: Number.isFinite(Number(opts.existingCreatedAt)) ? Number(opts.existingCreatedAt) : now,
      updatedAt: now,
      snapshot,
      summary: computeSummary(snapshot),
      backdropDataUrl: null,
      hasBackdrop: false,
    };
  }

  /**
   * Compresses a loaded screenshot/frozen frame into a compact JPEG data URL (max 540px wide)
   * suitable for localStorage & GitHub Gist cloud sync (~35-65 KB).
   */
  function compressBackdrop(drawable, maxWidth, quality) {
    if (!drawable) return null;
    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    if (srcW < 4 || srcH < 4) return null;
    const targetMaxW = Math.max(120, maxWidth || 540);
    const scale = srcW > targetMaxW ? targetMaxW / srcW : 1;
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));
    try {
      const c = document.createElement('canvas');
      c.width = dstW;
      c.height = dstH;
      const ctx = c.getContext('2d');
      ctx.drawImage(drawable, 0, 0, dstW, dstH);
      const q = clampNum(quality, 0.35, 0.92, 0.72);
      return c.toDataURL('image/jpeg', q);
    } catch (_) {
      return null;
    }
  }

  function createEmptyLibrary() {
    return { schemaVersion: SCHEMA_VERSION, folders: [], stages: [], deletedIds: {}, deletedFolderIds: {} };
  }

  function sanitizeLibrary(raw) {
    if (!raw || typeof raw !== 'object') return createEmptyLibrary();

    // 1. Sanitize Stage Folders
    const rawFolders = Array.isArray(raw.folders) ? raw.folders : [];
    const folderMap = new Map();
    const folderByLowerName = new Map();
    for (let i = 0; i < rawFolders.length; i++) {
      const f = sanitizeFolderEntry(rawFolders[i]);
      if (!f) continue;
      const prev = folderMap.get(f.id);
      if (!prev || f.updatedAt >= prev.updatedAt) {
        folderMap.set(f.id, f);
        folderByLowerName.set(f.name.toLowerCase(), f);
      }
    }

    // 2. Sanitize Battles / Stage entries (auto-migrate legacy V11.0 `quest` tags into Stage Folders!)
    const rawStages = Array.isArray(raw.stages) ? raw.stages : Array.isArray(raw) ? raw : [];
    const seen = new Map();
    for (let i = 0; i < rawStages.length; i++) {
      const entry = sanitizeStageEntry(rawStages[i]);
      if (!entry) continue;
      if (entry.folderId && !folderMap.has(entry.folderId)) {
        // Recreate missing folder stub if quest name exists, else leave unfiled
        if (entry.quest) {
          const existingByName = folderByLowerName.get(entry.quest.toLowerCase());
          if (existingByName) {
            entry.folderId = existingByName.id;
          } else {
            const stub = { id: entry.folderId, name: entry.quest, createdAt: entry.createdAt, updatedAt: entry.updatedAt };
            folderMap.set(stub.id, stub);
            folderByLowerName.set(stub.name.toLowerCase(), stub);
          }
        } else {
          entry.folderId = null;
        }
      } else if (!entry.folderId && entry.quest) {
        const key = entry.quest.toLowerCase();
        let f = folderByLowerName.get(key);
        if (!f) {
          f = buildFolderEntry({
            id: `fld_mig_${key.replace(/[^a-z0-9]+/g, '_').slice(0, 24)}_${entry.createdAt}`,
            name: entry.quest,
            existingCreatedAt: entry.createdAt,
          });
          f.updatedAt = entry.updatedAt;
          folderMap.set(f.id, f);
          folderByLowerName.set(key, f);
        }
        entry.folderId = f.id;
      }
      if (entry.folderId && folderMap.has(entry.folderId)) {
        entry.quest = folderMap.get(entry.folderId).name;
      }
      const prev = seen.get(entry.id);
      if (!prev || entry.updatedAt >= prev.updatedAt) {
        seen.set(entry.id, entry);
      }
    }

    const folders = Array.from(folderMap.values())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_FOLDERS);
    const validFolderIds = new Set(folders.map((f) => f.id));
    // Heal dangling parentIds and break any circular folder nesting cycles
    const folderById = new Map(folders.map((f) => [f.id, f]));
    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (!f.parentId || !validFolderIds.has(f.parentId) || f.parentId === f.id) {
        f.parentId = null;
        continue;
      }
      const seenCycle = new Set([f.id]);
      let cur = folderById.get(f.parentId);
      while (cur) {
        if (seenCycle.has(cur.id)) {
          f.parentId = null;
          break;
        }
        seenCycle.add(cur.id);
        cur = cur.parentId ? folderById.get(cur.parentId) : null;
      }
    }
    const stages = Array.from(seen.values())
      .map((st) => (st.folderId && !validFolderIds.has(st.folderId) ? { ...st, folderId: null } : st))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STAGES);

    const sanitizeTombstones = (obj) => {
      const out = {};
      if (obj && typeof obj === 'object') {
        const keys = Object.keys(obj);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const ts = Number(obj[k]);
          if (k && Number.isFinite(ts) && ts > 0) out[k] = ts;
        }
      }
      return out;
    };

    return {
      schemaVersion: SCHEMA_VERSION,
      folders,
      stages,
      deletedIds: sanitizeTombstones(raw.deletedIds),
      deletedFolderIds: sanitizeTombstones(raw.deletedFolderIds),
    };
  }

  function loadLibrary() {
    try {
      const raw = global.localStorage.getItem(LIB_STORAGE_KEY);
      if (!raw) return createEmptyLibrary();
      const parsed = JSON.parse(raw);
      const hadLegacyImages =
        parsed &&
        Array.isArray(parsed.stages) &&
        parsed.stages.some((s) => s && (s.backdropDataUrl || s.hasBackdrop));
      const clean = sanitizeLibrary(parsed);
      // V15.0: Automatically purge any pre-saved compressed screenshots from localStorage immediately!
      if (hadLegacyImages) {
        try {
          global.localStorage.setItem(LIB_STORAGE_KEY, JSON.stringify(clean));
        } catch (_) {
          // Ignore storage errors
        }
      }
      return clean;
    } catch (_) {
      return createEmptyLibrary();
    }
  }

  function saveLibrary(lib) {
    const clean = sanitizeLibrary(lib);
    try {
      global.localStorage.setItem(LIB_STORAGE_KEY, JSON.stringify(clean));
      return { ok: true, library: clean };
    } catch (err) {
      return {
        ok: false,
        library: clean,
        error:
          err && err.name === 'QuotaExceededError'
            ? 'Browser storage quota full — try saving without screenshots or exporting old stages.'
            : 'Could not save Stage Library to browser storage.',
      };
    }
  }

  /**
   * Deterministic 2-way merge of two Stage Libraries (e.g., Work PC <-> Home Mac Gist or Import).
   * - Respects `deletedIds` tombstones when `deletedAt > stage.updatedAt`.
   * - For overlapping stage IDs, keeps whichever version has the newer `updatedAt`.
   */
  function mergeLibraries(localLib, remoteLib, options) {
    const opts = options || {};
    const respectTombstones = opts.respectTombstones !== false;
    const loc = sanitizeLibrary(localLib);
    const rem = sanitizeLibrary(remoteLib);

    const mergeTombstones = (mapA, mapB) => {
      const out = {};
      const add = (m) => {
        const keys = Object.keys(m || {});
        for (let i = 0; i < keys.length; i++) {
          const id = keys[i];
          const ts = Number(m[id]);
          if (Number.isFinite(ts) && (!out[id] || ts > out[id])) out[id] = ts;
        }
      };
      if (respectTombstones) {
        add(mapA);
        add(mapB);
      }
      return out;
    };

    const mergedDeleted = mergeTombstones(loc.deletedIds, rem.deletedIds);
    const mergedDeletedFolders = mergeTombstones(loc.deletedFolderIds, rem.deletedFolderIds);

    // 1. Merge Stage Folders
    const folderById = new Map();
    const ingestFolders = (list) => {
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        const prev = folderById.get(f.id);
        if (!prev || f.updatedAt > prev.updatedAt) {
          folderById.set(f.id, f);
        }
      }
    };
    ingestFolders(loc.folders);
    ingestFolders(rem.folders);

    const folders = [];
    const activeFolderMap = new Map();
    folderById.forEach((f, id) => {
      const delTs = respectTombstones ? mergedDeletedFolders[id] || 0 : 0;
      if (delTs > f.updatedAt) return;
      if (delTs > 0 && f.updatedAt >= delTs) delete mergedDeletedFolders[id];
      folders.push(f);
      activeFolderMap.set(id, f);
    });
    // Heal nested folder parentId if parent was deleted remotely
    for (let i = 0; i < folders.length; i++) {
      const f = folders[i];
      if (f.parentId && !activeFolderMap.has(f.parentId)) {
        f.parentId = null;
      }
    }
    folders.sort((a, b) => b.updatedAt - a.updatedAt);

    // 2. Merge Individual Battles
    const byId = new Map();
    const ingest = (list) => {
      for (let i = 0; i < list.length; i++) {
        const st = list[i];
        const prev = byId.get(st.id);
        if (!prev || st.updatedAt > prev.updatedAt) {
          byId.set(st.id, st);
        }
      }
    };
    ingest(loc.stages);
    ingest(rem.stages);

    const stages = [];
    byId.forEach((st, id) => {
      const delTs = respectTombstones ? mergedDeleted[id] || 0 : 0;
      if (delTs > st.updatedAt) return;
      if (delTs > 0 && st.updatedAt >= delTs) delete mergedDeleted[id];
      // If battle's parent folder was deleted more recently than the battle, drop or unfile cleanly
      if (st.folderId && !activeFolderMap.has(st.folderId)) {
        const fDelTs = respectTombstones ? mergedDeletedFolders[st.folderId] || 0 : 0;
        if (fDelTs > st.updatedAt) return;
        st = { ...st, folderId: null };
      } else if (st.folderId && activeFolderMap.has(st.folderId)) {
        st = { ...st, quest: activeFolderMap.get(st.folderId).name };
      }
      stages.push(st);
    });

    stages.sort((a, b) => b.updatedAt - a.updatedAt);

    const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
    Object.keys(mergedDeleted).forEach((k) => {
      if (mergedDeleted[k] < cutoff) delete mergedDeleted[k];
    });
    Object.keys(mergedDeletedFolders).forEach((k) => {
      if (mergedDeletedFolders[k] < cutoff) delete mergedDeletedFolders[k];
    });

    return {
      schemaVersion: SCHEMA_VERSION,
      folders: folders.slice(0, MAX_FOLDERS),
      stages: stages.slice(0, MAX_STAGES),
      deletedIds: mergedDeleted,
      deletedFolderIds: mergedDeletedFolders,
    };
  }

  function exportLibraryPayload(lib) {
    const clean = sanitizeLibrary(lib);
    return JSON.stringify(
      {
        app: 'StrikeLine',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        folders: clean.folders,
        stages: clean.stages,
        deletedIds: clean.deletedIds,
        deletedFolderIds: clean.deletedFolderIds,
      },
      null,
      2
    );
  }

  function exportFolderPayload(lib, folderId) {
    const clean = sanitizeLibrary(lib);
    const folder = clean.folders.find((f) => f.id === folderId);
    if (!folder) return '';
    // Export the folder, all nested descendant subfolders, and all battles inside the subtree!
    const subtreeIds = new Set(getFolderDescendantIds(clean.folders, folderId));
    const exportFolders = clean.folders
      .filter((f) => subtreeIds.has(f.id))
      .map((f) => (f.id === folderId ? { ...f, parentId: null } : f));
    const battles = clean.stages.filter((st) => st.folderId && subtreeIds.has(st.folderId));
    return JSON.stringify(
      {
        app: 'StrikeLine',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        folders: exportFolders,
        stages: battles,
      },
      null,
      2
    );
  }

  function exportSingleStagePayload(stage, _unusedIncludeScreenshots, folderOrChain) {
    const clean = sanitizeStageEntry(stage);
    if (!clean) return '';
    const folderList = Array.isArray(folderOrChain)
      ? folderOrChain.map(sanitizeFolderEntry).filter(Boolean)
      : folderOrChain
        ? [sanitizeFolderEntry(folderOrChain)].filter(Boolean)
        : [];
    return JSON.stringify(
      {
        app: 'StrikeLine',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        folders: folderList,
        stages: [clean],
      },
      null,
      2
    );
  }

  function parseImportPayload(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) {
      return { ok: false, error: 'Empty import content.' };
    }
    try {
      const parsed = JSON.parse(rawText.trim());
      if (Array.isArray(parsed)) {
        const lib = sanitizeLibrary({ stages: parsed });
        if (lib.stages.length === 0) return { ok: false, error: 'No valid StrikeLine battles found in JSON array.' };
        return { ok: true, library: lib };
      }
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed.stages) || Array.isArray(parsed.folders)) {
          const lib = sanitizeLibrary(parsed);
          if (lib.stages.length === 0 && lib.folders.length === 0) {
            return { ok: false, error: 'The imported library contains 0 valid stage folders or battles.' };
          }
          return { ok: true, library: lib };
        }
        const single = sanitizeStageEntry(parsed);
        if (single && (parsed.snapshot || parsed.enemies || parsed.targetPins || parsed.arenaNorm)) {
          return { ok: true, library: sanitizeLibrary({ stages: [single] }) };
        }
      }
      return { ok: false, error: 'Unrecognized JSON format. Expected a StrikeLine stage export file.' };
    } catch (err) {
      return { ok: false, error: 'Invalid JSON: ' + (err && err.message ? err.message : 'parse error') };
    }
  }

  // --- Optional GitHub Gist Cloud Sync (Work PC <-> Home Mac, Zero Backend Required) ---
  function loadCloudConfig() {
    try {
      const raw = global.localStorage.getItem(CLOUD_STORAGE_KEY);
      if (!raw) return { token: '', gistId: '', lastSyncAt: null };
      const parsed = JSON.parse(raw);
      return {
        token: typeof parsed.token === 'string' ? parsed.token.trim() : '',
        gistId: typeof parsed.gistId === 'string' ? parsed.gistId.trim() : '',
        lastSyncAt: Number.isFinite(Number(parsed.lastSyncAt)) ? Number(parsed.lastSyncAt) : null,
      };
    } catch (_) {
      return { token: '', gistId: '', lastSyncAt: null };
    }
  }

  function saveCloudConfig(cfg) {
    const clean = {
      token: typeof cfg.token === 'string' ? cfg.token.trim() : '',
      gistId: typeof cfg.gistId === 'string' ? cfg.gistId.trim() : '',
      lastSyncAt: Number.isFinite(Number(cfg.lastSyncAt)) ? Number(cfg.lastSyncAt) : null,
    };
    try {
      global.localStorage.setItem(CLOUD_STORAGE_KEY, JSON.stringify(clean));
    } catch (_) {
      // Ignore storage errors
    }
    return clean;
  }

  async function syncGitHubGist(params) {
    const token = (params.token || '').trim();
    let gistId = (params.gistId || '').trim();
    const mode = params.mode || 'sync'; // 'sync' | 'pull' | 'push'
    const localLib = sanitizeLibrary(params.localLib);
    const includeScreenshots = params.includeScreenshots !== false;

    if (!token) {
      return { ok: false, error: 'Paste a GitHub Personal Access Token (with "gist" scope) first.' };
    }
    if (mode === 'pull' && !gistId) {
      return { ok: false, error: 'Enter your Gist ID to pull stages from the cloud.' };
    }

    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    };

    try {
      let remoteLib = null;

      // 1. Fetch remote Gist when pulling or performing 2-way sync on an existing Gist
      if (gistId && (mode === 'pull' || mode === 'sync')) {
        const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
          method: 'GET',
          headers,
        });
        if (!res.ok) {
          if (res.status === 401) return { ok: false, error: 'GitHub rejected the token (401). Check your PAT has "gist" scope.' };
          if (res.status === 404) return { ok: false, error: `Gist "${gistId}" not found (404). Check the Gist ID or clear it to create a new private Gist.` };
          return { ok: false, error: `GitHub Gist fetch failed (HTTP ${res.status}).` };
        }
        const gistData = await res.json();
        const fileObj =
          (gistData.files && gistData.files[GIST_FILENAME]) ||
          (gistData.files && Object.values(gistData.files)[0]);
        if (fileObj) {
          let content = fileObj.content || '';
          if (fileObj.truncated && fileObj.raw_url) {
            const rawRes = await fetch(fileObj.raw_url);
            if (rawRes.ok) content = await rawRes.text();
          }
          if (content.trim()) {
            const parsed = parseImportPayload(content);
            if (parsed.ok) {
              remoteLib = parsed.library;
            }
          }
        }
      }

      const finalLib = remoteLib ? mergeLibraries(localLib, remoteLib, { respectTombstones: true }) : localLib;

      // 2. Push to GitHub Gist when pushing or syncing
      if (mode === 'push' || mode === 'sync') {
        const payloadContent = exportLibraryPayload(finalLib, { includeScreenshots });
        const body = {
          description: 'StrikeLine — Monster Strike Stage Library Sync',
          files: {
            [GIST_FILENAME]: { content: payloadContent },
          },
        };
        let res;
        if (!gistId) {
          body.public = false; // Always create a private (secret) Gist!
          res = await fetch('https://api.github.com/gists', {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
          });
        } else {
          res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
            method: 'PATCH',
            headers,
            body: JSON.stringify(body),
          });
        }
        if (!res.ok) {
          if (res.status === 401) return { ok: false, error: 'GitHub rejected the token (401). Ensure it has "gist" permission.' };
          if (res.status === 404) return { ok: false, error: `Gist "${gistId}" not found or inaccessible (404).` };
          return { ok: false, error: `GitHub Gist save failed (HTTP ${res.status}).` };
        }
        const savedGist = await res.json();
        if (savedGist && savedGist.id) {
          gistId = savedGist.id;
        }
      }

      const syncedAt = Date.now();
      saveCloudConfig({ token, gistId, lastSyncAt: syncedAt });
      return {
        ok: true,
        gistId,
        syncedAt,
        library: finalLib,
        stageCount: finalLib.stages.length,
      };
    } catch (err) {
      return {
        ok: false,
        error: 'Network error contacting GitHub API: ' + (err && err.message ? err.message : 'check internet / firewall'),
      };
    }
  }

  MSAssistant.StageLibrary = {
    SCHEMA_VERSION,
    GIST_FILENAME,
    sanitizeSnapshot,
    computeSummary,
    buildFolderEntry,
    getFolderDescendantIds,
    getFolderAncestorChain,
    getFolderPathName,
    buildFolderTreeList,
    getValidMoveTargets,
    moveFolderInLibrary,
    compareBattleNames,
    buildStageEntry,
    compressBackdrop,
    createEmptyLibrary,
    sanitizeLibrary,
    loadLibrary,
    saveLibrary,
    mergeLibraries,
    exportLibraryPayload,
    exportFolderPayload,
    exportSingleStagePayload,
    parseImportPayload,
    loadCloudConfig,
    saveCloudConfig,
    syncGitHubGist,
  };
})(window);
