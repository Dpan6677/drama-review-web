export const BOARD_COLS = 10;
export const BOARD_ROWS = 20;
export const RECORD_STORAGE_KEY = "drama_cloud_tetris_records_v1";
export const DOUBLE_SPACE_WINDOW_MS = 360;
export const LOCK_DELAY_MS = 450;
export const MAX_LOCK_RESETS = 8;
const CLEAR_FLASH_MS = 260;

export const PIECE_COLORS = {
  1: {
    name: "diamond-cyan",
    main: "#06b6d4",
    light: "#a5f3fc",
    mid: "#22d3ee",
    dark: "#155e75",
    deep: "#083344",
    core: "#67e8f9",
    glow: "rgba(34,211,238,0.55)",
    rim: "rgba(207,250,254,0.78)"
  },
  2: {
    name: "imperial-gold",
    main: "#f59e0b",
    light: "#fef08a",
    mid: "#fbbf24",
    dark: "#92400e",
    deep: "#451a03",
    core: "#fde047",
    glow: "rgba(251,191,36,0.55)",
    rim: "rgba(254,249,195,0.82)"
  },
  3: {
    name: "royal-amethyst",
    main: "#a855f7",
    light: "#f3e8ff",
    mid: "#c084fc",
    dark: "#581c87",
    deep: "#2e1065",
    core: "#d8b4fe",
    glow: "rgba(192,132,252,0.55)",
    rim: "rgba(243,232,255,0.78)"
  },
  4: {
    name: "vivid-emerald",
    main: "#10b981",
    light: "#a7f3d0",
    mid: "#34d399",
    dark: "#065f46",
    deep: "#022c22",
    core: "#6ee7b7",
    glow: "rgba(52,211,153,0.55)",
    rim: "rgba(209,250,229,0.78)"
  },
  5: {
    name: "crimson-ruby",
    main: "#ef4444",
    light: "#fecaca",
    mid: "#f87171",
    dark: "#991b1b",
    deep: "#450a0a",
    core: "#fca5a5",
    glow: "rgba(248,113,113,0.55)",
    rim: "rgba(254,226,226,0.80)"
  },
  6: {
    name: "cobalt-sapphire",
    main: "#3b82f6",
    light: "#bfdbfe",
    mid: "#60a5fa",
    dark: "#1e3a8a",
    deep: "#172554",
    core: "#93c5fd",
    glow: "rgba(96,165,250,0.55)",
    rim: "rgba(219,234,254,0.80)"
  },
  7: {
    name: "solar-tangerine",
    main: "#f97316",
    light: "#fed7aa",
    mid: "#fb923c",
    dark: "#9a3412",
    deep: "#431407",
    core: "#fdba74",
    glow: "rgba(251,146,60,0.55)",
    rim: "rgba(255,237,213,0.80)"
  }
};

// Backwards-friendly alias
export const JEWEL_COLORS = PIECE_COLORS;

export const PIECE_DEFS = {
  I: {
    colorId: 1,
    offsets: [[0, 0], [1, 0], [2, 0], [3, 0]],
    pivot: [1.5, 0.5]
  },
  O: {
    colorId: 2,
    offsets: [[0, 0], [1, 0], [0, 1], [1, 1]],
    pivot: [0.5, 0.5]
  },
  T: {
    colorId: 3,
    offsets: [[1, 0], [0, 1], [1, 1], [2, 1]],
    pivot: [1, 1]
  },
  S: {
    colorId: 4,
    offsets: [[1, 0], [2, 0], [0, 1], [1, 1]],
    pivot: [1, 1]
  },
  Z: {
    colorId: 5,
    offsets: [[0, 0], [1, 0], [1, 1], [2, 1]],
    pivot: [1, 1]
  },
  J: {
    colorId: 6,
    offsets: [[0, 0], [0, 1], [1, 1], [2, 1]],
    pivot: [1, 1]
  },
  L: {
    colorId: 7,
    offsets: [[2, 0], [0, 1], [1, 1], [2, 1]],
    pivot: [1, 1]
  }
};

export const PIECE_TYPES = Object.keys(PIECE_DEFS);

export function createEmptyBoard(rows = BOARD_ROWS, cols = BOARD_COLS) {
  return Array.from({ length: rows }, () => Array(cols).fill(0));
}

export function generatePiece(type) {
  const chosenType = PIECE_DEFS[type] ? type : PIECE_TYPES[Math.floor(Math.random() * PIECE_TYPES.length)];
  const def = PIECE_DEFS[chosenType];
  const maxX = Math.max(...def.offsets.map((o) => o[0]));
  const width = maxX + 1;

  return {
    type: chosenType,
    colorId: def.colorId,
    x: Math.floor((BOARD_COLS - width) / 2),
    y: 0,
    cells: def.offsets.map(([dx, dy]) => ({
      dx,
      dy,
      color: def.colorId
    }))
  };
}

export function rotatePieceCells(piece) {
  if (!piece) return piece;
  if (piece.type === "O") {
    return {
      ...piece,
      cells: piece.cells.map((c) => ({ ...c }))
    };
  }

  const def = PIECE_DEFS[piece.type] || PIECE_DEFS.T;
  const [px, py] = def.pivot;
  const rotated = piece.cells.map((c) => {
    const rx = c.dx - px;
    const ry = c.dy - py;
    return {
      dx: Math.round(px - ry),
      dy: Math.round(py + rx),
      color: c.color
    };
  });

  const minDx = Math.min(...rotated.map((c) => c.dx));
  const minDy = Math.min(...rotated.map((c) => c.dy));
  return {
    ...piece,
    cells: rotated.map((c) => ({
      dx: c.dx - minDx,
      dy: c.dy - minDy,
      color: c.color
    }))
  };
}

export function canPlacePiece(board, piece, offsetX = 0, offsetY = 0) {
  const rows = board.length;
  const cols = board[0]?.length || BOARD_COLS;
  for (const c of piece.cells) {
    const nx = piece.x + c.dx + offsetX;
    const ny = piece.y + c.dy + offsetY;
    if (nx < 0 || nx >= cols || ny >= rows) return false;
    if (ny >= 0 && board[ny][nx] !== 0) return false;
  }
  return true;
}

export function findFullRows(board) {
  const full = [];
  for (let r = 0; r < board.length; r++) {
    if (board[r].every((val) => val > 0)) {
      full.push(r);
    }
  }
  return full;
}

export function clearFullRows(board) {
  const rows = board.length;
  const cols = board[0]?.length || BOARD_COLS;
  const fullRows = findFullRows(board);
  if (fullRows.length === 0) {
    return {
      rowsCleared: 0,
      fullRows: [],
      nextBoard: board
    };
  }

  const fullSet = new Set(fullRows);
  const keptRows = [];
  for (let r = 0; r < rows; r++) {
    if (!fullSet.has(r)) {
      keptRows.push(board[r].slice());
    }
  }
  const emptyTop = Array.from({ length: fullRows.length }, () => Array(cols).fill(0));
  return {
    rowsCleared: fullRows.length,
    fullRows,
    nextBoard: [...emptyTop, ...keptRows]
  };
}

