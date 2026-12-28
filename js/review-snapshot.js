const IDB_NAME = "drama_cloud_snapshots_db";
const IDB_STORE = "snapshots";
const memFallback = new Map();
let dbPromise = null;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function openSnapshotDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function saveSnapshotDataUrl(id, dataUrl) {
  if (!id || !dataUrl) return false;
  memFallback.set(id, dataUrl);
  const db = await openSnapshotDb();
  if (!db) return true;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).put(dataUrl, id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(true);
    } catch {
      resolve(true);
    }
  });
}

export async function loadSnapshotDataUrl(id) {
  if (!id) return "";
  if (memFallback.has(id)) return memFallback.get(id) || "";
  const db = await openSnapshotDb();
  if (!db) return "";
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).get(id);
      req.onsuccess = () => {
        const val = typeof req.result === "string" ? req.result : "";
        if (val) memFallback.set(id, val);
        resolve(val);
      };
      req.onerror = () => resolve("");
    } catch {
      resolve("");
    }
  });
}

export async function deleteSnapshotDataUrl(id) {
  if (!id) return;
  memFallback.delete(id);
  const db = await openSnapshotDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function captureVideoFrameDataUrl(videoEl, { maxWidth = 960, quality = 0.86 } = {}) {
  try {
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      return "";
    }
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const scale = vw > maxWidth ? maxWidth / vw : 1;
    const cw = Math.max(1, Math.round(vw * scale));
    const ch = Math.max(1, Math.round(vh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(videoEl, 0, 0, cw, ch);
    return canvas.toDataURL("image/jpeg", quality);
  } catch {
    return "";
  }
}

export function buildReviewPdfTitle({ dramaName = "未命名", reviewer = "", generator = "" } = {}) {
  const parts = [];
  const gen = String(generator || "").trim();
  const dn = String(dramaName || "未命名").trim() || "未命名";
  const rev = String(reviewer || "").trim();
  if (gen) parts.push(gen);
  parts.push(dn);
  if (rev) parts.push(rev);
  return `${parts.join("-")}-修改意见`;
}

export function buildReviewPdfHtml({
  dramaName = "未命名",
  reviewer = "",
  generator = "",
  modeLabel = "修改意见与重做清单",
  items = []
} = {}) {
  const docTitle = buildReviewPdfTitle({ dramaName, reviewer, generator });
  const nowStr = new Date().toLocaleString("zh-CN", { hour12: false });

  const grouped = new Map();
  for (const it of items) {
    const epName = String(it?.episodeName || "未分集");
    if (!grouped.has(epName)) grouped.set(epName, []);
    grouped.get(epName).push(it);
  }

  let sectionsHtml = "";
  for (const [epName, epItems] of grouped.entries()) {
    const cardsHtml = epItems
      .map((it, idx) => {
        const badgeCls = it.kind === "redo" ? "badge-redo" : "badge-note";
        const badgeText = it.kind === "redo" ? "重做" : "批注";
        const imgHtml = it.imageDataUrl
          ? `<div class="shot-wrap"><img src="${escapeHtml(it.imageDataUrl)}" alt="截图" /></div>`
          : "";
        const tagsHtml = it.tags ? `<span class="tag-pill">${escapeHtml(it.tags)}</span>` : "";
        return `
          <div class="item-card">
            <div class="item-meta">
              <div class="item-head">
                <span class="badge ${badgeCls}">${badgeText}</span>
                <span class="item-num">#${idx + 1}</span>
                <span class="item-time">${escapeHtml(it.timeLabel || "")}</span>
                ${it.clipName ? `<span class="item-clip">${escapeHtml(it.clipName)}</span>` : ""}
              </div>
              ${tagsHtml ? `<div class="item-tags">${tagsHtml}</div>` : ""}
              <div class="item-text">${escapeHtml(it.text || "（无文字说明）")}</div>
            </div>
            ${imgHtml}
          </div>`;
      })
      .join("\n");

    sectionsHtml += `
      <section class="ep-section">
        <h2>${escapeHtml(epName)} <span class="ep-cnt">(${epItems.length} 条)</span></h2>
        ${cardsHtml}
      </section>`;
  }

  if (!sectionsHtml) {
    sectionsHtml = `<div class="empty">暂无可导出的批注或重做记录。</div>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(docTitle)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
      color: #1f2937;
      background: #fff;
      font-size: 12px;
      line-height: 1.5;
    }
    .header {
      border-bottom: 2px solid #0f766e;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .header h1 { margin: 0 0 6px; font-size: 18px; color: #0f172a; }
    .meta-row { display: flex; flex-wrap: wrap; gap: 14px; font-size: 11.5px; color: #475569; }
    .meta-row b { color: #0f172a; }
    .ep-section { margin-bottom: 16px; }
    .ep-section h2 {
      font-size: 14px;
      margin: 12px 0 8px;
      padding: 4px 10px;
      background: #f1f5f9;
      border-left: 4px solid #0f766e;
      border-radius: 3px;
      break-after: avoid;
    }
    .ep-cnt { font-weight: 400; font-size: 12px; color: #64748b; }
    .item-card {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      padding: 9px 11px;
      margin-bottom: 8px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .item-meta { flex: 1; min-width: 0; }
    .item-head { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 4px; }
    .badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 10.5px;
      font-weight: 700;
      color: #fff;
    }
    .badge-note { background: #2563eb; }
    .badge-redo { background: #d97706; }
    .item-num { color: #64748b; font-weight: 700; }
    .item-time { font-family: Consolas, monospace; font-weight: 700; color: #0f766e; }
    .item-clip { color: #475569; font-size: 11px; }
    .item-tags { margin: 3px 0 4px; }
    .tag-pill {
      display: inline-block;
      background: #fef3c7;
      color: #92400e;
      border: 1px solid #fcd34d;
      border-radius: 4px;
      padding: 1px 6px;
      font-size: 10.5px;
      font-weight: 600;
    }
    .item-text { white-space: pre-wrap; word-break: break-word; color: #111827; font-size: 12px; }
    .shot-wrap { width: 170px; flex-shrink: 0; }
    .shot-wrap img {
      display: block;
      width: 100%;
      max-height: 240px;
      object-fit: contain;
      border-radius: 4px;
      border: 1px solid #cbd5e1;
      background: #0f172a;
    }
    .empty { padding: 30px; text-align: center; color: #64748b; }
    .print-tip {
      margin-bottom: 12px;
      padding: 8px 10px;
      background: #ecfeff;
      border: 1px solid #a5f3fc;
      border-radius: 6px;
      font-size: 11.5px;
      color: #155e75;
    }
    @media print {
      .print-tip { display: none; }
    }
  </style>
</head>
<body>
  <div class="print-tip">💡 提示：在打印窗口中将「目标打印机」选为 <b>另存为 PDF</b>，文件名已自动填好，直接保存即可发送。</div>
  <div class="header">
    <h1>🎬 ${escapeHtml(dramaName)} · ${escapeHtml(modeLabel)}</h1>
    <div class="meta-row">
      <span><b>共 ${items.length} 条</b></span>
      ${generator ? `<span>生成师：<b>${escapeHtml(generator)}</b></span>` : ""}
      ${reviewer ? `<span>审片人：<b>${escapeHtml(reviewer)}</b></span>` : ""}
      <span>导出时间：${escapeHtml(nowStr)}</span>
    </div>
  </div>
  ${sectionsHtml}
</body>
</html>`;
}

export function openIllustratedPdfExport(options) {
  const html = buildReviewPdfHtml(options);
  const win = window.open("", "_blank", "width=980,height=760");
  if (!win) {
    return { ok: false, error: "浏览器拦截了弹出窗口，请允许本网页弹出窗口后重试" };
  }
  win.document.open();
  win.document.write(html);
  win.document.close();

  const triggerPrint = () => {
    try {
      win.focus();
      win.print();
    } catch {
      // Ignore print cancel errors
    }
  };

  const imgs = Array.from(win.document.images || []);
  if (imgs.length === 0) {
    setTimeout(triggerPrint, 250);
  } else {
    let remaining = imgs.length;
    const done = () => {
      remaining--;
      if (remaining <= 0) setTimeout(triggerPrint, 180);
    };
    imgs.forEach((img) => {
      if (img.complete) done();
      else {
        img.addEventListener("load", done, { once: true });
        img.addEventListener("error", done, { once: true });
      }
    });
    setTimeout(triggerPrint, 2500);
  }
  return { ok: true };
}

export function createAnnotatorController({
  modal,
  canvas,
  btnRect,
  btnArrow,
  btnText,
  colorBtns,
  btnUndo,
  btnClear,
  btnSave,
  btnClose
}) {
  if (!modal || !canvas) return { open: () => {} };
  const ctx = canvas.getContext("2d");
  let baseImg = null;
  let shapes = [];
  let tool = "rect";
  let color = "#ff3b30";
  let drawing = false;
  let startX = 0;
  let startY = 0;
  let previewShape = null;
  let onSaveCb = null;

  function drawArrow(c, x1, y1, x2, y2, col, lw) {
    const headLen = Math.max(12, lw * 4);
    const angle = Math.atan2(y2 - y1, x2 - x1);
    c.save();
    c.strokeStyle = col;
    c.fillStyle = col;
    c.lineWidth = lw;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    c.beginPath();
    c.moveTo(x2, y2);
    c.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
    c.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
    c.closePath();
    c.fill();
    c.restore();
  }

  function renderShape(c, s) {
    const lw = Math.max(3, Math.round(canvas.width / 180));
    if (s.type === "rect") {
      c.save();
      c.strokeStyle = s.color;
      c.lineWidth = lw;
      c.strokeRect(s.x, s.y, s.w, s.h);
      c.restore();
    } else if (s.type === "arrow") {
      drawArrow(c, s.x1, s.y1, s.x2, s.y2, s.color, lw);
    } else if (s.type === "text" && s.text) {
      const fontSize = Math.max(16, Math.round(canvas.width / 26));
      c.save();
      c.font = `700 ${fontSize}px "Microsoft YaHei UI", "PingFang SC", sans-serif`;
      const metrics = c.measureText(s.text);
      const padX = 7;
      const padY = 4;
      const tw = metrics.width + padX * 2;
      const th = fontSize + padY * 2;
      const bx = Math.min(Math.max(2, s.x), Math.max(2, canvas.width - tw - 2));
      const by = Math.min(Math.max(2, s.y - th / 2), Math.max(2, canvas.height - th - 2));
      c.fillStyle = "rgba(0,0,0,0.72)";
      c.fillRect(bx, by, tw, th);
      c.strokeStyle = s.color;
      c.lineWidth = 2;
      c.strokeRect(bx, by, tw, th);
      c.fillStyle = s.color;
      c.textBaseline = "middle";
      c.fillText(s.text, bx + padX, by + th / 2);
      c.restore();
    }
  }

  function redraw() {
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (baseImg) ctx.drawImage(baseImg, 0, 0, canvas.width, canvas.height);
    for (const s of shapes) renderShape(ctx, s);
    if (previewShape) renderShape(ctx, previewShape);
  }

  function setTool(next) {
    tool = next;
    [
      [btnRect, "rect"],
      [btnArrow, "arrow"],
      [btnText, "text"]
    ].forEach(([el, k]) => {
      if (el) el.classList.toggle("btn-active", k === next);
    });
  }

  function getCanvasPos(e) {
    const r = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, r.width);
    const scaleY = canvas.height / Math.max(1, r.height);
    return {
      x: (e.clientX - r.left) * scaleX,
      y: (e.clientY - r.top) * scaleY
    };
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!baseImg) return;
    const p = getCanvasPos(e);
    if (tool === "text") {
      const text = window.prompt("输入要标注在画面上的文字：");
      if (text && text.trim()) {
        shapes.push({ type: "text", x: p.x, y: p.y, text: text.trim(), color });
        redraw();
      }
      return;
    }
    drawing = true;
    startX = p.x;
    startY = p.y;
    previewShape = null;
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = getCanvasPos(e);
    if (tool === "rect") {
      previewShape = { type: "rect", x: startX, y: startY, w: p.x - startX, h: p.y - startY, color };
    } else if (tool === "arrow") {
      previewShape = { type: "arrow", x1: startX, y1: startY, x2: p.x, y2: p.y, color };
    }
    redraw();
  });

  canvas.addEventListener("pointerup", () => {
    if (!drawing) return;
    drawing = false;
    if (previewShape) {
      const validRect = previewShape.type === "rect" && (Math.abs(previewShape.w) >= 6 || Math.abs(previewShape.h) >= 6);
      const validArrow =
        previewShape.type === "arrow" &&
        Math.hypot(previewShape.x2 - previewShape.x1, previewShape.y2 - previewShape.y1) >= 10;
      if (validRect || validArrow) {
        shapes.push(previewShape);
      }
      previewShape = null;
      redraw();
    }
  });

  if (btnRect) btnRect.onclick = () => setTool("rect");
  if (btnArrow) btnArrow.onclick = () => setTool("arrow");
  if (btnText) btnText.onclick = () => setTool("text");
  if (colorBtns) {
    colorBtns.forEach((b) => {
      b.onclick = () => {
        color = b.dataset.color || "#ff3b30";
        colorBtns.forEach((x) => x.classList.toggle("active", x === b));
      };
    });
  }
  if (btnUndo) {
    btnUndo.onclick = () => {
      shapes.pop();
      redraw();
    };
  }
  if (btnClear) {
    btnClear.onclick = () => {
      shapes = [];
      redraw();
    };
  }
  if (btnClose) {
    btnClose.onclick = () => {
      modal.classList.remove("show");
      onSaveCb = null;
    };
  }
  if (btnSave) {
    btnSave.onclick = () => {
      if (!baseImg) return;
      redraw();
      const merged = canvas.toDataURL("image/jpeg", 0.88);
      const cb = onSaveCb;
      modal.classList.remove("show");
      onSaveCb = null;
      if (cb) cb(merged);
    };
  }
  modal.addEventListener("click", (e) => {
    if (e.target === modal) {
      modal.classList.remove("show");
      onSaveCb = null;
    }
  });

  function open(dataUrl, onSave) {
    if (!dataUrl) return;
    onSaveCb = onSave;
    shapes = [];
    previewShape = null;
    setTool("rect");
    const img = new Image();
    img.onload = () => {
      baseImg = img;
      canvas.width = img.naturalWidth || img.width || 720;
      canvas.height = img.naturalHeight || img.height || 1280;
      redraw();
      modal.classList.add("show");
    };
    img.src = dataUrl;
  }

  return { open };
}

