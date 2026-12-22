export const BOARD_COLS = 10;
export const BOARD_ROWS = 20;
export const RECORD_STORAGE_KEY = "drama_cloud_tetris_records_v1";
export const DOUBLE_SPACE_WINDOW_MS = 360;

export const JEWEL_COLORS = {
  1: { name: "ruby", main: "#ef4444", light: "#fca5a5", dark: "#991b1b", glow: "rgba(239,68,68,0.5)" },
  2: { name: "amber", main: "#f59e0b", light: "#fde68a", dark: "#92400e", glow: "rgba(245,158,11,0.5)" },
  3: { name: "emerald", main: "#10b981", light: "#6ee7b7", dark: "#065f46", glow: "rgba(16,185,129,0.5)" },
  4: { name: "sky", main: "#38bdf8", light: "#bae6fd", dark: "#075985", glow: "rgba(56,189,248,0.5)" },
  5: { name: "violet", main: "#a855f7", light: "#e9d5ff", dark: "#581c87", glow: "rgba(168,85,247,0.5)" }
};

export const PIECE_DEFS = {
  I: {
    offsets: [[0, 0], [1, 0], [2, 0], [3, 0]],
    pattern: [0, 0, 1, 1],
    pivot: [1.5, 0.5]
  },
  O: {
    offsets: [[0, 0], [1, 0], [0, 1], [1, 1]],
    pattern: [0, 1, 1, 0], // checkerboard so spinning O swaps jewel alignment
    pivot: [0.5, 0.5]
  },
  T: {
    offsets: [[1, 0], [0, 1], [1, 1], [2, 1]],
    pattern: [0, 0, 1, 1],
    pivot: [1, 1]
  },
  S: {
    offsets: [[1, 0], [2, 0], [0, 1], [1, 1]],
    pattern: [0, 1, 0, 1],
    pivot: [1, 1]
  },
  Z: {
    offsets: [[0, 0], [1, 0], [1, 1], [2, 1]],
    pattern: [0, 1, 1, 0],
    pivot: [1, 1]
  },
  J: {
    offsets: [[0, 0], [0, 1], [1, 1], [2, 1]],
    pattern: [0, 0, 1, 1],
    pivot: [1, 1]
  },
  L: {
    offsets: [[2, 0], [0, 1], [1, 1], [2, 1]],
    pattern: [0, 1, 1, 0],
    pivot: [1, 1]
  }
};

export const PIECE_TYPES = Object.keys(PIECE_DEFS);
const COLOR_IDS = [1, 2, 3, 4, 5];

export function createEmptyBoard(rows = BOARD_ROWS, cols = BOARD_COLS) {
  return Array.from({ length: rows }, () => Array(cols).fill(0));
}

function pickTwoDistinctColors(colorA, colorB) {
  const validA = COLOR_IDS.includes(colorA) ? colorA : COLOR_IDS[Math.floor(Math.random() * COLOR_IDS.length)];
  let validB = COLOR_IDS.includes(colorB) && colorB !== validA ? colorB : null;
  if (validB === null) {
    const rest = COLOR_IDS.filter((c) => c !== validA);
    validB = rest[Math.floor(Math.random() * rest.length)];
  }
  return [validA, validB];
}

export function generatePiece(type, colorA, colorB) {
  const chosenType = PIECE_DEFS[type] ? type : PIECE_TYPES[Math.floor(Math.random() * PIECE_TYPES.length)];
  const def = PIECE_DEFS[chosenType];
  const [cA, cB] = pickTwoDistinctColors(colorA, colorB);
  const maxX = Math.max(...def.offsets.map((o) => o[0]));
  const width = maxX + 1;

  return {
    type: chosenType,
    x: Math.floor((BOARD_COLS - width) / 2),
    y: 0,
    cells: def.offsets.map(([dx, dy], idx) => ({
      dx,
      dy,
      color: def.pattern[idx] === 0 ? cA : cB
    }))
  };
}