/**
 * Pure classic Tetris multi-line doubling score:
 * 1 row  ->  100 (100/line, ×1)
 * 2 rows ->  400 (200/line, ×2)
 * 3 rows -> 1200 (400/line, ×4)
 * 4 rows -> 3200 (800/line, ×8 TETRIS!)
 * Plus combo streak (1.0x, 1.5x, 2.0x...) and Back-to-Back 4-line Tetris bonus (×1.5).
 */
export function calcClearScore({ rowsCleared = 0, level = 1, combo = 1, backToBack = false } = {}) {
  let base = 0;
  if (rowsCleared === 1) base = 100;
  else if (rowsCleared === 2) base = 400;
  else if (rowsCleared === 3) base = 1200;
  else if (rowsCleared === 4) base = 3200;
  else if (rowsCleared >= 5) base = 3200 + (rowsCleared - 4) * 1000;

  if (base === 0) return 0;
  const comboMult = 1 + (Math.max(1, combo) - 1) * 0.5;
  const b2bMult = backToBack && rowsCleared >= 4 ? 1.5 : 1;
  return Math.round(base * Math.max(1, level) * comboMult * b2bMult);
}

/**
 * Exponential drop speed curve (faster ramp per level, floor at 45ms/row):
 * Each level multiplies the interval by 0.8 (20% shorter per level).
 */
export function calcDropIntervalMs(level = 1) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  return Math.max(45, Math.round(760 * Math.pow(0.8, lv - 1)));
}

/* ---------------- Persistent High-Score Storage ---------------- */
export function loadTetrisRecord() {
  const def = { bestScore: 0, bestLines: 0, bestCombo: 0, bestTetris: 0, gamesPlayed: 0 };
  try {
    if (typeof localStorage === "undefined") return def;
    const raw = localStorage.getItem(RECORD_STORAGE_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return def;
    return {
      bestScore: Math.max(0, Number(parsed.bestScore) || 0),
      bestLines: Math.max(0, Number(parsed.bestLines) || 0),
      bestCombo: Math.max(0, Number(parsed.bestCombo) || 0),
      bestTetris: Math.max(0, Number(parsed.bestTetris) || 0),
      gamesPlayed: Math.max(0, Number(parsed.gamesPlayed) || 0)
    };
  } catch {
    return def;
  }
}

export function saveTetrisRecord(record) {
  const normalized = {
    bestScore: Math.max(0, Number(record?.bestScore) || 0),
    bestLines: Math.max(0, Number(record?.bestLines) || 0),
    bestCombo: Math.max(0, Number(record?.bestCombo) || 0),
    bestTetris: Math.max(0, Number(record?.bestTetris) || 0),
    gamesPlayed: Math.max(0, Number(record?.gamesPlayed) || 0)
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(RECORD_STORAGE_KEY, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota errors
  }
  return normalized;
}

/* ---------------- Musical WebAudio Synth Feedback ---------------- */
function getAudioCtx() {
  if (typeof window === "undefined") return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!getAudioCtx._ctx) getAudioCtx._ctx = new AudioCtx();
  const ctx = getAudioCtx._ctx;
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

function playTone(ctx, { type = "sine", freq = 440, endFreq = null, delay = 0, dur = 0.08, vol = 0.05 }) {
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (endFreq !== null) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, endFreq), t0 + dur);
  }
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.01);
}

function playSfx(type, enabled, meta = {}) {
  if (!enabled) return;
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;

    if (type === "move") {
      playTone(ctx, { type: "triangle", freq: 230, endFreq: 180, dur: 0.04, vol: 0.025 });
    } else if (type === "rotate") {
      playTone(ctx, { type: "sine", freq: 420, endFreq: 590, dur: 0.065, vol: 0.036 });
    } else if (type === "hold") {
      playTone(ctx, { type: "sine", freq: 340, dur: 0.055, vol: 0.035 });
      playTone(ctx, { type: "sine", freq: 510, delay: 0.045, dur: 0.075, vol: 0.038 });
    } else if (type === "arm") {
      playTone(ctx, { type: "sine", freq: 660, endFreq: 880, dur: 0.08, vol: 0.042 });
    } else if (type === "drop") {
      playTone(ctx, { type: "triangle", freq: 185, endFreq: 52, dur: 0.13, vol: 0.10 });
      playTone(ctx, { type: "square", freq: 120, endFreq: 60, dur: 0.045, vol: 0.028 });
    } else if (type === "lock") {
      playTone(ctx, { type: "triangle", freq: 160, endFreq: 100, dur: 0.06, vol: 0.035 });
    } else if (type === "clear") {
      const rows = Math.max(1, meta.rows || 1);
      const combo = Math.max(1, meta.combo || 1);
      const pitchBoost = Math.pow(1.06, Math.min(8, combo - 1));
      const notes =
        rows >= 4
          ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
          : rows === 3
          ? [493.88, 622.25, 739.99, 987.77]
          : rows === 2
          ? [440, 554.37, 659.25]
          : [440, 659.25];
      notes.forEach((f, idx) => {
        playTone(ctx, {
          type: idx === notes.length - 1 && rows >= 4 ? "triangle" : "sine",
          freq: f * pitchBoost,
          delay: idx * 0.048,
          dur: rows >= 4 ? 0.24 : 0.18,
          vol: rows >= 4 ? 0.065 : 0.052
        });
      });
    } else if (type === "levelup") {
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        playTone(ctx, { type: "triangle", freq: f, delay: idx * 0.065, dur: 0.22, vol: 0.045 });
      });
    } else if (type === "gameover") {
      [293.66, 261.63, 220.0, 174.61].forEach((f, idx) => {
        playTone(ctx, { type: "sawtooth", freq: f, delay: idx * 0.085, dur: 0.22, vol: 0.032 });
      });
    }
  } catch {
    // Ignore audio errors
  }
}

/* ---------------- HiDPI 3D Faceted Crystal Renderer Helpers ---------------- */
function setupHiDpiCanvas(cvs, logicalW, logicalH) {
  if (!cvs) return null;
  const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
  cvs.width = Math.round(logicalW * dpr);
  cvs.height = Math.round(logicalH * dpr);
  cvs.style.width = `${logicalW}px`;
  cvs.style.height = `${logicalH}px`;
  const c = cvs.getContext("2d");
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  return c;
}