/* ---------------- Persistent Clip Subtitle Cache (IndexedDB, version-independent) ---------------- */
const SUB_CACHE_IDB_NAME = "drama_cloud_subtitle_cache_db";
const SUB_CACHE_STORE = "clip_cues";
const subCacheMemFallback = new Map();
let subCacheDbPromise = null;

function openSubCacheDb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (subCacheDbPromise) return subCacheDbPromise;
  subCacheDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(SUB_CACHE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SUB_CACHE_STORE)) {
          db.createObjectStore(SUB_CACHE_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return subCacheDbPromise;
}

export function buildClipFileFingerprint(file) {
  if (!file || !file.name) return "";
  const size = Number(file.size) || 0;
  const lm = Number(file.lastModified) || 0;
  return `${file.name}::${size}::${lm}`;
}

export async function saveClipSubtitleCache(fingerprint, record) {
  if (!fingerprint || !record || typeof record !== "object") return false;
  const payload = {
    fingerprint: String(fingerprint),
    sourceLang: String(record.sourceLang || "auto"),
    targetLang: String(record.targetLang || "zh-CN"),
    model: String(record.model || ""),
    scriptKey: String(record.scriptKey || ""),
    durationSec: Number(record.durationSec) || 0,
    rawCues: Array.isArray(record.rawCues) ? record.rawCues : [],
    cues: Array.isArray(record.cues) ? record.cues : [],
    channel: String(record.channel || ""),
    savedAt: Number(record.savedAt) || Date.now()
  };
  subCacheMemFallback.set(fingerprint, payload);
  const db = await openSubCacheDb();
  if (!db) return true;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SUB_CACHE_STORE, "readwrite");
      tx.objectStore(SUB_CACHE_STORE).put(payload, fingerprint);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(true);
    } catch {
      resolve(true);
    }
  });
}

