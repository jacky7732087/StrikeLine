(function (global) {
  'use strict';

  const MSAssistant = (global.MSAssistant = global.MSAssistant || {});
  const EPS = 1e-9;
  const CORNER_EPS = 1e-5;

  function clamp(val, min, max) {
    return Math.min(Math.max(val, min), max);
  }

  /**
   * Normalize angle in degrees to [0, 360).
   * Convention: 0° = Right (+X), 90° = Up (-Y on canvas), 180° = Left (-X), 270° = Down (+Y).
   */
  function normalizeAngle(deg) {
    if (!Number.isFinite(deg)) return 0;
    let a = deg % 360;
    if (a < 0) a += 360;
    if (Math.abs(a - 360) < 1e-9 || Math.abs(a) < 1e-9) return 0;
    return a;
  }

  function degToRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function radToDeg(rad) {
    return (rad * 180) / Math.PI;
  }

  /**
   * Compute launch angle in degrees from point A to point B in canvas coordinates (+X right, +Y down).
   */
  function angleFromPoints(from, to) {
    const dx = to.x - from.x;
    const dy = from.y - to.y; // invert Y so Up is +90°
    if (Math.hypot(dx, dy) < EPS) return 0;
    return normalizeAngle(radToDeg(Math.atan2(dy, dx)));
  }

  /**
   * Unit direction vector in canvas coordinates (+X right, +Y down) for a given angle in degrees.
   */
  function directionFromAngle(deg) {
    const rad = degToRad(normalizeAngle(deg));
    return {
      dx: Math.cos(rad),
      dy: -Math.sin(rad),
    };
  }

  function mirrorHorizontal(deg) {
    return normalizeAngle(180 - normalizeAngle(deg));
  }

  function mirrorVertical(deg) {
    return normalizeAngle(360 - normalizeAngle(deg));
  }

  function reverseAngle(deg) {
    return normalizeAngle(deg + 180);
  }

  function describeAngle(deg) {
    const a = normalizeAngle(deg);
    const rad = degToRad(a);
    const absCos = Math.abs(Math.cos(rad));
    const absSin = Math.abs(Math.sin(rad));

    let fromHorizontal = a % 180;
    if (fromHorizontal > 90) fromHorizontal = 180 - fromHorizontal;
    const fromVertical = 90 - fromHorizontal;

    let slopeLabel;
    if (absCos < 1e-4) {
      slopeLabel = '0 : 1 (Vertical)';
    } else if (absSin < 1e-4) {
      slopeLabel = '1 : 0 (Horizontal)';
    } else if (absCos >= absSin) {
      const ratio = absCos / absSin;
      slopeLabel = `${ratio.toFixed(2)} : 1`;
    } else {
      const ratio = absSin / absCos;
      slopeLabel = `1 : ${ratio.toFixed(2)}`;
    }

    let directionLabel;
    if (a < 22.5 || a >= 337.5) directionLabel = 'Right';
    else if (a < 67.5) directionLabel = 'Up-Right';
    else if (a < 112.5) directionLabel = 'Up';
    else if (a < 157.5) directionLabel = 'Up-Left';
    else if (a < 202.5) directionLabel = 'Left';
    else if (a < 247.5) directionLabel = 'Down-Left';
    else if (a < 292.5) directionLabel = 'Down';
    else directionLabel = 'Down-Right';

    return {
      angleDeg: a,
      fromHorizontalDeg: fromHorizontal,
      fromVerticalDeg: fromVertical,
      slopeLabel,
      directionLabel,
    };
  }

  /**
   * Ray-circle intersection for unit ray (cx, cy) + t*(dx, dy) against circle (ex, ey, R).
   * Returns earliest forward distance t > 1e-3 when approaching from outside, or Infinity.
   */
  function rayCircleIntersect(cx, cy, dx, dy, ex, ey, R) {
    if (R <= EPS) return Infinity;
    const fx = cx - ex;
    const fy = cy - ey;
    const b = fx * dx + fy * dy;
    // Ray must be heading toward circle center
    if (b >= 0) return Infinity;
    const c = fx * fx + fy * fy - R * R;
    // Ignore if already deep inside the circle
    if (c < -1e-2) return Infinity;
    const disc = b * b - c;
    if (disc < 0) return Infinity;
    const t = -b - Math.sqrt(Math.max(0, disc));
    return t > 1e-3 ? t : Infinity;
  }

  /**
   * V8 Strict Kay-Kajiya Slab Ray-AABB intersection against an axis-aligned square/box
   * `{ x, y, width, height }` expanded by `r` (ballRadius) — strictly straight edges, NO rounded corners.
   *
   * Eliminates all EC/Block vertex edge cases:
   *  1. Exact slab entry `tEnter = max(txEnter, tyEnter)` and exit `tExit = min(txExit, tyExit)`
   *     (never picks an earlier out-of-bounds plane near a vertex).
   *  2. Requires genuine interior chord (`tExit - tEnter > 1e-6`), so zero-width vertex grazes pass cleanly.
   *  3. Never reverses 180° (`hitX && hitY`) on a single convex outer vertex: exact vertex ties
   *     deterministically reflect off ONE axis (`|dx| >= |dy|` -> X, else Y), keeping the trajectory
   *     strictly parallel to the release angle and strictly outside the obstacle.
   *  4. Returns exact snapped face coordinates (`snapX` / `snapY`) to prevent floating-point drift.
   */
  function rayBoxIntersect(cx, cy, dx, dy, box, r) {
    const x0 = box.x;
    const x1 = box.x + box.width;
    const y0 = box.y;
    const y1 = box.y + box.height;
    const rad = Math.max(0, r || 0);

    const ex0 = x0 - rad;
    const ex1 = x1 + rad;
    const ey0 = y0 - rad;
    const ey1 = y1 + rad;

    // Ignore if orb center starts strictly inside the obstacle's expanded AABB
    if (cx > ex0 + 0.5 && cx < ex1 - 0.5 && cy > ey0 + 0.5 && cy < ey1 - 0.5) {
      return null;
    }

    // X slab
    let txEnter, txExit, nxX, snapX;
    if (dx > EPS) {
      txEnter = (ex0 - cx) / dx;
      txExit = (ex1 - cx) / dx;
      nxX = -1;
      snapX = ex0;
    } else if (dx < -EPS) {
      txEnter = (ex1 - cx) / dx;
      txExit = (ex0 - cx) / dx;
      nxX = 1;
      snapX = ex1;
    } else {
      if (cx <= ex0 + 1e-6 || cx >= ex1 - 1e-6) return null;
      txEnter = -Infinity;
      txExit = Infinity;
      nxX = 0;
      snapX = null;
    }

    // Y slab
    let tyEnter, tyExit, nyY, snapY;
    if (dy > EPS) {
      tyEnter = (ey0 - cy) / dy;
      tyExit = (ey1 - cy) / dy;
      nyY = -1;
      snapY = ey0;
    } else if (dy < -EPS) {
      tyEnter = (ey1 - cy) / dy;
      tyExit = (ey0 - cy) / dy;
      nyY = 1;
      snapY = ey1;
    } else {
      if (cy <= ey0 + 1e-6 || cy >= ey1 - 1e-6) return null;
      tyEnter = -Infinity;
      tyExit = Infinity;
      nyY = 0;
      snapY = null;
    }

    const tEnter = Math.max(txEnter, tyEnter);
    const tExit = Math.min(txExit, tyExit);

    // Must lie strictly ahead and penetrate the box interior (zero-chord vertex grazes pass cleanly)
    const MIN_T = 1e-4;
    if (tExit <= MIN_T || tEnter <= MIN_T || tExit - tEnter <= 1e-6) {
      return null;
    }

    // Determine exact entry face; on an exact convex outer vertex tie, reflect cleanly off ONE axis only
    let hitX = false;
    let hitY = false;
    if (Math.abs(txEnter - tyEnter) <= CORNER_EPS) {
      if (Math.abs(dx) >= Math.abs(dy)) {
        hitX = true;
      } else {
        hitY = true;
      }
    } else if (txEnter > tyEnter) {
      hitX = true;
    } else {
      hitY = true;
    }

    if (hitX) {
      const hy = clamp(cy + dy * tEnter, ey0, ey1);
      return {
        t: tEnter,
        nx: nxX,
        ny: 0,
        hitX: true,
        hitY: false,
        snapX,
        snapY: null,
        contactPoint: { x: nxX < 0 ? x0 : x1, y: clamp(hy, y0, y1) },
      };
    }

    const hx = clamp(cx + dx * tEnter, ex0, ex1);
    return {
      t: tEnter,
      nx: 0,
      ny: nyY,
      hitX: false,
      hitY: true,
      snapX: null,
      snapY,
      contactPoint: { x: clamp(hx, x0, x1), y: nyY < 0 ? y0 : y1 },
    };
  }

  // Legacy alias kept for compatibility
  const rayRoundedBoxIntersect = rayBoxIntersect;

  /**
   * Shortest distance from a circle center to a line segment p1->p2.
   * Returns { hit: boolean, point: {x, y}, dist: number }.
   */
  function segmentCircleCheck(p1, p2, cx, cy, radius) {
    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const lenSq = vx * vx + vy * vy;
    let t = 0;
    if (lenSq > EPS) {
      t = clamp(((cx - p1.x) * vx + (cy - p1.y) * vy) / lenSq, 0, 1);
    }
    const px = p1.x + vx * t;
    const py = p1.y + vy * t;
    const dist = Math.hypot(px - cx, py - cy);
    return {
      hit: dist <= radius,
      point: { x: px, y: py },
      dist,
    };
  }

  // V10 Monster Strike Reflect-Type Geometry Constants
  // Orthogonal staircase enemy hitbox (6 right-angle steps per quadrant, exact ±R cardinal faces, 8-fold symmetric)
  const ENEMY_STAIRCASE_U = [1.0, 0.935, 0.815, 0.605, 0.365, 0.165];
  // Sandwiching (卡點) gap bounds relative to ally orb radius (r = 30u -> diameter = 2r = 60u)
  const MIN_SANDWICH_GAP_RATIO = 0.18; // Rule 3.1: gap must not be too small for ally to enter (~5.4u)
  const MAX_SANDWICH_GAP_RATIO = 2.0;  // Rule 3.2: gap must not exceed ally orb diameter (2r = 60u)

  /**
   * Build the 6 axis-aligned rectangles forming a Monster Strike stepped ("bent-corner square") enemy hitbox.
   * Union of these boxes has exact ±radius cardinal faces and 6 right-angle staircase steps per quadrant.
   */
  function buildEnemyStaircaseBoxes(enemy) {
    const r = Math.max(1, enemy.radius || enemy.hitRadius || 16);
    const ex = enemy.x;
    const ey = enemy.y;
    const m = ENEMY_STAIRCASE_U.length;
    const boxes = new Array(m);
    for (let k = 0; k < m; k++) {
      const hw = r * ENEMY_STAIRCASE_U[k];
      const hh = r * ENEMY_STAIRCASE_U[m - 1 - k];
      boxes[k] = {
        x: ex - hw,
        y: ey - hh,
        width: hw * 2,
        height: hh * 2,
      };
    }
    return boxes;
  }

  /**
   * Returns the ordered clockwise polygon vertices of the stepped enemy hitbox for crisp rendering.
   */
  function getEnemyStaircasePolygon(cx, cy, radius) {
    const r = Math.max(1, radius || 16);
    const u = ENEMY_STAIRCASE_U;
    const m = u.length;
    const q1 = [];
    for (let k = m - 1; k >= 0; k--) {
      const xOuter = u[k] * r;
      const yOuter = u[m - 1 - k] * r;
      q1.push([xOuter, -yOuter]);
      if (k > 0) {
        const yInner = u[m - k] * r;
        q1.push([xOuter, -yInner]);
      }
    }
    const pts = [];
    for (let i = 0; i < q1.length; i++) pts.push({ x: cx + q1[i][0], y: cy + q1[i][1] });
    for (let i = q1.length - 1; i >= 0; i--) pts.push({ x: cx + q1[i][0], y: cy - q1[i][1] });
    for (let i = 0; i < q1.length; i++) pts.push({ x: cx - q1[i][0], y: cy - q1[i][1] });
    for (let i = q1.length - 1; i >= 0; i--) pts.push({ x: cx - q1[i][0], y: cy + q1[i][1] });
    return pts;
  }

  function distPointToBox(px, py, box) {
    const qx = clamp(px, box.x, box.x + box.width);
    const qy = clamp(py, box.y, box.y + box.height);
    return Math.hypot(px - qx, py - qy);
  }

  /**
   * V10.1 Exact line-segment intersection against the 6-step orthogonal staircase hitbox centered at (cx, cy).
   * Used for strict line-touch hit detection on both Targets/WPs and Enemy Hitboxes.
   */
  function segmentStaircaseCheck(p1, p2, cx, cy, radius) {
    const r = Math.max(1, radius || 1);
    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const segLen = Math.hypot(vx, vy);
    const boxes = buildEnemyStaircaseBoxes({ x: cx, y: cy, radius: r });

    if (segLen < EPS) {
      let minD = Infinity;
      for (let k = 0; k < boxes.length; k++) {
        const d = distPointToBox(p1.x, p1.y, boxes[k]);
        if (d < minD) minD = d;
      }
      return { hit: minD <= 1e-4, dist: minD, entryDist: 0, point: { x: p1.x, y: p1.y } };
    }

    const ux = vx / segLen;
    const uy = vy / segLen;
    let bestEntry = Infinity;

    for (let k = 0; k < boxes.length; k++) {
      const b = boxes[k];
      const x0 = b.x;
      const x1 = b.x + b.width;
      const y0 = b.y;
      const y1 = b.y + b.height;

      let tx0, tx1;
      if (Math.abs(ux) < EPS) {
        if (p1.x < x0 - 1e-6 || p1.x > x1 + 1e-6) continue;
        tx0 = -Infinity;
        tx1 = Infinity;
      } else {
        const a = (x0 - p1.x) / ux;
        const c = (x1 - p1.x) / ux;
        tx0 = Math.min(a, c);
        tx1 = Math.max(a, c);
      }

      let ty0, ty1;
      if (Math.abs(uy) < EPS) {
        if (p1.y < y0 - 1e-6 || p1.y > y1 + 1e-6) continue;
        ty0 = -Infinity;
        ty1 = Infinity;
      } else {
        const a = (y0 - p1.y) / uy;
        const c = (y1 - p1.y) / uy;
        ty0 = Math.min(a, c);
        ty1 = Math.max(a, c);
      }

      const tEnter = Math.max(tx0, ty0);
      const tExit = Math.min(tx1, ty1);
      if (tEnter <= tExit + 1e-6 && tExit >= -1e-6 && tEnter <= segLen + 1e-6) {
        const entry = clamp(tEnter, 0, segLen);
        if (entry < bestEntry) bestEntry = entry;
      }
    }

    if (Number.isFinite(bestEntry)) {
      return {
        hit: true,
        dist: 0,
        entryDist: bestEntry,
        point: { x: p1.x + ux * bestEntry, y: p1.y + uy * bestEntry },
      };
    }

    const cChk = segmentCircleCheck(p1, p2, cx, cy, r);
    return { hit: false, dist: cChk.dist, entryDist: Infinity, point: cChk.point };
  }

  /**
   * Exact ray intersection against an enemy's orthogonal stepped staircase hitbox (expanded by ballRadius).
   * Returns earliest hit { t, hitX, hitY, snapX, snapY, contactPoint } or null if missed / already overlapping.
   */
  function rayStaircaseEnemyIntersect(cx, cy, dx, dy, boxes, ballRadius) {
    const r = Math.max(0, ballRadius || 0);
    for (let k = 0; k < boxes.length; k++) {
      const b = boxes[k];
      if (
        cx > b.x - r + 1e-3 &&
        cx < b.x + b.width + r - 1e-3 &&
        cy > b.y - r + 1e-3 &&
        cy < b.y + b.height + r - 1e-3
      ) {
        return null;
      }
    }

    let bestT = Infinity;
    let bestHitX = false;
    let bestHitY = false;
    let bestSnapX = null;
    let bestSnapY = null;
    let bestContact = null;

    for (let k = 0; k < boxes.length; k++) {
      const g = rayBoxIntersect(cx, cy, dx, dy, boxes[k], r);
      if (!g) continue;
      if (g.t < bestT - 1e-4) {
        bestT = g.t;
        bestHitX = g.hitX;
        bestHitY = g.hitY;
        bestSnapX = g.snapX;
        bestSnapY = g.snapY;
        bestContact = g.contactPoint;
      } else if (Math.abs(g.t - bestT) <= 1e-4) {
        if (g.hitX) {
          bestHitX = true;
          if (g.snapX != null) bestSnapX = g.snapX;
        }
        if (g.hitY) {
          bestHitY = true;
          if (g.snapY != null) bestSnapY = g.snapY;
        }
      }
    }

    if (!Number.isFinite(bestT)) return null;
    return {
      t: bestT,
      hitX: bestHitX,
      hitY: bestHitY,
      snapX: bestSnapX,
      snapY: bestSnapY,
      contactPoint: bestContact,
    };
  }

  /**
   * V12.0 Exact ray-vs-expanded-circle intersection for smooth circular Enemy & Target hitboxes.
   * Returns hit distance `t`, orb center at impact `hitCenter`, outward unit normal `normal`,
   * and surface contact point `contactPoint` (or null if missed / already inside).
   */
  function rayCircleSolidIntersect(cx, cy, dx, dy, centerX, centerY, solidRadius, ballRadius) {
    const sr = Math.max(1, solidRadius || 1);
    const R = sr + Math.max(0, ballRadius || 0);
    const dist0 = Math.hypot(cx - centerX, cy - centerY);
    if (dist0 < R - 0.5) return null;
    const t = rayCircleIntersect(cx, cy, dx, dy, centerX, centerY, R);
    if (!Number.isFinite(t) || t <= 1e-4) return null;
    const hitX = cx + dx * t;
    const hitY = cy + dy * t;
    const nx = (hitX - centerX) / R;
    const ny = (hitY - centerY) / R;
    // Ray must genuinely be moving into the circle (v · n < 0)
    if (dx * nx + dy * ny >= -1e-6) return null;
    return {
      t,
      hitCenter: { x: hitX, y: hitY },
      normal: { x: nx, y: ny },
      contactPoint: {
        x: centerX + nx * sr,
        y: centerY + ny * sr,
      },
      radius: sr,
    };
  }

  /**
   * V12.0 Monster Strike Hybrid Circle Reflection Law (Bahamut snA=85638 — 明日原野):
   * Given incoming unit velocity v=(dx, dy) and outward circle normal n=(nx, ny) at impact:
   *  1. Compute 3 candidate reflections:
   *     - Horizontal reflection: r_H = (dx, -dy)
   *     - Vertical reflection:   r_V = (-dx, dy)   (strictly 180° opposite to r_H)
   *     - Tangent reflection:    r_T = v - 2(v·n)n (true circular billiard reflection)
   *  2. Outward filter: discard whichever of {r_H, r_V} points into the enemy (r·n < 0),
   *     keeping the unique outward orthogonal candidate `r_ortho`.
   *  3. 90° switch rule (Irehan / 謎反射): compare angle between `r_ortho` and `r_T`:
   *     - If angle <= 90° (r_ortho · r_T >= 0) -> use `r_ortho` (parallel H or V bounce).
   *     - If angle >  90° (r_ortho · r_T <  0) -> switch to `r_T` (non-parallel Tangent / Irehan!).
   *  4. Flags `nearDefectEdge` when |r_H · n| < 0.14 (~8° of grazing tangency where MS Defect Angle
   *     or H↔V flip occurs on tiny placement shifts).
   */
  function computeCircleHybridReflection(dx, dy, nx, ny) {
    const vLen = Math.hypot(dx, dy) || 1;
    const vx = dx / vLen;
    const vy = dy / vLen;
    const nLen = Math.hypot(nx, ny) || 1;
    const unx = nx / nLen;
    const uny = ny / nLen;

    // 1. Three candidates
    const rHx = vx;
    const rHy = -vy;
    const rVx = -vx;
    const rVy = vy;

    const vDotN = vx * unx + vy * uny;
    let rTx = vx - 2 * vDotN * unx;
    let rTy = vy - 2 * vDotN * uny;
    const tLen = Math.hypot(rTx, rTy) || 1;
    rTx /= tLen;
    rTy /= tLen;

    // 2. Outward filter (r_H · n = -(r_V · n))
    const dotH = rHx * unx + rHy * uny;
    const dotV = rVx * unx + rVy * uny;
    const nearDefectEdge = Math.abs(dotH) < 0.14;

    let rOx, rOy, orthoKind, flipX, flipY, outwardDot;
    if (dotH >= dotV) {
      rOx = rHx;
      rOy = rHy;
      orthoKind = 'ortho_h';
      flipX = false;
      flipY = true;
      outwardDot = dotH;
    } else {
      rOx = rVx;
      rOy = rVy;
      orthoKind = 'ortho_v';
      flipX = true;
      flipY = false;
      outwardDot = dotV;
    }

    // 3. 90° switch rule: angle(r_ortho, r_T) > 90° <=> dot(r_ortho, r_T) < 0
    const orthoDotTangent = rOx * rTx + rOy * rTy;
    const angleBetweenDeg = radToDeg(Math.acos(clamp(orthoDotTangent, -1, 1)));
    const isIrehan = orthoDotTangent < -1e-6;

    if (isIrehan) {
      return {
        dx: rTx,
        dy: rTy,
        reflectKind: 'tangent_irehan',
        irehan: true,
        flipX: false,
        flipY: false,
        orthoKind,
        angleBetweenDeg,
        outwardDot,
        nearDefectEdge,
      };
    }

    return {
      dx: rOx,
      dy: rOy,
      reflectKind: orthoKind,
      irehan: false,
      flipX,
      flipY,
      orthoKind,
      angleBetweenDeg,
      outwardDot,
      nearDefectEdge,
    };
  }

  function distPointToBoxChebyshev(px, py, box) {
    const qx = clamp(px, box.x, box.x + box.width);
    const qy = clamp(py, box.y, box.y + box.height);
    return Math.max(Math.abs(px - qx), Math.abs(py - qy));
  }

  function distPointToSurface(px, py, surf, bounds) {
    if (surf.kind === 'enemy' || surf.kind === 'target') {
      const e = surf.enemy;
      const r = Math.max(1, e.radius || e.hitRadius || 16);
      return Math.max(0, Math.hypot(px - e.x, py - e.y) - r);
    }
    if (surf.kind === 'obstacle') {
      return distPointToBoxChebyshev(px, py, surf.obs);
    }
    if (surf.kind === 'wall') {
      if (surf.wall === 'left') return Math.max(0, px - bounds.x);
      if (surf.wall === 'right') return Math.max(0, bounds.x + bounds.width - px);
      if (surf.wall === 'top') return Math.max(0, py - bounds.y);
      if (surf.wall === 'bottom') return Math.max(0, bounds.y + bounds.height - py);
    }
    return Infinity;
  }

  /**
   * V10 Sandwiching (卡點) Gap Evaluation between two solid surfaces (A, B).
   * At least one surface must be a non-vanishing Enemy; the other may be another Enemy, Wall, Block, or EC.
   * Enforces Rule 3.1 (gap >= MIN_SANDWICH_GAP_RATIO * r) and Rule 3.2 (gap <= 2 * r = orb diameter).
   */
  function computeSurfaceGapInfo(surfA, surfB, bounds, ballRadius) {
    if (!surfA || !surfB || surfA.id === surfB.id || ballRadius <= 0) return null;
    const isActor = (s) => s.kind === 'enemy' || s.kind === 'target';
    let a = surfA;
    let b = surfB;
    if (!isActor(a)) {
      if (!isActor(b)) return null;
      a = surfB;
      b = surfA;
    } else if (isActor(b)) {
      // Canonical order for Actor⇄Actor pairs: Enemy before Target, then lower index first (e.g. E1⇄E2, T1⇄T2, E1⇄T1)
      const rankA = a.kind === 'enemy' ? 0 : 1;
      const rankB = b.kind === 'enemy' ? 0 : 1;
      const idxA = a.kind === 'enemy' ? (a.enemyIndex != null ? a.enemyIndex : 0) : (a.targetIndex != null ? a.targetIndex : 0);
      const idxB = b.kind === 'enemy' ? (b.enemyIndex != null ? b.enemyIndex : 0) : (b.targetIndex != null ? b.targetIndex : 0);
      if (rankA > rankB || (rankA === rankB && (idxA > idxB || (idxA === idxB && String(a.label || '') > String(b.label || ''))))) {
        a = surfB;
        b = surfA;
      }
    }
    if (a.enemy && a.enemy.vanishOnHit) return null;
    if (isActor(b) && b.enemy && b.enemy.vanishOnHit) return null;

    const e1 = a.enemy;
    const r1 = Math.max(1, e1.radius || e1.hitRadius || 16);
    const minGap = ballRadius * MIN_SANDWICH_GAP_RATIO;
    const maxGap = ballRadius * MAX_SANDWICH_GAP_RATIO + 1e-4;

    let gapPx = Infinity;
    let midX = e1.x;
    let midY = e1.y;
    let ax = 1;
    let ay = 0;
    let spanMax = 0;
    let corridorHalfW = r1 + ballRadius * 1.15;

    if (isActor(b)) {
      const e2 = b.enemy;
      const r2 = Math.max(1, e2.radius || e2.hitRadius || 16);
      const vx = e2.x - e1.x;
      const vy = e2.y - e1.y;
      const d = Math.hypot(vx, vy);
      if (d < EPS) return null;
      gapPx = d - r1 - r2;
      ax = vx / d;
      ay = vy / d;
      spanMax = d;
      midX = e1.x + ax * (r1 + gapPx / 2);
      midY = e1.y + ay * (r1 + gapPx / 2);
      corridorHalfW = Math.max(r1, r2) + ballRadius * 1.15;
    } else if (b.kind === 'wall') {
      if (b.wall === 'left') {
        spanMax = e1.x - bounds.x;
        gapPx = spanMax - r1;
        ax = -1; ay = 0;
        midX = bounds.x + gapPx / 2;
        midY = e1.y;
      } else if (b.wall === 'right') {
        spanMax = bounds.x + bounds.width - e1.x;
        gapPx = spanMax - r1;
        ax = 1; ay = 0;
        midX = bounds.x + bounds.width - gapPx / 2;
        midY = e1.y;
      } else if (b.wall === 'top') {
        spanMax = e1.y - bounds.y;
        gapPx = spanMax - r1;
        ax = 0; ay = -1;
        midX = e1.x;
        midY = bounds.y + gapPx / 2;
      } else if (b.wall === 'bottom') {
        spanMax = bounds.y + bounds.height - e1.y;
        gapPx = spanMax - r1;
        ax = 0; ay = 1;
        midX = e1.x;
        midY = bounds.y + bounds.height - gapPx / 2;
      } else {
        return null;
      }
      corridorHalfW = r1 + ballRadius * 1.15;
    } else if (b.kind === 'obstacle') {
      const o = b.obs;
      const qx = clamp(e1.x, o.x, o.x + o.width);
      const qy = clamp(e1.y, o.y, o.y + o.height);
      const vx = qx - e1.x;
      const vy = qy - e1.y;
      const d = Math.hypot(vx, vy);
      if (d < EPS) return null;
      gapPx = d - r1;
      ax = vx / d;
      ay = vy / d;
      spanMax = d;
      midX = e1.x + ax * (r1 + gapPx / 2);
      midY = e1.y + ay * (r1 + gapPx / 2);
      corridorHalfW = Math.max(r1, Math.max(o.width, o.height) * 0.5) + ballRadius * 1.15;
    } else {
      return null;
    }

    const valid = gapPx >= minGap && gapPx <= maxGap;
    return {
      valid,
      gapPx,
      minGap,
      maxGap,
      midX,
      midY,
      ax,
      ay,
      originX: e1.x,
      originY: e1.y,
      spanMin: 0,
      spanMax,
      corridorHalfW,
      surfA: a,
      surfB: b,
    };
  }

  function isPointInGapCorridor(px, py, gapInfo, projPad) {
    const vx = px - gapInfo.originX;
    const vy = py - gapInfo.originY;
    const proj = vx * gapInfo.ax + vy * gapInfo.ay;
    const perp = Math.abs(vx * -gapInfo.ay + vy * gapInfo.ax);
    return (
      proj >= gapInfo.spanMin - projPad &&
      proj <= gapInfo.spanMax + projPad &&
      perp <= gapInfo.corridorHalfW
    );
  }

  /**
   * Compute multi-bounce trajectory inside a rectangular arena with Monster Strike stepped-staircase
   * enemy hitbox reflections (Reflect mode), Sandwiching (卡點), Hit Type Change Panels, and weak-point hits.
   *
   * @param {Object} params
   * @param {{x:number, y:number, width:number, height:number}} params.bounds Visual arena walls
   * @param {{x:number, y:number}} params.start Launch point in canvas coordinates
   * @param {number} params.angleDeg Launch angle in degrees (0=Right, 90=Up)
   * @param {number} params.maxBounces Number of reflections (0 = straight ray to first impact)
   * @param {number} [params.ballRadius=0] Monster hitbox radius in canvas pixels
   * @param {'reflect'|'pierce'|'walls'} [params.monsterType='walls'] Collision mode
   * @param {Array<{id:string, x:number, y:number, radius:number, kind?:string}>} [params.enemies=[]]
   * @param {Array<{id:string, x:number, y:number, radius:number, enemyId?:string}>} [params.weakPoints=[]]
   */
  const VALID_WALL_MODES = ['default', 'power_change', 'hit_charge', 'slip_change'];
  const VALID_LAUNCHER_MODES = ['flip180', 'reflectY', 'reflectX'];
  const CW_WALLS = ['top', 'right', 'bottom', 'left'];
  const OPP_WALL = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

  /**
   * V17.0 Stage-wide Launcher Panel angle transform (all 3 transforms are self-inverse involutions):
   * - 'flip180':  angle + 180° (opposite direction)
   * - 'reflectY': 180° - angle (mirror left <-> right across vertical Y-axis)
   * - 'reflectX': 360° - angle (mirror up <-> down across horizontal X-axis)
   */
  function computeLauncherAngle(angleDeg, mode) {
    if (mode === 'reflectY') return mirrorHorizontal(angleDeg);
    if (mode === 'reflectX') return mirrorVertical(angleDeg);
    return reverseAngle(angleDeg);
  }

  function computeTrajectory(params) {
    const bounds = params.bounds;
    const rawMaxBounces = Number.isFinite(params.maxBounces) ? Math.floor(params.maxBounces) : 5;
    const maxBounces = clamp(rawMaxBounces, 0, 20);
    const monsterType = params.monsterType || 'walls';
    const wallMode = VALID_WALL_MODES.includes(params.wallMode) ? params.wallMode : 'default';
    const pcwStartLevel = clamp(Math.round(Number(params.pcwStartLevel) || 1), 1, 3);
    const scwStartSide = CW_WALLS.includes(params.scwStartSide) ? params.scwStartSide : 'left';
    const isSCW = wallMode === 'slip_change';
    const enemies = Array.isArray(params.enemies) ? params.enemies : [];
    const targets = Array.isArray(params.targets) ? params.targets : [];
    const weakPoints = Array.isArray(params.weakPoints) ? params.weakPoints : [];
    const obstacles = Array.isArray(params.obstacles) ? params.obstacles : [];
    const ssMode = !!params.ssMode;
    // V13.1 SS Mode: during Strike Shot, hit type stays locked (ignore all Hit Type Change Panels!)
    const typePanels = ssMode ? [] : (Array.isArray(params.typePanels) ? params.typePanels : []);
    // V14.0 Invis Panels (80u floor switch: triggers once per panel, toggles visibility of all enemies & targets!)
    const invisPanels = Array.isArray(params.invisPanels) ? params.invisPanels : [];
    const tunnels = Array.isArray(params.tunnels) ? params.tunnels : [];
    const antiBlock = !!params.antiBlock;
    const activeObstacles = obstacles.filter((o) => o && (o.kind === 'energy_container' || !antiBlock));

    const maxSafeRadius = Math.max(0, Math.min(bounds.width, bounds.height) / 2 - 2);
    const ballRadius = clamp(params.ballRadius || 0, 0, maxSafeRadius);

    const minX = bounds.x + ballRadius;
    const maxX = bounds.x + bounds.width - ballRadius;
    const minY = bounds.y + ballRadius;
    const maxY = bounds.y + bounds.height - ballRadius;

    const effectiveBounds = {
      x: minX,
      y: minY,
      width: Math.max(1, maxX - minX),
      height: Math.max(1, maxY - minY),
      right: maxX,
      bottom: maxY,
    };

    const startX = clamp(params.start.x, minX, maxX);
    const startY = clamp(params.start.y, minY, maxY);

    let cx = startX;
    let cy = startY;
    const initDir = directionFromAngle(params.angleDeg);
    let curAbsDx = Math.abs(initDir.dx);
    let curAbsDy = Math.abs(initDir.dy);
    let signX = initDir.dx < 0 ? -1 : 1;
    let signY = initDir.dy < 0 ? -1 : 1;
    let dx = initDir.dx;
    let dy = initDir.dy;

    const segments = [];
    const bounces = [];
    const hitWeakPointIds = new Set();
    const hitEnemyIds = new Set();
    const hitTargetIds = new Set();
    const hitObstacleIds = new Set();
    const usedTypePanelIds = new Set();
    const usedInvisPanelIds = new Set();
    const usedTunnelColors = new Set();
    const tunnelTransits = [];
    // V16.0 Slip-Change Wall (SCW) state
    let activeSlipSide = scwStartSide;
    const usedChangeWalls = new Set();
    const slipTransits = [];
    const scwRotations = [];
    let slipCount = 0;
    const maxSlips = isSCW ? clamp(Math.max(4, maxBounces + 2), 4, 8) : 0;
    let slipLoopCapped = false;
    const vanishedEnemyIds = new Set();
    const vanishedTargetIds = new Set();
    const weakPointHits = [];
    let totalLength = 0;
    let irehanCount = 0;
    let sandwiched = null;

    let currentType = monsterType;
    let invisParity = params.initialInvisParity ? 1 : 0; // 0 = initial visibility, 1 = toggled (invis <-> visible)
    // V15.0:
    // - Defeated / manually vanished entities (`defeated: true`) are permanently off (NEVER reset by Invis Panels!)
    // - Live Shields/Bitons (`kind === 'shield'`) & 80u Fan/Warp Shields (`kind === 'fan_shield'`) are ALWAYS visible and immune to Invis Panels!
    const isShieldLike = (ent) => !!(ent && (ent.kind === 'shield' || ent.kind === 'fan_shield'));
    const isEntityVisible = (ent) => {
      if (!ent || ent.defeated) return false;
      if (isShieldLike(ent)) return true;
      return !!(ent.startInvisible ? invisParity === 1 : invisParity === 0);
    };

    // V15.0 Start-Inside Block(s) / EC Phase-Through:
    // If the ally starts overlapping a Block (or contiguous drag-placed series of touching Blocks) or an EC,
    // the initial trajectory phases straight through them instead of bouncing off their edges.
    // Once the ally exits a starting block cluster / EC, subsequent contacts bounce normally (respecting Anti-Block).
    const isPointInsideExpandedObs = (px, py, obs) => {
      if (!obs) return false;
      const pad = Math.max(0, ballRadius) - 0.25;
      return (
        px >= obs.x - pad &&
        px <= obs.x + obs.width + pad &&
        py >= obs.y - pad &&
        py <= obs.y + obs.height + pad
      );
    };
    const blocksAreAdjacent = (a, b) => {
      if (!a || !b || a.kind === 'energy_container' || b.kind === 'energy_container') return false;
      const tol = Math.max(4, Math.min(a.width, b.width) * 0.12);
      return (
        a.x <= b.x + b.width + tol &&
        a.x + a.width + tol >= b.x &&
        a.y <= b.y + b.height + tol &&
        a.y + a.height + tol >= b.y
      );
    };

    const phasingObsGroups = []; // Array of Sets of obstacle IDs currently being phased through
    const phasingObsIds = new Set();
    if (activeObstacles.length > 0) {
      const assigned = new Set();
      for (let i = 0; i < activeObstacles.length; i++) {
        const obs = activeObstacles[i];
        if (assigned.has(obs.id)) continue;
        if (!isPointInsideExpandedObs(startX, startY, obs)) continue;
        const grp = new Set([obs.id]);
        assigned.add(obs.id);
        if (obs.kind !== 'energy_container') {
          // Flood-fill all touching/contiguous Blocks placed side-by-side into one phase-through cluster
          const queue = [obs];
          while (queue.length > 0) {
            const cur = queue.shift();
            for (let j = 0; j < activeObstacles.length; j++) {
              const other = activeObstacles[j];
              if (assigned.has(other.id) || other.kind === 'energy_container') continue;
              if (blocksAreAdjacent(cur, other)) {
                assigned.add(other.id);
                grp.add(other.id);
                queue.push(other);
              }
            }
          }
        }
        phasingObsGroups.push(grp);
        grp.forEach((id) => phasingObsIds.add(id));
      }
    }

    const refreshPhasingObstacles = (px, py) => {
      if (phasingObsGroups.length === 0) return;
      for (let gi = phasingObsGroups.length - 1; gi >= 0; gi--) {
        const grp = phasingObsGroups[gi];
        let stillOverlapping = false;
        for (let i = 0; i < activeObstacles.length; i++) {
          const obs = activeObstacles[i];
          if (grp.has(obs.id) && isPointInsideExpandedObs(px, py, obs)) {
            stillOverlapping = true;
            break;
          }
        }
        if (!stillOverlapping) {
          grp.forEach((id) => phasingObsIds.delete(id));
          phasingObsGroups.splice(gi, 1);
        }
      }
    };

    const collideObstacles = activeObstacles.length > 0;
    let prevReflectSurfaces = [];

    const wallTitleMap = { left: 'Left Wall', right: 'Right Wall', top: 'Top Wall', bottom: 'Bottom Wall' };
    const makeWallSurf = (w) => ({ kind: 'wall', id: `wall_${w}`, wall: w, label: wallTitleMap[w] || 'Wall' });
    const makeObsSurf = (o, idx) => ({
      kind: 'obstacle',
      id: o.id,
      obsKind: o.kind,
      label: o.label || (o.kind === 'energy_container' ? `EC${idx + 1}` : `B${idx + 1}`),
      obs: o,
    });
    const makeEnemySurf = (en, idx) => ({
      kind: 'enemy',
      id: en.id,
      enemyIndex: idx,
      label: en.label || `E${idx + 1}`,
      enemy: en,
    });
    const makeTargetSurf = (t, idx) => ({
      kind: 'target',
      id: t.id != null ? t.id : `T${idx + 1}`,
      targetIndex: idx,
      label: t.label || `T${idx + 1}`,
      enemy: { x: t.x, y: t.y, radius: t.hitRadius || t.radius || 10, vanishOnHit: false },
    });

    const getAllSolidSurfaces = () => {
      const list = [makeWallSurf('left'), makeWallSurf('right'), makeWallSurf('top'), makeWallSurf('bottom')];
      for (let i = 0; i < activeObstacles.length; i++) {
        if (!phasingObsIds.has(activeObstacles[i].id)) {
          list.push(makeObsSurf(activeObstacles[i], i));
        }
      }
      for (let i = 0; i < enemies.length; i++) {
        const en = enemies[i];
        if (!en.vanishOnHit && !vanishedEnemyIds.has(en.id) && isEntityVisible(en)) {
          list.push(makeEnemySurf(en, i));
        }
      }
      for (let i = 0; i < targets.length; i++) {
        const tgt = targets[i];
        const tid = tgt.id != null ? tgt.id : `T${i + 1}`;
        if (!tgt.vanishOnHit && !vanishedTargetIds.has(tid) && isEntityVisible(tgt)) {
          list.push(makeTargetSurf(tgt, i));
        }
      }
      return list;
    };

    let bounceCount = 0;
    let guard = 0;
    const maxIterations = maxBounces + maxSlips + 1 + typePanels.length + invisPanels.length + tunnels.length + 24;

    while (bounceCount <= maxBounces && guard < maxIterations) {
      guard += 1;

      // 1. Check wall intersections
      let tx = Infinity;
      let wallX = null;
      if (dx > EPS) {
        tx = (maxX - cx) / dx;
        wallX = 'right';
      } else if (dx < -EPS) {
        tx = (minX - cx) / dx;
        wallX = 'left';
      }

      let ty = Infinity;
      let wallY = null;
      if (dy > EPS) {
        ty = (maxY - cy) / dy;
        wallY = 'bottom';
      } else if (dy < -EPS) {
        ty = (minY - cy) / dy;
        wallY = 'top';
      }

      const tWall = Math.min(tx, ty);

      // 2. V12.0 Smooth-Circle Enemy Hitbox Intersections (when currently in Reflect mode & enemy is visible!)
      let tEnemy = Infinity;
      const hitEnemyList = [];
      if (currentType === 'reflect' && enemies.length > 0) {
        for (let i = 0; i < enemies.length; i++) {
          const en = enemies[i];
          if (vanishedEnemyIds.has(en.id) || !isEntityVisible(en)) continue;
          const enR = Math.max(1, en.radius || en.hitRadius || 16);
          const geom = rayCircleSolidIntersect(cx, cy, dx, dy, en.x, en.y, enR, ballRadius);
          if (!geom) continue;
          if (geom.t < tEnemy - 1e-4) {
            tEnemy = geom.t;
            hitEnemyList.length = 0;
            hitEnemyList.push({ en, idx: i, geom });
          } else if (Math.abs(geom.t - tEnemy) <= 1e-4) {
            hitEnemyList.push({ en, idx: i, geom });
          }
        }
      }

      // 2B. V12.0 Smooth-Circle Target Hitbox Intersections (when currently in Reflect mode & target is visible!)
      let tTarget = Infinity;
      const hitTargetList = [];
      if (currentType === 'reflect' && targets.length > 0) {
        for (let i = 0; i < targets.length; i++) {
          const tgt = targets[i];
          const tid = tgt.id != null ? tgt.id : `T${i + 1}`;
          if (vanishedTargetIds.has(tid) || !isEntityVisible(tgt)) continue;
          const tgtR = Math.max(1, tgt.hitRadius || tgt.radius || 10);
          const geom = rayCircleSolidIntersect(cx, cy, dx, dy, tgt.x, tgt.y, tgtR, ballRadius);
          if (!geom) continue;
          if (geom.t < tTarget - 1e-4) {
            tTarget = geom.t;
            hitTargetList.length = 0;
            hitTargetList.push({ tgt, idx: i, geom });
          } else if (Math.abs(geom.t - tTarget) <= 1e-4) {
            hitTargetList.push({ tgt, idx: i, geom });
          }
        }
      }

      // 3. Check solid stage obstacles (Energy Containers ALWAYS, Blocks when Anti-Block is OFF)
      // Skip any obstacle(s) in `phasingObsIds` while the ally is still phasing out of its starting block(s)/EC!
      let tObs = Infinity;
      const hitObsList = [];
      if (collideObstacles) {
        for (let i = 0; i < activeObstacles.length; i++) {
          const obs = activeObstacles[i];
          if (phasingObsIds.has(obs.id)) continue;
          const geom = rayBoxIntersect(cx, cy, dx, dy, obs, ballRadius);
          if (!geom) continue;
          if (geom.t < tObs - 1e-4) {
            tObs = geom.t;
            hitObsList.length = 0;
            hitObsList.push({ obs, idx: i, geom });
          } else if (Math.abs(geom.t - tObs) <= 1e-4) {
            hitObsList.push({ obs, idx: i, geom });
          }
        }
      }

      const tMin = Math.min(tWall, tEnemy, tTarget, tObs);

      // 3B. V9.2 Check unused Hit Type Change Panels (65u floor panel: flips Pierce <-> Reflect mid-flight without bouncing!)
      let tTypePanel = Infinity;
      let hitTypePanel = null;
      if (typePanels.length > 0 && Number.isFinite(tMin) && tMin > 1e-4) {
        for (let i = 0; i < typePanels.length; i++) {
          const tp = typePanels[i];
          if (usedTypePanelIds.has(tp.id)) continue;
          const tpR = Math.max(4, tp.radius || 16);
          const distStart = Math.hypot(cx - tp.x, cy - tp.y);
          let ttp;
          if (distStart < tpR - 1e-2) {
            ttp = Math.min(0.05, tMin * 0.5);
          } else {
            ttp = rayCircleIntersect(cx, cy, dx, dy, tp.x, tp.y, tpR);
          }
          if (ttp < tTypePanel && ttp < tMin - 1e-4) {
            tTypePanel = ttp;
            hitTypePanel = tp;
          }
        }
      }

      // 3C. V12.2 Check unused paired Tele-Tunnels (80u portal: cuts off path on entry & teleports to dead centre of matching color partner, preserving exact angle & hit type!)
      let tTunnel = Infinity;
      let hitTunnel = null;
      let hitTunnelPartner = null;
      if (tunnels.length >= 2 && Number.isFinite(tMin) && tMin > 1e-4) {
        for (let i = 0; i < tunnels.length; i++) {
          const tn = tunnels[i];
          if (!tn || !tn.color || usedTunnelColors.has(tn.color)) continue;
          const partner = tunnels.find((other) => other && other.id !== tn.id && other.color === tn.color);
          if (!partner) continue;
          const tnR = Math.max(6, tn.radius || 20);
          const distStart = Math.hypot(cx - tn.x, cy - tn.y);
          let ttn;
          if (distStart < tnR - 1e-2) {
            ttn = Math.min(0.05, tMin * 0.5);
          } else {
            ttn = rayCircleIntersect(cx, cy, dx, dy, tn.x, tn.y, tnR);
          }
          if (ttn < tTunnel && ttn < tMin - 1e-4) {
            tTunnel = ttn;
            hitTunnel = tn;
            hitTunnelPartner = partner;
          }
        }
      }

      // 3D. V14.0 Check unused Invis Panels (80u square floor switch: triggers 1× per panel, toggles visibility of all enemies & targets!)
      let tInvisPanel = Infinity;
      let hitInvisPanel = null;
      if (invisPanels.length > 0 && Number.isFinite(tMin) && tMin > 1e-4) {
        for (let i = 0; i < invisPanels.length; i++) {
          const ip = invisPanels[i];
          if (!ip || usedInvisPanelIds.has(ip.id)) continue;
          const ipHalf = Math.max(6, ip.radius || 20);
          const insideStart = Math.abs(cx - ip.x) < ipHalf - 1e-2 && Math.abs(cy - ip.y) < ipHalf - 1e-2;
          let tip = Infinity;
          if (insideStart) {
            tip = Math.min(0.05, tMin * 0.5);
          } else {
            const boxGeom = rayBoxIntersect(
              cx,
              cy,
              dx,
              dy,
              { x: ip.x - ipHalf, y: ip.y - ipHalf, width: ipHalf * 2, height: ipHalf * 2 },
              0
            );
            if (boxGeom && Number.isFinite(boxGeom.t)) tip = boxGeom.t;
          }
          if (tip < tInvisPanel && tip < tMin - 1e-4) {
            tInvisPanel = tip;
            hitInvisPanel = ip;
          }
        }
      }

      // Trigger whichever floor transition (Tele-Tunnel, Type Panel, or Invis Panel) occurs first along this segment
      if (hitTunnel !== null && tTunnel <= tTypePanel && tTunnel <= tInvisPanel) {
        const nx = cx + dx * tTunnel;
        const ny = cy + dy * tTunnel;
        const segIndex = segments.length;
        const segFrom = { x: cx, y: cy };
        const segTo = { x: nx, y: ny };
        const exitX = clamp(hitTunnelPartner.x, minX, maxX);
        const exitY = clamp(hitTunnelPartner.y, minY, maxY);
        usedTunnelColors.add(hitTunnel.color);

        const transitInfo = {
          color: hitTunnel.color,
          entryId: hitTunnel.id,
          exitId: hitTunnelPartner.id,
          entryLabel: hitTunnel.label || 'TN1',
          exitLabel: hitTunnelPartner.label || 'TN2',
          entryPoint: segTo,
          exitPoint: { x: exitX, y: exitY },
          angleDeg: normalizeAngle(radToDeg(Math.atan2(-dy, dx))),
          hitType: currentType,
          segIndex,
        };
        tunnelTransits.push(transitInfo);

        segments.push({
          index: segIndex,
          bounceIndex: bounceCount,
          monsterTypeAtSeg: currentType,
          invisParity,
          from: segFrom,
          to: segTo,
          dx,
          dy,
          length: tTunnel,
          wall: 'tunnel',
          hitType: 'tunnel',
          tunnelColor: hitTunnel.color,
          tunnelEntryId: hitTunnel.id,
          tunnelExitId: hitTunnelPartner.id,
          tunnelEntryLabel: transitInfo.entryLabel,
          tunnelExitLabel: transitInfo.exitLabel,
          tunnelExitPoint: transitInfo.exitPoint,
          enemyId: null,
          obstacleId: null,
          contactPoint: segTo,
          isReflection: false,
        });

        for (let wIdx = 0; wIdx < weakPoints.length; wIdx++) {
          const wp = weakPoints[wIdx];
          const wpHitR = wp.radius + Math.max(3, ballRadius * 0.72);
          const chk = segmentCircleCheck(segFrom, segTo, wp.x, wp.y, wpHitR);
          if (chk.hit) {
            hitWeakPointIds.add(wp.id);
            weakPointHits.push({ wpId: wp.id, segIndex, point: chk.point });
          }
        }

        if (currentType === 'pierce' && enemies.length > 0) {
          for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
            const en = enemies[eIdx];
            if (vanishedEnemyIds.has(en.id) || !isEntityVisible(en)) continue;
            const chk = segmentCircleCheck(segFrom, segTo, en.x, en.y, en.hitRadius || en.radius);
            if (chk.hit) {
              hitEnemyIds.add(en.id);
              if (en.vanishOnHit) vanishedEnemyIds.add(en.id);
            }
          }
        }

        totalLength += tTunnel;
        prevReflectSurfaces = [];
        cx = exitX;
        cy = exitY;
        refreshPhasingObstacles(cx, cy);
        continue;
      }

      if (hitInvisPanel !== null && tInvisPanel <= tTypePanel) {
        const nx = cx + dx * tInvisPanel;
        const ny = cy + dy * tInvisPanel;
        const segIndex = segments.length;
        const segFrom = { x: cx, y: cy };
        const segTo = { x: nx, y: ny };
        const prevParity = invisParity;
        const nextParity = invisParity ^ 1;
        usedInvisPanelIds.add(hitInvisPanel.id);

        segments.push({
          index: segIndex,
          bounceIndex: bounceCount,
          monsterTypeAtSeg: currentType,
          invisParity: prevParity,
          invisParityAfter: nextParity,
          from: segFrom,
          to: segTo,
          dx,
          dy,
          length: tInvisPanel,
          wall: 'invis_panel',
          hitType: 'invis_panel',
          invisPanelId: hitInvisPanel.id,
          enemyId: null,
          obstacleId: null,
          contactPoint: segTo,
          isReflection: false,
        });

        if (currentType === 'pierce' && enemies.length > 0) {
          for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
            const en = enemies[eIdx];
            if (vanishedEnemyIds.has(en.id) || !isEntityVisible(en)) continue;
            const chk = segmentCircleCheck(segFrom, segTo, en.x, en.y, en.hitRadius || en.radius);
            if (chk.hit) {
              hitEnemyIds.add(en.id);
              if (en.vanishOnHit) vanishedEnemyIds.add(en.id);
            }
          }
        }

        totalLength += tInvisPanel;
        invisParity = nextParity;
        prevReflectSurfaces = [];
        cx = nx;
        cy = ny;
        refreshPhasingObstacles(cx, cy);
        continue;
      }

      if (hitTypePanel !== null) {
        const nx = cx + dx * tTypePanel;
        const ny = cy + dy * tTypePanel;
        const segIndex = segments.length;
        const segFrom = { x: cx, y: cy };
        const segTo = { x: nx, y: ny };
        const prevType = currentType;
        const nextType = currentType === 'pierce' ? 'reflect' : 'pierce';
        usedTypePanelIds.add(hitTypePanel.id);

        segments.push({
          index: segIndex,
          bounceIndex: bounceCount,
          monsterTypeAtSeg: prevType,
          invisParity,
          from: segFrom,
          to: segTo,
          dx,
          dy,
          length: tTypePanel,
          wall: 'type_panel',
          hitType: 'type_panel',
          typePanelId: hitTypePanel.id,
          hitTypeBefore: prevType,
          hitTypeAfter: nextType,
          enemyId: null,
          obstacleId: null,
          contactPoint: segTo,
          isReflection: false,
        });

        if (prevType === 'pierce' && enemies.length > 0) {
          for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
            const en = enemies[eIdx];
            if (vanishedEnemyIds.has(en.id) || !isEntityVisible(en)) continue;
            const chk = segmentCircleCheck(segFrom, segTo, en.x, en.y, en.hitRadius || en.radius);
            if (chk.hit) {
              hitEnemyIds.add(en.id);
              if (en.vanishOnHit) vanishedEnemyIds.add(en.id);
            }
          }
        }

        totalLength += tTypePanel;
        currentType = nextType;
        prevReflectSurfaces = [];
        cx = nx;
        cy = ny;
        refreshPhasingObstacles(cx, cy);
        continue;
      }

      if (!Number.isFinite(tMin) || tMin < 0) {
        break;
      }

      const obsHitsNow = hitObsList.length > 0 && tObs <= tMin + 1e-4;
      const enemyHitsNow = hitEnemyList.length > 0 && tEnemy <= tMin + 1e-4;
      const targetHitsNow = hitTargetList.length > 0 && tTarget <= tMin + 1e-4;
      const wallHitsNow = tWall <= tMin + 1e-4;

      // V16.0 Slip-Change Wall (SCW): Passing through the active Slip-Side exits from the opposite wall
      // preserving exact angle & hit type, counting as 0 bounces and NOT triggering Change-Side on exit wall!
      if (isSCW && !obsHitsNow && !enemyHitsNow && !targetHitsNow && wallHitsNow) {
        const hitXSlip = Math.abs(tx - tWall) <= CORNER_EPS;
        const hitYSlip = Math.abs(ty - tWall) <= CORNER_EPS;
        const touchedSlip = (hitXSlip && wallX === activeSlipSide) || (hitYSlip && wallY === activeSlipSide);
        if (touchedSlip) {
          const nx = clamp(cx + dx * tWall, minX, maxX);
          const ny = clamp(cy + dy * tWall, minY, maxY);
          const segIndex = segments.length;
          const segFrom = { x: cx, y: cy };
          const segTo = { x: nx, y: ny };
          const fromWall = activeSlipSide;
          const toWall = OPP_WALL[fromWall];
          const entryBorderPt = {
            x: fromWall === 'left' ? bounds.x : fromWall === 'right' ? bounds.x + bounds.width : nx,
            y: fromWall === 'top' ? bounds.y : fromWall === 'bottom' ? bounds.y + bounds.height : ny,
          };

          // Pierce weak-point / enemy / target contacts along the incoming slip segment
          for (let wIdx = 0; wIdx < weakPoints.length; wIdx++) {
            const wp = weakPoints[wIdx];
            const wpHitR = wp.radius + Math.max(3, ballRadius * 0.72);
            const chk = segmentCircleCheck(segFrom, segTo, wp.x, wp.y, wpHitR);
            if (chk.hit) {
              hitWeakPointIds.add(wp.id);
              weakPointHits.push({ wpId: wp.id, segIndex, point: chk.point });
            }
          }
          if (currentType === 'pierce' && enemies.length > 0) {
            for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
              const en = enemies[eIdx];
              if (vanishedEnemyIds.has(en.id) || !isEntityVisible(en)) continue;
              const chk = segmentCircleCheck(segFrom, segTo, en.x, en.y, en.hitRadius || en.radius);
              if (chk.hit) {
                hitEnemyIds.add(en.id);
                if (en.vanishOnHit) vanishedEnemyIds.add(en.id);
              }
            }
          }
          if (currentType === 'pierce' && targets.length > 0) {
            for (let tIdx = 0; tIdx < targets.length; tIdx++) {
              const tgt = targets[tIdx];
              const tid = tgt.id != null ? tgt.id : `T${tIdx + 1}`;
              if (vanishedTargetIds.has(tid) || !isEntityVisible(tgt)) continue;
              const chk = segmentCircleCheck(segFrom, segTo, tgt.x, tgt.y, tgt.hitRadius || tgt.radius || 10);
              if (chk.hit) {
                hitTargetIds.add(tid);
                if (tgt.vanishOnHit) vanishedTargetIds.add(tid);
              }
            }
          }

          if (slipCount < maxSlips) {
            const exitX = toWall === 'left' ? minX : toWall === 'right' ? maxX : nx;
            const exitY = toWall === 'top' ? minY : toWall === 'bottom' ? maxY : ny;
            const exitBorderPt = {
              x: toWall === 'left' ? bounds.x : toWall === 'right' ? bounds.x + bounds.width : nx,
              y: toWall === 'top' ? bounds.y : toWall === 'bottom' ? bounds.y + bounds.height : ny,
            };
            slipCount += 1;
            slipTransits.push({
              fromWall,
              toWall,
              entryPoint: entryBorderPt,
              exitPoint: exitBorderPt,
              entryCenter: { x: nx, y: ny },
              exitCenter: { x: exitX, y: exitY },
              angleDeg: normalizeAngle(radToDeg(Math.atan2(-dy, dx))),
              hitType: currentType,
              segIndex,
              slipNumber: slipCount,
            });
            segments.push({
              index: segIndex,
              bounceIndex: bounceCount,
              monsterTypeAtSeg: currentType,
              invisParity,
              from: segFrom,
              to: segTo,
              dx,
              dy,
              length: tWall,
              wall: fromWall,
              hitType: 'slip',
              slipFromWall: fromWall,
              slipToWall: toWall,
              slipEntryPoint: entryBorderPt,
              slipExitPoint: exitBorderPt,
              enemyId: null,
              obstacleId: null,
              contactPoint: entryBorderPt,
              isReflection: false,
            });
            totalLength += tWall;
            prevReflectSurfaces = [];
            cx = exitX;
            cy = exitY;
            refreshPhasingObstacles(cx, cy);
            continue;
          } else {
            // Infinite-slip safety cap (e.g. near-horizontal Left→Right→Left loop)
            slipLoopCapped = true;
            segments.push({
              index: segIndex,
              bounceIndex: bounceCount,
              monsterTypeAtSeg: currentType,
              invisParity,
              from: segFrom,
              to: segTo,
              dx,
              dy,
              length: tWall,
              wall: fromWall,
              hitType: 'slip_cap',
              slipFromWall: fromWall,
              enemyId: null,
              obstacleId: null,
              contactPoint: entryBorderPt,
              isReflection: false,
            });
            totalLength += tWall;
            break;
          }
        }
      }

      // Guard: if starting flush on a wall and aiming directly into it with no closer obstacle/enemy/target
      if (!obsHitsNow && !enemyHitsNow && !targetHitsNow && wallHitsNow && tWall <= 1e-4) {
        const hitX = Math.abs(tx - tWall) <= CORNER_EPS;
        const hitY = Math.abs(ty - tWall) <= CORNER_EPS;
        if (hitX) signX = -signX;
        if (hitY) signY = -signY;
        dx = signX * curAbsDx;
        dy = signY * curAbsDy;
        continue;
      }

      // V12.0 Unified Reflection:
      // - Walls & Square Obstacles (EC/Block): exact orthogonal axis-aligned reflection
      // - Smooth-Circle Enemies & Targets: Bahamut snA=85638 Hybrid Ortho/Tangent Law (predicts Irehan > 90°)
      const wallHitX = wallHitsNow && Math.abs(tx - tWall) <= CORNER_EPS;
      const wallHitY = wallHitsNow && Math.abs(ty - tWall) <= CORNER_EPS;
      const boxFlipX = wallHitX || (obsHitsNow && hitObsList.some((h) => h.geom.hitX));
      const boxFlipY = wallHitY || (obsHitsNow && hitObsList.some((h) => h.geom.hitY));

      let circleRef = null;
      let combNormal = null;
      if (enemyHitsNow || targetHitsNow) {
        let sumNx = 0;
        let sumNy = 0;
        if (enemyHitsNow) {
          for (let i = 0; i < hitEnemyList.length; i++) {
            sumNx += hitEnemyList[i].geom.normal.x;
            sumNy += hitEnemyList[i].geom.normal.y;
          }
        }
        if (targetHitsNow) {
          for (let i = 0; i < hitTargetList.length; i++) {
            sumNx += hitTargetList[i].geom.normal.x;
            sumNy += hitTargetList[i].geom.normal.y;
          }
        }
        const nLen = Math.hypot(sumNx, sumNy);
        if (nLen > 1e-6) {
          combNormal = { x: sumNx / nLen, y: sumNy / nLen };
          circleRef = computeCircleHybridReflection(dx, dy, combNormal.x, combNormal.y);
        }
      }

      let nx = cx + dx * tMin;
      let ny = cy + dy * tMin;
      if (combNormal && !obsHitsNow && !wallHitX && !wallHitY) {
        // Tiny outward nudge off smooth circle rim prevents self-re-intersection on grazing tangents
        nx += combNormal.x * 1e-3;
        ny += combNormal.y * 1e-3;
      }
      if (obsHitsNow) {
        for (let i = 0; i < hitObsList.length; i++) {
          const g = hitObsList[i].geom;
          if (g.hitX && g.snapX != null) nx = g.snapX;
          if (g.hitY && g.snapY != null) ny = g.snapY;
          hitObstacleIds.add(hitObsList[i].obs.id);
        }
      }
      if (wallHitX) nx = dx > 0 ? maxX : minX;
      if (wallHitY) ny = dy > 0 ? maxY : minY;
      nx = clamp(nx, minX, maxX);
      ny = clamp(ny, minY, maxY);

      let nextDx, nextDy;
      let reflectKind = 'wall';
      let isIrehanBounce = false;
      let isNearDefectEdge = !!(circleRef && circleRef.nearDefectEdge);

      if (circleRef && !boxFlipX && !boxFlipY) {
        reflectKind = circleRef.reflectKind;
        isIrehanBounce = !!circleRef.irehan;
        if (circleRef.irehan) {
          // Tangent (Irehan / 謎反射) reflection: update parallel lock to new post-irehan angle!
          nextDx = circleRef.dx;
          nextDy = circleRef.dy;
          curAbsDx = Math.abs(nextDx);
          curAbsDy = Math.abs(nextDy);
          signX = nextDx < 0 ? -1 : 1;
          signY = nextDy < 0 ? -1 : 1;
        } else {
          if (circleRef.flipX) signX = -signX;
          if (circleRef.flipY) signY = -signY;
          nextDx = signX * curAbsDx;
          nextDy = signY * curAbsDy;
        }
      } else {
        const flipX = boxFlipX || !!(circleRef && circleRef.flipX);
        const flipY = boxFlipY || !!(circleRef && circleRef.flipY);
        if (flipX) signX = -signX;
        if (flipY) signY = -signY;
        nextDx = signX * curAbsDx;
        nextDy = signY * curAbsDy;
        reflectKind = obsHitsNow ? 'obstacle' : 'wall';
      }

      // Primary bounce classification & metadata
      let hitType, wall, contactPoint;
      let hitObs = null;
      let hitEnemy = null;
      let hitTarget = null;
      const hitEnemyIdsNow = [];
      const hitTargetIdsNow = [];

      if (obsHitsNow) {
        const primaryHit =
          hitObsList.find((h) => h.obs.kind === 'energy_container') || hitObsList[0];
        hitObs = primaryHit.obs;
        hitType = hitObs.kind === 'energy_container' ? 'energy' : 'block';
        wall = hitType;
        contactPoint = primaryHit.geom.contactPoint;
      }
      if (enemyHitsNow) {
        hitEnemy = hitEnemyList[0].en;
        for (let i = 0; i < hitEnemyList.length; i++) {
          const eObj = hitEnemyList[i].en;
          hitEnemyIds.add(eObj.id);
          hitEnemyIdsNow.push(eObj.id);
          if (eObj.vanishOnHit) vanishedEnemyIds.add(eObj.id);
        }
        if (!obsHitsNow) {
          hitType = 'enemy';
          wall = hitEnemy.kind === 'boss' ? 'boss' : 'enemy';
          contactPoint = hitEnemyList[0].geom.contactPoint;
        }
      }
      if (targetHitsNow) {
        hitTarget = hitTargetList[0].tgt;
        for (let i = 0; i < hitTargetList.length; i++) {
          const tObj = hitTargetList[i].tgt;
          const tId = tObj.id != null ? tObj.id : `T${hitTargetList[i].idx + 1}`;
          hitTargetIds.add(tId);
          hitTargetIdsNow.push(tId);
          if (tObj.vanishOnHit) vanishedTargetIds.add(tId);
        }
        if (!obsHitsNow && !enemyHitsNow) {
          hitType = 'target';
          wall = 'target';
          contactPoint = hitTargetList[0].geom.contactPoint;
        }
      }
      if (!obsHitsNow && !enemyHitsNow && !targetHitsNow) {
        hitType = 'wall';
        wall = wallHitX && wallHitY ? 'corner' : wallHitX ? wallX : wallY;
        contactPoint = {
          x: wallHitX ? (dx > 0 ? bounds.x + bounds.width : bounds.x) : nx,
          y: wallHitY ? (dy > 0 ? bounds.y + bounds.height : bounds.y) : ny,
        };
      }

      // Build list of solid surfaces touched on THIS impact (for V10 Sandwiching detection)
      const curSurfaces = [];
      if (enemyHitsNow) {
        for (let i = 0; i < hitEnemyList.length; i++) {
          if (!hitEnemyList[i].en.vanishOnHit) {
            curSurfaces.push(makeEnemySurf(hitEnemyList[i].en, hitEnemyList[i].idx));
          }
        }
      }
      if (targetHitsNow) {
        for (let i = 0; i < hitTargetList.length; i++) {
          if (!hitTargetList[i].tgt.vanishOnHit) {
            curSurfaces.push(makeTargetSurf(hitTargetList[i].tgt, hitTargetList[i].idx));
          }
        }
      }
      if (obsHitsNow) {
        for (let i = 0; i < hitObsList.length; i++) {
          curSurfaces.push(makeObsSurf(hitObsList[i].obs, hitObsList[i].idx));
        }
      }
      if (wallHitX && wallX) curSurfaces.push(makeWallSurf(wallX));
      if (wallHitY && wallY) curSurfaces.push(makeWallSurf(wallY));

      // --- V10 Sandwiching (卡點) Detection (Reflect mode only!) ---
      let sandwichMatch = null;
      if (currentType === 'reflect' && ballRadius > 0 && curSurfaces.length > 0 && (enemies.length > 0 || targets.length > 0)) {
        const allSolids = getAllSolidSurfaces();
        const wedgeTol = Math.max(4, ballRadius * 0.24);
        const projPad = ballRadius * 0.30;

        // Trigger 1: Direct Wedge / Pinch into a valid gap (touching curSurf while also within pinch clearance of otherSurf)
        for (let i = 0; i < curSurfaces.length && !sandwichMatch; i++) {
          const sA = curSurfaces[i];
          for (let j = 0; j < allSolids.length; j++) {
            const sB = allSolids[j];
            if (sA.id === sB.id) continue;
            const gInfo = computeSurfaceGapInfo(sA, sB, bounds, ballRadius);
            if (!gInfo || !gInfo.valid) continue;
            const dOther = distPointToSurface(nx, ny, sB, bounds);
            if (dOther > ballRadius + wedgeTol) continue;
            if (!isPointInGapCorridor(nx, ny, gInfo, projPad)) continue;
            const distStartToMid = Math.hypot(cx - gInfo.midX, cy - gInfo.midY);
            const distEndToMid = Math.hypot(nx - gInfo.midX, ny - gInfo.midY);
            const dotToward = dx * (gInfo.midX - cx) + dy * (gInfo.midY - cy);
            if (distEndToMid <= distStartToMid + 2 || dotToward > 0) {
              sandwichMatch = { gInfo, reason: 'wedge' };
              break;
            }
          }
        }

        // Trigger 2: Rapid back-and-forth A -> B bounce inside the gap funnel
        if (!sandwichMatch && prevReflectSurfaces.length > 0) {
          const midSegX = (cx + nx) / 2;
          const midSegY = (cy + ny) / 2;
          for (let i = 0; i < prevReflectSurfaces.length && !sandwichMatch; i++) {
            const sPrev = prevReflectSurfaces[i];
            for (let j = 0; j < curSurfaces.length; j++) {
              const sCur = curSurfaces[j];
              if (sPrev.id === sCur.id) continue;
              const gInfo = computeSurfaceGapInfo(sPrev, sCur, bounds, ballRadius);
              if (!gInfo || !gInfo.valid) continue;
              if (tMin > gInfo.corridorHalfW * 2.2) continue;
              if (
                isPointInGapCorridor(nx, ny, gInfo, projPad) &&
                isPointInGapCorridor(midSegX, midSegY, gInfo, projPad)
              ) {
                sandwichMatch = { gInfo, reason: 'trap_bounce' };
                break;
              }
            }
          }
        }
      }

      const segIndex = segments.length;
      const isSandwich = sandwichMatch !== null;
      const isReflection = !isSandwich && bounceCount < maxBounces;
      const segFrom = { x: cx, y: cy };
      const segTo = { x: nx, y: ny };

      if (isSandwich) {
        const gInfo = sandwichMatch.gInfo;
        const sA = gInfo.surfA;
        const sB = gInfo.surfB;
        const swEnemyIds = [];
        const swEnemyLabels = [];
        const swTargetIds = [];
        const swTargetLabels = [];
        const swActorLabels = [];
        const regActor = (s) => {
          if (s.kind === 'enemy') {
            hitEnemyIds.add(s.id);
            swEnemyIds.push(s.id);
            swEnemyLabels.push(s.label);
            swActorLabels.push(s.label);
          } else if (s.kind === 'target') {
            hitTargetIds.add(s.id);
            swTargetIds.push(s.id);
            swTargetLabels.push(s.label);
            swActorLabels.push(s.label);
          } else if (s.kind === 'obstacle') {
            hitObstacleIds.add(s.id);
          }
        };
        regActor(sA);
        regActor(sB);
        sandwiched = {
          x: nx,
          y: ny,
          gapMidX: gInfo.midX,
          gapMidY: gInfo.midY,
          gapPx: gInfo.gapPx,
          minGapPx: gInfo.minGap,
          maxGapPx: gInfo.maxGap,
          bounceIndex: bounceCount,
          segIndex,
          reason: sandwichMatch.reason,
          pairLabel: `${sA.label}⇄${sB.label}`,
          surfaceA: { kind: sA.kind, obsKind: sA.obsKind || null, id: sA.id, label: sA.label },
          surfaceB: { kind: sB.kind, obsKind: sB.obsKind || null, id: sB.id, label: sB.label },
          enemyIds: swEnemyIds,
          enemyLabels: swEnemyLabels,
          targetIds: swTargetIds,
          targetLabels: swTargetLabels,
          actorLabels: swActorLabels,
        };
      }

      // V16.0 SCW Change-Side rotation: unused Change-Side wall rotates active Slip-Side clockwise once (1-hit rule per wall)
      let scwRotationsNow = null;
      if (isSCW && isReflection && !obsHitsNow && !enemyHitsNow && !targetHitsNow && wallHitsNow) {
        const hitWallsNow = [];
        if (wallHitX && wallX) hitWallsNow.push(wallX);
        if (wallHitY && wallY) hitWallsNow.push(wallY);
        for (let hi = 0; hi < hitWallsNow.length; hi++) {
          const wName = hitWallsNow[hi];
          if (wName !== activeSlipSide && !usedChangeWalls.has(wName)) {
            usedChangeWalls.add(wName);
            const fromSlip = activeSlipSide;
            activeSlipSide = CW_WALLS[(CW_WALLS.indexOf(activeSlipSide) + 1) % 4];
            const rotInfo = {
              triggerWall: wName,
              fromSlip,
              toSlip: activeSlipSide,
              bounceNumber: bounceCount + 1,
              segIndex,
            };
            scwRotations.push(rotInfo);
            if (!scwRotationsNow) scwRotationsNow = [];
            scwRotationsNow.push(rotInfo);
          }
        }
      }

      segments.push({
        index: segIndex,
        bounceIndex: bounceCount,
        monsterTypeAtSeg: currentType,
        invisParity,
        from: segFrom,
        to: segTo,
        dx,
        dy,
        length: tMin,
        wall: isSandwich ? 'sandwich' : wall,
        hitType: isSandwich ? 'sandwich' : hitType,
        reflectKind: isSandwich ? 'sandwich' : reflectKind,
        irehan: !isSandwich && isReflection && isIrehanBounce,
        nearDefectEdge: !isSandwich && isReflection && isNearDefectEdge,
        enemyId: hitEnemy ? hitEnemy.id : null,
        enemyIds: hitEnemyIdsNow,
        targetId: hitTarget ? (hitTarget.id != null ? hitTarget.id : hitTargetIdsNow[0]) : null,
        targetIds: hitTargetIdsNow,
        obstacleId: hitObs ? hitObs.id : null,
        contactPoint,
        isReflection,
        isSandwich,
        sandwichInfo: isSandwich ? sandwiched : null,
        scwRotation: scwRotationsNow ? scwRotationsNow[scwRotationsNow.length - 1] : null,
        scwRotations: scwRotationsNow,
      });

      // Check weak-point intersections along this segment
      for (let wIdx = 0; wIdx < weakPoints.length; wIdx++) {
        const wp = weakPoints[wIdx];
        const wpHitR = wp.radius + Math.max(3, ballRadius * 0.72);
        const chk = segmentCircleCheck(segFrom, segTo, wp.x, wp.y, wpHitR);
        if (chk.hit) {
          hitWeakPointIds.add(wp.id);
          weakPointHits.push({
            wpId: wp.id,
            segIndex,
            point: chk.point,
          });
        }
      }

      // In Pierce mode, also record visible enemies & targets passed through along this segment (and track vanishOnHit)
      if (currentType === 'pierce' && enemies.length > 0) {
        for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
          const en = enemies[eIdx];
          if (vanishedEnemyIds.has(en.id) || !isEntityVisible(en)) continue;
          const chk = segmentCircleCheck(segFrom, segTo, en.x, en.y, en.hitRadius || en.radius);
          if (chk.hit) {
            hitEnemyIds.add(en.id);
            if (en.vanishOnHit) vanishedEnemyIds.add(en.id);
          }
        }
      }
      if (currentType === 'pierce' && targets.length > 0) {
        for (let tIdx = 0; tIdx < targets.length; tIdx++) {
          const tgt = targets[tIdx];
          const tid = tgt.id != null ? tgt.id : `T${tIdx + 1}`;
          if (vanishedTargetIds.has(tid) || !isEntityVisible(tgt)) continue;
          const chk = segmentCircleCheck(segFrom, segTo, tgt.x, tgt.y, tgt.hitRadius || tgt.radius || 10);
          if (chk.hit) {
            hitTargetIds.add(tid);
            if (tgt.vanishOnHit) vanishedTargetIds.add(tid);
          }
        }
      }

      totalLength += tMin;

      // V10 Rule 3.3: If sandwiched, the path ends right in the gap!
      if (isSandwich) {
        break;
      }

      if (isReflection) {
        if (isIrehanBounce) irehanCount += 1;
        bounces.push({
          bounceNumber: bounceCount + 1,
          monsterTypeAtBounce: currentType,
          center: segTo,
          contactPoint,
          wall,
          hitType,
          reflectKind,
          irehan: isIrehanBounce,
          nearDefectEdge: isNearDefectEdge,
          enemyId: hitEnemy ? hitEnemy.id : null,
          targetId: hitTarget ? (hitTarget.id != null ? hitTarget.id : hitTargetIdsNow[0]) : null,
          obstacleId: hitObs ? hitObs.id : null,
          incomingAngleDeg: normalizeAngle(radToDeg(Math.atan2(-dy, dx))),
          outgoingAngleDeg: normalizeAngle(radToDeg(Math.atan2(-nextDy, nextDx))),
          scwRotation: scwRotationsNow ? scwRotationsNow[scwRotationsNow.length - 1] : null,
        });
      }

      prevReflectSurfaces = currentType === 'reflect' ? curSurfaces : [];
      bounceCount += 1;
      dx = nextDx;
      dy = nextDy;
      cx = nx;
      cy = ny;
      refreshPhasingObstacles(cx, cy);
    }

    return {
      segments,
      bounces,
      totalLength,
      totalLengthInWidths: bounds.width > 0 ? totalLength / bounds.width : 0,
      effectiveBounds,
      clampedStart: { x: startX, y: startY },
      ballRadius,
      angleInfo: describeAngle(params.angleDeg),
      hitWeakPointIds: Array.from(hitWeakPointIds),
      hitEnemyIds: Array.from(hitEnemyIds),
      hitTargetIds: Array.from(hitTargetIds),
      hitObstacleIds: Array.from(hitObstacleIds),
      usedTypePanelIds: Array.from(usedTypePanelIds),
      usedInvisPanelIds: Array.from(usedInvisPanelIds),
      usedTunnelColors: Array.from(usedTunnelColors),
      tunnelTransits,
      wallMode,
      pcwStartLevel,
      scwStartSide,
      slipTransits,
      scwRotations,
      endingSlipSide: activeSlipSide,
      usedChangeWalls: Array.from(usedChangeWalls),
      slipLoopCapped,
      startingHitType: monsterType,
      endingHitType: currentType,
      endingInvisParity: invisParity,
      ssMode,
      irehanCount,
      hasIrehan: irehanCount > 0,
      sandwiched,
      weakPointHits,
    };
  }

  /**
   * Checks whether a computed trajectory passes within `hitRadius` of a target point
   * at or after cumulative travel distance `minLength`.
   */
  function checkTrajectoryHitsPointAfter(trajectory, point, hitRadius, minLength) {
    if (!trajectory || !trajectory.segments || !point) {
      return { hit: false, minDist: Infinity, segIndex: -1, bouncesBeforeHit: -1, lengthToHit: 0, point: null };
    }
    const tol = Math.max(1, hitRadius || 10);
    const minL = Math.max(0, minLength || 0);
    let cumLen = 0;
    let bestMissDist = Infinity;

    for (let i = 0; i < trajectory.segments.length; i++) {
      const seg = trajectory.segments[i];
      const segEndLen = cumLen + seg.length;
      if (segEndLen >= minL - 1e-6) {
        const chk = segmentCircleCheck(seg.from, seg.to, point.x, point.y, tol);
        if (chk.dist < bestMissDist) bestMissDist = chk.dist;
        if (chk.hit) {
          const segPart = Math.hypot(chk.point.x - seg.from.x, chk.point.y - seg.from.y);
          const hitLen = cumLen + segPart;
          if (hitLen >= minL - 1e-4) {
            return {
              hit: true,
              minDist: chk.dist,
              segIndex: i,
              bouncesBeforeHit: i,
              lengthToHit: hitLen,
              point: chk.point,
            };
          }
        }
      }
      cumLen = segEndLen;
    }

    return {
      hit: false,
      minDist: bestMissDist,
      segIndex: -1,
      bouncesBeforeHit: -1,
      lengthToHit: 0,
      point: null,
    };
  }

  /**
   * Checks whether a computed trajectory passes within `hitRadius` of a target point.
   */
  function checkTrajectoryHitsPoint(trajectory, point, hitRadius) {
    return checkTrajectoryHitsPointAfter(trajectory, point, hitRadius, 0);
  }

  /**
   * Closed-form mirror-unfolding route solver for Pierce-type trajectories.
   * Finds all exact 0..maxBounces wall-reflection angles from `start` through `target`
   * inside the effective bounce rectangle (bounds inset by ballRadius).
   */
  function solvePierceRoutes(params) {
    const bounds = params.bounds;
    if (!bounds || bounds.width <= 4 || bounds.height <= 4 || !params.start || !params.target) {
      return [];
    }

    const maxR = Math.max(0, Math.min(bounds.width, bounds.height) * 0.45);
    const r = clamp(params.ballRadius || 0, 0, maxR);
    const minX = bounds.x + r;
    const maxX = bounds.x + bounds.width - r;
    const minY = bounds.y + r;
    const maxY = bounds.y + bounds.height - r;
    const W = maxX - minX;
    const H = maxY - minY;
    if (W <= 2 || H <= 2) return [];

    const maxBounces = clamp(Math.round(params.maxBounces != null ? params.maxBounces : 3), 0, 4);
    const maxResults = Math.max(1, params.maxResults || 28);

    const sx = clamp(params.start.x, minX, maxX);
    const sy = clamp(params.start.y, minY, maxY);
    const tx = clamp(params.target.x, minX, maxX);
    const ty = clamp(params.target.y, minY, maxY);
    const ux = tx - minX;
    const uy = ty - minY;

    const wallChar = { left: 'L', right: 'R', top: 'T', bottom: 'B', corner: 'C', block: 'BLK', energy: 'EC' };
    const hitTol = Math.max(1.5, Math.min(W, H) * 0.004);
    const candidates = [];

    for (let bounces = 0; bounces <= maxBounces; bounces++) {
      for (let nx = -bounces; nx <= bounces; nx++) {
        const rem = bounces - Math.abs(nx);
        const nyList = rem === 0 ? [0] : [-rem, rem];

        for (let ni = 0; ni < nyList.length; ni++) {
          const ny = nyList[ni];
          const vx = (((nx % 2) + 2) % 2 === 0)
            ? minX + nx * W + ux
            : minX + (nx + 1) * W - ux;
          const vy = (((ny % 2) + 2) % 2 === 0)
            ? minY + ny * H + uy
            : minY + (ny + 1) * H - uy;

          const dx = vx - sx;
          const dy = vy - sy;
          const dist = Math.hypot(dx, dy);
          if (dist < 2) continue;

          const angleDeg = angleFromPoints({ x: sx, y: sy }, { x: vx, y: vy });
          const traj = computeTrajectory({
            bounds,
            start: { x: sx, y: sy },
            angleDeg,
            maxBounces: bounces,
            ballRadius: r,
            monsterType: 'pierce',
          });

          // Ensure first arrival at target occurs on the exact `bounces`-th segment
          let firstHitSeg = -1;
          for (let s = 0; s < traj.segments.length; s++) {
            const seg = traj.segments[s];
            const chk = segmentCircleCheck(seg.from, seg.to, tx, ty, hitTol);
            if (chk.hit) {
              firstHitSeg = s;
              break;
            }
          }
          if (firstHitSeg !== bounces) continue;

          const wallSeq = traj.bounces.slice(0, bounces).map((b) => wallChar[b.wall] || '?');
          const wallLabel = bounces === 0 ? 'Direct' : wallSeq.join('→');

          candidates.push({
            bounces,
            angleDeg,
            wallSeq,
            wallLabel,
            lengthPx: dist,
            lengthInWidths: bounds.width > 0 ? dist / bounds.width : 0,
            nx,
            ny,
          });
        }
      }
    }

    // Sort by bounce count ascending, then total travel distance ascending
    candidates.sort((a, b) => (a.bounces - b.bounces) || (a.lengthPx - b.lengthPx));

    // Deduplicate near-identical launch angles (e.g., degenerate corner/wall alignments)
    const unique = [];
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const dup = unique.some((u) => {
        const diff = Math.abs(u.angleDeg - c.angleDeg);
        const circDiff = Math.min(diff, 360 - diff);
        return circDiff < 0.18;
      });
      if (!dup) {
        unique.push(c);
        if (unique.length >= maxResults) break;
      }
    }

    return unique;
  }

  /**
   * Evaluates a computed Pierce trajectory against 1 or more target pins.
   * When `ordered` is true, targets must be pierced sequentially in index order (T1 -> T2 -> ...).
   */
  function evaluateTrajectoryTargets(trajectory, targets, hitRadius, ordered) {
    const list = Array.isArray(targets) ? targets : [];
    const totalTargets = list.length;
    const perTarget = [];
    const wallChar = { left: 'L', right: 'R', top: 'T', bottom: 'B', corner: 'C', block: 'BLK', energy: 'EC' };

    if (!trajectory || totalTargets === 0) {
      return {
        perTarget,
        hitCount: 0,
        totalTargets,
        allHit: false,
        bounces: 0,
        lengthToLastHit: 0,
        maxMissDist: Infinity,
        orderIndices: [],
        orderLabel: '',
        wallSeq: [],
        wallLabel: 'Direct',
      };
    }

    let cursorLen = 0;
    let chainBroken = false;
    const hitItems = [];

    for (let i = 0; i < totalTargets; i++) {
      const t = list[i];
      const tol = Math.max(1, t.hitRadius || hitRadius || 12);
      let res;
      if (ordered) {
        if (chainBroken) {
          res = { hit: false, minDist: Infinity, segIndex: -1, bouncesBeforeHit: -1, lengthToHit: 0, point: null };
        } else {
          res = checkTrajectoryHitsPointAfter(trajectory, t, tol, cursorLen);
          if (res.hit) {
            cursorLen = res.lengthToHit + 1e-3;
          } else {
            chainBroken = true;
          }
        }
      } else {
        res = checkTrajectoryHitsPointAfter(trajectory, t, tol, 0);
      }

      const entry = {
        index: i,
        id: t.id != null ? t.id : `T${i + 1}`,
        ...res,
      };
      perTarget.push(entry);
      if (res.hit) hitItems.push(entry);
    }

    hitItems.sort((a, b) => a.lengthToHit - b.lengthToHit);

    const hitCount = hitItems.length;
    const allHit = hitCount === totalTargets && totalTargets > 0;
    const bounces = hitCount > 0 ? hitItems[hitCount - 1].bouncesBeforeHit : 0;
    const lengthToLastHit = hitCount > 0 ? hitItems[hitCount - 1].lengthToHit : 0;
    const maxMissDist = hitCount > 0 ? Math.max(...hitItems.map((h) => h.minDist)) : Infinity;
    const orderIndices = hitItems.map((h) => h.index);
    const orderLabel = orderIndices.map((idx) => `T${idx + 1}`).join('→');
    const wallSeq = (trajectory.bounces || []).slice(0, bounces).map((b) => wallChar[b.wall] || '?');
    const wallLabel = bounces === 0 ? 'Direct' : wallSeq.join('→');

    return {
      perTarget,
      hitCount,
      totalTargets,
      allHit,
      bounces,
      lengthToLastHit,
      maxMissDist,
      orderIndices,
      orderLabel,
      wallSeq,
      wallLabel,
    };
  }

  /**
   * Chronological Energy Container simulation along a computed Pierce trajectory:
   * - Bouncing off an Energy Container (`kind: 'energy_container'`) grants +1 energy (up to its `charges`, default 1).
   * - Passing through ANY Enemy / WP target circle consumes 1 energy (if energy > 0), delivering 1 energized hit to it.
   * - Checks whether all targets with `energyNeeded > 0` receive >= `energyNeeded` energized hits.
   */
  function evaluateEnergyTrajectory(trajectory, targets, obstacles, defaultHitRadius) {
    const list = Array.isArray(targets) ? targets : [];
    const obsList = Array.isArray(obstacles) ? obstacles : [];
    const wallChar = { left: 'L', right: 'R', top: 'T', bottom: 'B', corner: 'C', block: 'BLK', energy: 'EC' };

    const ecMap = new Map();
    let ecCounter = 0;
    for (let i = 0; i < obsList.length; i++) {
      const o = obsList[i];
      if (o && o.kind === 'energy_container') {
        ecCounter++;
        const cap = Math.max(1, Math.round(o.charges != null ? o.charges : 1));
        ecMap.set(o.id, { index: ecCounter, charges: cap, remaining: cap });
      }
    }

    const totalTargets = list.length;
    const rawHits = new Int32Array(totalTargets);
    const energizedHits = new Int32Array(totalTargets);
    const firstBounceHit = new Int32Array(totalTargets).fill(-1);
    const firstEnergizedBounce = new Int32Array(totalTargets).fill(-1);
    const bestDist = new Float64Array(totalTargets).fill(Infinity);
    const lastHitSeg = new Int32Array(totalTargets).fill(-10);
    const lastHitLen = new Float64Array(totalTargets).fill(-999);

    const requiredIndices = [];
    for (let i = 0; i < totalTargets; i++) {
      if ((list[i].energyNeeded || 0) > 0) requiredIndices.push(i);
    }

    const events = [];
    let energy = 0;
    let cumLen = 0;
    let goalReached = false;
    let goalBounces = 0;
    let goalLength = 0;
    let goalEventCount = 0;

    if (trajectory && Array.isArray(trajectory.segments)) {
      for (let s = 0; s < trajectory.segments.length; s++) {
        const seg = trajectory.segments[s];
        const segHits = [];

        for (let ti = 0; ti < totalTargets; ti++) {
          const t = list[ti];
          const tol = Math.max(1, t.hitRadius || defaultHitRadius || 10);
          const chk = segmentCircleCheck(seg.from, seg.to, t.x, t.y, tol);
          if (chk.dist < bestDist[ti]) bestDist[ti] = chk.dist;
          if (chk.hit) {
            const segDist = Math.hypot(chk.point.x - seg.from.x, chk.point.y - seg.from.y);
            const absLen = cumLen + segDist;
            // Avoid double-counting the exact same overlap right across a bounce vertex
            if (lastHitSeg[ti] === s - 1 && absLen - lastHitLen[ti] < 5) continue;
            segHits.push({ ti, segDist, absLen, dist: chk.dist, point: chk.point });
          }
        }

        segHits.sort((a, b) => a.segDist - b.segDist);

        for (let h = 0; h < segHits.length; h++) {
          const sh = segHits[h];
          const ti = sh.ti;
          rawHits[ti] += 1;
          lastHitSeg[ti] = s;
          lastHitLen[ti] = sh.absLen;
          if (firstBounceHit[ti] < 0) firstBounceHit[ti] = s;

          const energyBefore = energy;
          const energized = energy > 0;
          if (energized) {
            energy -= 1;
            energizedHits[ti] += 1;
            if (firstEnergizedBounce[ti] < 0) firstEnergizedBounce[ti] = s;
          }

          events.push({
            type: 'target',
            targetIndex: ti,
            segIndex: s,
            lengthAtEvent: sh.absLen,
            dist: sh.dist,
            energized,
            energyBefore,
            energyAfter: energy,
          });

          if (!goalReached && requiredIndices.length > 0) {
            let allDone = true;
            for (let ri = 0; ri < requiredIndices.length; ri++) {
              const idx = requiredIndices[ri];
              if (energizedHits[idx] < (list[idx].energyNeeded || 1)) {
                allDone = false;
                break;
              }
            }
            if (allDone) {
              goalReached = true;
              goalBounces = s;
              goalLength = sh.absLen;
              goalEventCount = events.length;
            }
          }
        }

        cumLen += seg.length;

        // End of segment: check if we bounced off an Energy Container (+1 energy if charges remain)
        if (seg.isReflection && seg.hitType === 'energy' && seg.obstacleId && ecMap.has(seg.obstacleId)) {
          const ec = ecMap.get(seg.obstacleId);
          if (ec.remaining > 0) {
            ec.remaining -= 1;
            const energyBefore = energy;
            energy += 1;
            events.push({
              type: 'ec',
              ecIndex: ec.index,
              obstacleId: seg.obstacleId,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: cumLen,
              energyBefore,
              energyAfter: energy,
            });
          }
        }
      }
    }

    let satisfiedCount = 0;
    let maxMissDist = 0;
    const perTarget = [];
    for (let i = 0; i < totalTargets; i++) {
      const needed = list[i].energyNeeded || 0;
      const gotE = energizedHits[i];
      const satisfied = needed > 0 ? gotE >= needed : rawHits[i] > 0;
      if (needed > 0 && gotE >= needed) {
        satisfiedCount++;
        if (bestDist[i] > maxMissDist) maxMissDist = bestDist[i];
      }
      perTarget.push({
        index: i,
        id: list[i].id != null ? list[i].id : `T${i + 1}`,
        hit: needed > 0 ? gotE >= needed : rawHits[i] > 0,
        rawHits: rawHits[i],
        energizedHits: gotE,
        energyNeeded: needed,
        satisfied,
        bouncesBeforeHit: firstEnergizedBounce[i] >= 0 ? firstEnergizedBounce[i] : firstBounceHit[i],
        minDist: bestDist[i],
      });
    }

    const totalRequired = requiredIndices.length;
    const allSatisfied = totalRequired > 0 && satisfiedCount === totalRequired;
    const finalBounces = goalReached
      ? goalBounces
      : events.length > 0
        ? events[events.length - 1].segIndex
        : 0;
    const finalLength = goalReached
      ? goalLength
      : events.length > 0
        ? events[events.length - 1].lengthAtEvent
        : 0;

    const seqEvents = goalReached ? events.slice(0, goalEventCount) : events;
    const seqParts = [];
    for (let i = 0; i < seqEvents.length; i++) {
      const ev = seqEvents[i];
      if (ev.type === 'ec') {
        seqParts.push(`EC${ev.ecIndex}`);
      } else {
        const needed = list[ev.targetIndex].energyNeeded || 0;
        const prefix = needed > 0 ? `T${ev.targetIndex + 1}` : `E${ev.targetIndex + 1}`;
        seqParts.push(ev.energized ? `${prefix}⚡` : prefix);
      }
    }
    const sequenceLabel = seqParts.join('→') || 'None';
    const wallSeq = (trajectory && trajectory.bounces ? trajectory.bounces : [])
      .slice(0, finalBounces)
      .map((b) => wallChar[b.wall] || '?');
    const wallLabel = finalBounces === 0 ? 'Direct' : wallSeq.join('→');

    return {
      energyMode: true,
      perTarget,
      events: seqEvents,
      allEvents: events,
      hitCount: satisfiedCount,
      totalTargets: totalRequired,
      allHit: allSatisfied,
      satisfiedCount,
      totalRequired,
      allSatisfied,
      bounces: finalBounces,
      lengthToLastHit: finalLength,
      maxMissDist: satisfiedCount > 0 ? maxMissDist : Infinity,
      orderLabel: sequenceLabel,
      sequenceLabel,
      wallSeq,
      wallLabel,
      endingEnergy: energy,
    };
  }

  /**
   * Multi-target Pierce route solver.
   * - For 1 target: delegates to exact closed-form mirror-unfolding (`solvePierceRoutes`).
   * - For 2+ targets: combines a 0.5° full-circle sweep with exact mirror-unfolded target seeds,
   *   groups passing angular corridors, and refines each corridor to 0.05° to find the dead-center
   *   launch angle and forgiving angular margin (±deg).
   */
  function solveMultiTargetPierceRoutes(params) {
    const bounds = params.bounds;
    const start = params.start;
    const targets = Array.isArray(params.targets) ? params.targets : [];
    if (!bounds || bounds.width <= 4 || bounds.height <= 4 || !start || targets.length === 0) {
      return [];
    }

    const maxR = Math.max(0, Math.min(bounds.width, bounds.height) * 0.45);
    const r = clamp(params.ballRadius || 0, 0, maxR);
    const hitRadius = Math.max(2, params.hitRadius != null ? params.hitRadius : Math.max(8, r));
    const ordered = !!params.ordered;
    const maxResults = Math.max(1, params.maxResults || 24);
    const obstacles = Array.isArray(params.obstacles) ? params.obstacles : [];
    const antiBlock = !!params.antiBlock;
    const activeObstacles = obstacles.filter((o) => o && (o.kind === 'energy_container' || !antiBlock));
    const hasEC = activeObstacles.some((o) => o.kind === 'energy_container');
    const hasEnergyReqs = targets.some((t) => (t.energyNeeded || 0) > 0);
    const energyMode = hasEC && hasEnergyReqs;

    // Single target with NO solid obstacles and NOT in energy mode: exact closed-form mirror-unfolding
    if (targets.length === 1 && activeObstacles.length === 0 && !energyMode) {
      const singleMaxB = clamp(Math.round(params.maxBounces != null ? params.maxBounces : 3), 0, 4);
      return solvePierceRoutes({
        bounds,
        start,
        target: targets[0],
        ballRadius: r,
        maxBounces: singleMaxB,
        maxResults,
      }).map((route) => ({
        ...route,
        hitCount: 1,
        totalTargets: 1,
        allHit: true,
        orderIndices: [0],
        orderLabel: 'T1',
        marginDeg: null,
      }));
    }

    const maxBounces = clamp(
      Math.round(params.maxBounces != null ? params.maxBounces : energyMode ? 5 : targets.length === 1 ? 3 : 5),
      0,
      8
    );
    const angleSet = new Set();

    // 1. Uniform 0.25° sweep over [0, 360) so even tight pinpoint target circles & obstacle bounces are caught reliably
    for (let i = 0; i < 1440; i++) {
      angleSet.add(Number((i * 0.25).toFixed(3)));
    }

    // 2. Exact mirror-unfolded seeds for each target (and Energy Container centers when in energyMode!)
    const seedBounces = Math.min(maxBounces, 3);
    for (let t = 0; t < targets.length; t++) {
      const seeds = solvePierceRoutes({
        bounds,
        start,
        target: targets[t],
        ballRadius: r,
        maxBounces: seedBounces,
        maxResults: 24,
      });
      for (let s = 0; s < seeds.length; s++) {
        angleSet.add(Number(normalizeAngle(seeds[s].angleDeg).toFixed(3)));
      }
    }
    if (energyMode) {
      for (let oi = 0; oi < activeObstacles.length; oi++) {
        const obs = activeObstacles[oi];
        if (obs.kind !== 'energy_container') continue;
        const ecCenter = { x: obs.x + obs.width / 2, y: obs.y + obs.height / 2 };
        const ecSeeds = solvePierceRoutes({
          bounds,
          start,
          target: ecCenter,
          ballRadius: r,
          maxBounces: Math.min(maxBounces, 2),
          maxResults: 12,
        });
        for (let s = 0; s < ecSeeds.length; s++) {
          angleSet.add(Number(normalizeAngle(ecSeeds[s].angleDeg).toFixed(3)));
        }
      }
    }

    const sampleAngles = Array.from(angleSet).sort((a, b) => a - b);

    const evalAngle = (ang) => {
      const traj = computeTrajectory({
        bounds,
        start,
        angleDeg: ang,
        maxBounces,
        ballRadius: r,
        monsterType: 'pierce',
        obstacles: activeObstacles,
        antiBlock: false,
      });
      return energyMode
        ? evaluateEnergyTrajectory(traj, targets, activeObstacles, hitRadius)
        : evaluateTrajectoryTargets(traj, targets, hitRadius, ordered);
    };

    const minRequiredHits = energyMode ? 1 : targets.length === 1 ? 1 : 2;
    const hits = [];
    let bestHits = 0;

    for (let i = 0; i < sampleAngles.length; i++) {
      const ang = sampleAngles[i];
      const ev = evalAngle(ang);
      if (ev.hitCount >= minRequiredHits) {
        if (ev.hitCount > bestHits) bestHits = ev.hitCount;
        hits.push({ ang, ev });
      }
    }

    if (bestHits < minRequiredHits) return [];

    // Keep all corridors that achieve the best hit count (all targets if possible, else best partial >= 2)
    const topHits = hits.filter((h) => h.ev.hitCount === bestHits);

    // Group contiguous angular samples with matching target order, bounce count, and wall sequence
    const keyOf = (ev) => `${ev.hitCount}|${ev.bounces}|${ev.wallLabel}|${ev.orderLabel}`;
    const groups = [];
    for (let i = 0; i < topHits.length; i++) {
      const cur = topHits[i];
      const k = keyOf(cur.ev);
      const prev = groups.length > 0 ? groups[groups.length - 1] : null;
      if (prev && prev.key === k && cur.ang - prev.endAng <= 0.85) {
        prev.endAng = cur.ang;
        prev.samples.push(cur);
      } else {
        groups.push({
          key: k,
          startAng: cur.ang,
          endAng: cur.ang,
          bounces: cur.ev.bounces,
          wallLabel: cur.ev.wallLabel,
          orderLabel: cur.ev.orderLabel,
          samples: [cur],
        });
      }
    }

    // Merge wraparound corridor across 360° -> 0°
    if (groups.length >= 2) {
      const first = groups[0];
      const last = groups[groups.length - 1];
      if (first.key === last.key && (360 - last.endAng + first.startAng) <= 0.85) {
        last.endAng = first.endAng + 360;
        last.samples = last.samples.concat(first.samples.map((s) => ({ ang: s.ang + 360, ev: s.ev })));
        groups.shift();
      }
    }

    // Refine each corridor at 0.05° resolution to find dead-center angle & angular margin
    const solved = [];
    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const g = groups[gIdx];
      const lo = g.startAng - 0.35;
      const hi = g.endAng + 0.35;
      const span = Math.max(0.08, hi - lo);
      const step = Math.max(0.04, span / 120);

      let winMin = null;
      let winMax = null;
      let bestSample = null;

      for (let a = lo; a <= hi + 1e-6; a += step) {
        const normA = normalizeAngle(a);
        const ev = evalAngle(normA);
        if (ev.hitCount === bestHits && keyOf(ev) === g.key) {
          if (winMin === null) winMin = a;
          winMax = a;
          if (
            !bestSample ||
            ev.maxMissDist < bestSample.ev.maxMissDist - 1e-4
          ) {
            bestSample = { ang: a, normA, ev };
          }
        }
      }

      if (!bestSample) {
        const fallback = g.samples[Math.floor(g.samples.length / 2)];
        bestSample = { ang: fallback.ang, normA: normalizeAngle(fallback.ang), ev: fallback.ev };
        winMin = g.startAng;
        winMax = g.endAng;
      }

      // If multiple angles achieve near-zero miss distance, blend toward corridor midpoint for maximum margin
      const midA = (winMin + winMax) / 2;
      const midEv = evalAngle(normalizeAngle(midA));
      if (
        midEv.hitCount === bestHits &&
        keyOf(midEv) === g.key &&
        midEv.maxMissDist <= bestSample.ev.maxMissDist + 1.5
      ) {
        bestSample = { ang: midA, normA: normalizeAngle(midA), ev: midEv };
      }

      const ev = bestSample.ev;
      const marginDeg = Math.max(0.05, (winMax - winMin) / 2);

      solved.push({
        bounces: ev.bounces,
        angleDeg: bestSample.normA,
        wallSeq: ev.wallSeq,
        wallLabel: ev.wallLabel,
        lengthPx: ev.lengthToLastHit,
        lengthInWidths: bounds.width > 0 ? ev.lengthToLastHit / bounds.width : 0,
        hitCount: ev.hitCount,
        totalTargets: ev.totalTargets,
        allHit: ev.allHit,
        orderIndices: ev.orderIndices || [],
        orderLabel: ev.orderLabel,
        energyMode,
        marginDeg,
        maxMissDist: ev.maxMissDist,
      });
    }

    // Sort by hit count desc, bounce count asc, path length asc, angular margin desc
    solved.sort(
      (a, b) =>
        (b.hitCount - a.hitCount) ||
        (a.bounces - b.bounces) ||
        (a.lengthPx - b.lengthPx) ||
        (b.marginDeg - a.marginDeg)
    );

    // Deduplicate near-identical angles
    const unique = [];
    for (let i = 0; i < solved.length; i++) {
      const c = solved[i];
      const dup = unique.some((u) => {
        const diff = Math.abs(u.angleDeg - c.angleDeg);
        return Math.min(diff, 360 - diff) < 0.35;
      });
      if (!dup) {
        unique.push(c);
        if (unique.length >= maxResults) break;
      }
    }

    return unique;
  }

  /**
   * V7.1 Unified Chronological Stage Mechanics Simulator (Photons, Mines, Energy Containers, Enemy Hitboxes, Targets/WPs).
   * - Photons (`kind: 'photon'`, `value: 1..4`): collected once along path (`ballRadius + photon.radius`);
   *   values stack additively while no enemy/target is hit; ALL held photons are set to 0 on contact.
   * - Mines (`kind: 'mine'`): collected once along path (`ballRadius + mine.radius`), capped at max 4 held;
   *   1 mine is consumed (`-1`) on each enemy hitbox or target contact.
   * - Energy Containers (`kind: 'energy_container'`, `charges: 1..4`): bouncing off an EC grants `+1` energy
   *   (up to its charge count); 1 energy is consumed (`-1`, same as mines) on each enemy hitbox or target contact.
   * - Separate Enemy Hitboxes (`enemies`: `E1, E2…`) vs Actual Targets / Weak Points (`targets`: `T1, T2…`):
   *   When a Target/WP sits inside an Enemy Hitbox, the ray enters the Enemy Hitbox perimeter first,
   *   consuming 1⚡ / all ✨ / 1💣 BEFORE reaching the Target/WP inside.
   * - Power-Up Walls (`puws`: `PUW1, PUW2…`): thin zero-thickness trigger lines on arena walls (`top|bottom|left|right`).
   *   Bouncing off an active PUW turns that PUW OFF for the rest of the shot and increments `puwLevel` (+1 per unique PUW).
   *   Contacting any enemy hitbox or target consumes/delivers the current `puwLevel` and resets `puwLevel` to 0.
   * - Split Panels (`65u` diameter): `panel_buff` (legacy `panel`) emits `type: 'panel'`; `panel_debuff` emits `type: 'debuff_panel'`.
   */
  /**
   * V13.0 Exact 2D segment-vs-segment intersection for Detection Lines (can be horizontal,
   * vertical, or arbitrary diagonal). Returns `{ hit, t, entryDist, point }` along `a1 -> a2`.
   */
  function segmentSegmentIntersect(a1, a2, b1, b2) {
    const rX = a2.x - a1.x;
    const rY = a2.y - a1.y;
    const sX = b2.x - b1.x;
    const sY = b2.y - b1.y;
    const segLen = Math.hypot(rX, rY);
    if (segLen < 1e-6) return { hit: false, t: Infinity, entryDist: Infinity, point: null };

    const denom = rX * sY - rY * sX;
    const qpX = b1.x - a1.x;
    const qpY = b1.y - a1.y;
    const EPS_SEG = 1e-7;

    if (Math.abs(denom) > EPS_SEG) {
      const t = (qpX * sY - qpY * sX) / denom;
      const u = (qpX * rY - qpY * rX) / denom;
      if (t >= -1e-4 && t <= 1 + 1e-4 && u >= -1e-4 && u <= 1 + 1e-4) {
        const tc = clamp(t, 0, 1);
        return {
          hit: true,
          t: tc,
          entryDist: tc * segLen,
          point: { x: a1.x + rX * tc, y: a1.y + rY * tc },
        };
      }
      return { hit: false, t: Infinity, entryDist: Infinity, point: null };
    }

    // Collinear check: distance from b1 to line a1->a2
    const cross = Math.abs(qpX * rY - qpY * rX) / segLen;
    if (cross > 1.0) return { hit: false, t: Infinity, entryDist: Infinity, point: null };
    const rLen2 = rX * rX + rY * rY;
    const t0 = ((b1.x - a1.x) * rX + (b1.y - a1.y) * rY) / rLen2;
    const t1 = ((b2.x - a1.x) * rX + (b2.y - a1.y) * rY) / rLen2;
    const lo = Math.min(t0, t1);
    const hi = Math.max(t0, t1);
    if (hi >= 0 && lo <= 1) {
      const tc = clamp(Math.max(0, lo), 0, 1);
      return {
        hit: true,
        t: tc,
        entryDist: tc * segLen,
        point: { x: a1.x + rX * tc, y: a1.y + rY * tc },
      };
    }
    return { hit: false, t: Infinity, entryDist: Infinity, point: null };
  }

  function simulateStageMechanics(trajectory, targets, obstacles, pickups, defaultHitRadius, enemies, puws, detectionLines, extraOpts) {
    const extra = extraOpts && typeof extraOpts === 'object' ? extraOpts : {};
    const isLaunchedOrb = !!extra.isLaunchedOrb;
    const targetList = Array.isArray(targets) ? targets : [];
    const enemyList = Array.isArray(enemies) ? enemies : [];
    const obsList = Array.isArray(obstacles) ? obstacles : [];
    const rawPickupList = Array.isArray(pickups) ? pickups : [];
    const pickupList = isLaunchedOrb ? rawPickupList.filter((pk) => pk && pk.kind === 'mine') : rawPickupList;
    const puwList = isLaunchedOrb ? [] : (Array.isArray(puws) ? puws : []);
    const dlList = isLaunchedOrb ? [] : (Array.isArray(detectionLines) ? detectionLines : []);
    const allyList = isLaunchedOrb ? [] : (Array.isArray(extra.allies) ? extra.allies : []);
    const lpList = isLaunchedOrb ? [] : (Array.isArray(extra.launcherPanels) ? extra.launcherPanels : []);
    const ballR = (trajectory && trajectory.ballRadius) || 0;
    const MAX_MINES = 4;

    const effB = trajectory && trajectory.effectiveBounds;
    const arenaX = effB ? effB.x - ballR : 0;
    const arenaY = effB ? effB.y - ballR : 0;
    const arenaW = effB ? effB.width + ballR * 2 : 0;
    const arenaH = effB ? effB.height + ballR * 2 : 0;

    const puwState = puwList.map((pw, idx) => {
      const wall = ['top', 'bottom', 'left', 'right'].includes(pw.wall) ? pw.wall : 'top';
      let startPx = Number.isFinite(pw.startPx) ? pw.startPx : null;
      let endPx = Number.isFinite(pw.endPx) ? pw.endPx : null;
      if (startPx === null || endPx === null) {
        const len = clamp(Number(pw.lengthPct != null ? pw.lengthPct : 0.28), 0.05, 1.0);
        const pos = clamp(Number(pw.pos != null ? pw.pos : 0.5), len / 2, 1 - len / 2);
        const isHoriz = wall === 'top' || wall === 'bottom';
        const base = isHoriz ? arenaX : arenaY;
        const span = isHoriz ? arenaW : arenaH;
        startPx = base + (pos - len / 2) * span;
        endPx = base + (pos + len / 2) * span;
      }
      return {
        ...pw,
        wall,
        label: pw.label || `PUW${idx + 1}`,
        startPx: Math.min(startPx, endPx),
        endPx: Math.max(startPx, endPx),
        used: false,
      };
    });

    const ecMap = new Map();
    let ecCounter = 0;
    if (!isLaunchedOrb) {
      for (let i = 0; i < obsList.length; i++) {
        const o = obsList[i];
        if (o && o.kind === 'energy_container') {
          ecCounter++;
          const cap = Math.max(1, Math.round(o.charges != null ? o.charges : 1));
          ecMap.set(o.id, { index: ecCounter, charges: cap, remaining: cap });
        }
      }
    }

    let phCounter = 0;
    let mnCounter = 0;
    let pnCounter = 0;
    let bpCounter = 0;
    let dpCounter = 0;
    let tcCounter = 0;
    let ipCounter = 0;
    const pickupState = pickupList.map((pk) => {
      const isPhoton = pk.kind === 'photon';
      const isBuffPanel = pk.kind === 'panel_buff';
      const isDebuffPanel = pk.kind === 'panel_debuff';
      const isTypePanel = pk.kind === 'panel_type';
      const isInvisPanel = pk.kind === 'panel_invis';
      const isLegacyPanel = pk.kind === 'panel';
      let label;
      if (isPhoton) label = `P${++phCounter}`;
      else if (isBuffPanel) label = `BP${++bpCounter}`;
      else if (isDebuffPanel) label = `DP${++dpCounter}`;
      else if (isTypePanel) label = `TC${++tcCounter}`;
      else if (isInvisPanel) label = `IP${++ipCounter}`;
      else if (isLegacyPanel) label = pk.label || `PN${++pnCounter}`;
      else label = `M${++mnCounter}`;
      return {
        ...pk,
        label,
        isAnyPanel: isBuffPanel || isDebuffPanel || isTypePanel || isInvisPanel || isLegacyPanel,
        value: isPhoton ? clamp(Math.round(pk.value != null ? pk.value : 1), 1, 4) : 1,
        collected: false,
      };
    });

    const totalTargets = targetList.length;
    const rawHits = new Int32Array(totalTargets);
    const targetVanished = new Uint8Array(totalTargets);
    for (let i = 0; i < totalTargets; i++) {
      if (targetList[i] && targetList[i].defeated) targetVanished[i] = 1;
    }
    const energyDelivered = new Int32Array(totalTargets);
    const photonsDelivered = new Int32Array(totalTargets);
    const minesDelivered = new Int32Array(totalTargets);
    const puwDelivered = new Int32Array(totalTargets);
    const hcwDelivered = new Int32Array(totalTargets);
    const targetBestPcw = new Int32Array(totalTargets);
    const firstBounceHit = new Int32Array(totalTargets).fill(-1);
    const bestDist = new Float64Array(totalTargets).fill(Infinity);
    const lastHitSeg = new Int32Array(totalTargets).fill(-10);
    const lastHitLen = new Float64Array(totalTargets).fill(-999);
    const targetHitEvents = Array.from({ length: totalTargets }, () => []);

    const totalEnemies = enemyList.length;
    const enemyRawHits = new Int32Array(totalEnemies);
    const enemyVanished = new Uint8Array(totalEnemies);
    for (let i = 0; i < totalEnemies; i++) {
      if (enemyList[i] && enemyList[i].defeated) enemyVanished[i] = 1;
    }
    const enemyEnergyConsumed = new Int32Array(totalEnemies);
    const enemyPhotonsConsumed = new Int32Array(totalEnemies);
    const enemyMinesConsumed = new Int32Array(totalEnemies);
    const enemyPuwConsumed = new Int32Array(totalEnemies);
    const enemyHcwConsumed = new Int32Array(totalEnemies);
    const enemyBestPcw = new Int32Array(totalEnemies);
    const enemyFirstBounce = new Int32Array(totalEnemies).fill(-1);
    const enemyBestDist = new Float64Array(totalEnemies).fill(Infinity);
    const enemyLastHitSeg = new Int32Array(totalEnemies).fill(-10);
    const enemyLastHitLen = new Float64Array(totalEnemies).fill(-999);
    const enemyHitEvents = Array.from({ length: totalEnemies }, () => []);

    const dlState = dlList.map((dl, idx) => ({
      ...dl,
      label: dl.label || `DL${idx + 1}`,
      triggered: false,
    }));

    const wallMode = isLaunchedOrb ? 'default' : ((trajectory && trajectory.wallMode) || 'default');
    const pcwStartLevel = wallMode === 'power_change' ? clamp(Math.round(Number(trajectory && trajectory.pcwStartLevel) || 1), 1, 3) : 0;
    const scwStartSide = (trajectory && trajectory.scwStartSide) || 'left';
    let pcwLevel = pcwStartLevel;
    const pcwUsedWalls = new Set();
    let hcwLevel = 0;
    const hcwChargedWalls = new Set();
    const PCW_COLOR_NAMES = { 1: 'Blue', 2: 'Yellow', 3: 'Red' };

    const collectedPickupIds = [];
    const usedPuwIds = [];
    const triggeredDetectionLineIds = [];
    const touchedAllyIds = new Set();
    const touchedLauncherIds = [];
    let lastLauncherPanelId = null;
    let lastLauncherPanelLabel = '';
    const lastLpSeg = new Int32Array(lpList.length).fill(-10);
    const lastLpLen = new Float64Array(lpList.length).fill(-999);
    const events = [];
    let energy = 0;
    let photons = 0;
    let mines = 0;
    let puwLevel = 0;
    let debuffPanelHitCount = 0;
    let currentHitType = (trajectory && trajectory.startingHitType) || 'pierce';
    let invisParity = 0;
    let cumLen = 0;

    function firstContactDistOnSeg(seg, cx, cy, tol) {
      const chk = segmentCircleCheck(seg.from, seg.to, cx, cy, tol);
      if (!chk.hit) return { hit: false, dist: chk.dist, entryDist: Infinity, point: chk.point };
      const vx = seg.to.x - seg.from.x;
      const vy = seg.to.y - seg.from.y;
      const segLen = Math.hypot(vx, vy) || 1;
      const ux = vx / segLen;
      const uy = vy / segLen;
      const proj = (cx - seg.from.x) * ux + (cy - seg.from.y) * uy;
      const perp = Math.abs((cx - seg.from.x) * -uy + (cy - seg.from.y) * ux);
      const chordHalf = Math.sqrt(Math.max(0, tol * tol - perp * perp));
      const entryDist = clamp(proj - chordHalf, 0, segLen);
      return { hit: true, dist: chk.dist, entryDist, point: chk.point };
    }

    const kindOrder = { pickup: 0, ally: 0.25, launcher_panel: 0.35, detection_line: 0.5, enemy: 1, target: 2 };

    const ssMode = isLaunchedOrb ? true : !!(trajectory && trajectory.ssMode);

    if (trajectory && Array.isArray(trajectory.segments)) {
      for (let s = 0; s < trajectory.segments.length; s++) {
        const seg = trajectory.segments[s];
        const segParity = seg.invisParity != null ? seg.invisParity : invisParity;
        const segEvents = [];

        // 1. Uncollected Photons, Mines & Panels along this segment
        for (let pi = 0; pi < pickupState.length; pi++) {
          const pk = pickupState[pi];
          if (pk.collected) continue;
          // V13.1 SS Mode ignores Hit Type Change Panels completely
          if (ssMode && pk.kind === 'panel_type') continue;
          // If this segment ends on a computeTrajectory type_panel or invis_panel activation for this exact panel, emit it at segment end
          if (seg.hitType === 'type_panel' && seg.typePanelId && pk.id === seg.typePanelId) continue;
          if (seg.hitType === 'invis_panel' && seg.invisPanelId && pk.id === seg.invisPanelId) continue;
          // Panels (~65u buff/debuff/type, 80u invis) activate when ally center enters panel; Photons/Mines collect on orb contact
          const pickTol = pk.isAnyPanel
            ? Math.max(4, pk.radius || 16)
            : Math.max(2, (pk.radius || 8) + ballR);
          let chk;
          if (pk.kind === 'panel_invis') {
            const half = Math.max(6, pk.radius || 20);
            const box = { x: pk.x - half, y: pk.y - half, width: half * 2, height: half * 2 };
            const hitBox = segmentBoxContact(seg.from, seg.to, box, 0);
            chk = hitBox.hit
              ? { hit: true, dist: 0, entryDist: hitBox.entryDist, point: hitBox.point }
              : { hit: false, dist: Infinity, entryDist: Infinity, point: null };
          } else {
            chk = firstContactDistOnSeg(seg, pk.x, pk.y, pickTol);
          }
          if (chk.hit) {
            segEvents.push({
              kind: 'pickup',
              pi,
              entryDist: chk.entryDist,
              absLen: cumLen + chk.entryDist,
              dist: chk.dist,
            });
          }
        }

        // 1B. V13.0 Untriggered Detection Lines crossed along this segment (physically pass-through, 1× trigger, does NOT stack!)
        for (let dli = 0; dli < dlState.length; dli++) {
          const dl = dlState[dli];
          if (dl.triggered) continue;
          const chk = segmentSegmentIntersect(
            seg.from,
            seg.to,
            { x: dl.x1, y: dl.y1 },
            { x: dl.x2, y: dl.y2 }
          );
          if (chk.hit) {
            segEvents.push({
              kind: 'detection_line',
              dli,
              entryDist: chk.entryDist,
              absLen: cumLen + chk.entryDist,
              point: chk.point,
            });
          }
        }

        // 1C. V17.0 Untouched Teammate Ally Orbs (active ally passes straight through; counts each distinct ally once)
        for (let ai = 0; ai < allyList.length; ai++) {
          const al = allyList[ai];
          if (!al || touchedAllyIds.has(al.id)) continue;
          const alTol = Math.max(4, (al.radius || ballR) + ballR);
          const chk = firstContactDistOnSeg(seg, al.x, al.y, alTol);
          if (chk.hit) {
            segEvents.push({
              kind: 'ally',
              ai,
              entryDist: chk.entryDist,
              absLen: cumLen + chk.entryDist,
              point: chk.point,
            });
          }
        }

        // 1D. V17.0 Launcher Panels (active ally passes through; last contacted LP becomes next turn's launch pad)
        for (let li = 0; li < lpList.length; li++) {
          const lp = lpList[li];
          if (!lp) continue;
          const chk = segmentBoxContact(seg.from, seg.to, lp, 0);
          if (chk.hit) {
            const absLen = cumLen + chk.entryDist;
            if (lastLpSeg[li] === s - 1 && absLen - lastLpLen[li] < 5) continue;
            segEvents.push({
              kind: 'launcher_panel',
              li,
              entryDist: chk.entryDist,
              absLen,
              point: chk.point,
            });
          }
        }

        // 2. Smooth-circle Enemy, Shield/Biton & Fan/Warp Shield Hitboxes along this segment (strict line-touch; Shields & Fan/Warp Shields are ALWAYS visible!)
        for (let ei = 0; ei < totalEnemies; ei++) {
          if (enemyVanished[ei]) continue;
          const en = enemyList[ei];
          const isShLike = !!(en && (en.kind === 'shield' || en.kind === 'fan_shield'));
          const enVisible =
            isShLike ? true : en && en.startInvisible ? segParity === 1 : segParity === 0;
          if (!enVisible) continue;
          const tol = Math.max(1, en.hitRadius || en.radius || defaultHitRadius || 16);
          const chk = firstContactDistOnSeg(seg, en.x, en.y, tol);
          if (chk.dist < enemyBestDist[ei]) enemyBestDist[ei] = chk.dist;
          if (chk.hit) {
            const absLen = cumLen + chk.entryDist;
            if (enemyLastHitSeg[ei] === s - 1 && absLen - enemyLastHitLen[ei] < 5) continue;
            segEvents.push({
              kind: 'enemy',
              ei,
              entryDist: chk.entryDist,
              absLen,
              dist: chk.dist,
            });
          }
        }

        // 3. Smooth-circle Target / Weak Points along this segment (strict line-touch hitRadius; skipped if defeated/vanished or invisible!)
        for (let ti = 0; ti < totalTargets; ti++) {
          if (targetVanished[ti]) continue;
          const t = targetList[ti];
          const tVisible = t && t.startInvisible ? segParity === 1 : segParity === 0;
          if (!tVisible) continue;
          const tol = Math.max(1, t.hitRadius || defaultHitRadius || 10);
          const chk = firstContactDistOnSeg(seg, t.x, t.y, tol);
          if (chk.dist < bestDist[ti]) bestDist[ti] = chk.dist;
          if (chk.hit) {
            const absLen = cumLen + chk.entryDist;
            if (lastHitSeg[ti] === s - 1 && absLen - lastHitLen[ti] < 5) continue;
            segEvents.push({
              kind: 'target',
              ti,
              entryDist: chk.entryDist,
              absLen,
              dist: chk.dist,
            });
          }
        }

        // Sort strictly chronologically along the segment (tie-break: pickup -> enemy hitbox -> target/WP)
        segEvents.sort((a, b) => {
          const diff = a.entryDist - b.entryDist;
          if (Math.abs(diff) > 1e-4) return diff;
          return (kindOrder[a.kind] || 0) - (kindOrder[b.kind] || 0);
        });

        for (let idx = 0; idx < segEvents.length; idx++) {
          const item = segEvents[idx];
          if (item.kind === 'ally') {
            const al = allyList[item.ai];
            if (!al || touchedAllyIds.has(al.id)) continue;
            touchedAllyIds.add(al.id);
            events.push({
              type: 'ally',
              allyId: al.id,
              label: al.label || `A${item.ai + 1}`,
              touchedCountAfter: touchedAllyIds.size,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: item.absLen,
            });
          } else if (item.kind === 'launcher_panel') {
            const lp = lpList[item.li];
            if (!lp) continue;
            lastLpSeg[item.li] = s;
            lastLpLen[item.li] = item.absLen;
            touchedLauncherIds.push(lp.id);
            lastLauncherPanelId = lp.id;
            lastLauncherPanelLabel = lp.label || `LP${item.li + 1}`;
            events.push({
              type: 'launcher_panel',
              panelId: lp.id,
              label: lastLauncherPanelLabel,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: item.absLen,
            });
          } else if (item.kind === 'detection_line') {
            const dl = dlState[item.dli];
            if (dl.triggered) continue;
            dl.triggered = true;
            triggeredDetectionLineIds.push(dl.id);
            events.push({
              type: 'detection_line',
              detectionLineId: dl.id,
              label: dl.label,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: item.absLen,
              point: item.point,
            });
          } else if (item.kind === 'pickup') {
            const pk = pickupState[item.pi];
            if (pk.collected) continue;
            pk.collected = true;
            collectedPickupIds.push(pk.id);
            if (pk.kind === 'photon') {
              const before = photons;
              photons += pk.value;
              events.push({
                type: 'photon',
                pickupId: pk.id,
                label: pk.label,
                value: pk.value,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: item.absLen,
                photonsBefore: before,
                photonsAfter: photons,
              });
            } else if (pk.kind === 'panel_type') {
              const fromType = currentHitType;
              currentHitType = currentHitType === 'pierce' ? 'reflect' : 'pierce';
              events.push({
                type: 'type_panel',
                panelKind: 'type',
                pickupId: pk.id,
                label: pk.label,
                fromType,
                toType: currentHitType,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: item.absLen,
              });
            } else if (pk.kind === 'panel_invis') {
              invisParity ^= 1;
              events.push({
                type: 'invis_panel',
                panelKind: 'invis',
                pickupId: pk.id,
                label: pk.label,
                parityAfter: invisParity,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: item.absLen,
              });
            } else if (pk.kind === 'panel_debuff') {
              debuffPanelHitCount++;
              events.push({
                type: 'debuff_panel',
                panelKind: 'debuff',
                pickupId: pk.id,
                label: pk.label,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: item.absLen,
              });
            } else if (pk.kind === 'panel_buff' || pk.kind === 'panel') {
              events.push({
                type: 'panel',
                panelKind: 'buff',
                pickupId: pk.id,
                label: pk.label,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: item.absLen,
              });
            } else {
              const before = mines;
              const capped = mines >= MAX_MINES;
              mines = Math.min(MAX_MINES, mines + 1);
              events.push({
                type: 'mine',
                pickupId: pk.id,
                label: pk.label,
                capped,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: item.absLen,
                minesBefore: before,
                minesAfter: mines,
              });
            }
          } else if (item.kind === 'enemy') {
            const ei = item.ei;
            if (enemyVanished[ei]) continue;
            enemyRawHits[ei] += 1;
            enemyLastHitSeg[ei] = s;
            enemyLastHitLen[ei] = item.absLen;
            if (enemyFirstBounce[ei] < 0) enemyFirstBounce[ei] = s;
            const vanishesNow = !!(enemyList[ei] && enemyList[ei].vanishOnHit);
            if (vanishesNow) {
              enemyVanished[ei] = 1; // Hitbox vanishes after 1st contact — future passes ignore it completely!
            }

            let eUsed = 0;
            if (energy > 0) {
              energy -= 1; // EC energy: contact = -1 (same as mines)
              eUsed = 1;
              enemyEnergyConsumed[ei] += 1;
            }

            let phUsed = 0;
            if (photons > 0) {
              phUsed = photons;
              photons = 0; // Photons: contact = set to 0 (all used up)
              enemyPhotonsConsumed[ei] += phUsed;
            }

            let mnUsed = 0;
            if (mines > 0) {
              mines -= 1; // Mines: contact = -1
              mnUsed = 1;
              enemyMinesConsumed[ei] += 1;
            }

            let puwUsed = 0;
            if (puwLevel > 0) {
              puwUsed = puwLevel;
              puwLevel = 0; // PUW: contact consumes & resets to 0 (hit PUWs remain OFF)
              enemyPuwConsumed[ei] += puwUsed;
            }

            let hcwUsed = 0;
            let hcwReset = false;
            if (wallMode === 'hit_charge') {
              hcwUsed = hcwLevel;
              enemyHcwConsumed[ei] += hcwUsed;
              hcwLevel = 0;
              hcwChargedWalls.clear(); // Re-arms all 4 walls on any visible hitbox contact
              hcwReset = true;
            }
            if (wallMode === 'power_change' && pcwLevel > enemyBestPcw[ei]) {
              enemyBestPcw[ei] = pcwLevel;
            }

            const eEv = {
              type: 'enemy',
              enemyIndex: ei,
              entityKind: (enemyList[ei] && enemyList[ei].kind) || 'enemy',
              label: (enemyList[ei] && enemyList[ei].label) || `E${ei + 1}`,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: item.absLen,
              energyUsed: eUsed,
              photonsUsed: phUsed,
              minesUsed: mnUsed,
              puwUsed,
              hcwUsed,
              hcwAfter: hcwLevel,
              hcwReset,
              pcwLevelAtHit: wallMode === 'power_change' ? pcwLevel : 0,
              energyAfter: energy,
              photonsAfter: photons,
              minesAfter: mines,
              puwAfter: puwLevel,
              vanishedAfter: vanishesNow,
            };
            events.push(eEv);
            enemyHitEvents[ei].push(eEv);
          } else {
            const ti = item.ti;
            if (targetVanished[ti]) continue;
            rawHits[ti] += 1;
            lastHitSeg[ti] = s;
            lastHitLen[ti] = item.absLen;
            if (firstBounceHit[ti] < 0) firstBounceHit[ti] = s;
            const vanishesNow = !!(targetList[ti] && targetList[ti].vanishOnHit);
            if (vanishesNow) {
              targetVanished[ti] = 1;
            }

            let eUsed = 0;
            if (energy > 0) {
              energy -= 1;
              eUsed = 1;
              energyDelivered[ti] += 1;
            }

            let phUsed = 0;
            if (photons > 0) {
              phUsed = photons;
              photons = 0;
              photonsDelivered[ti] += phUsed;
            }

            let mnUsed = 0;
            if (mines > 0) {
              mines -= 1;
              mnUsed = 1;
              minesDelivered[ti] += 1;
            }

            let puwUsed = 0;
            if (puwLevel > 0) {
              puwUsed = puwLevel;
              puwLevel = 0; // PUW: contact consumes & resets to 0 (hit PUWs remain OFF)
              puwDelivered[ti] += puwUsed;
            }

            let hcwUsed = 0;
            let hcwReset = false;
            if (wallMode === 'hit_charge') {
              hcwUsed = hcwLevel;
              hcwDelivered[ti] += hcwUsed;
              hcwLevel = 0;
              hcwChargedWalls.clear();
              hcwReset = true;
            }
            if (wallMode === 'power_change' && pcwLevel > targetBestPcw[ti]) {
              targetBestPcw[ti] = pcwLevel;
            }

            const tEv = {
              type: 'target',
              targetIndex: ti,
              label: `T${ti + 1}`,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: item.absLen,
              energyUsed: eUsed,
              photonsUsed: phUsed,
              minesUsed: mnUsed,
              puwUsed,
              hcwUsed,
              hcwAfter: hcwLevel,
              hcwReset,
              pcwLevelAtHit: wallMode === 'power_change' ? pcwLevel : 0,
              energyAfter: energy,
              photonsAfter: photons,
              minesAfter: mines,
              puwAfter: puwLevel,
              vanishedAfter: vanishesNow,
            };
            events.push(tEv);
            targetHitEvents[ti].push(tEv);
          }
        }

        cumLen += seg.length;

        // End of segment: Tele-Tunnel teleport, Hit Type Change Panel, V10 Sandwiching (卡點), Reflected Enemy contact, EC bounce, or Wall bounce
        if (seg.hitType === 'tunnel' && seg.tunnelColor) {
          events.push({
            type: 'tunnel',
            color: seg.tunnelColor,
            entryId: seg.tunnelEntryId,
            exitId: seg.tunnelExitId,
            entryLabel: seg.tunnelEntryLabel || 'TN1',
            exitLabel: seg.tunnelExitLabel || 'TN2',
            label: `${seg.tunnelEntryLabel || 'TN1'}⇒${seg.tunnelExitLabel || 'TN2'}`,
            segIndex: s,
            bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
            lengthAtEvent: cumLen,
          });
        } else if (seg.hitType === 'invis_panel' && seg.invisPanelId) {
          const ip = pickupState.find((p) => p.id === seg.invisPanelId);
          if (ip && !ip.collected) {
            ip.collected = true;
            collectedPickupIds.push(ip.id);
            invisParity = seg.invisParityAfter != null ? seg.invisParityAfter : (invisParity ^ 1);
            events.push({
              type: 'invis_panel',
              panelKind: 'invis',
              pickupId: ip.id,
              label: ip.label,
              parityAfter: invisParity,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: cumLen,
            });
          }
        } else if (seg.hitType === 'type_panel' && seg.typePanelId) {
          const tp = pickupState.find((p) => p.id === seg.typePanelId);
          if (tp && !tp.collected) {
            tp.collected = true;
            collectedPickupIds.push(tp.id);
            const fromType = seg.hitTypeBefore || currentHitType;
            currentHitType = seg.hitTypeAfter || (currentHitType === 'pierce' ? 'reflect' : 'pierce');
            events.push({
              type: 'type_panel',
              panelKind: 'type',
              pickupId: tp.id,
              label: tp.label,
              fromType,
              toType: currentHitType,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: cumLen,
            });
          }
        } else if (seg.isSandwich && seg.sandwichInfo) {
          const sw = seg.sandwichInfo;
          // Credit EC if sandwiching against an Energy Container
          if (sw.surfaceB && sw.surfaceB.kind === 'obstacle' && ecMap.has(sw.surfaceB.id)) {
            const ec = ecMap.get(sw.surfaceB.id);
            if (ec.remaining > 0) {
              ec.remaining -= 1;
              const before = energy;
              energy += 1;
              events.push({
                type: 'ec',
                ecIndex: ec.index,
                label: `EC${ec.index}`,
                obstacleId: sw.surfaceB.id,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: cumLen,
                energyBefore: before,
                energyAfter: energy,
              });
            }
          }
          // Record enemy hit & resource delivery for every enemy in the sandwich pair
          const swEnemies = Array.isArray(sw.enemyIds) ? sw.enemyIds : [];
          for (let k = 0; k < swEnemies.length; k++) {
            const ei = enemyList.findIndex((en) => en.id === swEnemies[k]);
            const justHitPrevSeg = enemyLastHitSeg[ei] === s - 1 && cumLen - enemyLastHitLen[ei] < Math.max(24, ballR * 1.5);
            if (ei >= 0 && !enemyVanished[ei] && enemyLastHitSeg[ei] !== s && !justHitPrevSeg) {
              enemyRawHits[ei] += 1;
              enemyLastHitSeg[ei] = s;
              enemyLastHitLen[ei] = cumLen;
              if (enemyFirstBounce[ei] < 0) enemyFirstBounce[ei] = seg.bounceIndex != null ? seg.bounceIndex : s;
              let eUsed = 0;
              if (energy > 0) { energy -= 1; eUsed = 1; enemyEnergyConsumed[ei] += 1; }
              let phUsed = 0;
              if (photons > 0) { phUsed = photons; photons = 0; enemyPhotonsConsumed[ei] += phUsed; }
              let mnUsed = 0;
              if (mines > 0) { mines -= 1; mnUsed = 1; enemyMinesConsumed[ei] += 1; }
              let puwUsed = 0;
              if (puwLevel > 0) { puwUsed = puwLevel; puwLevel = 0; enemyPuwConsumed[ei] += puwUsed; }
              let hcwUsed = 0;
              let hcwReset = false;
              if (wallMode === 'hit_charge') { hcwUsed = hcwLevel; enemyHcwConsumed[ei] += hcwUsed; hcwLevel = 0; hcwChargedWalls.clear(); hcwReset = true; }
              if (wallMode === 'power_change' && pcwLevel > enemyBestPcw[ei]) enemyBestPcw[ei] = pcwLevel;
              const eEv = {
                type: 'enemy',
                enemyIndex: ei,
                entityKind: (enemyList[ei] && enemyList[ei].kind) || 'enemy',
                label: (enemyList[ei] && enemyList[ei].label) || `E${ei + 1}`,
                reflectedBounce: true,
                sandwiched: true,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: cumLen,
                energyUsed: eUsed,
                photonsUsed: phUsed,
                minesUsed: mnUsed,
                puwUsed,
                hcwUsed,
                hcwAfter: hcwLevel,
                hcwReset,
                pcwLevelAtHit: wallMode === 'power_change' ? pcwLevel : 0,
                energyAfter: energy,
                photonsAfter: photons,
                minesAfter: mines,
                puwAfter: puwLevel,
                vanishedAfter: false,
              };
              events.push(eEv);
              enemyHitEvents[ei].push(eEv);
            }
          }
          // Record target hit & resource delivery for every target in the sandwich pair
          const swTargets = Array.isArray(sw.targetIds) ? sw.targetIds : [];
          for (let k = 0; k < swTargets.length; k++) {
            const ti = targetList.findIndex((t, idx) => (t.id != null ? t.id : `T${idx + 1}`) === swTargets[k]);
            const justHitPrevSeg = lastHitSeg[ti] === s - 1 && cumLen - lastHitLen[ti] < Math.max(24, ballR * 1.5);
            if (ti >= 0 && lastHitSeg[ti] !== s && !justHitPrevSeg) {
              rawHits[ti] += 1;
              lastHitSeg[ti] = s;
              lastHitLen[ti] = cumLen;
              if (firstBounceHit[ti] < 0) firstBounceHit[ti] = seg.bounceIndex != null ? seg.bounceIndex : s;
              let eUsed = 0;
              if (energy > 0) { energy -= 1; eUsed = 1; energyDelivered[ti] += 1; }
              let phUsed = 0;
              if (photons > 0) { phUsed = photons; photons = 0; photonsDelivered[ti] += phUsed; }
              let mnUsed = 0;
              if (mines > 0) { mines -= 1; mnUsed = 1; minesDelivered[ti] += 1; }
              let puwUsed = 0;
              if (puwLevel > 0) { puwUsed = puwLevel; puwLevel = 0; puwDelivered[ti] += puwUsed; }
              let hcwUsed = 0;
              let hcwReset = false;
              if (wallMode === 'hit_charge') { hcwUsed = hcwLevel; hcwDelivered[ti] += hcwUsed; hcwLevel = 0; hcwChargedWalls.clear(); hcwReset = true; }
              if (wallMode === 'power_change' && pcwLevel > targetBestPcw[ti]) targetBestPcw[ti] = pcwLevel;
              const tEv = {
                type: 'target',
                targetIndex: ti,
                label: `T${ti + 1}`,
                reflectedBounce: true,
                sandwiched: true,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: cumLen,
                energyUsed: eUsed,
                photonsUsed: phUsed,
                minesUsed: mnUsed,
                puwUsed,
                hcwUsed,
                hcwAfter: hcwLevel,
                hcwReset,
                pcwLevelAtHit: wallMode === 'power_change' ? pcwLevel : 0,
                energyAfter: energy,
                photonsAfter: photons,
                minesAfter: mines,
                puwAfter: puwLevel,
              };
              events.push(tEv);
              targetHitEvents[ti].push(tEv);
            }
          }
          events.push({
            type: 'sandwich',
            label: sw.pairLabel,
            pairLabel: sw.pairLabel,
            surfaceA: sw.surfaceA || null,
            surfaceB: sw.surfaceB || null,
            enemyIds: swEnemies,
            enemyLabels: sw.enemyLabels || [],
            targetIds: swTargets,
            targetLabels: sw.targetLabels || [],
            actorLabels: sw.actorLabels || sw.enemyLabels || [],
            gapPx: sw.gapPx,
            pcwLevelAtHit: wallMode === 'power_change' ? pcwLevel : 0,
            hcwUsed: (() => {
              let best = 0;
              for (let k = 0; k < swEnemies.length; k++) {
                const idx = enemyList.findIndex((en) => en.id === swEnemies[k]);
                if (idx >= 0 && enemyHitEvents[idx].length > 0) best = Math.max(best, enemyHitEvents[idx][enemyHitEvents[idx].length - 1].hcwUsed || 0);
              }
              for (let k = 0; k < swTargets.length; k++) {
                const idx = targetList.findIndex((t, ti) => (t.id != null ? t.id : `T${ti + 1}`) === swTargets[k]);
                if (idx >= 0 && targetHitEvents[idx].length > 0) best = Math.max(best, targetHitEvents[idx][targetHitEvents[idx].length - 1].hcwUsed || 0);
              }
              return best;
            })(),
            segIndex: s,
            bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
            lengthAtEvent: cumLen,
          });
        } else if (seg.isReflection && seg.hitType === 'target' && (seg.targetId || (seg.targetIds && seg.targetIds.length > 0))) {
          const hitTIds = seg.targetIds && seg.targetIds.length > 0 ? seg.targetIds : [seg.targetId];
          for (let k = 0; k < hitTIds.length; k++) {
            const ti = targetList.findIndex((t, idx) => (t.id != null ? t.id : `T${idx + 1}`) === hitTIds[k]);
            if (ti >= 0 && !targetVanished[ti] && lastHitSeg[ti] !== s) {
              rawHits[ti] += 1;
              lastHitSeg[ti] = s;
              lastHitLen[ti] = cumLen;
              if (firstBounceHit[ti] < 0) firstBounceHit[ti] = seg.bounceIndex != null ? seg.bounceIndex : s;
              const vanishesNow = !!(targetList[ti] && targetList[ti].vanishOnHit);
              if (vanishesNow) targetVanished[ti] = 1;
              let eUsed = 0;
              if (energy > 0) { energy -= 1; eUsed = 1; energyDelivered[ti] += 1; }
              let phUsed = 0;
              if (photons > 0) { phUsed = photons; photons = 0; photonsDelivered[ti] += phUsed; }
              let mnUsed = 0;
              if (mines > 0) { mines -= 1; mnUsed = 1; minesDelivered[ti] += 1; }
              let puwUsed = 0;
              if (puwLevel > 0) { puwUsed = puwLevel; puwLevel = 0; puwDelivered[ti] += puwUsed; }
              let hcwUsed = 0;
              let hcwReset = false;
              if (wallMode === 'hit_charge') { hcwUsed = hcwLevel; hcwDelivered[ti] += hcwUsed; hcwLevel = 0; hcwChargedWalls.clear(); hcwReset = true; }
              if (wallMode === 'power_change' && pcwLevel > targetBestPcw[ti]) targetBestPcw[ti] = pcwLevel;
              const tEv = {
                type: 'target',
                targetIndex: ti,
                label: `T${ti + 1}`,
                reflectedBounce: true,
                irehan: !!seg.irehan,
                nearDefectEdge: !!seg.nearDefectEdge,
                reflectKind: seg.reflectKind || null,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: cumLen,
                energyUsed: eUsed,
                photonsUsed: phUsed,
                minesUsed: mnUsed,
                puwUsed,
                hcwUsed,
                hcwAfter: hcwLevel,
                hcwReset,
                pcwLevelAtHit: wallMode === 'power_change' ? pcwLevel : 0,
                energyAfter: energy,
                photonsAfter: photons,
                minesAfter: mines,
                puwAfter: puwLevel,
                vanishedAfter: vanishesNow,
              };
              events.push(tEv);
              targetHitEvents[ti].push(tEv);
            }
          }
        } else if (seg.isReflection && seg.hitType === 'enemy' && seg.enemyId) {
          const ei = enemyList.findIndex((en) => en.id === seg.enemyId);
          if (ei >= 0 && !enemyVanished[ei] && enemyLastHitSeg[ei] !== s) {
            enemyRawHits[ei] += 1;
            enemyLastHitSeg[ei] = s;
            enemyLastHitLen[ei] = cumLen;
            if (enemyFirstBounce[ei] < 0) enemyFirstBounce[ei] = seg.bounceIndex != null ? seg.bounceIndex : s;
            const vanishesNow = !!(enemyList[ei] && enemyList[ei].vanishOnHit);
            if (vanishesNow) enemyVanished[ei] = 1;

            let eUsed = 0;
            if (energy > 0) { energy -= 1; eUsed = 1; enemyEnergyConsumed[ei] += 1; }
            let phUsed = 0;
            if (photons > 0) { phUsed = photons; photons = 0; enemyPhotonsConsumed[ei] += phUsed; }
            let mnUsed = 0;
            if (mines > 0) { mines -= 1; mnUsed = 1; enemyMinesConsumed[ei] += 1; }
            let puwUsed = 0;
            if (puwLevel > 0) { puwUsed = puwLevel; puwLevel = 0; enemyPuwConsumed[ei] += puwUsed; }
            let hcwUsed = 0;
            let hcwReset = false;
            if (wallMode === 'hit_charge') { hcwUsed = hcwLevel; enemyHcwConsumed[ei] += hcwUsed; hcwLevel = 0; hcwChargedWalls.clear(); hcwReset = true; }
            if (wallMode === 'power_change' && pcwLevel > enemyBestPcw[ei]) enemyBestPcw[ei] = pcwLevel;

            const eEv = {
              type: 'enemy',
              enemyIndex: ei,
              entityKind: (enemyList[ei] && enemyList[ei].kind) || 'enemy',
              label: (enemyList[ei] && enemyList[ei].label) || `E${ei + 1}`,
              reflectedBounce: true,
              irehan: !!seg.irehan,
              nearDefectEdge: !!seg.nearDefectEdge,
              reflectKind: seg.reflectKind || null,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: cumLen,
              energyUsed: eUsed,
              photonsUsed: phUsed,
              minesUsed: mnUsed,
              puwUsed,
              hcwUsed,
              hcwAfter: hcwLevel,
              hcwReset,
              pcwLevelAtHit: wallMode === 'power_change' ? pcwLevel : 0,
              energyAfter: energy,
              photonsAfter: photons,
              minesAfter: mines,
              puwAfter: puwLevel,
              vanishedAfter: vanishesNow,
            };
            events.push(eEv);
            enemyHitEvents[ei].push(eEv);
          }
        } else if (seg.isReflection && seg.hitType === 'energy' && seg.obstacleId && ecMap.has(seg.obstacleId)) {
          const ec = ecMap.get(seg.obstacleId);
          if (ec.remaining > 0) {
            ec.remaining -= 1;
            const before = energy;
            energy += 1;
            events.push({
              type: 'ec',
              ecIndex: ec.index,
              label: `EC${ec.index}`,
              obstacleId: seg.obstacleId,
              segIndex: s,
              bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
              lengthAtEvent: cumLen,
              energyBefore: before,
              energyAfter: energy,
            });
          }
        } else if (seg.hitType === 'slip' && seg.slipFromWall && seg.slipToWall) {
          const wallShort = { top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right' };
          events.push({
            type: 'slip',
            fromWall: seg.slipFromWall,
            toWall: seg.slipToWall,
            label: `${wallShort[seg.slipFromWall] || seg.slipFromWall}↷${wallShort[seg.slipToWall] || seg.slipToWall}`,
            segIndex: s,
            bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
            lengthAtEvent: cumLen,
          });
        } else if (seg.isReflection && seg.hitType === 'wall') {
          const touchedWalls =
            seg.wall === 'corner'
              ? [seg.dx > 0 ? 'right' : 'left', seg.dy > 0 ? 'bottom' : 'top']
              : [seg.wall];
          // Check Power-Up Wall (PUW) activation on touched wall(s) — zero physical thickness!
          if (puwState.length > 0 && seg.contactPoint) {
            for (let wi = 0; wi < touchedWalls.length; wi++) {
              const wName = touchedWalls[wi];
              const coord = wName === 'top' || wName === 'bottom' ? seg.contactPoint.x : seg.contactPoint.y;
              for (let pi = 0; pi < puwState.length; pi++) {
                const pw = puwState[pi];
                if (pw.used || pw.wall !== wName) continue;
                if (coord >= pw.startPx - 1.5 && coord <= pw.endPx + 1.5) {
                  pw.used = true; // Turned OFF once hit — cannot hit again to regain power
                  usedPuwIds.push(pw.id);
                  const lvBefore = puwLevel;
                  puwLevel += 1;
                  events.push({
                    type: 'puw',
                    puwId: pw.id,
                    label: pw.label,
                    wall: wName,
                    segIndex: s,
                    bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                    lengthAtEvent: cumLen,
                    levelBefore: lvBefore,
                    levelAfter: puwLevel,
                  });
                }
              }
            }
          }

          const wallShort = { top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right', corner: 'Corner' };
          events.push({
            type: 'wall',
            wall: seg.wall,
            label: wallShort[seg.wall] || 'Wall',
            bounceNumber: (seg.bounceIndex != null ? seg.bounceIndex : s) + 1,
            scwRotation: seg.scwRotation || null,
            segIndex: s,
            bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
            lengthAtEvent: cumLen,
          });

          // V16.0 Power Change Wall (PCW): B(1)→Y(2)→R(3)→B(1), each wall changes color AT MOST once per turn
          if (wallMode === 'power_change') {
            for (let wi = 0; wi < touchedWalls.length; wi++) {
              const wName = touchedWalls[wi];
              if (pcwUsedWalls.has(wName)) continue;
              pcwUsedWalls.add(wName);
              const lvBefore = pcwLevel;
              pcwLevel = (pcwLevel % 3) + 1;
              events.push({
                type: 'pcw',
                wall: wName,
                label: `${wallShort[wName] || wName} (${PCW_COLOR_NAMES[pcwLevel]})`,
                colorName: PCW_COLOR_NAMES[pcwLevel],
                levelBefore: lvBefore,
                levelAfter: pcwLevel,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: cumLen,
              });
            }
          }

          // V16.0 Hit-Charge Wall (HCW): 4 distinct walls charge LV1→LV4; hitting any visible hitbox resets & re-arms all 4 walls
          if (wallMode === 'hit_charge') {
            for (let wi = 0; wi < touchedWalls.length; wi++) {
              const wName = touchedWalls[wi];
              if (hcwChargedWalls.has(wName) || hcwLevel >= 4) continue;
              hcwChargedWalls.add(wName);
              const lvBefore = hcwLevel;
              hcwLevel = Math.min(4, hcwLevel + 1);
              events.push({
                type: 'hcw',
                wall: wName,
                label: `${wallShort[wName] || wName} (LV${hcwLevel})`,
                levelBefore: lvBefore,
                levelAfter: hcwLevel,
                segIndex: s,
                bounceIndex: seg.bounceIndex != null ? seg.bounceIndex : s,
                lengthAtEvent: cumLen,
              });
            }
          }
        }
      }
    }

    let hitCount = 0;
    const perTarget = [];
    for (let i = 0; i < totalTargets; i++) {
      const hit = rawHits[i] > 0;
      if (hit) hitCount++;
      perTarget.push({
        index: i,
        id: targetList[i].id != null ? targetList[i].id : `T${i + 1}`,
        hit,
        rawHits: rawHits[i],
        bouncesBeforeHit: firstBounceHit[i],
        minDist: bestDist[i],
        energyDelivered: energyDelivered[i],
        photonsDelivered: photonsDelivered[i],
        minesDelivered: minesDelivered[i],
        puwDelivered: puwDelivered[i],
        hcwDelivered: hcwDelivered[i],
        bestPcwLevel: targetBestPcw[i],
        vanishOnHit: !!(targetList[i] && targetList[i].vanishOnHit),
        vanished: targetVanished[i] === 1,
        defeated: !!(targetList[i] && targetList[i].defeated),
        hitEvents: targetHitEvents[i],
      });
    }

    let enemyHitCount = 0;
    const perEnemy = [];
    for (let i = 0; i < totalEnemies; i++) {
      const hit = enemyRawHits[i] > 0;
      if (hit) enemyHitCount++;
      perEnemy.push({
        index: i,
        id: enemyList[i].id != null ? enemyList[i].id : `E${i + 1}`,
        hit,
        rawHits: enemyRawHits[i],
        bouncesBeforeHit: enemyFirstBounce[i],
        minDist: enemyBestDist[i],
        energyConsumed: enemyEnergyConsumed[i],
        photonsConsumed: enemyPhotonsConsumed[i],
        minesConsumed: enemyMinesConsumed[i],
        puwConsumed: enemyPuwConsumed[i],
        hcwConsumed: enemyHcwConsumed[i],
        bestPcwLevel: enemyBestPcw[i],
        vanishOnHit: !!(enemyList[i] && enemyList[i].vanishOnHit),
        vanished: enemyVanished[i] === 1,
        defeated: !!(enemyList[i] && enemyList[i].defeated),
        hitEvents: enemyHitEvents[i],
      });
    }

    return {
      mechanicsMode: true,
      hasMechanics: ecCounter > 0 || pickupState.length > 0 || puwState.length > 0 || dlState.length > 0,
      hasEC: ecCounter > 0,
      hasPhotons: phCounter > 0,
      hasMines: mnCounter > 0,
      hasPanels: pnCounter > 0 || bpCounter > 0,
      hasBuffPanels: pnCounter > 0 || bpCounter > 0,
      hasDebuffPanels: dpCounter > 0,
      hasTypePanels: tcCounter > 0,
      hasInvisPanels: ipCounter > 0,
      hasPuw: puwState.length > 0,
      hasDetectionLines: dlState.length > 0,
      hasAllies: allyList.length > 0,
      totalAllies: allyList.length,
      touchedAllyIds: Array.from(touchedAllyIds),
      alliesTouchedCount: touchedAllyIds.size,
      hasLauncherPanels: lpList.length > 0,
      touchedLauncherIds,
      lastLauncherPanelId,
      lastLauncherPanelLabel,
      isLaunchedOrb,
      endingHitType: currentHitType,
      endingInvisParity: invisParity,
      sandwiched: (trajectory && trajectory.sandwiched) || null,
      debuffPanelHitCount,
      perTarget,
      perEnemy,
      hitCount,
      totalTargets,
      enemyHitCount,
      totalEnemies,
      allHit: totalTargets > 0 && hitCount === totalTargets,
      collectedPickupIds,
      usedPuwIds,
      triggeredDetectionLineIds,
      usedTunnelColors: (trajectory && trajectory.usedTunnelColors) || [],
      tunnelTransits: (trajectory && trajectory.tunnelTransits) || [],
      wallMode,
      pcwStartLevel,
      endingPcwLevel: pcwLevel,
      pcwUsedWalls: Array.from(pcwUsedWalls),
      endingHcwLevel: hcwLevel,
      hcwChargedWalls: Array.from(hcwChargedWalls),
      scwStartSide,
      endingSlipSide: (trajectory && trajectory.endingSlipSide) || scwStartSide,
      slipTransits: (trajectory && trajectory.slipTransits) || [],
      scwRotations: (trajectory && trajectory.scwRotations) || [],
      usedChangeWalls: (trajectory && trajectory.usedChangeWalls) || [],
      slipLoopCapped: !!(trajectory && trajectory.slipLoopCapped),
      events,
      bounces: (trajectory && trajectory.bounces) || [],
      endingEnergy: energy,
      endingPhotons: photons,
      endingMines: mines,
      endingPuwLevel: puwLevel,
      maxMines: MAX_MINES,
    };
  }

  /**
   * Helper: Normalize a route step's target/enemy/photon-range spec (supports V7.4 multi-select `refs` + V7.5 photon ranges).
   */
  function _initRouteStepState(st, index) {
    const rawRefs = Array.isArray(st.refs)
      ? st.refs.filter((r) => typeof r === 'string' && r && r !== 'any')
      : [];
    const uniqueRefs = Array.from(new Set(rawRefs));
    const ref = st.ref || 'any';
    const matchMode = st.matchMode === 'any' ? 'any' : 'all';

    let rangeMode = null;
    let rawMin = Math.max(1, Math.round(Number(st.minCount != null ? st.minCount : st.count) || 1));
    let needCount = rawMin;
    let maxCount = null;
    let remainingRefs = null;

    if (st.type === 'pickup_photon') {
      if (st.rangeMode === 'gt') {
        rangeMode = 'gt';
        needCount = rawMin + 1; // strictly > rawMin
        maxCount = null;
      } else if (st.rangeMode === 'gte') {
        rangeMode = 'gte';
        needCount = rawMin;
        maxCount = null;
      } else if (st.rangeMode === 'range' || (st.maxCount != null && Number.isFinite(Number(st.maxCount)))) {
        rangeMode = 'range';
        needCount = rawMin;
        maxCount = Math.max(needCount, Math.round(Number(st.maxCount != null ? st.maxCount : needCount)));
      }
    } else if (st.type === 'charge_puw' || st.type === 'charge_hcw') {
      needCount = clamp(rawMin, 1, 4);
    } else if (st.type === 'reach_pcw' || st.type === 'touch_ally') {
      needCount = clamp(rawMin, 1, 3);
    } else if (st.type === 'hit_enemy' && uniqueRefs.length > 0) {
      if (matchMode === 'all') {
        remainingRefs = new Set(uniqueRefs);
        needCount = remainingRefs.size;
      } else {
        needCount = 1;
      }
    } else if (st.type === 'hit_enemy' || st.type === 'hit_target' || st.type === 'sandwich') {
      needCount = 1;
    }

    const alsoType = st.type === 'hit_wall' && st.alsoType && st.alsoType !== 'none' ? st.alsoType : 'none';
    const alsoNeed = alsoType !== 'none' ? Math.max(1, Math.round(Number(st.alsoCount) || 1)) : 0;

    // V14.1 Target delivery requirements (Hit T with Energy / Mine / Photons)
    const reqEnergy = st.type === 'hit_target' && !!st.reqEnergy;
    const reqMine = st.type === 'hit_target' && !!st.reqMine;
    const reqPhoton = st.type === 'hit_target' && !!st.reqPhoton;
    const reqPhotonMode =
      reqPhoton && ['gte', 'exact', 'range'].includes(st.reqPhotonMode) ? st.reqPhotonMode : 'gte';
    const reqPhotonMin = reqPhoton ? clamp(Math.round(Number(st.reqPhotonMin) || 1), 1, 16) : 0;
    const reqPhotonMax =
      reqPhoton && reqPhotonMode === 'range'
        ? clamp(Math.round(Number(st.reqPhotonMax != null ? st.reqPhotonMax : reqPhotonMin)), reqPhotonMin, 16)
        : null;
    // V16.0 Wall-level delivery requirements (PCW exact color 1=Blue/2=Yellow/3=Red; HCW minimum level 1..4)
    const canHaveWallReq = st.type === 'hit_target' || st.type === 'hit_enemy' || st.type === 'sandwich';
    const reqPcwLevel = canHaveWallReq && st.reqPcwLevel ? clamp(Math.round(Number(st.reqPcwLevel) || 0), 0, 3) : 0;
    const reqHcwLevel = canHaveWallReq && st.reqHcwLevel ? clamp(Math.round(Number(st.reqHcwLevel) || 0), 0, 4) : 0;

    return {
      st,
      index,
      type: st.type,
      ref,
      refs: uniqueRefs,
      matchMode,
      remainingRefs,
      rangeMode,
      rawMin,
      needCount,
      maxCount,
      reqEnergy,
      reqMine,
      reqPhoton,
      reqPhotonMode,
      reqPhotonMin,
      reqPhotonMax,
      reqPcwLevel,
      reqHcwLevel,
      sawTargetNoReq: '',
      sawHitNoReq: '',
      avoidE: !!st.avoidEnemy,
      avoidT: !!st.avoidTarget,
      avoidDebuff: !!st.avoidDebuff,
      alsoType,
      alsoNeed,
      primaryGot: 0,
      alsoGot: 0,
      matchedPhotonTotal: 0,
      overMaxVal: 0,
      hitLabels: [],
      matched: false,
      failReason: '',
    };
  }

  function _isOwnEnemyGoal(m, ev) {
    if (m.type !== 'hit_enemy' || ev.type !== 'enemy') return false;
    if (m.refs.length > 0) return m.refs.includes(ev.label);
    return m.ref === 'any' || ev.label === m.ref;
  }

  function _isOwnTargetGoal(m, ev) {
    if (m.type !== 'hit_target' || ev.type !== 'target') return false;
    return m.ref === 'any' || ev.label === m.ref;
  }

  function _surfaceMatchesSandwichRef(surf, ref) {
    if (!surf || !ref || ref === 'any') return false;
    if (surf.label === ref) return true;
    if (ref === 'Wall') return surf.kind === 'wall';
    if (ref === 'Block') return surf.kind === 'obstacle' && surf.obsKind !== 'energy_container';
    if (ref === 'EC') return surf.kind === 'obstacle' && surf.obsKind === 'energy_container';
    return false;
  }

  function _wallReqCheck(m, ev) {
    if (m.reqPcwLevel > 0) {
      const got = ev.pcwLevelAtHit || 0;
      if (got !== m.reqPcwLevel) {
        const names = { 1: 'Blue Lv1', 2: 'Yellow Lv2', 3: 'Red Lv3' };
        return { ok: false, missing: `PCW ${names[m.reqPcwLevel]} (got ${got ? names[got] : 'none'})` };
      }
    }
    if (m.reqHcwLevel > 0) {
      const got = ev.hcwUsed || 0;
      if (got < m.reqHcwLevel) {
        return { ok: false, missing: `HCW ≥LV${m.reqHcwLevel} (got LV${got})` };
      }
    }
    return { ok: true, missing: '' };
  }

  function _targetEventMeetsDelivery(m, ev) {
    if (m.reqEnergy && !(ev.energyUsed >= 1)) return { ok: false, missing: '⚡' };
    if (m.reqMine && !(ev.minesUsed >= 1)) return { ok: false, missing: '💣' };
    if (m.reqPhoton) {
      const gotPh = ev.photonsUsed || 0;
      if (m.reqPhotonMode === 'exact') {
        if (gotPh !== m.reqPhotonMin) return { ok: false, missing: `=${m.reqPhotonMin}✨ (got ${gotPh}✨)` };
      } else if (m.reqPhotonMode === 'range') {
        if (gotPh < m.reqPhotonMin || gotPh > m.reqPhotonMax) {
          return { ok: false, missing: `${m.reqPhotonMin}–${m.reqPhotonMax}✨ (got ${gotPh}✨)` };
        }
      } else if (gotPh < m.reqPhotonMin) {
        return { ok: false, missing: `≥${m.reqPhotonMin}✨ (got ${gotPh}✨)` };
      }
    }
    return _wallReqCheck(m, ev);
  }

  function _stepAcceptsPrimary(m, ev) {
    if (m.matched || m.failReason) return 0; // 0 = no, 1 = generic ('any'), 2 = specific ref
    if (m.primaryGot >= m.needCount) return 0;
    if (m.type === 'pickup_photon' && ev.type === 'photon') return 1;
    if (m.type === 'pickup_mine' && ev.type === 'mine') return 1;
    if (m.type === 'touch_ally' && ev.type === 'ally') return 1;
    if (m.type === 'hit_ec' && ev.type === 'ec') {
      if (m.ref !== 'any') return ev.label === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'hit_panel' && ev.type === 'panel') {
      if (m.ref !== 'any') return ev.label === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'hit_type_panel' && ev.type === 'type_panel') {
      if (m.ref !== 'any') return ev.label === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'hit_invis_panel' && ev.type === 'invis_panel') {
      if (m.ref !== 'any') return ev.label === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'use_tunnel' && ev.type === 'tunnel') {
      if (m.ref !== 'any') return ev.color === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'hit_detection_line' && ev.type === 'detection_line') {
      if (m.ref !== 'any') return ev.label === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'charge_puw' && ev.type === 'puw') {
      return 1;
    }
    if (m.type === 'charge_hcw' && ev.type === 'hcw') {
      return 1;
    }
    if (m.type === 'reach_pcw' && ev.type === 'pcw') {
      return ev.levelAfter === m.needCount ? 2 : 0;
    }
    if (m.type === 'slip_wall' && ev.type === 'slip') {
      if (m.ref !== 'any') return ev.fromWall === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'hit_wall' && ev.type === 'wall') {
      if (m.ref !== 'any') return ev.wall === m.ref ? 2 : 0;
      return 1;
    }
    if (m.type === 'hit_enemy' && ev.type === 'enemy') {
      let matchSpec = 0;
      if (m.refs.length > 0) {
        if (m.matchMode === 'all') matchSpec = m.remainingRefs && m.remainingRefs.has(ev.label) ? 2 : 0;
        else matchSpec = m.refs.includes(ev.label) ? 2 : 0;
      } else if (m.ref !== 'any') {
        matchSpec = ev.label === m.ref ? 2 : 0;
      } else {
        matchSpec = 1;
      }
      if (matchSpec === 0) return 0;
      const wChk = _wallReqCheck(m, ev);
      if (!wChk.ok) {
        m.sawHitNoReq = `Hit ${ev.label} missing ${wChk.missing}`;
        return 0;
      }
      return matchSpec;
    }
    if (m.type === 'hit_target' && ev.type === 'target') {
      if (m.ref !== 'any' && ev.label !== m.ref) return 0;
      const del = _targetEventMeetsDelivery(m, ev);
      if (!del.ok) {
        m.sawTargetNoReq = `Hit ${ev.label} missing ${del.missing}`;
        return 0;
      }
      return m.ref !== 'any' ? 2 : 1;
    }
    if (m.type === 'sandwich' && ev.type === 'sandwich') {
      const refs = m.refs.length > 0 ? m.refs : (m.ref !== 'any' ? [m.ref] : []);
      let swSpec = 0;
      if (refs.length === 0) {
        swSpec = 1;
      } else {
        const sA = ev.surfaceA;
        const sB = ev.surfaceB;
        if (refs.length >= 2) {
          if (sA && sB) {
            const direct = _surfaceMatchesSandwichRef(sA, refs[0]) && _surfaceMatchesSandwichRef(sB, refs[1]);
            const swapped = _surfaceMatchesSandwichRef(sA, refs[1]) && _surfaceMatchesSandwichRef(sB, refs[0]);
            swSpec = direct || swapped ? 2 : 0;
          } else {
            const lbls = Array.isArray(ev.actorLabels) ? ev.actorLabels : [];
            swSpec = lbls.includes(refs[0]) && lbls.includes(refs[1]) ? 2 : 0;
          }
        } else {
          const r0 = refs[0];
          if (sA || sB) {
            swSpec = _surfaceMatchesSandwichRef(sA, r0) || _surfaceMatchesSandwichRef(sB, r0) ? 2 : 0;
          } else {
            const lbls = Array.isArray(ev.actorLabels) && ev.actorLabels.length > 0 ? ev.actorLabels : (Array.isArray(ev.enemyLabels) ? ev.enemyLabels : []);
            swSpec = lbls.includes(r0) ? 2 : 0;
          }
        }
      }
      if (swSpec === 0) return 0;
      const wChk = _wallReqCheck(m, ev);
      if (!wChk.ok) {
        m.sawHitNoReq = `Sandwich missing ${wChk.missing}`;
        return 0;
      }
      return swSpec;
    }
    return 0;
  }

  function _stepAcceptsAlso(m, ev) {
    if (m.matched || m.failReason) return false;
    if (m.type !== 'hit_wall' || m.alsoNeed <= 0 || m.alsoGot >= m.alsoNeed) return false;
    return m.alsoType === ev.type;
  }

  function _formatStepProgress(m) {
    if (m.alsoNeed > 0) {
      return `${m.primaryGot}/${m.needCount} · +${m.alsoGot}/${m.alsoNeed}`;
    }
    if (m.type === 'pickup_photon') {
      if (m.maxCount != null) {
        const got = m.matchedPhotonTotal || m.primaryGot;
        return m.needCount === m.maxCount ? `${got}✨` : `${got}✨ (${m.needCount}–${m.maxCount})`;
      }
      if (m.rangeMode === 'gt') return `${m.primaryGot}✨ (>${m.rawMin})`;
      if (m.rangeMode === 'gte') return `${m.primaryGot}✨ (≥${m.needCount})`;
    }
    if (m.type === 'charge_puw' || m.type === 'charge_hcw') {
      return `LV${m.primaryGot}/LV${m.needCount}`;
    }
    if (m.type === 'reach_pcw') {
      const names = { 1: 'B1', 2: 'Y2', 3: 'R3' };
      return `PCW ${names[m.needCount] || 'R3'}`;
    }
    if (m.type === 'touch_ally') {
      return `${m.primaryGot}/${m.needCount} Allies`;
    }
    if (m.type === 'hit_enemy' && m.refs.length > 1 && m.matchMode === 'all') {
      return `${m.primaryGot}/${m.needCount}`;
    }
    return `${m.primaryGot}/${m.needCount}`;
  }

  /**
   * V7.4 Route Planner Evaluator:
   * Evaluates a user-authored list of route steps against the chronological event stream
   * from `simulateStageMechanics`. Supports:
   *  - Ordered steps AND contiguous interchangeable (`anyOrderWithPrev: true`) any-order groups
   *  - Multi-select enemies (`refs: ['E1', 'E2']` with `matchMode: 'all' | 'any'`)
   *  - `pickup_photon`, `pickup_mine`, `hit_ec`, `hit_panel`, `hit_wall` (+ parallel `alsoType`), `hit_enemy`, `hit_target`
   *  - Per-step `avoidEnemy` and `avoidTarget` constraints ("without hitting E/T").
   */
  /**
   * Internal single-actor evaluator used by `evaluateRoutePlan`.
   * Evaluates an array of `{ origIndex, step }` entries against one actor's event stream.
   */
  function _evaluateActorSteps(mechEval, indexedSteps) {
    const totalSteps = indexedSteps.length;
    const events = mechEval && Array.isArray(mechEval.events) ? mechEval.events : [];
    const stepResultsByOrig = {};

    if (totalSteps === 0) {
      return {
        allMatched: true,
        matchedCount: 0,
        totalSteps: 0,
        failedIndex: -1,
        stepResultsByOrig,
        completedBounces: 0,
        completedLength: 0,
        wallLabel: 'Direct',
        flowLabel: '',
        signature: '',
        usesIrehan: false,
        irehanCount: 0,
      };
    }

    // Partition steps into sequential groups; steps with `anyOrderWithPrev: true` join the preceding group (same actor)
    const groups = [];
    for (let i = 0; i < totalSteps; i++) {
      if (i > 0 && indexedSteps[i].step && indexedSteps[i].step.anyOrderWithPrev && groups.length > 0) {
        groups[groups.length - 1].push(i);
      } else {
        groups.push([i]);
      }
    }

    let cursor = 0;
    let matchedCount = 0;
    let failedIndex = -1;
    let curPcwLevel =
      mechEval && mechEval.wallMode === 'power_change' ? (mechEval.pcwStartLevel || 1) : 0;

    for (let gi = 0; gi < groups.length; gi++) {
      const idxList = groups[gi];

      if (failedIndex >= 0) {
        for (let k = 0; k < idxList.length; k++) {
          const origIdx = indexedSteps[idxList[k]].origIndex;
          stepResultsByOrig[origIdx] = { index: origIdx, status: 'pending', progressText: '', reason: 'Blocked by earlier step' };
        }
        continue;
      }

      const members = idxList.map((li) => _initRouteStepState(indexedSteps[li].step, indexedSteps[li].origIndex));
      // Allow `reach_pcw` to match immediately if starting/current PCW color already matches target color
      for (let k = 0; k < members.length; k++) {
        const m = members[k];
        if (m.type === 'reach_pcw' && curPcwLevel > 0 && curPcwLevel === m.needCount) {
          m.primaryGot = m.needCount;
          m.matched = true;
        }
      }

      while (cursor < events.length) {
        const allDone = members.every((m) => m.matched);
        if (allDone) break;

        const ev = events[cursor];
        cursor++;
        if (ev.type === 'pcw' && ev.levelAfter) curPcwLevel = ev.levelAfter;

        // 1. Check avoidance constraints on all uncompleted members in this group
        let anyAvoidFailed = false;
        const anyEnemyGoalInGroup = ev.type === 'enemy' && members.some((m) => !m.matched && _isOwnEnemyGoal(m, ev));
        const anyTargetGoalInGroup = ev.type === 'target' && members.some((m) => !m.matched && _isOwnTargetGoal(m, ev));

        for (let k = 0; k < members.length; k++) {
          const m = members[k];
          if (m.matched) continue;
          if (ev.type === 'enemy' && m.avoidE) {
            const exempt = _isOwnEnemyGoal(m, ev) || (m.type === 'hit_enemy' && anyEnemyGoalInGroup);
            if (!exempt) {
              m.failReason = `Hit ${ev.label} (avoid E)`;
              anyAvoidFailed = true;
            }
          }
          if (ev.type === 'target' && m.avoidT) {
            const exempt = _isOwnTargetGoal(m, ev) || (m.type === 'hit_target' && anyTargetGoalInGroup);
            if (!exempt) {
              m.failReason = `Hit ${ev.label} (avoid T)`;
              anyAvoidFailed = true;
            }
          }
          if (ev.type === 'debuff_panel' && m.avoidDebuff) {
            m.failReason = `Hit ${ev.label} (avoid Debuff)`;
            anyAvoidFailed = true;
          }
          // V9/V16: Charge PUW/HCW LV2+ automatically rejects hitting any enemy/target while charging (before reaching target LV)
          if (
            (ev.type === 'enemy' || ev.type === 'target') &&
            (m.type === 'charge_puw' || m.type === 'charge_hcw') &&
            m.needCount >= 2 &&
            m.primaryGot > 0 &&
            m.primaryGot < m.needCount
          ) {
            m.primaryGot = 0;
            m.failReason = `Hit ${ev.label} (${m.type === 'charge_hcw' ? 'HCW' : 'PUW'} reset before LV${m.needCount})`;
            anyAvoidFailed = true;
          }
        }
        if (anyAvoidFailed) break;

        // 2. Contacting enemy/target resets held photons & active PUW/HCW charge for uncompleted steps in this group
        if (ev.type === 'enemy' || ev.type === 'target') {
          for (let k = 0; k < members.length; k++) {
            const m = members[k];
            if (!m.matched && (m.type === 'pickup_photon' || m.type === 'charge_puw' || m.type === 'charge_hcw')) {
              m.primaryGot = 0;
            }
          }
        }

        // 3. Apply event progress (preventing a single event from double-satisfying duplicate steps in the group)
        if (ev.type === 'photon') {
          let remVal = ev.value || 1;
          for (let k = 0; k < members.length && remVal > 0; k++) {
            const m = members[k];
            if (!m.matched && m.type === 'pickup_photon') {
              if (m.maxCount != null) {
                // Bounded range: accumulate full pickup value so overshooting maxCount is caught accurately
                m.primaryGot += remVal;
                remVal = 0;
              } else if (m.primaryGot < m.needCount) {
                const take = Math.min(remVal, m.needCount - m.primaryGot);
                m.primaryGot += take;
                remVal -= take;
              }
            }
          }
          if (remVal > 0) {
            for (let k = 0; k < members.length && remVal > 0; k++) {
              const m = members[k];
              if (_stepAcceptsAlso(m, ev)) {
                const take = Math.min(remVal, m.alsoNeed - m.alsoGot);
                m.alsoGot += take;
                remVal -= take;
              }
            }
          }
        } else {
          // Pick the most specific uncompleted member whose primary goal accepts this event
          let bestMember = null;
          let bestSpec = 0;
          for (let k = 0; k < members.length; k++) {
            const spec = _stepAcceptsPrimary(members[k], ev);
            if (spec > bestSpec) {
              bestSpec = spec;
              bestMember = members[k];
            }
          }

          if (bestMember) {
            if (bestMember.type === 'hit_enemy' && bestMember.refs.length > 0 && bestMember.matchMode === 'all') {
              if (bestMember.remainingRefs && bestMember.remainingRefs.has(ev.label)) {
                bestMember.remainingRefs.delete(ev.label);
                bestMember.primaryGot += 1;
                bestMember.hitLabels.push(ev.label);
              }
            } else if (bestMember.type === 'reach_pcw') {
              bestMember.primaryGot = ev.levelAfter || bestMember.needCount;
            } else {
              bestMember.primaryGot += 1;
              if (ev.label) bestMember.hitLabels.push(ev.label);
            }
          } else {
            // Otherwise, allow an uncompleted wall step's parallel `+ Also` requirement to claim it
            for (let k = 0; k < members.length; k++) {
              const m = members[k];
              if (_stepAcceptsAlso(m, ev)) {
                m.alsoGot += 1;
                break;
              }
            }
          }
        }

        // 4. Mark newly completed members (with lookahead upper-bound check for bounded Photon ranges)
        for (let k = 0; k < members.length; k++) {
          const m = members[k];
          if (m.matched || m.failReason) continue;
          if (m.type === 'pickup_photon' && m.maxCount != null) {
            if (m.primaryGot > m.maxCount) {
              m.overMaxVal = m.primaryGot;
            } else if (m.primaryGot >= m.needCount && m.primaryGot <= m.maxCount) {
              // Look ahead to next enemy/target reset (or end of path) to verify held photons stay <= maxCount
              let extraPh = 0;
              for (let j = cursor; j < events.length; j++) {
                const nev = events[j];
                if (nev.type === 'enemy' || nev.type === 'target') break;
                if (nev.type === 'photon') extraPh += nev.value || 1;
              }
              const totalStreak = m.primaryGot + extraPh;
              if (totalStreak <= m.maxCount) {
                m.matched = true;
                m.matchedPhotonTotal = totalStreak;
              } else {
                m.overMaxVal = totalStreak;
              }
            }
          } else if (m.primaryGot >= m.needCount && m.alsoGot >= m.alsoNeed) {
            m.matched = true;
          }
        }

        if (members.every((m) => m.matched)) break;
      }

      // Finalize results for all members in this group
      let groupFailedIdx = -1;
      for (let k = 0; k < members.length; k++) {
        const m = members[k];
        if (m.matched) {
          matchedCount++;
          stepResultsByOrig[m.index] = {
            index: m.index,
            status: 'matched',
            progressText: _formatStepProgress(m),
            reason: '',
          };
        } else if (m.failReason) {
          if (groupFailedIdx < 0) groupFailedIdx = m.index;
          stepResultsByOrig[m.index] = {
            index: m.index,
            status: 'failed',
            progressText: `${m.primaryGot}/${m.needCount}`,
            reason: m.failReason,
          };
        } else if (m.type === 'pickup_photon' && m.maxCount != null && m.overMaxVal > m.maxCount) {
          if (groupFailedIdx < 0) groupFailedIdx = m.index;
          stepResultsByOrig[m.index] = {
            index: m.index,
            status: 'failed',
            progressText: `${m.overMaxVal}✨`,
            reason: `Over max (${m.overMaxVal}✨ > ${m.maxCount}✨)`,
          };
        } else {
          if (groupFailedIdx < 0) groupFailedIdx = m.index;
          const pText =
            m.alsoNeed > 0
              ? `${m.primaryGot}/${m.needCount}W, +${m.alsoGot}/${m.alsoNeed}`
              : `${m.primaryGot}/${m.needCount}`;
          const missingStr =
            m.type === 'hit_target' && m.sawTargetNoReq
              ? m.sawTargetNoReq
              : (m.type === 'hit_enemy' || m.type === 'sandwich') && m.sawHitNoReq
                ? m.sawHitNoReq
                : m.type === 'hit_enemy' && m.remainingRefs && m.remainingRefs.size > 0 && m.primaryGot > 0
                  ? `Need ${Array.from(m.remainingRefs).join(', ')}`
                  : m.primaryGot > 0 || m.alsoGot > 0
                    ? `Reached ${pText}`
                    : 'Not reached';
          stepResultsByOrig[m.index] = {
            index: m.index,
            status: 'pending',
            progressText: pText,
            reason: missingStr,
          };
        }
      }

      if (groupFailedIdx >= 0) {
        failedIndex = groupFailedIdx;
      }
    }

    const allMatched = matchedCount === totalSteps && totalSteps > 0;
    let completedBounces = 0;
    let completedLength = 0;
    let wallLabel = 'Direct';
    let flowLabel = '';
    let signature = '';
    let usesIrehan = false;
    let irehanCount = 0;

    if (allMatched && cursor > 0) {
      const lastEv = events[cursor - 1];
      const isBounceEv = lastEv.type === 'wall' || lastEv.type === 'ec' || lastEv.type === 'puw' || !!lastEv.reflectedBounce;
      const baseBounceIdx = lastEv.bounceIndex != null ? lastEv.bounceIndex : (lastEv.segIndex != null ? lastEv.segIndex : 0);
      completedBounces = Math.max(0, baseBounceIdx + (isBounceEv ? 1 : 0));
      completedLength = lastEv.lengthAtEvent || 0;

      const allBounces = mechEval && Array.isArray(mechEval.bounces) ? mechEval.bounces : [];
      const wallChar = { left: 'L', right: 'R', top: 'T', bottom: 'B', corner: 'C', block: 'BLK', energy: 'EC', enemy: 'E', boss: 'BOSS', target: 'T' };
      const bounceList = allBounces.slice(0, completedBounces);
      const wallSeq = bounceList.map((b) => wallChar[b.wall] || '?');
      wallLabel = completedBounces === 0 ? 'Direct' : wallSeq.join('→');

      // V12.1 A route utilizes Irehan if ANY bounce strictly prior to completing the final step triggered >90° tangent deflection
      const priorBounces = allBounces.slice(0, Math.max(0, baseBounceIdx));
      for (let i = 0; i < priorBounces.length; i++) {
        if (priorBounces[i] && priorBounces[i].irehan) irehanCount++;
      }
      usesIrehan = irehanCount > 0;

      const completedEvs = events.slice(0, cursor);
      const flowParts = [];
      for (let i = 0; i < completedEvs.length; i++) {
        const ev = completedEvs[i];
        if (ev.type === 'wall' || ev.type === 'launcher_panel') continue;
        if (ev.type === 'ally') flowParts.push(`🤝${ev.label}`);
        else if (ev.type === 'photon') flowParts.push(`${ev.label}(+${ev.value}✨)`);
        else if (ev.type === 'mine') flowParts.push(`${ev.label}`);
        else if (ev.type === 'panel') flowParts.push(`${ev.label}`);
        else if (ev.type === 'debuff_panel') flowParts.push(`${ev.label}`);
        else if (ev.type === 'type_panel') flowParts.push(`${ev.label}(${ev.fromType === 'pierce' ? 'P→R' : 'R→P'})`);
        else if (ev.type === 'invis_panel') flowParts.push(`${ev.label}◐`);
        else if (ev.type === 'tunnel') flowParts.push(`🌀${ev.label}`);
        else if (ev.type === 'detection_line') flowParts.push(`╱${ev.label}`);
        else if (ev.type === 'puw') flowParts.push(`${ev.label}(LV${ev.levelAfter})`);
        else if (ev.type === 'pcw') flowParts.push(`PCW(${ev.colorName[0]}${ev.levelAfter})`);
        else if (ev.type === 'hcw') flowParts.push(`HCW(LV${ev.levelAfter})`);
        else if (ev.type === 'slip') flowParts.push(`${ev.label}`);
        else if (ev.type === 'ec') flowParts.push(`${ev.label}`);
        else if (ev.type === 'enemy') flowParts.push(`${ev.label}`);
        else if (ev.type === 'target') {
          const delParts = [];
          if (ev.energyUsed > 0) delParts.push(`${ev.energyUsed}⚡`);
          if (ev.photonsUsed > 0) delParts.push(`${ev.photonsUsed}✨`);
          if (ev.minesUsed > 0) delParts.push(`${ev.minesUsed}💣`);
          if (ev.hcwUsed > 0) delParts.push(`HCW${ev.hcwUsed}`);
          if (ev.pcwLevelAtHit > 0) delParts.push(`PCW${ev.pcwLevelAtHit}`);
          flowParts.push(delParts.length > 0 ? `${ev.label}(${delParts.join('+')})` : `${ev.label}`);
        }
        else if (ev.type === 'sandwich') flowParts.push(`卡點(${ev.pairLabel})`);
      }
      flowLabel = flowParts.join('→') || wallLabel;
      signature = `${completedBounces}|${wallLabel}|${flowLabel}|${usesIrehan ? 'IR' : 'STD'}`;
    }

    return {
      allMatched,
      matchedCount,
      totalSteps,
      failedIndex,
      stepResultsByOrig,
      completedBounces,
      completedLength,
      wallLabel,
      flowLabel,
      signature,
      usesIrehan,
      irehanCount,
    };
  }

  function evaluateRoutePlan(mechEval, routePlan, launcherMechEval) {
    const steps = Array.isArray(routePlan) ? routePlan : [];
    const totalSteps = steps.length;

    if (totalSteps === 0) {
      return { allMatched: false, matchedCount: 0, totalSteps: 0, failedIndex: -1, stepResults: [] };
    }

    const allyIndexed = [];
    const launcherIndexed = [];
    for (let i = 0; i < totalSteps; i++) {
      const st = steps[i];
      if (st && st.actor === 'launcher') launcherIndexed.push({ origIndex: i, step: st });
      else allyIndexed.push({ origIndex: i, step: st });
    }

    const allyRes = _evaluateActorSteps(mechEval, allyIndexed);
    let launcherRes;
    if (launcherIndexed.length === 0) {
      launcherRes = {
        allMatched: true,
        matchedCount: 0,
        totalSteps: 0,
        failedIndex: -1,
        stepResultsByOrig: {},
        completedBounces: 0,
        completedLength: 0,
        wallLabel: 'Direct',
        flowLabel: '',
        signature: '',
        usesIrehan: false,
        irehanCount: 0,
      };
    } else if (!launcherMechEval) {
      const sr = {};
      for (let k = 0; k < launcherIndexed.length; k++) {
        const oi = launcherIndexed[k].origIndex;
        sr[oi] = { index: oi, status: 'failed', progressText: '0/1', reason: 'No Ready Launcher Panel' };
      }
      launcherRes = {
        allMatched: false,
        matchedCount: 0,
        totalSteps: launcherIndexed.length,
        failedIndex: launcherIndexed[0].origIndex,
        stepResultsByOrig: sr,
        completedBounces: 0,
        completedLength: 0,
        wallLabel: 'None',
        flowLabel: '',
        signature: '',
        usesIrehan: false,
        irehanCount: 0,
      };
    } else {
      launcherRes = _evaluateActorSteps(launcherMechEval, launcherIndexed);
    }

    const stepResults = new Array(totalSteps);
    for (let i = 0; i < totalSteps; i++) {
      stepResults[i] =
        allyRes.stepResultsByOrig[i] ||
        launcherRes.stepResultsByOrig[i] ||
        { index: i, status: 'pending', progressText: '', reason: '' };
    }

    const matchedCount = allyRes.matchedCount + launcherRes.matchedCount;
    const allMatched = allyRes.allMatched && launcherRes.allMatched && totalSteps > 0;
    const failedIndex =
      allyRes.failedIndex >= 0 && launcherRes.failedIndex >= 0
        ? Math.min(allyRes.failedIndex, launcherRes.failedIndex)
        : allyRes.failedIndex >= 0
          ? allyRes.failedIndex
          : launcherRes.failedIndex;

    let completedBounces = 0;
    let completedLength = 0;
    let wallLabel = 'Direct';
    let flowLabel = '';
    let signature = '';
    const usesIrehan = !!(allyRes.usesIrehan || launcherRes.usesIrehan);
    const irehanCount = (allyRes.irehanCount || 0) + (launcherRes.irehanCount || 0);

    if (allMatched) {
      if (allyIndexed.length > 0 && launcherIndexed.length > 0) {
        completedBounces = Math.max(allyRes.completedBounces, launcherRes.completedBounces);
        completedLength = allyRes.completedLength + launcherRes.completedLength;
        wallLabel = `${allyRes.wallLabel} | 🚀${launcherRes.wallLabel}`;
        flowLabel = `${allyRes.flowLabel} · 🚀 ${launcherRes.flowLabel}`;
        signature = `A:${allyRes.signature}|L:${launcherRes.signature}`;
      } else if (launcherIndexed.length > 0) {
        completedBounces = launcherRes.completedBounces;
        completedLength = launcherRes.completedLength;
        wallLabel = `🚀${launcherRes.wallLabel}`;
        flowLabel = `🚀 ${launcherRes.flowLabel}`;
        signature = `L:${launcherRes.signature}`;
      } else {
        completedBounces = allyRes.completedBounces;
        completedLength = allyRes.completedLength;
        wallLabel = allyRes.wallLabel;
        flowLabel = allyRes.flowLabel;
        signature = allyRes.signature;
      }
    }

    return {
      allMatched,
      matchedCount,
      totalSteps,
      failedIndex,
      stepResults,
      completedBounces,
      completedLength,
      wallLabel,
      flowLabel,
      signature,
      usesIrehan,
      irehanCount,
    };
  }

  /**
   * V7.4 Multi-Plan Route Solver:
   * Solves one or more named Route Plans (`[{ id, name, shortLabel, steps }, ...]`) in a SINGLE shared
   * 0.25° sweep + mirror-unfolded trajectory pass, refines each plan's valid angle corridors to ~0.03°,
   * and returns `{ byPlan, all }` where `all` diversifies top solutions across every matched alternate route.
   */
  function solveRoutePlans(params) {
    const bounds = params.bounds;
    const start = params.start;
    const rawPlans = Array.isArray(params.routePlans) ? params.routePlans : [];
    const activePlans = rawPlans.filter((p) => p && Array.isArray(p.steps) && p.steps.length > 0);
    if (!bounds || bounds.width <= 4 || bounds.height <= 4 || !start || activePlans.length === 0) {
      return { byPlan: {}, all: [], standard: [], irehan: [] };
    }

    const targets = Array.isArray(params.targets) ? params.targets : [];
    const enemies = Array.isArray(params.enemies) ? params.enemies : [];
    const obstacles = Array.isArray(params.obstacles) ? params.obstacles : [];
    const pickups = Array.isArray(params.pickups) ? params.pickups : [];
    const puws = Array.isArray(params.puws) ? params.puws : [];
    const tunnels = Array.isArray(params.tunnels) ? params.tunnels : [];
    const detectionLines = Array.isArray(params.detectionLines) ? params.detectionLines : [];
    const allies = Array.isArray(params.allies) ? params.allies : [];
    const launcherPanels = Array.isArray(params.launcherPanels) ? params.launcherPanels : [];
    const launcherAngleMode = VALID_LAUNCHER_MODES.includes(params.launcherAngleMode) ? params.launcherAngleMode : 'flip180';
    const readyLp = launcherPanels.find((lp) => lp && lp.ready) || null;
    const hasLauncherSteps = activePlans.some((p) => p.steps.some((s) => s && s.actor === 'launcher'));
    const wallMode = VALID_WALL_MODES.includes(params.wallMode) ? params.wallMode : 'default';
    const pcwStartLevel = clamp(Math.round(Number(params.pcwStartLevel) || 1), 1, 3);
    const scwStartSide = CW_WALLS.includes(params.scwStartSide) ? params.scwStartSide : 'left';
    const antiBlock = !!params.antiBlock;
    const activeObstacles = obstacles.filter((o) => o && (o.kind === 'energy_container' || !antiBlock));
    const maxR = Math.max(0, Math.min(bounds.width, bounds.height) * 0.45);
    const r = clamp(params.ballRadius || 0, 0, maxR);
    const defaultHitRadius = Math.max(2, params.defaultHitRadius != null ? params.defaultHitRadius : Math.max(8, r));
    const maxPerPlan = Math.max(1, params.maxPerPlan || params.maxResults || 14);
    const maxAll = Math.max(1, params.maxAll || params.maxResults || 20);

    // Ensure solver simulates at least enough bounces to fulfill the deepest plan's wall, EC, PUW, PCW & HCW steps
    let maxMinPlanBounces = 0;
    let hasSandwichStep = false;
    for (let pi = 0; pi < activePlans.length; pi++) {
      const steps = activePlans[pi].steps;
      let planBounces = 0;
      for (let i = 0; i < steps.length; i++) {
        const st = steps[i];
        if (st.type === 'hit_wall' || st.type === 'hit_ec' || st.type === 'charge_puw' || st.type === 'charge_hcw') {
          planBounces += Math.max(1, Math.round(Number(st.count) || 1));
        }
        if (st.type === 'reach_pcw') planBounces += 2;
        if (st.reqHcwLevel > 0) planBounces += Math.max(1, Math.round(Number(st.reqHcwLevel) || 1));
        if (st.reqPcwLevel > 0) planBounces += 2;
        if (st.type === 'hit_target' && st.reqEnergy) {
          planBounces += 1;
        }
        if (st.type === 'sandwich') {
          hasSandwichStep = true;
        }
        if (st.type === 'hit_wall' && (st.alsoType === 'ec' || st.alsoType === 'puw')) {
          planBounces += Math.max(1, Math.round(Number(st.alsoCount) || 1));
        }
      }
      if (planBounces > maxMinPlanBounces) maxMinPlanBounces = planBounces;
    }
    const simMaxBounces = clamp(
      Math.max(Math.round(params.maxBounces != null ? params.maxBounces : 5), maxMinPlanBounces + 2),
      2,
      12
    );

    const angleSet = new Set();
    // 1. Uniform 0.25° full-circle sweep (1,440 samples)
    for (let i = 0; i < 1440; i++) {
      angleSet.add(Number((i * 0.25).toFixed(3)));
    }

    // 2. Mirror-unfolded exact seeds aimed at placed Targets, Enemies, Pickups/Panels, EC centers, and PUW wall spans
    const seedPoints = [];
    for (let i = 0; i < targets.length; i++) {
      if (!targets[i].defeated) seedPoints.push(targets[i]);
    }
    for (let i = 0; i < enemies.length; i++) {
      if (!enemies[i].defeated) seedPoints.push(enemies[i]);
    }
    for (let i = 0; i < pickups.length; i++) {
      if (pickups[i].kind !== 'panel_debuff') seedPoints.push(pickups[i]);
    }
    for (let i = 0; i < tunnels.length; i++) {
      seedPoints.push(tunnels[i]);
    }
    for (let i = 0; i < allies.length; i++) {
      seedPoints.push(allies[i]);
    }
    for (let i = 0; i < detectionLines.length; i++) {
      const dl = detectionLines[i];
      if (!dl) continue;
      const fracs = [0.25, 0.5, 0.75];
      for (let f = 0; f < fracs.length; f++) {
        seedPoints.push({
          x: dl.x1 + (dl.x2 - dl.x1) * fracs[f],
          y: dl.y1 + (dl.y2 - dl.y1) * fracs[f],
        });
      }
    }
    for (let i = 0; i < activeObstacles.length; i++) {
      const o = activeObstacles[i];
      if (o.kind === 'energy_container') {
        seedPoints.push({ x: o.x + o.width / 2, y: o.y + o.height / 2 });
      }
    }
    for (let i = 0; i < puws.length; i++) {
      const pw = puws[i];
      const wall = pw.wall || 'top';
      const isHoriz = wall === 'top' || wall === 'bottom';
      const sPx = Number.isFinite(pw.startPx) ? pw.startPx : (isHoriz ? bounds.x : bounds.y);
      const ePx = Number.isFinite(pw.endPx) ? pw.endPx : (isHoriz ? bounds.x + bounds.width : bounds.y + bounds.height);
      const fracs = [0.25, 0.5, 0.75];
      for (let f = 0; f < fracs.length; f++) {
        const c = sPx + (ePx - sPx) * fracs[f];
        if (wall === 'top') seedPoints.push({ x: clamp(c, bounds.x + r, bounds.x + bounds.width - r), y: bounds.y + r });
        else if (wall === 'bottom') seedPoints.push({ x: clamp(c, bounds.x + r, bounds.x + bounds.width - r), y: bounds.y + bounds.height - r });
        else if (wall === 'left') seedPoints.push({ x: bounds.x + r, y: clamp(c, bounds.y + r, bounds.y + bounds.height - r) });
        else seedPoints.push({ x: bounds.x + bounds.width - r, y: clamp(c, bounds.y + r, bounds.y + bounds.height - r) });
      }
    }
    const startMonsterType = params.monsterType === 'reflect' ? 'reflect' : 'pierce';
    const ssMode = !!params.ssMode;
    const typePanels = ssMode ? [] : pickups.filter((p) => p && p.kind === 'panel_type');
    const invisPanels = pickups.filter((p) => p && p.kind === 'panel_invis');

    // Add valid sandwich gap midpoints (Enemies + Shields + Targets vs Enemies/Shields/Targets/Walls/Obstacles) to seedPoints when Reflect mode or Type Panels are active!
    const sandwichGapSeeds = [];
    if ((startMonsterType === 'reflect' || typePanels.length > 0) && (enemies.length > 0 || targets.length > 0) && r > 0) {
      const solidWalls = ['left', 'right', 'top', 'bottom'].map((w) => ({ kind: 'wall', id: `wall_${w}`, wall: w }));
      const solidActors = [];
      for (let i = 0; i < enemies.length; i++) {
        if (!enemies[i].vanishOnHit && !enemies[i].defeated) {
          solidActors.push({ kind: 'enemy', id: enemies[i].id, enemyIndex: i, enemy: enemies[i] });
        }
      }
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (t.vanishOnHit || t.defeated) continue;
        solidActors.push({
          kind: 'target',
          id: t.id != null ? t.id : `T${i + 1}`,
          targetIndex: i,
          enemy: { x: t.x, y: t.y, radius: t.hitRadius || t.radius || defaultHitRadius || 10, vanishOnHit: false },
        });
      }
      for (let i = 0; i < solidActors.length; i++) {
        const sA = solidActors[i];
        for (let j = i + 1; j < solidActors.length; j++) {
          const g = computeSurfaceGapInfo(sA, solidActors[j], bounds, r);
          if (g && g.valid) {
            seedPoints.push({ x: g.midX, y: g.midY });
            if (hasSandwichStep) sandwichGapSeeds.push({ x: g.midX, y: g.midY });
          }
        }
        for (let w = 0; w < solidWalls.length; w++) {
          const g = computeSurfaceGapInfo(sA, solidWalls[w], bounds, r);
          if (g && g.valid) {
            seedPoints.push({ x: g.midX, y: g.midY });
            if (hasSandwichStep) sandwichGapSeeds.push({ x: g.midX, y: g.midY });
          }
        }
        for (let oi = 0; oi < activeObstacles.length; oi++) {
          const g = computeSurfaceGapInfo(sA, { kind: 'obstacle', id: activeObstacles[oi].id, obs: activeObstacles[oi] }, bounds, r);
          if (g && g.valid) {
            seedPoints.push({ x: g.midX, y: g.midY });
            if (hasSandwichStep) sandwichGapSeeds.push({ x: g.midX, y: g.midY });
          }
        }
      }
    }

    const seedBounces = Math.min(simMaxBounces, 2);
    for (let i = 0; i < seedPoints.length; i++) {
      const seeds = solvePierceRoutes({
        bounds,
        start,
        target: seedPoints[i],
        ballRadius: r,
        maxBounces: seedBounces,
        maxResults: 12,
      });
      for (let s = 0; s < seeds.length; s++) {
        angleSet.add(Number(normalizeAngle(seeds[s].angleDeg).toFixed(3)));
      }
    }
    // Extra tight ±0.4° funnel seeds for exact sandwich gaps when a Sandwich step is planned
    for (let i = 0; i < sandwichGapSeeds.length; i++) {
      const seeds = solvePierceRoutes({
        bounds,
        start,
        target: sandwichGapSeeds[i],
        ballRadius: r,
        maxBounces: seedBounces,
        maxResults: 12,
      });
      for (let s = 0; s < seeds.length; s++) {
        const baseA = seeds[s].angleDeg;
        angleSet.add(Number(normalizeAngle(baseA - 0.4).toFixed(3)));
        angleSet.add(Number(normalizeAngle(baseA + 0.4).toFixed(3)));
      }
    }

    // 2B. V16.0 Torus-wrapped periodic target seeds for Slip-Change Wall (direct slip-through shots)
    if (wallMode === 'slip_change') {
      const effW = Math.max(1, bounds.width - r * 2);
      const effH = Math.max(1, bounds.height - r * 2);
      for (let i = 0; i < seedPoints.length; i++) {
        const sp = seedPoints[i];
        for (const ox of [-effW, 0, effW]) {
          for (const oy of [-effH, 0, effH]) {
            if (ox === 0 && oy === 0) continue;
            const ang = angleFromPoints(start, { x: sp.x + ox, y: sp.y + oy });
            angleSet.add(Number(normalizeAngle(ang).toFixed(3)));
          }
        }
      }
    }

    // 2C. V17.0 Inverse-transformed launcher angle seeds when a Ready Launcher Panel has planned steps
    if (readyLp && hasLauncherSteps) {
      const lpStart = { x: readyLp.cx, y: readyLp.cy };
      const lpSeeds = [];
      for (let i = 0; i < targets.length; i++) {
        if (!targets[i].defeated) lpSeeds.push(targets[i]);
      }
      for (let i = 0; i < enemies.length; i++) {
        if (!enemies[i].defeated) lpSeeds.push(enemies[i]);
      }
      for (let i = 0; i < pickups.length; i++) {
        if (pickups[i] && pickups[i].kind === 'mine') lpSeeds.push(pickups[i]);
      }
      const lpObs = readyLp.antiBlock !== false
        ? obstacles.filter((o) => o && o.kind === 'energy_container')
        : obstacles;
      const lpGapSeeds = [];
      if (readyLp.hitType === 'reflect' && (enemies.length > 0 || targets.length > 0) && r > 0) {
        const solidWalls = ['left', 'right', 'top', 'bottom'].map((w) => ({ kind: 'wall', id: `wall_${w}`, wall: w }));
        const solidActors = [];
        for (let i = 0; i < enemies.length; i++) {
          if (!enemies[i].vanishOnHit && !enemies[i].defeated) {
            solidActors.push({ kind: 'enemy', id: enemies[i].id, enemyIndex: i, enemy: enemies[i] });
          }
        }
        for (let i = 0; i < targets.length; i++) {
          const t = targets[i];
          if (t.vanishOnHit || t.defeated) continue;
          solidActors.push({
            kind: 'target',
            id: t.id != null ? t.id : `T${i + 1}`,
            targetIndex: i,
            enemy: { x: t.x, y: t.y, radius: t.hitRadius || t.radius || defaultHitRadius || 10, vanishOnHit: false },
          });
        }
        for (let i = 0; i < solidActors.length; i++) {
          const sA = solidActors[i];
          for (let j = i + 1; j < solidActors.length; j++) {
            const g = computeSurfaceGapInfo(sA, solidActors[j], bounds, r);
            if (g && g.valid) { lpSeeds.push({ x: g.midX, y: g.midY }); lpGapSeeds.push({ x: g.midX, y: g.midY }); }
          }
          for (let w = 0; w < solidWalls.length; w++) {
            const g = computeSurfaceGapInfo(sA, solidWalls[w], bounds, r);
            if (g && g.valid) { lpSeeds.push({ x: g.midX, y: g.midY }); lpGapSeeds.push({ x: g.midX, y: g.midY }); }
          }
          for (let oi = 0; oi < lpObs.length; oi++) {
            const g = computeSurfaceGapInfo(sA, { kind: 'obstacle', id: lpObs[oi].id, obs: lpObs[oi] }, bounds, r);
            if (g && g.valid) { lpSeeds.push({ x: g.midX, y: g.midY }); lpGapSeeds.push({ x: g.midX, y: g.midY }); }
          }
        }
      }
      for (let i = 0; i < lpSeeds.length; i++) {
        const seeds = solvePierceRoutes({
          bounds,
          start: lpStart,
          target: lpSeeds[i],
          ballRadius: r,
          maxBounces: seedBounces,
          maxResults: 12,
        });
        for (let s = 0; s < seeds.length; s++) {
          // All 3 launcher transforms (flip180, reflectY, reflectX) are self-inverse involutions!
          angleSet.add(Number(normalizeAngle(computeLauncherAngle(seeds[s].angleDeg, launcherAngleMode)).toFixed(3)));
        }
      }
      for (let i = 0; i < lpGapSeeds.length; i++) {
        const seeds = solvePierceRoutes({
          bounds,
          start: lpStart,
          target: lpGapSeeds[i],
          ballRadius: r,
          maxBounces: seedBounces,
          maxResults: 12,
        });
        for (let s = 0; s < seeds.length; s++) {
          const baseA = computeLauncherAngle(seeds[s].angleDeg, launcherAngleMode);
          angleSet.add(Number(normalizeAngle(baseA - 0.4).toFixed(3)));
          angleSet.add(Number(normalizeAngle(baseA + 0.4).toFixed(3)));
        }
      }
    }

    const sampleAngles = Array.from(angleSet).sort((a, b) => a - b);

    const simAngle = (ang) => {
      const traj = computeTrajectory({
        bounds,
        start,
        angleDeg: ang,
        maxBounces: simMaxBounces,
        ballRadius: r,
        monsterType: startMonsterType,
        enemies,
        targets,
        obstacles: activeObstacles,
        typePanels,
        invisPanels,
        tunnels,
        ssMode,
        wallMode,
        pcwStartLevel,
        scwStartSide,
        antiBlock: false,
      });
      const mech = simulateStageMechanics(
        traj,
        targets,
        activeObstacles,
        pickups,
        defaultHitRadius,
        enemies,
        puws,
        detectionLines,
        { allies, launcherPanels }
      );
      let launcherMech = null;
      if (readyLp && hasLauncherSteps) {
        const lpEval = computeLauncherTrajectory({
          bounds,
          activeAngleDeg: ang,
          launcherPanels: [readyLp],
          launcherAngleMode,
          maxBounces: simMaxBounces,
          ballRadius: r,
          defaultHitRadius,
          obstacles,
          enemies,
          targets,
          pickups,
        });
        launcherMech = lpEval ? lpEval.mechEval : null;
      }
      return { mech, launcherMech };
    };

    // Single shared sweep: evaluate every active plan against the same trajectory/mechanics simulation
    const hitsByPlan = activePlans.map(() => []);
    for (let i = 0; i < sampleAngles.length; i++) {
      const ang = sampleAngles[i];
      const sim = simAngle(ang);
      for (let pi = 0; pi < activePlans.length; pi++) {
        const planRes = evaluateRoutePlan(sim.mech, activePlans[pi].steps, sim.launcherMech);
        if (planRes.allMatched) {
          hitsByPlan[pi].push({ ang, planRes });
        }
      }
    }

    const byPlan = {};
    const orderedPlanIds = [];

    for (let pi = 0; pi < activePlans.length; pi++) {
      const plan = activePlans[pi];
      const hits = hitsByPlan[pi];
      const planId = plan.id || `plan_${pi}`;
      const planName = plan.name || `Route ${String.fromCharCode(65 + pi)}`;
      const planTag = plan.shortLabel || String.fromCharCode(65 + pi);
      orderedPlanIds.push(planId);

      if (hits.length === 0) {
        byPlan[planId] = [];
        continue;
      }

      // Group contiguous passing angles with identical bounce/wall/event signature
      const groups = [];
      for (let i = 0; i < hits.length; i++) {
        const cur = hits[i];
        const key = cur.planRes.signature;
        const prev = groups.length > 0 ? groups[groups.length - 1] : null;
        if (prev && prev.key === key && cur.ang - prev.endAng <= 0.85) {
          prev.endAng = cur.ang;
          prev.samples.push(cur);
        } else {
          groups.push({
            key,
            startAng: cur.ang,
            endAng: cur.ang,
            samples: [cur],
          });
        }
      }

      // Merge wraparound corridor across 360° -> 0°
      if (groups.length >= 2) {
        const first = groups[0];
        const last = groups[groups.length - 1];
        if (first.key === last.key && (360 - last.endAng + first.startAng) <= 0.85) {
          last.endAng = first.endAng + 360;
          last.samples = last.samples.concat(first.samples.map((s) => ({ ang: s.ang + 360, planRes: s.planRes })));
          groups.shift();
        }
      }

      // Refine each corridor at ~0.03° resolution to find exact boundaries & dead-center angle
      const solved = [];
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        const g = groups[gIdx];
        const lo = g.startAng - 0.35;
        const hi = g.endAng + 0.35;
        const span = Math.max(0.08, hi - lo);
        const step = Math.max(0.03, span / 140);

        let winMin = null;
        let winMax = null;
        const verified = [];

        for (let a = lo; a <= hi + 1e-6; a += step) {
          const normA = normalizeAngle(a);
          const simA = simAngle(normA);
          const res = evaluateRoutePlan(simA.mech, plan.steps, simA.launcherMech);
          if (res.allMatched && res.signature === g.key) {
            if (winMin === null) winMin = a;
            winMax = a;
            verified.push({ ang: a, normA, res });
          }
        }

        let chosen = null;
        if (verified.length > 0) {
          const midA = (winMin + winMax) / 2;
          const midNorm = normalizeAngle(midA);
          const midSim = simAngle(midNorm);
          const midRes = evaluateRoutePlan(midSim.mech, plan.steps, midSim.launcherMech);
          if (midRes.allMatched && midRes.signature === g.key) {
            chosen = { normA: midNorm, res: midRes };
          } else {
            let bestDiff = Infinity;
            for (let k = 0; k < verified.length; k++) {
              const d = Math.abs(verified[k].ang - midA);
              if (d < bestDiff) {
                bestDiff = d;
                chosen = { normA: verified[k].normA, res: verified[k].res };
              }
            }
          }
        } else {
          const fb = g.samples[Math.floor(g.samples.length / 2)];
          chosen = { normA: normalizeAngle(fb.ang), res: fb.planRes };
          winMin = g.startAng;
          winMax = g.endAng;
        }

        const marginDeg = Math.max(0.03, (winMax - winMin) / 2);
        const rObj = chosen.res;
        solved.push({
          planId,
          planIndex: pi,
          planName,
          planTag,
          angleDeg: chosen.normA,
          bounces: rObj.completedBounces,
          wallLabel: rObj.wallLabel,
          flowLabel: rObj.flowLabel,
          lengthPx: rObj.completedLength,
          lengthInWidths: bounds.width > 0 ? rObj.completedLength / bounds.width : 0,
          marginDeg,
          usesIrehan: !!rObj.usesIrehan,
          irehanCount: rObj.irehanCount || 0,
        });
      }

      const routeCmp = (a, b) =>
        (a.bounces - b.bounces) ||
        (a.lengthPx - b.lengthPx) ||
        (b.marginDeg - a.marginDeg);

      const dedupeBucket = (list, cap) => {
        const sorted = list.slice().sort(routeCmp);
        const out = [];
        for (let i = 0; i < sorted.length; i++) {
          const c = sorted[i];
          const dup = out.some((u) => {
            const diff = Math.abs(u.angleDeg - c.angleDeg);
            return Math.min(diff, 360 - diff) < 0.25;
          });
          if (!dup) {
            out.push(c);
            if (out.length >= cap) break;
          }
        }
        return out;
      };

      // V12.1 Separate budgets so Irehan routes never crowd out clean Standard routes (Standard listed first)
      const uniqueStd = dedupeBucket(solved.filter((r) => !r.usesIrehan), maxPerPlan);
      const uniqueIr = dedupeBucket(solved.filter((r) => !!r.usesIrehan), Math.min(10, maxPerPlan));
      byPlan[planId] = uniqueStd.concat(uniqueIr);
    }

    // Build diversified combined lists separately for Standard (non-Irehan) and Irehan categories
    const buildDiversified = (predicate, cap) => {
      const out = [];
      const seen = [];
      const perPlanLists = orderedPlanIds.map((pid) => (byPlan[pid] || []).filter(predicate));
      const pointers = orderedPlanIds.map(() => 0);
      let progressed = true;
      while (out.length < cap && progressed) {
        progressed = false;
        for (let pi = 0; pi < orderedPlanIds.length && out.length < cap; pi++) {
          const list = perPlanLists[pi];
          while (pointers[pi] < list.length) {
            const cand = list[pointers[pi]];
            pointers[pi]++;
            const nearDup = seen.some((u) => {
              const diff = Math.abs(u.angleDeg - cand.angleDeg);
              return Math.min(diff, 360 - diff) < 0.25 && u.flowLabel === cand.flowLabel;
            });
            if (!nearDup) {
              out.push(cand);
              seen.push(cand);
              progressed = true;
              break;
            }
          }
        }
      }
      out.sort(
        (a, b) =>
          (a.bounces - b.bounces) ||
          (a.lengthPx - b.lengthPx) ||
          (b.marginDeg - a.marginDeg)
      );
      return out;
    };

    const combinedStd = buildDiversified((r) => !r.usesIrehan, maxAll);
    const combinedIr = buildDiversified((r) => !!r.usesIrehan, Math.min(10, maxAll));
    const combined = combinedStd.concat(combinedIr);

    return { byPlan, all: combined, standard: combinedStd, irehan: combinedIr };
  }

  /**
   * V7.3 Single-Plan Route Solver (backward-compatible wrapper around `solveRoutePlans`).
   */
  function solveRoutePlan(params) {
    const routePlan = Array.isArray(params.routePlan) ? params.routePlan : [];
    if (routePlan.length === 0) return [];
    const res = solveRoutePlans({
      ...params,
      routePlans: [{ id: 'primary', name: 'Route A', shortLabel: 'A', steps: routePlan }],
      maxPerPlan: params.maxResults || 20,
      maxAll: params.maxResults || 20,
    });
    return res.byPlan.primary || [];
  }

  // V15.1 Slight inter-block gap (5% of block width ≈ 4u between 80u blocks -> 84u center-to-center pitch)
  // Matches in-game Monster Strike tile spacing across multi-block rows while staying inside blocksAreAdjacent (12% tol) for block phasing.
  const BLOCK_EXTEND_GAP_RATIO = 0.05;

  /**
   * V11.2 / V15.1 Compute side-by-side Block tile slots extending from an origin Block
   * in one of the 4 cardinal directions ('up' | 'down' | 'left' | 'right') with a slight 5% inter-block gap.
   * Uses exact square-tile stepping: stepU = (sizePct/100) * 1.05, stepV = stepU * (arenaW/arenaH).
   */
  function computeBlockExtendSlots(origin, dir, steps, arenaAspect, existingObstacles, maxTotal) {
    const aspect = Number.isFinite(arenaAspect) && arenaAspect > 0 ? arenaAspect : 640 / 720;
    const cap = Number.isFinite(maxTotal) && maxTotal > 0 ? Math.floor(maxTotal) : 64;
    if (!origin || !['up', 'down', 'left', 'right'].includes(dir)) {
      const defStepU = 0.125 * (1 + BLOCK_EXTEND_GAP_RATIO);
      return { slots: [], newCount: 0, stepU: defStepU, stepV: defStepU * aspect };
    }
    const sizePct = clamp(Number(origin.sizePct) || 12.5, 6.0, 25.0);
    const stepU = (sizePct / 100) * (1 + BLOCK_EXTEND_GAP_RATIO);
    const stepV = stepU * aspect;
    const du = dir === 'right' ? stepU : dir === 'left' ? -stepU : 0;
    const dv = dir === 'down' ? stepV : dir === 'up' ? -stepV : 0;
    const existing = Array.isArray(existingObstacles) ? existingObstacles : [];
    const count = Math.max(0, Math.min(32, Math.floor(steps || 0)));

    const slots = [];
    let newCount = 0;

    for (let k = 1; k <= count; k++) {
      const nu = origin.u + du * k;
      const nv = origin.v + dv * k;
      if (nu < 0.02 || nu > 0.98 || nv < 0.02 || nv > 0.98) break;

      const occupied = existing.some(
        (b) => b && Math.abs(b.u - nu) < stepU * 0.35 && Math.abs(b.v - nv) < stepV * 0.35
      );

      if (occupied) {
        slots.push({
          u: Number(nu.toFixed(4)),
          v: Number(nv.toFixed(4)),
          sizePct,
          stepIndex: k,
          occupied: true,
        });
      } else {
        if (existing.length + newCount >= cap) break;
        newCount++;
        slots.push({
          u: Number(nu.toFixed(4)),
          v: Number(nv.toFixed(4)),
          sizePct,
          stepIndex: k,
          occupied: false,
        });
      }
    }

    return { slots, newCount, stepU, stepV };
  }

  /**
   * V11.2 Check which of the 4 cardinal directions have room for at least 1 new flush Block
   * immediately adjacent to `origin` (inside arena bounds and not already occupied).
   */
  function getBlockExtendHandleAvailability(origin, arenaAspect, existingObstacles, maxTotal) {
    const dirs = ['up', 'down', 'left', 'right'];
    const out = { up: false, down: false, left: false, right: false };
    if (!origin || origin.kind === 'energy_container') return out;
    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i];
      const res = computeBlockExtendSlots(origin, d, 1, arenaAspect, existingObstacles, maxTotal);
      out[d] = res.newCount > 0;
    }
    return out;
  }

  /**
   * V11.3 Exact segment-vs-expanded-AABB contact test (slab intersection on t in [0, segLen]).
   * Matches Monster Strike's straight-edge square pad contact used by Blocks, ECs & Vision Bases.
   */
  function segmentBoxContact(p1, p2, box, r) {
    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const segLen = Math.hypot(vx, vy);
    const rad = Math.max(0, r || 0);
    const minX = box.x - rad;
    const maxX = box.x + box.width + rad;
    const minY = box.y - rad;
    const maxY = box.y + box.height + rad;

    if (segLen < 1e-6) {
      const inside = p1.x >= minX && p1.x <= maxX && p1.y >= minY && p1.y <= maxY;
      return { hit: inside, entryDist: inside ? 0 : Infinity, point: { x: p1.x, y: p1.y } };
    }

    const ux = vx / segLen;
    const uy = vy / segLen;
    let tMin = 0;
    let tMax = segLen;

    if (Math.abs(ux) < 1e-9) {
      if (p1.x < minX || p1.x > maxX) return { hit: false, entryDist: Infinity, point: null };
    } else {
      let tx1 = (minX - p1.x) / ux;
      let tx2 = (maxX - p1.x) / ux;
      if (tx1 > tx2) {
        const tmp = tx1;
        tx1 = tx2;
        tx2 = tmp;
      }
      tMin = Math.max(tMin, tx1);
      tMax = Math.min(tMax, tx2);
      if (tMin > tMax) return { hit: false, entryDist: Infinity, point: null };
    }

    if (Math.abs(uy) < 1e-9) {
      if (p1.y < minY || p1.y > maxY) return { hit: false, entryDist: Infinity, point: null };
    } else {
      let ty1 = (minY - p1.y) / uy;
      let ty2 = (maxY - p1.y) / uy;
      if (ty1 > ty2) {
        const tmp = ty1;
        ty1 = ty2;
        ty2 = tmp;
      }
      tMin = Math.max(tMin, ty1);
      tMax = Math.min(tMax, ty2);
      if (tMin > tMax) return { hit: false, entryDist: Infinity, point: null };
    }

    const entryDist = clamp(tMin, 0, segLen);
    return {
      hit: true,
      entryDist,
      point: { x: p1.x + ux * entryDist, y: p1.y + uy * entryDist },
    };
  }

  /**
   * V11.3 Vision-Based Cannon (ビジョンベース) Simulator.
   * When the real ally touches any Vision Base pad (`80×80u` square), every OTHER Vision Base
   * immediately launches a Vision ally from its dead centre (`cx, cy`) at the exact travel angle
   * and hit type (Pierce/Reflect) the real ally had upon contact.
   * - Visions keep Pierce/Reflect physics (including stepped enemy/target reflection & 卡點 sandwiching).
   * - Visions DO bounce off Energy Containers and (when Anti-Block is OFF) Blocks.
   * - Visions do NOT interact with map mechanics (Mines, Photons, Panels, Type Panels, PUW, or other Vision Bases).
   */
  function computeVisionTrajectories(params) {
    const trajectory = params && params.trajectory;
    const arena = (params && (params.bounds || params.arena)) || null;
    const visionBases = Array.isArray(params && params.visionBases) ? params.visionBases : [];
    const obsList = Array.isArray(params && params.obstacles) ? params.obstacles : [];
    const antiBlock = !!(params && params.antiBlock);
    const enemyList = Array.isArray(params && params.enemies) ? params.enemies : [];
    const targetList = Array.isArray(params && params.targets) ? params.targets : [];
    const defaultHitRadius = (params && params.defaultHitRadius) || 14;
    const visionMaxBounces = Number.isFinite(params && params.maxBounces)
      ? clamp(Math.floor(params.maxBounces), 0, 12)
      : 5;

    if (!trajectory || !Array.isArray(trajectory.segments) || !arena || visionBases.length === 0) {
      return { triggeredIds: [], firingIds: [], visions: [] };
    }

    const activeObstacles = antiBlock
      ? obsList.filter((o) => o && o.kind === 'energy_container')
      : obsList;
    const ballR = trajectory.ballRadius || 0;
    const triggeredIds = [];
    const triggeredSet = new Set();
    const firingSet = new Set();
    const visions = [];

    for (let s = 0; s < trajectory.segments.length; s++) {
      const seg = trajectory.segments[s];
      if (!seg || !seg.from || !seg.to) continue;
      const segLen = Math.hypot(seg.to.x - seg.from.x, seg.to.y - seg.from.y);
      if (segLen < 1e-4) continue;

      const hitsOnSeg = [];
      for (let i = 0; i < visionBases.length; i++) {
        const vc = visionBases[i];
        if (!vc || triggeredSet.has(vc.id)) continue;
        const chk = segmentBoxContact(seg.from, seg.to, vc, ballR);
        if (chk.hit) {
          hitsOnSeg.push({ vc, entryDist: chk.entryDist, point: chk.point });
        }
      }
      if (hitsOnSeg.length === 0) continue;

      hitsOnSeg.sort((a, b) => a.entryDist - b.entryDist);
      const contactAngleDeg = angleFromPoints(seg.from, seg.to);
      const contactHitType = seg.monsterTypeAtSeg || trajectory.startingHitType || 'pierce';
      const bouncesBeforeTrigger = seg.bounceIndex != null ? seg.bounceIndex : s;

      for (let h = 0; h < hitsOnSeg.length; h++) {
        const { vc, point } = hitsOnSeg[h];
        triggeredSet.add(vc.id);
        triggeredIds.push(vc.id);

        for (let j = 0; j < visionBases.length; j++) {
          const other = visionBases[j];
          if (!other || other.id === vc.id) continue;
          firingSet.add(other.id);

          const vTraj = computeTrajectory({
            bounds: arena,
            start: { x: other.cx, y: other.cy },
            angleDeg: contactAngleDeg,
            maxBounces: visionMaxBounces,
            ballRadius: ballR,
            monsterType: contactHitType,
            obstacles: activeObstacles,
            antiBlock,
            enemies: enemyList,
            targets: targetList,
            typePanels: [], // Visions never interact with map mechanics (Type Panels, Invis Panels, Tele-Tunnels, Photons, Mines, etc.)
            invisPanels: [],
            initialInvisParity: seg.invisParity || 0,
            tunnels: [],
          });

          // Track which Targets and Enemies this vision contacts (visual/flow feedback only; zero resource drain)
          const hitTargetSet = new Set();
          const hitEnemySet = new Set();
          if (vTraj && Array.isArray(vTraj.segments)) {
            for (let vs = 0; vs < vTraj.segments.length; vs++) {
              const vseg = vTraj.segments[vs];
              const isRefSeg = vseg.monsterTypeAtSeg === 'reflect';
              if (!isRefSeg) {
                for (let ti = 0; ti < targetList.length; ti++) {
                  const t = targetList[ti];
                  if (t.defeated) continue;
                  const tR = Math.max(4, Number.isFinite(t.hitRadius) ? t.hitRadius : defaultHitRadius);
                  if (segmentCircleCheck(vseg.from, vseg.to, t.x, t.y, tR).hit) {
                    hitTargetSet.add(ti);
                  }
                }
                for (let ei = 0; ei < enemyList.length; ei++) {
                  const en = enemyList[ei];
                  if (en.defeated) continue;
                  const eR = Math.max(6, Number.isFinite(en.hitRadius) ? en.hitRadius : defaultHitRadius * 1.5);
                  if (segmentCircleCheck(vseg.from, vseg.to, en.x, en.y, eR).hit) {
                    hitEnemySet.add(ei);
                  }
                }
              }
            }
          }
          if (vTraj && Array.isArray(vTraj.bounces)) {
            for (let bi = 0; bi < vTraj.bounces.length; bi++) {
              const b = vTraj.bounces[bi];
              if (b.hitType === 'target' && b.targetId) {
                const ti = targetList.findIndex((t) => t && t.id === b.targetId);
                if (ti >= 0) hitTargetSet.add(ti);
              } else if (b.hitType === 'enemy' && b.enemyId) {
                const ei = enemyList.findIndex((en) => en && en.id === b.enemyId);
                if (ei >= 0) hitEnemySet.add(ei);
              }
            }
          }
          if (vTraj && vTraj.sandwiched && Array.isArray(vTraj.sandwiched.actors)) {
            for (let ai = 0; ai < vTraj.sandwiched.actors.length; ai++) {
              const act = vTraj.sandwiched.actors[ai];
              if (act.kind === 'target') {
                const ti = targetList.findIndex((t) => t && t.id === act.id);
                if (ti >= 0) hitTargetSet.add(ti);
              } else if (act.kind === 'enemy') {
                const ei = enemyList.findIndex((en) => en && en.id === act.id);
                if (ei >= 0) hitEnemySet.add(ei);
              }
            }
          }

          visions.push({
            id: `vis_${vc.id}_to_${other.id}_${s}`,
            sourceId: vc.id,
            sourceLabel: vc.label || 'VC',
            launcherId: other.id,
            launcherLabel: other.label || 'VC',
            angleDeg: contactAngleDeg,
            hitType: contactHitType,
            bouncesBeforeTrigger,
            triggerSegIndex: s,
            triggerPoint: point,
            trajectory: vTraj,
            hitTargetIndices: Array.from(hitTargetSet).sort((a, b) => a - b),
            hitEnemyIndices: Array.from(hitEnemySet).sort((a, b) => a - b),
            sandwiched: (vTraj && vTraj.sandwiched) || null,
          });
        }
      }
    }

    return {
      triggeredIds,
      firingIds: Array.from(firingSet),
      visions,
    };
  }

  /**
   * V13.1 Compute the 180°-flipped Back Aim Ray extending straight behind the ally orb
   * to the opposite arena wall so players can align the tail/backend of the in-game arrow.
   */
  function computeBackAimRay(origin, angleDeg, bounds) {
    if (!origin || !bounds) return null;
    const backAngleDeg = reverseAngle(angleDeg);
    const { dx, dy } = directionFromAngle(backAngleDeg);
    const minX = bounds.x;
    const maxX = bounds.x + bounds.width;
    const minY = bounds.y;
    const maxY = bounds.y + bounds.height;
    let tWall = Infinity;
    let wall = 'none';
    if (dx < -1e-7) {
      const t = (minX - origin.x) / dx;
      if (t >= 0 && t < tWall) { tWall = t; wall = 'left'; }
    } else if (dx > 1e-7) {
      const t = (maxX - origin.x) / dx;
      if (t >= 0 && t < tWall) { tWall = t; wall = 'right'; }
    }
    if (dy < -1e-7) {
      const t = (minY - origin.y) / dy;
      if (t >= 0 && t < tWall) { tWall = t; wall = 'top'; }
    } else if (dy > 1e-7) {
      const t = (maxY - origin.y) / dy;
      if (t >= 0 && t < tWall) { tWall = t; wall = 'bottom'; }
    }
    if (!Number.isFinite(tWall) || tWall <= 0.5) return null;
    return {
      from: { x: origin.x, y: origin.y },
      to: { x: origin.x + dx * tWall, y: origin.y + dy * tWall },
      angleDeg: backAngleDeg,
      dx,
      dy,
      length: tWall,
      wall,
    };
  }

  /**
   * V17.0 Launcher Panel Simulator.
   * Fires an independent launched ally orb from the dead centre of the single `ready` Launcher Panel
   * at `computeLauncherAngle(activeAngleDeg, launcherAngleMode)`.
   * - Obeys Pierce/Reflect physics (incl. stepped enemy/target reflection & 卡點 sandwiching) and its own AB toggle.
   * - DOES pick up & consume Mines (max 4, -1 per hit).
   * - Does NOT consume Energy/Photons, and IGNORES EC charge, Photons, Buff/Debuff/Type/Invis Panels,
   *   Tele-Tunnels, PUW, Detection Lines, and Arena Wall gimmicks (PCW/HCW/SCW).
   */
  function computeLauncherTrajectory(params) {
    const p = params || {};
    const bounds = p.bounds;
    const launcherPanels = Array.isArray(p.launcherPanels) ? p.launcherPanels : [];
    const readyLp = launcherPanels.find((lp) => lp && lp.ready);
    if (!bounds || !readyLp) return null;

    const angleMode = VALID_LAUNCHER_MODES.includes(p.launcherAngleMode) ? p.launcherAngleMode : 'flip180';
    const launchAngleDeg = computeLauncherAngle(p.activeAngleDeg || 0, angleMode);
    const hitType = readyLp.hitType === 'reflect' ? 'reflect' : 'pierce';
    const antiBlock = readyLp.antiBlock !== false;
    const obsList = Array.isArray(p.obstacles) ? p.obstacles : [];
    const enemies = Array.isArray(p.enemies) ? p.enemies : [];
    const targets = Array.isArray(p.targets) ? p.targets : [];
    const minePickups = (Array.isArray(p.pickups) ? p.pickups : []).filter((pk) => pk && pk.kind === 'mine');
    const ballRadius = p.ballRadius || 0;
    const defaultHitRadius = p.defaultHitRadius || Math.max(8, ballRadius);
    const maxBounces = Number.isFinite(p.maxBounces) ? clamp(Math.floor(p.maxBounces), 0, 12) : 5;

    const trajectory = computeTrajectory({
      bounds,
      start: { x: readyLp.cx, y: readyLp.cy },
      angleDeg: launchAngleDeg,
      maxBounces,
      ballRadius,
      monsterType: hitType,
      antiBlock,
      obstacles: obsList,
      enemies,
      targets,
      typePanels: [],
      invisPanels: [],
      tunnels: [],
      ssMode: true,
      wallMode: 'default',
    });

    const mechEval = simulateStageMechanics(
      trajectory,
      targets,
      obsList,
      minePickups,
      defaultHitRadius,
      enemies,
      [],
      [],
      { isLaunchedOrb: true }
    );

    return {
      panelId: readyLp.id,
      panelLabel: readyLp.label || 'LP1',
      cx: readyLp.cx,
      cy: readyLp.cy,
      angleDeg: launchAngleDeg,
      angleMode,
      hitType,
      antiBlock,
      trajectory,
      mechEval,
    };
  }

  MSAssistant.Physics = {
    clamp,
    normalizeAngle,
    degToRad,
    radToDeg,
    angleFromPoints,
    directionFromAngle,
    mirrorHorizontal,
    mirrorVertical,
    reverseAngle,
    computeLauncherAngle,
    computeLauncherTrajectory,
    computeBackAimRay,
    describeAngle,
    rayCircleIntersect,
    rayCircleSolidIntersect,
    computeCircleHybridReflection,
    rayBoxIntersect,
    rayRoundedBoxIntersect,
    segmentCircleCheck,
    segmentBoxContact,
    segmentSegmentIntersect,
    segmentStaircaseCheck,
    buildEnemyStaircaseBoxes,
    getEnemyStaircasePolygon,
    computeSurfaceGapInfo,
    BLOCK_EXTEND_GAP_RATIO,
    computeBlockExtendSlots,
    getBlockExtendHandleAvailability,
    computeVisionTrajectories,
    computeTrajectory,
    checkTrajectoryHitsPointAfter,
    checkTrajectoryHitsPoint,
    evaluateTrajectoryTargets,
    evaluateEnergyTrajectory,
    simulateStageMechanics,
    evaluateRoutePlan,
    solveRoutePlan,
    solveRoutePlans,
    solvePierceRoutes,
    solveMultiTargetPierceRoutes,
  };
})(window);