function drawCrystalBlock(targetCtx, px, py, size, colorId, opts = {}) {
  const {
    alpha = 1,
    flash = false,
    glow = false,
    lockPulse = 0,
    dimmed = false
  } = opts;
  const col = PIECE_COLORS[colorId] || PIECE_COLORS[1];
  const pad = size >= 24 ? 1.2 : 0.9;
  const x = px + pad;
  const y = py + pad;
  const w = size - pad * 2;
  const h = size - pad * 2;
  const r = Math.max(2.5, Math.min(5, size * 0.16));
  const bev = Math.max(2.4, size * 0.165);

  targetCtx.save();
  targetCtx.globalAlpha = alpha * (dimmed ? 0.45 : 1);

  if (flash) {
    targetCtx.shadowColor = "#fef08a";
    targetCtx.shadowBlur = 18;
    targetCtx.beginPath();
    targetCtx.roundRect(x, y, w, h, r);
    const fGrad = targetCtx.createLinearGradient(x, y, x + w, y + h);
    fGrad.addColorStop(0, "#ffffff");
    fGrad.addColorStop(0.5, "#fef08a");
    fGrad.addColorStop(1, "#f59e0b");
    targetCtx.fillStyle = fGrad;
    targetCtx.fill();
    targetCtx.restore();
    return;
  }

  // Ambient colored glow for active pieces
  if (glow && !dimmed) {
    targetCtx.save();
    targetCtx.shadowColor = lockPulse > 0 ? "#fde68a" : col.glow;
    targetCtx.shadowBlur = lockPulse > 0 ? 12 + lockPulse * 10 : 10;
    targetCtx.beginPath();
    targetCtx.roundRect(x, y, w, h, r);
    targetCtx.fillStyle = col.dark;
    targetCtx.fill();
    targetCtx.restore();
  }

  // Base deep crystal body
  targetCtx.beginPath();
  targetCtx.roundRect(x, y, w, h, r);
  targetCtx.fillStyle = col.deep;
  targetCtx.fill();

  // Clip facets cleanly inside rounded crystal shell
  targetCtx.save();
  targetCtx.beginPath();
  targetCtx.roundRect(x, y, w, h, r);
  targetCtx.clip();

  const ix = x + bev;
  const iy = y + bev;
  const iw = w - bev * 2;
  const ih = h - bev * 2;

  // Top bevel facet (brightest specular)
  const topGrad = targetCtx.createLinearGradient(x, y, x, iy);
  topGrad.addColorStop(0, col.light);
  topGrad.addColorStop(1, col.mid);
  targetCtx.fillStyle = topGrad;
  targetCtx.beginPath();
  targetCtx.moveTo(x, y);
  targetCtx.lineTo(x + w, y);
  targetCtx.lineTo(ix + iw, iy);
  targetCtx.lineTo(ix, iy);
  targetCtx.closePath();
  targetCtx.fill();

  // Left bevel facet (lit mid-tone)
  const leftGrad = targetCtx.createLinearGradient(x, y, ix, y);
  leftGrad.addColorStop(0, col.core);
  leftGrad.addColorStop(1, col.main);
  targetCtx.fillStyle = leftGrad;
  targetCtx.beginPath();
  targetCtx.moveTo(x, y);
  targetCtx.lineTo(ix, iy);
  targetCtx.lineTo(ix, iy + ih);
  targetCtx.lineTo(x, y + h);
  targetCtx.closePath();
  targetCtx.fill();

  // Right bevel facet (shaded)
  const rightGrad = targetCtx.createLinearGradient(ix + iw, y, x + w, y);
  rightGrad.addColorStop(0, col.main);
  rightGrad.addColorStop(1, col.dark);
  targetCtx.fillStyle = rightGrad;
  targetCtx.beginPath();
  targetCtx.moveTo(x + w, y);
  targetCtx.lineTo(x + w, y + h);
  targetCtx.lineTo(ix + iw, iy + ih);
  targetCtx.lineTo(ix + iw, iy);
  targetCtx.closePath();
  targetCtx.fill();

  // Bottom bevel facet (deepest shadow)
  const botGrad = targetCtx.createLinearGradient(x, iy + ih, x, y + h);
  botGrad.addColorStop(0, col.dark);
  botGrad.addColorStop(1, col.deep);
  targetCtx.fillStyle = botGrad;
  targetCtx.beginPath();
  targetCtx.moveTo(ix, iy + ih);
  targetCtx.lineTo(ix + iw, iy + ih);
  targetCtx.lineTo(x + w, y + h);
  targetCtx.lineTo(x, y + h);
  targetCtx.closePath();
  targetCtx.fill();

  // Luminous inner glass core
  const coreGrad = targetCtx.createLinearGradient(ix, iy, ix + iw, iy + ih);
  coreGrad.addColorStop(0, col.core);
  coreGrad.addColorStop(0.35, col.mid);
  coreGrad.addColorStop(0.75, col.main);
  coreGrad.addColorStop(1, col.dark);
  targetCtx.fillStyle = coreGrad;
  targetCtx.fillRect(ix, iy, iw, ih);

  // Subtle internal diamond highlight
  const innerGlow = targetCtx.createRadialGradient(
    ix + iw * 0.36,
    iy + ih * 0.32,
    0.5,
    ix + iw * 0.5,
    iy + ih * 0.5,
    iw * 0.78
  );
  innerGlow.addColorStop(0, "rgba(255,255,255,0.42)");
  innerGlow.addColorStop(0.45, "rgba(255,255,255,0.08)");
  innerGlow.addColorStop(1, "rgba(0,0,0,0.18)");
  targetCtx.fillStyle = innerGlow;
  targetCtx.fillRect(ix, iy, iw, ih);

  // Diagonal crystal gloss streak
  targetCtx.fillStyle = "rgba(255,255,255,0.28)";
  targetCtx.beginPath();
  targetCtx.moveTo(ix - 2, iy + ih * 0.55);
  targetCtx.lineTo(ix + iw * 0.62, iy - 2);
  targetCtx.lineTo(ix + iw * 0.92, iy - 2);
  targetCtx.lineTo(ix + iw * 0.08, iy + ih * 0.85);
  targetCtx.closePath();
  targetCtx.fill();

  // Crisp facet divider edge
  targetCtx.strokeStyle = "rgba(255,255,255,0.20)";
  targetCtx.lineWidth = 0.75;
  targetCtx.strokeRect(ix + 0.25, iy + 0.25, Math.max(0, iw - 0.5), Math.max(0, ih - 0.5));

  targetCtx.restore();

  // Specular top-left glint dot
  if (size >= 18) {
    targetCtx.fillStyle = "rgba(255,255,255,0.85)";
    targetCtx.beginPath();
    targetCtx.arc(x + bev * 0.88, y + bev * 0.88, Math.max(1.1, size * 0.045), 0, Math.PI * 2);
    targetCtx.fill();
  }

  // Outer crystal rim + lock-delay pulse
  targetCtx.beginPath();
  targetCtx.roundRect(x + 0.4, y + 0.4, w - 0.8, h - 0.8, r);
  if (lockPulse > 0) {
    targetCtx.strokeStyle = `rgba(254, 240, 138, ${0.45 + lockPulse * 0.55})`;
    targetCtx.lineWidth = 1.6;
  } else {
    targetCtx.strokeStyle = dimmed ? "rgba(255,255,255,0.16)" : col.rim;
    targetCtx.lineWidth = 0.85;
  }
  targetCtx.stroke();

  targetCtx.restore();
}