export async function loadClipSubtitleCache(fingerprint) {
  if (!fingerprint) return null;
  if (subCacheMemFallback.has(fingerprint)) return subCacheMemFallback.get(fingerprint) || null;
  const db = await openSubCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SUB_CACHE_STORE, "readonly");
      const req = tx.objectStore(SUB_CACHE_STORE).get(fingerprint);
      req.onsuccess = () => {
        const val = req.result && typeof req.result === "object" ? req.result : null;
        if (val) subCacheMemFallback.set(fingerprint, val);
        resolve(val);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteClipSubtitleCache(fingerprint) {
  if (!fingerprint) return;
  subCacheMemFallback.delete(fingerprint);
  const db = await openSubCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SUB_CACHE_STORE, "readwrite");
      tx.objectStore(SUB_CACHE_STORE).delete(fingerprint);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function selectReusableClipCache(cached, { targetLang = "", scriptKey = "" } = {}) {
  if (!cached || typeof cached !== "object") return { mode: "miss" };
  const cues = Array.isArray(cached.cues) ? cached.cues : [];
  const rawCues = Array.isArray(cached.rawCues) ? cached.rawCues : [];
  const normTarget = String(targetLang || "");
  const normScript = String(scriptKey || "");
  const sameTarget = String(cached.targetLang || "") === normTarget;
  const sameScript = String(cached.scriptKey || "") === normScript;

  if (sameTarget && sameScript && cues.length > 0) {
    return {
      mode: "exact",
      cues,
      rawCues,
      durationSec: Number(cached.durationSec) || 0,
      channel: String(cached.channel || ""),
      scriptKey: normScript
    };
  }
  if (rawCues.length > 0) {
    return {
      mode: "reuse_asr",
      rawCues,
      durationSec: Number(cached.durationSec) || 0
    };
  }
  return { mode: "miss" };
}