export function rotatePieceCells(piece) {
  if (!piece) return piece;
  if (piece.type === "O") {
    // Rotate jewel colors clockwise on the 2x2 O square: (0,0)->(1,0)->(1,1)->(0,1)->(0,0)
    const colorByPos = new Map();
    for (const c of piece.cells) {
      colorByPos.set(`${c.dx},${c.dy}`, c.color);
    }
    const nextMap = {
      "0,0": colorByPos.get("0,1"),
      "1,0": colorByPos.get("0,0"),
      "1,1": colorByPos.get("1,0"),
      "0,1": colorByPos.get("1,1")
    };
    return {
      ...piece,
      cells: piece.cells.map((c) => ({
        ...c,
        color: nextMap[`${c.dx},${c.dy}`] ?? c.color
      }))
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

export function findMatch3Cells(board) {
  const rows = board.length;
  const cols = board[0]?.length || BOARD_COLS;
  const hitSet = new Set();
  let groups = 0;

  // Horizontal runs
  for (let r = 0; r < rows; r++) {
    let c = 0;
    while (c < cols) {
      const color = board[r][c];
      if (!color) {
        c++;
        continue;
      }
      let end = c + 1;
      while (end < cols && board[r][end] === color) end++;
      if (end - c >= 3) {
        groups++;
        for (let k = c; k < end; k++) hitSet.add(`${r},${k}`);
      }
      c = end;
    }
  }

  // Vertical runs
  for (let c = 0; c < cols; c++) {
    let r = 0;
    while (r < rows) {
      const color = board[r][c];
      if (!color) {
        r++;
        continue;
      }
      let end = r + 1;
      while (end < rows && board[end][c] === color) end++;
      if (end - r >= 3) {
        groups++;
        for (let k = r; k < end; k++) hitSet.add(`${k},${c}`);
      }
      r = end;
    }
  }

  const cells = Array.from(hitSet).map((key) => {
    const [r, c] = key.split(",").map(Number);
    return [r, c];
  });
  return { cells, groups };
}

export function calcStepScore({ rowsCleared = 0, matchCellsCount = 0, level = 1, chainStep = 1 } = {}) {
  let rowPts = 0;
  if (rowsCleared === 1) rowPts = 100;
  else if (rowsCleared === 2) rowPts = 350;
  else if (rowsCleared === 3) rowPts = 900;
  else if (rowsCleared === 4) rowPts = 2000;
  else if (rowsCleared >= 5) rowPts = 2000 + (rowsCleared - 4) * 900;

  const matchPts =
    matchCellsCount >= 3 ? matchCellsCount * 35 + Math.max(0, matchCellsCount - 3) * 25 : 0;
  const synergy = rowsCleared > 0 && matchCellsCount >= 3 ? 150 : 0;
  const mult = 1 + (Math.max(1, chainStep) - 1) * 0.5;
  return Math.round((rowPts + matchPts + synergy) * Math.max(1, level) * mult);
}

export function applyColumnGravity(board) {
  const rows = board.length;
  const cols = board[0]?.length || BOARD_COLS;
  const next = createEmptyBoard(rows, cols);
  for (let c = 0; c < cols; c++) {
    let writeRow = rows - 1;
    for (let r = rows - 1; r >= 0; r--) {
      if (board[r][c] > 0) {
        next[writeRow][c] = board[r][c];
        writeRow--;
      }
    }
  }
  return next;
}

export function resolveBoardStep(board, level = 1, chainStep = 1) {
  const fullRows = findFullRows(board);
  const matchRes = findMatch3Cells(board);

  const unionMap = new Map();
  for (const r of fullRows) {
    for (let c = 0; c < board[r].length; c++) {
      unionMap.set(`${r},${c}`, [r, c]);
    }
  }
  for (const [r, c] of matchRes.cells) {
    unionMap.set(`${r},${c}`, [r, c]);
  }

  const clearedCells = Array.from(unionMap.values());
  if (clearedCells.length === 0) {
    return {
      cleared: false,
      rowsCleared: 0,
      fullRows: [],
      matchCellsCount: 0,
      matchGroups: 0,
      points: 0,
      clearedCells: [],
      nextBoard: board
    };
  }

  const points = calcStepScore({
    rowsCleared: fullRows.length,
    matchCellsCount: matchRes.cells.length,
    level,
    chainStep
  });

  const clearedBoard = board.map((row) => row.slice());
  for (const [r, c] of clearedCells) {
    clearedBoard[r][c] = 0;
  }
  const nextBoard = applyColumnGravity(clearedBoard);

  return {
    cleared: true,
    rowsCleared: fullRows.length,
    fullRows,
    matchCellsCount: matchRes.cells.length,
    matchGroups: matchRes.groups,
    points,
    clearedCells,
    nextBoard
  };
}

/* ---------------- Persistent High-Score Storage ---------------- */
export function loadTetrisRecord() {
  const def = { bestScore: 0, bestLines: 0, bestCombo: 0, gamesPlayed: 0 };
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

/* ---------------- Lightweight WebAudio Synth Feedback ---------------- */
function playSfx(type, enabled) {
  if (!enabled || typeof window === "undefined") return;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  try {
    if (!playSfx._ctx) playSfx._ctx = new AudioCtx();
    const ctx = playSfx._ctx;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === "move") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(240, now);
      gain.gain.setValueAtTime(0.03, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      osc.start(now);
      osc.stop(now + 0.05);
    } else if (type === "rotate") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(380, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.06);
      gain.gain.setValueAtTime(0.04, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.start(now);
      osc.stop(now + 0.075);
    } else if (type === "arm") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(520, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now);
      osc.stop(now + 0.095);
    } else if (type === "drop") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(210, now);
      osc.frequency.exponentialRampToValueAtTime(75, now + 0.11);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now);
      osc.stop(now + 0.13);
    } else if (type === "clear") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(880, now + 0.16);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.start(now);
      osc.stop(now + 0.23);
    } else if (type === "gameover") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(260, now);
      osc.frequency.exponentialRampToValueAtTime(95, now + 0.35);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.start(now);
      osc.stop(now + 0.4);
    }
  } catch {
    // Ignore audio errors
  }
}