/* ---------------- Interactive Modal + Canvas Controller ---------------- */
export function createTetrisModalController(dom, hooks = {}) {
  const {
    btnOpen,
    modal,
    btnClose,
    canvas,
    holdCanvas,
    btnHoldCard,
    nextCanvas,
    overlay,
    overlayTitle,
    overlayDesc,
    spaceHint,
    btnStartPause,
    btnRestart,
    chkSound,
    elScore,
    elLines,
    elLevel,
    elCombo,
    elBestScore,
    elBestLines,
    elBestCombo,
    elBestTetris,
    elNewRecordBadge
  } = dom;

  if (!modal || !canvas) return null;

  const BOARD_W = 300;
  const BOARD_H = 600;
  const CELL = 30;
  const HOLD_W = 96;
  const HOLD_H = 68;
  const NEXT_W = 96;
  const NEXT_H = 196;

  const ctx = setupHiDpiCanvas(canvas, BOARD_W, BOARD_H);
  const holdCtx = holdCanvas ? setupHiDpiCanvas(holdCanvas, HOLD_W, HOLD_H) : null;
  const nextCtx = nextCanvas ? setupHiDpiCanvas(nextCanvas, NEXT_W, NEXT_H) : null;

  let record = loadTetrisRecord();
  let board = createEmptyBoard();
  let active = null;
  let holdType = null;
  let holdUsedThisLock = false;
  let queue = [];
  let bag = [];

  let status = "idle"; // "idle" | "playing" | "paused" | "clearing" | "gameover"
  let score = 0;
  let lines = 0;
  let level = 1;
  let combo = 0;
  let maxComboThisGame = 0;
  let tetrisCountThisGame = 0;
  let lastClearWasTetris = false;
  let beatBestThisGame = false;

  let dropAccum = 0;
  let lockTimer = 0;
  let lockResets = 0;
  let lastFrameTs = 0;
  let rafId = null;

  let spaceArmedUntil = 0;

  // VFX state
  let flashRows = [];
  let flashTimer = 0;
  let pendingNextBoard = null;
  let shockwaveAlpha = 0;
  let shakeMag = 0;
  let particles = [];
  let hardDropTrails = [];
  let popups = [];

  function refillQueue() {
    while (queue.length < 4) {
      if (bag.length === 0) {
        bag = PIECE_TYPES.slice();
        for (let i = bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [bag[i], bag[j]] = [bag[j], bag[i]];
        }
      }
      queue.push(generatePiece(bag.pop()));
    }
  }

  function resetLockState() {
    lockTimer = 0;
    lockResets = 0;
  }

  function touchLockReset() {
    if (active && !canPlacePiece(board, active, 0, 1) && lockResets < MAX_LOCK_RESETS) {
      lockTimer = 0;
      lockResets++;
    }
  }

  function spawnNextPiece(forcedType = null) {
    refillQueue();
    if (forcedType) {
      active = generatePiece(forcedType);
    } else {
      active = queue.shift();
      refillQueue();
    }
    spaceArmedUntil = 0;
    updateSpaceHint(0);
    resetLockState();
    dropAccum = 0;
    if (!canPlacePiece(board, active, 0, 0)) {
      finishGame();
    }
  }

  function triggerHold() {
    if (status !== "playing" || !active || holdUsedThisLock) return;
    const prevHold = holdType;
    holdType = active.type;
    holdUsedThisLock = true;
    spaceArmedUntil = 0;
    updateSpaceHint(0);
    playSfx("hold", soundOn());
    spawnNextPiece(prevHold || null);
    renderHold();
  }

  function getDropIntervalMs() {
    return calcDropIntervalMs(level);
  }

  function syncHud() {
    if (elScore) elScore.textContent = String(score);
    if (elLines) elLines.textContent = String(lines);
    if (elLevel) elLevel.textContent = String(level);
    if (elCombo) elCombo.textContent = combo > 1 ? `x${(1 + (combo - 1) * 0.5).toFixed(1)}` : "x1.0";
    if (elBestScore) elBestScore.textContent = String(record.bestScore);
    if (elBestLines) elBestLines.textContent = String(record.bestLines);
    if (elBestCombo) elBestCombo.textContent = record.bestCombo > 0 ? `${record.bestCombo}连` : "0连";
    if (elBestTetris) elBestTetris.textContent = String(record.bestTetris || 0);
    if (elNewRecordBadge) {
      elNewRecordBadge.style.display = beatBestThisGame ? "inline-flex" : "none";
    }
    if (btnHoldCard) {
      btnHoldCard.classList.toggle("is-locked", holdUsedThisLock);
    }
    if (btnStartPause) {
      btnStartPause.textContent =
        status === "playing" || status === "clearing"
          ? "⏸ 暂停 (P)"
          : status === "paused"
          ? "▶ 继续游戏"
          : status === "gameover"
          ? "🔄 再来一局"
          : "▶ 开始游戏";
    }
  }

  function checkAndSaveRecord(isGameEnd = false) {
    let changed = false;
    if (score > record.bestScore) {
      record.bestScore = score;
      beatBestThisGame = true;
      changed = true;
    }
    if (lines > record.bestLines) {
      record.bestLines = lines;
      changed = true;
    }
    if (maxComboThisGame > record.bestCombo) {
      record.bestCombo = maxComboThisGame;
      changed = true;
    }
    if (tetrisCountThisGame > (record.bestTetris || 0)) {
      record.bestTetris = tetrisCountThisGame;
      changed = true;
    }
    if (isGameEnd) {
      record.gamesPlayed = (record.gamesPlayed || 0) + 1;
      changed = true;
    }
    if (changed) saveTetrisRecord(record);
    syncHud();
  }

  function updateSpaceHint(nowTs) {
    if (!spaceHint) return;
    if (status === "playing" && nowTs && nowTs < spaceArmedUntil) {
      spaceHint.classList.add("show");
    } else {
      spaceHint.classList.remove("show");
    }
  }

  function setOverlay(show, title = "", desc = "") {
    if (!overlay) return;
    overlay.style.display = show ? "flex" : "none";
    if (overlayTitle) overlayTitle.textContent = title;
    if (overlayDesc) overlayDesc.innerHTML = desc;
  }

  function addPopup(text, yRow, color = "#fde68a", scale = 1, sub = "") {
    popups.push({
      text,
      sub,
      x: BOARD_W / 2,
      y: Math.max(54, Math.min(BOARD_H - 48, yRow * CELL)),
      color,
      scale,
      life: 1.0,
      age: 0
    });
  }

  function spawnShardBurst(rowsClearedList, rowsCount) {
    const targetTotal = rowsCount >= 4 ? 90 : rowsCount === 3 ? 64 : rowsCount === 2 ? 42 : 24;
    const perCell = Math.max(2, Math.ceil(targetTotal / Math.max(1, rowsClearedList.length * BOARD_COLS)));

    for (const r of rowsClearedList) {
      for (let c = 0; c < BOARD_COLS; c++) {
        const colorId = board[r][c] || 1;
        const col = PIECE_COLORS[colorId] || PIECE_COLORS[1];
        const cx = c * CELL + CELL / 2;
        const cy = r * CELL + CELL / 2;
        for (let i = 0; i < perCell; i++) {
          const angle = Math.random() * Math.PI * 2;
          const speed = (rowsCount >= 4 ? 140 : 95) + Math.random() * (rowsCount >= 4 ? 260 : 170);
          particles.push({
            x: cx + (Math.random() - 0.5) * 18,
            y: cy + (Math.random() - 0.5) * 12,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed - 110 - Math.random() * 80,
            size: 3 + Math.random() * 5.2,
            color: i % 3 === 0 ? col.light : i % 2 === 0 ? col.mid : col.main,
            rot: Math.random() * Math.PI * 2,
            vRot: (Math.random() - 0.5) * 14,
            shape: i % 4 === 0 ? "spark" : "diamond",
            life: 1.0,
            decay: 1.15 + Math.random() * 0.75
          });
        }
      }
    }
  }

  function spawnLandingSparks(piece) {
    for (const c of piece.cells) {
      const gx = piece.x + c.dx;
      const gy = piece.y + c.dy;
      const col = PIECE_COLORS[c.color] || PIECE_COLORS[1];
      const belowBlocked = gy + 1 >= BOARD_ROWS || (gy + 1 >= 0 && board[gy + 1][gx] > 0);
      if (!belowBlocked) continue;
      for (let i = 0; i < 4; i++) {
        particles.push({
          x: gx * CELL + 4 + Math.random() * (CELL - 8),
          y: (gy + 1) * CELL - 1,
          vx: (Math.random() - 0.5) * 120,
          vy: -35 - Math.random() * 80,
          size: 2 + Math.random() * 2.5,
          color: i % 2 === 0 ? "#fef9c3" : col.light,
          rot: 0,
          vRot: 0,
          shape: "spark",
          life: 1.0,
          decay: 2.8 + Math.random() * 1.2
        });
      }
    }
  }

  function soundOn() {
    return chkSound ? Boolean(chkSound.checked) : true;
  }

  function startNewGame() {
    board = createEmptyBoard();
    bag = [];
    queue = [];
    holdType = null;
    holdUsedThisLock = false;
    refillQueue();
    score = 0;
    lines = 0;
    level = 1;
    combo = 0;
    maxComboThisGame = 0;
    tetrisCountThisGame = 0;
    lastClearWasTetris = false;
    beatBestThisGame = false;
    dropAccum = 0;
    resetLockState();
    flashRows = [];
    flashTimer = 0;
    pendingNextBoard = null;
    shockwaveAlpha = 0;
    shakeMag = 0;
    particles = [];
    hardDropTrails = [];
    popups = [];
    spaceArmedUntil = 0;
    status = "playing";
    setOverlay(false);
    spawnNextPiece();
    syncHud();
    renderAll(performance.now());
  }

  function finishGame() {
    status = "gameover";
    spaceArmedUntil = 0;
    updateSpaceHint(0);
    playSfx("gameover", soundOn());
    checkAndSaveRecord(true);
    setOverlay(
      true,
      beatBestThisGame ? "🏆 刷新最高纪录！" : "游戏结束",
      `本局得分：<b>${score}</b> 分 · 消行 <b>${lines}</b> 行 · 四消 <b>${tetrisCountThisGame}</b> 次<br />最高连击 <b>${maxComboThisGame}</b> 连 · 按「再来一局」重开`
    );
    syncHud();
  }

  function togglePause() {
    if (status === "idle" || status === "gameover") {
      startNewGame();
      return;
    }
    if (status === "playing" || status === "clearing") {
      status = "paused";
      spaceArmedUntil = 0;
      updateSpaceHint(0);
      setOverlay(true, "已暂停", "后台视频翻译照常运行<br />按 <b>P</b> 或点击「继续游戏」恢复");
      syncHud();
    } else if (status === "paused") {
      status = flashTimer > 0 ? "clearing" : "playing";
      lastFrameTs = performance.now();
      setOverlay(false);
      syncHud();
    }
  }

  function lockActivePiece(fromHardDrop = false) {
    if (!active) return;
    if (!fromHardDrop) {
      playSfx("lock", soundOn());
    }
    for (const c of active.cells) {
      const x = active.x + c.dx;
      const y = active.y + c.dy;
      if (y >= 0 && y < BOARD_ROWS && x >= 0 && x < BOARD_COLS) {
        board[y][x] = c.color;
      }
    }
    active = null;
    holdUsedThisLock = false;
    spaceArmedUntil = 0;
    updateSpaceHint(0);
    resetLockState();
    resolveLockedBoard();
  }

  function resolveLockedBoard() {
    const res = clearFullRows(board);
    if (res.rowsCleared === 0) {
      combo = 0;
      status = "playing";
      spawnNextPiece();
      syncHud();
      return;
    }

    combo += 1;
    if (combo > maxComboThisGame) maxComboThisGame = combo;
    const isTetris = res.rowsCleared >= 4;
    const b2bTriggered = isTetris && lastClearWasTetris;
    if (isTetris) tetrisCountThisGame += 1;
    lastClearWasTetris = isTetris;

    const gained = calcClearScore({
      rowsCleared: res.rowsCleared,
      level,
      combo,
      backToBack: b2bTriggered
    });
    score += gained;
    lines += res.rowsCleared;

    const prevLevel = level;
    level = Math.max(1, 1 + Math.floor(lines / 10));

    const avgRow = res.fullRows.reduce((a, b) => a + b, 0) / res.fullRows.length;
    const mainTitle =
      res.rowsCleared === 1
        ? `单消 +${gained}`
        : res.rowsCleared === 2
        ? `双消 ×2! +${gained}`
        : res.rowsCleared === 3
        ? `三消 ×4!! +${gained}`
        : `✦ TETRIS 四消 ×8!! +${gained}`;

    const tags = [];
    if (combo > 1) tags.push(`🔥 ${combo}连击`);
    if (b2bTriggered) tags.push("⚡ BACK-TO-BACK ×1.5");

    const color =
      res.rowsCleared >= 4 ? "#fef08a" : res.rowsCleared === 3 ? "#fbbf24" : res.rowsCleared === 2 ? "#67e8f9" : "#a7f3d0";
    addPopup(mainTitle, avgRow, color, res.rowsCleared >= 4 ? 1.18 : 1.0, tags.join(" · "));

    if (level > prevLevel) {
      addPopup(`⬆ LEVEL UP! LV.${level}`, Math.max(3, avgRow - 2.2), "#c084fc", 1.08);
      playSfx("levelup", soundOn());
    }

    spawnShardBurst(res.fullRows, res.rowsCleared);
    shockwaveAlpha = res.rowsCleared >= 4 ? 0.95 : res.rowsCleared === 3 ? 0.65 : res.rowsCleared === 2 ? 0.42 : 0.22;
    shakeMag = Math.max(
      shakeMag,
      res.rowsCleared >= 4 ? 9 : res.rowsCleared === 3 ? 5.5 : res.rowsCleared === 2 ? 3 : 1.5
    );

    playSfx("clear", soundOn(), { rows: res.rowsCleared, combo });
    flashRows = res.fullRows;
    flashTimer = CLEAR_FLASH_MS;
    pendingNextBoard = res.nextBoard;
    status = "clearing";
    checkAndSaveRecord(false);
  }

  function getGhostY() {
    if (!active) return 0;
    let dy = 0;
    while (canPlacePiece(board, active, 0, dy + 1)) {
      dy++;
    }
    return active.y + dy;
  }

  function drawMiniPiece(targetCtx, width, height, piece, cellSize, offsetY, opts = {}) {
    if (!piece) return;
    const maxDx = Math.max(...piece.cells.map((c) => c.dx));
    const maxDy = Math.max(...piece.cells.map((c) => c.dy));
    const pw = (maxDx + 1) * cellSize;
    const ph = (maxDy + 1) * cellSize;
    const ox = (width - pw) / 2;
    const oy = offsetY - ph / 2;
    for (const c of piece.cells) {
      drawCrystalBlock(targetCtx, ox + c.dx * cellSize, oy + c.dy * cellSize, cellSize, c.color, opts);
    }
  }

  function renderHold() {
    if (!holdCtx) return;
    holdCtx.clearRect(0, 0, HOLD_W, HOLD_H);
    const bg = holdCtx.createLinearGradient(0, 0, 0, HOLD_H);
    bg.addColorStop(0, "#0b1220");
    bg.addColorStop(1, "#070b14");
    holdCtx.fillStyle = bg;
    holdCtx.fillRect(0, 0, HOLD_W, HOLD_H);

    if (!holdType) {
      holdCtx.fillStyle = "rgba(148,163,184,0.35)";
      holdCtx.font = '600 11px "Microsoft YaHei UI", sans-serif';
      holdCtx.textAlign = "center";
      holdCtx.textBaseline = "middle";
      holdCtx.fillText("按 C 暂存", HOLD_W / 2, HOLD_H / 2);
      return;
    }
    const piece = generatePiece(holdType);
    drawMiniPiece(holdCtx, HOLD_W, HOLD_H, piece, 19, HOLD_H / 2, {
      dimmed: holdUsedThisLock,
      glow: !holdUsedThisLock
    });
  }

  function renderNext() {
    if (!nextCtx) return;
    nextCtx.clearRect(0, 0, NEXT_W, NEXT_H);
    const bg = nextCtx.createLinearGradient(0, 0, 0, NEXT_H);
    bg.addColorStop(0, "#0b1220");
    bg.addColorStop(1, "#070b14");
    nextCtx.fillStyle = bg;
    nextCtx.fillRect(0, 0, NEXT_W, NEXT_H);

    refillQueue();
    const slots = [
      { y: 38, size: 19, alpha: 1.0, glow: true },
      { y: 102, size: 16, alpha: 0.88, glow: false },
      { y: 160, size: 15, alpha: 0.72, glow: false }
    ];
    for (let i = 0; i < slots.length; i++) {
      const p = queue[i];
      if (!p) continue;
      if (i === 1 || i === 2) {
        nextCtx.strokeStyle = "rgba(148,163,184,0.12)";
        nextCtx.lineWidth = 1;
        nextCtx.beginPath();
        nextCtx.moveTo(12, slots[i].y - 29);
        nextCtx.lineTo(NEXT_W - 12, slots[i].y - 29);
        nextCtx.stroke();
      }
      drawMiniPiece(nextCtx, NEXT_W, NEXT_H, p, slots[i].size, slots[i].y, {
        alpha: slots[i].alpha,
        glow: slots[i].glow
      });
    }
  }

  function renderAll(nowTs) {
    ctx.save();
    ctx.clearRect(0, 0, BOARD_W, BOARD_H);

    // Apply micro screen shake
    if (shakeMag > 0.15) {
      const sx = (Math.random() - 0.5) * 2 * shakeMag;
      const sy = (Math.random() - 0.5) * 2 * shakeMag;
      ctx.translate(sx, sy);
    }

    // Luxury obsidian sapphire backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, BOARD_H);
    bgGrad.addColorStop(0, "#080d18");
    bgGrad.addColorStop(0.5, "#0b1222");
    bgGrad.addColorStop(1, "#070b15");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(-12, -12, BOARD_W + 24, BOARD_H + 24);

    // Subtle etched grid + corner dots
    ctx.strokeStyle = "rgba(148,163,184,0.08)";
    ctx.lineWidth = 1;
    for (let c = 1; c < BOARD_COLS; c++) {
      ctx.beginPath();
      ctx.moveTo(c * CELL + 0.5, 0);
      ctx.lineTo(c * CELL + 0.5, BOARD_H);
      ctx.stroke();
    }
    for (let r = 1; r < BOARD_ROWS; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * CELL + 0.5);
      ctx.lineTo(BOARD_W, r * CELL + 0.5);
      ctx.stroke();
    }
    ctx.fillStyle = "rgba(148,163,184,0.16)";
    for (let r = 1; r < BOARD_ROWS; r++) {
      for (let c = 1; c < BOARD_COLS; c++) {
        ctx.fillRect(c * CELL - 0.5, r * CELL - 0.5, 1.5, 1.5);
      }
    }

    // Subtle top danger zone line when stack nears top
    const topDanger = board.slice(0, 4).some((row) => row.some((v) => v > 0));
    if (topDanger && (status === "playing" || status === "clearing")) {
      const pulse = 0.28 + 0.25 * Math.sin(nowTs * 0.01);
      ctx.strokeStyle = `rgba(248,113,113,${pulse})`;
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 4 * CELL);
      ctx.lineTo(BOARD_W, 4 * CELL);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Active column spotlight shaft
    if (active && (status === "playing" || status === "paused")) {
      const minX = Math.min(...active.cells.map((c) => active.x + c.dx));
      const maxX = Math.max(...active.cells.map((c) => active.x + c.dx));
      const pCol = PIECE_COLORS[active.colorId] || PIECE_COLORS[1];
      const spotGrad = ctx.createLinearGradient(0, 0, 0, BOARD_H);
      spotGrad.addColorStop(0, "rgba(255,255,255,0.035)");
      spotGrad.addColorStop(0.55, "rgba(255,255,255,0.018)");
      spotGrad.addColorStop(1, "rgba(255,255,255,0.05)");
      ctx.fillStyle = spotGrad;
      ctx.fillRect(minX * CELL, 0, (maxX - minX + 1) * CELL, BOARD_H);

      ctx.fillStyle = pCol.glow;
      ctx.globalAlpha = 0.07;
      ctx.fillRect(minX * CELL, 0, (maxX - minX + 1) * CELL, BOARD_H);
      ctx.globalAlpha = 1;
    }

    // Hard-drop vertical light trails
    for (const tr of hardDropTrails) {
      const col = PIECE_COLORS[tr.colorId] || PIECE_COLORS[1];
      ctx.save();
      ctx.globalAlpha = tr.life * 0.52;
      const g = ctx.createLinearGradient(0, tr.y0, 0, tr.y1);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.45, col.mid);
      g.addColorStop(1, "#ffffff");
      ctx.fillStyle = g;
      ctx.fillRect(tr.x + 2, tr.y0, tr.w - 4, Math.max(0, tr.y1 - tr.y0));
      ctx.restore();
    }

    // Locked blocks
    const flashSet = new Set(flashRows);
    for (let r = 0; r < BOARD_ROWS; r++) {
      const isFlash = flashSet.has(r);
      for (let c = 0; c < BOARD_COLS; c++) {
        const val = board[r][c];
        if (val > 0) {
          drawCrystalBlock(ctx, c * CELL, r * CELL, CELL, val, { flash: isFlash });
        }
      }
    }

    // Horizontal white-gold laser sweep beam across cleared rows
    if (status === "clearing" && flashRows.length > 0) {
      const progress = 1 - Math.max(0, flashTimer / CLEAR_FLASH_MS);
      const beamAlpha = Math.sin(progress * Math.PI);
      const sweepW = BOARD_W * Math.min(1, progress * 1.45);
      for (const r of flashRows) {
        const ry = r * CELL;
        ctx.save();
        ctx.globalAlpha = 0.45 + beamAlpha * 0.55;
        const beamGrad = ctx.createLinearGradient(0, ry, 0, ry + CELL);
        beamGrad.addColorStop(0, "rgba(254,240,138,0)");
        beamGrad.addColorStop(0.5, "rgba(255,255,255,0.98)");
        beamGrad.addColorStop(1, "rgba(254,240,138,0)");
        ctx.fillStyle = beamGrad;
        ctx.fillRect((BOARD_W - sweepW) / 2, ry - 4, sweepW, CELL + 8);
        ctx.restore();
      }
    }

    // Ghost & active piece
    if (active && (status === "playing" || status === "paused")) {
      const ghostY = getGhostY();
      const armed = nowTs < spaceArmedUntil;
      const grounded = !canPlacePiece(board, active, 0, 1);
      const lockPulse = grounded ? Math.min(1, lockTimer / LOCK_DELAY_MS) : 0;
      const pCol = PIECE_COLORS[active.colorId] || PIECE_COLORS[1];

      for (const c of active.cells) {
        const gx = (active.x + c.dx) * CELL;
        const gy = (ghostY + c.dy) * CELL;
        if (ghostY + c.dy >= 0) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(gx + 2, gy + 2, CELL - 4, CELL - 4, 5);
          if (armed) {
            ctx.fillStyle = "rgba(254,240,138,0.16)";
            ctx.fill();
            ctx.strokeStyle = "#fef08a";
            ctx.lineWidth = 2.4;
            ctx.shadowColor = "#f59e0b";
            ctx.shadowBlur = 12;
          } else {
            ctx.fillStyle = "rgba(255,255,255,0.03)";
            ctx.fill();
            ctx.strokeStyle = pCol.mid;
            ctx.lineWidth = 1.4;
            ctx.globalAlpha = 0.48;
            ctx.setLineDash([4, 3]);
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      for (const c of active.cells) {
        if (active.y + c.dy >= 0) {
          drawCrystalBlock(ctx, (active.x + c.dx) * CELL, (active.y + c.dy) * CELL, CELL, c.color, {
            glow: true,
            lockPulse
          });
        }
      }
    }

    // Crystal shard & dust spark particles
    for (const p of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === "diamond") {
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.72, 0);
        ctx.lineTo(0, p.size);
        ctx.lineTo(-p.size * 0.72, 0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.6)";
        ctx.lineWidth = 0.6;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * 0.55, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Board shockwave flash on big clears
    if (shockwaveAlpha > 0.01) {
      ctx.save();
      ctx.strokeStyle = `rgba(254,240,138,${shockwaveAlpha})`;
      ctx.lineWidth = 4 + shockwaveAlpha * 6;
      ctx.strokeRect(2, 2, BOARD_W - 4, BOARD_H - 4);
      ctx.fillStyle = `rgba(255,255,255,${shockwaveAlpha * 0.14})`;
      ctx.fillRect(0, 0, BOARD_W, BOARD_H);
      ctx.restore();
    }

    // Kinetic floating score/combo popups
    for (const p of popups) {
      const popIn = p.age < 120 ? 0.72 + (p.age / 120) * 0.36 : p.age < 220 ? 1.08 - ((p.age - 120) / 100) * 0.08 : 1.0;
      const sc = p.scale * popIn;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
      ctx.translate(p.x, p.y);
      ctx.scale(sc, sc);
      ctx.font = '900 15px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(5,8,16,0.92)";
      ctx.strokeText(p.text, 0, 0);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, 0, 0);
      if (p.sub) {
        ctx.font = '800 11.5px "Microsoft YaHei UI", sans-serif';
        ctx.lineWidth = 3;
        ctx.strokeText(p.sub, 0, 18);
        ctx.fillStyle = "#fde68a";
        ctx.fillText(p.sub, 0, 18);
      }
      ctx.restore();
    }

    ctx.restore();
    renderHold();
    renderNext();
  }

  function loop(ts) {
    if (!modal.classList.contains("show")) {
      rafId = null;
      return;
    }
    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(80, ts - lastFrameTs);
    const dtSec = dt / 1000;
    lastFrameTs = ts;

    updateSpaceHint(ts);

    // Decay screen shake & shockwave
    shakeMag *= Math.pow(0.002, dtSec);
    if (shakeMag < 0.1) shakeMag = 0;
    shockwaveAlpha = Math.max(0, shockwaveAlpha - dtSec * 2.8);

    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vy += 490 * dtSec; // gravity
      p.vx *= Math.pow(0.28, dtSec); // air drag
      p.rot += p.vRot * dtSec;
      p.life -= p.decay * dtSec;
      if (p.life <= 0) particles.splice(i, 1);
    }

    // Update hard-drop light trails
    for (let i = hardDropTrails.length - 1; i >= 0; i--) {
      hardDropTrails[i].life -= dtSec * 4.4;
      if (hardDropTrails[i].life <= 0) hardDropTrails.splice(i, 1);
    }

    // Update popups
    for (let i = popups.length - 1; i >= 0; i--) {
      popups[i].age += dt;
      popups[i].y -= dt * 0.038;
      popups[i].life -= dt / 1050;
      if (popups[i].life <= 0) popups.splice(i, 1);
    }

    if (status === "clearing") {
      flashTimer -= dt;
      if (flashTimer <= 0) {
        board = pendingNextBoard || board;
        flashRows = [];
        pendingNextBoard = null;
        status = "playing";
        spawnNextPiece();
        syncHud();
      }
    } else if (status === "playing" && active) {
      const grounded = !canPlacePiece(board, active, 0, 1);
      if (grounded) {
        lockTimer += dt;
        if (lockTimer >= LOCK_DELAY_MS) {
          lockActivePiece(false);
        }
      } else {
        lockTimer = 0;
        dropAccum += dt;
        const interval = getDropIntervalMs();
        while (dropAccum >= interval && canPlacePiece(board, active, 0, 1)) {
          active.y++;
          dropAccum -= interval;
        }
        if (!canPlacePiece(board, active, 0, 1)) {
          dropAccum = 0;
        }
      }
    }

    renderAll(ts);
    rafId = requestAnimationFrame(loop);
  }

  function startLoop() {
    if (rafId !== null) return;
    lastFrameTs = performance.now();
    rafId = requestAnimationFrame(loop);
  }

  function handleKeydown(e) {
    if (!modal.classList.contains("show")) return;
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const k = e.key;
    if (k === "p" || k === "P") {
      e.preventDefault();
      togglePause();
      return;
    }
    if (k === "Escape") {
      close();
      return;
    }

    if (status === "idle" || status === "gameover") {
      if (k === "Enter") {
        e.preventDefault();
        startNewGame();
      }
      return;
    }

    if (status !== "playing" || !active) return;

    if (k === "ArrowLeft" || k === "a" || k === "A") {
      e.preventDefault();
      if (canPlacePiece(board, active, -1, 0)) {
        active.x--;
        touchLockReset();
        playSfx("move", soundOn());
      }
    } else if (k === "ArrowRight" || k === "d" || k === "D") {
      e.preventDefault();
      if (canPlacePiece(board, active, 1, 0)) {
        active.x++;
        touchLockReset();
        playSfx("move", soundOn());
      }
    } else if (k === "ArrowDown" || k === "s" || k === "S") {
      e.preventDefault();
      if (canPlacePiece(board, active, 0, 1)) {
        active.y++;
        score += 1;
        dropAccum = 0;
        lockTimer = 0;
        checkAndSaveRecord(false);
      } else {
        lockActivePiece(false);
      }
    } else if (k === "ArrowUp" || k === "w" || k === "W") {
      e.preventDefault();
      const rot = rotatePieceCells(active);
      const kicks = [[0, 0], [-1, 0], [1, 0], [-2, 0], [2, 0], [0, -1]];
      for (const [kx, ky] of kicks) {
        if (canPlacePiece(board, rot, kx, ky)) {
          active = { ...rot, x: rot.x + kx, y: rot.y + ky };
          touchLockReset();
          playSfx("rotate", soundOn());
          break;
        }
      }
    } else if (k === "c" || k === "C" || k === "Shift") {
      e.preventDefault();
      triggerHold();
    } else if (k === " ") {
      e.preventDefault();
      if (e.repeat) return; // Ignore holding Space to guarantee deliberate double-tap!
      const now = performance.now();
      if (now < spaceArmedUntil) {
        // Confirmed double-space -> Hard Drop!
        spaceArmedUntil = 0;
        updateSpaceHint(0);
        const startY = active.y;
        const ghostY = getGhostY();
        const dist = Math.max(0, ghostY - startY);
        for (const c of active.cells) {
          hardDropTrails.push({
            x: (active.x + c.dx) * CELL,
            w: CELL,
            y0: Math.max(0, (startY + c.dy) * CELL),
            y1: Math.min(BOARD_H, (ghostY + c.dy + 1) * CELL),
            colorId: c.color,
            life: 1.0
          });
        }
        active.y = ghostY;
        score += dist * 2;
        spawnLandingSparks(active);
        shakeMag = Math.max(shakeMag, dist > 0 ? 2.8 : 1.5);
        playSfx("drop", soundOn());
        checkAndSaveRecord(false);
        lockActivePiece(true);
      } else {
        spaceArmedUntil = now + DOUBLE_SPACE_WINDOW_MS;
        updateSpaceHint(now);
        playSfx("arm", soundOn());
      }
    }
  }

  function open() {
    if (typeof hooks.onOpen === "function") hooks.onOpen();
    record = loadTetrisRecord();
    modal.classList.add("show");
    if (status === "idle") {
      setOverlay(
        true,
        "经典奢华俄罗斯方块",
        "满行消除 · <b>多行翻倍</b>（2行×2 · 3行×4 · 4行×8）<br /><b>双击空格</b> 确认瞬落 · <b>C / Shift</b> 暂存方块"
      );
    } else if (status === "paused") {
      setOverlay(true, "已暂停", "按 <b>P</b> 或点击「继续游戏」恢复");
    }
    syncHud();
    renderAll(performance.now());
    startLoop();
  }

  function close() {
    if (status === "playing" || status === "clearing") {
      status = "paused";
      spaceArmedUntil = 0;
      updateSpaceHint(0);
    }
    modal.classList.remove("show");
    syncHud();
  }

  if (btnOpen) btnOpen.addEventListener("click", open);
  if (btnClose) btnClose.addEventListener("click", close);
  if (btnHoldCard) btnHoldCard.addEventListener("click", triggerHold);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  if (btnStartPause) btnStartPause.addEventListener("click", togglePause);
  if (btnRestart) btnRestart.addEventListener("click", startNewGame);
  window.addEventListener("keydown", handleKeydown);

  syncHud();
  renderAll(performance.now());

  return { open, close, startNewGame, triggerHold };
}
