(async () => {
  'use strict';

  const DATA = window.PORTRAIT_DATA;
  if (!DATA || !DATA.cells) {
    console.error('Portrait data missing.');
    return;
  }

  const SOURCE_IMAGE = 'source.png';
  const sourceImage = new Image();
  sourceImage.src = SOURCE_IMAGE + '?v=' + Date.now();
  try {
    await sourceImage.decode();
  } catch (error) {
    console.error('Unable to load ' + SOURCE_IMAGE, error);
    return;
  }
  DATA.srcW = sourceImage.naturalWidth;
  DATA.srcH = sourceImage.naturalHeight;

  // Region identifiers matching portrait-data.js
  const R_HAIR  = 1;
  const R_FACE  = 2;
  const R_EYE_L = 3;
  const R_EYE_R = 4;
  const R_BINDI = 5;
  const R_HAND  = 6;
  const R_BODY  = 7;

  const COLS = DATA.cols;
  const ROWS = DATA.rows;
  const SRC_W = DATA.srcW;
  const SRC_H = DATA.srcH;
  const CELL_W = SRC_W / COLS;
  const CELL_H = SRC_H / ROWS;
  const RAMP = DATA.ramp;
  const RAMP_LEN = RAMP.length;
  const FALL_GLYPHS = ['.', ':', ',', ';', '-', '~', '+', '*', '!', '?'];
  const LID_SKIN_RAMP = [4, 6, 7, 8, 9, 12, 13, 14, 15]; // smooth skin texture chars: ;-~=+*#%@0

  DATA.faceCenter = [0.5, 0.44];
  DATA.eyes = {
    left: { cx: 0.438, cy: 0.333, rx: 0.028, ry: 0.035 },
    right: { cx: 0.55, cy: 0.333, rx: 0.028, ry: 0.035 },
  };

  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = COLS;
  sourceCanvas.height = ROWS;
  const sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  if (!sourceCtx) {
    console.error('Unable to process ' + SOURCE_IMAGE);
    return;
  }
  sourceCtx.drawImage(sourceImage, 0, 0, COLS, ROWS);
  const sourcePixels = sourceCtx.getImageData(0, 0, COLS, ROWS).data;
  const cells = [];

  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      const offset = (row * COLS + col) * 4;
      const r = sourcePixels[offset];
      const g = sourcePixels[offset + 1];
      const b = sourcePixels[offset + 2];
      const alpha = sourcePixels[offset + 3];
      if (alpha < 24) continue;

      const x = (col + 0.5) / COLS;
      const y = (row + 0.5) / ROWS;
      const luminance = 0.299 * r + 0.587 * g + 0.114 * b;
      const lum = Math.round(luminance * alpha / 255);
      const idx = clamp(Math.round(lum / 255 * (RAMP_LEN - 1)), 0, RAMP_LEN - 1);
      const leftEye = DATA.eyes.left;
      const rightEye = DATA.eyes.right;
      const leftEyeDist = Math.hypot((x - leftEye.cx) / leftEye.rx, (y - leftEye.cy) / leftEye.ry);
      const rightEyeDist = Math.hypot((x - rightEye.cx) / rightEye.rx, (y - rightEye.cy) / rightEye.ry);
      let region = R_BODY;
      let eyeU = 0;
      let eyeV = 0;

      if (leftEyeDist <= 1) {
        region = R_EYE_L;
        eyeU = Math.round((x - leftEye.cx) / leftEye.rx * 100);
        eyeV = Math.round((y - leftEye.cy) / leftEye.ry * 100);
      } else if (rightEyeDist <= 1) {
        region = R_EYE_R;
        eyeU = Math.round((x - rightEye.cx) / rightEye.rx * 100);
        eyeV = Math.round((y - rightEye.cy) / rightEye.ry * 100);
      } else if (y < 0.66 && (y < 0.2 || Math.abs(x - 0.5) > 0.19)) {
        region = R_HAIR;
      } else if (Math.hypot((x - 0.5) / 0.19, (y - 0.43) / 0.28) < 1) {
        region = R_FACE;
      }

      const hairZone = y < 0.22 ? 0 : x < 0.5 ? 1 : 2;
      const hairEdge = alpha < 220 ? 1 : 0;
      cells.push([
        col, row, idx, lum, region,
        region === R_HAIR ? Math.round((alpha / 255) * 100) : 0,
        Math.round(y * 255), hairZone,
        region === R_EYE_L || region === R_EYE_R ? eyeU : hairEdge,
        region === R_EYE_L || region === R_EYE_R ? eyeV : 0,
      ]);
    }
  }
  DATA.cells = cells;

  const FACE_CX = DATA.faceCenter[0] * SRC_W;
  const FACE_CY = DATA.faceCenter[1] * SRC_H;
  const EYE_MID_X = ((DATA.eyes.left.cx + DATA.eyes.right.cx) * 0.5) * SRC_W;
  const EYE_MID_Y = ((DATA.eyes.left.cy + DATA.eyes.right.cy) * 0.5) * SRC_H;

  // Timeline constants (seconds)
  const PHASE1_END = 5.0;     // 0–5s: top-to-bottom portrait materialization
  const REVEAL_END = 7.0;     // 5–7s: 2-second full portrait reveal hold
  const ZOOM_END   = 10.4;    // 7–10.4s: smooth cinematic zoom toward face
  const FACE_ZOOM_FACTOR = 1.3; // Change this: 1.0=no zoom, 1.3=subtle, 1.6=medium, 2.0=strong

  // Canvas setup
  const canvas = document.getElementById('wallpaper');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });

  // Offscreen lightweight bloom canvas (1/4 resolution) for subtle silver-white highlight glow
  const glowCanvas = document.createElement('canvas');
  const glowCtx = glowCanvas.getContext('2d', { alpha: true });

  // Quantized source-image color buckets (8 levels per channel)
  const COLOR_LEVELS = 8;
  const BUCKETS = COLOR_LEVELS * COLOR_LEVELS * COLOR_LEVELS;
  const PALETTE = new Array(BUCKETS);
  for (let i = 0; i < BUCKETS; i++) {
    const rq = (i >> 6) & 7;
    const gq = (i >> 3) & 7;
    const bq = i & 7;
    const ch = (q) => Math.min(255, Math.round((q / 7) * 255));
    PALETTE[i] = `rgb(${ch(rq)},${ch(gq)},${ch(bq)})`;
  }

  // Deterministic pseudo-random helper
  function hash01(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function smootherstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  // =========================================================================
  // CELL STORAGE (Typed arrays for zero-GC 60 FPS performance)
  // =========================================================================
  const rawCells = DATA.cells;
  const N = rawCells.length;

  const baseX       = new Float32Array(N);
  const baseY       = new Float32Array(N);
  const baseIdx     = new Uint8Array(N);
  const baseLum     = new Uint8Array(N);
  const regionArr   = new Uint8Array(N);
  const hairWeight  = new Float32Array(N);
  const hairStrand  = new Uint8Array(N);
  const hairZone    = new Uint8Array(N);
  const eyeU        = new Float32Array(N);
  const eyeV        = new Float32Array(N);
  const isHairEdge  = new Uint8Array(N);

  // Per-cell deterministic animation seeds
  const seedA       = new Float32Array(N);
  const seedB       = new Float32Array(N);
  const seedC       = new Float32Array(N);

  // Phase 1 materialization schedule per cell
  const spawnTime   = new Float32Array(N);
  const lockTime    = new Float32Array(N);
  const fallStartY  = new Float32Array(N);
  const fallDriftX  = new Float32Array(N);
  const floatHold   = new Float32Array(N); // >0 for cells that briefly float before locking

  // Interactive cursor spring-damper state per cell
  const curOffX     = new Float32Array(N);
  const curOffY     = new Float32Array(N);
  const curVelX     = new Float32Array(N);
  const curVelY     = new Float32Array(N);

  // Outer hair edge indices for stray drifting hair characters
  const hairEdgeIndices = [];

  for (let i = 0; i < N; i++) {
    const cell = rawCells[i];
    const col = cell[0];
    const row = cell[1];
    const idx = cell[2];
    const lum = cell[3];
    const reg = cell[4];
    const hw  = cell[5] / 100;
    const hs  = cell[6];
    const hz  = cell[7];
    const uOrEdge = cell[8];
    const vInt    = cell[9];

    baseX[i]      = (col + 0.5) * CELL_W;
    baseY[i]      = (row + 0.5) * CELL_H;
    baseIdx[i]    = idx;
    baseLum[i]    = lum;
    regionArr[i]  = reg;
    hairWeight[i] = hw;
    hairStrand[i] = hs;
    hairZone[i]   = hz;

    if (reg === R_EYE_L || reg === R_EYE_R) {
      eyeU[i] = uOrEdge / 100;
      eyeV[i] = vInt / 100;
    } else if (reg === R_HAIR && uOrEdge === 1) {
      isHairEdge[i] = 1;
      hairEdgeIndices.push(i);
    }

    const r1 = hash01(i * 1.13 + row * 7.3 + col * 3.1);
    const r2 = hash01(i * 2.71 + col * 11.9 + row * 1.7);
    const r3 = hash01(i * 4.37 + row * 5.9 + col * 13.3);
    seedA[i] = r1;
    seedB[i] = r2;
    seedC[i] = r3;

    // Top-to-bottom progressive materialization across 0.0s – 5.0s
    const rowFrac = row / (ROWS - 1);
    // Organic lateral ripple so each row builds gracefully instead of like a rigid scanline
    const colWave = Math.sin(col * 0.075 + row * 0.04) * 0.14 + (r1 - 0.5) * 0.24;
    const targetT = 0.58 + rowFrac * 4.05 + colWave;
    const fallDur = 0.58 + r2 * 0.68;

    lockTime[i]   = clamp(targetT, 0.35, PHASE1_END - 0.06);
    spawnTime[i]  = Math.max(0.02, lockTime[i] - fallDur);
    fallStartY[i] = -(115 + r3 * 225 + (1 - rowFrac) * 55);
    fallDriftX[i] = (r1 - 0.5) * 56;
    // ~24% of characters briefly hover/float before locking softly into place
    floatHold[i]  = r3 > 0.76 ? (0.14 + (r3 - 0.76) * 0.72) : 0;
  }

  // Per-cell color sampled from source.png (R,G,B)
  const cellR = new Uint8Array(N);
  const cellG = new Uint8Array(N);
  const cellB = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const offset = (rawCells[i][1] * COLS + rawCells[i][0]) * 4;
    cellR[i] = sourcePixels[offset];
    cellG[i] = sourcePixels[offset + 1];
    cellB[i] = sourcePixels[offset + 2];
  }

  // Average cheek/forehead color, used so a blink closes with skin
  // instead of a bright copy of the iris and the white of the eye.
  let skinR = 0, skinG = 0, skinB = 0, skinN = 0;
  for (let i = 0; i < N; i++) {
    if (regionArr[i] !== R_FACE) continue;
    const y = 0.299 * cellR[i] + 0.587 * cellG[i] + 0.114 * cellB[i];
    if (y < 105 || y > 205) continue;
    skinR += cellR[i];
    skinG += cellG[i];
    skinB += cellB[i];
    skinN++;
  }
  const SKIN = skinN
    ? [skinR / skinN, skinG / skinN, skinB / skinN]
    : [196, 150, 124];
  const LASH = [32, 20, 18];

  // Paint each glyph with the photo hue, at the ASCII luminance so the
  // portrait stays as readable as the old silver version.
  function colorFromRGB(r0, g0, b0, lum) {
    const y = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
    const chroma = Math.max(r0, g0, b0) - Math.min(r0, g0, b0);
    const t = (lum - 16) / 239;
    const tn = t < 0 ? 0 : t > 1 ? 1 : t;
    let r, g, b;
    // Near-black hair: keep a soft warm black. Amplifying channel noise
    // here turns dark strands green or blue.
    if (y < 52 && chroma < 30) {
      const hv = 20 + tn * 58;
      r = hv;
      g = hv * 0.90;
      b = hv * 0.84;
    } else {
      const sat = 1.28;
      r0 = y + (r0 - y) * sat;
      g0 = y + (g0 - y) * sat;
      b0 = y + (b0 - y) * sat;
      const maxC = r0 > g0 ? (r0 > b0 ? r0 : b0) : (g0 > b0 ? g0 : b0);
      const inv = 1 / (maxC > 1 ? maxC : 1);
      const rd = r0 * inv;
      const gd = g0 * inv;
      const bd = b0 * inv;
      const yDir = 0.299 * rd + 0.587 * gd + 0.114 * bd;
      const v = 42 + tn * 213;
      const scale = v / (yDir > 0.12 ? yDir : 0.12);
      r = rd * scale;
      g = gd * scale;
      b = bd * scale;
      const m = r > g ? (r > b ? r : b) : (g > b ? g : b);
      if (m > 255) {
        const s = 255 / m;
        r *= s;
        g *= s;
        b *= s;
      }
    }
    const q = (v) => {
      const n = Math.round((v / 255) * 7);
      return n < 0 ? 0 : n > 7 ? 7 : n;
    };
    return (q(r) << 6) | (q(g) << 3) | q(b);
  }

  function colorBucket(i, lum) {
    return colorFromRGB(cellR[i], cellG[i], cellB[i], lum);
  }

  function dustBucket(lum) {
    const v = lum * 0.72;
    const q = (n) => {
      const k = Math.round((n / 255) * 7);
      return k < 0 ? 0 : k > 7 ? 7 : k;
    };
    return (q(v) << 6) | (q(v * 0.96) << 3) | q(v * 0.90);
  }

  // Pre-allocated bucket draw buffers for main pass (zero per-frame GC)
  const BUCKET_CAP = N + 256;
  const bucketChar = Array.from({ length: BUCKETS }, () => new Uint8Array(BUCKET_CAP));
  const bucketX    = Array.from({ length: BUCKETS }, () => new Float32Array(BUCKET_CAP));
  const bucketY    = Array.from({ length: BUCKETS }, () => new Float32Array(BUCKET_CAP));
  const bucketCnt  = new Int32Array(BUCKETS);

  // Pre-allocated glow pass buffer (only brightest highlights + eye shimmer)
  const glowChar = new Uint8Array(N);
  const glowX    = new Float32Array(N);
  const glowY    = new Float32Array(N);
  const glowAlpha = new Float32Array(N);
  let glowCnt = 0;

  // =========================================================================
  // 1. VIEWPORT & CAMERA SYSTEM (Phase 2 Cinematic Face Zoom + Responsive Fit)
  // =========================================================================
  let vw = window.innerWidth;
  let vh = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function readSafe(name) {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name);
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : 0;
  }

  const camera = {
    scale: 1,
    offsetX: 0,
    offsetY: 0,
    baseScale: 1,
    baseOffsetX: 0,
    baseOffsetY: 0,
    zoomProgress: 0,

    resize() {
      const vv = window.visualViewport;
      vw = vv ? vv.width : window.innerWidth;
      vh = vv ? vv.height : window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, vw < 760 ? 2 : 1.5);

      canvas.width = Math.round(vw * dpr);
      canvas.height = Math.round(vh * dpr);
      canvas.style.width = vw + 'px';
      canvas.style.height = vh + 'px';

      glowCanvas.width = Math.max(1, Math.round(vw * 0.28));
      glowCanvas.height = Math.max(1, Math.round(vh * 0.28));

      const phone = vw < vh && vw < 820;
      this.phone = phone;
      const safeTop = readSafe('--safe-top');
      const safeBottom = readSafe('--safe-bottom');
      this.safeTop = safeTop;
      this.safeBottom = safeBottom;
      this.captionH = phone
        ? Math.max(84, Math.min(vh * 0.15, 124))
        : Math.max(72, Math.min(vh * 0.16, 130));

      if (!phone) {
        this.baseScale = Math.min(vw / SRC_W, vh / SRC_H);
        this.baseOffsetX = (vw - SRC_W * this.baseScale) * 0.5;
        this.baseOffsetY = (vh - SRC_H * this.baseScale) * 0.5;
        return;
      }

      // Portrait phones: crop the wide photo around her face so she fills
      // the screen, and keep a band at the bottom for the title.
      const availH = Math.max(120, vh - this.captionH - safeTop - safeBottom);
      // Fill the phone above the title. Cap the crop so her shoulders stay visible.
      const scale = Math.min(availH * 0.96 / SRC_H, vw / (SRC_W * 0.34));
      this.baseScale = scale;
      let ox = vw * 0.5 - FACE_CX * scale;
      const minOx = Math.min(0, vw - SRC_W * scale);
      ox = clamp(ox, minOx, 0);
      const imgH = SRC_H * scale;
      let oy = safeTop + Math.max(0, availH - imgH) * 0.28;
      if (imgH > availH) {
        oy = safeTop + availH * 0.38 - FACE_CY * scale;
        oy = clamp(oy, availH + safeTop - imgH, safeTop);
      }
      this.baseOffsetX = ox;
      this.baseOffsetY = oy;
    },

    update(elapsed) {
      // Phase 2: Smooth cinematic face zoom from 7.0s to 10.4s
      const zp = smootherstep(REVEAL_END, ZOOM_END, elapsed);
      this.zoomProgress = zp;

      const targetScale = this.baseScale * (this.phone ? 1.08 : FACE_ZOOM_FACTOR);

      // Subtle living micro-breathing drift after zoom settles (never resets to black)
      const postZoom = smoothstep(ZOOM_END, ZOOM_END + 2.5, elapsed);
      const breathZoom = postZoom * (Math.sin((elapsed - ZOOM_END) * 0.34) * 0.022);
      const breathPanX = postZoom * (Math.sin((elapsed - ZOOM_END) * 0.23) * 4.5);
      const breathPanY = postZoom * (Math.cos((elapsed - ZOOM_END) * 0.29) * 3.0);

      // Focus point in portrait coordinates: eyes/bindi/nose/smile slightly centered
      const focusX = FACE_CX - 14 + breathPanX;
      const focusY = FACE_CY + 6 + breathPanY;

      const curScale = this.baseScale + (targetScale - this.baseScale) * zp;
      const finalScale = curScale * (1 + breathZoom);

      const closeOffsetX = vw * (this.phone ? 0.5 : 0.515) - focusX * finalScale;
      const closeOffsetY = (this.phone ? this.safeTop + (vh - this.captionH) * 0.4 : vh * 0.495) - focusY * finalScale;

      // Smoothly interpolate full-portrait anchor to face-centered close-up anchor
      const baseXScaled = vw - SRC_W * finalScale;
      const baseYScaled = this.baseOffsetY + (this.baseScale - finalScale) * (SRC_H * 0.5);

      // Exact match at zp = 0
      const startOX = this.baseOffsetX;
      const startOY = this.baseOffsetY;

      this.scale = finalScale;
      this.offsetX = startOX + (closeOffsetX - startOX) * zp;
      this.offsetY = startOY + (closeOffsetY - startOY) * zp;
      if (SRC_W * this.scale >= vw) {
        this.offsetX = clamp(this.offsetX, vw - SRC_W * this.scale, 0);
      }
      void baseXScaled;
      void baseYScaled;
    },

    screenToPortraitX(sx) {
      return (sx - this.offsetX) / this.scale;
    },

    screenToPortraitY(sy) {
      return (sy - this.offsetY) / this.scale;
    }
  };

  // =========================================================================
  // 2. FALLING AMBIENT DIGITAL DUST (Phase 1 Top-to-Bottom Materialization)
  // =========================================================================
  const INTRO_PARTICLES = 135;
  const introP = Array.from({ length: INTRO_PARTICLES }, (_, k) => ({
    x: hash01(k * 9.1) * SRC_W,
    y: -hash01(k * 5.7) * 380,
    speed: 90 + hash01(k * 3.3) * 155,
    swayAmp: 3 + hash01(k * 7.9) * 8,
    swayFreq: 1.2 + hash01(k * 2.1) * 1.8,
    phase: hash01(k * 13.7) * Math.PI * 2,
    glyphIdx: 1 + Math.floor(hash01(k * 17.3) * 5),
    lum: 75 + Math.floor(hash01(k * 19.1) * 115),
  }));

  // =========================================================================
  // 3. INDEPENDENT LAYER 1: CONTINUOUS FLOWING HAIR + STRAY DRIFT PARTICLES
  // =========================================================================
  const STRAY_COUNT = 54;
  const strayParticles = [];
  if (hairEdgeIndices.length > 0) {
    for (let k = 0; k < STRAY_COUNT; k++) {
      const homeIdx = hairEdgeIndices[Math.floor(hash01(k * 11.7 + 3.1) * hairEdgeIndices.length)];
      strayParticles.push({
        homeIdx,
        phase: hash01(k * 6.3 + 1.9) * 14.0,
        period: 4.8 + hash01(k * 8.9) * 4.4,
        driftX: (baseX[homeIdx] < FACE_CX ? -1 : 1) * (16 + hash01(k * 4.7) * 38),
        driftY: -8 + hash01(k * 15.1) * 34,
        curlFreq: 1.4 + hash01(k * 3.9) * 1.6,
        glyphIdx: 1 + Math.floor(hash01(k * 19.3) * 6),
      });
    }
  }

  // Smooth organic invisible-breeze gust envelope (runs continuously forever)
  function computeWindState(t) {
    // Layered slow harmonic gusts so wind swells & softens organically, never mechanical
    const gust = 0.72
      + 0.28 * Math.sin(t * 0.41)
      + 0.18 * Math.sin(t * 0.73 + 1.4)
      + 0.12 * Math.cos(t * 0.19 - 0.8);
    const crossDraft = Math.sin(t * 0.33 + 0.6) * 0.55 + Math.cos(t * 0.58) * 0.3;
    return { gust, crossDraft };
  }

  // =========================================================================
  // 4. INDEPENDENT LAYER 2: REALISTIC ASCII EYES (BLINKING + GAZE TRACKING)
  // =========================================================================
  const eyeSystem = {
    blink: 0,               // 0 = fully open, 1 = fully closed
    blinkState: 'idle',     // 'idle' | 'closing' | 'hold' | 'opening'
    blinkTimer: 0,
    nextBlinkIn: 6.25,      // First natural blink right near end of 2-second reveal!
    doubleBlinkPending: false,
    forcedBlink: null,      // Optional inspection override

    gazeX: 0,               // Normalized horizontal iris shift [-0.28 .. 0.28]
    gazeY: 0,               // Normalized vertical iris shift [-0.18 .. 0.18]
    targetGazeX: 0,
    targetGazeY: 0,
    idleSaccadeTimer: 2.2,
    idleTargetX: 0,
    idleTargetY: 0,
    shimmerPulse: 0,

    update(dt, elapsed, cursor) {
      // 1) Irregular natural blinking state machine
      if (this.forcedBlink !== null) {
        this.blink = this.forcedBlink;
      } else if (elapsed > 4.6) {
        if (this.blinkState === 'idle') {
          this.nextBlinkIn -= dt;
          if (this.nextBlinkIn <= 0) {
            this.blinkState = 'closing';
            this.blinkTimer = 0;
          }
        } else if (this.blinkState === 'closing') {
          const closeDur = 0.11;
          this.blinkTimer += dt;
          const p = clamp(this.blinkTimer / closeDur, 0, 1);
          // Upper lid accelerates down, the way a real blink does
          this.blink = p * p * (3 - 2 * p);
          if (p >= 1) {
            this.blink = 1;
            this.blinkState = 'hold';
            this.blinkTimer = 0;
          }
        } else if (this.blinkState === 'hold') {
          const holdDur = 0.05;
          this.blinkTimer += dt;
          this.blink = 1;
          if (this.blinkTimer >= holdDur) {
            this.blinkState = 'opening';
            this.blinkTimer = 0;
          }
        } else if (this.blinkState === 'opening') {
          const openDur = 0.18;
          this.blinkTimer += dt;
          const p = clamp(this.blinkTimer / openDur, 0, 1);
          // Smooth silky reopen ease-out
          const inv = 1 - p;
          this.blink = inv * inv * inv;
          if (p >= 1) {
            this.blink = 0;
            this.blinkState = 'idle';
            if (this.doubleBlinkPending) {
              this.doubleBlinkPending = false;
              this.nextBlinkIn = 0.19 + Math.random() * 0.11;
            } else {
              // Natural irregular human blink interval (2.7s – 6.4s)
              this.nextBlinkIn = 2.7 + Math.random() * 3.7;
              this.doubleBlinkPending = Math.random() < 0.17;
            }
          }
        }
      }

      // 2) Subtle eye tracking (follows cursor naturally, plus calm micro-movements when idle)
      this.idleSaccadeTimer -= dt;
      if (this.idleSaccadeTimer <= 0) {
        this.idleSaccadeTimer = 2.2 + Math.random() * 3.6;
        // Very subtle contemplative idle glance
        this.idleTargetX = (Math.random() - 0.5) * 0.14;
        this.idleTargetY = (Math.random() - 0.5) * 0.08;
      }

      const cursorActiveWeight = cursor.active ? clamp(1 - cursor.idleTime / 4.5, 0, 1) : 0;
      if (cursorActiveWeight > 0.02 && elapsed > 4.2) {
        const dx = cursor.px - EYE_MID_X;
        const dy = cursor.py - EYE_MID_Y;
        // Soft atan curve so nearby cursor tracking feels fluid and distant cursor stays natural
        const cx = Math.atan(dx / 155) * (2 / Math.PI) * 0.27;
        const cy = Math.atan(dy / 135) * (2 / Math.PI) * 0.17;
        this.targetGazeX = cx * cursorActiveWeight + this.idleTargetX * (1 - cursorActiveWeight);
        this.targetGazeY = cy * cursorActiveWeight + this.idleTargetY * (1 - cursorActiveWeight);
      } else {
        this.targetGazeX = this.idleTargetX;
        this.targetGazeY = this.idleTargetY;
      }

      // Smooth organic eye-muscle damping
      const lerpRate = 1 - Math.exp(-dt * 5.8);
      this.gazeX += (this.targetGazeX - this.gazeX) * lerpRate;
      this.gazeY += (this.targetGazeY - this.gazeY) * lerpRate;

      // Delicate white shimmer around the eyes
      this.shimmerPulse = 0.5 + 0.5 * Math.sin(elapsed * 2.15) * Math.cos(elapsed * 0.87 + 0.5);
    },

    // v is -1 at the top of the eye and +1 at the bottom.
    // The upper lid travels down to a slightly curved closed line, then the
    // lower lid rises to meet it. Open eyes stay the photo, untouched.
    evaluateEyeCell(i) {
      const u = eyeU[i];
      const v = eyeV[i];
      const b = this.blink;
      if (b < 0.02) return { mode: 'photo', lum: baseLum[i], shimmer: 0 };

      const meet = 0.04 + u * u * 0.22;
      const upper = -1.2 + b * (meet + 1.2);
      const dome = Math.cos(u * 1.15) * 10;
      const lidLum = clamp(132 + dome - Math.max(0, -v) * 8, 108, 158);

      if (v < upper - 0.1) {
        return { mode: 'lid', lum: lidLum, shimmer: 0 };
      }
      if (b > 0.08 && v < upper + 0.16) {
        const edge = Math.abs(v - (upper - 0.02)) / 0.16;
        return { mode: 'lash', lum: clamp(18 + edge * edge * 36, 12, 55), shimmer: 0 };
      }
      if (b > 0.82 && v > meet - (b - 0.82) * 1.15) {
        return { mode: 'lid', lum: clamp(lidLum - 6, 100, 150), shimmer: 0 };
      }

      const shadow = b > 0.04 ? (1 - smoothstep(0.05, 0.45, v - upper)) * b * 0.28 : 0;
      return { mode: 'photo', lum: clamp(baseLum[i] * (1 - shadow), 0, 255), shimmer: 0 };
    }
  };

  // =========================================================================
  // 5. INDEPENDENT LAYER 5: INTERACTIVE CURSOR + RIPPLE WAVES
  // =========================================================================
  const MAX_RIPPLES = 8;
  const ripples = [];

  const cursor = {
    sx: -9999,
    sy: -9999,
    px: -9999,
    py: -9999,
    prevPx: -9999,
    prevPy: -9999,
    vx: 0,
    vy: 0,
    speed: 0,
    active: false,
    idleTime: 10,
    rippleCooldown: 0,

    onMove(clientX, clientY) {
      this.sx = clientX;
      this.sy = clientY;
      this.active = true;
      this.idleTime = 0;
    },

    onLeave() {
      this.active = false;
      this.vx = 0;
      this.vy = 0;
      this.speed = 0;
    },

    update(dt) {
      this.idleTime += dt;
      this.rippleCooldown = Math.max(0, this.rippleCooldown - dt);

      if (this.active) {
        const newPx = camera.screenToPortraitX(this.sx);
        const newPy = camera.screenToPortraitY(this.sy);
        if (this.prevPx < -5000) {
          this.prevPx = newPx;
          this.prevPy = newPy;
        }
        const rawVx = (newPx - this.prevPx) / Math.max(dt, 0.008);
        const rawVy = (newPy - this.prevPy) / Math.max(dt, 0.008);
        const damp = 1 - Math.exp(-dt * 12);
        this.vx += (clamp(rawVx, -900, 900) - this.vx) * damp;
        this.vy += (clamp(rawVy, -900, 900) - this.vy) * damp;
        this.speed = Math.hypot(this.vx, this.vy);
        this.px = newPx;
        this.py = newPy;
        this.prevPx = newPx;
        this.prevPy = newPy;

        // Spawn soft concentric ASCII ripple when cursor glides across portrait
        if (this.speed > 55 && this.rippleCooldown <= 0) {
          if (ripples.length >= MAX_RIPPLES) ripples.shift();
          ripples.push({
            x: newPx,
            y: newPy,
            radius: 10,
            maxRadius: 95 + Math.min(85, this.speed * 0.14),
            strength: Math.min(1.0, 0.35 + this.speed / 480),
            age: 0,
            life: 0.95,
          });
          this.rippleCooldown = 0.11;
        }
      } else {
        const decay = Math.exp(-dt * 7);
        this.vx *= decay;
        this.vy *= decay;
        this.speed *= decay;
        this.prevPx = -9999;
        this.prevPy = -9999;
      }

      // Advance active expanding ripple rings
      for (let r = ripples.length - 1; r >= 0; r--) {
        const rp = ripples[r];
        rp.age += dt;
        const p = rp.age / rp.life;
        if (p >= 1) {
          ripples.splice(r, 1);
        } else {
          // Ease-out expansion
          rp.radius = 10 + (rp.maxRadius - 10) * (1 - (1 - p) * (1 - p));
        }
      }
    }
  };

  window.addEventListener('pointermove', (e) => cursor.onMove(e.clientX, e.clientY), { passive: true });
  window.addEventListener('pointerdown', (e) => {
    cursor.onMove(e.clientX, e.clientY);
    if (ripples.length >= MAX_RIPPLES) ripples.shift();
    ripples.push({
      x: camera.screenToPortraitX(e.clientX),
      y: camera.screenToPortraitY(e.clientY),
      radius: 8,
      maxRadius: 155,
      strength: 1.0,
      age: 0,
      life: 1.1,
    });
  }, { passive: true });
  window.addEventListener('pointerleave', () => cursor.onLeave(), { passive: true });
  window.addEventListener('blur', () => cursor.onLeave(), { passive: true });

  // =========================================================================
  // MAIN SIMULATION & RENDER LOOP (60 FPS)
  // =========================================================================
  camera.resize();
  window.addEventListener('resize', () => camera.resize());
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', () => camera.resize());
  }

  const LOVE_PINKS = ['#ff4d6d', '#ff7096', '#ff8fab', '#ff5c8a', '#e11d48'];
  const loveHearts = Array.from({ length: 26 }, (_, k) => ({
    x: hash01(k * 3.17),
    y: hash01(k * 8.21),
    speed: 0.018 + hash01(k * 1.91) * 0.028,
    size: 7 + hash01(k * 4.4) * 16,
    phase: hash01(k * 6.7) * Math.PI * 2,
    sway: 14 + hash01(k * 2.4) * 28,
    tint: k % LOVE_PINKS.length,
  }));

  function drawHeartShape(x, y, s) {
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.32);
    ctx.bezierCurveTo(x, y - s * 0.28, x - s * 0.95, y - s * 0.28, x - s * 0.95, y + s * 0.12);
    ctx.bezierCurveTo(x - s * 0.95, y + s * 0.55, x, y + s * 0.78, x, y + s);
    ctx.bezierCurveTo(x, y + s * 0.78, x + s * 0.95, y + s * 0.55, x + s * 0.95, y + s * 0.12);
    ctx.bezierCurveTo(x + s * 0.95, y - s * 0.28, x, y - s * 0.28, x, y + s * 0.32);
    ctx.fill();
  }

  function drawLove(elapsed) {
    const fade = smoothstep(1.4, 3.4, elapsed);
    if (fade <= 0.01) return;

    ctx.save();
    for (let k = 0; k < loveHearts.length; k++) {
      const h = loveHearts[k];
      const travel = (h.y - elapsed * h.speed) % 1;
      const y = (travel < 0 ? travel + 1 : travel) * (vh + 40) - 20;
      const x = h.x * vw + Math.sin(elapsed * 0.7 + h.phase) * h.sway * (vw < 820 ? 0.45 : 1);
      const pulse = 0.86 + 0.14 * Math.sin(elapsed * 2.4 + h.phase);
      const heartScale = vw < 820 ? 0.62 : 1;
      ctx.globalAlpha = fade * (0.45 + 0.4 * hash01(k * 2.2));
      ctx.fillStyle = LOVE_PINKS[h.tint];
      drawHeartShape(x, y, h.size * pulse * heartScale);
    }

    ctx.restore();
  }

  let startTime = performance.now();
  let lastTime = startTime;
  let manualElapsed = null;

  function renderFrame(now) {
    const rawDt = (now - lastTime) * 0.001;
    const dt = clamp(rawDt, 0.001, 0.05);
    lastTime = now;

    const elapsed = manualElapsed !== null ? manualElapsed : (now - startTime) * 0.001;

    // Update independent top-level systems
    camera.update(elapsed);
    cursor.update(dt);
    eyeSystem.update(dt, elapsed, cursor);

    const wind = computeWindState(elapsed);
    // Smoothly ramp hair breeze from gentle whisper during assembly to full continuous flow
    const hairFlowStrength = smoothstep(0.6, 5.4, elapsed);
    // Subtle living breathing cycle (Layer 3: Face / Hand / Body)
    const liveRamp = smoothstep(3.8, 6.2, elapsed);
    const breathPhase = elapsed * 1.15; // ~5.46s calm human breath
    const bodyBreathY = Math.sin(breathPhase) * 0.72 * liveRamp;
    const handBreathY = Math.sin(breathPhase - 0.35) * 0.44 * liveRamp;
    const faceBreathY = Math.sin(breathPhase - 0.55) * 0.28 * liveRamp;
    const faceBreathX = Math.sin(elapsed * 0.42) * 0.16 * liveRamp;

    // Reset per-frame draw buckets
    bucketCnt.fill(0);
    glowCnt = 0;

    const scale = camera.scale;
    const offX = camera.offsetX;
    const offY = camera.offsetY;
    const interactRamp = smoothstep(2.5, 5.2, elapsed);
    const curRadius = 96;
    const curRadiusSq = curRadius * curRadius;

    // Spring constants for smooth character scatter & return
    const springK = 28.0;
    const damping = Math.exp(-dt * 7.8);

    // -----------------------------------------------------------------------
    // PER-CELL INDEPENDENT LAYER EVALUATION
    // -----------------------------------------------------------------------
    for (let i = 0; i < N; i++) {
      const tSpawn = spawnTime[i];
      if (elapsed < tSpawn) continue;

      const reg = regionArr[i];
      const bx = baseX[i];
      const by = baseY[i];
      const tLock = lockTime[i];

      let px = bx;
      let py = by;
      let lum = baseLum[i];
      let charIdx = baseIdx[i];
      let extraGlow = 0;
      let tint = null;

      // ---- PHASE 1: PORTRAIT MATERIALIZATION ----
      let matAlpha = 1.0;
      if (elapsed < tLock) {
        const dur = tLock - tSpawn;
        const p = clamp((elapsed - tSpawn) / dur, 0, 1);
        const hold = floatHold[i];

        if (hold > 0 && p > 1 - hold) {
          // Gently float near target position before locking in
          const hp = (p - (1 - hold)) / hold;
          const hoverEase = 1 - smootherstep(0, 1, hp);
          px += Math.sin(elapsed * 9.5 + seedA[i] * 20) * 3.8 * hoverEase;
          py += Math.cos(elapsed * 7.5 + seedB[i] * 20) * 3.2 * hoverEase - 5.5 * hoverEase;
          matAlpha = 0.72 + 0.28 * hp;
        } else {
          const fp = hold > 0 ? p / (1 - hold) : p;
          // Smooth cubic deceleration fall from above
          const inv = 1 - fp;
          const fallEase = inv * inv * inv;
          py += fallStartY[i] * fallEase;
          px += fallDriftX[i] * fallEase + Math.sin(fp * Math.PI * 2 + seedA[i] * 6.28) * 5.0 * inv;
          matAlpha = smoothstep(0.0, 0.22, fp) * (0.45 + 0.55 * fp);
        }

        // Cycle subtly through delicate falling ASCII characters before settling
        if (p < 0.82) {
          const gStep = Math.floor(elapsed * 14 + seedB[i] * 10) % FALL_GLYPHS.length;
          charIdx = Math.min(RAMP_LEN - 1, Math.max(1, Math.round(1 + (gStep / FALL_GLYPHS.length) * Math.max(2, charIdx))));
        }
        lum = Math.max(lum, 150) * matAlpha;
      } else {
        // Brief silver arrival gleam right as the character locks into its home slot
        const sinceLock = elapsed - tLock;
        if (sinceLock < 0.42) {
          const gleam = (1 - sinceLock / 0.42);
          const g2 = gleam * gleam;
          lum = Math.min(255, lum + g2 * 65);
          extraGlow += g2 * 0.45;
        }
      }

      // ---- INDEPENDENT LAYER 1: CONTINUOUS FLOWING HAIR ----
      if (reg === R_HAIR) {
        const hw = hairWeight[i] * hairFlowStrength;
        const hs = hairStrand[i];
        const hz = hairZone[i];
        const strandPhase = hs * 0.78 + seedA[i] * 0.35;

        let waveX = 0;
        let waveY = 0;
        let waveCrest = 0;

        if (hz === 0) {
          // Crown hair: delicate anchored breeze sway
          const w1 = Math.sin(by * 0.022 - elapsed * 1.45 + strandPhase);
          waveX = w1 * 3.6 * hw * wind.gust;
          waveY = Math.cos(by * 0.022 - elapsed * 1.45 + strandPhase) * 1.2 * hw;
          waveCrest = w1;
        } else if (hz === 1) {
          // Long sweeping left cascade: rich traveling waves from top of head to ends
          const w1 = Math.sin(by * 0.0175 - elapsed * 1.85 + strandPhase);
          const w2 = Math.sin(by * 0.036  - elapsed * 2.95 + strandPhase * 1.65);
          const w3 = Math.sin(by * 0.0105 - elapsed * 1.02 + hs * 0.42);
          waveX = (w1 * 9.8 + w2 * 3.6 + w3 * 5.8 * wind.gust + wind.crossDraft * 3.2) * hw;
          waveY = (Math.cos(by * 0.0175 - elapsed * 1.85 + strandPhase) * 2.5 + w2 * 1.1) * hw;
          waveCrest = 0.65 * w1 + 0.35 * w2;
        } else if (hz === 2) {
          // Right cascade: independent frequency & breeze cadence
          const w1 = Math.sin(by * 0.0195 - elapsed * 1.62 + strandPhase + 1.9);
          const w2 = Math.sin(by * 0.039  - elapsed * 2.68 + strandPhase * 1.4);
          waveX = (w1 * 7.2 + w2 * 2.9 + wind.crossDraft * 2.4) * hw * wind.gust;
          waveY = Math.cos(by * 0.0195 - elapsed * 1.62 + strandPhase + 1.9) * 2.1 * hw;
          waveCrest = 0.65 * w1 + 0.35 * w2;
        } else {
          // Shoulder-level hair strands (hz === 3 left shoulder, hz === 4 right shoulder):
          // Move independently with shorter wavelength and organic curl flutter
          const dirSign = hz === 3 ? -1 : 1;
          const w1 = Math.sin(by * 0.027 - elapsed * 2.28 + strandPhase * 1.25 + dirSign * 0.9);
          const w2 = Math.cos(by * 0.048 - elapsed * 3.35 + seedB[i] * 6.28);
          waveX = (w1 * 6.6 + w2 * 2.6) * hw * wind.gust;
          waveY = (Math.cos(by * 0.027 - elapsed * 2.28 + strandPhase) * 2.4) * hw;
          waveCrest = 0.6 * w1 + 0.4 * w2;
        }

        px += waveX;
        py += waveY;

        // Subtle ASCII character rippling & silver sheen along traveling wave crests
        if (elapsed >= tLock && charIdx > 0) {
          const lumRipple = waveCrest * 26 * hw;
          lum = clamp(lum + lumRipple, 28, 255);
          const idxShift = Math.round(waveCrest * 1.65 * hw);
          charIdx = clamp(charIdx + idxShift, 1, RAMP_LEN - 1);
          if (waveCrest > 0.62 && lum > 155) {
            extraGlow += (waveCrest - 0.62) * 0.45 * hw;
          }
        }

      // ---- INDEPENDENT LAYER 2: REALISTIC ASCII EYES ----
      } else if (reg === R_EYE_L || reg === R_EYE_R) {
        px += faceBreathX;
        py += faceBreathY;
        if (elapsed >= tLock) {
          const res = eyeSystem.evaluateEyeCell(i);
          lum = res.lum;
          if (res.mode === 'lid') {
            tint = SKIN;
            const lidStep = clamp(Math.floor(((lum - 100) / 70) * (LID_SKIN_RAMP.length - 1)), 0, LID_SKIN_RAMP.length - 1);
            charIdx = LID_SKIN_RAMP[lidStep];
          } else if (res.mode === 'lash') {
            tint = LASH;
            charIdx = clamp(Math.floor(Math.pow(lum / 255, 0.9) * (RAMP_LEN - 1)), 1, 4);
          } else {
            charIdx = baseIdx[i];
          }
        }

      // ---- INDEPENDENT LAYER 3: SUBTLE LIVING FACE / HAND / BODY ----
      } else if (reg === R_FACE || reg === R_BINDI) {
        px += faceBreathX;
        py += faceBreathY;
      } else if (reg === R_HAND) {
        px += faceBreathX * 0.55;
        py += handBreathY;
      } else if (reg === R_BODY) {
        py += bodyBreathY;
      }

      // ---- INDEPENDENT LAYER 4: GENTLE ASCII FLICKER & HIGHLIGHT SHIMMER ----
      if (elapsed >= tLock && charIdx > 0 && reg !== R_BINDI && reg !== R_EYE_L && reg !== R_EYE_R) {
        const flicker = Math.sin(elapsed * (1.8 + seedA[i] * 2.9) + seedB[i] * 62.8);
        // Subtle silver shimmer strongest on bright highlights
        const hiWeight = lum > 155 ? 1.0 : 0.42;
        lum = clamp(lum + flicker * 11 * hiWeight, 22, 255);
        // Occasional delicate 1-step ASCII glyph micro-shimmer on ~14% of highlight cells
        if (seedC[i] > 0.86 && lum > 135 && flicker > 0.82) {
          charIdx = clamp(charIdx + (seedA[i] > 0.5 ? 1 : -1), 1, RAMP_LEN - 1);
        }
      }

      // ---- INDEPENDENT LAYER 5: INTERACTIVE CURSOR DISPLACEMENT & RIPPLES ----
      let forceX = 0;
      let forceY = 0;
      let rippleGlint = 0;

      if (interactRamp > 0.01 && elapsed >= tLock) {
        // Region responsiveness: hair flows generously; core face/eyes stay gentle & recognizable
        const resp = reg === R_HAIR ? 1.72
          : (reg === R_EYE_L || reg === R_EYE_R || reg === R_BINDI) ? 0.24
          : reg === R_FACE ? 0.42
          : 0.92;

        // 1) Localized smooth repulsion + soft directional wake around cursor
        if (cursor.active) {
          const dx = px - cursor.px;
          const dy = py - cursor.py;
          const d2 = dx * dx + dy * dy;
          if (d2 < curRadiusSq && d2 > 0.001) {
            const dist = Math.sqrt(d2);
            const falloff = 1 - dist / curRadius;
            const smoothF = falloff * falloff * (3 - 2 * falloff);
            const nx = dx / dist;
            const ny = dy / dist;

            // Gentle radial parting + soft tangential swirl
            const push = 310 * smoothF * resp * interactRamp;
            forceX += nx * push - ny * push * 0.16;
            forceY += ny * push + nx * push * 0.16;

            // Hair catches subtle directional air-current from cursor velocity
            if (reg === R_HAIR && cursor.speed > 12) {
              const drag = smoothF * 0.52 * hairWeight[i] * interactRamp;
              forceX += cursor.vx * drag;
              forceY += cursor.vy * drag;
            }

            rippleGlint += smoothF * 28 * resp;
          }
        }

        // 2) Expanding concentric ripple rings
        for (let r = 0; r < ripples.length; r++) {
          const rp = ripples[r];
          const dx = px - rp.x;
          const dy = py - rp.y;
          const dist = Math.hypot(dx, dy);
          const band = Math.abs(dist - rp.radius);
          if (band < 26 && dist > 1) {
            const wave = Math.cos((band / 26) * Math.PI * 0.5);
            const env = (1 - rp.age / rp.life) * rp.strength * wave * wave;
            const nx = dx / dist;
            const ny = dy / dist;
            const rPush = 240 * env * resp * interactRamp;
            forceX += nx * rPush;
            forceY += ny * rPush;
            rippleGlint += env * 34;
          }
        }
      }

      // Spring-damper integration (always pulls characters smoothly back to 0,0)
      let vx = (curVelX[i] + (forceX - curOffX[i] * springK) * dt) * damping;
      let vy = (curVelY[i] + (forceY - curOffY[i] * springK) * dt) * damping;
      let ox = curOffX[i] + vx * dt;
      let oy = curOffY[i] + vy * dt;

      // Safety clamp so face identity is never distorted
      const maxDisp = reg === R_HAIR ? 34 : (reg === R_FACE || reg === R_EYE_L || reg === R_EYE_R || reg === R_BINDI) ? 7.5 : 20;
      const dMag = Math.hypot(ox, oy);
      if (dMag > maxDisp) {
        const s = maxDisp / dMag;
        ox *= s;
        oy *= s;
      }

      curVelX[i] = vx;
      curVelY[i] = vy;
      curOffX[i] = ox;
      curOffY[i] = oy;

      px += ox;
      py += oy;

      if (rippleGlint > 0.5 && charIdx > 0) {
        lum = clamp(lum + rippleGlint, 0, 255);
        extraGlow += Math.min(0.45, rippleGlint / 90);
      }

      if (charIdx <= 0 || lum < 16) continue;

      // Project to screen space
      const sx = offX + px * scale;
      const sy = offY + py * scale;

      // Frustum cull (vital for crisp 60 FPS during close-up zoom!)
      if (sx < -24 || sx > vw + 24 || sy < -24 || sy > vh + 24) continue;

      const bIdx = tint ? colorFromRGB(tint[0], tint[1], tint[2], lum) : colorBucket(i, lum);
      const pos = bucketCnt[bIdx]++;
      bucketChar[bIdx][pos] = charIdx;
      bucketX[bIdx][pos] = sx;
      bucketY[bIdx][pos] = sy;

      // Subtle glow contribution for brightest highlights & shimmering eyes
      if (lum > 186 || extraGlow > 0.14) {
        const gStrength = clamp(((lum - 180) / 75) * 0.55 + extraGlow, 0.1, 1.0);
        glowChar[glowCnt] = charIdx;
        glowX[glowCnt] = sx;
        glowY[glowCnt] = sy;
        glowAlpha[glowCnt] = gStrength;
        glowCnt++;
      }
    }

    // -----------------------------------------------------------------------
    // PHASE 1 AMBIENT FALLING DIGITAL PARTICLES (fades out cleanly by 5.0s)
    // -----------------------------------------------------------------------
    if (elapsed < PHASE1_END + 0.35) {
      const dustFade = smoothstep(0.0, 0.45, elapsed) * (1 - smoothstep(PHASE1_END - 0.9, PHASE1_END + 0.2, elapsed));
      const frontierY = clamp((elapsed / (PHASE1_END - 0.25)) * SRC_H, 0, SRC_H);
      for (let k = 0; k < INTRO_PARTICLES; k++) {
        const p = introP[k];
        const py = ((p.y + elapsed * p.speed) % (SRC_H + 140)) - 70;
        // Keep falling particles gently ahead of / around the descending assembly frontier
        const distAhead = py - frontierY;
        if (distAhead > 110 || py < -30) continue;
        const localFade = dustFade * (1 - smoothstep(15, 110, distAhead));
        const lum = p.lum * localFade;
        if (lum < 22) continue;

        const px = p.x + Math.sin(elapsed * p.swayFreq + p.phase) * p.swayAmp;
        const sx = offX + px * scale;
        const sy = offY + py * scale;
        if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

        const bIdx = dustBucket(lum);
        const pos = bucketCnt[bIdx]++;
        bucketChar[bIdx][pos] = p.glyphIdx;
        bucketX[bIdx][pos] = sx;
        bucketY[bIdx][pos] = sy;
      }
    }

    // -----------------------------------------------------------------------
    // STRAY DRIFTING HAIR ASCII PARTICLES (detach gently & return naturally)
    // -----------------------------------------------------------------------
    if (elapsed > 3.2 && strayParticles.length > 0) {
      const strayRamp = smoothstep(3.2, 6.2, elapsed);
      for (let k = 0; k < strayParticles.length; k++) {
        const sp = strayParticles[k];
        const hi = sp.homeIdx;
        if (elapsed < lockTime[hi]) continue;

        const cycle = ((elapsed + sp.phase) % sp.period) / sp.period; // 0..1
        // Active drift loop occupies 0..0.68 of cycle, then rests back in hair
        if (cycle > 0.68) continue;
        const p = cycle / 0.68;
        // Smooth out-and-back excursion: sin(pi * p) peaks smoothly then returns to home strand
        const arc = Math.sin(p * Math.PI);
        const arcSmooth = arc * arc;

        const px = baseX[hi] + sp.driftX * arcSmooth * wind.gust
          + Math.sin(p * Math.PI * 2 * sp.curlFreq + sp.phase) * 5.5 * arc;
        const py = baseY[hi] + sp.driftY * arcSmooth
          + Math.cos(p * Math.PI * 2 + sp.phase) * 4.5 * arc;

        const sx = offX + px * scale;
        const sy = offY + py * scale;
        if (sx < -20 || sx > vw + 20 || sy < -20 || sy > vh + 20) continue;

        const lum = (92 + 78 * arc) * strayRamp;
        if (lum < 22) continue;

        const bIdx = colorBucket(hi, lum);
        const pos = bucketCnt[bIdx]++;
        bucketChar[bIdx][pos] = sp.glyphIdx;
        bucketX[bIdx][pos] = sx;
        bucketY[bIdx][pos] = sy;
      }
    }

    // =======================================================================
    // RENDER PASS 1: PURE #000000 BACKGROUND + CRISP RETINA ASCII CHARACTERS
    // =======================================================================
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, vw, vh);

    // Font size scales dynamically with camera zoom so characters stay razor-sharp during zoom
    const fontSize = Math.max(5.5, CELL_H * scale * 1.13);
    ctx.font = `500 ${fontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", "Liberation Mono", "Courier New", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (let b = 0; b < BUCKETS; b++) {
      const cnt = bucketCnt[b];
      if (cnt === 0) continue;
      ctx.fillStyle = PALETTE[b];
      const chars = bucketChar[b];
      const xs = bucketX[b];
      const ys = bucketY[b];
      for (let j = 0; j < cnt; j++) {
        ctx.fillText(RAMP[chars[j]], xs[j], ys[j]);
      }
    }

    // =======================================================================
    // RENDER PASS 2: SUBTLE SILVER-WHITE BLOOM ON BRIGHTEST CHARACTERS & EYES
    // =======================================================================
    if (glowCnt > 0) {
      const gw = glowCanvas.width;
      const gh = glowCanvas.height;
      const gsx = gw / vw;
      const gsy = gh / vh;

      glowCtx.clearRect(0, 0, gw, gh);
      const gFontSize = Math.max(2.5, fontSize * gsy * 1.18);
      glowCtx.font = `600 ${gFontSize.toFixed(2)}px "SF Mono", "Menlo", "Consolas", monospace`;
      glowCtx.textAlign = 'center';
      glowCtx.textBaseline = 'middle';
      glowCtx.fillStyle = 'rgba(255, 244, 236, 0.8)';

      for (let j = 0; j < glowCnt; j++) {
        if (glowAlpha[j] > 0.22) {
          glowCtx.fillText(RAMP[glowChar[j]], glowX[j] * gsx, glowY[j] * gsy);
        }
      }

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.16;
      if ('filter' in ctx) {
        ctx.filter = 'blur(3.5px)';
      }
      ctx.drawImage(glowCanvas, 0, 0, vw, vh);
      ctx.restore();
    }

    drawLove(elapsed);

    requestAnimationFrame(renderFrame);
  }

  // Non-intrusive inspection hook (invisible to users, useful for automated frame verification)
  window.__WALLPAPER__ = {
    setElapsed(t) { manualElapsed = t; },
    clearElapsed() { manualElapsed = null; startTime = performance.now(); },
    setBlink(b) { eyeSystem.forcedBlink = b; },
    setCursor(x, y) { cursor.onMove(x, y); },
    clearCursor() { cursor.onLeave(); },
    getStats() {
      return {
        cells: N,
        scale: camera.scale,
        zoomProgress: camera.zoomProgress,
        blink: eyeSystem.blink,
        gazeX: eyeSystem.gazeX,
        gazeY: eyeSystem.gazeY,
      };
    }
  };

  // Optional URL query inspection overrides (inactive during normal wallpaper viewing)
  const params = new URLSearchParams(window.location.search);
  if (params.has('_t')) {
    manualElapsed = parseFloat(params.get('_t')) || 0;
  }
  if (params.has('_blink')) {
    eyeSystem.forcedBlink = clamp(parseFloat(params.get('_blink')) || 0, 0, 1);
  }
  if (params.has('_cx') && params.has('_cy')) {
    const cx = parseFloat(params.get('_cx')) * window.innerWidth;
    const cy = parseFloat(params.get('_cy')) * window.innerHeight;
    cursor.onMove(cx, cy);
  }

  requestAnimationFrame(renderFrame);
})();