/* ---------------- Interactive Modal + Canvas Controller ---------------- */
export function createTetrisModalController(dom, hooks = {}) {
  const {
    btnOpen,
    modal,
    btnClose,
    canvas,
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
    elNewRecordBadge
  } = dom;

  if (!modal || !canvas) return null;

  const ctx = canvas.getContext("2d");
  const nextCtx = nextCanvas ? nextCanvas.getContext("2d") : null;
  const CELL = 30;

  let record = loadTetrisRecord();
  let board = createEmptyBoard();
  let active = null;
  let nextPiece = null;
  let bag = [];

  let status = "idle"; // "idle" | "playing" | "paused" | "clearing" | "gameover"
  let score = 0;
  let lines = 0;
  let level = 1;
  let combo = 0;
  let maxComboThisGame = 0;
  let beatBestThisGame = false;

  let dropAccum = 0;
  let lastFrameTs = 0;
  let rafId = null;

  let spaceArmedUntil = 0;
  let flashCells = [];
  let flashTimer = 0;
  let pendingNextBoard = null;
  let pendingChainStep = 1;
  let popups = [];

  function drawBagNextType() {
    if (bag.length === 0) {
      bag = PIECE_TYPES.slice();
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    return bag.pop();
  }

  function spawnNextPiece() {
    active = nextPiece || generatePiece(drawBagNextType());
    nextPiece = generatePiece(drawBagNextType());
    spaceArmedUntil = 0;
    updateSpaceHint(0);
    if (!canPlacePiece(board, active, 0, 0)) {
      finishGame();
    }
  }

  function getDropIntervalMs() {
    return Math.max(110, 760 - (level - 1) * 60);
  }

  function syncHud() {
    if (elScore) elScore.textContent = String(score);
    if (elLines) elLines.textContent = String(lines);
    if (elLevel) elLevel.textContent = String(level);
    if (elCombo) elCombo.textContent = combo > 1 ? `x${(1 + (combo - 1) * 0.5).toFixed(1)}` : "x1.0";
    if (elBestScore) elBestScore.textContent = String(record.bestScore);
    if (elBestLines) elBestLines.textContent = String(record.bestLines);
    if (elBestCombo) elBestCombo.textContent = record.bestCombo > 0 ? `${record.bestCombo}连` : "0连";
    if (elNewRecordBadge) {
      elNewRecordBadge.style.display = beatBestThisGame ? "inline-flex" : "none";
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

  function addPopup(text, yRow, color = "#fde68a") {
    popups.push({
      text,
      x: canvas.width / 2,
      y: Math.max(46, Math.min(canvas.height - 40, yRow * CELL)),
      color,
      life: 1.0
    });
  }

  function soundOn() {
    return chkSound ? Boolean(chkSound.checked) : true;
  }

  function startNewGame() {
    board = createEmptyBoard();
    bag = [];
    nextPiece = generatePiece(drawBagNextType());
    score = 0;
    lines = 0;
    level = 1;
    combo = 0;
    maxComboThisGame = 0;
    beatBestThisGame = false;
    dropAccum = 0;
    flashCells = [];
    flashTimer = 0;
    pendingNextBoard = null;
    pendingChainStep = 1;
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
      beatBestThisGame ? "🏆 打破最高纪录！" : "游戏结束",
      `本局得分：<b>${score}</b> 分 · 消除 <b>${lines}</b> 行 · 最高 <b>${maxComboThisGame}</b> 连<br />按「再来一局」或点击下方按钮重开`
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

  function lockActivePiece() {
    if (!active) return;
    for (const c of active.cells) {
      const x = active.x + c.dx;
      const y = active.y + c.dy;
      if (y >= 0 && y < BOARD_ROWS && x >= 0 && x < BOARD_COLS) {
        board[y][x] = c.color;
      }
    }
    active = null;
    spaceArmedUntil = 0;
    updateSpaceHint(0);
    beginResolveCascade(1);
  }

  function beginResolveCascade(chainStep) {
    const res = resolveBoardStep(board, level, chainStep);
    if (!res.cleared) {
      combo = chainStep > 1 ? combo : 0;
      status = "playing";
      spawnNextPiece();
      syncHud();
      return;
    }

    combo = chainStep;
    if (combo > maxComboThisGame) maxComboThisGame = combo;
    score += res.points;
    lines += res.rowsCleared;
    const nextLevel = Math.max(1, 1 + Math.floor(Math.max(lines / 10, score / 2000)));
    level = nextLevel;

    const avgRow =
      res.clearedCells.reduce((acc, [r]) => acc + r, 0) / Math.max(1, res.clearedCells.length);

    let labelParts = [];
    if (res.rowsCleared === 1) labelParts.push("单消");
    else if (res.rowsCleared === 2) labelParts.push("双消!!");
    else if (res.rowsCleared === 3) labelParts.push("三消!!!");
    else if (res.rowsCleared >= 4) labelParts.push(`${res.rowsCleared}连满行爆消!`);
    if (res.matchCellsCount >= 3) labelParts.push(`消消乐${res.matchCellsCount}珠`);
    if (chainStep > 1) labelParts.push(`${chainStep}连连锁`);

    addPopup(
      `${labelParts.join(" · ")} +${res.points}`,
      avgRow,
      res.rowsCleared >= 3 || chainStep >= 2 ? "#fbbf24" : "#6ee7b7"
    );

    playSfx("clear", soundOn());
    flashCells = res.clearedCells;
    flashTimer = 240;
    pendingNextBoard = res.nextBoard;
    pendingChainStep = chainStep + 1;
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

  function drawJewelCell(targetCtx, px, py, size, colorId, alpha = 1, flash = false) {
    const col = JEWEL_COLORS[colorId] || JEWEL_COLORS[1];
    const r = Math.max(4, Math.floor(size * 0.2));
    const pad = 1.5;
    const x = px + pad;
    const y = py + pad;
    const w = size - pad * 2;
    const h = size - pad * 2;

    targetCtx.save();
    targetCtx.globalAlpha = alpha;

    targetCtx.beginPath();
    targetCtx.roundRect(x, y, w, h, r);
    if (flash) {
      targetCtx.fillStyle = "#fef9c3";
      targetCtx.shadowColor = "#fde047";
      targetCtx.shadowBlur = 14;
      targetCtx.fill();
      targetCtx.restore();
      return;
    }

    const grad = targetCtx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, col.light);
    grad.addColorStop(0.28, col.main);
    grad.addColorStop(1, col.dark);
    targetCtx.fillStyle = grad;
    targetCtx.fill();

    // Inner specular bevel
    targetCtx.beginPath();
    targetCtx.roundRect(x + 3, y + 3, w - 6, h * 0.36, Math.max(2, r - 2));
    targetCtx.fillStyle = "rgba(255,255,255,0.34)";
    targetCtx.fill();

    // Outer subtle rim
    targetCtx.beginPath();
    targetCtx.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r);
    targetCtx.strokeStyle = "rgba(255,255,255,0.22)";
    targetCtx.lineWidth = 1;
    targetCtx.stroke();
    targetCtx.restore();
  }

  function renderNext() {
    if (!nextCtx || !nextCanvas) return;
    nextCtx.clearRect(0, 0, nextCanvas.width, nextCanvas.height);
    if (!nextPiece) return;
    const size = 22;
    const maxDx = Math.max(...nextPiece.cells.map((c) => c.dx));
    const maxDy = Math.max(...nextPiece.cells.map((c) => c.dy));
    const pw = (maxDx + 1) * size;
    const ph = (maxDy + 1) * size;
    const ox = (nextCanvas.width - pw) / 2;
    const oy = (nextCanvas.height - ph) / 2;
    for (const c of nextPiece.cells) {
      drawJewelCell(nextCtx, ox + c.dx * size, oy + c.dy * size, size, c.color);
    }
  }

  function renderAll(nowTs) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Subtle dark board background + grid
    ctx.fillStyle = "#0b101b";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = "rgba(148,163,184,0.10)";
    ctx.lineWidth = 1;
    for (let c = 1; c < BOARD_COLS; c++) {
      ctx.beginPath();
      ctx.moveTo(c * CELL + 0.5, 0);
      ctx.lineTo(c * CELL + 0.5, canvas.height);
      ctx.stroke();
    }
    for (let r = 1; r < BOARD_ROWS; r++) {
      ctx.beginPath();
      ctx.moveTo(0, r * CELL + 0.5);
      ctx.lineTo(canvas.width, r * CELL + 0.5);
      ctx.stroke();
    }

    const flashSet = new Set(flashCells.map(([r, c]) => `${r},${c}`));
    for (let r = 0; r < BOARD_ROWS; r++) {
      for (let c = 0; c < BOARD_COLS; c++) {
        const val = board[r][c];
        if (val > 0) {
          drawJewelCell(ctx, c * CELL, r * CELL, CELL, val, 1, flashSet.has(`${r},${c}`));
        }
      }
    }

    if (active && (status === "playing" || status === "paused")) {
      const ghostY = getGhostY();
      const armed = nowTs < spaceArmedUntil;
      for (const c of active.cells) {
        const gx = (active.x + c.dx) * CELL;
        const gy = (ghostY + c.dy) * CELL;
        if (ghostY + c.dy >= 0) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(gx + 2, gy + 2, CELL - 4, CELL - 4, 6);
          ctx.strokeStyle = armed ? "#fde047" : (JEWEL_COLORS[c.color]?.main || "#94a3b8");
          ctx.lineWidth = armed ? 2.5 : 1.5;
          ctx.globalAlpha = armed ? 0.95 : 0.42;
          ctx.setLineDash(armed ? [] : [4, 3]);
          ctx.stroke();
          ctx.restore();
        }
      }

      for (const c of active.cells) {
        if (active.y + c.dy >= 0) {
          drawJewelCell(ctx, (active.x + c.dx) * CELL, (active.y + c.dy) * CELL, CELL, c.color);
        }
      }
    }

    // Floating score/combo popups
    for (const p of popups) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
      ctx.font = '800 15px "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = "center";
      ctx.fillStyle = "rgba(0,0,0,0.85)";
      ctx.fillText(p.text, p.x + 1, p.y + 1);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }

    renderNext();
  }

  function loop(ts) {
    if (!modal.classList.contains("show")) {
      rafId = null;
      return;
    }
    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(100, ts - lastFrameTs);
    lastFrameTs = ts;

    updateSpaceHint(ts);

    // Update popups
    for (let i = popups.length - 1; i >= 0; i--) {
      popups[i].y -= dt * 0.04;
      popups[i].life -= dt / 950;
      if (popups[i].life <= 0) popups.splice(i, 1);
    }

    if (status === "clearing") {
      flashTimer -= dt;
      if (flashTimer <= 0) {
        board = pendingNextBoard || board;
        flashCells = [];
        pendingNextBoard = null;
        beginResolveCascade(pendingChainStep);
      }
    } else if (status === "playing" && active) {
      dropAccum += dt;
      const interval = getDropIntervalMs();
      if (dropAccum >= interval) {
        dropAccum %= interval;
        if (canPlacePiece(board, active, 0, 1)) {
          active.y++;
        } else {
          lockActivePiece();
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
        playSfx("move", soundOn());
      }
    } else if (k === "ArrowRight" || k === "d" || k === "D") {
      e.preventDefault();
      if (canPlacePiece(board, active, 1, 0)) {
        active.x++;
        playSfx("move", soundOn());
      }
    } else if (k === "ArrowDown" || k === "s" || k === "S") {
      e.preventDefault();
      if (canPlacePiece(board, active, 0, 1)) {
        active.y++;
        score += 1;
        dropAccum = 0;
        checkAndSaveRecord(false);
      } else {
        lockActivePiece();
      }
    } else if (k === "ArrowUp" || k === "w" || k === "W") {
      e.preventDefault();
      const rot = rotatePieceCells(active);
      for (const kick of [0, -1, 1, -2, 2]) {
        if (canPlacePiece(board, rot, kick, 0)) {
          active = { ...rot, x: rot.x + kick };
          playSfx("rotate", soundOn());
          break;
        }
      }
    } else if (k === " ") {
      e.preventDefault();
      if (e.repeat) return; // Ignore holding Space to guarantee deliberate double-tap!
      const now = performance.now();
      if (now < spaceArmedUntil) {
        // Confirmed double-space -> Hard Drop!
        spaceArmedUntil = 0;
        updateSpaceHint(0);
        const ghostY = getGhostY();
        const dist = Math.max(0, ghostY - active.y);
        active.y = ghostY;
        score += dist * 2;
        playSfx("drop", soundOn());
        checkAndSaveRecord(false);
        lockActivePiece();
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
        "消消俄罗斯方块",
        "满行消除 + 同色横/竖 ≥3 连珠消消乐<br /><b>双击空格</b> 确认瞬落 · 自动保存最高分"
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
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  if (btnStartPause) btnStartPause.addEventListener("click", togglePause);
  if (btnRestart) btnRestart.addEventListener("click", startNewGame);
  window.addEventListener("keydown", handleKeydown);

  syncHud();
  renderAll(performance.now());

  return { open, close, startNewGame };
}
