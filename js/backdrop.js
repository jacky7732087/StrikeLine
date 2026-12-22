(function (global) {
  'use strict';

  const MSAssistant = (global.MSAssistant = global.MSAssistant || {});

  /**
   * Computes an aspect-ratio-preserving "contain" rectangle inside a viewport.
   */
  function computeContainRect(srcW, srcH, dstW, dstH, padding) {
    const pad = padding || 0;
    const availW = Math.max(1, dstW - pad * 2);
    const availH = Math.max(1, dstH - pad * 2);
    const scale = Math.min(availW / srcW, availH / srcH);
    const width = srcW * scale;
    const height = srcH * scale;
    return {
      x: (dstW - width) / 2,
      y: (dstH - height) / 2,
      width,
      height,
      scale,
    };
  }

  class BackdropManager {
    constructor(callbacks) {
      this.callbacks = callbacks || {};
      this.mode = 'demo'; // 'demo' | 'image' | 'stream'
      this.image = null;
      this.imageName = '';
      this.objectUrl = null;

      this.stream = null;
      this.video = document.createElement('video');
      this.video.muted = true;
      this.video.playsInline = true;
      this.video.autoplay = true;

      this.isFrozen = false;
      this.frozenCanvas = null;

      this.demoAspect = 9 / 16; // Classic portrait mobile aspect ratio
    }

    _notifyChange(reason) {
      if (typeof this.callbacks.onChange === 'function') {
        this.callbacks.onChange({
          mode: this.mode,
          isFrozen: this.isFrozen,
          sourceName: this.getSourceLabel(),
          reason,
        });
      }
    }

    _notifyStatus(message, type) {
      if (typeof this.callbacks.onStatus === 'function') {
        this.callbacks.onStatus(message, type || 'info');
      }
    }

    getSourceLabel() {
      if (this.mode === 'image') return this.imageName || 'Screenshot';
      if (this.mode === 'stream') return this.isFrozen ? 'Live Screen (Frozen)' : 'Live Screen Capture';
      return 'Demo Arena (9:16)';
    }

    getSourceDimensions() {
      if (this.mode === 'image' && this.image && this.image.naturalWidth > 0) {
        return { width: this.image.naturalWidth, height: this.image.naturalHeight };
      }
      if (this.mode === 'stream') {
        if (this.isFrozen && this.frozenCanvas && this.frozenCanvas.width > 0) {
          return { width: this.frozenCanvas.width, height: this.frozenCanvas.height };
        }
        if (this.video && this.video.videoWidth > 0) {
          return { width: this.video.videoWidth, height: this.video.videoHeight };
        }
      }
      // Demo board virtual dimensions
      return { width: 900, height: 1600 };
    }

    getDrawable() {
      if (this.mode === 'image' && this.image) return this.image;
      if (this.mode === 'stream') {
        if (this.isFrozen && this.frozenCanvas) return this.frozenCanvas;
        if (this.video && this.video.readyState >= 2) return this.video;
      }
      return null;
    }

    isLiveAnimating() {
      return this.mode === 'stream' && !this.isFrozen && !!this.stream;
    }

    loadFile(file) {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        this._notifyStatus('Please select or drop a valid image file (PNG, JPG, WebP).', 'error');
        return;
      }

      this.stopStream(false);
      if (this.objectUrl) {
        URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = null;
      }

      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        this.objectUrl = url;
        this.image = img;
        this.imageName = file.name || 'Pasted Screenshot';
        this.mode = 'image';
        this.isFrozen = false;
        this._notifyStatus(`Loaded "${this.imageName}" (${img.naturalWidth}×${img.naturalHeight}).`, 'success');
        this._notifyChange('image-loaded');
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        this._notifyStatus('Failed to decode the image file.', 'error');
      };
      img.src = url;
    }

    handlePasteEvent(event) {
      const items = event.clipboardData && event.clipboardData.items;
      if (!items) return false;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          const blob = items[i].getAsFile();
          if (blob) {
            const namedFile = new File([blob], 'Clipboard Screenshot', { type: blob.type });
            this.loadFile(namedFile);
            return true;
          }
        }
      }
      return false;
    }

    async pasteFromClipboardAPI() {
      if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
        this._notifyStatus('Press Ctrl+V (or Cmd+V) directly on the page to paste a screenshot.', 'info');
        return false;
      }
      try {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith('image/'));
          if (imgType) {
            const blob = await item.getType(imgType);
            const namedFile = new File([blob], 'Clipboard Screenshot', { type: imgType });
            this.loadFile(namedFile);
            return true;
          }
        }
        this._notifyStatus('No image found in clipboard. Take a screenshot first, then press Ctrl+V.', 'warning');
        return false;
      } catch (err) {
        this._notifyStatus('Clipboard button blocked by browser — just press Ctrl+V directly on the page!', 'info');
        return false;
      }
    }

    async startScreenCapture() {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
        const isFileProtocol = global.location && global.location.protocol === 'file:';
        const hint = isFileProtocol
          ? 'Live Screen Capture requires http://localhost (run serve.ps1) or HTTPS. Screenshot Upload & Ctrl+V work everywhere!'
          : 'Live Screen Capture is not supported in this browser.';
        this._notifyStatus(hint, 'warning');
        return false;
      }

      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
          video: {
            cursor: 'never',
            frameRate: { ideal: 30, max: 60 },
          },
          audio: false,
        });

        this.stopStream(false);
        this.stream = stream;
        this.video.srcObject = stream;
        this.isFrozen = false;
        this.frozenCanvas = null;

        const [videoTrack] = stream.getVideoTracks();
        if (videoTrack) {
          videoTrack.onended = () => {
            if (this.stream === stream) {
              this.stopStream(true);
              this._notifyStatus('Screen capture ended.', 'info');
            }
          };
        }

        await this.video.play();
        this.mode = 'stream';
        this._notifyStatus('Live screen capture active! Click "Freeze Frame" anytime to pause while aiming.', 'success');
        this._notifyChange('stream-started');
        return true;
      } catch (err) {
        if (err && err.name === 'NotAllowedError') {
          this._notifyStatus('Screen capture was cancelled.', 'info');
        } else {
          this._notifyStatus('Could not start screen capture: ' + (err && err.message ? err.message : 'Unknown error'), 'error');
        }
        return false;
      }
    }

    toggleFreeze() {
      if (this.mode !== 'stream' || !this.stream) return false;

      if (!this.isFrozen) {
        const w = this.video.videoWidth;
        const h = this.video.videoHeight;
        if (w > 0 && h > 0) {
          const off = document.createElement('canvas');
          off.width = w;
          off.height = h;
          const ctx = off.getContext('2d');
          ctx.drawImage(this.video, 0, 0, w, h);
          this.frozenCanvas = off;
          this.isFrozen = true;
          this._notifyStatus('Frame frozen — adjust your angle freely.', 'info');
          this._notifyChange('stream-frozen');
        }
      } else {
        this.isFrozen = false;
        this.frozenCanvas = null;
        this._notifyStatus('Resumed live screen capture.', 'info');
        this._notifyChange('stream-resumed');
      }
      return this.isFrozen;
    }

    stopStream(notify) {
      if (this.stream) {
        this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
      }
      this.video.srcObject = null;
      this.isFrozen = false;
      this.frozenCanvas = null;
      if (this.mode === 'stream') {
        this.mode = this.image ? 'image' : 'demo';
      }
      if (notify !== false) {
        this._notifyChange('stream-stopped');
      }
    }

    loadDataUrl(dataUrl, sourceName, reason) {
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        return false;
      }
      this.stopStream(false);
      if (this.objectUrl) {
        URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = null;
      }
      const img = new Image();
      img.onload = () => {
        this.image = img;
        this.imageName = sourceName || 'Saved Stage';
        this.mode = 'image';
        this.isFrozen = false;
        this._notifyChange(reason || 'stage-loaded');
      };
      img.onerror = () => {
        this._notifyStatus('Saved stage screenshot could not be decoded.', 'warning');
      };
      img.src = dataUrl;
      return true;
    }

    clearToDemoSilent() {
      this.stopStream(false);
      if (this.objectUrl) {
        URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = null;
      }
      this.image = null;
      this.imageName = '';
      this.mode = 'demo';
      this._notifyChange('stage-loaded');
    }

    clearToDemo() {
      this.stopStream(false);
      if (this.objectUrl) {
        URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = null;
      }
      this.image = null;
      this.imageName = '';
      this.mode = 'demo';
      this._notifyStatus('Switched back to Demo Arena.', 'info');
      this._notifyChange('cleared');
    }

    /**
     * Generates a realistic V3 Monster Strike battle screenshot (9:16 portrait)
     * featuring: top HP HUD, bottom 4-character deck, 4 matching player ally orbs on the field,
     * 2 purple warps, 2 red mines, 1 damage wall, 2 blue deceleration panels,
     * 1 large Boss with a translucent Gravity Barrier & rotating double-triangle weak point,
     * and 3 non-boss mobs each with horizontal HP bars underneath.
     */
    loadSampleStage() {
      this.stopStream(false);
      if (this.objectUrl) {
        URL.revokeObjectURL(this.objectUrl);
        this.objectUrl = null;
      }

      const w = 540;
      const h = 960;
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');

      // Outer dark phone chrome
      ctx.fillStyle = '#0a0d14';
      ctx.fillRect(0, 0, w, h);

      // Top Monster Strike HUD (0 .. 138)
      const hudH = 138;
      const hudGrad = ctx.createLinearGradient(0, 0, 0, hudH);
      hudGrad.addColorStop(0, '#1f2937');
      hudGrad.addColorStop(1, '#111827');
      ctx.fillStyle = hudGrad;
      ctx.fillRect(0, 0, w, hudH);

      // Classic green team HP bar in top HUD
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(40, 44, w - 80, 22);
      const hpGrad = ctx.createLinearGradient(44, 48, w - 90, 48);
      hpGrad.addColorStop(0, '#22c55e');
      hpGrad.addColorStop(1, '#4ade80');
      ctx.fillStyle = hpGrad;
      ctx.fillRect(44, 48, w - 135, 14);

      // Boss HP bar strip in top HUD
      ctx.fillStyle = '#7f1d1d';
      ctx.fillRect(72, 92, w - 144, 14);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(74, 94, (w - 148) * 0.72, 10);

      // Metallic HUD separator bevel
      ctx.fillStyle = '#64748b';
      ctx.fillRect(0, hudH - 3, w, 3);

      // Arena battlefield rectangle: strict Monster Strike 640x720 (8:9 W:H) = 504x567 (63px per 80u tile)
      const ax = 18;
      const ay = 140;
      const aw = 504;
      const ah = 567;

      // Side metallic wall trims
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, ay, ax, ah);
      ctx.fillRect(ax + aw, ay, w - (ax + aw), ah);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(ax - 2, ay, 2, ah);
      ctx.fillRect(ax + aw, ay, 2, ah);

      // Tiled dungeon floor (exact 8x9 Monster Strike tile grid)
      const floorGrad = ctx.createLinearGradient(ax, ay, ax, ay + ah);
      floorGrad.addColorStop(0, '#273142');
      floorGrad.addColorStop(1, '#1f2837');
      ctx.fillStyle = floorGrad;
      ctx.fillRect(ax, ay, aw, ah);

      const tile = aw / 8;
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      for (let r = 0; r < 9; r++) {
        for (let col = 0; col < 8; col++) {
          if ((r + col) % 2 === 0) {
            ctx.fillRect(ax + col * tile, ay + r * tile, tile, tile);
          }
        }
      }

      // --- GIMMICK 1: Red Damage Wall along right perimeter wall ---
      const dwGrad = ctx.createLinearGradient(ax + aw - 14, 0, ax + aw, 0);
      dwGrad.addColorStop(0, 'rgba(239, 68, 68, 0.15)');
      dwGrad.addColorStop(0.5, 'rgba(249, 115, 22, 0.92)');
      dwGrad.addColorStop(1, '#fef08a');
      ctx.fillStyle = dwGrad;
      ctx.fillRect(ax + aw - 12, ay + 60, 12, ah - 120);

      // --- GIMMICK 2: Two Blue Deceleration Panels (減速床) on the floor ---
      function drawDecelPanel(px, py, pw, ph) {
        ctx.save();
        ctx.fillStyle = '#1d4ed8';
        ctx.fillRect(px, py, pw, ph);
        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 3;
        ctx.strokeRect(px + 1.5, py + 1.5, pw - 3, ph - 3);
        ctx.strokeStyle = 'rgba(191, 219, 254, 0.8)';
        ctx.lineWidth = 2.5;
        for (let k = -1; k <= 1; k++) {
          const cy = py + ph / 2 + k * 12;
          ctx.beginPath();
          ctx.moveTo(px + 12, cy - 5);
          ctx.lineTo(px + pw / 2, cy + 5);
          ctx.lineTo(px + pw - 12, cy - 5);
          ctx.stroke();
        }
        ctx.restore();
      }
      drawDecelPanel(ax + aw * 0.68, ay + ah * 0.14, 62, 54);
      drawDecelPanel(ax + aw * 0.10, ay + ah * 0.72, 62, 54);

      // --- GIMMICK 3: Two Swirling Purple Warps (ワープ) ---
      function drawWarp(wx, wy, wr) {
        ctx.save();
        const wg = ctx.createRadialGradient(wx, wy, wr * 0.15, wx, wy, wr);
        wg.addColorStop(0, '#2e1065');
        wg.addColorStop(0.55, '#9333ea');
        wg.addColorStop(0.85, '#d946ef');
        wg.addColorStop(1, 'rgba(192, 38, 211, 0)');
        ctx.fillStyle = wg;
        ctx.beginPath();
        ctx.arc(wx, wy, wr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#f0abfc';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(wx, wy, wr * 0.62, 0.3, Math.PI * 1.6);
        ctx.stroke();
        ctx.restore();
      }
      drawWarp(ax + aw * 0.36, ay + ah * 0.15, 24);
      drawWarp(ax + aw * 0.78, ay + ah * 0.44, 24);

      // --- GIMMICK 4: Two Red Spiked Mines (地雷) ---
      function drawMine(mx, my, mr) {
        ctx.save();
        ctx.fillStyle = '#18181b';
        ctx.beginPath();
        ctx.arc(mx, my, mr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 4;
        ctx.stroke();
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.arc(mx, my, mr * 0.48, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('2', mx, my + 0.5);
        ctx.restore();
      }
      drawMine(ax + aw * 0.54, ay + ah * 0.68, 18);
      drawMine(ax + aw * 0.14, ay + ah * 0.45, 18);

      // Arena inner stone border
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.strokeRect(ax, ay, aw, ah);

      // Helper: Draw distinct player character portrait (used in BOTH bottom deck AND field ally orbs!)
      const allyThemes = [
        { rim: '#ef4444', bg: '#7f1d1d', hair: '#fde047', face: '#fed7aa' }, // Slot 1: Fire
        { rim: '#38bdf8', bg: '#0c4a6e', hair: '#e0f2fe', face: '#fde68a' }, // Slot 2: Water
        { rim: '#22c55e', bg: '#14532d', hair: '#bbf7d0', face: '#fed7aa' }, // Slot 3: Wood
        { rim: '#facc15', bg: '#713f12', hair: '#fef9c3', face: '#fde68a' }, // Slot 4: Light
      ];

      function drawAllyPortrait(cx, cy, r, theme) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.fillStyle = theme.bg;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
        ctx.fillStyle = theme.hair;
        ctx.beginPath();
        ctx.arc(cx, cy - r * 0.18, r * 0.62, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = theme.face;
        ctx.beginPath();
        ctx.arc(cx, cy + r * 0.12, r * 0.42, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = theme.rim;
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }

      // --- Bottom 4-monster deck (750 .. 960) with distinct portraits ---
      const deckY = ay + ah + 2;
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, deckY, w, h - deckY);
      ctx.fillStyle = '#64748b';
      ctx.fillRect(0, deckY, w, 3);

      // Bottom 4-monster deck: raise active Slot 3 (index 2) upward by 14px like Monster Strike's active shooter!
      const activeSlotIndex = 2;
      const cardW = (w - 50) / 4;
      for (let i = 0; i < 4; i++) {
        const isActive = i === activeSlotIndex;
        const cx = 10 + i * (cardW + 10);
        const cy = deckY + (isActive ? 10 : 24);
        ctx.fillStyle = isActive ? '#26354d' : '#1e293b';
        ctx.fillRect(cx, cy, cardW, 134);
        drawAllyPortrait(cx + cardW / 2, cy + 62, Math.min(cardW * 0.36, 42), allyThemes[i]);
        ctx.strokeStyle = isActive ? '#fde047' : allyThemes[i].rim;
        ctx.lineWidth = isActive ? 4 : 3;
        ctx.strokeRect(cx + 1.5, cy + 1.5, cardW - 3, 131);
      }

      // --- Draw 4 Player Ally Orbs on the battlefield (should be EXCLUDED as enemies!) ---
      const allyPositions = [
        [0.32, 0.79],
        [0.46, 0.85],
        [0.68, 0.82],
        [0.84, 0.85],
      ];
      for (let i = 0; i < 4; i++) {
        drawAllyPortrait(ax + aw * allyPositions[i][0], ay + ah * allyPositions[i][1], 22, allyThemes[i]);
      }

      // Helper: Draw Monster Strike enemy + optional horizontal mob HP bar underneath
      function drawEnemySprite(cx, cy, r, primary, accent, turnNum, hasHpBar, hpFillFrac) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(cx, cy + r * 0.78, r * 0.85, r * 0.3, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.fill();

        const grad = ctx.createRadialGradient(cx - r * 0.25, cy - r * 0.25, r * 0.15, cx, cy, r);
        grad.addColorStop(0, accent);
        grad.addColorStop(0.7, primary);
        grad.addColorStop(1, '#1e1024');
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 4;
        ctx.stroke();

        ctx.fillStyle = '#fef3c7';
        ctx.beginPath();
        ctx.arc(cx - r * 0.28, cy - r * 0.12, r * 0.13, 0, Math.PI * 2);
        ctx.arc(cx + r * 0.28, cy - r * 0.12, r * 0.13, 0, Math.PI * 2);
        ctx.fill();

        // Turn countdown badge
        const bx = cx + r * 0.65;
        const by = cy - r * 0.62;
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(10, r * 0.22), 0, Math.PI * 2);
        ctx.fillStyle = '#991b1b';
        ctx.fill();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${Math.round(Math.max(10, r * 0.24))}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(turnNum), bx, by + 0.5);

        // Classic Monster Strike horizontal HP bar directly below non-boss mobs
        if (hasHpBar) {
          const barW = Math.max(54, r * 1.75);
          const barH = 9;
          const barX = cx - barW / 2;
          const barY = cy + r + 5;
          ctx.fillStyle = '#05080f';
          ctx.fillRect(barX - 2, barY - 2, barW + 4, barH + 4);
          ctx.fillStyle = '#1f2937';
          ctx.fillRect(barX, barY, barW, barH);
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(barX, barY, barW * (hpFillFrac || 0.85), barH);
        }
        ctx.restore();
      }

      // Helper: Draw Monster Strike's iconic Rotating Double-Triangle Weak Point (弱点)
      function drawDoubleTriangleWeakPoint(wx, wy, rOuter, baseDeg, relDeg) {
        ctx.save();
        // Soft luminous aurora glow
        const glow = ctx.createRadialGradient(wx, wy, 2, wx, wy, rOuter * 1.45);
        glow.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
        glow.addColorStop(0.45, 'rgba(250, 204, 21, 0.72)');
        glow.addColorStop(0.8, 'rgba(249, 115, 22, 0.40)');
        glow.addColorStop(1, 'rgba(249, 115, 22, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(wx, wy, rOuter * 1.45, 0, Math.PI * 2);
        ctx.fill();

        function strokeTri(rad, rotDeg, lineW, color) {
          ctx.beginPath();
          for (let k = 0; k < 3; k++) {
            const a = ((rotDeg + k * 120) * Math.PI) / 180;
            const px = wx + Math.cos(a) * rad;
            const py = wy + Math.sin(a) * rad;
            if (k === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.strokeStyle = color;
          ctx.lineWidth = lineW;
          ctx.lineJoin = 'miter';
          ctx.stroke();
        }

        // Outer triangle (vivid glowing border + white-hot core)
        strokeTri(rOuter, baseDeg, 5.2, '#f97316');
        strokeTri(rOuter, baseDeg, 2.6, '#ffffff');
        // Counter-rotated inner triangle (double-triangle emblem)
        strokeTri(rOuter * 0.64, baseDeg + relDeg, 4.2, '#facc15');
        strokeTri(rOuter * 0.64, baseDeg + relDeg, 2.2, '#ffffff');
        ctx.restore();
      }

      // --- BOSS with Translucent Gravity Barrier Ring + Rotating Double-Triangle Weak Point ---
      const bossX = ax + aw * 0.54;
      const bossY = ay + ah * 0.34;
      const bossR = aw * 0.16;

      // Translucent Gravity Barrier ring around Boss (must NOT inflate hitbox!)
      ctx.save();
      ctx.beginPath();
      ctx.arc(bossX, bossY, bossR * 1.55, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(167, 139, 250, 0.45)';
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bossX, bossY, bossR * 1.42, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(216, 180, 254, 0.25)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();

      drawEnemySprite(bossX, bossY, bossR, '#b91c1c', '#f97316', 3, false);

      // Rotating Double-Triangle Weak Point on Boss left-bottom perimeter (30° rotated double triangle)
      drawDoubleTriangleWeakPoint(bossX - bossR * 0.72, bossY + bossR * 0.34, 21, 18, 36);

      // --- 3 Non-Boss Enemies (Mobs) with Monster Strike Horizontal HP Bars below ---
      drawEnemySprite(ax + aw * 0.18, ay + ah * 0.24, aw * 0.078, '#7e22ce', '#e879f9', 2, true, 0.9);
      drawEnemySprite(ax + aw * 0.80, ay + ah * 0.62, aw * 0.080, '#b45309', '#facc15', 4, true, 0.65);
      drawEnemySprite(ax + aw * 0.28, ay + ah * 0.56, aw * 0.076, '#0f766e', '#2dd4bf', 1, true, 1.0);

      // --- V5 Stage Obstacles: Grey X-Bevel Block, Brick-Red Block, and Yellow Energy Container ---
      function drawGreyBlock(bx, by, bw, bh) {
        ctx.save();
        const faceH = bh * 0.78;
        ctx.fillStyle = '#090b10';
        ctx.fillRect(bx, by, bw, bh);
        // Top bright triangle
        ctx.fillStyle = '#9aa0b4';
        ctx.beginPath(); ctx.moveTo(bx + 3, by + 3); ctx.lineTo(bx + bw - 3, by + 3); ctx.lineTo(bx + bw / 2, by + faceH / 2); ctx.closePath(); ctx.fill();
        // Left & right mid-slate triangles
        ctx.fillStyle = '#5f667a';
        ctx.beginPath(); ctx.moveTo(bx + 3, by + 3); ctx.lineTo(bx + 3, by + faceH); ctx.lineTo(bx + bw / 2, by + faceH / 2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#535a6e';
        ctx.beginPath(); ctx.moveTo(bx + bw - 3, by + 3); ctx.lineTo(bx + bw - 3, by + faceH); ctx.lineTo(bx + bw / 2, by + faceH / 2); ctx.closePath(); ctx.fill();
        // Bottom dark triangle
        ctx.fillStyle = '#2d3242';
        ctx.beginPath(); ctx.moveTo(bx + 3, by + faceH); ctx.lineTo(bx + bw - 3, by + faceH); ctx.lineTo(bx + bw / 2, by + faceH / 2); ctx.closePath(); ctx.fill();
        // Bright X diagonal ridge
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(bx + 4, by + 4); ctx.lineTo(bx + bw - 4, by + faceH - 2); ctx.moveTo(bx + bw - 4, by + 4); ctx.lineTo(bx + 4, by + faceH - 2); ctx.stroke();
        // Outer dark border & pure-black 3D front pedestal
        ctx.fillStyle = '#08090d';
        ctx.fillRect(bx, by + faceH, bw, bh - faceH);
        ctx.strokeStyle = '#050608';
        ctx.lineWidth = 3;
        ctx.strokeRect(bx + 1.5, by + 1.5, bw - 3, bh - 3);
        ctx.restore();
      }

      function drawBrickBlock(bx, by, bw, bh) {
        ctx.save();
        const faceH = bh * 0.76;
        // Cool grey metallic outer bezel
        ctx.fillStyle = '#6c7285';
        ctx.fillRect(bx, by, bw, faceH);
        ctx.fillStyle = '#9aa0b4';
        ctx.fillRect(bx + 2, by + 2, bw - 4, bh * 0.10);
        // Dusty brick-red inner pad
        ctx.fillStyle = '#b46f79';
        ctx.fillRect(bx + bw * 0.16, by + bh * 0.13, bw * 0.68, bh * 0.52);
        // Pure-black 3D bottom pedestal
        ctx.fillStyle = '#0d0e14';
        ctx.fillRect(bx, by + faceH, bw, bh - faceH);
        ctx.strokeStyle = '#07080c';
        ctx.lineWidth = 3;
        ctx.strokeRect(bx + 1.5, by + 1.5, bw - 3, bh - 3);
        ctx.restore();
      }

      function drawEnergyContainer(bx, by, bw, bh, numText) {
        ctx.save();
        const faceH = bh * 0.74;
        // Vivid golden-yellow top box
        ctx.fillStyle = '#facc15';
        ctx.fillRect(bx + 2, by + 2, bw - 4, faceH - 2);
        ctx.fillStyle = '#fde047';
        ctx.fillRect(bx + 4, by + 4, bw - 8, 6);
        // Recessed olive-brown number in center
        ctx.fillStyle = '#715b08';
        ctx.font = `900 ${Math.round(bw * 0.52)}px Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(numText || '1'), bx + bw / 2, by + faceH * 0.52);
        // Grey/white diagonal striped 3D bottom lip
        ctx.fillStyle = '#52525b';
        ctx.fillRect(bx + 2, by + faceH, bw - 4, bh - faceH - 2);
        ctx.strokeStyle = '#e4e4e7';
        ctx.lineWidth = 3;
        for (let sx = bx + 8; sx < bx + bw - 6; sx += 13) {
          ctx.beginPath(); ctx.moveTo(sx, by + bh - 4); ctx.lineTo(sx + 6, by + faceH + 2); ctx.stroke();
        }
        // Crisp black outer outline
        ctx.strokeStyle = '#09090b';
        ctx.lineWidth = 3.5;
        ctx.strokeRect(bx + 1.5, by + 1.5, bw - 3, bh - 3);
        ctx.restore();
      }

      const tileW = Math.round(aw / 8); // Exact 80x80u square tile (1/8 width, 1/9 height)
      const tileH = tileW;
      drawGreyBlock(ax + Math.round(aw * 0.04), ay + Math.round(ah * 0.36), tileW, tileH);
      drawBrickBlock(ax + Math.round(aw * 0.44), ay + Math.round(ah * 0.58), tileW, tileH);
      drawEnergyContainer(ax + Math.round(aw * 0.78), ay + Math.round(ah * 0.34), tileW, tileH, '1');

      const dataUrl = c.toDataURL('image/png');
      const img = new Image();
      img.onload = () => {
        this.image = img;
        this.imageName = 'Sample MS Stage V6 (640×720 · 8×9 Grid)';
        this.mode = 'image';
        this.isFrozen = false;
        this._notifyChange('image-loaded');
      };
      img.src = dataUrl;
    }
  }

  MSAssistant.Backdrop = {
    BackdropManager,
    computeContainRect,
  };
})(window);
