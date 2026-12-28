(function (global) {
  'use strict';

  const MSAssistant = (global.MSAssistant = global.MSAssistant || {});

  // V6 Monster Strike official stage geometry (strict 8x9 tile grid of 80x80 units)
  const MS_ARENA_W_UNITS = 640;
  const MS_ARENA_H_UNITS = 720;
  const MS_ARENA_W_TO_H = MS_ARENA_W_UNITS / MS_ARENA_H_UNITS; // 8 / 9 = 0.888888...
  const MS_ARENA_H_TO_W = MS_ARENA_H_UNITS / MS_ARENA_W_UNITS; // 9 / 8 = 1.125

  function clamp(val, min, max) {
    return Math.min(Math.max(val, min), max);
  }

  function rgbToHsv(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const d = max - min;
    let h = 0;
    if (d > 1e-5) {
      if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
      else if (max === gn) h = ((bn - rn) / d + 2) * 60;
      else h = ((rn - gn) / d + 4) * 60;
    }
    const s = max > 1e-5 ? d / max : 0;
    return { h, s, v: max };
  }

  function getLuma(r, g, b) {
    return 0.299 * r + 0.587 * g + 0.114 * b;
  }

  function sampleDrawable(drawable, targetWidth, cropRect) {
    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    if (srcW < 16 || srcH < 16) return null;

    const sx = cropRect ? clamp(Math.floor(cropRect.x), 0, srcW - 1) : 0;
    const sy = cropRect ? clamp(Math.floor(cropRect.y), 0, srcH - 1) : 0;
    const sw = cropRect ? clamp(Math.ceil(cropRect.w), 16, srcW - sx) : srcW;
    const sh = cropRect ? clamp(Math.ceil(cropRect.h), 16, srcH - sy) : srcH;

    const scale = Math.min(1, (targetWidth || 360) / Math.max(1, sw));
    const w = Math.max(32, Math.round(sw * scale));
    const h = Math.max(32, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    return { width: w, height: h, srcW: sw, srcH: sh, fullSrcW: srcW, fullSrcH: srcH, cropX: sx, cropY: sy, data: imgData.data };
  }

  function buildIntegralImage(arr, w, h) {
    const stride = w + 1;
    const sat = new Float64Array(stride * (h + 1));
    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const srcOff = y * w;
      const dstOff = (y + 1) * stride;
      const prevOff = y * stride;
      for (let x = 0; x < w; x++) {
        rowSum += arr[srcOff + x];
        sat[dstOff + x + 1] = sat[prevOff + x + 1] + rowSum;
      }
    }
    return sat;
  }

  function queryBoxMean(sat, w, h, x0, y0, x1, y1) {
    const ax = clamp(x0, 0, w - 1);
    const ay = clamp(y0, 0, h - 1);
    const bx = clamp(x1, ax, w - 1);
    const by = clamp(y1, ay, h - 1);
    const stride = w + 1;
    const sum =
      sat[(by + 1) * stride + (bx + 1)] -
      sat[ay * stride + (bx + 1)] -
      sat[(by + 1) * stride + ax] +
      sat[ay * stride + ax];
    const area = Math.max(1, (bx - ax + 1) * (by - ay + 1));
    return sum / area;
  }

  // =========================================================================
  // STAGE 1: V13 MULTI-DEVICE AUTOMATIC MAP BOUNDARY CALIBRATION
  // Works across iPhone 12 mini, iPhone 16 / Pro, iPad (4:3 / 3:2), Android,
  // and live screen mirrors (VDO.Ninja / QuickTime / LetsView / scrcpy / Discord)
  // =========================================================================

  function detectActiveFrame(data, w, h) {
    const luma = new Float32Array(w * h);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
      luma[i] = getLuma(data[p], data[p + 1], data[p + 2]);
    }

    // Sample reference mirror border colors 3px inward from edges so a 1-2px window border/shadow never spoils trimming
    const samplePt = (cx, cy) => {
      const p = (clamp(cy, 0, h - 1) * w + clamp(cx, 0, w - 1)) * 4;
      return [data[p], data[p + 1], data[p + 2]];
    };
    const leftBg = samplePt(Math.min(w - 1, 3), Math.floor(h * 0.5));
    const rightBg = samplePt(Math.max(0, w - 4), Math.floor(h * 0.5));
    const topBg = samplePt(Math.floor(w * 0.5), Math.min(h - 1, 2));
    const botBg = samplePt(Math.floor(w * 0.5), Math.max(0, h - 3));

    function isNeutralMirrorBg(bg) {
      return Math.max(bg[0], bg[1], bg[2]) - Math.min(bg[0], bg[1], bg[2]) <= 18;
    }

    function rowIsUniformBar(y, bg) {
      let sum = 0, sumSq = 0, bgMatch = 0;
      const offset = y * w;
      for (let x = 0; x < w; x++) {
        const v = luma[offset + x];
        sum += v;
        sumSq += v * v;
        const p = (offset + x) * 4;
        if (Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]) < 38) {
          bgMatch++;
        }
      }
      const mean = sum / w;
      const variance = Math.max(0, sumSq / w - mean * mean);
      return (mean < 22 && variance < 85) || (isNeutralMirrorBg(bg) && bgMatch / w > 0.90 && variance < 115);
    }

    function colIsUniformBar(x, yStart, yEnd, bg) {
      let sum = 0, sumSq = 0, bgMatch = 0;
      const count = Math.max(1, yEnd - yStart + 1);
      for (let y = yStart; y <= yEnd; y++) {
        const v = luma[y * w + x];
        sum += v;
        sumSq += v * v;
        const p = (y * w + x) * 4;
        if (Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]) < 38) {
          bgMatch++;
        }
      }
      const mean = sum / count;
      const variance = Math.max(0, sumSq / count - mean * mean);
      return (mean < 22 && variance < 85) || (isNeutralMirrorBg(bg) && bgMatch / count > 0.88 && variance < 120);
    }

    // 1. Trim top & bottom uniform letterboxes / mirror window margins (up to 25% each)
    let top = 0;
    const maxTrimY = Math.floor(h * 0.25);
    while (top < maxTrimY && rowIsUniformBar(top, topBg)) top++;

    let bottom = h - 1;
    while (bottom > h - 1 - maxTrimY && rowIsUniformBar(bottom, botBg)) bottom--;

    // 2. Trim left & right pillarboxes strictly using the MIDDLE gameplay vertical band (18%..82%)
    //    so a top Chrome toolbar / window titlebar or bottom Windows/macOS taskbar NEVER blocks pillarbox trimming!
    const bandH = Math.max(16, bottom - top + 1);
    const yMid0 = top + Math.round(bandH * 0.18);
    const yMid1 = bottom - Math.round(bandH * 0.18);
    const maxTrimX = Math.floor(w * 0.45);

    let left = 0;
    // Skip up to 3px outer window border/shadow if col 3 is a clean pillarbox
    if (left + 3 < maxTrimX && !colIsUniformBar(0, yMid0, yMid1, leftBg) && colIsUniformBar(3, yMid0, yMid1, leftBg)) {
      left = 3;
    }
    while (left < maxTrimX && colIsUniformBar(left, yMid0, yMid1, leftBg)) left++;

    let right = w - 1;
    if (right - 3 > w - 1 - maxTrimX && !colIsUniformBar(w - 1, yMid0, yMid1, rightBg) && colIsUniformBar(w - 4, yMid0, yMid1, rightBg)) {
      right = w - 4;
    }
    while (right > w - 1 - maxTrimX && colIsUniformBar(right, yMid0, yMid1, rightBg)) right--;

    // 3. Fallback for wide mirrors with small floating UI icons in the pillarboxes (e.g., VDO.Ninja mute/fullscreen buttons):
    //    Locate the single contiguous active column island in [yMid0..yMid1] surrounded by uniform neutral mirror margins.
    const curW = right - left + 1;
    if (curW / Math.max(1, bandH) > 0.72 && isNeutralMirrorBg(leftBg) && isNeutralMirrorBg(rightBg)) {
      const bgDiff = Math.abs(leftBg[0] - rightBg[0]) + Math.abs(leftBg[1] - rightBg[1]) + Math.abs(leftBg[2] - rightBg[2]);
      if (bgDiff < 48) {
        const refBg = [
          (leftBg[0] + rightBg[0]) * 0.5,
          (leftBg[1] + rightBg[1]) * 0.5,
          (leftBg[2] + rightBg[2]) * 0.5,
        ];
        const colActive = new Uint8Array(w);
        for (let x = left; x <= right; x++) {
          if (!colIsUniformBar(x, yMid0, yMid1, refBg)) colActive[x] = 1;
        }
        // Bridge tiny 3px dark gaps inside the game screen & find the widest active horizontal island
        let bestL = -1, bestR = -1, bestSpan = 0;
        let runL = -1, gap = 0;
        for (let x = left; x <= right; x++) {
          if (colActive[x]) {
            if (runL < 0) runL = x;
            gap = 0;
            const span = x - runL + 1;
            if (span > bestSpan) {
              bestSpan = span;
              bestL = runL;
              bestR = x;
            }
          } else if (runL >= 0) {
            gap++;
            if (gap > 5) {
              runL = -1;
              gap = 0;
            }
          }
        }
        const minIslandW = Math.max(24, Math.round(bandH * 0.26));
        if (bestSpan >= minIslandW && bestSpan < curW * 0.85) {
          left = bestL;
          right = bestR;
        }
      }
    }

    if (right - left < w * 0.14 || bottom - top < h * 0.35) {
      return { left: 0, top: 0, right: w - 1, bottom: h - 1, luma };
    }
    return { left, top, right, bottom, luma };
  }

  /**
   * V15.2 Pinpoint Golden Bottom HUD & Team HP Bar detector.
   * Uses viewport height (fh) instead of full desktop width (fw) for span thresholds,
   * rejects fiery red-orange bottom Damage Walls, and stops strictly at the crisp dark
   * separator line right above the Golden Bottom HUD so colored bottom walls/gimmicks
   * never pull the calibrated bottom wall upward into the battlefield.
   */
  function locateMonsterStrikeHudSpan(data, w, h, frame) {
    const fw = frame.right - frame.left + 1;
    const fh = frame.bottom - frame.top + 1;
    const yScanStart = Math.round(frame.top + fh * 0.45);
    const yScanEnd = Math.min(frame.bottom, Math.round(frame.top + fh * 0.96));

    // Phone/tablet gameplay width is ALWAYS ~0.35..0.85 * fh regardless of how wide pillarboxes are!
    // Use min(fw * 0.42, fh * 0.20) so single ally portraits on portrait 9:16 screens never spoof a full-width Golden HUD,
    // while 16:9 / 21:9 mirrored phones (~24% of monitor width) still clear the threshold cleanly.
    const minSpanPx = Math.max(24, Math.round(Math.min(fw * 0.42, fh * 0.20)));
    const maxGapPx = Math.max(5, Math.round(Math.min(fw, fh) * 0.085));

    const rowGoldScore = new Float32Array(h);
    const rowGoldSpan = new Array(h);
    let bestGoldRow = -1;
    let bestRowScore = 0;

    for (let y = yScanStart; y <= yScanEnd; y++) {
      let runStart = -1;
      let runGold = 0;
      let runGoldOnly = 0;
      let runHpGreen = 0;
      let bestStart = -1;
      let bestEnd = -1;
      let bestLen = 0;
      let bestRunGold = 0;
      let bestGoldOnly = 0;
      let bestHpGreen = 0;
      let gapAllowance = 0;

      for (let x = frame.left; x <= frame.right; x++) {
        const p = (y * w + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        // V15.2: Golden/amber MS bottom HUD OR orange-amber BATTLE footer (reject fiery red-orange DW where g < 0.44*r)
        const isGold = r > 125 && g > 72 && b < 110 && r - b > 55 && g - b > 28 && g >= r * 0.44;
        const isHpGreen = g > 115 && g > b * 1.32 && (g > r * 1.04 || (r > 145 && g > 145 && b < 110));
        if (isGold || isHpGreen) {
          if (runStart < 0) {
            runStart = x;
            runGold = 0;
            runGoldOnly = 0;
            runHpGreen = 0;
          }
          runGold++;
          if (isGold) runGoldOnly++;
          if (isHpGreen) runHpGreen++;
          gapAllowance = 0;
          const curLen = x - runStart + 1;
          if (curLen > bestLen) {
            bestLen = curLen;
            bestStart = runStart;
            bestEnd = x;
            bestRunGold = runGold;
            bestGoldOnly = runGoldOnly;
            bestHpGreen = runHpGreen;
          }
        } else if (runStart >= 0) {
          gapAllowance++;
          if (gapAllowance > maxGapPx) {
            runStart = -1;
            runGold = 0;
            runGoldOnly = 0;
            runHpGreen = 0;
            gapAllowance = 0;
          }
        }
      }

      const spanDensity = bestLen > 0 ? bestRunGold / bestLen : 0;
      if (bestLen >= minSpanPx && spanDensity >= 0.45 && bestRunGold >= Math.max(12, Math.round(minSpanPx * 0.48))) {
        // V15.2: Reject rows dominated by fiery red-orange bottom Damage Walls
        let firePx = 0;
        for (let x = bestStart; x <= bestEnd; x++) {
          const p = (y * w + x) * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          if (r > 180 && g < 115 && b < 65 && r - g > 75) firePx++;
        }
        const fireFrac = firePx / Math.max(1, bestLen);
        if (fireFrac > 0.18) continue;

        // Also extend right edge across the adjacent dark-blue SS/menu box on the right 22% of MS's Bottom HUD
        let extRight = bestEnd;
        const maxBlueExt = Math.round(bestLen * 0.34);
        let blueMiss = 0;
        for (let x = bestEnd + 1; x <= Math.min(frame.right, bestEnd + maxBlueExt); x++) {
          const p = (y * w + x) * 4;
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const isHudRight =
            (b > 65 && b > r * 1.15 && b - r > 18) || // dark blue SS box / blue menu button / cyan ! button
            (r > 125 && g > 72 && b < 110 && r - b > 55 && g >= r * 0.44); // gold border around buttons
          if (isHudRight) {
            extRight = x;
            blueMiss = 0;
          } else {
            blueMiss++;
            if (blueMiss > Math.max(4, Math.round(maxGapPx * 0.55))) break;
          }
        }
        const totalLen = extRight - bestStart + 1;
        const goldOnlyFrac = bestGoldOnly / Math.max(1, bestLen);
        const hpGreenFrac = bestHpGreen / Math.max(1, bestLen);
        const sc = bestGoldOnly * 1.25 + bestRunGold * 0.25 + totalLen * 0.45 + spanDensity * 35;
        rowGoldScore[y] = sc;
        rowGoldSpan[y] = {
          left: bestStart,
          right: extRight,
          len: totalLen,
          goldPx: bestRunGold,
          goldOnlyPx: bestGoldOnly,
          hpGreenPx: bestHpGreen,
          goldOnlyFrac,
          hpGreenFrac,
          fireFrac,
        };
        // Seed bestGoldRow strictly from genuinely golden HUD rows (never pure-green Wood stages or fire DWs)
        if (goldOnlyFrac >= 0.30 && fireFrac < 0.08 && sc > bestRowScore) {
          bestRowScore = sc;
          bestGoldRow = y;
        }
      }
    }

    if (bestGoldRow < 0) return null;

    const seedSp = rowGoldSpan[bestGoldRow];
    const roughL = seedSp.left;
    const roughR = seedSp.right;
    const roughW = Math.max(24, roughR - roughL + 1);
    const maxPortraitSkip = Math.max(6, Math.round(Math.min(fh * 0.14, roughW * 0.32)));

    function isDarkSeparatorRow(y, x0, x1) {
      if (y < frame.top || y > frame.bottom) return false;
      let darkPx = 0, lumaSum = 0, cnt = 0;
      for (let x = x0; x <= x1; x++) {
        const p = (y * w + x) * 4;
        const lum = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        lumaSum += lum;
        if (lum < 52) darkPx++;
        cnt++;
      }
      return cnt > 0 && (darkPx / cnt >= 0.60 || lumaSum / cnt < 44);
    }

    // 1. Walk DOWN first to establish hudBottom so we know whether bestGoldRow is already on the upper HP Header Band
    let hudBottom = bestGoldRow;
    let missRows = 0;
    for (let y = bestGoldRow; y <= yScanEnd; y++) {
      const sp = rowGoldSpan[y];
      const aligned = sp && (Math.min(sp.right, roughR) - Math.max(sp.left, roughL) + 1) >= Math.min(sp.len, roughW) * 0.52;
      if (aligned) {
        hudBottom = y;
        missRows = 0;
      } else {
        missRows++;
        if (missRows > maxPortraitSkip) break;
      }
    }

    // Check if there is a green/yellow-green Team HP bar right below bestGoldRow (confirms seed is already on top Golden strip)
    let hasHpBelowSeed = false;
    const hpProbeEnd = Math.min(yScanEnd, bestGoldRow + Math.max(6, Math.round(roughW * 0.085)));
    for (let yb = bestGoldRow + 1; yb <= hpProbeEnd; yb++) {
      const spb = rowGoldSpan[yb];
      if (spb && spb.hpGreenFrac >= 0.22) {
        hasHpBelowSeed = true;
        break;
      }
    }

    // 2. Walk UP from bestGoldRow to find the EXACT top edge of the Golden Bottom HUD,
    // bridging the 4-ally portrait cards AT MOST ONCE and stopping dead at the crisp dark separator line above the HUD!
    let hudTop = bestGoldRow;
    let sawPortraitBridge = false;
    let sawHpGreen = seedSp.hpGreenFrac >= 0.22 || hasHpBelowSeed;
    let sawTopGoldHeader =
      seedSp.goldOnlyFrac >= 0.42 &&
      seedSp.fireFrac < 0.05 &&
      (hasHpBelowSeed || hudBottom - bestGoldRow >= roughW * 0.22);
    missRows = 0;
    let gapHadDarkSep = false;

    for (let y = bestGoldRow; y >= yScanStart; y--) {
      const rawSp = rowGoldSpan[y];
      const aligned =
        rawSp &&
        (Math.min(rawSp.right, roughR) - Math.max(rawSp.left, roughL) + 1) >= Math.min(rawSp.len, roughW) * 0.52;
      // Reject pure-green arena shrubs/DWs once we are on the top Golden header or past a dark separator
      const sp = aligned && !(rawSp.goldOnlyFrac < 0.12 && (sawTopGoldHeader || gapHadDarkSep)) ? rawSp : null;

      if (sp) {
        if (missRows > 0) {
          // Never jump across ANY gap above the top Golden HUD header strip into a bottom DW or gimmick!
          if (sawTopGoldHeader) break;
          // Across a dark separator row: ONLY allow bridging the thin HP-bar top rim directly up to the pure Golden top strip
          if (gapHadDarkSep) {
            const isThinHpRim =
              missRows <= Math.max(4, Math.round(roughW * 0.028)) &&
              sawHpGreen &&
              sp.goldOnlyFrac >= 0.42 &&
              sp.fireFrac < 0.05;
            if (!isThinHpRim) break;
          }
          // Bridge the 4-ally portrait cards at most ONCE
          if (missRows >= Math.max(4, Math.round(roughW * 0.055))) {
            if (sawPortraitBridge) break;
            sawPortraitBridge = true;
          }
        }
        hudTop = y;
        missRows = 0;
        gapHadDarkSep = false;
        if (sp.hpGreenFrac >= 0.22) sawHpGreen = true;
        if (
          sp.goldOnlyFrac >= 0.42 &&
          sp.fireFrac < 0.05 &&
          (sawHpGreen || sawPortraitBridge || hudBottom - y >= roughW * 0.22)
        ) {
          sawTopGoldHeader = true;
        }
      } else {
        missRows++;
        if (isDarkSeparatorRow(y, roughL, roughR)) {
          gapHadDarkSep = true;
          if (sawTopGoldHeader) break;
        }
        if (sawTopGoldHeader && missRows >= 2) break;
        if (missRows > maxPortraitSkip) break;
      }
    }

    // Robust horizontal bounds across all detected HUD rows
    const lefts = [];
    const rights = [];
    for (let y = hudTop; y <= hudBottom; y++) {
      const sp = rowGoldSpan[y];
      if (sp) {
        lefts.push(sp.left);
        rights.push(sp.right);
      }
    }
    if (lefts.length < 2) return null;
    lefts.sort((a, b) => a - b);
    rights.sort((a, b) => a - b);
    const hudLeft = lefts[Math.floor(lefts.length * 0.2)];
    const hudRight = rights[Math.min(rights.length - 1, Math.floor(rights.length * 0.85))];
    const hudWidth = hudRight - hudLeft + 1;
    if (hudWidth < minSpanPx) return null;

    return {
      hudLeft,
      hudRight,
      hudWidth,
      hudTop,
      hudBottom,
    };
  }

  function detectArenaBounds(drawable) {
    const fullW = drawable && (drawable.naturalWidth || drawable.videoWidth || drawable.width || 0);
    const fullH = drawable && (drawable.naturalHeight || drawable.videoHeight || drawable.height || 0);
    if (fullW < 16 || fullH < 16) {
      return {
        arenaNorm: { left: 0.0, top: 0.14, right: 1.0, bottom: 0.70 },
        confidence: 0,
        method: 'fallback',
      };
    }

    // PASS 1: Coarse multi-device viewport discovery (high enough res for 16:9 VDO.Ninja / 4:3 iPad / 19.5:9 iPhone!)
    const coarseTargetW = fullW > fullH ? 640 : 360;
    const coarse = sampleDrawable(drawable, coarseTargetW, null);
    if (!coarse) {
      return {
        arenaNorm: { left: 0.0, top: 0.14, right: 1.0, bottom: 0.70 },
        confidence: 0,
        method: 'fallback',
      };
    }

    const coarseScaleX = coarse.srcW / coarse.width;
    const coarseScaleY = coarse.srcH / coarse.height;
    const coarseFrame = detectActiveFrame(coarse.data, coarse.width, coarse.height);

    // Check if the trimmed frame is STILL wide (e.g., iPad 4:3/landscape, decorative sidebars, or browser UI chrome)
    let cropX = coarseFrame.left * coarseScaleX;
    let cropY = coarseFrame.top * coarseScaleY;
    let cropW = (coarseFrame.right - coarseFrame.left + 1) * coarseScaleX;
    let cropH = (coarseFrame.bottom - coarseFrame.top + 1) * coarseScaleY;
    const coarseAspect = cropW / Math.max(1, cropH);

    const coarseHud = locateMonsterStrikeHudSpan(coarse.data, coarse.width, coarse.height, coarseFrame);
    if (coarseHud && coarseAspect > 0.68) {
      // Narrow horizontally to the Monster Strike game column centered on the Golden Bottom HUD (critical for iPad & wide mirrors with browser chrome!)
      const hudLeftSrc = coarseHud.hudLeft * coarseScaleX;
      const hudRightSrc = (coarseHud.hudRight + 1) * coarseScaleX;
      const hudWSrc = hudRightSrc - hudLeftSrc;
      const expectedArenaH = hudWSrc * MS_ARENA_H_TO_W;
      if (hudWSrc >= Math.min(fullW * 0.14, cropH * 0.24) && expectedArenaH <= cropH * 1.05) {
        const padX = hudWSrc * 0.03;
        const newLeft = clamp(hudLeftSrc - padX, cropX, cropX + cropW - 16);
        const newRight = clamp(hudRightSrc + padX, newLeft + 16, cropX + cropW);
        cropX = newLeft;
        cropW = newRight - newLeft;
      }
    }

    // PASS 2: Crisp high-resolution re-sample strictly inside the isolated Monster Strike game viewport!
    const sample = sampleDrawable(drawable, 360, { x: cropX, y: cropY, w: cropW, h: cropH });
    if (!sample) {
      return {
        arenaNorm: { left: 0.0, top: 0.14, right: 1.0, bottom: 0.70 },
        confidence: 0,
        method: 'fallback',
      };
    }

    const { width: w, height: h, srcW, srcH, data } = sample;
    const scaleX = srcW / w;
    const scaleY = srcH / h;
    const frame = detectActiveFrame(data, w, h);
    const { luma } = frame;

    const fw = frame.right - frame.left + 1;
    const fh = frame.bottom - frame.top + 1;
    const frameRatio = (fw * scaleX) / Math.max(1, fh * scaleY);

    // Fine-resolution Golden Bottom HUD & Team HP bar anchors
    const fineHud = locateMonsterStrikeHudSpan(data, w, h, frame);

    const rowScore = new Float32Array(h);
    const xSampleStart = Math.round(frame.left + fw * 0.06);
    const xSampleEnd = Math.round(frame.right - fw * 0.06);
    const spanX = Math.max(1, xSampleEnd - xSampleStart + 1);

    for (let y = frame.top + 2; y <= frame.bottom - 2; y++) {
      let strongCols = 0, gradSum = 0, colorJumpSum = 0;
      for (let x = xSampleStart; x <= xSampleEnd; x++) {
        const idxUp = ((y - 1) * w + x) * 4;
        const idxDn = ((y + 1) * w + x) * 4;
        const dyLuma = Math.abs(luma[(y + 1) * w + x] - luma[(y - 1) * w + x]);
        const dyColor =
          (Math.abs(data[idxDn] - data[idxUp]) +
            Math.abs(data[idxDn + 1] - data[idxUp + 1]) +
            Math.abs(data[idxDn + 2] - data[idxUp + 2])) / 3;
        const dxMid = x > xSampleStart ? Math.abs(luma[y * w + x] - luma[y * w + x - 1]) : 0;
        const edgeStrength = Math.max(dyLuma, dyColor);
        if (edgeStrength > 16) strongCols++;
        gradSum += edgeStrength;
        colorJumpSum += Math.max(0, edgeStrength - dxMid * 0.45);
      }
      rowScore[y] = (strongCols / spanX) * 55 + (gradSum / spanX) * 0.65 + (colorJumpSum / spanX) * 0.85;
    }

    let topHpRow = -1;
    let bestTopGreen = 0;
    for (let y = frame.top; y <= Math.min(frame.bottom, Math.round(frame.top + fh * 0.28)); y++) {
      let curRun = 0, maxRun = 0, gapAllow = 0;
      for (let x = frame.left; x <= frame.right; x++) {
        const p = (y * w + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const isGreenOrYellowHp =
          (g > 125 && g > r * 1.22 && g > b * 1.25) ||
          (r > 145 && g > 140 && b < 105 && g > b * 1.45);
        if (isGreenOrYellowHp) {
          curRun++;
          gapAllow = 0;
          if (curRun > maxRun) maxRun = curRun;
        } else if (curRun > 0) {
          gapAllow++;
          if (gapAllow > 3) {
            curRun = 0;
            gapAllow = 0;
          }
        }
      }
      const frac = maxRun / fw;
      if (frac > 0.18 && frac > bestTopGreen) {
        bestTopGreen = frac;
        topHpRow = y;
      }
    }

    // 1. Detect symmetric side walls (left & right), ignoring high-saturation Damage Walls inside the arena
    const colScore = new Float32Array(w);
    const yColStart = Math.round(frame.top + fh * 0.20);
    const yColEnd = Math.round(frame.top + fh * 0.66);
    const spanY = Math.max(1, yColEnd - yColStart + 1);

    for (let x = frame.left + 1; x <= frame.right - 1; x++) {
      let strongRows = 0, gradSum = 0;
      for (let y = yColStart; y <= yColEnd; y++) {
        const idxL = (y * w + Math.max(0, x - 1)) * 4;
        const idxR = (y * w + Math.min(w - 1, x + 1)) * 4;
        const dxLuma = Math.abs(luma[y * w + Math.min(w - 1, x + 1)] - luma[y * w + Math.max(0, x - 1)]);
        const dxColor =
          (Math.abs(data[idxR] - data[idxL]) +
            Math.abs(data[idxR + 1] - data[idxL + 1]) +
            Math.abs(data[idxR + 2] - data[idxL + 2])) / 3;
        const edge = Math.max(dxLuma, dxColor);
        if (edge > 16) strongRows++;
        gradSum += edge;
      }
      colScore[x] = (strongRows / spanY) * 55 + (gradSum / spanY) * 1.1;
    }

    function meanStripChroma(x0, x1) {
      let chromaSum = 0, cnt = 0;
      for (let y = yColStart; y <= yColEnd; y += 3) {
        for (let x = x0; x <= x1; x++) {
          const p = (y * w + x) * 4;
          const mx = Math.max(data[p], data[p + 1], data[p + 2]);
          const mn = Math.min(data[p], data[p + 1], data[p + 2]);
          chromaSum += mx - mn;
          cnt++;
        }
      }
      return cnt > 0 ? chromaSum / cnt : 0;
    }

    // Only let fineHud narrow baseLeft/baseRight if the frame is STILL wide (never chop an already-isolated portrait phone column!)
    let baseLeft = frame.left;
    let baseRight = frame.right;
    if (frameRatio > 0.68 && fineHud && fineHud.hudWidth < fw * 0.94 && fineHud.hudWidth > fw * 0.32) {
      baseLeft = fineHud.hudLeft;
      baseRight = fineHud.hudRight;
    }

    const maxWallInset = Math.round((baseRight - baseLeft + 1) * 0.055);
    let bestLeft = baseLeft;
    let bestRight = baseRight;
    let bestSideScore = 54;

    for (let inset = 1; inset <= maxWallInset; inset++) {
      const lx = baseLeft + inset;
      const rx = baseRight - inset;
      if (rx - lx < 24) break;
      const minSide = Math.min(colScore[lx], colScore[rx]);
      const avgSide = (colScore[lx] + colScore[rx]) / 2;
      const symScore = avgSide * 0.6 + minSide * 0.4;
      if (minSide > 44 && symScore > bestSideScore) {
        // Real outer metallic/slate bezels have low RGB chroma (<55); vivid Damage Walls have high chroma (>120)
        const leftBezelChroma = meanStripChroma(baseLeft, lx - 1);
        const rightBezelChroma = meanStripChroma(rx + 1, baseRight);
        if (leftBezelChroma < 55 && rightBezelChroma < 55) {
          bestSideScore = symScore;
          bestLeft = lx;
          bestRight = rx;
        }
      }
    }

    const arenaWSample = Math.max(24, bestRight - bestLeft + 1);

    // V15.2: Detect the contiguous green/yellow-green Team HP bar strictly inside [bestLeft..bestRight]
    // (and anchored inside the top of fineHud when present so green Wood stages/DWs can NEVER spoof the HP bar!)
    let bottomTeamHpRow = -1;
    let bottomTeamHpTop = -1;
    let bestBotGreen = 0;
    const hpScanStart = fineHud
      ? Math.max(frame.top, fineHud.hudTop)
      : Math.round(frame.top + fh * 0.50);
    const hpScanEnd = fineHud
      ? Math.min(frame.bottom, Math.round(fineHud.hudTop + Math.max(18, arenaWSample * 0.13)))
      : Math.min(frame.bottom, Math.round(frame.top + fh * 0.86));
    const hpRowFrac = new Float32Array(h);

    for (let y = hpScanStart; y <= hpScanEnd; y++) {
      let curRun = 0;
      let maxRun = 0;
      let gapAllow = 0;
      for (let x = bestLeft; x <= bestRight; x++) {
        const p = (y * w + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        // Green or yellow-green Team HP bar
        if (g > 115 && g > b * 1.35 && (g > r * 1.05 || (r > 150 && g > 150 && b < 110))) {
          curRun++;
          gapAllow = 0;
          if (curRun > maxRun) maxRun = curRun;
        } else if (curRun > 0) {
          gapAllow++;
          // Allow tiny HP digit text overlay gaps (up to 4px) inside the contiguous HP bar
          if (gapAllow > 4) {
            curRun = 0;
            gapAllow = 0;
          }
        }
      }
      const frac = maxRun / arenaWSample;
      hpRowFrac[y] = frac;
      if (frac > 0.24 && frac > bestBotGreen) {
        bestBotGreen = frac;
        bottomTeamHpRow = y;
      }
    }
    if (bottomTeamHpRow >= 0) {
      // Walk up to the exact topmost row of the contiguous Team HP bar
      bottomTeamHpTop = bottomTeamHpRow;
      while (bottomTeamHpTop > hpScanStart && hpRowFrac[bottomTeamHpTop - 1] >= 0.18) {
        bottomTeamHpTop--;
      }
    }

    // V15.2 Pinpoint Bottom-Wall Anchor (right above the Golden Bottom HUD / black separator / Ally HP bar)
    // Scale-invariant via arenaWSample so iPhone, iPad, 16:9 mirrors, and colored bottom Damage Walls all lock to the exact same line!
    let exactBottomAnchorY = -1;
    let hudTopClean = fineHud ? fineHud.hudTop : -1;
    // Safety cross-check: if fineHud.hudTop somehow sits suspiciously far above the Team HP bar (>5.8% of arenaW), reject upward bleed
    if (
      hudTopClean >= 0 &&
      bottomTeamHpTop >= 0 &&
      bottomTeamHpTop - hudTopClean > Math.max(5, arenaWSample * 0.058)
    ) {
      hudTopClean = -1;
    }

    if (hudTopClean >= 0) {
      // Locate the crisp dark horizontal separator line sitting directly between the bottom wall and Golden Bottom HUD
      const sepSearchTop = Math.max(frame.top + 2, Math.round(hudTopClean - Math.max(3, arenaWSample * 0.018)));
      let bestSepY = -1;
      let bestSepStrength = 0;
      for (let y = hudTopClean - 1; y >= sepSearchTop; y--) {
        let darkPx = 0, lumaSum = 0, cnt = 0;
        for (let x = bestLeft; x <= bestRight; x++) {
          const lum = luma[y * w + x];
          lumaSum += lum;
          if (lum < 52) darkPx++;
          cnt++;
        }
        const darkFrac = cnt > 0 ? darkPx / cnt : 0;
        const meanLum = cnt > 0 ? lumaSum / cnt : 255;
        if (darkFrac >= 0.55 || meanLum < 45) {
          const sepStrength = darkFrac * 100 + (60 - Math.min(60, meanLum));
          if (sepStrength > bestSepStrength) {
            bestSepStrength = sepStrength;
            bestSepY = y;
          }
        }
      }
      if (bestSepY >= 0) {
        // Sit right on top of the black separator line directly above the Golden HUD & Ally HP bar
        exactBottomAnchorY = bestSepY - 0.5;
      } else {
        exactBottomAnchorY = hudTopClean - Math.max(1, arenaWSample * 0.005);
      }
    } else if (bottomTeamHpTop >= 0) {
      // Fallback if Golden HUD wasn't detected: MS Team HP bar top sits ~2.95% of arenaW below the bottom wall
      exactBottomAnchorY = bottomTeamHpTop - arenaWSample * 0.0295;
    }

    // 2. Enforce strict Monster Strike 640:720 (8:9 W:H / 9:8 H:W) aspect ratio in source pixel space
    let leftSrc = bestLeft * scaleX;
    let rightSrc = (bestRight + 1) * scaleX;
    let arenaWSrc = Math.max(16, rightSrc - leftSrc);
    let exactHSrc = arenaWSrc * MS_ARENA_H_TO_W; // Strictly 9/8 of width (720/640)

    const frameTopSrc = frame.top * scaleY;
    const frameBotSrc = (frame.bottom + 1) * scaleY;
    const frameHSrc = Math.max(16, frameBotSrc - frameTopSrc);

    if (exactHSrc > frameHSrc) {
      exactHSrc = frameHSrc;
      arenaWSrc = exactHSrc * MS_ARENA_W_TO_H;
      const midX = (leftSrc + rightSrc) / 2;
      leftSrc = clamp(midX - arenaWSrc / 2, 0, Math.max(0, srcW - arenaWSrc));
      rightSrc = leftSrc + arenaWSrc;
    }

    const exactHSample = exactHSrc / scaleY;
    const isAlreadyArenaCropped = frameRatio >= 0.78 && frameRatio <= 1.12 && bottomTeamHpRow < 0 && !fineHud;

    // 3. Coupled 9:8 vertical sweep: slide fixed-height window [ty, ty + exactHSample] to lock top & bottom walls together
    function peakRowScore(yFloat) {
      const yc = Math.round(yFloat);
      let m = 0;
      for (let d = -1; d <= 1; d++) {
        const yy = clamp(yc + d, frame.top + 2, frame.bottom - 2);
        if (rowScore[yy] > m) m = rowScore[yy];
      }
      return m;
    }

    const minTopY = frame.top;
    // Allow deeper top inset (up to 38%) for tall modern iPhones (iPhone 16 Dynamic Island / iPhone 12 mini safe area)
    const maxTopY = Math.max(
      minTopY,
      Math.min(frame.bottom - exactHSample, frame.top + fh * (isAlreadyArenaCropped ? 0.16 : 0.38))
    );

    let bestTop = minTopY;
    let bestCoupledScore = -Infinity;
    let bestTopEdge = 0;
    let bestBotEdge = 0;

    if (isAlreadyArenaCropped && maxTopY - minTopY <= 3) {
      bestTop = minTopY;
      bestCoupledScore = 80;
      bestTopEdge = 50;
      bestBotEdge = 50;
    } else {
      const startTy = Math.floor(minTopY);
      const endTy = Math.ceil(maxTopY);
      for (let ty = startTy; ty <= endTy; ty++) {
        const by = ty + exactHSample;
        if (by > frame.bottom + 0.5) continue;

        const topEdge = peakRowScore(ty);
        const botEdge = peakRowScore(by);
        let score = topEdge + botEdge;

        // V15.2 Dominant Pinpoint Bottom-Wall Anchor (right above Golden Bottom HUD / black separator / Ally HP bar)
        // Bright colored Damage Walls or gimmicks along the bottom wall CANNOT outvote this lock!
        if (exactBottomAnchorY >= 0) {
          const err = by - exactBottomAnchorY;
          const absErr = Math.abs(err);
          const sigma = Math.max(1.5, arenaWSample * 0.010);
          score += 320 * Math.exp(-Math.pow(err / sigma, 2));
          const maxDrift = Math.max(3, arenaWSample * 0.020);
          if (absErr > maxDrift) {
            score -= Math.min(360, ((absErr - maxDrift) / Math.max(1, arenaWSample * 0.01)) * 32);
          }
        }

        // Secondary arena-width-relative Team HP bar verification bonus/guard
        if (bottomTeamHpTop >= 0) {
          const hpGap = bottomTeamHpTop - by;
          if (hpGap >= arenaWSample * 0.008 && hpGap <= arenaWSample * 0.055) {
            const targetHpGap = arenaWSample * 0.028;
            const hpSigma = Math.max(2.0, arenaWSample * 0.016);
            score += 65 * Math.exp(-Math.pow((hpGap - targetHpGap) / hpSigma, 2));
          } else if (hpGap < 0) {
            score -= 140;
          }
        }

        // Boss/Top HP bar anchor: top wall sits cleanly BELOW topHpRow
        if (topHpRow >= 0) {
          const topGap = ty - topHpRow;
          if (topGap >= 2 && topGap <= fh * 0.16) {
            score += 28;
          } else if (topGap <= 0) {
            score -= 60;
          }
        }

        // Gentle vertical position prior when no bottom HUD cue is visible
        if (exactBottomAnchorY < 0 && !isAlreadyArenaCropped) {
          const idealTop = frame.top + fh * 0.145;
          const d = (ty - idealTop) / Math.max(1, fh * 0.09);
          score += 14 * Math.exp(-0.5 * d * d);
        }

        if (score > bestCoupledScore) {
          bestCoupledScore = score;
          bestTop = ty;
          bestTopEdge = topEdge;
          bestBotEdge = botEdge;
        }
      }
    }

    const topSrc = clamp(bestTop * scaleY, 0, Math.max(0, srcH - exactHSrc));
    const bottomSrc = topSrc + exactHSrc;

    // Map cropped viewport coordinates back into the FULL original screen / mirror coordinates!
    const absLeft = sample.cropX + leftSrc;
    const absRight = sample.cropX + rightSrc;
    const absTop = sample.cropY + topSrc;
    const absBottom = sample.cropY + bottomSrc;

    const normLeft = clamp(absLeft / fullW, 0, 0.92);
    const normRight = clamp(absRight / fullW, 0.08, 1);
    const normTop = clamp(absTop / fullH, 0, 0.92);
    const normBottom = clamp(absBottom / fullH, 0.08, 1);

    const detectedRatio = ((normRight - normLeft) * fullW) / Math.max(1, (normBottom - normTop) * fullH);
    const ratioQuality = Math.exp(-Math.pow(detectedRatio - MS_ARENA_W_TO_H, 2) / (2 * 0.04 * 0.04));
    const edgeQuality = clamp((bestTopEdge + bestBotEdge) / 115, 0.25, 1);
    const confidence = clamp(0.32 + 0.38 * edgeQuality + 0.30 * ratioQuality, 0.30, 0.99);

    return {
      arenaNorm: {
        left: Number(normLeft.toFixed(5)),
        top: Number(normTop.toFixed(5)),
        right: Number(normRight.toFixed(5)),
        bottom: Number(normBottom.toFixed(5)),
      },
      confidence,
      detectedRatio,
      hasTeamHpCue: bottomTeamHpRow >= 0 || !!fineHud,
      method:
        bottomTeamHpRow >= 0
          ? 'v13-multidevice-640x720-hp'
          : fineHud
            ? 'v13-multidevice-640x720-hud'
            : 'v13-multidevice-640x720-edge',
    };
  }

  // =========================================================================
  // STAGE 2: BOTTOM DECK PORTRAIT SIGNATURES (5-SLOT & 4-SLOT SUPPORT)
  // =========================================================================

  function extractPatchSignature(data, w, h, cx, cy, rad) {
    const hist = new Float32Array(18);
    const hueHist = new Float32Array(12);
    let rSum = 0, gSum = 0, bSum = 0, sSum = 0, count = 0;
    const r2 = rad * rad;
    const x0 = Math.max(0, Math.floor(cx - rad));
    const x1 = Math.min(w - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad));
    const y1 = Math.min(h - 1, Math.ceil(cy + rad));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        const p = (y * w + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const hsv = rgbToHsv(r, g, b);
        if (hsv.s > 0.20 && hsv.v > 0.16) {
          const hBin = Math.min(11, Math.floor(hsv.h / 30));
          hist[hBin] += 1;
          hueHist[hBin] += 1;
        } else {
          hist[hsv.v < 0.33 ? 12 : hsv.v < 0.66 ? 13 : 14] += 1;
        }
        hist[hsv.v < 0.33 ? 15 : hsv.v < 0.66 ? 16 : 17] += 0.5;
        rSum += r; gSum += g; bSum += b; sSum += hsv.s;
        count++;
      }
    }
    if (count === 0) return null;
    let norm = 0;
    for (let i = 0; i < hist.length; i++) norm += hist[i] * hist[i];
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < hist.length; i++) hist[i] /= norm;

    let hNorm = 0;
    for (let i = 0; i < hueHist.length; i++) hNorm += hueHist[i] * hueHist[i];
    hNorm = Math.sqrt(hNorm) || 1;
    for (let i = 0; i < hueHist.length; i++) hueHist[i] /= hNorm;

    return {
      hist,
      hueHist,
      meanR: rSum / count,
      meanG: gSum / count,
      meanB: bSum / count,
      meanSat: sSum / count,
      count,
    };
  }

  function signatureSimilarity(sigA, sigB) {
    if (!sigA || !sigB) return 0;
    let dot = 0;
    for (let i = 0; i < sigA.hist.length; i++) dot += sigA.hist[i] * sigB.hist[i];
    const rgbDist = Math.hypot(sigA.meanR - sigB.meanR, sigA.meanG - sigB.meanG, sigA.meanB - sigB.meanB);
    return dot * 0.72 + Math.max(0, 1 - rgbDist / 160) * 0.28;
  }

  function extractBottomDeckSignatures(drawable, arenaNorm) {
    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    if (srcW < 32 || srcH < 32) return [];

    const deckTop = Math.min(0.95, arenaNorm.bottom + 0.02);
    const deckBot = Math.min(0.99, arenaNorm.bottom + 0.20);
    if (deckBot - deckTop < 0.06) return [];

    const sx = Math.round(arenaNorm.left * srcW);
    const sw = Math.max(32, Math.round((arenaNorm.right - arenaNorm.left) * srcW));
    const sy = Math.round(deckTop * srcH);
    const sh = Math.max(16, Math.round((deckBot - deckTop) * srcH));

    const dw = 200;
    const dh = Math.max(24, Math.round((sh / sw) * dw));
    const c = document.createElement('canvas');
    c.width = dw;
    c.height = dh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, dw, dh);
    const data = ctx.getImageData(0, 0, dw, dh).data;

    let cardStartY = 0;
    for (let y = 0; y < Math.floor(dh * 0.45); y++) {
      let hpCols = 0;
      for (let x = 0; x < dw; x++) {
        const p = (y * dw + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        if (g > 115 && g > b * 1.35 && (g > r * 1.05 || (r > 150 && g > 150 && b < 110))) hpCols++;
      }
      if (hpCols / dw > 0.25) cardStartY = y + 3;
    }

    const cardMidY = cardStartY + Math.min((dh - cardStartY) * 0.42, dw * 0.11);
    const isFiveSlot = cardStartY > 0;
    const slotW = isFiveSlot ? dw * 0.195 : dw / 4;
    const startX = isFiveSlot ? dw * 0.01 : 0;

    const sigs = [];
    for (let i = 0; i < 4; i++) {
      const cx = startX + (i + 0.5) * slotW;
      const rad = Math.min(slotW * 0.34, Math.max(8, (dh - cardStartY) * 0.32));
      const sig = extractPatchSignature(data, dw, dh, cx, cardMidY, rad);
      if (sig && (sig.meanR + sig.meanG + sig.meanB) / 3 > 26) {
        let varSum = 0, cnt = 0;
        for (let y = Math.max(0, Math.floor(cardMidY - rad)); y <= Math.min(dh - 1, Math.ceil(cardMidY + rad)); y += 2) {
          for (let x = Math.max(0, Math.floor(cx - rad)); x <= Math.min(dw - 1, Math.ceil(cx + rad)); x += 2) {
            const p = (y * dw + x) * 4;
            varSum += Math.abs(data[p] - sig.meanR) + Math.abs(data[p + 1] - sig.meanG) + Math.abs(data[p + 2] - sig.meanB);
            cnt++;
          }
        }
        if (cnt > 0 && varSum / cnt > 22) sigs.push({ slot: i + 1, ...sig });
      }
    }
    return sigs;
  }

  // =========================================================================
  // STAGE 3: HIGH-PRECISION HOLLOW & DOUBLE-TRIANGLE WEAK POINT DETECTOR (▷)
  // =========================================================================

  function buildDoubleTriangleTemplates() {
    const size = 23;
    const half = (size - 1) / 2;
    const templates = [];

    function ptSegDist(px, py, ax, ay, bx, by) {
      const vx = bx - ax, vy = by - ay;
      const lenSq = vx * vx + vy * vy || 1;
      const t = clamp(((px - ax) * vx + (py - ay) * vy) / lenSq, 0, 1);
      return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
    }

    function triDist(px, py, radius, rotRad) {
      const pts = [];
      for (let k = 0; k < 3; k++) {
        const a = rotRad + (k * 2 * Math.PI) / 3;
        pts.push([Math.cos(a) * radius, Math.sin(a) * radius]);
      }
      return Math.min(
        ptSegDist(px, py, pts[0][0], pts[0][1], pts[1][0], pts[1][1]),
        ptSegDist(px, py, pts[1][0], pts[1][1], pts[2][0], pts[2][1]),
        ptSegDist(px, py, pts[2][0], pts[2][1], pts[0][0], pts[0][1])
      );
    }

    const modes = [
      { kind: 'hollow', relDeg: 0 },
      { kind: 'double', relDeg: 30 },
      { kind: 'double', relDeg: 60 },
    ];
    for (let baseDeg = 0; baseDeg < 120; baseDeg += 10) {
      for (const mode of modes) {
        const tpl = new Float32Array(size * size);
        const rOuter = 8.4;
        const rInner = 4.9;
        const a1 = (baseDeg * Math.PI) / 180;
        const a2 = ((baseDeg + mode.relDeg) * Math.PI) / 180;

        // Precompute the 3 side midpoints of the outer triangle so we can verify ALL 3 sides are present!
        const sideMids = [];
        for (let k = 0; k < 3; k++) {
          const angMid = a1 + ((k + 0.5) * 2 * Math.PI) / 3;
          // Inradius of equilateral triangle = 0.5 * circumradius
          sideMids.push([Math.cos(angMid) * (rOuter * 0.52), Math.sin(angMid) * (rOuter * 0.52)]);
        }

        let mean = 0;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const px = x - half, py = y - half;
            const d1 = triDist(px, py, rOuter, a1);
            let val;
            if (mode.kind === 'hollow') {
              val = Math.exp(-(d1 * d1) / (2 * 1.55 * 1.55));
            } else {
              const d2 = triDist(px, py, rInner, a2);
              const d = Math.min(d1, d2);
              val = Math.exp(-(d * d) / (2 * 1.15 * 1.15));
            }
            tpl[y * size + x] = val;
            mean += val;
          }
        }
        mean /= tpl.length;
        let norm = 0;
        for (let i = 0; i < tpl.length; i++) { tpl[i] -= mean; norm += tpl[i] * tpl[i]; }
        norm = Math.sqrt(norm) || 1;
        for (let i = 0; i < tpl.length; i++) tpl[i] /= norm;
        templates.push({ data: tpl, sideMids, kind: mode.kind });
      }
    }

    // Anti-templates: circular rings & solid bright discs
    const antiTemplates = [];
    for (const cr of [4.8, 6.8, 8.4]) {
      const ring = new Float32Array(size * size);
      let mean = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const d = Math.abs(Math.hypot(x - half, y - half) - cr);
          const val = Math.exp(-(d * d) / (2 * 1.4 * 1.4));
          ring[y * size + x] = val; mean += val;
        }
      }
      mean /= ring.length;
      let norm = 0;
      for (let i = 0; i < ring.length; i++) { ring[i] -= mean; norm += ring[i] * ring[i]; }
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < ring.length; i++) ring[i] /= norm;
      antiTemplates.push(ring);
    }

    for (const dr of [3.8, 5.4, 7.2]) {
      const disc = new Float32Array(size * size);
      let dMean = 0;
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const val = Math.hypot(x - half, y - half) <= dr ? 1 : 0;
          disc[y * size + x] = val; dMean += val;
        }
      }
      dMean /= disc.length;
      let dNorm = 0;
      for (let i = 0; i < disc.length; i++) { disc[i] -= dMean; dNorm += disc[i] * disc[i]; }
      dNorm = Math.sqrt(dNorm) || 1;
      for (let i = 0; i < disc.length; i++) disc[i] /= dNorm;
      antiTemplates.push(disc);
    }

    return { size, templates, antiTemplates };
  }

  const DOUBLE_TRI_BANK = buildDoubleTriangleTemplates();

  /**
   * Adaptive full-arena rotating double-triangle Weak Point detector (▷).
   * Uses 99.5th-percentile arena luminance so raw screenshots target blazing white (L >= 215)
   * while dimmed screenshots scale smoothly, and verifies ALL 3 sides of the winning triangle!
   */
  function detectWeakPointsFullArena(luma, hsvH, hsvS, hsvV, w, h, gimmickMask, sensitivity, allyMask, hpBars) {
    const totalPx = w * h;
    const lumaSat = buildIntegralImage(luma, w, h);

    // Mask out thin confirmed mob HP bar strips so a bright yellow HP bar sitting 2px below a mob's
    // Weak Point (e.g. bottom-center crystal E1) never bleeds into the 21x21 triangle correlation patch!
    const hpStripMask = new Uint8Array(totalPx);
    if (hpBars && hpBars.length > 0) {
      for (const bar of hpBars) {
        const bx0 = clamp(Math.floor((bar.u - bar.widthFrac * 0.54) * w), 0, w - 1);
        const bx1 = clamp(Math.ceil((bar.u + bar.widthFrac * 0.54) * w), 0, w - 1);
        const by0 = clamp(Math.ceil(bar.vTop * h), 0, h - 1);
        const by1 = clamp(Math.ceil((bar.vCenter + (bar.thicknessFrac || 0.008) * 0.6) * h) + 1, by0, h - 1);
        for (let yy = by0; yy <= by1; yy++) {
          for (let xx = bx0; xx <= bx1; xx++) hpStripMask[yy * w + xx] = 1;
        }
      }
    }

    // Adaptive peak luminance (p99.5 inside arena) so raw screenshots ignore gray-white feathers/mist!
    const histL = new Int32Array(256);
    let cntL = 0;
    for (let y = Math.round(h * 0.06); y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        histL[clamp(Math.round(luma[y * w + x]), 0, 255)]++;
        cntL++;
      }
    }
    let accum = 0, p99L = 245;
    const targetCnt = cntL * 0.995;
    for (let lv = 0; lv < 256; lv++) {
      accum += histL[lv];
      if (accum >= targetCnt) { p99L = lv; break; }
    }
    // On raw screenshots (p99L ~ 254): minWhiteL ~ 214, minGoldL ~ 196; scales cleanly for dimmed frames
    const minWhiteL = Math.max(150, p99L * 0.84);
    const minColorL = Math.max(150, p99L * 0.77);

    const strokeMap = new Float32Array(totalPx);
    const whiteMap = new Float32Array(totalPx);
    const lumiCoreMap = new Float32Array(totalPx);
    const localHalf = Math.max(8, Math.round(w * 0.052));
    const blazingWhiteL = Math.max(216, p99L * 0.88);

    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        if (gimmickMask[i] || allyMask[i] || hpStripMask[i]) continue;
        const V = hsvV[i], S = hsvS[i], L = luma[i];
        if (L < minColorL * 0.89) continue;

        const bgMean = queryBoxMean(lumaSat, w, h, x - localHalf, y - localHalf, x + localHalf, y + localHalf);
        const contrast = L - bgMean;
        const isBlazingWhite = L >= blazingWhiteL && S <= 0.26 && contrast >= 18;
        if (contrast < 28 && !isBlazingWhite) continue;

        const isBrightWhite = (L >= minWhiteL && S <= 0.34) || isBlazingWhite;
        const H = hsvH[i];
        // Real MS Weak Points (▷) are blazing white, vivid orange/lemon-gold (including pure golden-yellow pulse frames
        // at H 36..72, L >= minColorL*0.90), OR bright cyan-blue (weakness down), excluding allyMask!
        const isLemonGoldWP = H >= 36 && H <= 72 && V >= 0.72 && L >= minColorL * 0.90 && S >= 0.34;
        const isGoldWeakPoint = (V >= 0.76 && L >= minColorL && H <= 72) || isLemonGoldWP;
        const isCyanWeakPoint = !allyMask[i] && H >= 182 && H <= 218 && V >= 0.78 && L >= minColorL && S >= 0.30;

        if (isBrightWhite) {
          strokeMap[i] = clamp(contrast / 64, 0.32, 1.0);
          whiteMap[i] = 1;
          lumiCoreMap[i] = 1;
        } else if ((isGoldWeakPoint || isCyanWeakPoint) && (contrast >= 30 || (isLemonGoldWP && contrast >= 28))) {
          strokeMap[i] = clamp(contrast / 78, 0.25, 0.90);
          // Lemon-gold WP phase (H 36..72, high brightness) counts toward luminous core (never orange Puiyo cheeks H < 34!)
          if (isLemonGoldWP && L >= minColorL * 0.92 && V >= 0.76) {
            lumiCoreMap[i] = 1;
          }
        }
      }
    }

    const strokeSat = buildIntegralImage(strokeMap, w, h);
    const whiteSat = buildIntegralImage(whiteMap, w, h);
    const lumiCoreSat = buildIntegralImage(lumiCoreMap, w, h);
    const tSize = DOUBLE_TRI_BANK.size;
    const tHalf = (tSize - 1) / 2;
    const expectedR = clamp(Math.round(w * 0.044), 8, 15);
    // Include compact 0.66x scale for Mob Weak Points (~2.8% circumradius) alongside Boss Weak Points (~4.4%)
    const scales = [
      (expectedR * 0.66) / 8.4,
      (expectedR * 0.82) / 8.4,
      (expectedR * 1.02) / 8.4,
      (expectedR * 1.22) / 8.4,
    ];

    const yMin = Math.max(8, Math.round(h * 0.07));
    const yMax = Math.min(h - 6, Math.round(h * 0.968));
    const xMin = 8;
    const xMax = w - 8;

    const patch = new Float32Array(tSize * tSize);
    const minTriCorr = 0.50 - sensitivity * 0.10; // balanced 0.5 -> 0.45
    const minMargin = 0.105 - sensitivity * 0.03; // balanced 0.5 -> 0.090

    function evaluateAt(cx, cy) {
      let bestTri = -1;
      let bestAnti = -1;
      let bestScale = scales[0];
      let bestAllSidesOk = false;
      let bestPassed = false;
      let bestRank = -Infinity;

      for (let sIdx = 0; sIdx < scales.length; sIdx++) {
        const sc = scales[sIdx];

        // Reject solid bright blobs: use 3x3 inner center box on compact mob WPs (5x5 hits triangle edges!)
        const cBoxR = sc < 1.0 ? 1 : 2;
        const centerAvg = queryBoxMean(strokeSat, w, h, cx - cBoxR, cy - cBoxR, cx + cBoxR, cy + cBoxR);
        const ringAvg = queryBoxMean(strokeSat, w, h, cx - Math.round(sc * 8), cy - Math.round(sc * 8), cx + Math.round(sc * 8), cy + Math.round(sc * 8));
        if (centerAvg > 0.58 && centerAvg > ringAvg * 1.38) continue;

        let pMean = 0, activeCount = 0;
        for (let ty = 0; ty < tSize; ty++) {
          const sy = clamp(Math.round(cy + (ty - tHalf) * sc), 1, h - 2);
          for (let tx = 0; tx < tSize; tx++) {
            const sx = clamp(Math.round(cx + (tx - tHalf) * sc), 1, w - 2);
            const val = strokeMap[sy * w + sx];
            patch[ty * tSize + tx] = val;
            pMean += val;
            if (val > 0.22) activeCount++;
          }
        }
        const fill = activeCount / patch.length;
        if (fill < 0.11 || fill > 0.58) continue;

        pMean /= patch.length;
        let pNorm = 0;
        for (let i = 0; i < patch.length; i++) { patch[i] -= pMean; pNorm += patch[i] * patch[i]; }
        pNorm = Math.sqrt(pNorm);
        if (pNorm < 1e-3) continue;

        let localTri = -1;
        let winTpl = null;
        for (let k = 0; k < DOUBLE_TRI_BANK.templates.length; k++) {
          const tplObj = DOUBLE_TRI_BANK.templates[k];
          const tpl = tplObj.data;
          let dot = 0;
          for (let i = 0; i < patch.length; i++) dot += (patch[i] / pNorm) * tpl[i];
          if (dot > localTri) { localTri = dot; winTpl = tplObj; }
        }

        let localAnti = -1;
        for (let k = 0; k < DOUBLE_TRI_BANK.antiTemplates.length; k++) {
          const atpl = DOUBLE_TRI_BANK.antiTemplates[k];
          let dot = 0;
          for (let i = 0; i < patch.length; i++) dot += (patch[i] / pNorm) * atpl[i];
          if (dot > localAnti) localAnti = dot;
        }

        // Verify ALL 3 sides of the winning triangle have luminous strokes AND a genuinely darker hollow center!
        // (Solid white Speed Shoe wings have avgBorderLuma - centerLuma ≈ 0; real MS ▷ WPs have +60..+110!)
        let allSidesOk = false;
        let hollowDiff = 0;
        let minSideStroke = 0;
        let whitePxCount = 0;
        let lumiCoreCount = 0;
        if (winTpl) {
          let sideHits = 0;
          let sideLumaSum = 0;
          minSideStroke = 9;
          const minSideReq = sc < 0.96 ? 0.13 : 0.20;
          for (const [mx, my] of winTpl.sideMids) {
            const sx = clamp(Math.round(cx + mx * sc), 2, w - 3);
            const sy = clamp(Math.round(cy + my * sc), 2, h - 3);
            const sMean = queryBoxMean(strokeSat, w, h, sx - 2, sy - 2, sx + 2, sy + 2);
            const sLuma = queryBoxMean(lumaSat, w, h, sx - 1, sy - 1, sx + 1, sy + 1);
            sideLumaSum += sLuma;
            if (sMean < minSideStroke) minSideStroke = sMean;
            if (sMean >= minSideReq) sideHits++;
          }
          const avgBorderLuma = sideLumaSum / 3;
          const centerLuma = queryBoxMean(lumaSat, w, h, cx - 1, cy - 1, cx + 1, cy + 1);
          hollowDiff = avgBorderLuma - centerLuma;

          // Every real compact Weak Point (▷) is EITHER in its white-flash phase (>= 22 blazing white px)
          // OR its golden-yellow pulse phase (>= 22 lemon-gold px, >= 28 total), with a deep hollow center (>= +40 luma).
          const wBoxR = Math.max(6, Math.round(sc * 8.5));
          const x0w = clamp(cx - wBoxR, 0, w - 1), y0w = clamp(cy - wBoxR, 0, h - 1);
          const x1w = clamp(cx + wBoxR, x0w, w - 1), y1w = clamp(cy + wBoxR, y0w, h - 1);
          const wBoxArea = (x1w - x0w + 1) * (y1w - y0w + 1);
          whitePxCount = queryBoxMean(whiteSat, w, h, x0w, y0w, x1w, y1w) * wBoxArea;
          lumiCoreCount = queryBoxMean(lumiCoreSat, w, h, x0w, y0w, x1w, y1w) * wBoxArea;
          const goldCoreCount = lumiCoreCount - whitePxCount;

          const minHollowDiff = sc < 0.96 ? 40 : 28;
          const maxCenterAvg = sc < 0.96 ? 0.22 : 0.28;
          const hasLuminousCore =
            sc < 0.96
              ? whitePxCount >= 22 || (goldCoreCount >= 14 && lumiCoreCount >= 22)
              : true;
          const isHollowCenter = centerAvg <= maxCenterAvg && hollowDiff >= minHollowDiff && hasLuminousCore;
          allSidesOk = sideHits === 3 && isHollowCenter;
        }

        if (allSidesOk) {
          const localMargin = localTri - localAnti;
          // High-confidence hollow white/gold-core triangles naturally correlate ~0.44-0.51 with circular ring
          // anti-templates at compact mob scales; allow margin >= 0.062 when hollow contrast & core are strong.
          const effMinMargin =
            localTri >= 0.50 && hollowDiff >= 40 && centerAvg <= 0.16 && minSideStroke >= 0.14 && lumiCoreCount >= 26
              ? Math.min(minMargin, 0.062)
              : minMargin;
          const passed = localTri >= minTriCorr && localMargin >= effMinMargin;
          const rank = localTri * 100 + localMargin * 80;
          if ((passed && !bestPassed) || (passed === bestPassed && rank > bestRank)) {
            bestTri = localTri;
            bestAnti = localAnti;
            bestScale = sc;
            bestAllSidesOk = true;
            bestPassed = passed;
            bestRank = rank;
          }
        }
      }

      return { triCorr: bestTri, antiCorr: bestAnti, margin: bestTri - bestAnti, scale: bestScale, allSidesOk: bestAllSidesOk, passed: bestPassed };
    }

    const rawHits = [];

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const meanStroke = queryBoxMean(strokeSat, w, h, x - expectedR, y - expectedR, x + expectedR, y + expectedR);
        if (meanStroke < 0.065 || meanStroke > 0.56) continue;
        // Fast hollow-center pre-filter: true WP centers are hollow (dark/low-stroke 3x3 core), skipping >90% of candidates
        // while allowing exact 1px stride so compact 7px-radius mob WPs on odd coordinates never fall between grid steps!
        const c3 = queryBoxMean(strokeSat, w, h, x - 1, y - 1, x + 1, y + 1);
        if (c3 > 0.34) continue;

        const ev = evaluateAt(x, y);
        if (ev.allSidesOk && ev.passed) {
          rawHits.push({
            x, y, triCorr: ev.triCorr, margin: ev.margin,
            score: ev.triCorr * 100 + ev.margin * 80,
            radiusPx: ev.scale * 8.4,
          });
        }
      }
    }

    rawHits.sort((a, b) => b.score - a.score);
    const picked = [];
    for (const hit of rawHits) {
      if (picked.length >= 6) break;
      if (picked.some((p) => Math.hypot(p.px - hit.x, p.py - hit.y) < expectedR * 2.3)) continue;

      let bx = hit.x, by = hit.y, bestEv = { triCorr: hit.triCorr, margin: hit.margin, scale: hit.radiusPx / 8.4 };
      let bestScore = hit.score;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = clamp(hit.x + dx, xMin, xMax);
          const ny = clamp(hit.y + dy, yMin, yMax);
          const ev = evaluateAt(nx, ny);
          const sc = ev.triCorr * 100 + ev.margin * 80;
          if (ev.allSidesOk && ev.passed && sc > bestScore) {
            bestScore = sc; bx = nx; by = ny; bestEv = ev;
          }
        }
      }

      if (picked.some((p) => Math.hypot(p.px - bx, p.py - by) < expectedR * 2.2)) continue;

      picked.push({
        id: 'wp_' + (picked.length + 1) + '_' + Math.round((bx / w) * 1000),
        px: bx, py: by,
        u: Number(clamp(bx / w, 0.02, 0.98).toFixed(4)),
        v: Number(clamp(by / h, 0.02, 0.98).toFixed(4)),
        radiusPct: Number(clamp(((bestEv.scale * 8.6) / w) * 100, 2.7, 5.8).toFixed(2)),
        score: bestScore,
        triCorr: bestEv.triCorr,
        auto: true,
      });
    }

    return picked.map(({ px, py, ...rest }) => rest);
  }

  // =========================================================================
  // STAGE 4: HIGH-RES REAL MONSTER STRIKE CAPSULE HP-BAR DETECTOR (w = 400px)
  // =========================================================================

  /**
   * Detects BOTH:
   *  1. Real Monster Strike Metallic Capsule Mob HP Bars:
   *     [White/Silver Bevel Rim] -> [Dark Inner Line] -> [Gold/Yellow/Red/Green Fill (2-5px)] -> [Dark Line] -> [White/Silver Bottom Rim]
   *  2. Classic Flat Dark-Outlined Horizontal Mob HP Bars (solid dark border above & below).
   * Runs at ~400px arena width so 2-4px fills and 1px metallic rims are preserved sharply!
   */
  function detectMobHealthBarsHighRes(drawable, arenaNorm, sensitivity) {
    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    const sx = Math.round(arenaNorm.left * srcW);
    const sy = Math.round(arenaNorm.top * srcH);
    const sw = Math.max(32, Math.round((arenaNorm.right - arenaNorm.left) * srcW));
    const sh = Math.max(32, Math.round((arenaNorm.bottom - arenaNorm.top) * srcH));

    // Keep native resolution up to 540px wide so 2-3px MS mob HP fills and 1px metallic rims are never blurred!
    const w = Math.min(540, sw);
    const h = Math.max(48, Math.round((sh / sw) * w));

    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    const totalPx = w * h;
    const luma = new Float32Array(totalPx);
    const hpFillMask = new Uint8Array(totalPx);
    const hpDarkMask = new Uint8Array(totalPx);
    const silverRimMask = new Uint8Array(totalPx);

    for (let i = 0, p = 0; i < totalPx; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const L = getLuma(r, g, b);
      luma[i] = L;
      const hsv = rgbToHsv(r, g, b);
      const H = hsv.h, S = hsv.s, V = hsv.v;

      // Real MS mob HP fill stored as distinct color codes (1=gold-yellow, 2=red, 3=green) so a round
      // green/blue/red element icon sitting at the left edge of a mob HP bar NEVER merges into a yellow HP bar!
      // Gold fill requires L >= 106 so dark inner capsule bevel grooves (L ~ 84-96) never get absorbed into yTop/yBot!
      const isGoldYellow = H >= 32 && H <= 68 && S >= 0.28 && V >= 0.42 && L >= 106;
      const isRedFill = (H <= 26 || H >= 340) && S >= 0.48 && V >= 0.42;
      const isGreenFill = H >= 72 && H <= 156 && S >= 0.42 && V >= 0.40;
      if (isGoldYellow) {
        hpFillMask[i] = 1;
      } else if (isRedFill) {
        hpFillMask[i] = 2;
      } else if (isGreenFill) {
        hpFillMask[i] = 3;
      } else if (V <= 0.235) {
        hpDarkMask[i] = 1;
      }

      // Metallic silver/white capsule rim (bright, low saturation)
      if (L >= 152 && S <= 0.32) {
        silverRimMask[i] = 1;
      }
    }

    // Real MS mob HP bars are ~5.5%..14% of arena width (wider sub-boss bars up to 24%)
    const minBarW = Math.max(16, Math.round(w * 0.046));
    const maxBarW = Math.round(w * 0.24);
    const marginX = Math.max(4, Math.round(w * 0.012));
    const marginTop = Math.round(h * 0.09); // strictly below Top Boss HP Bar!
    const marginBot = Math.round(h * 0.015);
    const maxThick = Math.max(7, Math.round(h * 0.025));

    const rowRuns = [];

    for (let y = marginTop + 3; y < h - marginBot - 3; y++) {
      let x = marginX;
      while (x < w - marginX) {
        const runColor = hpFillMask[y * w + x];
        if (!runColor) { x++; continue; }
        const startX = x;
        let fillCount = 0, gap = 0, seenDarkTail = false;

        while (x < w - marginX) {
          const i = y * w + x;
          if (hpFillMask[i] === runColor && !seenDarkTail) { fillCount++; gap = 0; }
          else if (hpDarkMask[i] && fillCount >= Math.max(5, minBarW * 0.24)) { seenDarkTail = true; gap = 0; }
          else if (gap < 2 && !seenDarkTail && hpFillMask[i] === 0) { gap++; }
          else break;
          x++;
        }

        const endX = x - 1 - gap;
        const runW = endX - startX + 1;

        if (runW >= minBarW && runW <= maxBarW && fillCount >= Math.max(6, runW * 0.24)) {
          const midX = Math.floor(startX + fillCount * 0.5);
          let yTop = y;
          while (yTop > marginTop && hpFillMask[(yTop - 1) * w + midX] === runColor) yTop--;
          let yBot = y;
          while (yBot < h - marginBot - 1 && hpFillMask[(yBot + 1) * w + midX] === runColor) yBot++;
          const thickness = yBot - yTop + 1;

          if (thickness >= 1 && thickness <= maxThick) {
            let capsuleFramed = 0;
            let classicFramed = 0;
            let flatCols = 0;
            let fillUnif = 0;

            const refIdx = y * w + midX;
            const refR = data[refIdx * 4], refG = data[refIdx * 4 + 1], refB = data[refIdx * 4 + 2];

            for (let cx = startX; cx <= endX; cx++) {
              const lMid = luma[y * w + cx];

              const up1 = Math.max(0, yTop - 1), up2 = Math.max(0, yTop - 2), up3 = Math.max(0, yTop - 3);
              const dn1 = Math.min(h - 1, yBot + 1), dn2 = Math.min(h - 1, yBot + 2), dn3 = Math.min(h - 1, yBot + 3);

              const minLUp = Math.min(luma[up1 * w + cx], luma[up2 * w + cx]);
              const minLDn = Math.min(luma[dn1 * w + cx], luma[dn2 * w + cx]);

              const darkAboveClassic = minLUp < Math.max(66, lMid - 30);
              const darkBelowClassic = minLDn < Math.max(66, lMid - 30);
              if (darkAboveClassic && darkBelowClassic) classicFramed++;

              // Real Monster Strike Slanted Capsule Signature:
              // Dark inner outline above & below fill + Bright Silver/White bevel rim at +-1..3px
              const hasDarkBelow = minLDn < Math.max(115, lMid - 28);
              const hasDarkAbove = minLUp < Math.max(135, lMid - 20);
              const hasSilverBelow = silverRimMask[dn1 * w + cx] || silverRimMask[dn2 * w + cx] || silverRimMask[dn3 * w + cx];
              const hasSilverAbove = silverRimMask[up1 * w + cx] || silverRimMask[up2 * w + cx] || silverRimMask[up3 * w + cx];
              if (hasDarkBelow && hasDarkAbove && (hasSilverBelow || hasSilverAbove)) {
                capsuleFramed++;
              }

              // Flat straight horizontal strip (strict no-leak prevents wall stripes / aura edges from triggering!)
              const hasTop = hpFillMask[yTop * w + cx] || hpDarkMask[yTop * w + cx];
              const hasBot = hpFillMask[yBot * w + cx] || hpDarkMask[yBot * w + cx];
              const noLeakBelow = !hpFillMask[dn1 * w + cx];
              const noLeakAbove = !hpFillMask[up1 * w + cx];
              if (hasTop && hasBot && noLeakBelow && (noLeakAbove || hasDarkAbove)) flatCols++;

              if (hpFillMask[y * w + cx]) {
                const p = (y * w + cx) * 4;
                if (Math.abs(data[p] - refR) + Math.abs(data[p + 1] - refG) + Math.abs(data[p + 2] - refB) < 130) fillUnif++;
              }
            }

            const capRatio = capsuleFramed / runW;
            const clsRatio = classicFramed / runW;
            const flatRatio = flatCols / runW;
            const unifRatio = fillUnif / Math.max(1, fillCount);

            // Real MS mob capsule HP bars are gold-yellow (1) or low-HP red (2) — never green (3, Wood element orbs!).
            const isCapsuleBar = runColor !== 3 && capRatio >= 0.50 - sensitivity * 0.08 && flatRatio >= 0.40 && unifRatio >= 0.60;
            const isClassicBar = thickness >= 2 && clsRatio >= 0.62 - sensitivity * 0.10 && flatRatio >= 0.62 && unifRatio >= 0.68;

            if (isCapsuleBar || isClassicBar) {
              rowRuns.push({
                x1: startX, x2: endX, cx: (startX + endX) / 2,
                y: (yTop + yBot) / 2, yTop, yBot, width: runW, thickness,
                color: runColor,
                isCapsule: isCapsuleBar,
                score: Math.max(capRatio, clsRatio) * 55 + flatRatio * 30 + unifRatio * 15,
              });
            }
          }
        }
      }
    }

    // Merge rows belonging to the same HP bar (same color only so adjacent green element orbs never shift a yellow HP bar!)
    rowRuns.sort((a, b) => a.y - b.y || a.cx - b.cx);
    const bars = [];
    for (const run of rowRuns) {
      let merged = false;
      for (const bar of bars) {
        if (
          bar.color === run.color &&
          Math.abs(run.y - bar.y) <= Math.max(6, bar.thickness + 3) &&
          Math.abs(run.cx - bar.cx) <= Math.max(bar.width, run.width) * 0.5
        ) {
          bar.x1 = Math.min(bar.x1, run.x1);
          bar.x2 = Math.max(bar.x2, run.x2);
          bar.cx = (bar.x1 + bar.x2) / 2;
          bar.width = bar.x2 - bar.x1 + 1;
          bar.yTop = Math.min(bar.yTop, run.yTop);
          bar.yBot = Math.max(bar.yBot, run.yBot);
          bar.y = (bar.yTop + bar.yBot) / 2;
          bar.thickness = bar.yBot - bar.yTop + 1;
          bar.rows += 1;
          bar.isCapsule = bar.isCapsule || run.isCapsule;
          bar.score = Math.max(bar.score, run.score);
          merged = true;
          break;
        }
      }
      if (!merged) bars.push({ ...run, rows: 1 });
    }

    // Return normalized coordinates inside arena [0..1]
    // For partially-depleted capsule bars (narrower than standard ~5.8% width because the dark right trough
    // was clipped), anchor center to x1 + 0.029*w so damaged mobs (like E3) don't shift left!
    return bars
      .filter((b) => b.width / Math.max(1, b.thickness) >= 3.2 && b.width <= maxBarW && (b.rows >= 2 || w < 320))
      .map((b) => {
        const wFrac = b.width / w;
        const adjU = b.isCapsule && wFrac < 0.049 ? clamp(b.x1 / w + 0.029, 0.04, 0.96) : b.cx / w;
        return {
          u: adjU,
          vTop: b.yTop / h,
          vCenter: b.y / h,
          widthFrac: Math.max(wFrac, b.isCapsule ? 0.055 : wFrac),
          thicknessFrac: b.thickness / h,
          isCapsule: b.isCapsule,
          score: b.score,
        };
      });
  }

  // =========================================================================
  // STAGE 5: GIMMICK DETECTORS (WARPS, GREEN/RED MINES, DAMAGE WALLS, PANELS)
  // =========================================================================

  function detectGimmickMasks(data, luma, hsvH, hsvS, hsvV, w, h, topBarCutoff, hpBars) {
    const totalPx = w * h;
    const gimmickMask = new Uint8Array(totalPx);
    const gimmicks = [];
    const queueX = new Int32Array(totalPx);
    const queueY = new Int32Array(totalPx);
    const yStart = Math.max(3, topBarCutoff || 3);

    // A. Purple Swirling Warps (ワープ) — start below top Boss HP bar border so top warps never merge with the purple HUD frame!
    const warpPx = new Uint8Array(totalPx);
    for (let y = yStart; y < h - 3; y++) {
      for (let x = 3; x < w - 3; x++) {
        const i = y * w + x;
        if (hsvH[i] >= 256 && hsvH[i] <= 322 && hsvS[i] >= 0.40 && hsvV[i] >= 0.24) warpPx[i] = 1;
      }
    }
    const visW = new Uint8Array(totalPx);
    for (let y = yStart + 1; y < h - 4; y += 2) {
      for (let x = 4; x < w - 4; x += 2) {
        const si = y * w + x;
        if (!warpPx[si] || visW[si]) continue;
        let head = 0, tail = 0;
        queueX[tail] = x; queueY[tail] = y; tail++;
        visW[si] = 1;
        let cnt = 0, sx = 0, sy = 0, minX = x, maxX = x, minY = y, maxY = y, brightHalo = 0;
        while (head < tail) {
          const cx = queueX[head], cy = queueY[head]; head++;
          const ci = cy * w + cx;
          cnt++; sx += cx; sy += cy;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
          if (hsvV[ci] >= 0.50 && hsvS[ci] >= 0.48) brightHalo++;
          const nbs = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
          for (let n = 0; n < 4; n++) {
            const nx = nbs[n][0], ny = nbs[n][1];
            if (nx < 2 || nx >= w - 2 || ny < yStart || ny >= h - 2) continue;
            const ni = ny * w + nx;
            if (warpPx[ni] && !visW[ni]) { visW[ni] = 1; queueX[tail] = nx; queueY[tail] = ny; tail++; }
          }
        }
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        const rPct = (Math.sqrt(cnt / Math.PI) / w) * 100;
        const aspect = Math.max(bw / bh, bh / bw);
        if (rPct >= 2.8 && rPct <= 7.4 && aspect <= 1.45 && brightHalo >= cnt * 0.20) {
          const cx = sx / cnt, cy = sy / cnt;
          // Real MS Warps have a purple/violet vortex center (even with a bright violet pinhole luma ~135),
          // whereas a hand-drawn purple ring around a white/gold Weak Point has a non-purple center!
          let cLumaSum = 0, cSatSum = 0, cPurpCnt = 0, cCnt = 0;
          for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              const yy = clamp(Math.round(cy + dy), 0, h - 1);
              const xx = clamp(Math.round(cx + dx), 0, w - 1);
              const ci2 = yy * w + xx;
              cLumaSum += luma[ci2];
              cSatSum += hsvS[ci2];
              if (hsvH[ci2] >= 246 && hsvH[ci2] <= 328 && hsvS[ci2] >= 0.22) cPurpCnt++;
              cCnt++;
            }
          }
          if (cCnt > 0 && ((cLumaSum / cCnt > 175 && cSatSum / cCnt < 0.30) || cPurpCnt / cCnt < 0.45)) continue;
          const rPx = Math.min(w * 0.068, Math.max(bw, bh) * 0.54);
          const r2 = (rPx + 2) * (rPx + 2);
          for (let yy = Math.max(0, Math.floor(cy - rPx - 2)); yy <= Math.min(h - 1, Math.ceil(cy + rPx + 2)); yy++) {
            for (let xx = Math.max(0, Math.floor(cx - rPx - 2)); xx <= Math.min(w - 1, Math.ceil(cx + rPx + 2)); xx++) {
              if ((xx - cx) * (xx - cx) + (yy - cy) * (yy - cy) <= r2) gimmickMask[yy * w + xx] = 1;
            }
          }
          gimmicks.push({
            u: Number((cx / w).toFixed(4)),
            v: Number((cy / h).toFixed(4)),
            radiusPct: Number(clamp(rPct * 1.02, 3.8, 6.4).toFixed(2)),
            kind: 'warp',
          });
        }
      }
    }

    // B. Real Monster Strike Green / Yellow-Green Spiked Mines (地雷)
    const greenMinePx = new Uint8Array(totalPx);
    for (let y = 3; y < h - 3; y++) {
      for (let x = 3; x < w - 3; x++) {
        const i = y * w + x;
        if (gimmickMask[i]) continue;
        if (hsvH[i] >= 64 && hsvH[i] <= 136 && hsvS[i] >= 0.38 && hsvV[i] >= 0.28 && hsvV[i] <= 0.85) greenMinePx[i] = 1;
      }
    }
    const visM = new Uint8Array(totalPx);
    for (let y = 4; y < h - 4; y += 2) {
      for (let x = 4; x < w - 4; x += 2) {
        const si = y * w + x;
        if (!greenMinePx[si] || visM[si]) continue;
        let head = 0, tail = 0;
        queueX[tail] = x; queueY[tail] = y; tail++;
        visM[si] = 1;
        let cnt = 0, sx = 0, sy = 0, minX = x, maxX = x, minY = y, maxY = y;
        while (head < tail) {
          const cx = queueX[head], cy = queueY[head]; head++;
          cnt++; sx += cx; sy += cy;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const nx = cx + dx, ny = cy + dy;
              if (nx < 2 || nx >= w - 2 || ny < 2 || ny >= h - 2) continue;
              const ni = ny * w + nx;
              if (greenMinePx[ni] && !visM[ni]) { visM[ni] = 1; queueX[tail] = nx; queueY[tail] = ny; tail++; }
            }
          }
        }
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        const rPct = (Math.sqrt(cnt / Math.PI) / w) * 100;
        const aspect = Math.max(bw / bh, bh / bw);
        if (rPct >= 2.0 && rPct <= 5.8 && aspect <= 1.45 && bw <= w * 0.135 && bh <= w * 0.135) {
          const cx = sx / cnt, cy = sy / cnt;
          const gu = cx / w, gv = cy / h;
          // Never misclassify a Wood-element mob's green element orb / green crystal sprite directly above
          // a confirmed mob HP bar as a Green Mine (otherwise gimmickMask erases that mob's Weak Point!)
          if (
            hpBars &&
            hpBars.some((bar) => Math.abs(gu - bar.u) < 0.075 && gv >= bar.vTop - 0.075 && gv <= bar.vCenter + 0.02)
          ) {
            continue;
          }
          const rPx = Math.min(w * 0.048, Math.max(bw, bh) * 0.54);
          const r2 = (rPx + 1.5) * (rPx + 1.5);
          for (let yy = Math.max(0, Math.floor(cy - rPx - 2)); yy <= Math.min(h - 1, Math.ceil(cy + rPx + 2)); yy++) {
            for (let xx = Math.max(0, Math.floor(cx - rPx - 2)); xx <= Math.min(w - 1, Math.ceil(cx + rPx + 2)); xx++) {
              if ((xx - cx) * (xx - cx) + (yy - cy) * (yy - cy) <= r2) gimmickMask[yy * w + xx] = 1;
            }
          }
          gimmicks.push({
            u: Number((cx / w).toFixed(4)),
            v: Number((cy / h).toFixed(4)),
            radiusPct: Number(clamp(rPct * 1.1, 3.2, 4.4).toFixed(2)),
            kind: 'mine',
          });
        }
      }
    }

    // C. Perimeter Damage Walls / Deceleration Walls
    const stripW = Math.max(3, Math.round(w * 0.032));
    const wallStrips = [
      { x0: 0, x1: stripW, y0: Math.round(h * 0.12), y1: Math.round(h * 0.88), u: 0.02, v: 0.5 },
      { x0: w - stripW, x1: w - 1, y0: Math.round(h * 0.12), y1: Math.round(h * 0.88), u: 0.98, v: 0.5 },
      { x0: Math.round(w * 0.12), x1: Math.round(w * 0.88), y0: 0, y1: stripW, u: 0.5, v: 0.02 },
      { x0: Math.round(w * 0.12), x1: Math.round(w * 0.88), y0: h - stripW, y1: h - 1, u: 0.5, v: 0.98 },
    ];
    for (const ws of wallStrips) {
      let brightSat = 0, tot = 0;
      for (let yy = ws.y0; yy <= ws.y1; yy += 2) {
        for (let xx = ws.x0; xx <= ws.x1; xx++) {
          tot++;
          const ii = yy * w + xx;
          if (hsvS[ii] >= 0.62 && hsvV[ii] >= 0.65) brightSat++;
        }
      }
      if (tot > 0 && brightSat / tot >= 0.42) {
        for (let yy = ws.y0; yy <= ws.y1; yy++) {
          for (let xx = ws.x0; xx <= ws.x1; xx++) gimmickMask[yy * w + xx] = 1;
        }
        gimmicks.push({ u: ws.u, v: ws.v, radiusPct: 3.5, kind: 'damage_wall' });
      }
    }

    return { gimmickMask, gimmicks };
  }

  // Detect player ally rank banners ("1st", "2nd", "3rd", "4th"):
  // Crimson/magenta horizontal text framed by crisp bright white/pale outlines (never pure-black enemy digit outlines).
  // Masks the rank banner + the ally character body & SS/turn badge directly underneath it so allies never
  // interfere with Boss countdown constellations, single-timer orbs/shields, or clone stamping!
  function detectAllyRankBadges(luma, hsvH, hsvS, hsvV, w, h, topBarCutoff) {
    const totalPx = w * h;
    const allyMask = new Uint8Array(totalPx);
    const allyTags = [];
    const px = new Uint8Array(totalPx);

    for (let y = topBarCutoff + 2; y < h - 3; y++) {
      for (let x = 3; x < w - 3; x++) {
        const i = y * w + x;
        const H = hsvH[i], S = hsvS[i], V = hsvV[i];
        // Player rank tags ("1st"/"2nd"/"3rd"/"4th") are crimson/magenta OR green ("3rd") with crisp white outlines
        const isAllyTagColor =
          ((H <= 15 || H >= 302) && S >= 0.36 && V >= 0.36) ||
          (H >= 85 && H <= 148 && S >= 0.40 && V >= 0.38);
        if (!isAllyTagColor) continue;
        const lCur = luma[i];
        const minWhiteL = H >= 85 && H <= 148 ? 168 : 132;
        let hasWhite = false;
        for (let dy = -1; dy <= 1 && !hasWhite; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const ni = (y + dy) * w + (x + dx);
            if (
              (luma[ni] >= minWhiteL && luma[ni] > lCur + 14 && hsvS[ni] <= 0.42) ||
              (luma[ni] >= 158 && luma[ni] > lCur + 22 && hsvS[ni] <= 0.54)
            ) {
              hasWhite = true;
              break;
            }
          }
        }
        if (hasWhite) px[i] = 1;
      }
    }

    const vis = new Uint8Array(totalPx);
    const qx = new Int32Array(totalPx);
    const qy = new Int32Array(totalPx);

    for (let y = topBarCutoff + 2; y < h - 3; y++) {
      for (let x = 2; x < w - 3; x++) {
        const si = y * w + x;
        if (!px[si] || vis[si]) continue;
        let head = 0, tail = 0;
        qx[tail] = x; qy[tail] = y; tail++;
        vis[si] = 1;
        let cnt = 0, sx = 0, sy = 0, minX = x, maxX = x, minY = y, maxY = y, blkHit = 0;

        while (head < tail) {
          const cx = qx[head], cy = qy[head]; head++;
          const ci = cy * w + cx;
          cnt++; sx += cx; sy += cy;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
          if (luma[ci - 1] <= 32 || luma[ci + 1] <= 32 || luma[ci - w] <= 32 || luma[ci + w] <= 32) blkHit++;

          // Horizontal merge (dx -4..4 on same row dy=0, dx -1..1 on dy=+-1) joins "4"+"t"+"h" / "1"+"s"+"t"
          // across letter gaps without jumping diagonally upward into bright fire auras!
          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < topBarCutoff + 1 || ny >= h - 2) continue;
            const dxMax = dy === 0 ? 4 : 1;
            for (let dx = -dxMax; dx <= dxMax; dx++) {
              const nx = cx + dx;
              if (nx < 1 || nx >= w - 2) continue;
              const ni = ny * w + nx;
              if (px[ni] && !vis[ni]) {
                vis[ni] = 1; qx[tail] = nx; qy[tail] = ny; tail++;
              }
            }
          }
        }

        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        // Horizontal rank banner: ~5-18% arena width, ~2-6.5% height, dense text fill (>= 24%), NOT pure-black-outlined digits
        if (cnt >= 18 && bw >= 13 && bw <= 48 && bh >= 5 && bh <= 17 && bw >= bh * 1.30 && cnt / (bw * bh) >= 0.24 && blkHit / cnt < 0.30) {
          // Verify bright white/pale outline along top & bottom edges of the horizontal text banner
          // (supports banners backed by red fire aura or crimson hair where one edge has full white outline + dense text transitions!)
          let topWhite = 0, botWhite = 0;
          const yTop0 = Math.max(0, minY - 2), yTop1 = Math.min(h - 1, minY + 1);
          const yBot0 = Math.max(0, maxY - 1), yBot1 = Math.min(h - 1, maxY + 2);
          for (let xx = minX; xx <= maxX; xx++) {
            let hasT = false, hasB = false;
            for (let yy = yTop0; yy <= yTop1; yy++) {
              const ii = yy * w + xx;
              if ((luma[ii] >= 135 && hsvS[ii] <= 0.45) || (luma[ii] >= 160 && hsvS[ii] <= 0.56)) { hasT = true; break; }
            }
            for (let yy = yBot0; yy <= yBot1; yy++) {
              const ii = yy * w + xx;
              if ((luma[ii] >= 135 && hsvS[ii] <= 0.45) || (luma[ii] >= 160 && hsvS[ii] <= 0.56)) { hasB = true; break; }
            }
            if (hasT) topWhite++;
            if (hasB) botWhite++;
          }

          // Verify multi-character horizontal text rhythm ("1st"/"2nd"/"3rd"/"4th" has >= 4-6 stroke/gap crossings
          // across its middle rows, unlike a single smooth red Fire Boss edge bordering a white weak point!)
          const midY = Math.round((minY + maxY) / 2);
          let maxTransitions = 0;
          for (let ry = Math.max(minY, midY - 1); ry <= Math.min(maxY, midY + 1); ry++) {
            let trans = 0;
            for (let xx = minX + 1; xx <= maxX; xx++) {
              if (px[ry * w + xx] !== px[ry * w + xx - 1]) trans++;
            }
            if (trans > maxTransitions) maxTransitions = trans;
          }

          const whiteOutlineOk =
            (topWhite >= bw * 0.30 && botWhite >= bw * 0.30 && maxTransitions >= 4) ||
            (Math.max(topWhite, botWhite) >= bw * 0.62 && maxTransitions >= 6);
          if (!whiteOutlineOk) continue;

          const tcx = sx / cnt, tcy = sy / cnt;
          const bodyCy = Math.min(h - 4, tcy + w * 0.044);
          allyTags.push({
            u: Number((tcx / w).toFixed(4)),
            v: Number((bodyCy / h).toFixed(4)),
            tagU: tcx / w,
            tagV: tcy / h,
            radiusPct: 5.5,
            slot: 0,
            similarity: 0.95,
          });

          // Mask the rank banner, ally orb, SS/turn badge, AND move-time limit countdown (e.g. "58") directly below the ally
          // (tight +-6.4% half-width avoids adjacent enemy weak points; +14.8% height covers the move-timer at the ally's feet!)
          const mx0 = Math.max(0, Math.floor(tcx - w * 0.064));
          const mx1 = Math.min(w - 1, Math.ceil(tcx + w * 0.064));
          const my0 = Math.max(0, Math.floor(tcy - w * 0.024));
          const my1 = Math.min(h - 1, Math.ceil(tcy + w * 0.148));
          for (let yy = my0; yy <= my1; yy++) {
            for (let xx = mx0; xx <= mx1; xx++) allyMask[yy * w + xx] = 1;
          }
        }
      }
    }

    return { allyMask, allyTags };
  }

  // Detect whether a sprite (usually an off-map Shield / Biton) sits completely OUTSIDE the
  // calibrated arena wall directly adjacent to a near-wall countdown timer!
  function createOffMapWallChecker(drawable, arenaNorm) {
    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;

    function sampleMarginStrip(rx0, ry0, rx1, ry1, horizontal) {
      if (srcW < 32 || srcH < 32) return null;
      const sx = clamp(Math.round(rx0 * srcW), 0, srcW - 2);
      const sy = clamp(Math.round(ry0 * srcH), 0, srcH - 2);
      const sw = clamp(Math.round((rx1 - rx0) * srcW), 0, srcW - sx);
      const sh = clamp(Math.round((ry1 - ry0) * srcH), 0, srcH - sy);
      if (sw < 8 || sh < 8) return null;

      const dw = horizontal ? 200 : Math.min(28, sw);
      const dh = horizontal ? Math.min(28, sh) : 200;
      const c = document.createElement('canvas');
      c.width = dw; c.height = dh;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, dw, dh);
      const d = ctx.getImageData(0, 0, dw, dh).data;

      // Compute high-gradient density per slice along the strip axis
      const slices = horizontal ? dw : dh;
      const depth = horizontal ? dh : dw;
      const gradRates = new Float32Array(slices);
      for (let a = 1; a < slices - 1; a++) {
        let hi = 0, cnt = 0;
        for (let b = 1; b < depth - 1; b++) {
          const x = horizontal ? a : b;
          const y = horizontal ? b : a;
          const p0 = (y * dw + x) * 4;
          const pR = (y * dw + x + 1) * 4;
          const pD = ((y + 1) * dw + x) * 4;
          const l0 = getLuma(d[p0], d[p0 + 1], d[p0 + 2]);
          const lR = getLuma(d[pR], d[pR + 1], d[pR + 2]);
          const lD = getLuma(d[pD], d[pD + 1], d[pD + 2]);
          if (Math.hypot(lR - l0, lD - l0) >= 20) hi++;
          cnt++;
        }
        gradRates[a] = cnt > 0 ? hi / cnt : 0;
      }

      const sorted = Array.from(gradRates).sort((x, y) => x - y);
      const baseline = sorted[Math.floor(sorted.length * 0.5)] || 0;
      return { gradRates, slices, baseline };
    }

    let topStrip = undefined;
    let leftStrip = undefined;
    let rightStrip = undefined;

    function checkStrip(strip, posFrac) {
      if (!strip) return false;
      const a0 = clamp(Math.floor((posFrac - 0.045) * strip.slices), 1, strip.slices - 2);
      const a1 = clamp(Math.ceil((posFrac + 0.045) * strip.slices), a0 + 1, strip.slices - 1);
      let sum = 0, cnt = 0;
      for (let a = a0; a <= a1; a++) { sum += strip.gradRates[a]; cnt++; }
      const localGrad = cnt > 0 ? sum / cnt : 0;
      return localGrad >= 0.15 && localGrad >= Math.max(0.12, strip.baseline * 2.2);
    }

    return function isOffMapShieldNearWall(tu, tv) {
      // Top wall: off-map Biton / Shield sitting above arenaNorm.top poking countdowns below the Boss HP bar
      if (tv <= 0.135 && arenaNorm.top >= 0.04) {
        if (topStrip === undefined) {
          topStrip = sampleMarginStrip(
            arenaNorm.left,
            Math.max(0, arenaNorm.top - 0.048),
            arenaNorm.right,
            Math.max(0.01, arenaNorm.top - 0.005),
            true
          );
        }
        if (checkStrip(topStrip, tu)) return true;
      }
      // Left wall: off-map Shield sitting outside arenaNorm.left
      if (tu <= 0.095 && arenaNorm.left >= 0.03) {
        if (leftStrip === undefined) {
          leftStrip = sampleMarginStrip(
            Math.max(0, arenaNorm.left - 0.045),
            arenaNorm.top,
            Math.max(0.01, arenaNorm.left - 0.004),
            arenaNorm.bottom,
            false
          );
        }
        if (checkStrip(leftStrip, tv)) return true;
      }
      // Right wall: off-map Shield sitting outside arenaNorm.right
      if (tu >= 0.905 && arenaNorm.right <= 0.97) {
        if (rightStrip === undefined) {
          rightStrip = sampleMarginStrip(
            Math.min(0.99, arenaNorm.right + 0.004),
            arenaNorm.top,
            Math.min(1.0, arenaNorm.right + 0.045),
            arenaNorm.bottom,
            false
          );
        }
        if (checkStrip(rightStrip, tv)) return true;
      }
      return false;
    };
  }

  function classifyResidualGimmick(blob, luma, hsvH, hsvS, hsvV, mask, w, h) {
    const bw = blob.bw, bh = blob.bh;
    const radiusFrac = blob.eqRadius / w;
    const aspect = Math.max(bw / bh, bh / bw);

    let total = 0, mineRedPx = 0, mineDarkPx = 0, brightWhitePx = 0, yellowGoldPx = 0, panelCoolPx = 0, edgeBorderAligned = 0, perimeterPx = 0;
    for (let y = blob.minY; y <= blob.maxY; y++) {
      for (let x = blob.minX; x <= blob.maxX; x++) {
        const i = y * w + x;
        if (!mask[i]) continue;
        total++;
        const H = hsvH[i], S = hsvS[i], V = hsvV[i];
        if ((H <= 28 || H >= 338) && S >= 0.50 && V >= 0.42) mineRedPx++;
        if (V <= 0.34 && S <= 0.52) mineDarkPx++;
        if (S <= 0.22 && V >= 0.72) brightWhitePx++;
        if (H >= 38 && H <= 64 && S >= 0.55 && V >= 0.55) yellowGoldPx++;
        if (H >= 175 && H <= 245 && S >= 0.25 && V >= 0.25) panelCoolPx++;

        if (x <= blob.minX + 1 || x >= blob.maxX - 1 || y <= blob.minY + 1 || y >= blob.maxY - 1) {
          perimeterPx++;
          const gx = Math.abs(luma[Math.min(w - 1, x + 1) + y * w] - luma[Math.max(0, x - 1) + y * w]);
          const gy = Math.abs(luma[Math.min(h - 1, y + 1) * w + x] - luma[Math.max(0, y - 1) * w + x]);
          if ((x <= blob.minX + 1 || x >= blob.maxX - 1) && gx > gy * 1.35) edgeBorderAligned++;
          else if ((y <= blob.minY + 1 || y >= blob.maxY - 1) && gy > gx * 1.35) edgeBorderAligned++;
        }
      }
    }
    if (total === 0) return 'noise';
    const fillRatio = total / Math.max(1, bw * bh);
    const rectAlign = perimeterPx > 0 ? edgeBorderAligned / perimeterPx : 0;

    // Red/Orange Mines are charcoal+red bombs without bright metallic white armor or yellow-gold countdown digits
    // (protects clean Shields/Bitons carrying red "11" + yellow "2" from being misclassified as red mines!)
    if (
      radiusFrac <= 0.064 &&
      aspect <= 1.38 &&
      mineRedPx / total >= 0.24 &&
      (mineDarkPx / total >= 0.20 || mineRedPx / total >= 0.55) &&
      brightWhitePx / total < 0.14 &&
      yellowGoldPx / total < 0.07
    ) {
      return 'mine';
    }
    // Deceleration Panels are crisp RECTANGLES (all 4 corners filled, fillRatio >= 0.84, no fiery red/orange ring)
    // — checking the 4 bounding-box corners guarantees circular enemy orbs (fillRatio ~0.78, empty corners!) are NEVER tagged as panels!
    const cPadX = Math.max(1, Math.floor(bw * 0.12));
    const cPadY = Math.max(1, Math.floor(bh * 0.12));
    let cornersFilled = 0;
    const cornerPts = [
      [blob.minX + cPadX, blob.minY + cPadY],
      [blob.maxX - cPadX, blob.minY + cPadY],
      [blob.minX + cPadX, blob.maxY - cPadY],
      [blob.maxX - cPadX, blob.maxY - cPadY],
    ];
    for (const [cxk, cyk] of cornerPts) {
      if (mask[cyk * w + cxk]) cornersFilled++;
    }
    if (
      fillRatio >= 0.84 &&
      cornersFilled >= 3 &&
      rectAlign >= 0.42 &&
      radiusFrac <= 0.145 &&
      mineRedPx / total < 0.10 &&
      (panelCoolPx / total >= 0.28 || fillRatio >= 0.88)
    ) {
      return 'panel';
    }
    return null;
  }

  // =========================================================================
  // MAIN V3.2 PIPELINE: HIGH-RES CAPSULE HP-BAR MOBS + BOSSES + ▷ WEAK POINTS
  // =========================================================================

  function detectEnemiesAndWeakPoints(drawable, arenaNorm, options) {
    const opts = options || {};
    const sensitivity = clamp(Number.isFinite(opts.sensitivity) ? opts.sensitivity : 0.5, 0.1, 0.95);

    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    if (srcW < 32 || srcH < 32) {
      return { enemies: [], weakPoints: [], rejected: { allies: [], gimmicks: [] } };
    }

    const deckSigs = extractBottomDeckSignatures(drawable, arenaNorm);

    // 1. Run High-Resolution (~400px) Mob HP-Bar Detection FIRST (catches real MS metallic capsule HP bars!)
    const hpBars = detectMobHealthBarsHighRes(drawable, arenaNorm, sensitivity);

    // 2. Sample arena at ~260px for Gimmick Masks, Weak Points, and Boss Core Analysis
    const sx = Math.round(arenaNorm.left * srcW);
    const sy = Math.round(arenaNorm.top * srcH);
    const sw = Math.max(16, Math.round((arenaNorm.right - arenaNorm.left) * srcW));
    const sh = Math.max(16, Math.round((arenaNorm.bottom - arenaNorm.top) * srcH));

    const w = Math.min(260, sw);
    const h = Math.max(32, Math.round((sh / sw) * w));

    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    const totalPx = w * h;
    const luma = new Float32Array(totalPx);
    const hsvH = new Float32Array(totalPx);
    const hsvS = new Float32Array(totalPx);
    const hsvV = new Float32Array(totalPx);
    const gradMag = new Float32Array(totalPx);

    for (let i = 0, p = 0; i < totalPx; i++, p += 4) {
      const r = data[p], g = data[p + 1], b = data[p + 2];
      luma[i] = getLuma(r, g, b);
      const hsv = rgbToHsv(r, g, b);
      hsvH[i] = hsv.h; hsvS[i] = hsv.s; hsvV[i] = hsv.v;
    }

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        gradMag[i] = Math.hypot(luma[i + 1] - luma[i - 1], luma[i + w] - luma[i - w]);
      }
    }

    // 3. Detect & mask out known gimmicks (Warps, Green Mines, Perimeter Damage Walls)
    //    and player ally rank banners ("1st", "2nd", "3rd", "4th")!
    const topBarCutoff = Math.round(h * 0.055);
    const { gimmickMask, gimmicks } = detectGimmickMasks(data, luma, hsvH, hsvS, hsvV, w, h, topBarCutoff, hpBars);
    const { allyMask, allyTags } = detectAllyRankBadges(luma, hsvH, hsvS, hsvV, w, h, topBarCutoff);
    const rejected = { allies: allyTags.slice(), gimmicks: gimmicks.slice() };

    // 4. Detect Weak Points across the ENTIRE arena independently (hollow white / yellow-gold ▷),
    //    excluding confirmed gimmicks, player ally rank areas, AND thin mob HP bar strips!
    const weakPoints = detectWeakPointsFullArena(luma, hsvH, hsvS, hsvV, w, h, gimmickMask, sensitivity, allyMask, hpBars);

    // 5. Stage floor background model from smooth low-gradient non-gimmick pixels
    const binCounts = new Int32Array(4096);
    const binR = new Float32Array(4096);
    const binG = new Float32Array(4096);
    const binB = new Float32Array(4096);
    let smoothTotal = 0;

    for (let y = topBarCutoff; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        if (gimmickMask[i] || gradMag[i] > 26) continue;
        if (hsvH[i] >= 165 && hsvH[i] <= 228 && hsvS[i] <= 0.38 && hsvV[i] >= 0.62) continue;
        const p = i * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const idx = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
        binCounts[idx]++; binR[idx] += r; binG[idx] += g; binB[idx] += b;
        smoothTotal++;
      }
    }

    const binList = [];
    for (let bIdx = 0; bIdx < 4096; bIdx++) {
      if (binCounts[bIdx] > Math.max(8, smoothTotal * 0.008)) {
        binList.push({
          count: binCounts[bIdx],
          r: binR[bIdx] / binCounts[bIdx],
          g: binG[bIdx] / binCounts[bIdx],
          b: binB[bIdx] / binCounts[bIdx],
        });
      }
    }
    binList.sort((a, b) => b.count - a.count);
    const bgClusters = [];
    let bgCovered = 0;
    for (const bin of binList) {
      if (bgClusters.length >= 4) break;
      if (bgClusters.length > 0 && (bgCovered >= smoothTotal * 0.65 || bin.count < smoothTotal * 0.06)) break;
      bgClusters.push(bin);
      bgCovered += bin.count;
    }
    if (bgClusters.length === 0) bgClusters.push({ r: 40, g: 48, b: 60, count: 1 });

    const spriteScore = new Float32Array(totalPx);
    for (let y = topBarCutoff; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        if (gimmickMask[i]) continue;
        const p = i * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const isGravityMist = hsvH[i] >= 168 && hsvH[i] <= 225 && hsvS[i] <= 0.38 && hsvV[i] >= 0.60 && gradMag[i] < 32;
        if (isGravityMist) continue;

        let minDist = Infinity;
        for (let k = 0; k < bgClusters.length; k++) {
          const c = bgClusters[k];
          const d = Math.hypot(r - c.r, g - c.g, b - c.b);
          if (d < minDist) minDist = d;
        }
        spriteScore[i] = minDist + Math.min(110, gradMag[i] * 0.95);
      }
    }

    const scoreThresh = clamp(72 - sensitivity * 30, 40, 68);
    const maskRaw = new Uint8Array(totalPx);
    for (let y = topBarCutoff; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        if (spriteScore[y * w + x] >= scoreThresh) maskRaw[y * w + x] = 1;
      }
    }

    function morphFilter(src, rad, minNeighbors) {
      const dst = new Uint8Array(totalPx);
      for (let y = Math.max(topBarCutoff, rad); y < h - rad; y++) {
        for (let x = rad; x < w - rad; x++) {
          let cnt = 0;
          for (let dy = -rad; dy <= rad; dy++) {
            const rowOff = (y + dy) * w;
            for (let dx = -rad; dx <= rad; dx++) cnt += src[rowOff + x + dx];
          }
          if (cnt >= minNeighbors) dst[y * w + x] = 1;
        }
      }
      return dst;
    }

    const closed = morphFilter(maskRaw, 2, 7);
    const coreMask = morphFilter(closed, 1, 5);

    const labels = new Int32Array(totalPx);
    let nextLabel = 1;
    const rawBlobs = [];
    const queueX = new Int32Array(totalPx);
    const queueY = new Int32Array(totalPx);
    const aspectVH = h / w;

    for (let y = topBarCutoff; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const startIdx = y * w + x;
        if (coreMask[startIdx] !== 1 || labels[startIdx] !== 0) continue;
        const label = nextLabel++;
        let head = 0, tail = 0;
        queueX[tail] = x; queueY[tail] = y; tail++;
        labels[startIdx] = label;

        let count = 0, sumX = 0, sumY = 0;
        let minX = x, maxX = x, minY = y, maxY = y;
        while (head < tail) {
          const cx = queueX[head], cy = queueY[head]; head++;
          count++; sumX += cx; sumY += cy;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
          const nbs = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];
          for (let n = 0; n < 4; n++) {
            const nx = nbs[n][0], ny = nbs[n][1];
            if (nx < 1 || nx >= w - 1 || ny < topBarCutoff || ny >= h - 1) continue;
            const ni = ny * w + nx;
            if (coreMask[ni] === 1 && labels[ni] === 0) {
              labels[ni] = label; queueX[tail] = nx; queueY[tail] = ny; tail++;
            }
          }
        }
        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        const eqRadius = Math.sqrt(count / Math.PI);
        if (eqRadius / w < 0.032) continue;
        rawBlobs.push({ label, count, cx: sumX / count, cy: sumY / count, minX, maxX, minY, maxY, bw, bh, eqRadius, used: false });
      }
    }

    const enemies = [];

    // 6A. PRIMARY ANCHOR: All Non-Boss Enemies via Confirmed High-Res HP Bars!
    // Uses bounded contiguous sprite flood-fill above each HP bar so large knights/minibosses
    // expand to their true hitbox size instead of getting clipped by the narrow HP bar width.
    hpBars.sort((a, b) => b.score - a.score);
    const floodVis = new Uint8Array(totalPx);
    const fqx = new Int32Array(totalPx);
    const fqy = new Int32Array(totalPx);

    for (let bIdx = 0; bIdx < hpBars.length; bIdx++) {
      const bar = hpBars[bIdx];
      const barCx = bar.u * w;
      const barYTop = bar.vTop * h;
      const barW = bar.widthFrac * w;

      // Mark HP bar's own blob as consumed
      for (const blob of rawBlobs) {
        if (Math.abs(blob.cy - bar.vCenter * h) <= 8 && Math.abs(blob.cx - barCx) <= barW * 0.65 && blob.bh <= Math.max(12, h * 0.05)) {
          blob.used = true;
        }
      }

      // Dynamic bounds: allow up to +-19% arena width (fits large bottom knights/minibosses),
      // trimmed by neighboring HP bars so adjacent mobs never merge into each other.
      let maxLeftX = Math.max(1, Math.round(barCx - w * 0.185));
      let maxRightX = Math.min(w - 2, Math.round(barCx + w * 0.185));
      let maxTopY = Math.max(topBarCutoff, Math.round(barYTop - w * 0.33));
      const botY = Math.max(maxTopY + 4, Math.round(barYTop - 2));

      for (let oIdx = 0; oIdx < hpBars.length; oIdx++) {
        if (oIdx === bIdx) continue;
        const ob = hpBars[oIdx];
        const ox = ob.u * w, oy = ob.vTop * h;
        // Neighbor directly above limits upward expansion
        if (oy < barYTop - 10 && Math.abs(ox - barCx) < w * 0.16) {
          maxTopY = Math.max(maxTopY, Math.round(oy + 4));
        }
        // Horizontal neighbor at similar vertical level splits the midpoint
        if (Math.abs(oy - barYTop) < h * 0.12) {
          const mid = Math.round((barCx + ox) / 2);
          if (ox < barCx) maxLeftX = Math.max(maxLeftX, mid);
          else maxRightX = Math.min(maxRightX, mid);
        }
      }

      // Seed flood-fill from solid high-contrast core pixels directly above the HP bar
      // (strict threshold stops bleeding into pale Gravity Barrier halos and thin white wingtips!)
      floodVis.fill(0);
      let head = 0, tail = 0;
      const seedTop = Math.max(maxTopY, Math.round(barYTop - Math.max(12, w * 0.068)));
      const seedLeft = Math.max(maxLeftX, Math.round(barCx - Math.max(barW * 0.55, w * 0.048)));
      const seedRight = Math.min(maxRightX, Math.round(barCx + Math.max(barW * 0.55, w * 0.048)));
      const floodThresh = scoreThresh * 0.86;

      for (let yy = seedTop; yy <= botY; yy++) {
        for (let xx = seedLeft; xx <= seedRight; xx++) {
          const ii = yy * w + xx;
          if (!gimmickMask[ii] && spriteScore[ii] >= floodThresh && !floodVis[ii]) {
            floodVis[ii] = 1;
            fqx[tail] = xx; fqy[tail] = yy; tail++;
          }
        }
      }

      let fgCount = 0, sumX = 0, sumY = 0;
      const xs = [];
      const ys = [];

      while (head < tail) {
        const cxp = fqx[head], cyp = fqy[head]; head++;
        fgCount++;
        sumX += cxp; sumY += cyp;
        xs.push(cxp); ys.push(cyp);

        for (let dy = -1; dy <= 1; dy++) {
          const ny = cyp + dy;
          if (ny < maxTopY || ny > botY) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cxp + dx;
            if (nx < maxLeftX || nx > maxRightX) continue;
            const ni = ny * w + nx;
            if (!floodVis[ni] && !gimmickMask[ni] && spriteScore[ni] >= floodThresh) {
              floodVis[ni] = 1;
              fqx[tail] = nx; fqy[tail] = ny; tail++;
            }
          }
        }
      }

      // Require real sprite mass directly above the HP bar
      if (fgCount < Math.max(36, w * 0.18)) continue;

      // Measure true circular hitbox radius from the LOWER-CORE HORIZONTAL CHORD directly above the HP bar:
      // Wings (speed shoes), crowns (puiyos), and allies standing above a mob protrude upward,
      // whereas the lower-mid body right above the HP bar (2%..10.5% above barYTop) reveals the pure
      // horizontal hitbox width (~8.5-9.5% radius for puiyos/speed shoes, ~13-14% for large knights!).
      const bandTop = Math.max(maxTopY, Math.round(barYTop - w * 0.105));
      const bandBot = Math.max(bandTop + 3, Math.round(barYTop - Math.max(3, w * 0.020)));
      const rowLefts = [];
      const rowRights = [];
      const rowHalfWs = [];
      const nearLeftWall = barCx < w * 0.17;
      const nearRightWall = barCx > w * 0.83;

      for (let ry = bandTop; ry <= bandBot; ry++) {
        let lx = Math.round(barCx);
        let miss = 0;
        for (let x = Math.round(barCx); x >= maxLeftX; x--) {
          if (floodVis[ry * w + x]) { lx = x; miss = 0; }
          else { miss++; if (miss >= 3) break; }
        }
        let rx = Math.round(barCx);
        miss = 0;
        for (let x = Math.round(barCx); x <= maxRightX; x++) {
          if (floodVis[ry * w + x]) { rx = x; miss = 0; }
          else { miss++; if (miss >= 3) break; }
        }
        const leftSpan = barCx - lx;
        const rightSpan = rx - barCx;
        const span = rx - lx;
        if (span >= Math.max(8, barW * 0.55)) {
          rowLefts.push(lx);
          rowRights.push(rx);
          // Circular mobs are symmetric around barCx:
          //  - Wall-edge mobs (e.g. bottom-left/right knights) use their unobstructed inward span.
          //  - Interior mobs use min(leftSpan, rightSpan) so a single-side touching ally/neighbor never bloats radius!
          let halfW;
          if (nearLeftWall) halfW = Math.max(rightSpan, span / 2);
          else if (nearRightWall) halfW = Math.max(leftSpan, span / 2);
          else halfW = Math.min(leftSpan, rightSpan) * 0.90 + (span / 2) * 0.10;
          rowHalfWs.push(halfW);
        }
      }

      rowHalfWs.sort((a, b) => a - b);
      // 60th percentile of lower-body half-widths captures the circular equator without outer halo/wing bloat
      const coreHalfW =
        rowHalfWs.length >= 3
          ? rowHalfWs[Math.floor(rowHalfWs.length * 0.60)]
          : Math.sqrt(fgCount / Math.PI) * 0.80;

      // Apply Monster Strike hitbox tightness (~0.88 of visual body chord)
      const estRadPx = clamp(coreHalfW * 0.88, w * 0.058, w * 0.138);

      // Anchor cx tightly to HP bar center (barCx) and cy to stable bar vertical center (bar.vCenter)
      // so 1-2px stray pixels above a bar never push a mob (like top-left Puiyo) upward!
      const cx = clamp(barCx, estRadPx * 0.62, w - estRadPx * 0.62);
      const barCy = bar.vCenter * h;
      const cy = clamp(barCy - estRadPx * 0.96, topBarCutoff + estRadPx * 0.45, h - estRadPx * 0.45);

      // Mark overlapping blob(s) as consumed
      for (const blob of rawBlobs) {
        if (!blob.used && Math.hypot(blob.cx - cx, blob.cy - cy) <= estRadPx * 1.15 && blob.bw <= w * 0.36) {
          blob.used = true;
        }
      }

      const u = Number(clamp(cx / w, 0.04, 0.96).toFixed(4));
      const v = Number(clamp(cy / h, 0.04, 0.96).toFixed(4));
      const radiusPct = Number(clamp((estRadPx / w) * 100, 5.8, 14.6).toFixed(2));

      if (!enemies.some((e) => Math.hypot(e.u - u, (e.v - v) * aspectVH) < ((e.radiusPct + radiusPct) / 100) * 0.62)) {
        enemies.push({
          id: 'e_' + (enemies.length + 1) + '_' + Math.round(u * 1000),
          u, v, radiusPct,
          kind: radiusPct >= 14.2 ? 'boss' : 'enemy',
          anchoredByHpBar: true,
          hpBarVTop: bar.vTop,
          hpBarVCenter: bar.vCenter,
          hpBarU: bar.u,
          auto: true,
        });
      }
    }

    // 6B. Remaining Non-HP-Bar Blobs:
    //  - Exclude Own 4 Characters (Bottom Deck Portrait Match)
    //  - Exclude Residual Gimmicks (Red Mines, Deceleration Panels)
    //  - Accept ONLY Large Solid Bosses (never random small allies/gimmicks!)
    rawBlobs.sort((a, b) => b.count - a.count);

    for (const blob of rawBlobs) {
      if (blob.used) continue;
      const u = Number(clamp(blob.cx / w, 0.04, 0.96).toFixed(4));
      const v = Number(clamp(blob.cy / h, 0.04, 0.96).toFixed(4));
      const rawRadiusPct = (blob.eqRadius / w) * 100;

      if (enemies.some((e) => Math.hypot(e.u - u, (e.v - v) * aspectVH) < ((e.radiusPct + rawRadiusPct * 0.7) / 100) * 0.68)) {
        continue;
      }

      const blobAspect = Math.max(blob.bw / Math.max(1, blob.bh), blob.bh / Math.max(1, blob.bw));
      const nearWeakPoint = weakPoints.some((wp) => Math.hypot(wp.u - u, (wp.v - v) * aspectVH) < 0.14);

      // A. Own Character (Ally) exclusion
      if (!nearWeakPoint && rawRadiusPct <= 8.0 && blobAspect <= 1.40 && deckSigs.length > 0) {
        const blobSig = extractPatchSignature(data, w, h, blob.cx, blob.cy, Math.max(6, blob.eqRadius * 0.88));
        let bestDeckSim = 0, matchedSlot = 0;
        for (const ds of deckSigs) {
          const sim = signatureSimilarity(blobSig, ds);
          if (sim > bestDeckSim) { bestDeckSim = sim; matchedSlot = ds.slot; }
        }
        if (bestDeckSim >= 0.68) {
          rejected.allies.push({
            u, v,
            radiusPct: Number(clamp(rawRadiusPct * 0.88, 4.0, 5.4).toFixed(2)),
            slot: matchedSlot,
            similarity: Number(bestDeckSim.toFixed(2)),
          });
          continue;
        }
      }

      // B. Residual Gimmicks (Red Mines, Deceleration Panels)
      const gKind = classifyResidualGimmick(blob, luma, hsvH, hsvS, hsvV, coreMask, w, h);
      if (gKind) {
        if (gKind !== 'noise') {
          rejected.gimmicks.push({
            u, v,
            radiusPct: Number(clamp(rawRadiusPct * 0.85, 3.2, 8.5).toFixed(2)),
            kind: gKind,
          });
        }
        continue;
      }

      // C. Large Boss Core Check (only accept unmistakable large solid bosses, NOT small allies!)
      // Skip blobs that are just giant merged clusters spanning > 42% of width (already covered by HP-bar mobs)
      if (blob.bw > w * 0.44 || blob.bh > h * 0.42) continue;

      const coreRadii = [];
      for (let a = 0; a < 16; a++) {
        const ang = (a * Math.PI * 2) / 16;
        const dx = Math.cos(ang), dy = Math.sin(ang);
        let solidExtent = 0;
        const maxScan = Math.min(w * 0.25, Math.max(blob.bw, blob.bh) * 0.65);
        for (let r = 2; r <= maxScan; r += 1.5) {
          const sxp = Math.round(blob.cx + dx * r);
          const syp = Math.round(blob.cy + dy * r);
          if (sxp < 1 || sxp >= w - 1 || syp < topBarCutoff || syp >= h - 1) break;
          if (spriteScore[syp * w + sxp] >= scoreThresh * 0.85) solidExtent = r;
          else if (r > solidExtent + 4) break;
        }
        coreRadii.push(solidExtent);
      }
      coreRadii.sort((a, b) => a - b);
      const tightCorePx = coreRadii[Math.floor(coreRadii.length * 0.65)] || blob.eqRadius * 0.78;
      const tightCorePct = (tightCorePx / w) * 100;

      const bossMinPct = 11.4 - sensitivity * 1.4; // balanced 0.5 -> 10.7%
      if (tightCorePct >= bossMinPct && blob.count / Math.max(1, blob.bw * blob.bh) >= 0.34) {
        // Ignore Transparent / Phantom ("透明化") bosses (washed-out pastel mist over floor:
        // vividS45 = 3% AND pastel165 = 68-71%, vs real solid bosses pastel165 = 20-44% / vividS45 = 32-80%!)
        let bVivid = 0, bGrad28 = 0, bPastel = 0, bTot = 0;
        const bRad = Math.max(10, Math.round(tightCorePx * 0.85));
        const bRad2 = bRad * bRad;
        for (let yy = Math.max(topBarCutoff, Math.floor(blob.cy - bRad)); yy <= Math.min(h - 2, Math.ceil(blob.cy + bRad)); yy += 2) {
          for (let xx = Math.max(2, Math.floor(blob.cx - bRad)); xx <= Math.min(w - 2, Math.ceil(blob.cx + bRad)); xx += 2) {
            if ((xx - blob.cx) * (xx - blob.cx) + (yy - blob.cy) * (yy - blob.cy) > bRad2) continue;
            const ii = yy * w + xx;
            if (gimmickMask[ii] || allyMask[ii]) continue;
            const H = hsvH[ii], S = hsvS[ii], V = hsvV[ii];
            if (H >= 245 && H <= 325 && S >= 0.35) continue;
            if ((H <= 14 || H >= 346) && S >= 0.60 && V >= 0.45) continue;
            bTot++;
            if (S >= 0.45 && V >= 0.25) bVivid++;
            if (gradMag[ii] >= 28) bGrad28++;
            if (luma[ii] >= 165 && S <= 0.45) bPastel++;
          }
        }
        if (bTot > 0 && bVivid / bTot < 0.12 && (bPastel / bTot >= 0.56 || bGrad28 / bTot < 0.32)) continue;

        const finalBossR = Number(clamp(tightCorePct * 0.92, 10.5, 19.0).toFixed(2));
        enemies.push({
          id: 'boss_' + (enemies.length + 1) + '_' + Math.round(u * 1000),
          u, v, radiusPct: finalBossR,
          kind: 'boss', anchoredByHpBar: false, auto: true,
        });
      }
    }

    // 6C. Weak-Point-Anchored Bosses (handles pale/light solid Bosses with NO mob HP bar,
    //     while completely ignoring Transparent / Phantom "透明化" bosses!)
    const validWeakPoints = [];
    for (const wp of weakPoints) {
      let host = null, bestD = Infinity;
      for (const en of enemies) {
        const d = Math.hypot(wp.u - en.u, (wp.v - en.v) * aspectVH);
        if (d <= (en.radiusPct / 100) * 1.15 + 0.025 && d < bestD) {
          bestD = d; host = en;
        }
      }
      if (host) {
        wp.enemyId = host.id;
        validWeakPoints.push(wp);
      } else {
        const wx = wp.u * w, wy = wp.v * h;
        const winR = Math.round(w * 0.16);
        let sumX = 0, sumY = 0, sumW = 0;
        for (let yy = Math.max(topBarCutoff, Math.floor(wy - winR)); yy <= Math.min(h - 2, Math.ceil(wy + winR)); yy += 2) {
          for (let xx = Math.max(2, Math.floor(wx - winR)); xx <= Math.min(w - 2, Math.ceil(wx + winR)); xx += 2) {
            const g = gradMag[yy * w + xx];
            if (g >= 24 && !gimmickMask[yy * w + xx] && !allyMask[yy * w + xx]) { sumX += xx * g; sumY += yy * g; sumW += g; }
          }
        }
        const bx = sumW > 0 ? clamp((sumX / sumW) * 0.65 + wx * 0.35, w * 0.10, w * 0.90) : wx;
        const by = sumW > 0 ? clamp((sumY / sumW) * 0.65 + wy * 0.35, h * 0.10, h * 0.90) : wy;

        // Inspect the FULL computed Boss body (r = 13% arena width around (bx, by)), explicitly skipping
        // adjacent Purple Warp tendrils (H 245..325) and red countdown digits so they can NEVER fake Boss opacity!
        // Real pale Light Boss (Battle 6): pastel165 = 40%, grad28 = 37%, triCorr = 0.722.
        // Transparent ("透明化") Boss (Wood B4 & B6): vividS45 = 3%, pastel165 = 68-71% (washed-out mist over floor!).
        const bodyR = Math.max(16, Math.round(w * 0.13));
        const bodyR2 = bodyR * bodyR;
        let vividCnt = 0, grad28Cnt = 0, pastelCnt = 0, bodyTot = 0;
        for (let yy = Math.max(topBarCutoff, Math.floor(by - bodyR)); yy <= Math.min(h - 2, Math.ceil(by + bodyR)); yy += 2) {
          for (let xx = Math.max(2, Math.floor(bx - bodyR)); xx <= Math.min(w - 2, Math.ceil(bx + bodyR)); xx += 2) {
            if ((xx - bx) * (xx - bx) + (yy - by) * (yy - by) > bodyR2) continue;
            const ii = yy * w + xx;
            if (gimmickMask[ii] || allyMask[ii]) continue;
            const H = hsvH[ii], S = hsvS[ii], V = hsvV[ii];
            if (H >= 245 && H <= 325 && S >= 0.35) continue;
            if ((H <= 14 || H >= 346) && S >= 0.60 && V >= 0.45) continue;
            bodyTot++;
            if (S >= 0.45 && V >= 0.25) vividCnt++;
            if (gradMag[ii] >= 28) grad28Cnt++;
            if (luma[ii] >= 165 && S <= 0.45) pastelCnt++;
          }
        }
        const isTransparentGhost =
          bodyTot > 0 &&
          vividCnt / bodyTot < 0.12 &&
          (pastelCnt / bodyTot >= 0.56 || (grad28Cnt / bodyTot < 0.34 && (wp.triCorr || 0) < 0.62));
        if (isTransparentGhost) {
          continue;
        }

        const isCentral = bx > w * 0.22 && bx < w * 0.78;
        const newId = (isCentral ? 'boss_wp_' : 'e_wp_') + (enemies.length + 1);
        enemies.push({
          id: newId,
          u: Number((bx / w).toFixed(4)),
          v: Number((by / h).toFixed(4)),
          radiusPct: isCentral ? 15.5 : 11.0,
          kind: isCentral ? 'boss' : 'enemy',
          anchoredByWeakPoint: true,
          auto: true,
        });
        wp.enemyId = newId;
        validWeakPoints.push(wp);
      }
    }
    weakPoints.length = 0;
    for (const vwp of validWeakPoints) weakPoints.push(vwp);

    // 6C.5. Countdown-Constellation Boss Detector (Weak-Pointless & Translucent Bosses):
    // Monster Strike Bosses carry a constellation of 3-4 bold black-outlined attack countdown digits
    // (typically combining red/yellow + cyan/teal timers) around a large boss-sized perimeter (~14-18% radius)
    // with NO mob HP bar underneath. Detecting the Boss BEFORE Stage 6D prevents individual boss timers
    // from being split into disconnected small circles!
    const isOffMapShieldNearWall = createOffMapWallChecker(drawable, arenaNorm);
    {
      const bRedMask = new Uint8Array(totalPx);
      const bYelMask = new Uint8Array(totalPx);
      const bCynMask = new Uint8Array(totalPx);
      for (let y = topBarCutoff + 3; y < h - 4; y++) {
        for (let x = 4; x < w - 4; x++) {
          const i = y * w + x;
          if (gimmickMask[i] || allyMask[i]) continue;
          const H = hsvH[i], S = hsvS[i], V = hsvV[i];
          const minBlk = Math.min(
            luma[i - 1], luma[i + 1], luma[i - w], luma[i + w],
            luma[i - 2], luma[i + 2], luma[i - 2 * w], luma[i + 2 * w]
          );
          if ((H <= 14 || H >= 348) && S >= 0.62 && V >= 0.48 && minBlk <= 46) bRedMask[i] = 1;
          else if (H >= 36 && H <= 64 && S >= 0.58 && V >= 0.56 && minBlk <= 48) bYelMask[i] = 1;
          else if (H >= 174 && H <= 206 && S >= 0.44 && V >= 0.44 && minBlk <= 50) bCynMask[i] = 1;
        }
      }

      const bossDigitBadges = [];
      const colorMasks = [
        { color: 'red', mask: bRedMask },
        { color: 'yel', mask: bYelMask },
        { color: 'cyn', mask: bCynMask },
      ];
      const bVis = new Uint8Array(totalPx);
      for (const cm of colorMasks) {
        bVis.fill(0);
        for (let y = topBarCutoff + 4; y < h - 5; y++) {
          for (let x = 4; x < w - 5; x++) {
            const si = y * w + x;
            if (!cm.mask[si] || bVis[si]) continue;
            let head = 0, tail = 0;
            queueX[tail] = x; queueY[tail] = y; tail++;
            bVis[si] = 1;
            let cnt = 0, sxB = 0, syB = 0, minX = x, maxX = x, minY = y, maxY = y;
            while (head < tail) {
              const cxp = queueX[head], cyp = queueY[head]; head++;
              cnt++; sxB += cxp; syB += cyp;
              if (cxp < minX) minX = cxp; if (cxp > maxX) maxX = cxp;
              if (cyp < minY) minY = cyp; if (cyp > maxY) maxY = cyp;
              for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                  const nx = cxp + dx, ny = cyp + dy;
                  if (nx < 3 || nx >= w - 3 || ny < topBarCutoff + 2 || ny >= h - 3) continue;
                  const ni = ny * w + nx;
                  if (cm.mask[ni] && !bVis[ni]) { bVis[ni] = 1; queueX[tail] = nx; queueY[tail] = ny; tail++; }
                }
              }
            }
            const bw = maxX - minX + 1, bh = maxY - minY + 1;
            const minCnt = cm.color === 'cyn' ? 10 : 12;
            if (cnt < minCnt || cnt > 220 || bw < 3 || bh < 5 || bw > w * 0.13 || bh > w * 0.11) continue;

            const dcx = sxB / cnt, dcy = syB / cnt;
            const du = dcx / w, dv = dcy / h;

            // Exclude digits belonging to off-map Shields/Bitons outside the walls, HP-bar mobs, bosses, or gimmicks
            if (isOffMapShieldNearWall(du, dv)) continue;
            if (enemies.some((e) => Math.hypot(e.u - du, (e.v - dv) * aspectVH) < (e.radiusPct / 100) * 1.08 + 0.015)) continue;
            if (rejected.gimmicks.some((g) => Math.hypot(g.u - du, (g.v - dv) * aspectVH) < (g.radiusPct / 100) * 1.55 + 0.032)) continue;
            if (rejected.allies.some((a) => Math.hypot(a.u - du, (a.v - dv) * aspectVH) < (a.radiusPct / 100) * 1.2 + 0.02)) continue;

            // Exclude small cyan numbers sitting on player ally "1st"/"2nd"/"3rd"/"4th" labels
            let allyTextNear = 0;
            for (let yy = Math.max(topBarCutoff, Math.round(dcy - w * 0.075)); yy <= Math.min(h - 2, Math.round(dcy + w * 0.02)); yy += 2) {
              for (let xx = Math.max(2, Math.round(dcx - w * 0.065)); xx <= Math.min(w - 3, Math.round(dcx + w * 0.065)); xx += 2) {
                const ii = yy * w + xx;
                if (hsvH[ii] >= 305 && hsvH[ii] <= 345 && hsvS[ii] >= 0.38 && hsvV[ii] >= 0.58) allyTextNear++;
              }
            }
            if (allyTextNear >= 6) continue;

            bossDigitBadges.push({ color: cm.color, cx: dcx, cy: dcy, minX, maxX, minY, maxY });
          }
        }
      }

      // Cluster uncovered countdown badges within a tight boss-diameter reach (~21% arena width)
      const bUsed = new Uint8Array(bossDigitBadges.length);
      const maxLinkPx = w * 0.21;
      for (let i = 0; i < bossDigitBadges.length; i++) {
        if (bUsed[i]) continue;
        const cluster = [bossDigitBadges[i]];
        bUsed[i] = 1;
        for (let head = 0; head < cluster.length; head++) {
          const a = cluster[head];
          for (let j = 0; j < bossDigitBadges.length; j++) {
            if (bUsed[j]) continue;
            const bCand = bossDigitBadges[j];
            if (Math.hypot(a.cx - bCand.cx, a.cy - bCand.cy) > maxLinkPx) continue;
            // Prevent chaining into a distant ally/mob beyond a single Boss footprint (<= 29% width)
            let nMinX = bCand.minX, nMaxX = bCand.maxX, nMinY = bCand.minY, nMaxY = bCand.maxY;
            for (const m of cluster) {
              if (m.minX < nMinX) nMinX = m.minX; if (m.maxX > nMaxX) nMaxX = m.maxX;
              if (m.minY < nMinY) nMinY = m.minY; if (m.maxY > nMaxY) nMaxY = m.maxY;
            }
            if (Math.max(nMaxX - nMinX + 1, nMaxY - nMinY + 1) > w * 0.27) continue;
            bUsed[j] = 1;
            cluster.push(bCand);
          }
        }

        if (cluster.length < 3) continue;
        let hasCyn = false, hasWarm = false;
        let cMinX = Infinity, cMaxX = -Infinity, cMinY = Infinity, cMaxY = -Infinity;
        for (const db of cluster) {
          if (db.color === 'cyn') hasCyn = true;
          else hasWarm = true;
          if (db.minX < cMinX) cMinX = db.minX; if (db.maxX > cMaxX) cMaxX = db.maxX;
          if (db.minY < cMinY) cMinY = db.minY; if (db.maxY > cMaxY) cMaxY = db.maxY;
        }
        const spanW = cMaxX - cMinX + 1;
        const spanH = cMaxY - cMinY + 1;
        const spanMax = Math.max(spanW, spanH);
        // Require a true 2D Boss constellation (both wide AND tall, never a compact horizontal Shield like "11 2"!)
        const isBossColors = (hasCyn && hasWarm) || cluster.length >= 4;
        if (!isBossColors || spanW < w * 0.13 || spanH < w * 0.085 || spanMax > w * 0.27) continue;

        const midX = (cMinX + cMaxX) / 2;
        const midY = (cMinY + cMaxY) / 2;

        // Verify real Boss sprite edge density AND reject Transparent / Phantom ("透明化") bosses
        // (transparent bosses fade into pastel washed-out mist over the floor: non-timer/non-warp vividS45 < 12%
        //  AND (pastel165 >= 56% OR grad28 < 31%), vs real bosses vividS45 = 32-55% or pastel165 = 40% (Light B6)!)
        const checkR = Math.round(Math.max(w * 0.12, spanMax * 0.55));
        let edgeCnt = 0, grad28Cnt = 0, vividCnt = 0, pastelCnt = 0, totChk = 0, gSumX = 0, gSumY = 0, gSumW = 0;
        for (let yy = Math.max(topBarCutoff, Math.floor(midY - checkR)); yy <= Math.min(h - 2, Math.ceil(midY + checkR)); yy += 2) {
          for (let xx = Math.max(2, Math.floor(midX - checkR)); xx <= Math.min(w - 2, Math.ceil(midX + checkR)); xx += 2) {
            if ((xx - midX) * (xx - midX) + (yy - midY) * (yy - midY) > checkR * checkR) continue;
            const ii = yy * w + xx;
            if (gimmickMask[ii] || allyMask[ii] || bRedMask[ii] || bYelMask[ii] || bCynMask[ii]) continue;
            const H = hsvH[ii], S = hsvS[ii], V = hsvV[ii];
            if (H >= 245 && H <= 325 && S >= 0.35) continue;
            totChk++;
            const g = gradMag[ii];
            if (g >= 20) {
              edgeCnt++;
              gSumX += xx * g; gSumY += yy * g; gSumW += g;
            }
            if (g >= 28) grad28Cnt++;
            if (S >= 0.45 && V >= 0.25) vividCnt++;
            if (luma[ii] >= 165 && S <= 0.45) pastelCnt++;
          }
        }
        if (totChk === 0 || edgeCnt / totChk < 0.16) continue;
        if (vividCnt / totChk < 0.12 && (grad28Cnt / totChk < 0.31 || pastelCnt / totChk >= 0.56)) continue;

        const bx = gSumW > 0 ? clamp(midX * 0.72 + (gSumX / gSumW) * 0.28, w * 0.10, w * 0.90) : clamp(midX, w * 0.10, w * 0.90);
        const by = gSumW > 0 ? clamp(midY * 0.72 + (gSumY / gSumW) * 0.28, topBarCutoff + w * 0.10, h - w * 0.10) : clamp(midY, topBarCutoff + w * 0.10, h - w * 0.10);

        let maxCornerD = 0;
        for (const db of cluster) {
          const corners = [
            [db.minX, db.minY], [db.maxX, db.minY],
            [db.minX, db.maxY], [db.maxX, db.maxY],
          ];
          for (const [cxk, cyk] of corners) {
            const d = Math.hypot(cxk - bx, cyk - by);
            if (d > maxCornerD) maxCornerD = d;
          }
        }
        const bossRadPx = clamp(Math.max(maxCornerD + w * 0.028, w * 0.148), w * 0.140, w * 0.172);
        const bu = Number((bx / w).toFixed(4));
        const bv = Number((by / h).toFixed(4));
        const bRPct = Number(((bossRadPx / w) * 100).toFixed(2));

        if (!enemies.some((e) => Math.hypot(e.u - bu, (e.v - bv) * aspectVH) < ((e.radiusPct + bRPct) / 100) * 0.55)) {
          enemies.push({
            id: 'boss_tm_' + (enemies.length + 1) + '_' + Math.round(bu * 1000),
            u: bu,
            v: bv,
            radiusPct: bRPct,
            kind: 'boss',
            anchoredByBossTimers: true,
            auto: true,
          });
        }
      }
    }

    // 6D. Independent Attack-Timer Anchor (Shields, Bitons & HP-Bar-Less Enemies):
    // Scans uncovered arena regions for compact clusters of bold crimson-red attack countdown
    // digits framed by dark outlines (e.g. "11", "1"), excluding gimmicks, allies, off-map shields, & already-detected enemies.
    const timerPx = new Uint8Array(totalPx);
    for (let y = topBarCutoff + 3; y < h - 4; y++) {
      for (let x = 4; x < w - 4; x++) {
        const i = y * w + x;
        if (gimmickMask[i] || allyMask[i]) continue;
        const H = hsvH[i], S = hsvS[i], V = hsvV[i];
        if ((H <= 14 || H >= 348) && S >= 0.66 && V >= 0.54) {
          const hasBlackOutline =
            luma[i - 1] <= 40 || luma[i + 1] <= 40 || luma[i - w] <= 40 || luma[i + w] <= 40 ||
            luma[i - 2] <= 40 || luma[i + 2] <= 40 || luma[i - 2 * w] <= 40 || luma[i + 2 * w] <= 40;
          if (hasBlackOutline) timerPx[i] = 1;
        }
      }
    }

    const timerVis = new Uint8Array(totalPx);
    for (let y = topBarCutoff + 4; y < h - 5; y++) {
      for (let x = 4; x < w - 5; x++) {
        const si = y * w + x;
        if (!timerPx[si] || timerVis[si]) continue;

        let head = 0, tail = 0;
        queueX[tail] = x; queueY[tail] = y; tail++;
        timerVis[si] = 1;
        let cnt = 0, sxT = 0, syT = 0, minX = x, maxX = x, minY = y, maxY = y;

        while (head < tail) {
          const cx = queueX[head], cy = queueY[head]; head++;
          cnt++; sxT += cx; syT += cy;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
          // 7x7 neighborhood merges multi-digit timers like "11" into one cluster
          for (let dy = -3; dy <= 3; dy++) {
            for (let dx = -3; dx <= 3; dx++) {
              const nx = cx + dx, ny = cy + dy;
              if (nx < 3 || nx >= w - 3 || ny < topBarCutoff + 2 || ny >= h - 3) continue;
              const ni = ny * w + nx;
              if (timerPx[ni] && !timerVis[ni]) {
                timerVis[ni] = 1; queueX[tail] = nx; queueY[tail] = ny; tail++;
              }
            }
          }
        }

        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        // Bold attack countdown digit(s): compact thin stroke cluster (9..220px, ~3%..14% arena width)
        if (cnt < 9 || cnt > 220 || bw < 3 || bh < 6 || bw > w * 0.14 || bh > w * 0.12) continue;

        // Reject solid red blobs (like Healing Hearts or thick red ally outfits):
        // Genuine countdown digits are thin strokes where >= 60% of matching vivid-red pixels in the box touch a black outline!
        let allRedInBox = 0;
        for (let yy = Math.max(topBarCutoff, minY - 1); yy <= Math.min(h - 2, maxY + 1); yy++) {
          for (let xx = Math.max(2, minX - 1); xx <= Math.min(w - 2, maxX + 1); xx++) {
            const ii = yy * w + xx;
            if ((hsvH[ii] <= 14 || hsvH[ii] >= 348) && hsvS[ii] >= 0.66 && hsvV[ii] >= 0.54) allRedInBox++;
          }
        }
        if (allRedInBox > 0 && cnt / allRedInBox < 0.60) continue;

        const tcx = sxT / cnt, tcy = syT / cnt;
        const tu = tcx / w, tv = tcy / h;

        // Ignore off-map Shields / Bitons whose actual body sits completely OUTSIDE the calibrated arena walls
        // (e.g. top-edge stage gimmick Bitons poking only their "2 11" countdown numbers below the Boss HP bar!)
        if (isOffMapShieldNearWall(tu, tv)) continue;

        // Skip only if the timer actually belongs INSIDE an existing detected enemy, confirmed ally, or rejected gimmick
        // (tight 1.04r + 0.012 halo so shields nestled between nearby mobs like 4 Puiyos are never swallowed!)
        if (enemies.some((e) => Math.hypot(e.u - tu, (e.v - tv) * aspectVH) < (e.radiusPct / 100) * 1.04 + 0.012)) continue;
        if (rejected.gimmicks.some((g) => Math.hypot(g.u - tu, (g.v - tv) * aspectVH) < (g.radiusPct / 100) * 1.15 + 0.02)) continue;
        if (rejected.allies.some((a) => a.similarity >= 0.75 && Math.hypot(a.u - tu, (a.v - tv) * aspectVH) < (a.radiusPct / 100) * 1.2 + 0.02)) continue;

        // Reject if surrounded by pink/magenta "1st"/"3rd"/"4th" player ally text right above
        let pinkTextAbove = 0;
        for (let yy = Math.max(topBarCutoff, Math.round(tcy - w * 0.095)); yy <= Math.round(tcy + w * 0.02); yy += 2) {
          for (let xx = Math.max(2, Math.round(tcx - w * 0.075)); xx <= Math.min(w - 3, Math.round(tcx + w * 0.075)); xx += 2) {
            const ii = yy * w + xx;
            if (hsvH[ii] >= 305 && hsvH[ii] <= 342 && hsvS[ii] >= 0.40 && hsvV[ii] >= 0.60) pinkTextAbove++;
          }
        }
        if (pinkTextAbove >= 6) continue;

        // Flood contiguous high-contrast sprite pixels starting from the attack timer (with tight box
        // excluding already-detected enemies) so the circle centers on the FULL shield body (not just the left "11")!
        floodVis.fill(0);
        let shHead = 0, shTail = 0;
        const shBoxR = Math.round(w * 0.098);
        const shThresh = scoreThresh * 0.72;
        const shMinX = Math.max(2, Math.round(tcx - shBoxR));
        const shMaxX = Math.min(w - 3, Math.round(tcx + shBoxR));
        const shMinY = Math.max(topBarCutoff, Math.round(tcy - shBoxR));
        const shMaxY = Math.min(h - 3, Math.round(tcy + shBoxR));

        for (let yy = Math.max(shMinY, minY - 2); yy <= Math.min(shMaxY, maxY + 2); yy++) {
          for (let xx = Math.max(shMinX, minX - 2); xx <= Math.min(shMaxX, maxX + 2); xx++) {
            const ii = yy * w + xx;
            if (!gimmickMask[ii] && (spriteScore[ii] >= shThresh || timerPx[ii]) && !floodVis[ii]) {
              floodVis[ii] = 1; fqx[shTail] = xx; fqy[shTail] = yy; shTail++;
            }
          }
        }

        const shXs = [], shYs = [];
        while (shHead < shTail) {
          const cxp = fqx[shHead], cyp = fqy[shHead]; shHead++;
          shXs.push(cxp); shYs.push(cyp);
          for (let dy = -1; dy <= 1; dy++) {
            const ny = cyp + dy;
            if (ny < shMinY || ny > shMaxY) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const nx = cxp + dx;
              if (nx < shMinX || nx > shMaxX) continue;
              const ni = ny * w + nx;
              if (!floodVis[ni] && !gimmickMask[ni] && spriteScore[ni] >= shThresh) {
                // Do not bleed into already-detected neighboring enemies
                const nu = nx / w, nv = ny / h;
                if (enemies.some((e) => Math.hypot(e.u - nu, (e.v - nv) * aspectVH) < (e.radiusPct / 100) * 0.98)) continue;
                floodVis[ni] = 1; fqx[shTail] = nx; fqy[shTail] = ny; shTail++;
              }
            }
          }
        }
        if (shXs.length < 22) continue;

        shXs.sort((a, b) => a - b);
        shYs.sort((a, b) => a - b);
        const scx = clamp((shXs[Math.floor(shXs.length * 0.08)] + shXs[Math.floor(shXs.length * 0.92)]) / 2, w * 0.06, w * 0.94);
        const scy = clamp((shYs[Math.floor(shYs.length * 0.08)] + shYs[Math.floor(shYs.length * 0.92)]) / 2, topBarCutoff + 10, h - 10);
        const shSpanW = shXs[Math.floor(shXs.length * 0.92)] - shXs[Math.floor(shXs.length * 0.08)];
        const shSpanH = shYs[Math.floor(shYs.length * 0.92)] - shYs[Math.floor(shYs.length * 0.08)];
        const shEqR = Math.sqrt(shXs.length / Math.PI);
        const shieldRPct = Number(clamp(((Math.max(shSpanW, shSpanH) * 0.46 * 0.55 + shEqR * 0.45) / w) * 100, 6.4, 8.4).toFixed(2));
        const su = Number((scx / w).toFixed(4));
        const sv = Number((scy / h).toFixed(4));

        // Reject Transparent / Phantom ("透明化") enemies whose timers float over washed-out translucent floor:
        // Require real solid AND chromatically saturated non-digit sprite mass inside the candidate circle
        // (real solid orbs/shields/knights: sat32 = 32-67%; transparent bosses: sat32 = 4-5%!)
        const chkRad = Math.max(7, Math.round(w * 0.056));
        const chkRad2 = chkRad * chkRad;
        let nonTimerTot = 0, nonTimerSolid = 0, nonTimerSat32 = 0;
        for (let dy = -chkRad; dy <= chkRad; dy += 2) {
          const yy = Math.round(scy) + dy;
          if (yy < topBarCutoff || yy >= h - 2) continue;
          for (let dx = -chkRad; dx <= chkRad; dx += 2) {
            if (dx * dx + dy * dy > chkRad2) continue;
            const xx = Math.round(scx) + dx;
            if (xx < 2 || xx >= w - 2) continue;
            const ii = yy * w + xx;
            if (timerPx[ii] || gimmickMask[ii] || allyMask[ii]) continue;
            nonTimerTot++;
            if (spriteScore[ii] >= scoreThresh * 0.90) nonTimerSolid++;
            if (hsvS[ii] >= 0.32 && hsvV[ii] >= 0.25) nonTimerSat32++;
          }
        }
        if (nonTimerTot > 0 && (nonTimerSolid / nonTimerTot < 0.24 || nonTimerSat32 / nonTimerTot < 0.18)) continue;

        // Remove any mistaken ally tag on this confirmed attack-timer shield
        rejected.allies = rejected.allies.filter((a) => Math.hypot(a.u - su, (a.v - sv) * aspectVH) > 0.08);

        if (!enemies.some((e) => Math.hypot(e.u - su, (e.v - sv) * aspectVH) < ((e.radiusPct + shieldRPct) / 100) * 0.68)) {
          enemies.push({
            id: 'e_sh_' + (enemies.length + 1) + '_' + Math.round(su * 1000),
            u: su,
            v: sv,
            radiusPct: shieldRPct,
            kind: 'enemy',
            anchoredByTimer: true,
            auto: true,
          });
        }
      }
    }

    // 7. POST-PASS A: Countdown-Bounded Hitbox Refinement
    // In Monster Strike, an enemy's hitbox circle encloses all of its attack countdown numbers
    // (bold black-outlined red, yellow/gold, or cyan digits).
    if (enemies.length > 0) {
      const hpBarMask = new Uint8Array(totalPx);
      for (const bar of hpBars) {
        const bx0 = Math.max(0, Math.floor((bar.u - bar.widthFrac * 0.72) * w));
        const bx1 = Math.min(w - 1, Math.ceil((bar.u + bar.widthFrac * 0.72) * w));
        const by0 = Math.max(0, Math.floor(bar.vTop * h - 4));
        const by1 = Math.min(h - 1, Math.ceil(bar.vCenter * h + 6));
        for (let yy = by0; yy <= by1; yy++) {
          for (let xx = bx0; xx <= bx1; xx++) hpBarMask[yy * w + xx] = 1;
        }
      }

      const allDigitMask = new Uint8Array(totalPx);
      for (let y = topBarCutoff + 3; y < h - 4; y++) {
        for (let x = 4; x < w - 4; x++) {
          const i = y * w + x;
          if (gimmickMask[i] || hpBarMask[i]) continue;
          const H = hsvH[i], S = hsvS[i], V = hsvV[i];
          const isRedD = (H <= 16 || H >= 345) && S >= 0.58 && V >= 0.44;
          const isYelD = H >= 36 && H <= 65 && S >= 0.58 && V >= 0.58;
          const isCynD = H >= 170 && H <= 204 && S >= 0.54 && V >= 0.52;
          if (isRedD || isYelD || isCynD) {
            const hasBlk =
              luma[i - 1] <= 46 || luma[i + 1] <= 46 || luma[i - w] <= 46 || luma[i + w] <= 46 ||
              luma[i - 2] <= 46 || luma[i + 2] <= 46 || luma[i - 2 * w] <= 46 || luma[i + 2 * w] <= 46;
            if (hasBlk) allDigitMask[i] = 1;
          }
        }
      }

      const dVis = new Uint8Array(totalPx);
      const digitBadges = [];
      for (let y = topBarCutoff + 4; y < h - 5; y++) {
        for (let x = 4; x < w - 5; x++) {
          const si = y * w + x;
          if (!allDigitMask[si] || dVis[si]) continue;
          let head = 0, tail = 0;
          queueX[tail] = x; queueY[tail] = y; tail++;
          dVis[si] = 1;
          let cnt = 0, sxD = 0, syD = 0, minX = x, maxX = x, minY = y, maxY = y;
          while (head < tail) {
            const cxp = queueX[head], cyp = queueY[head]; head++;
            cnt++; sxD += cxp; syD += cyp;
            if (cxp < minX) minX = cxp; if (cxp > maxX) maxX = cxp;
            if (cyp < minY) minY = cyp; if (cyp > maxY) maxY = cyp;
            for (let dy = -2; dy <= 2; dy++) {
              for (let dx = -2; dx <= 2; dx++) {
                const nx = cxp + dx, ny = cyp + dy;
                if (nx < 3 || nx >= w - 3 || ny < topBarCutoff + 2 || ny >= h - 3) continue;
                const ni = ny * w + nx;
                if (allDigitMask[ni] && !dVis[ni]) { dVis[ni] = 1; queueX[tail] = nx; queueY[tail] = ny; tail++; }
              }
            }
          }
          const bw = maxX - minX + 1, bh = maxY - minY + 1;
          if (cnt >= 10 && cnt <= 170 && bw >= 3 && bh >= 5 && bw <= w * 0.12 && bh <= w * 0.10) {
            digitBadges.push({ cx: sxD / cnt, cy: syD / cnt, minX, maxX, minY, maxY });
          }
        }
      }

      // Assign each countdown digit badge to its strictly nearest enemy within reach
      const ownedTimers = enemies.map(() => []);
      for (const db of digitBadges) {
        let bestIdx = -1, bestDist = Infinity, secondDist = Infinity;
        for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
          const en = enemies[eIdx];
          const ex = en.u * w, ey = en.v * h, er = (en.radiusPct / 100) * w;
          // For HP-bar mobs, countdown numbers sit inside/near the mob body above the HP bar
          // (never way above the mob's top edge where an ally character may stand!)
          if (en.hpBarVTop) {
            if (db.cy > en.hpBarVTop * h + 1) continue;
            if (db.cy < ey - er * 0.85) continue;
          }
          const d = Math.hypot(db.cx - ex, db.cy - ey);
          const maxReach = en.anchoredByHpBar ? er * 1.15 + 3 : er * 1.42 + 6;
          if (d <= maxReach) {
            if (d < bestDist) { secondDist = bestDist; bestDist = d; bestIdx = eIdx; }
            else if (d < secondDist) { secondDist = d; }
          }
        }
        // Only assign if unambiguously owned by this enemy
        if (bestIdx >= 0 && bestDist <= secondDist * 0.88) {
          ownedTimers[bestIdx].push(db);
        }
      }

      // Gently recenter/expand each enemy so all owned countdown digits sit inside its hitbox circle
      for (let eIdx = 0; eIdx < enemies.length; eIdx++) {
        const timers = ownedTimers[eIdx];
        if (!timers.length) continue;
        const en = enemies[eIdx];
        // Constellation-anchored Bosses are already tightly centered & bounded by their verified Boss timers
        if (en.anchoredByBossTimers) continue;
        let ex = en.u * w;
        let ey = en.v * h;
        let er = (en.radiusPct / 100) * w;

        // Compute bounding box of owned timers
        let tMinX = Infinity, tMaxX = -Infinity, tMinY = Infinity, tMaxY = -Infinity;
        for (const t of timers) {
          if (t.minX < tMinX) tMinX = t.minX;
          if (t.maxX > tMaxX) tMaxX = t.maxX;
          if (t.minY < tMinY) tMinY = t.minY;
          if (t.maxY > tMaxY) tMaxY = t.maxY;
        }

        // For non-HP-bar shields/bosses with >= 2 countdowns (e.g. Shield "11"+"2", Boss "1","5","7","9"),
        // nudge center smoothly toward the timer cluster midpoint so all timers sit symmetrically inside!
        if (!en.anchoredByHpBar && timers.length >= 2) {
          const tMidX = (tMinX + tMaxX) / 2;
          const tMidY = (tMinY + tMaxY) / 2;
          const maxShift = er * 0.28;
          ex = clamp(ex + clamp((tMidX - ex) * 0.45, -maxShift, maxShift), er * 0.6, w - er * 0.6);
          ey = clamp(ey + clamp((tMidY - ey) * 0.45, -maxShift, maxShift), topBarCutoff + er * 0.5, h - er * 0.5);
        }

        // Compute minimum radius needed to enclose every owned countdown's outer corners (+2px margin)
        let reqR = er;
        for (const t of timers) {
          const corners = [
            [t.minX, t.minY], [t.maxX, t.minY],
            [t.minX, t.maxY], [t.maxX, t.maxY],
          ];
          for (const [cxk, cyk] of corners) {
            const d = Math.hypot(cxk - ex, cyk - ey) + 2;
            if (d > reqR) reqR = d;
          }
        }

        const maxAllowedR = (en.anchoredByWeakPoint || en.anchoredByBossTimers)
          ? w * 0.188
          : en.anchoredByTimer
          ? w * 0.088
          : Math.min(w * 0.152, er * 1.24);
        const newR = clamp(reqR, er, maxAllowedR);

        if (newR > er + 0.5) {
          er = newR;
          if (en.anchoredByHpBar && en.hpBarVCenter) {
            ey = clamp(en.hpBarVCenter * h - er * 0.96, topBarCutoff + er * 0.45, h - er * 0.45);
          }
        }

        en.u = Number(clamp(ex / w, 0.04, 0.96).toFixed(4));
        en.v = Number(clamp(ey / h, 0.04, 0.96).toFixed(4));
        en.radiusPct = Number(clamp((er / w) * 100, 5.8, 18.8).toFixed(2));
        en.kind = en.radiusPct >= 14.2 || en.kind === 'boss' || en.anchoredByBossTimers ? 'boss' : 'enemy';
        en._minTimerR = en.radiusPct;
      }
    }

    // 8A. POST-PASS B1: Prototype Template-Matching Clone Discovery & Hitbox Copy
    // ("Identify cleanest enemy prototype -> find all clones across the arena -> copy exact hitbox & place")
    // Uses countdown-digit-downweighted 3-channel RGB Zero-Mean Normalized Cross-Correlation (RGB-ZNCC),
    // which is invariant to brightness-pulsing animations and partial overlaps by gimmicks/allies!
    if (enemies.length >= 1) {
      const protoOrder = enemies
        .map((en, idx) => ({ en, idx }))
        .filter(({ en }) => en.kind !== 'boss' && !en.anchoredByWeakPoint && en.radiusPct >= 5.6 && en.radiusPct <= 13.5)
        .sort((a, b) => {
          // Prefer HP-bar-anchored prototypes first; among timer-anchored prototypes prefer tightest clean circle (e.g. E2)
          const hpA = a.en.anchoredByHpBar ? 0 : 1;
          const hpB = b.en.anchoredByHpBar ? 0 : 1;
          if (hpA !== hpB) return hpA - hpB;
          return a.en.radiusPct - b.en.radiusPct;
        });

      const claimedByProto = new Set();
      const newlyStamped = [];

      for (const { en: proto } of protoOrder) {
        if (claimedByProto.has(proto.id)) continue;

        const rPx = (proto.radiusPct / 100) * w;
        const tplR = clamp(Math.round(rPx * 0.86), 8, 26);
        const pcx = Math.round(proto.u * w);
        const pcy = Math.round(proto.v * h);
        if (pcx < Math.round(tplR * 0.5) || pcx >= w - Math.round(tplR * 0.5) || pcy < Math.round(tplR * 0.5) || pcy >= h - Math.round(tplR * 0.5)) continue;

        // Build compact stride-2 circular RGB template (down-weighting countdown digit pixels and skipping
        // out-of-bounds / allyMask pixels so edge mobs & ally-overlapped mobs like Battle 4 E4 still match cleanly!)
        const offDx = [], offDy = [], tplRCh = [], tplGCh = [], tplBCh = [], tplW = [];
        let wSum = 0, mR = 0, mG = 0, mB = 0, protoFgCnt = 0, protoBodyCnt = 0;
        const tplR2 = tplR * tplR;
        for (let dy = -tplR; dy <= tplR; dy += 2) {
          const py = pcy + dy;
          if (py < 1 || py >= h - 1) continue;
          for (let dx = -tplR; dx <= tplR; dx += 2) {
            if (dx * dx + dy * dy > tplR2) continue;
            const px = pcx + dx;
            if (px < 1 || px >= w - 1) continue;
            const ii = py * w + px;
            if (allyMask[ii]) continue;
            const p = ii * 4;
            const r = data[p], g = data[p + 1], b = data[p + 2];
            const H = hsvH[ii], S = hsvS[ii], V = hsvV[ii];
            const isCountdownPx =
              ((H <= 14 || H >= 348) && S >= 0.65 && V >= 0.48) ||
              (H >= 38 && H <= 64 && S >= 0.65 && V >= 0.60) ||
              (H >= 158 && H <= 206 && S >= 0.45 && V >= 0.45);
            const wt = isCountdownPx ? 0.28 : 1.0;
            if (!isCountdownPx) {
              protoBodyCnt++;
              if (spriteScore[ii] >= scoreThresh * 0.78) protoFgCnt++;
            }
            offDx.push(dx); offDy.push(dy);
            tplRCh.push(r); tplGCh.push(g); tplBCh.push(b);
            tplW.push(wt);
            mR += r * wt; mG += g * wt; mB += b * wt;
            wSum += wt;
          }
        }
        // Require a real solid textured monster sprite as prototype (NEVER template-match empty floor or transparent ghosts!)
        if (offDx.length < 28 || wSum <= 0) continue;
        if (protoBodyCnt > 0 && protoFgCnt / protoBodyCnt < 0.30) continue;
        mR /= wSum; mG /= wSum; mB /= wSum;

        const nPts = offDx.length;
        const zR = new Float32Array(nPts);
        const zG = new Float32Array(nPts);
        const zB = new Float32Array(nPts);
        let normA2 = 0;
        for (let k = 0; k < nPts; k++) {
          const dr = tplRCh[k] - mR, dg = tplGCh[k] - mG, db = tplBCh[k] - mB;
          zR[k] = dr; zG[k] = dg; zB[k] = db;
          normA2 += tplW[k] * (dr * dr + dg * dg + db * db);
        }
        const normA = Math.sqrt(normA2);
        if (normA / Math.sqrt(wSum) < 32) continue;

        const protoSig = extractPatchSignature(data, w, h, pcx, pcy, tplR);
        if (!protoSig) continue;

        // Rotation-invariant 3-ring radial RGB profile (inner / mid / outer annuli)
        function extractRadialProfile(cx, cy) {
          const sumR = [0, 0, 0], sumG = [0, 0, 0], sumB = [0, 0, 0], cntR = [0, 0, 0];
          const r1 = tplR * 0.38, r2 = tplR * 0.72;
          for (let k = 0; k < nPts; k++) {
            const nx = cx + offDx[k], ny = cy + offDy[k];
            if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
            const ii = ny * w + nx;
            if (allyMask[ii]) continue;
            const dist = Math.hypot(offDx[k], offDy[k]);
            const ring = dist <= r1 ? 0 : dist <= r2 ? 1 : 2;
            const p = ii * 4;
            sumR[ring] += data[p]; sumG[ring] += data[p + 1]; sumB[ring] += data[p + 2];
            cntR[ring]++;
          }
          const vec = new Float32Array(9);
          for (let rg = 0; rg < 3; rg++) {
            const c = cntR[rg] || 1;
            vec[rg * 3] = sumR[rg] / c;
            vec[rg * 3 + 1] = sumG[rg] / c;
            vec[rg * 3 + 2] = sumB[rg] / c;
          }
          return vec;
        }
        const protoRad = extractRadialProfile(pcx, pcy);

        function radialCosineSim(a, b) {
          let dot = 0, na = 0, nb = 0;
          for (let k = 0; k < 9; k++) { dot += a[k] * b[k]; na += a[k] * a[k]; nb += b[k] * b[k]; }
          return dot / (Math.sqrt(na * nb) + 1e-6);
        }

        function evalTemplateAt(cx, cy) {
          let cR = 0, cG = 0, cB = 0, activeW = 0, fgCnt = 0, bodyCnt = 0;
          for (let k = 0; k < nPts; k++) {
            const nx = cx + offDx[k], ny = cy + offDy[k];
            if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
            const ii = ny * w + nx;
            if (allyMask[ii]) continue;
            const p = ii * 4;
            const wt = tplW[k];
            cR += data[p] * wt; cG += data[p + 1] * wt; cB += data[p + 2] * wt;
            activeW += wt;
            if (wt > 0.5) {
              bodyCnt++;
              if (spriteScore[ii] >= scoreThresh * 0.78) fgCnt++;
            }
          }
          if (activeW < wSum * 0.55 || (bodyCnt > 0 && fgCnt / bodyCnt < 0.28)) {
            return { zncc: -1, rgbDist: 999 };
          }
          cR /= activeW; cG /= activeW; cB /= activeW;
          const rgbDist = Math.hypot(cR - mR, cG - mG, cB - mB);
          if (rgbDist > 115) return { zncc: -1, rgbDist };

          let dot = 0, normB2 = 0, normAsub2 = 0;
          for (let k = 0; k < nPts; k++) {
            const nx = cx + offDx[k], ny = cy + offDy[k];
            if (nx < 1 || nx >= w - 1 || ny < 1 || ny >= h - 1) continue;
            const ii = ny * w + nx;
            if (allyMask[ii]) continue;
            const p = ii * 4;
            const dr = data[p] - cR, dg = data[p + 1] - cG, db = data[p + 2] - cB;
            const wt = tplW[k];
            dot += wt * (zR[k] * dr + zG[k] * dg + zB[k] * db);
            normB2 += wt * (dr * dr + dg * dg + db * db);
            normAsub2 += wt * (zR[k] * zR[k] + zG[k] * zG[k] + zB[k] * zB[k]);
          }
          if (Math.sqrt(normB2 / activeW) < 28) return { zncc: -1, rgbDist };
          const zncc = dot / (Math.sqrt(normAsub2 * normB2) + 1e-6);
          return { zncc, rgbDist };
        }

        // Fast coarse scan (stride 2px so razor-sharp circular spikes never fall between grid steps,
        // and allow scanning close to bottom/top walls so edge mobs like Battle 4 E4/E5 match cleanly!)
        const coarseHits = [];
        const edgePad = Math.max(4, Math.round(tplR * 0.55));
        const minX = edgePad, maxX = w - edgePad - 1;
        const minY = Math.max(edgePad, topBarCutoff + 4), maxY = h - edgePad - 1;
        const probeR = Math.max(3, Math.round(tplR * 0.50));
        for (let cy = minY; cy <= maxY; cy += 2) {
          for (let cx = minX; cx <= maxX; cx += 2) {
            if (gimmickMask[cy * w + cx] || allyMask[cy * w + cx]) continue;
            // Fast 5-point mean RGB rejector (>90% of floor skipped in 5 array lookups)
            const p0 = (cy * w + cx) * 4;
            const p1 = (cy * w + clamp(cx - probeR, 1, w - 2)) * 4;
            const p2 = (cy * w + clamp(cx + probeR, 1, w - 2)) * 4;
            const p3 = (clamp(cy - probeR, 1, h - 2) * w + cx) * 4;
            const p4 = (clamp(cy + probeR, 1, h - 2) * w + cx) * 4;
            const qR = (data[p0] + data[p1] + data[p2] + data[p3] + data[p4]) * 0.2;
            const qG = (data[p0 + 1] + data[p1 + 1] + data[p2 + 1] + data[p3 + 1] + data[p4 + 1]) * 0.2;
            const qB = (data[p0 + 2] + data[p1 + 2] + data[p2 + 2] + data[p3 + 2] + data[p4 + 2]) * 0.2;
            if (Math.abs(qR - mR) + Math.abs(qG - mG) + Math.abs(qB - mB) > 260) continue;

            const { zncc, rgbDist } = evalTemplateAt(cx, cy);
            if (zncc >= 0.44 && rgbDist <= 112) {
              coarseHits.push({ cx, cy, zncc, rgbDist });
            }
          }
        }

        if (coarseHits.length === 0) continue;
        coarseHits.sort((a, b) => b.zncc - a.zncc);

        // Local 1px refinement + NMS
        const peaks = [];
        const nmsDist = rPx * 1.45;
        for (const hCand of coarseHits) {
          if (peaks.some((pk) => Math.hypot(pk.cx - hCand.cx, pk.cy - hCand.cy) < nmsDist)) continue;
          let bestX = hCand.cx, bestY = hCand.cy, bestZ = hCand.zncc, bestD = hCand.rgbDist;
          for (let dy = -2; dy <= 2; dy++) {
            const ny = hCand.cy + dy;
            if (ny < minY || ny > maxY) continue;
            for (let dx = -2; dx <= 2; dx++) {
              const nx = hCand.cx + dx;
              if (nx < minX || nx > maxX) continue;
              const res = evalTemplateAt(nx, ny);
              if (res.zncc > bestZ) { bestZ = res.zncc; bestD = res.rgbDist; bestX = nx; bestY = ny; }
            }
          }

          // Check circularly-smoothed 12-bin hue + rotation-invariant 3-ring radial RGB similarity
          // (handles spinning/pulsing dark-phase orbs like Battle 5's E4 and Top-Right Orb!)
          const pkSig = extractPatchSignature(data, w, h, bestX, bestY, tplR);
          if (!pkSig) continue;
          let sDot = 0, sNormA = 0, sNormB = 0;
          for (let k = 0; k < 12; k++) {
            const kPrev = (k + 11) % 12, kNext = (k + 1) % 12;
            const aS = protoSig.hueHist[kPrev] * 0.25 + protoSig.hueHist[k] * 0.50 + protoSig.hueHist[kNext] * 0.25;
            const bS = pkSig.hueHist[kPrev] * 0.25 + pkSig.hueHist[k] * 0.50 + pkSig.hueHist[kNext] * 0.25;
            sDot += aS * bS;
            sNormA += aS * aS;
            sNormB += bS * bS;
          }
          const smoothHueDot = sDot / (Math.sqrt(sNormA * sNormB) + 1e-6);
          const radSim = radialCosineSim(protoRad, extractRadialProfile(bestX, bestY));
          const strongMatch =
            (bestZ >= 0.66 && smoothHueDot >= 0.42 && bestD <= 106) ||
            (bestZ >= 0.60 && smoothHueDot >= 0.68 && bestD <= 84) ||
            (bestZ >= 0.48 && smoothHueDot >= 0.78 && radSim >= 0.90 && bestD <= 102);
          if (!strongMatch) continue;

          const pku = bestX / w, pkv = bestY / h;
          // Never stamp over a confirmed gimmick center, ally ("1st"/"2nd"/"3rd"/"4th"), or Boss core
          if (allyMask[bestY * w + bestX]) continue;
          if (rejected.gimmicks.some((g) => Math.hypot(g.u - pku, (g.v - pkv) * aspectVH) < (g.radiusPct / 100) * 0.85)) continue;
          if (rejected.allies.some((a) => Math.hypot(a.u - pku, (a.v - pkv) * aspectVH) < (a.radiusPct / 100) * 0.95)) continue;

          if (bestZ < 0.72) {
            let pinkNear = 0;
            for (let yy = Math.max(topBarCutoff, Math.round(bestY - rPx * 0.85)); yy <= Math.min(h - 2, Math.round(bestY - rPx * 0.15)); yy += 2) {
              for (let xx = Math.max(2, Math.round(bestX - rPx * 0.45)); xx <= Math.min(w - 3, Math.round(bestX + rPx * 0.45)); xx += 2) {
                const ii = yy * w + xx;
                if (hsvH[ii] >= 305 && hsvH[ii] <= 345 && hsvS[ii] >= 0.40 && hsvV[ii] >= 0.60) pinkNear++;
              }
            }
            if (pinkNear >= 8) continue;
          }

          peaks.push({ cx: bestX, cy: bestY, u: pku, v: pkv, zncc: bestZ });
        }

        // Associate matched peaks with existing enemies or stamp missing clones with prototype's exact hitbox!
        const family = [proto];
        claimedByProto.add(proto.id);

        for (const pk of peaks) {
          // Skip the prototype itself
          if (Math.hypot(pk.u - proto.u, (pk.v - proto.v) * aspectVH) < (proto.radiusPct / 100) * 0.85) continue;

          // Skip if peak sits inside or heavily overlaps a Boss's hitbox
          if (enemies.some((e) => e.kind === 'boss' && Math.hypot(e.u - pk.u, (e.v - pk.v) * aspectVH) < (e.radiusPct + proto.radiusPct * 0.55) / 100)) {
            continue;
          }

          // Check if an existing non-boss enemy already occupies this clone location
          const existing = enemies.find(
            (e) => e.kind !== 'boss' && Math.hypot(e.u - pk.u, (e.v - pk.v) * aspectVH) < (proto.radiusPct / 100) * 0.92
          );
          if (existing) {
            if (!claimedByProto.has(existing.id)) {
              claimedByProto.add(existing.id);
              family.push(existing);
              // For non-HP-bar clones (timer- or WP-anchored), snap center cleanly to the exact ZNCC template peak!
              if (!existing.anchoredByHpBar && pk.zncc >= 0.50) {
                existing.u = Number(clamp(pk.u, 0.04, 0.96).toFixed(4));
                existing.v = Number(clamp(pk.v, 0.04, 0.96).toFixed(4));
              }
            }
          } else {
            // Check not already stamped by an earlier prototype
            const alreadyStamped = newlyStamped.some(
              (s) => Math.hypot(s.u - pk.u, (s.v - pk.v) * aspectVH) < (proto.radiusPct / 100) * 0.92
            );
            if (!alreadyStamped) {
              const cloneObj = {
                id: 'e_cl_' + (enemies.length + newlyStamped.length + 1) + '_' + Math.round(pk.u * 1000),
                u: Number(clamp(pk.u, 0.04, 0.96).toFixed(4)),
                v: Number(clamp(pk.v, 0.04, 0.96).toFixed(4)),
                radiusPct: proto.radiusPct,
                kind: 'enemy',
                anchoredByHpBar: Boolean(proto.anchoredByHpBar),
                clonedFrom: proto.id,
                auto: true,
              };
              newlyStamped.push(cloneObj);
              family.push(cloneObj);
              claimedByProto.add(cloneObj.id);
            }
          }
        }

        // Unify hitbox radius across the entire template-matched clone family!
        if (family.length >= 2) {
          const origMembers = family.filter((m) => !m.clonedFrom);
          const hpMembers = origMembers.filter((m) => m.anchoredByHpBar);
          const radiiSource = hpMembers.length > 0 ? hpMembers : origMembers.length > 0 ? origMembers : family;
          const radii = radiiSource.map((m) => m.radiusPct).sort((a, b) => a - b);
          // For HP-bar families take median of HP-bar-measured radii (so a Stage-6C 11% fallback guess never inflates clones!);
          // for timer-anchored families (e.g. Battle 5 orbs) take the clean lower-median (25th pct)!
          let unifiedPct;
          if (proto.anchoredByHpBar) {
            const mid = Math.floor(radii.length / 2);
            unifiedPct = radii.length % 2 === 1 ? radii[mid] : (radii[mid - 1] + radii[mid]) / 2;
          } else {
            unifiedPct = radii[Math.floor((radii.length - 1) * 0.25)];
          }
          unifiedPct = Number(unifiedPct.toFixed(2));
          const unifiedPx = (unifiedPct / 100) * w;

          for (const m of family) {
            m.radiusPct = unifiedPct;
            m.kind = unifiedPct >= 14.2 ? 'boss' : 'enemy';
            if (m.anchoredByHpBar && m.hpBarVCenter) {
              const ny = clamp(m.hpBarVCenter * h - unifiedPx * 0.96, topBarCutoff + unifiedPx * 0.45, h - unifiedPx * 0.45);
              m.v = Number((ny / h).toFixed(4));
            }
          }
        }
      }

      for (const st of newlyStamped) enemies.push(st);
    }

    // 8B. POST-PASS B2: Clone Enemy Size Unification (Complete-Linkage Fallback)
    // Catches any remaining HP-bar clone pairs whose inner cores match by color/hue even under heavy overlap
    // (skipping allyMask pixels so an overlapping ally like Battle 4's 3rd ally above E4 never breaks unification!).
    if (enemies.length >= 2) {
      const fixedCoreR = Math.max(7, w * 0.048);
      function extractCleanPatchSig(cx, cy, rad) {
        const hist = new Float32Array(18);
        const hueHist = new Float32Array(12);
        let rSum = 0, gSum = 0, bSum = 0, sSum = 0, count = 0;
        const r2 = rad * rad;
        const x0 = Math.max(0, Math.floor(cx - rad));
        const x1 = Math.min(w - 1, Math.ceil(cx + rad));
        const y0 = Math.max(0, Math.floor(cy - rad));
        const y1 = Math.min(h - 1, Math.ceil(cy + rad));
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            const dx = x - cx, dy = y - cy;
            if (dx * dx + dy * dy > r2) continue;
            const ii = y * w + x;
            if (allyMask[ii]) continue;
            const p = ii * 4;
            const r = data[p], g = data[p + 1], b = data[p + 2];
            const H = hsvH[ii], S = hsvS[ii], V = hsvV[ii];
            if (S > 0.20 && V > 0.16) {
              const hBin = Math.min(11, Math.floor(H / 30));
              hist[hBin] += 1; hueHist[hBin] += 1;
            } else {
              hist[V < 0.33 ? 12 : V < 0.66 ? 13 : 14] += 1;
            }
            hist[V < 0.33 ? 15 : V < 0.66 ? 16 : 17] += 0.5;
            rSum += r; gSum += g; bSum += b; sSum += S; count++;
          }
        }
        if (count < 16) return extractPatchSignature(data, w, h, cx, cy, rad);
        let norm = 0; for (let k = 0; k < hist.length; k++) norm += hist[k] * hist[k];
        norm = Math.sqrt(norm) || 1; for (let k = 0; k < hist.length; k++) hist[k] /= norm;
        let hNorm = 0; for (let k = 0; k < hueHist.length; k++) hNorm += hueHist[k] * hueHist[k];
        hNorm = Math.sqrt(hNorm) || 1; for (let k = 0; k < hueHist.length; k++) hueHist[k] /= hNorm;
        return { hist, hueHist, meanR: rSum / count, meanG: gSum / count, meanB: bSum / count, meanSat: sSum / count, count };
      }

      const sigs = enemies.map((en) => {
        if (en.anchoredByHpBar && en.hpBarU && en.hpBarVCenter) {
          const sxp = en.hpBarU * w;
          const syp = Math.max(topBarCutoff + fixedCoreR, en.hpBarVCenter * h - fixedCoreR * 1.25);
          return extractCleanPatchSig(sxp, syp, fixedCoreR);
        }
        return extractCleanPatchSig(en.u * w, en.v * h, Math.max(7, (en.radiusPct / 100) * w * 0.56));
      });

      function areCloneEnemies(idxA, idxB) {
        const ea = enemies[idxA], eb = enemies[idxB];
        const sa = sigs[idxA], sb = sigs[idxB];
        if (!sa || !sb) return false;
        if (ea.kind === 'boss' || eb.kind === 'boss') return false;
        if (Boolean(ea.anchoredByHpBar) !== Boolean(eb.anchoredByHpBar)) return false;
        if (Boolean(ea.anchoredByWeakPoint) !== Boolean(eb.anchoredByWeakPoint)) return false;
        if (Boolean(ea.anchoredByBossTimers) !== Boolean(eb.anchoredByBossTimers)) return false;

        const rMin = Math.min(ea.radiusPct, eb.radiusPct);
        const rMax = Math.max(ea.radiusPct, eb.radiusPct);
        const ratio = rMax / Math.max(1, rMin);
        if (ratio > 1.48) return false;

        let hueDot = 0;
        for (let k = 0; k < 12; k++) hueDot += sa.hueHist[k] * sb.hueHist[k];
        const sim = signatureSimilarity(sa, sb);
        const rgbDist = Math.hypot(sa.meanR - sb.meanR, sa.meanG - sb.meanG, sa.meanB - sb.meanB);
        const satDiff = Math.abs(sa.meanSat - sb.meanSat);

        // Require strong chromatic hue match + close RGB + close saturation so distinct enemy types
        // (e.g. vivid orange Puiyos vs mottled tan/green Trees vs icy-blue Speed Shoes) never merge
        if (hueDot >= 0.78 && sim >= 0.72 && rgbDist <= 62 && satDiff <= 0.16 && ratio <= 1.48) {
          return true;
        }
        if (hueDot >= 0.86 && sim >= 0.68 && rgbDist <= 72 && satDiff <= 0.18 && ratio <= 1.32) {
          return true;
        }
        return false;
      }

      // Complete-linkage clustering: a candidate joins a group ONLY if it matches EVERY existing member!
      const visited = new Uint8Array(enemies.length);
      const unifiedIndices = new Set();
      for (let i = 0; i < enemies.length; i++) {
        if (visited[i] || !sigs[i]) continue;
        const group = [i];
        visited[i] = 1;

        for (let b = i + 1; b < enemies.length; b++) {
          if (visited[b] || !sigs[b]) continue;
          let matchesAll = true;
          for (let g = 0; g < group.length; g++) {
            if (!areCloneEnemies(group[g], b)) { matchesAll = false; break; }
          }
          if (matchesAll) {
            visited[b] = 1;
            group.push(b);
          }
        }

        if (group.length >= 2) {
          const radii = group.map((idx) => enemies[idx].radiusPct).sort((a, b) => a - b);
          const mid = Math.floor(radii.length / 2);
          const rawMedian = radii.length % 2 === 1 ? radii[mid] : (radii[mid - 1] + radii[mid]) / 2;
          const unifiedPct = Number(rawMedian.toFixed(2));
          const unifiedPx = (unifiedPct / 100) * w;

          for (const idx of group) {
            unifiedIndices.add(idx);
            const en = enemies[idx];
            en.radiusPct = unifiedPct;
            en.kind = unifiedPct >= 14.2 ? 'boss' : 'enemy';
            if (en.anchoredByHpBar && en.hpBarVCenter) {
              const ny = clamp(en.hpBarVCenter * h - unifiedPx * 0.96, topBarCutoff + unifiedPx * 0.45, h - unifiedPx * 0.45);
              en.v = Number((ny / h).toFixed(4));
            }
          }
        }
      }

      // Ally-Aura Mirror-Twin Unification:
      // If an HP-bar mob carrying a Weak Point sits under a bright ally aura (shifting its hue so color clustering missed it),
      // compare its normal & horizontally-mirrored luminance structure against already-unified WP-bearing HP-bar clones!
      const wpHostIds = new Set(weakPoints.map((wp) => wp.enemyId).filter(Boolean));
      function mirroredLumaZncc(ea, eb) {
        const rad = clamp(Math.round((Math.min(ea.radiusPct, eb.radiusPct) / 100) * w * 0.85), 10, 22);
        const ax = Math.round(ea.u * w), ay = Math.round(ea.v * h);
        const bx = Math.round(eb.u * w), by = Math.round(eb.v * h);
        let best = -1;
        for (const flip of [1, -1]) {
          for (let dy = -3; dy <= 3; dy += 2) {
            for (let dx = -3; dx <= 3; dx += 2) {
              let mA = 0, mB = 0, cnt = 0;
              for (let py = -rad; py <= rad; py += 2) {
                const ya = ay + py, yb = by + py + dy;
                if (ya < 1 || ya >= h - 1 || yb < 1 || yb >= h - 1) continue;
                for (let px = -rad; px <= rad; px += 2) {
                  if (px * px + py * py > rad * rad) continue;
                  const xa = ax + px, xb = bx + px * flip + dx;
                  if (xa < 1 || xa >= w - 1 || xb < 1 || xb >= w - 1) continue;
                  mA += luma[ya * w + xa]; mB += luma[yb * w + xb]; cnt++;
                }
              }
              if (cnt < 20) continue;
              mA /= cnt; mB /= cnt;
              let dot = 0, nA = 0, nB = 0;
              for (let py = -rad; py <= rad; py += 2) {
                const ya = ay + py, yb = by + py + dy;
                if (ya < 1 || ya >= h - 1 || yb < 1 || yb >= h - 1) continue;
                for (let px = -rad; px <= rad; px += 2) {
                  if (px * px + py * py > rad * rad) continue;
                  const xa = ax + px, xb = bx + px * flip + dx;
                  if (xa < 1 || xa >= w - 1 || xb < 1 || xb >= w - 1) continue;
                  const da = luma[ya * w + xa] - mA, db = luma[yb * w + xb] - mB;
                  dot += da * db; nA += da * da; nB += db * db;
                }
              }
              const z = dot / (Math.sqrt(nA * nB) + 1e-6);
              if (z > best) best = z;
            }
          }
        }
        return best;
      }

      for (let i = 0; i < enemies.length; i++) {
        if (unifiedIndices.has(i)) continue;
        const ea = enemies[i];
        const isEligible = (ea.anchoredByHpBar || ea.anchoredByWeakPoint) && ea.kind !== 'boss' && wpHostIds.has(ea.id) && sigs[i];
        if (!isEligible) continue;
        const maxRatio = ea.anchoredByWeakPoint ? 1.75 : 1.26;
        let bestTarget = null, bestScore = 0.30;
        for (const j of unifiedIndices) {
          const eb = enemies[j];
          if (!eb.anchoredByHpBar || eb.kind === 'boss' || !wpHostIds.has(eb.id) || !sigs[j]) continue;
          const ratio = Math.max(ea.radiusPct, eb.radiusPct) / Math.max(1, Math.min(ea.radiusPct, eb.radiusPct));
          if (ratio > maxRatio) continue;
          let histDot = 0, hueDot = 0;
          for (let k = 0; k < 18; k++) histDot += sigs[i].hist[k] * sigs[j].hist[k];
          for (let k = 0; k < 12; k++) hueDot += sigs[i].hueHist[k] * sigs[j].hueHist[k];
          if (histDot < 0.50) continue;
          const z = mirroredLumaZncc(ea, eb);
          const score = ea.anchoredByWeakPoint && hueDot >= 0.72 ? Math.max(z, hueDot * 0.6) : z;
          if (score > bestScore) { bestScore = score; bestTarget = eb; }
        }
        if (bestTarget) {
          const unifiedPct = bestTarget.radiusPct;
          const unifiedPx = (unifiedPct / 100) * w;
          ea.radiusPct = unifiedPct;
          ea.kind = unifiedPct >= 14.2 ? 'boss' : 'enemy';
          if (ea.anchoredByHpBar && ea.hpBarVCenter) {
            const ny = clamp(ea.hpBarVCenter * h - unifiedPx * 0.96, topBarCutoff + unifiedPx * 0.45, h - unifiedPx * 0.45);
            ea.v = Number((ny / h).toFixed(4));
          }
        }
      }
    }

    // Strip internal helper fields before returning
    const cleanEnemies = enemies.map(({ hpBarVTop, hpBarVCenter, hpBarU, _minTimerR, anchoredByBossTimers, clonedFrom, ...rest }) => rest);

    return { enemies: cleanEnemies, weakPoints, rejected };
  }

  // =========================================================================
  // STAGE 5: ACTIVE ALLY DETECTION (BOTTOM DECK SHIFT -> FIELD LOCK-ON)
  // =========================================================================

  let _cachedRankTemplates = null;

  function buildRankTextTemplates() {
    if (_cachedRankTemplates) return _cachedRankTemplates;
    const labels = ['1st', '2nd', '3rd', '4th'];
    const digits = ['1', '2', '3', '4'];
    const fullW = 28, fullH = 12;
    const digW = 12, digH = 12;

    function renderNormalizedMask(text, tw, th) {
      const c = document.createElement('canvas');
      c.width = 72;
      c.height = 32;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#ffffff';
      ctx.font = '900 20px Arial, Helvetica, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(text, 4, 4);
      const d = ctx.getImageData(0, 0, c.width, c.height).data;

      let minX = c.width, maxX = -1, minY = c.height, maxY = -1;
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) {
          if (d[(y * c.width + x) * 4 + 3] > 90) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      const out = new Float32Array(tw * th);
      if (maxX < minX || maxY < minY) return out;
      const bw = Math.max(1, maxX - minX + 1);
      const bh = Math.max(1, maxY - minY + 1);
      let mean = 0;
      for (let ty = 0; ty < th; ty++) {
        const sy = minY + ((ty + 0.5) / th) * bh;
        const iy = clamp(Math.floor(sy), minY, maxY);
        for (let tx = 0; tx < tw; tx++) {
          const sx = minX + ((tx + 0.5) / tw) * bw;
          const ix = clamp(Math.floor(sx), minX, maxX);
          const v = d[(iy * c.width + ix) * 4 + 3] / 255;
          out[ty * tw + tx] = v;
          mean += v;
        }
      }
      mean /= out.length;
      let norm = 0;
      for (let i = 0; i < out.length; i++) { out[i] -= mean; norm += out[i] * out[i]; }
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < out.length; i++) out[i] /= norm;
      return out;
    }

    _cachedRankTemplates = {
      fullW, fullH, digW, digH,
      full: labels.map((t) => renderNormalizedMask(t, fullW, fullH)),
      digit: digits.map((t) => renderNormalizedMask(t, digW, digH)),
    };
    return _cachedRankTemplates;
  }

  function extractMiniRgbPatch(data, w, h, cx, cy, rad, grid) {
    const N = grid || 10;
    const out = new Float32Array(N * N * 3);
    let mean = 0, idx = 0;
    for (let gy = 0; gy < N; gy++) {
      const py = clamp(Math.round(cy + ((gy + 0.5) / N - 0.5) * 2 * rad), 0, h - 1);
      for (let gx = 0; gx < N; gx++) {
        const px = clamp(Math.round(cx + ((gx + 0.5) / N - 0.5) * 2 * rad), 0, w - 1);
        const p = (py * w + px) * 4;
        out[idx] = data[p];
        out[idx + 1] = data[p + 1];
        out[idx + 2] = data[p + 2];
        mean += data[p] + data[p + 1] + data[p + 2];
        idx += 3;
      }
    }
    mean /= out.length;
    let norm = 0;
    for (let i = 0; i < out.length; i++) { out[i] -= mean; norm += out[i] * out[i]; }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < out.length; i++) out[i] /= norm;
    return out;
  }

  function dotFloat32(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let s = 0;
    for (let i = 0; i < a.length; i++) s += a[i] * b[i];
    return s;
  }

  /**
   * Inspects the 4-ally bottom deck below `arenaNorm.bottom` to identify which ally slot (1..4)
   * is currently preparing to shoot (raised slightly higher than the other 3 cards).
   * Also returns portrait signatures & mini RGB patches for all 4 slots.
   */
  function detectActiveDeckSlot(drawable, arenaNorm) {
    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    if (srcW < 32 || srcH < 32 || !arenaNorm) {
      return { found: false, activeSlot: 0, confidence: 0, slots: [], isFiveSlot: false };
    }

    const arenaW = Math.max(32, (arenaNorm.right - arenaNorm.left) * srcW);
    const sx = Math.round(arenaNorm.left * srcW);
    const sy = Math.round(arenaNorm.bottom * srcH);
    const availH = srcH - sy;
    if (availH < arenaW * 0.16) {
      return { found: false, activeSlot: 0, confidence: 0, slots: [], isFiveSlot: false };
    }

    const cropH = Math.min(availH, Math.round(arenaW * 0.42));
    const dw = 240;
    const dh = Math.max(40, Math.round((cropH / arenaW) * dw));
    const c = document.createElement('canvas');
    c.width = dw;
    c.height = dh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, sx, sy, arenaW, cropH, 0, 0, dw, dh);
    const data = ctx.getImageData(0, 0, dw, dh).data;

    // Detect real Monster Strike 5-slot deck (green/yellow HP bar at top + yellow deck background)
    let hpBarBottom = 0;
    let yellowTotal = 0;
    const maxHpRow = Math.min(dh - 1, Math.round(dw * 0.12));
    for (let y = 0; y <= maxHpRow; y++) {
      let hpCols = 0;
      for (let x = 0; x < dw; x++) {
        const p = (y * dw + x) * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        if (g > 115 && g > b * 1.35 && (g > r * 1.05 || (r > 150 && g > 150 && b < 110))) hpCols++;
        if (r > 180 && g > 130 && b < 95) yellowTotal++;
      }
      if (hpCols / dw > 0.42) hpBarBottom = y + 2;
    }

    const isMsYellowDeck = yellowTotal / (dw * (maxHpRow + 1)) > 0.14;
    const isFiveSlot = hpBarBottom > 0 || isMsYellowDeck;

    const slotBounds = [];
    for (let i = 0; i < 4; i++) {
      if (isFiveSlot) {
        const x0 = Math.round(dw * (0.01 + i * 0.194));
        const x1 = Math.round(dw * (0.01 + (i + 1) * 0.194 - 0.018));
        slotBounds.push({ slot: i + 1, x0, x1 });
      } else {
        const x0 = Math.round(dw * (0.02 + i * 0.245));
        const x1 = Math.round(dw * (0.02 + (i + 1) * 0.245 - 0.024));
        slotBounds.push({ slot: i + 1, x0, x1 });
      }
    }

    // Measure Signal 1 (MS yellow deck top/bottom gap fractions) AND Signal 2 (universal top-edge Y & row profile)
    const topYbg = new Float32Array(4);
    const botYbg = new Float32Array(4);
    const topEdgeRow = new Float32Array(4);
    const rowProfiles = [];

    const yTopGap0 = clamp(Math.round(dw * 0.065), 0, dh - 1);
    const yTopGap1 = clamp(Math.round(dw * 0.095), yTopGap0, dh - 1);
    const yBotGap0 = clamp(Math.round(dw * 0.275), 0, dh - 1);
    const yBotGap1 = clamp(Math.round(dw * 0.325), yBotGap0, dh - 1);
    const scanY0 = clamp(Math.max(hpBarBottom, Math.round(dw * 0.02)), 0, dh - 1);
    const scanY1 = clamp(Math.round(dw * 0.36), scanY0 + 1, dh - 1);
    const profLen = scanY1 - scanY0 + 1;

    for (let s = 0; s < 4; s++) {
      const { x0, x1 } = slotBounds[s];
      const ix0 = x0 + 4, ix1 = Math.max(ix0 + 1, x1 - 4);
      let tYellow = 0, tCnt = 0, bYellow = 0, bCnt = 0;

      for (let y = yTopGap0; y <= yTopGap1; y++) {
        for (let x = ix0; x <= ix1; x++) {
          const p = (y * dw + x) * 4;
          if (data[p] > 180 && data[p + 1] > 130 && data[p + 2] < 95) tYellow++;
          tCnt++;
        }
      }
      for (let y = yBotGap0; y <= yBotGap1; y++) {
        for (let x = ix0; x <= ix1; x++) {
          const p = (y * dw + x) * 4;
          if (data[p] > 180 && data[p + 1] > 130 && data[p + 2] < 95) bYellow++;
          bCnt++;
        }
      }
      topYbg[s] = tYellow / Math.max(1, tCnt);
      botYbg[s] = bYellow / Math.max(1, bCnt);

      // Compute vertical energy/contrast profile per row to locate card top border & shift
      const prof = new Float32Array(profLen);
      let firstEdge = scanY1;
      for (let y = scanY0; y <= scanY1; y++) {
        let sumL = 0, sumDiff = 0, cnt = 0;
        const yPrev = Math.max(0, y - 1);
        for (let x = ix0; x <= ix1; x++) {
          const p = (y * dw + x) * 4;
          const pp = (yPrev * dw + x) * 4;
          const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          const lp = 0.299 * data[pp] + 0.587 * data[pp + 1] + 0.114 * data[pp + 2];
          sumL += l;
          sumDiff += Math.abs(l - lp);
          cnt++;
        }
        const mL = sumL / Math.max(1, cnt);
        const mD = sumDiff / Math.max(1, cnt);
        prof[y - scanY0] = mL;
        if (firstEdge === scanY1 && y > scanY0 + 1 && mD > 14) {
          firstEdge = y;
        }
      }
      topEdgeRow[s] = firstEdge;
      rowProfiles.push(prof);
    }

    // Median helper for 4 elements (average of middle 2, robust against 1 raised outlier!)
    const median4 = (arr) => {
      const copy = [arr[0], arr[1], arr[2], arr[3]].sort((a, b) => a - b);
      return (copy[1] + copy[2]) / 2;
    };

    const medTopYbg = median4(topYbg);
    const medBotYbg = median4(botYbg);
    const medTopEdge = median4(topEdgeRow);

    // Cross-correlate each slot's vertical profile against the median profile of the other 3 slots
    const shiftUpScores = new Float32Array(4);
    for (let s = 0; s < 4; s++) {
      let ybgScore = 0;
      if (medTopYbg >= 0.18) {
        ybgScore = (medTopYbg - topYbg[s]) * 2.2 + (botYbg[s] - medBotYbg) * 1.4;
      }

      // Universal top-edge upward shift (positive when slot s starts higher up than peers)
      const edgeUpPx = medTopEdge - topEdgeRow[s];
      const edgeScore = clamp(edgeUpPx / 6.0, -0.8, 2.0);

      // Profile lag correlation vs mean of the other 3 slots
      let bestLag = 0, bestErr = Infinity;
      const others = [0, 1, 2, 3].filter((k) => k !== s);
      for (let lag = -8; lag <= 8; lag++) {
        let err = 0, cnt = 0;
        for (let k = 8; k < profLen - 8; k++) {
          const ok = k + lag;
          if (ok < 0 || ok >= profLen) continue;
          const medOther = (rowProfiles[others[0]][ok] + rowProfiles[others[1]][ok] + rowProfiles[others[2]][ok]) / 3;
          err += Math.abs(rowProfiles[s][k] - medOther);
          cnt++;
        }
        const avgErr = cnt > 0 ? err / cnt : 999;
        if (avgErr < bestErr) {
          bestErr = avgErr;
          bestLag = lag;
        }
      }
      // If slot s matches others best at ok = k + lag with positive lag, slot s is shifted UP by `lag` rows!
      const lagScore = bestLag > 0 ? clamp(bestLag / 5.5, 0, 1.4) : clamp(bestLag / 10, -0.5, 0);

      shiftUpScores[s] = medTopYbg >= 0.18
        ? ybgScore * 0.72 + edgeScore * 0.18 + lagScore * 0.10
        : edgeScore * 0.65 + lagScore * 0.35;
    }

    let bestSlotIdx = 0;
    let bestScore = shiftUpScores[0];
    let secondScore = -Infinity;
    for (let s = 1; s < 4; s++) {
      if (shiftUpScores[s] > bestScore) {
        secondScore = bestScore;
        bestScore = shiftUpScores[s];
        bestSlotIdx = s;
      } else if (shiftUpScores[s] > secondScore) {
        secondScore = shiftUpScores[s];
      }
    }

    const margin = bestScore - Math.max(0, secondScore);
    const activeFound = bestScore >= 0.25 && margin >= 0.18;
    const confidence = activeFound ? clamp(0.45 + margin * 0.45, 0.45, 0.99) : 0;

    // Extract portrait signatures & mini RGB templates for all 4 slots (accounting for raised active card)
    const slots = [];
    for (let s = 0; s < 4; s++) {
      const { x0, x1 } = slotBounds[s];
      const cx = (x0 + x1) / 2;
      const baseMidY = isFiveSlot ? dw * 0.185 : Math.min(dh * 0.52, topEdgeRow[s] + (x1 - x0) * 0.50);
      const cy = clamp(
        baseMidY - (activeFound && s === bestSlotIdx ? dw * 0.018 : 0),
        10,
        dh - 10
      );
      const rad = Math.min((x1 - x0) * 0.36, Math.max(9, dh * 0.24));
      const sig = extractPatchSignature(data, dw, dh, cx, cy, rad);
      const mini = extractMiniRgbPatch(data, dw, dh, cx, cy, rad, 10);
      slots.push({
        slot: s + 1,
        score: Number(shiftUpScores[s].toFixed(3)),
        topYbg: Number(topYbg[s].toFixed(3)),
        botYbg: Number(botYbg[s].toFixed(3)),
        sig,
        mini,
      });
    }

    return {
      found: activeFound,
      activeSlot: activeFound ? bestSlotIdx + 1 : 0,
      confidence,
      isFiveSlot,
      slots,
    };
  }

  /**
   * Detects the active ally's (u, v) position on the calibrated battlefield:
   * 1) Identifies which slot (1st..4th) is raised in the bottom deck.
   * 2) Matches "1st"/"2nd"/"3rd"/"4th" rank banners on the field via canvas font NCC + portrait similarity.
   * 3) Falls back to full-arena portrait template matching (handles stages without text banners or occluded text).
   */
  function detectActiveAlly(drawable, arenaNorm) {
    const deck = detectActiveDeckSlot(drawable, arenaNorm);
    if (!deck.found || deck.activeSlot < 1 || deck.activeSlot > 4) {
      return { found: false, activeSlot: 0, u: 0.5, v: 0.5, confidence: 0, method: 'none', deck };
    }

    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    const sx = Math.round(arenaNorm.left * srcW);
    const sy = Math.round(arenaNorm.top * srcH);
    const sw = Math.max(24, Math.round((arenaNorm.right - arenaNorm.left) * srcW));
    const sh = Math.max(24, Math.round((arenaNorm.bottom - arenaNorm.top) * srcH));

    const w = 240;
    const h = Math.max(120, Math.round((sh / sw) * w));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    const totalPx = w * h;
    const luma = new Float32Array(totalPx);
    const hsvH = new Float32Array(totalPx);
    const hsvS = new Float32Array(totalPx);
    const hsvV = new Float32Array(totalPx);
    for (let i = 0; i < totalPx; i++) {
      const p = i * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      luma[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      const hsv = rgbToHsv(r, g, b);
      hsvH[i] = hsv.h;
      hsvS[i] = hsv.s;
      hsvV[i] = hsv.v;
    }

    const topBarCutoff = Math.round(h * 0.065);
    const activeSlot = deck.activeSlot;
    const activeDeckSlot = deck.slots[activeSlot - 1];

    // --- Method 1: Rank Badge ("1st", "2nd", "3rd", "4th") Detection + Canvas Template NCC ---
    // Expand badge color support to include crimson/magenta, green ("3rd"), and gold/yellow ("2nd" co-op)
    const px = new Uint8Array(totalPx);
    for (let y = topBarCutoff + 2; y < h - 3; y++) {
      for (let x = 2; x < w - 2; x++) {
        const i = y * w + x;
        const H = hsvH[i], S = hsvS[i], V = hsvV[i];
        const isRed = (H <= 16 || H >= 300) && S >= 0.34 && V >= 0.34;
        const isGreen = H >= 85 && H <= 148 && S >= 0.38 && V >= 0.36;
        const isGold = H >= 32 && H <= 62 && S >= 0.45 && V >= 0.52;
        if (!isRed && !isGreen && !isGold) continue;

        const lCur = luma[i];
        const minWhiteL = isGreen ? 166 : isGold ? 190 : 132;
        let hasWhite = false;
        for (let dy = -1; dy <= 1 && !hasWhite; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const ni = (y + dy) * w + (x + dx);
            if (
              (luma[ni] >= minWhiteL && luma[ni] > lCur + 12 && hsvS[ni] <= 0.44) ||
              (luma[ni] >= 165 && luma[ni] > lCur + 20 && hsvS[ni] <= 0.54)
            ) {
              hasWhite = true;
              break;
            }
          }
        }
        if (hasWhite) px[i] = 1;
      }
    }

    const vis = new Uint8Array(totalPx);
    const qx = new Int32Array(totalPx);
    const qy = new Int32Array(totalPx);
    const badges = [];
    const tpls = buildRankTextTemplates();

    for (let y = topBarCutoff + 2; y < h - 3; y++) {
      for (let x = 2; x < w - 2; x++) {
        const si = y * w + x;
        if (!px[si] || vis[si]) continue;
        let head = 0, tail = 0;
        qx[tail] = x; qy[tail] = y; tail++;
        vis[si] = 1;
        let cnt = 0, sumX = 0, sumY = 0, minX = x, maxX = x, minY = y, maxY = y, blkHit = 0;

        while (head < tail) {
          const cx = qx[head], cy = qy[head]; head++;
          const ci = cy * w + cx;
          cnt++; sumX += cx; sumY += cy;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;
          if (luma[ci - 1] <= 30 || luma[ci + 1] <= 30 || luma[ci - w] <= 30 || luma[ci + w] <= 30) blkHit++;

          for (let dy = -1; dy <= 1; dy++) {
            const ny = cy + dy;
            if (ny < topBarCutoff + 1 || ny >= h - 2) continue;
            const dxMax = dy === 0 ? 4 : 1;
            for (let dx = -dxMax; dx <= dxMax; dx++) {
              const nx = cx + dx;
              if (nx < 1 || nx >= w - 2) continue;
              const ni = ny * w + nx;
              if (px[ni] && !vis[ni]) {
                vis[ni] = 1; qx[tail] = nx; qy[tail] = ny; tail++;
              }
            }
          }
        }

        const bw = maxX - minX + 1, bh = maxY - minY + 1;
        if (cnt < 18 || bw < 13 || bw > 50 || bh < 5 || bh > 18 || bw < bh * 1.25 || cnt / (bw * bh) < 0.22 || blkHit / cnt >= 0.34) {
          continue;
        }

        // Verify white outline & horizontal multi-character rhythm
        let topWhite = 0, botWhite = 0;
        const yTop0 = Math.max(0, minY - 2), yTop1 = Math.min(h - 1, minY + 1);
        const yBot0 = Math.max(0, maxY - 1), yBot1 = Math.min(h - 1, maxY + 2);
        for (let xx = minX; xx <= maxX; xx++) {
          let hasT = false, hasB = false;
          for (let yy = yTop0; yy <= yTop1; yy++) {
            const ii = yy * w + xx;
            if ((luma[ii] >= 135 && hsvS[ii] <= 0.45) || (luma[ii] >= 165 && hsvS[ii] <= 0.56)) { hasT = true; break; }
          }
          for (let yy = yBot0; yy <= yBot1; yy++) {
            const ii = yy * w + xx;
            if ((luma[ii] >= 135 && hsvS[ii] <= 0.45) || (luma[ii] >= 165 && hsvS[ii] <= 0.56)) { hasB = true; break; }
          }
          if (hasT) topWhite++;
          if (hasB) botWhite++;
        }

        const midY = Math.round((minY + maxY) / 2);
        let maxTrans = 0;
        for (let ry = Math.max(minY, midY - 1); ry <= Math.min(maxY, midY + 1); ry++) {
          let trans = 0;
          for (let xx = minX + 1; xx <= maxX; xx++) {
            if (px[ry * w + xx] !== px[ry * w + xx - 1]) trans++;
          }
          if (trans > maxTrans) maxTrans = trans;
        }

        const outlineOk =
          (topWhite >= bw * 0.28 && botWhite >= bw * 0.28 && maxTrans >= 4) ||
          (Math.max(topWhite, botWhite) >= bw * 0.58 && maxTrans >= 6);
        if (!outlineOk) continue;

        // Resample badge foreground mask to 28x12 & left digit (42% width) to 12x12 for template NCC
        const fullMask = new Float32Array(tpls.fullW * tpls.fullH);
        let fMean = 0;
        for (let ty = 0; ty < tpls.fullH; ty++) {
          const sy2 = clamp(Math.floor(minY + ((ty + 0.5) / tpls.fullH) * bh), minY, maxY);
          for (let tx = 0; tx < tpls.fullW; tx++) {
            const sx2 = clamp(Math.floor(minX + ((tx + 0.5) / tpls.fullW) * bw), minX, maxX);
            const v = px[sy2 * w + sx2] ? 1 : 0;
            fullMask[ty * tpls.fullW + tx] = v;
            fMean += v;
          }
        }
        fMean /= fullMask.length;
        let fNorm = 0;
        for (let i = 0; i < fullMask.length; i++) { fullMask[i] -= fMean; fNorm += fullMask[i] * fullMask[i]; }
        fNorm = Math.sqrt(fNorm) || 1;
        for (let i = 0; i < fullMask.length; i++) fullMask[i] /= fNorm;

        const digSpanX = Math.max(4, Math.round(bw * 0.42));
        const digMask = new Float32Array(tpls.digW * tpls.digH);
        let dMean = 0;
        for (let ty = 0; ty < tpls.digH; ty++) {
          const sy2 = clamp(Math.floor(minY + ((ty + 0.5) / tpls.digH) * bh), minY, maxY);
          for (let tx = 0; tx < tpls.digW; tx++) {
            const sx2 = clamp(Math.floor(minX + ((tx + 0.5) / tpls.digW) * digSpanX), minX, maxX);
            const v = px[sy2 * w + sx2] ? 1 : 0;
            digMask[ty * tpls.digW + tx] = v;
            dMean += v;
          }
        }
        dMean /= digMask.length;
        let dNorm = 0;
        for (let i = 0; i < digMask.length; i++) { digMask[i] -= dMean; dNorm += digMask[i] * digMask[i]; }
        dNorm = Math.sqrt(dNorm) || 1;
        for (let i = 0; i < digMask.length; i++) digMask[i] /= dNorm;

        const tcx = (minX + maxX) / 2;
        const tcy = (minY + maxY) / 2;
        // V15.1 Calibrated vertical offset (+0.067*w ≈ 42.9u below rank text center) so the 30u orb
        // sits dead-center on the ally body, covering both the rank badge baseline and top of the move timer!
        const bodyCy = clamp(tcy + w * 0.067, 8, h - 8);
        const bodyRad = w * 0.044;
        const bodySig = extractPatchSignature(data, w, h, tcx, bodyCy, bodyRad);
        const bodyMini = extractMiniRgbPatch(data, w, h, tcx, bodyCy, bodyRad, 10);

        const slotScores = new Float32Array(4);
        for (let sl = 0; sl < 4; sl++) {
          const nccFull = dotFloat32(fullMask, tpls.full[sl]);
          const nccDig = dotFloat32(digMask, tpls.digit[sl]);
          const textScore = nccFull * 0.55 + nccDig * 0.45;
          const ds = deck.slots[sl];
          const pSim = ds && ds.sig ? signatureSimilarity(bodySig, ds.sig) : 0;
          const mCorr = ds && ds.mini ? Math.max(0, dotFloat32(bodyMini, ds.mini)) : 0;
          slotScores[sl] = textScore * 1.15 + pSim * 0.42 + mCorr * 0.25;
        }

        badges.push({
          u: clamp(tcx / w, 0.03, 0.97),
          v: clamp(bodyCy / h, 0.03, 0.97),
          tagU: tcx / w,
          tagV: tcy / h,
          slotScores,
        });
      }
    }

    // Optimal unique assignment of detected rank badges to slots 1..4
    if (badges.length > 0) {
      const topBadges = badges
        .slice()
        .sort((a, b) => Math.max(...b.slotScores) - Math.max(...a.slotScores))
        .slice(0, 4);

      let bestAssign = null;
      let bestSum = -Infinity;
      const usedSlots = new Uint8Array(4);
      const curAssign = new Int8Array(topBadges.length);

      function dfs(bi, acc) {
        if (bi === topBadges.length) {
          if (acc > bestSum) {
            bestSum = acc;
            bestAssign = curAssign.slice();
          }
          return;
        }
        for (let sl = 0; sl < 4; sl++) {
          if (usedSlots[sl]) continue;
          usedSlots[sl] = 1;
          curAssign[bi] = sl;
          dfs(bi + 1, acc + topBadges[bi].slotScores[sl]);
          usedSlots[sl] = 0;
        }
      }
      dfs(0, 0);

      if (bestAssign) {
        const matchedIdx = bestAssign.indexOf(activeSlot - 1);
        if (matchedIdx >= 0) {
          const b = topBadges[matchedIdx];
          const score = b.slotScores[activeSlot - 1];
          if (score >= 0.22) {
            return {
              found: true,
              activeSlot,
              u: Number(b.u.toFixed(4)),
              v: Number(b.v.toFixed(4)),
              confidence: clamp(0.55 + score * 0.4, 0.55, 0.98),
              method: 'deck-rank-badge',
              deck,
            };
          }
        }
      }
    }

    // --- Method 2: Portrait Template Sliding-Window Fallback (Sample Stage / occluded rank badge) ---
    if (activeDeckSlot && activeDeckSlot.sig) {
      const rad = Math.max(8, Math.round(w * 0.044));
      const step = 4;
      let bestScore = -Infinity;
      let bestX = w / 2, bestY = h * 0.75;

      const evalPoint = (cx, cy) => {
        const pSig = extractPatchSignature(data, w, h, cx, cy, rad);
        if (!pSig) return -1;
        const pMini = extractMiniRgbPatch(data, w, h, cx, cy, rad, 10);
        const simA = signatureSimilarity(pSig, activeDeckSlot.sig);
        const corrA = Math.max(0, dotFloat32(pMini, activeDeckSlot.mini));
        const rawActive = simA * 0.62 + corrA * 0.38;

        // Distinctiveness margin over the other 3 deck slots (prevents locking onto another ally on distinct teams)
        let maxOther = 0;
        for (let sl = 0; sl < 4; sl++) {
          if (sl === activeSlot - 1) continue;
          const os = deck.slots[sl];
          if (!os || !os.sig) continue;
          const sO = signatureSimilarity(pSig, os.sig) * 0.62 + Math.max(0, dotFloat32(pMini, os.mini)) * 0.38;
          if (sO > maxOther) maxOther = sO;
        }
        const margin = Math.max(0, rawActive - maxOther);
        return rawActive + margin * 0.55;
      };

      for (let y = topBarCutoff + rad + 2; y <= h - rad - 2; y += step) {
        for (let x = rad + 2; x <= w - rad - 2; x += step) {
          const sc = evalPoint(x, y);
          if (sc > bestScore) {
            bestScore = sc;
            bestX = x;
            bestY = y;
          }
        }
      }

      // Local 1px refinement around best peak
      const rx0 = Math.max(rad + 1, bestX - step);
      const rx1 = Math.min(w - rad - 1, bestX + step);
      const ry0 = Math.max(topBarCutoff + rad + 1, bestY - step);
      const ry1 = Math.min(h - rad - 1, bestY + step);
      for (let y = ry0; y <= ry1; y++) {
        for (let x = rx0; x <= rx1; x++) {
          const sc = evalPoint(x, y);
          if (sc > bestScore) {
            bestScore = sc;
            bestX = x;
            bestY = y;
          }
        }
      }

      if (bestScore >= 0.52) {
        return {
          found: true,
          activeSlot,
          u: Number(clamp(bestX / w, 0.03, 0.97).toFixed(4)),
          v: Number(clamp(bestY / h, 0.03, 0.97).toFixed(4)),
          confidence: clamp(bestScore, 0.5, 0.96),
          method: 'deck-portrait-match',
          deck,
        };
      }
    }

    return { found: false, activeSlot, u: 0.5, v: 0.5, confidence: 0, method: 'slot-only', deck };
  }

  // =========================================================================
  // STAGE 6: V5 BLOCK (GREY X-BEVEL / BRICK-RED) & ENERGY CONTAINER DETECTOR
  // =========================================================================

  let _cachedGreyBlockTpl = null;

  function buildGreyBlockTemplate() {
    if (_cachedGreyBlockTpl) return _cachedGreyBlockTpl;
    const N = 12;
    const tpl = new Float32Array(N * N);
    let mean = 0;
    for (let gy = 0; gy < N; gy++) {
      const fy = (gy + 0.5) / N;
      for (let gx = 0; gx < N; gx++) {
        const fx = (gx + 0.5) / N;
        let val;
        if (fy >= 0.78) {
          // Pure-black 3D front pedestal
          val = 0.05;
        } else if (fx < 0.07 || fx > 0.93 || fy < 0.07) {
          // Crisp dark outer border
          val = 0.15;
        } else {
          // Top face (0..0.78) with diagonal X-bevel: top triangle bright, sides mid, bottom dark
          const ny = fy / 0.78;
          const d1 = Math.abs(fx - ny);
          const d2 = Math.abs(fx - (1 - ny));
          const onDiag = Math.min(d1, d2) < 0.09;
          if (onDiag) {
            val = 0.88;
          } else if (ny < fx && ny < 1 - fx) {
            // Top bright triangle
            val = 0.92;
          } else if (ny > fx && ny > 1 - fx) {
            // Bottom charcoal triangle
            val = 0.28;
          } else {
            // Left & right mid-slate triangles
            val = 0.56;
          }
        }
        tpl[gy * N + gx] = val;
        mean += val;
      }
    }
    mean /= tpl.length;
    let norm = 0;
    for (let i = 0; i < tpl.length; i++) { tpl[i] -= mean; norm += tpl[i] * tpl[i]; }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < tpl.length; i++) tpl[i] /= norm;
    _cachedGreyBlockTpl = { N, data: tpl };
    return _cachedGreyBlockTpl;
  }

  /**
   * V5.1 Block & Energy Container Detector:
   * - Energy Containers: connected-component vivid-yellow rectangular top-face detection
   *   (immune to Damage Walls clipping left/right edges and translucent enemy domes tinting the bottom lip).
   * - Brick-Red Blocks & Pure Grey X-Bevel Blocks: wall-aware & Damage-Wall-masked multi-scale detection
   *   plus vertical/horizontal grid interpolation for blocks partially overlapped by bosses or allies.
   */
  function detectBlocksAndContainers(drawable, arenaNorm) {
    const srcW = drawable.naturalWidth || drawable.videoWidth || drawable.width || 0;
    const srcH = drawable.naturalHeight || drawable.videoHeight || drawable.height || 0;
    if (srcW < 32 || srcH < 32 || !arenaNorm) return [];

    const sx = Math.round(arenaNorm.left * srcW);
    const sy = Math.round(arenaNorm.top * srcH);
    const sw = Math.max(24, Math.round((arenaNorm.right - arenaNorm.left) * srcW));
    const sh = Math.max(24, Math.round((arenaNorm.bottom - arenaNorm.top) * srcH));

    const w = 240;
    const h = Math.max(120, Math.round((sh / sw) * w));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(drawable, sx, sy, sw, sh, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    // 1. Detect Damage Wall glowing edge strips (so fiery orange/red/yellow DW strips never distort block/EC bounds)
    const totalPx = w * h;
    const lumaArr = new Float32Array(totalPx);
    const hsvH = new Float32Array(totalPx);
    const hsvS = new Float32Array(totalPx);
    const hsvV = new Float32Array(totalPx);
    const isFireDwPx = new Uint8Array(totalPx);

    for (let i = 0; i < totalPx; i++) {
      const p = i * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      lumaArr[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      const hsv = rgbToHsv(r, g, b);
      hsvH[i] = hsv.h;
      hsvS[i] = hsv.s;
      hsvV[i] = hsv.v;
      // Bright fiery/neon DW pixels (red/orange/bright-flame yellow/magenta/electric-blue)
      if (hsv.s >= 0.62 && hsv.v >= 0.72 && ((hsv.h <= 38 || hsv.h >= 340) || (r > 220 && g > 140 && b < 80))) {
        isFireDwPx[i] = 1;
      }
    }

    // Measure Damage Wall inset thickness on left & right walls (0..16px in w=240)
    let dwLeftPx = 0;
    let dwRightPx = 0;
    const ySpanMid = Math.max(1, Math.round(h * 0.70));
    const yM0 = Math.round(h * 0.15);
    const yM1 = Math.min(h - 1, yM0 + ySpanMid);
    for (let x = 0; x < 16; x++) {
      let fCnt = 0;
      for (let y = yM0; y < yM1; y++) fCnt += isFireDwPx[y * w + x];
      if (fCnt / ySpanMid >= 0.35) dwLeftPx = x + 1;
      else if (x >= 4 && dwLeftPx > 0) break;
    }
    for (let dx = 0; dx < 16; dx++) {
      const x = w - 1 - dx;
      let fCnt = 0;
      for (let y = yM0; y < yM1; y++) fCnt += isFireDwPx[y * w + x];
      if (fCnt / ySpanMid >= 0.35) dwRightPx = dx + 1;
      else if (dx >= 4 && dwRightPx > 0) break;
    }

    // Mask ally rank banners & ally bodies so allies never trigger false blocks or yellow containers
    const topBarCutoff = Math.round(h * 0.055);
    const { allyMask } = detectAllyRankBadges(lumaArr, hsvH, hsvS, hsvV, w, h, topBarCutoff);

    // Build O(1) integral images (summed-area tables)
    const stride = w + 1;
    const satSize = stride * (h + 1);
    const satLuma = new Float64Array(satSize);
    const satDark = new Int32Array(satSize);
    const satGrey = new Int32Array(satSize);
    const satBrick = new Int32Array(satSize);
    const satYellow = new Int32Array(satSize);
    const satHighSat = new Int32Array(satSize);
    const satBlue = new Int32Array(satSize);
    const satPurple = new Int32Array(satSize);
    const yellowMask = new Uint8Array(totalPx);

    for (let y = 0; y < h; y++) {
      let rowL = 0, rowD = 0, rowG = 0, rowBr = 0, rowY = 0, rowHS = 0, rowBl = 0, rowPu = 0;
      const curOff = (y + 1) * stride;
      const prevOff = y * stride;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const p = i * 4;
        const r = data[p], g = data[p + 1], b = data[p + 2];
        const l = lumaArr[i];
        const H = hsvH[i], S = hsvS[i], V = hsvV[i];
        const inDwEdge = (x < dwLeftPx) || (x >= w - dwRightPx);

        const isDark = l < 48 ? 1 : 0;
        const isGrey = !inDwEdge && S < 0.28 && l >= 44 && l <= 218 ? 1 : 0;
        const isBrick =
          !inDwEdge &&
          !allyMask[i] &&
          r >= 82 &&
          r > g + 12 &&
          r > b + 4 &&
          S >= 0.13 &&
          S <= 0.62 &&
          V >= 0.32 &&
          V <= 0.84
            ? 1
            : 0;
        // Pure golden-yellow Energy Container face (excludes fiery orange-red DW strips & ally bodies)
        const isYellow =
          !inDwEdge &&
          !allyMask[i] &&
          H >= 41 &&
          H <= 60 &&
          S >= 0.56 &&
          V >= 0.62 &&
          r >= 168 &&
          g >= 142 &&
          b <= 96
            ? 1
            : 0;
        const isHighSat = !inDwEdge && S >= 0.36 && V >= 0.28 ? 1 : 0;
        const isBlue = !inDwEdge && H >= 192 && H <= 255 && S >= 0.34 && V >= 0.32 ? 1 : 0;
        const isPurple = !inDwEdge && H >= 252 && H <= 315 && S >= 0.26 && V >= 0.20 ? 1 : 0;

        if (isYellow && y >= topBarCutoff) yellowMask[i] = 1;

        rowL += l; rowD += isDark; rowG += isGrey; rowBr += isBrick;
        rowY += isYellow; rowHS += isHighSat; rowBl += isBlue; rowPu += isPurple;

        const idx = curOff + x + 1;
        const pIdx = prevOff + x + 1;
        satLuma[idx] = satLuma[pIdx] + rowL;
        satDark[idx] = satDark[pIdx] + rowD;
        satGrey[idx] = satGrey[pIdx] + rowG;
        satBrick[idx] = satBrick[pIdx] + rowBr;
        satYellow[idx] = satYellow[pIdx] + rowY;
        satHighSat[idx] = satHighSat[pIdx] + rowHS;
        satBlue[idx] = satBlue[pIdx] + rowBl;
        satPurple[idx] = satPurple[pIdx] + rowPu;
      }
    }

    function rectSum(sat, x0, y0, x1, y1) {
      const ax = clamp(Math.floor(x0), 0, w);
      const ay = clamp(Math.floor(y0), 0, h);
      const bx = clamp(Math.ceil(x1), ax, w);
      const by = clamp(Math.ceil(y1), ay, h);
      return sat[by * stride + bx] - sat[ay * stride + bx] - sat[by * stride + ax] + sat[ay * stride + ax];
    }

    function rectFrac(sat, x0, y0, x1, y1) {
      const ax = clamp(Math.floor(x0), 0, w);
      const ay = clamp(Math.floor(y0), 0, h);
      const bx = clamp(Math.ceil(x1), ax, w);
      const by = clamp(Math.ceil(y1), ay, h);
      const area = Math.max(1, (bx - ax) * (by - ay));
      return (sat[by * stride + bx] - sat[ay * stride + bx] - sat[by * stride + ax] + sat[ay * stride + ax]) / area;
    }

    const candidates = [];

    // =========================================================================
    // PASS A: ENERGY CONTAINERS via Connected-Component Yellow Rectangle Finder
    // (Handles Damage Walls clipping left/right edges AND purple/colored domes on bottom lip!)
    // =========================================================================
    const visY = new Uint8Array(totalPx);
    const qx = new Int32Array(totalPx);
    const qy = new Int32Array(totalPx);
    const stdEcW = Math.round(w * 0.114); // ~27px in w=240

    for (let y = topBarCutoff; y < h - 8; y++) {
      for (let x = 0; x < w; x++) {
        const si = y * w + x;
        if (!yellowMask[si] || visY[si]) continue;

        let head = 0, tail = 0;
        qx[tail] = x; qy[tail] = y; tail++;
        visY[si] = 1;
        let cnt = 0, minX = x, maxX = x, minY = y, maxY = y;

        while (head < tail) {
          const cx = qx[head], cy = qy[head]; head++;
          cnt++;
          if (cx < minX) minX = cx; if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy; if (cy > maxY) maxY = cy;

          // 2px radius merge bridges thin center digit strokes ('1','2','3') inside the yellow box
          for (let dy = -2; dy <= 2; dy++) {
            const ny = cy + dy;
            if (ny < topBarCutoff || ny >= h) continue;
            for (let dx = -2; dx <= 2; dx++) {
              const nx = cx + dx;
              if (nx < 0 || nx >= w) continue;
              const ni = ny * w + nx;
              if (yellowMask[ni] && !visY[ni]) {
                visY[ni] = 1; qx[tail] = nx; qy[tail] = ny; tail++;
              }
            }
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const fill = cnt / Math.max(1, bw * bh);
        const touchesLeftDw = minX <= Math.max(4, dwLeftPx + 2);
        const touchesRightDw = maxX >= w - Math.max(5, dwRightPx + 3);
        const minAllowW = (touchesLeftDw || touchesRightDw) ? 14 : 18;

        // Solid yellow rectangular top face: 14..38px wide, 14..34px tall, dense rectangular fill (>= 0.50)
        if (bw >= minAllowW && bw <= 40 && bh >= 14 && bh <= 36 && fill >= 0.50 && bh / bw >= 0.55 && bh / bw <= 1.65) {
          // Verify all 4 quadrants of the yellow box have solid yellow fill (rejects triangles & curved blobs!)
          const mx = (minX + maxX) / 2;
          const my = (minY + maxY) / 2;
          const qTL = rectFrac(satYellow, minX, minY, mx, my);
          const qTR = rectFrac(satYellow, mx, minY, maxX + 1, my);
          const qBL = rectFrac(satYellow, minX, my, mx, maxY + 1);
          const qBR = rectFrac(satYellow, mx, my, maxX + 1, maxY + 1);
          const minQuad = Math.min(qTL, qTR, qBL, qBR);

          // Verify sharp drop-off in yellow right below the top face (bottom 3D lip is NOT yellow)
          const lipH = Math.max(5, Math.round(bh * 0.28));
          const belowYellow = rectFrac(satYellow, minX + 1, maxY + 2, maxX, Math.min(h, maxY + 2 + lipH));
          // Verify dark outline on at least the unobstructed top/side edges
          const topDark = rectFrac(satDark, minX + 1, Math.max(0, minY - 3), maxX, minY + 1);
          const sideDark = touchesLeftDw
            ? rectFrac(satDark, maxX, minY + 1, Math.min(w, maxX + 4), maxY)
            : touchesRightDw
              ? rectFrac(satDark, Math.max(0, minX - 3), minY + 1, minX + 1, maxY)
              : Math.max(
                  rectFrac(satDark, Math.max(0, minX - 3), minY + 1, minX + 1, maxY),
                  rectFrac(satDark, maxX, minY + 1, Math.min(w, maxX + 4), maxY)
                );

          if (minQuad >= 0.34 && belowYellow <= 0.24 && (topDark >= 0.22 || sideDark >= 0.22)) {
            // Reconstruct exact full container bounds (extending left/right if DW clipped an edge + adding bottom lip)
            let bx0 = minX - 1;
            let bx1 = maxX + 2;
            const targetW = Math.max(bw + 2, Math.round(bh * 1.06), stdEcW);
            if (touchesLeftDw && bx1 - bx0 < targetW) {
              bx0 = Math.max(0, bx1 - targetW);
            } else if (touchesRightDw && bx1 - bx0 < targetW) {
              bx1 = Math.min(w, bx0 + targetW);
            }
            const by0 = Math.max(0, minY - 2);
            const by1 = Math.min(h, maxY + 2 + lipH);

            candidates.push({
              x: bx0,
              y: by0,
              bw: bx1 - bx0,
              bh: by1 - by0,
              kind: 'energy_container',
              variant: 'yellow',
              score: 1.15 + fill * 0.35 + minQuad * 0.20,
            });
          }
        }
      }
    }

    // =========================================================================
    // PASS B: BRICK-RED-CENTER BLOCKS & PURE GREY X-BEVEL BLOCKS (Wall & DW Aware)
    // =========================================================================
    const greyTpl = buildGreyBlockTemplate();
    const scales = [24, 28, 32]; // 10.0%, 11.7%, 13.3% of arena width
    const step = 3;
    const minYScan = Math.round(h * 0.015);

    for (let si = 0; si < scales.length; si++) {
      const bw = scales[si];
      const bh = Math.round(bw * 1.08);
      const wallOverhang = Math.round(bw * 0.22);

      for (let y = minYScan; y <= h - bh + 2; y += step) {
        for (let x = -wallOverhang; x <= w - bw + wallOverhang; x += step) {
          const cx0 = Math.max(0, x);
          const cx1 = Math.min(w, x + bw);
          const visW = cx1 - cx0;
          if (visW < bw * 0.68) continue;

          // Effective visible horizontal interior excluding Damage Wall fire strips
          const ix0 = Math.max(cx0, dwLeftPx);
          const ix1 = Math.min(cx1, w - dwRightPx);
          if (ix1 - ix0 < bw * 0.52) continue;

          const y1 = Math.min(h, y + bh);
          const faceBot = y + bh * 0.72;
          const pedTop = y + bh * 0.75;
          const nearLeftWall = x <= dwLeftPx + 3;
          const nearRightWall = x + bw >= w - dwRightPx - 3;

          if (rectFrac(satBlue, ix0 + 1, y + 2, ix1 - 1, y1 - 2) > 0.14) continue;
          if (rectFrac(satYellow, ix0 + 1, y + 2, ix1 - 1, faceBot) > 0.32) continue;
          if (rectFrac(satPurple, ix0 + 1, y + 2, ix1 - 1, y1 - 2) > 0.08) continue;

          // --- B1. BRICK-RED-CENTER BLOCK ---
          const padX0 = Math.max(ix0 + 1, x + bw * 0.18);
          const padX1 = Math.min(ix1 - 1, x + bw * 0.82);
          if (padX1 - padX0 >= 6) {
            const innerBrickF = rectFrac(satBrick, padX0, y + bh * 0.15, padX1, y + bh * 0.60);
            if (innerBrickF >= 0.36) {
              const botDarkF = rectFrac(satDark, ix0 + 1, pedTop, ix1 - 1, y1 - 1);
              const botMeanL = rectSum(satLuma, ix0 + 1, pedTop, ix1 - 1, y1 - 1) / Math.max(1, (ix1 - ix0 - 2) * Math.max(1, y1 - 1 - pedTop));

              if (botDarkF >= 0.42 && botMeanL <= 64) {
                // Require REAL cool metallic grey bezel (NOT pure-black empty floor!)
                const topBezelGrey = rectFrac(satGrey, ix0 + 1, y + 1, ix1 - 1, y + bh * 0.16);
                const lowBezelGrey = rectFrac(satGrey, ix0 + 1, y + bh * 0.57, ix1 - 1, pedTop + 1);
                const leftBezelGrey = nearLeftWall
                  ? -1
                  : rectFrac(satGrey, x + 1, y + bh * 0.12, x + bw * 0.21, faceBot);
                const rightBezelGrey = nearRightWall
                  ? -1
                  : rectFrac(satGrey, x + bw * 0.79, y + bh * 0.12, x + bw - 1, faceBot);

                const sideBezelGrey = Math.max(leftBezelGrey, rightBezelGrey);
                const sideBrick = nearRightWall
                  ? rectFrac(satBrick, x + 1, y + bh * 0.12, x + bw * 0.18, faceBot)
                  : nearLeftWall
                    ? rectFrac(satBrick, x + bw * 0.82, y + bh * 0.12, x + bw - 1, faceBot)
                    : Math.min(
                        rectFrac(satBrick, x + 1, y + bh * 0.12, x + bw * 0.18, faceBot),
                        rectFrac(satBrick, x + bw * 0.82, y + bh * 0.12, x + bw - 1, faceBot)
                      );

                const bezelScore = topBezelGrey * 0.40 + lowBezelGrey * 0.25 + Math.max(0, sideBezelGrey) * 0.35;
                if (
                  topBezelGrey >= 0.26 &&
                  sideBezelGrey >= 0.22 &&
                  lowBezelGrey >= 0.14 &&
                  bezelScore >= 0.30 &&
                  sideBrick <= 0.24
                ) {
                  const score = innerBrickF * 0.55 + bezelScore * 0.55 + botDarkF * 0.40 + (1 - sideBrick) * 0.12;
                  if (score >= 0.96) {
                    candidates.push({
                      x: cx0,
                      y,
                      bw: cx1 - cx0,
                      bh: y1 - y,
                      kind: 'block',
                      variant: 'brick',
                      score,
                    });
                  }
                }
              }
              continue;
            }
          }

          // --- B2. PURE GREY X-BEVEL BLOCK ---
          const highSatAllF = rectFrac(satHighSat, ix0 + 1, y + 2, ix1 - 1, y1 - 2);
          if (highSatAllF <= 0.08) {
            const botDarkF = rectFrac(satDark, ix0 + 1, y + bh * 0.77, ix1 - 1, y1 - 1);
            if (botDarkF >= 0.56) {
              const faceGreyDarkF = rectFrac(satGrey, ix0 + 1, y + 2, ix1 - 1, faceBot) +
                rectFrac(satDark, ix0 + 1, y + 2, ix1 - 1, faceBot);
              // Require genuine dark block perimeter (downscaled 1-2px outline lowers edge luma vs interior top)
              const leftEdgeL = nearLeftWall ? 40 : rectSum(satLuma, x, y + 3, x + 2, faceBot) / Math.max(1, 2 * Math.max(1, faceBot - (y + 3)));
              const rightEdgeL = nearRightWall ? 40 : rectSum(satLuma, x + bw - 2, y + 3, x + bw, faceBot) / Math.max(1, 2 * Math.max(1, faceBot - (y + 3)));

              if (faceGreyDarkF >= 0.74 && leftEdgeL <= 115 && rightEdgeL <= 115) {
                const tX0 = Math.max(ix0 + 1, x + bw * 0.16);
                const tX1 = Math.min(ix1 - 1, x + bw * 0.84);
                const topL = rectSum(satLuma, tX0, y + bh * 0.08, tX1, y + bh * 0.30) /
                  Math.max(1, Math.max(1, tX1 - tX0) * (bh * 0.22));
                const lowL = rectSum(satLuma, tX0, y + bh * 0.52, tX1, y + bh * 0.75) /
                  Math.max(1, Math.max(1, tX1 - tX0) * (bh * 0.23));
                const botL = rectSum(satLuma, ix0 + 2, y + bh * 0.80, ix1 - 2, y1 - 1) /
                  Math.max(1, Math.max(1, ix1 - ix0 - 4) * (bh * 0.19));

                if (topL - lowL >= 22 && botL <= 46 && topL >= 70 && topL <= 172 && leftEdgeL < topL - 14 && rightEdgeL < topL - 14) {
                  const N = greyTpl.N;
                  const patch = new Float32Array(N * N);
                  let pMean = 0;
                  for (let gy = 0; gy < N; gy++) {
                    const py = clamp(Math.floor(y + ((gy + 0.5) / N) * bh), 0, h - 1);
                    for (let gx = 0; gx < N; gx++) {
                      const px = clamp(Math.floor(x + ((gx + 0.5) / N) * bw), 0, w - 1);
                      const v = lumaArr[py * w + px] / 255;
                      patch[gy * N + gx] = v;
                      pMean += v;
                    }
                  }
                  pMean /= patch.length;
                  let pNorm = 0;
                  for (let i = 0; i < patch.length; i++) { patch[i] -= pMean; pNorm += patch[i] * patch[i]; }
                  pNorm = Math.sqrt(pNorm) || 1;
                  let zncc = 0;
                  for (let i = 0; i < patch.length; i++) zncc += (patch[i] / pNorm) * greyTpl.data[i];

                  if (zncc >= 0.54) {
                    const score = zncc * 0.85 + botDarkF * 0.40 + (1 - highSatAllF) * 0.20;
                    if (score >= 0.94) {
                      candidates.push({
                        x: cx0,
                        y,
                        bw: cx1 - cx0,
                        bh: y1 - y,
                        kind: 'block',
                        variant: 'grey',
                        score,
                      });
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    // Non-maximum suppression allowing adjacent touching blocks (min spacing ~0.72 * bw)
    candidates.sort((a, b) => b.score - a.score);
    const kept = [];
    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const cx = cand.x + cand.bw / 2;
      const cy = cand.y + cand.bh / 2;
      const dup = kept.some((k) => {
        const kx = k.x + k.bw / 2;
        const ky = k.y + k.bh / 2;
        const minSepX = Math.min(cand.bw, k.bw) * 0.72;
        const minSepY = Math.min(cand.bh, k.bh) * 0.72;
        return Math.abs(cx - kx) < minSepX && Math.abs(cy - ky) < minSepY;
      });
      if (!dup) {
        kept.push(cand);
        if (kept.length >= 24) break;
      }
    }

    // =========================================================================
    // PASS C: Stacked-Column Grid Recovery (recovers blocks partially occluded by a Boss/Ally sprite!)
    // =========================================================================
    const blocksOnly = kept.filter((k) => k.kind === 'block');
    if (blocksOnly.length >= 2) {
      // Group confirmed blocks by aligned column & SAME variant (|cx_a - cx_b| < 6px)
      const colGroups = [];
      for (const b of blocksOnly) {
        const bcx = b.x + b.bw / 2;
        let grp = colGroups.find((g) => g.variant === b.variant && Math.abs(g.cx - bcx) <= 6);
        if (!grp) {
          grp = { cx: bcx, variant: b.variant, items: [] };
          colGroups.push(grp);
        }
        grp.items.push(b);
      }

      for (const grp of colGroups) {
        if (grp.items.length < 2) continue;
        grp.items.sort((a, b) => a.y - b.y);
        const avgW = grp.items.reduce((s, it) => s + it.bw, 0) / grp.items.length;
        const avgH = grp.items.reduce((s, it) => s + it.bh, 0) / grp.items.length;
        const avgX = grp.items.reduce((s, it) => s + it.x, 0) / grp.items.length;
        const variant = grp.items[0].variant;

        // Estimate tile vertical pitch from closest adjacent pair (or fallback to avgH)
        let pitch = avgH;
        for (let i = 1; i < grp.items.length; i++) {
          const dy = grp.items[i].y - grp.items[i - 1].y;
          if (dy >= avgH * 0.82 && dy <= avgH * 1.18) {
            pitch = dy;
            break;
          }
        }

        for (let i = 1; i < grp.items.length; i++) {
          const prev = grp.items[i - 1];
          const next = grp.items[i];
          const gap = next.y - prev.y;
          const steps = Math.round(gap / pitch);
          if (steps >= 2 && steps <= 4 && Math.abs(gap - steps * pitch) <= pitch * 0.32) {
            for (let k = 1; k < steps; k++) {
              const gy = Math.round(prev.y + k * (gap / steps));
              const gx = Math.round(avgX);
              const gw = Math.round(avgW);
              const gh = Math.round(avgH);
              const ix0 = Math.max(gx, dwLeftPx);
              const ix1 = Math.min(gx + gw, w - dwRightPx);
              if (ix1 - ix0 < 6) continue;

              // Confirm partial block evidence (brick/grey bezel/dark pedestal peeks out around boss/ally sprite)
              const hasBrick = variant === 'brick' && rectFrac(satBrick, ix0, gy, ix1, gy + gh) >= 0.14;
              const hasGreyOrDark =
                rectFrac(satGrey, ix0, gy, ix1, gy + gh) + rectFrac(satDark, ix0, gy, ix1, gy + gh) >= 0.34;
              if (hasBrick || hasGreyOrDark) {
                const exists = kept.some((o) => Math.abs((o.x + o.bw / 2) - (gx + gw / 2)) < gw * 0.65 && Math.abs((o.y + o.bh / 2) - (gy + gh / 2)) < gh * 0.65);
                if (!exists) {
                  kept.push({
                    x: gx,
                    y: gy,
                    bw: gw,
                    bh: gh,
                    kind: 'block',
                    variant,
                    score: 0.95,
                  });
                }
              }
            }
          }
        }
      }
    }

    return kept.map((k, idx) => ({
      id: `${k.kind === 'energy_container' ? 'ec' : 'blk'}_a_${idx + 1}`,
      kind: k.kind,
      variant: k.variant,
      u: Number(clamp(k.x / w, 0, 0.96).toFixed(4)),
      v: Number(clamp(k.y / h, 0, 0.96).toFixed(4)),
      uw: Number(clamp(k.bw / w, 0.06, 0.30).toFixed(4)),
      vh: Number(clamp(k.bh / h, 0.06, 0.30).toFixed(4)),
      confidence: Number(clamp(k.score / 1.45, 0.5, 0.99).toFixed(2)),
      auto: true,
    }));
  }

  function analyzeScreenshot(drawable, options) {
    const boundsResult = detectArenaBounds(drawable);
    const entityResult = detectEnemiesAndWeakPoints(drawable, boundsResult.arenaNorm, options);
    const activeAlly = detectActiveAlly(drawable, boundsResult.arenaNorm);
    const obstacles = detectBlocksAndContainers(drawable, boundsResult.arenaNorm);
    return {
      arenaNorm: boundsResult.arenaNorm,
      boundsConfidence: boundsResult.confidence,
      boundsMethod: boundsResult.method,
      enemies: entityResult.enemies,
      weakPoints: entityResult.weakPoints,
      rejected: entityResult.rejected,
      activeAlly,
      obstacles,
    };
  }

  MSAssistant.Vision = {
    detectArenaBounds,
    detectActiveDeckSlot,
    detectActiveAlly,
    detectBlocksAndContainers,
    detectEnemiesAndWeakPoints,
    analyzeScreenshot,
  };
})(window);
