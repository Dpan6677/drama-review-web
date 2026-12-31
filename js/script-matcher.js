const ABBR_DOT_HOLD = "\uE001";

/* ---------------- Episode Number Normalization ---------------- */
function chineseNumToInt(str) {
  const s = String(str || "").trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const map = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (s === "十") return 10;
  let total = 0;
  let current = 0;
  for (const ch of s) {
    if (ch === "百") {
      total += (current || 1) * 100;
      current = 0;
    } else if (ch === "十") {
      total += (current || 1) * 10;
      current = 0;
    } else if (ch in map) {
      current = map[ch];
    } else {
      return null;
    }
  }
  total += current;
  return total > 0 ? total : null;
}

export function extractEpisodeNumber(label) {
  let s = String(label || "").trim();
  if (!s) return null;

  // Strip common media/script file extensions
  s = s.replace(/\.(mp4|mov|mkv|webm|m4v|avi|flv|wmv|srt|vtt|docx|pdf|txt|md)$/i, "").trim();
  if (!s) return null;

  // Strip date tokens (e.g. 26.12.25, 2026-12-25, 2026/12/25, 20261225) so dates never masquerade as episode numbers
  const noDates = s
    .replace(
      /(?:^|[\s_\-【\[(])(?:20\d{2}|\d{2})[.\-/](?:0?[1-9]|1[0-2])[.\-/](?:0?[1-9]|[12]\d|3[01])(?=$|[\s_\-】\])])/g,
      " "
    )
    .replace(/(?:^|[\s_\-【\[(])20\d{6}(?=$|[\s_\-】\])])/g, " ")
    .trim();
  if (!noDates) return null;

  // 1. Explicit "第N集/话/回/幕/期"
  let m = noDates.match(/第\s*(\d{1,3})\s*[集话回幕期]/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 300) return n;
  }

  // 2. Chinese numeral "第十二集"
  m = noDates.match(/第\s*([零〇一二两三四五六七八九十百]{1,6})\s*[集话回幕期]/);
  if (m) return chineseNumToInt(m[1]);

  // 3. Bare "12集/话/回/幕" anywhere (e.g. "被司机绑架12集", "【12集】")
  m = noDates.match(/(?<!\d)0*(\d{1,3})\s*[集话回幕]/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 300) return n;
  }

  // 4. Season+Episode "S01E01", "剧名S1E05诊室"
  m = noDates.match(/(?<![A-Za-z])s\d{1,2}\s*e\s*0*(\d{1,3})(?!\d)/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 300) return n;
  }

  // 5. "EP01", "Episode 1", "Episodio 1", "Cap.05" (allow CJK directly adjacent, reject "step1"/"keep2")
  m = noDates.match(/(?<![A-Za-z])(?:ep|episode|episodio|cap[ií]tulo|cap)\s*[._\-#]?\s*0*(\d{1,3})(?!\d)/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 300) return n;
  }

  // 6. Short "E01", "剧名E01开场", "E1_01" (reject "scene1"/"take1"/"file1")
  m = noDates.match(/(?<![A-Za-z0-9])e\s*[._\-#]?\s*0*(\d{1,3})(?![0-9A-Za-z])/i);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 300) return n;
  }

  // 7. "第01", "第1_开场" (exclude "第1段/场/幕/秒/分/天/次/遍/版")
  m = noDates.match(/第\s*0*(\d{1,3})(?!\d|[段场幕秒分天次遍版])/);
  if (m) {
    const n = parseInt(m[1], 10);
    if (n >= 1 && n <= 300) return n;
  }

  // 8. Guard numbered production-stage folder names (e.g. "06成片", "03剪辑工程", "10封面")
  // so they never falsely match as episode numbers.
  if (
    /^\d{1,2}\s*[_\-.]?\s*(?:成片|正片|素材|视频|视频制作|剪辑|剪辑工程|封面|剧本|交付|交付清单|原始文件|分镜|提示词|定妆|角色|场景|道具|音频|配音|字幕|音效|其他|导出|备份|成剧|全集)(?:[\s_\-（(]|$)/i.test(
      noDates
    )
  ) {
    return null;
  }

  // 9. Strip trailing segment/duration/hash suffixes before bare number matching
  let stemForBare = noDates;
  let prevStem = "";
  while (stemForBare !== prevStem) {
    prevStem = stemForBare;
    stemForBare = stemForBare
      .replace(
        /[_\-\s]*(?:第\s*\d+\s*段|段\s*\d+|片段\s*\d+|clip\s*\d+|part\s*\d+|take\s*\d+|\d+\s*(?:秒|s|p|fps|k|mb|gb)|sht_[a-z0-9]+)$/gi,
        ""
      )
      .trim();
  }

  if (stemForBare) {
    // Leading bare number e.g. "01", "01诊室", "01-逃亡", "1.诊室", "1、开场" (skip "15秒", "30fps", "720p", "3段", "2026年")
    m = stemForBare.match(/^0*(\d{1,3})(?=$|[\s_\-.\u3001\u00B7\u4e00-\u9fff])/);
    if (m) {
      const rest = stemForBare.slice(m[0].length);
      if (!/^(?:段|秒|s|min|分|p|fps|年|月|日|%|k|mb|gb)\b/i.test(rest) && !/^[段秒分年月日]/.test(rest)) {
        const n = parseInt(m[1], 10);
        if (n >= 1 && n <= 300) return n;
      }
    }

    // Trailing bare number e.g. "Secuestrada_01", "被司机绑架01", "chofer-12"
    if (!/(?:p|fps|bit|mb|kb|s|秒|段|分|天)$/i.test(stemForBare)) {
      m = stemForBare.match(/(?:^|[\s_\-\u4e00-\u9fff])0*(\d{1,3})$/);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n >= 1 && n <= 300) return n;
      }
    }
  }

  return null;
}

/* ---------------- Pure Browser/Node DOCX & PDF Extractors ---------------- */
// Self-contained RFC 1951 raw DEFLATE decoder for older browsers / built-in WebViews lacking DecompressionStream("deflate-raw")
const _INFLATE_LEN_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
];
const _INFLATE_LEN_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
];
const _INFLATE_DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
];
const _INFLATE_DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13
];
const _INFLATE_CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function _buildHuffTable(lengths, count) {
  let maxLen = 0;
  for (let i = 0; i < count; i++) {
    if (lengths[i] > maxLen) maxLen = lengths[i];
  }
  if (maxLen === 0) return { maxLen: 0, tables: [] };

  const blCount = new Int32Array(maxLen + 1);
  for (let i = 0; i < count; i++) {
    const l = lengths[i];
    if (l > 0) blCount[l]++;
  }

  const nextCode = new Int32Array(maxLen + 1);
  let code = 0;
  for (let bits = 1; bits <= maxLen; bits++) {
    code = (code + blCount[bits - 1]) << 1;
    nextCode[bits] = code;
  }

  // Group symbols by bit-length in reverse-bit order or direct MSB lookup via flat array
  const size = 1 << maxLen;
  const table = new Int32Array(size); // packs (symbol << 5) | len, or -1
  table.fill(-1);

  for (let sym = 0; sym < count; sym++) {
    const len = lengths[sym];
    if (len === 0) continue;
    const c = nextCode[len]++;
    // Reverse bits so LSB-first stream reading can index directly
    let rev = 0;
    for (let b = 0; b < len; b++) {
      rev = (rev << 1) | ((c >> b) & 1);
    }
    const step = 1 << len;
    const entry = (sym << 5) | len;
    for (let idx = rev; idx < size; idx += step) {
      table[idx] = entry;
    }
  }
  return { maxLen, mask: size - 1, table };
}

export function inflateRawPureJs(src) {
  const bytes = src instanceof Uint8Array ? src : new Uint8Array(src);
  let bytePos = 0;
  let bitBuf = 0;
  let bitCnt = 0;

  let out = new Uint8Array(Math.max(4096, bytes.length * 3));
  let outLen = 0;

  const ensureOut = (need) => {
    if (outLen + need <= out.length) return;
    let nextCap = out.length * 2;
    while (nextCap < outLen + need) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(out.subarray(0, outLen));
    out = next;
  };

  const fillBits = (need) => {
    while (bitCnt < need) {
      if (bytePos >= bytes.length) break;
      bitBuf |= bytes[bytePos++] << bitCnt;
      bitCnt += 8;
    }
  };

  const readBits = (n) => {
    if (n === 0) return 0;
    fillBits(n);
    const val = bitBuf & ((1 << n) - 1);
    bitBuf >>>= n;
    bitCnt -= n;
    return val;
  };

  const decodeSym = (h) => {
    fillBits(h.maxLen);
    const entry = h.table[bitBuf & h.mask];
    if (entry < 0) throw new Error("DEFLATE Huffman 数据损坏");
    const len = entry & 31;
    if (len > bitCnt) throw new Error("DEFLATE 数据意外截断");
    bitBuf >>>= len;
    bitCnt -= len;
    return entry >>> 5;
  };

  let fixedLit = null;
  let fixedDist = null;
  const getFixedTables = () => {
    if (!fixedLit) {
      const litLens = new Uint8Array(288);
      litLens.fill(8, 0, 144);
      litLens.fill(9, 144, 256);
      litLens.fill(7, 256, 280);
      litLens.fill(8, 280, 288);
      fixedLit = _buildHuffTable(litLens, 288);
      const distLens = new Uint8Array(32);
      distLens.fill(5, 0, 32);
      fixedDist = _buildHuffTable(distLens, 32);
    }
    return { lit: fixedLit, dist: fixedDist };
  };

  let bfinal = 0;
  while (!bfinal) {
    bfinal = readBits(1);
    const btype = readBits(2);

    if (btype === 0) {
      // Stored (uncompressed) block
      bitBuf = 0;
      bitCnt = 0;
      if (bytePos + 4 > bytes.length) throw new Error("DEFLATE Stored 块越界");
      const len = bytes[bytePos] | (bytes[bytePos + 1] << 8);
      const nlen = bytes[bytePos + 2] | (bytes[bytePos + 3] << 8);
      bytePos += 4;
      if ((len ^ nlen) !== 0xffff) throw new Error("DEFLATE Stored 长度校验失败");
      if (bytePos + len > bytes.length) throw new Error("DEFLATE Stored 数据截断");
      ensureOut(len);
      out.set(bytes.subarray(bytePos, bytePos + len), outLen);
      outLen += len;
      bytePos += len;
      continue;
    }

    let litTable;
    let distTable;
    if (btype === 1) {
      const ft = getFixedTables();
      litTable = ft.lit;
      distTable = ft.dist;
    } else if (btype === 2) {
      const hlit = readBits(5) + 257;
      const hdist = readBits(5) + 1;
      const hclen = readBits(4) + 4;
      const clLens = new Uint8Array(19);
      for (let i = 0; i < hclen; i++) {
        clLens[_INFLATE_CL_ORDER[i]] = readBits(3);
      }
      const clTable = _buildHuffTable(clLens, 19);
      const allLens = new Uint8Array(hlit + hdist);
      let idx = 0;
      while (idx < hlit + hdist) {
        const sym = decodeSym(clTable);
        if (sym < 16) {
          allLens[idx++] = sym;
        } else if (sym === 16) {
          if (idx === 0) throw new Error("DEFLATE 重复码越界");
          const rep = readBits(2) + 3;
          const prev = allLens[idx - 1];
          for (let r = 0; r < rep && idx < hlit + hdist; r++) allLens[idx++] = prev;
        } else if (sym === 17) {
          const rep = readBits(3) + 3;
          for (let r = 0; r < rep && idx < hlit + hdist; r++) allLens[idx++] = 0;
        } else if (sym === 18) {
          const rep = readBits(7) + 11;
          for (let r = 0; r < rep && idx < hlit + hdist; r++) allLens[idx++] = 0;
        } else {
          throw new Error("DEFLATE 非法码长符号");
        }
      }
      litTable = _buildHuffTable(allLens.subarray(0, hlit), hlit);
      distTable = _buildHuffTable(allLens.subarray(hlit, hlit + hdist), hdist);
    } else {
      throw new Error("DEFLATE 无效块类型");
    }

    while (true) {
      const sym = decodeSym(litTable);
      if (sym < 256) {
        ensureOut(1);
        out[outLen++] = sym;
      } else if (sym === 256) {
        break;
      } else {
        const lIdx = sym - 257;
        if (lIdx >= _INFLATE_LEN_BASE.length) throw new Error("DEFLATE 非法长度码");
        const copyLen = _INFLATE_LEN_BASE[lIdx] + readBits(_INFLATE_LEN_EXTRA[lIdx]);
        const dSym = decodeSym(distTable);
        if (dSym >= _INFLATE_DIST_BASE.length) throw new Error("DEFLATE 非法距离码");
        const dist = _INFLATE_DIST_BASE[dSym] + readBits(_INFLATE_DIST_EXTRA[dSym]);
        if (dist > outLen) throw new Error("DEFLATE 距离越界");
        ensureOut(copyLen);
        for (let k = 0; k < copyLen; k++) {
          out[outLen] = out[outLen - dist];
          outLen++;
        }
      }
    }
  }

  return out.subarray(0, outLen);
}

async function inflateRawBytes(compressedUint8) {
  if (typeof DecompressionStream !== "undefined") {
    try {
      const stream = new Blob([compressedUint8])
        .stream()
        .pipeThrough(new DecompressionStream("deflate-raw"));
      const ab = await new Response(stream).arrayBuffer();
      return new Uint8Array(ab);
    } catch {
      // Fall back to pure-JS RFC 1951 inflate for older/embedded browsers
    }
  }
  return inflateRawPureJs(compressedUint8);
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

export async function extractTextFromDocxArrayBuffer(arrayBuffer) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);

  // Detect legacy Word .doc (OLE2 CFB) or mislabeled PDF before scanning ZIP directory
  if (
    bytes.length >= 8 &&
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  ) {
    throw new Error("检测到旧版 Word (.doc) 二进制格式，请用 Word 或 WPS 另存为 .docx 后再导入");
  }
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    throw new Error("该文件实际是 PDF 格式，请保持 .pdf 后缀导入");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate ZIP End of Central Directory (PK\x05\x06)
  let eocdPos = -1;
  const searchStart = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= searchStart; i--) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error("不是有效的 .docx 文件（未找到 ZIP 目录）");
  }

  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  const decoder = new TextDecoder("utf-8");

  let targetEntry = null;
  let fallbackEntry = null;

  let p = cdOffset;
  const cdEnd = Math.min(bytes.length, cdOffset + cdSize);
  while (p + 46 <= cdEnd) {
    if (
      bytes[p] !== 0x50 ||
      bytes[p + 1] !== 0x4b ||
      bytes[p + 2] !== 0x01 ||
      bytes[p + 3] !== 0x02
    ) {
      break;
    }
    const compMethod = view.getUint16(p + 10, true);
    const compSize = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOff = view.getUint32(p + 42, true);

    const rawName = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    const normName = rawName.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    if (normName === "word/document.xml") {
      targetEntry = { compMethod, compSize, localOff };
      break;
    }
    if (!fallbackEntry && /^word\/document\d*\.xml$/.test(normName)) {
      fallbackEntry = { compMethod, compSize, localOff };
    }

    p += 46 + nameLen + extraLen + commentLen;
  }

  const entry = targetEntry || fallbackEntry;
  if (!entry) {
    throw new Error(".docx 中未找到正文 word/document.xml");
  }

  const lNameLen = view.getUint16(entry.localOff + 26, true);
  const lExtraLen = view.getUint16(entry.localOff + 28, true);
  const dataStart = entry.localOff + 30 + lNameLen + lExtraLen;
  const compSlice = bytes.subarray(dataStart, dataStart + entry.compSize);
  const xmlBytes =
    entry.compMethod === 0
      ? compSlice
      : entry.compMethod === 8
        ? await inflateRawBytes(compSlice)
        : await inflateRawBytes(compSlice);
  const xml = decoder.decode(xmlBytes);

  const blocks = [];
  const extractParagraphText = (pInner) => {
    const inner = pInner
      .replace(/<w:tab\b[^>]*\/>/g, "\t")
      .replace(/<w:br\b[^>]*\/>/g, "\n")
      .replace(/<[^>]+>/g, "");
    return decodeXmlEntities(inner).trim();
  };
  // Walk Word tables (<w:tbl>) and top-level paragraphs (<w:p>) in exact document order
  const tokenRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let m;
  while ((m = tokenRe.exec(xml)) !== null) {
    const chunk = m[0];
    if (chunk.startsWith("<w:tbl")) {
      const trRe = /<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g;
      let trm;
      while ((trm = trRe.exec(chunk)) !== null) {
        const cells = [];
        const tcRe = /<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g;
        let tcm;
        while ((tcm = tcRe.exec(trm[0])) !== null) {
          const cellParas = [];
          const cpRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
          let cpm;
          while ((cpm = cpRe.exec(tcm[0])) !== null) {
            const txt = extractParagraphText(cpm[1]);
            if (txt) cellParas.push(txt);
          }
          cells.push(cellParas.join(" ").replace(/\s+/g, " ").trim());
        }
        const nonEmpty = cells.filter(Boolean);
        if (nonEmpty.length >= 2) {
          blocks.push(nonEmpty.join("\t"));
        } else if (nonEmpty.length === 1) {
          blocks.push(nonEmpty[0]);
        }
      }
    } else {
      const innerM = chunk.match(/^<w:p\b[^>]*>([\s\S]*?)<\/w:p>$/);
      if (innerM) {
        const decoded = extractParagraphText(innerM[1]);
        if (decoded) blocks.push(decoded);
      }
    }
  }
  return blocks.join("\n");
}

let _pdfjsLoadPromise = null;
async function _loadPdfjsLib() {
  if (_pdfjsLoadPromise) return _pdfjsLoadPromise;
  const cdns = [
    "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38",
    "https://unpkg.com/pdfjs-dist@4.10.38"
  ];
  _pdfjsLoadPromise = (async () => {
    let lastErr = null;
    for (const base of cdns) {
      try {
        const mod = await import(/* @vite-ignore */ `${base}/build/pdf.min.mjs`);
        if (mod && typeof mod.getDocument === "function") {
          return { pdfjsLib: mod, cdnBase: base };
        }
      } catch (err) {
        lastErr = err;
      }
    }
    _pdfjsLoadPromise = null;
    throw new Error(`无法加载 PDF 解析组件（请检查网络或另存为 .docx/.txt）：${lastErr?.message || lastErr}`);
  })();
  return _pdfjsLoadPromise;
}

export async function extractTextFromPdfArrayBuffer(arrayBuffer, onProgress = null) {
  const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
  const { pdfjsLib, cdnBase } = await _loadPdfjsLib();

  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    cMapUrl: `${cdnBase}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${cdnBase}/standard_fonts/`,
    disableWorker: true,
    isEvalSupported: false
  });
  const pdf = await loadingTask.promise;
  const pageTexts = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    if (typeof onProgress === "function") onProgress(pageNum, pdf.numPages);
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const lineBuckets = new Map();

    for (const item of content.items || []) {
      if (!item || typeof item.str !== "string" || !item.str) continue;
      const x = Array.isArray(item.transform) ? item.transform[4] || 0 : 0;
      const y = Array.isArray(item.transform) ? item.transform[5] || 0 : 0;
      const rowKey = Math.round(y / 3);
      if (!lineBuckets.has(rowKey)) lineBuckets.set(rowKey, []);
      lineBuckets.get(rowKey).push({ x, str: item.str, width: item.width || 0 });
    }

    const sortedRows = Array.from(lineBuckets.entries()).sort((a, b) => b[0] - a[0]);
    const lines = [];
    for (const [, items] of sortedRows) {
      items.sort((a, b) => a.x - b.x);
      let line = "";
      let prevEndX = null;
      for (const it of items) {
        const piece = it.str;
        if (line && prevEndX !== null) {
          const gap = it.x - prevEndX;
          const prevChar = line.slice(-1);
          const nextChar = piece[0];
          const needsSpace =
            !/\s$/.test(line) &&
            !/^\s/.test(piece) &&
            ((gap > 2.5 && /[A-Za-z0-9À-ÖØ-öø-ÿ.,!?;:)\]]/.test(prevChar) && /[A-Za-z0-9À-ÖØ-öø-ÿ(¡¿\[]/.test(nextChar)) ||
              (/[A-Za-z0-9À-ÖØ-öø-ÿ]/.test(prevChar) && /[A-Za-z0-9À-ÖØ-öø-ÿ]/.test(nextChar) && gap > 1.2));
          if (needsSpace) line += " ";
        }
        line += piece;
        prevEndX = it.x + (it.width || 0);
      }
      const trimmed = line.replace(/\s+/g, " ").trim();
      if (trimmed) lines.push(trimmed);
    }
    if (lines.length > 0) pageTexts.push(lines.join("\n"));
  }

  return pageTexts.join("\n");
}

/* ---------------- Bilingual Script Parser (Adaptive Multi-Format) ---------------- */
const FORMAT_LABELS = {
  inline_brace: "同行花括号双语（{外语}（中文））",
  inline_paren: "同行括号双语（外语/中文 + 括号对照）",
  inline_bracket: "同行方括号双语（中文/外语 + [...] 对照）",
  table_delimited: "表格分栏双语（Word 表格 / Markdown / Tab）",
  three_line_label: "三行标签块（角色 / 原文 / 中译）",
  two_line_label: "双行语种标签（角色中文 + 西语/英语）",
  two_line_speaker: "双行角色对照（中文行 + 外语行）",
  four_line_block: "四行块双语（角色+中文 / 角色+外语）",
  split_blocks: "同集分块对照（中文整段 + 外语整段）",
  alternating_lines: "纯双语交替行",
  monolingual: "单语剧本（未检测到双语对照）"
};

function countHanzi(s) {
  return (String(s || "").match(/[\u4e00-\u9fff]/g) || []).length;
}

function countLatinLetters(s) {
  return (String(s || "").match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
}

function stripLeadingStageDir(text) {
  let out = String(text || "").trim();
  while (out) {
    const m = out.match(/^[（(]([^（）()]{1,90})[）)]\s*(.+)$/);
    if (!m) break;
    const rest = m[2].trim();
    if (!rest || (countHanzi(rest) === 0 && countLatinLetters(rest) < 2)) break;
    out = rest;
  }
  return out;
}

function isPureStageDirectionLine(line) {
  const s = String(line || "").trim();
  return /^[（(][^（）()]+[）)]$/.test(s);
}

function isChineseDominant(s) {
  const cleaned = stripLeadingStageDir(s);
  const hz = countHanzi(cleaned);
  const lat = countLatinLetters(cleaned);
  return hz >= 2 && hz * 2 >= lat;
}

function isForeignDominant(s) {
  const raw = String(s || "").trim();
  if (!raw) return false;
  // Avoid counting Chinese speaker prefixes like "Tiffany（接通）：Jake？" as foreign dialogue
  const inl = raw.match(
    /^([A-Za-zÀ-ÖØ-öø-ÿ\u4e00-\u9fff0-9 .·'\-]{1,30})\s*[（(]([^）)]{1,60})[）)]\s*[：:]\s*(.+)$/
  );
  const target = inl && countHanzi(inl[2]) > 0 ? stripLeadingStageDir(inl[3]) : stripLeadingStageDir(raw);
  const hz = countHanzi(target);
  const lat = countLatinLetters(target);
  if (lat < 3 || hz > 2) return false;
  const words = (target.match(/[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/g) || []).length;
  return words >= 2 || lat >= 6 || /[¡¿]/.test(target);
}

function parseLanguageLabelLine(line) {
  const s = String(line || "").trim();
  if (!s) return null;

  let m = s.match(
    /^(?:(?:【|\[)\s*(?:中译|中文对照|中文|译文|汉语|ZH|CN|ZH-CN)\s*(?:】|\])\s*(?:[：:\-—]\s*|\s+)|(?:中译|中文对照|中文|译文|汉语|ZH|CN|ZH-CN)\s*(?:[：:\-—]\s*|\s{2,}))(.+)$/i
  );
  if (m) {
    const text = stripLeadingStageDir(m[1].trim());
    if (text && (isChineseDominant(text) || countHanzi(text) >= 1)) {
      return { lang: "zh", text };
    }
  }

  m = s.match(
    /^(?:(?:【|\[)\s*(?:西语|西班牙语|西译|英语|英文|英译|外文|外语|原文|EN|ES|ENG|ESP|English|Espa[ñn]ol|Spanish)\s*(?:】|\])\s*(?:[：:\-—]\s*|\s+)|(?:西语|西班牙语|西译|英语|英文|英译|外文|外语|原文|EN|ES|ENG|ESP|English|Espa[ñn]ol|Spanish)\s*(?:[：:\-—]\s*|\s{2,}))(.+)$/i
  );
  if (m) {
    const text = stripLeadingStageDir(m[1].trim());
    if (text && (isForeignDominant(text) || countLatinLetters(text) >= 2)) {
      return { lang: "foreign", text };
    }
  }

  return null;
}

/**
 * Detect bare (colon-less) speaker cue lines such as:
 *   "Football Player 1（拎起一块披萨，嗤笑）"
 *   "Blake（对着手机）"
 *   "Vice Principal [VO]（VO）"
 *   "Eli"
 */
function parseBareSpeakerLine(line) {
  const s = String(line || "").trim();
  if (!s || s.length > 105) return null;
  if (isEpisodeHeaderLine(s) || isIgnorableMetaLine(s) || isPureStageDirectionLine(s)) return null;
  if (/[：:\t|¡¿]/.test(s)) return null;
  if (/[.!?。！？；;…]$/.test(s) && !/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Srta|St)\.$/i.test(s)) {
    return null;
  }

  const withCue = s.match(
    /^([A-Za-zÀ-ÖØ-öø-ÿ\u4e00-\u9fff0-9 .·'\-]+?(?:\s*\[(?:VO|OS|V\.O\.|O\.S\.)\])?)\s*[（(]([^（）()]{1,75})[）)]$/i
  );
  if (withCue) {
    const name = withCue[1].trim();
    const cue = withCue[2].trim();
    if (!name || name.length > 42) return null;
    const latinWords = (name.match(/[A-Za-zÀ-ÖØ-öø-ÿ0-9]+/g) || []).length;
    const hz = countHanzi(name);
    if (hz === 0 && latinWords > 4) return null;
    if (hz > 0 && (hz > 8 || /[，、]/.test(name))) return null;
    if (/[.!?。！？…]/.test(name)) return null;
    // If right side looks like a translated sentence (has terminal sentence punct & matches opposite lang), don't eat it as speaker
    if (/[.!?。！？…]$/.test(cue) && (isForeignDominant(name) || isChineseDominant(name))) {
      return null;
    }
    return name.replace(/\s*\[(?:VO|OS|V\.O\.|O\.S\.)\]$/i, "").trim();
  }

  // Pure short speaker name alone on a line (e.g., "Eli", "Blake", "Arthur [VO]")
  if (s.length <= 28 && !/[，、,;()（）]/.test(s)) {
    const nameOnly = s.replace(/\s*\[(?:VO|OS|V\.O\.|O\.S\.)\]$/i, "").trim();
    const words = nameOnly.split(/\s+/).filter(Boolean);
    const hz = countHanzi(nameOnly);
    const lat = countLatinLetters(nameOnly);
    if (hz === 0 && lat >= 2 && words.length <= 3 && /^[A-Z]/.test(nameOnly)) {
      return nameOnly;
    }
    if (hz >= 1 && hz <= 5 && lat === 0 && /^[A-Za-z\u4e00-\u9fff0-9·]+$/.test(nameOnly)) {
      return nameOnly;
    }
  }
  return null;
}

/**
 * Detect same-line bilingual dialogue formats:
 *  - Format D1: "角色（动作）：中文台词（Foreign dialogue）" / "中文台词 (Foreign dialogue)"
 *  - Format D2: "角色（动作）：{Foreign dialogue}（中文台词）" / "Foreign dialogue（中文台词）"
 */
function parseSameLineBilingualDialogue(line) {
  const s = String(line || "").trim();
  if (!s || isIgnorableMetaLine(s)) return null;

  let speaker = "";
  let body = s;
  const inl = parseInlineSpeakerDialogue(s);
  if (inl) {
    speaker = inl.speaker;
    body = inl.text;
  }

  // Case D2: "{...}（...）" or "{...}(...)"
  const braceMatch = body.match(/^\{([^}]+)\}\s*[（(]([^）)]+)[）)]\s*$/);
  if (braceMatch) {
    const left = stripLeadingStageDir(braceMatch[1].trim());
    const right = stripLeadingStageDir(braceMatch[2].trim());
    if (isForeignDominant(left) && isChineseDominant(right)) {
      return { speaker, orig: left, zh: right, format: "inline_brace" };
    }
    if (isChineseDominant(left) && isForeignDominant(right)) {
      return { speaker, zh: left, orig: right, format: "inline_brace" };
    }
  }

  // Case D1: "中文台词（Foreign dialogue）" or "Foreign dialogue（中文台词）"
  const tailParenMatch = body.match(/^(.+?)\s*[（(]([^（）()]+)[）)]\s*$/);
  if (tailParenMatch) {
    const left = stripLeadingStageDir(tailParenMatch[1].trim());
    const right = stripLeadingStageDir(tailParenMatch[2].trim());
    if (isChineseDominant(left) && isForeignDominant(right)) {
      return { speaker, zh: left, orig: right, format: "inline_paren" };
    }
    if (isForeignDominant(left) && isChineseDominant(right)) {
      // Guard against bare speaker+action like "Football Player 1（拎起一块披萨，嗤笑）"
      if (!inl) {
        const leftWords = left.split(/\s+/).filter(Boolean).length;
        const leftHasPunct = /[.,!?;:¡¿]/.test(left);
        const rightHasEnd = /[.!?。！？…]$/.test(right);
        if (!leftHasPunct && leftWords <= 4 && !rightHasEnd && right.length <= 28) {
          return null;
        }
      }
      return { speaker, orig: left, zh: right, format: "inline_paren" };
    }
  }

  // Case D3: "中文台词。[Foreign dialogue]" / "中文。【Foreign】" / "中文。{Foreign}" or reversed
  const tailBracketMatch = body.match(/^(.+?)\s*[\[【\{]([^\[\]【】\{\}]+)[\]】\}]\s*$/);
  if (tailBracketMatch) {
    const left = stripLeadingStageDir(tailBracketMatch[1].trim());
    const right = stripLeadingStageDir(tailBracketMatch[2].trim());
    if (isChineseDominant(left) && isForeignDominant(right)) {
      return { speaker, zh: left, orig: right, format: "inline_bracket" };
    }
    if (isForeignDominant(left) && isChineseDominant(right)) {
      return { speaker, orig: left, zh: right, format: "inline_bracket" };
    }
  }

  return null;
}

function parseTableRow(line) {
  const s = String(line || "").trim();
  if (!s) return null;

  let cols = [];
  if (s.includes("\t")) {
    cols = s.split("\t").map((c) => c.trim()).filter(Boolean);
  } else if (/^\|.+\|$/.test(s) || (s.match(/\|/g) || []).length >= 2) {
    const trimmed = s.replace(/^\|/, "").replace(/\|$/, "");
    cols = trimmed.split("|").map((c) => c.trim()).filter(Boolean);
  } else if (/\s+\|\s+/.test(s)) {
    cols = s.split(/\s+\|\s+/).map((c) => c.trim()).filter(Boolean);
  } else if (/\s*=>\s*/.test(s)) {
    cols = s.split(/\s*=>\s*/).map((c) => c.trim()).filter(Boolean);
  } else {
    return null;
  }

  if (cols.length < 2) return null;
  // Skip table header rows (e.g. "角色 | 中文 | 英文" or "英文\t中文与制作含义")
  const joinedHeader = cols.join(" ").toLowerCase();
  if (
    /^(?:角色|人物|speaker|character|序号|#)?\s*(?:英文|英语|西语|西班牙语|外文|原文|english|spanish|original)\s+(?:中文|中译|译文|中文对照|中文与制作含义|chinese|translation)$/.test(
      joinedHeader
    ) ||
    cols.every((c) =>
      /^(?:序号|#|集数|场次|角色|人物|说话人|中文|中译|译文|中文对照|中文与制作含义|英文|英语|西语|西班牙语|外文|原文|备注|english|spanish|chinese|speaker|character|original|translation|note)$/i.test(
        c
      )
    )
  ) {
    return null;
  }

  const zhCol = cols.find((c) => isChineseDominant(c));
  const fgCol = cols.find((c) => c !== zhCol && isForeignDominant(c));
  if (!zhCol || !fgCol) return null;

  const speakerCol = cols.find((c) => c !== zhCol && c !== fgCol && c.length <= 28 && !/[.!?。！？]/.test(c));
  return {
    speaker: speakerCol || "",
    zh: stripLeadingStageDir(zhCol),
    orig: stripLeadingStageDir(fgCol),
    format: "table_delimited"
  };
}

function isEpisodeHeaderLine(line) {
  let s = String(line || "").trim();
  if (!s || s.length > 100) return null;
  if (/^[△▲▶★•]/.test(s)) return null;

  // Strip optional markdown heading prefix, bold markers, or wrapping brackets
  s = s.replace(/^#{1,4}\s+/, "").replace(/^\*\*(.+)\*\*$/, "$1").trim();
  if (/^【.+】$/.test(s) || /^\[.+\]$/.test(s)) {
    s = s.slice(1, -1).trim();
  }

  let m = s.match(/^第\s*(\d{1,3})\s*集(?:\s|$|[：:·\-—｜|\]】])/);
  if (m) return { epNum: parseInt(m[1], 10), title: s, isForeign: false };

  m = s.match(/^第\s*([零〇一二两三四五六七八九十百]{1,6})\s*集(?:\s|$|[：:·\-—｜|\]】])/);
  if (m) {
    const num = chineseNumToInt(m[1]);
    if (num) return { epNum: num, title: s, isForeign: false };
  }

  m = s.match(/^(?:Episodio|Episode|EP|Cap[ií]tulo|E)\s*\.?\s*(\d{1,3})(?:\s|$|[：:·\-—｜|\]】])/i);
  if (m) return { epNum: parseInt(m[1], 10), title: s, isForeign: true };

  return null;
}

function isPageNumberLine(line) {
  const s = String(line || "").trim();
  if (!s) return false;
  return (
    /^\d{1,4}\s*\/\s*\d{1,4}$/.test(s) ||
    /^-\s*\d{1,4}\s*-$/.test(s) ||
    /^第\s*\d{1,4}\s*页(?:\s*共\s*\d{1,4}\s*页)?$/.test(s)
  );
}

function hasUnbalancedOpenDelim(line) {
  const s = String(line || "");
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let cjkBracketDepth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(" || ch === "（") parenDepth++;
    else if (ch === ")" || ch === "）") parenDepth = Math.max(0, parenDepth - 1);
    else if (ch === "{") braceDepth++;
    else if (ch === "}") braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === "[") bracketDepth++;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === "【") cjkBracketDepth++;
    else if (ch === "】") cjkBracketDepth = Math.max(0, cjkBracketDepth - 1);
  }
  return parenDepth > 0 || braceDepth > 0 || bracketDepth > 0 || cjkBracketDepth > 0;
}

function smartJoinWrappedLine(prev, next) {
  const p = String(prev || "").trimEnd();
  const n = String(next || "").trimStart();
  if (!p) return n;
  if (!n) return p;
  const last = p.slice(-1);
  const first = n[0];
  if (/[A-Za-z0-9À-ÖØ-öø-ÿ.,!?;:'"’”)\]]/.test(last) && /[A-Za-z0-9À-ÖØ-öø-ÿ¡¿([{"'‘“]/.test(first)) {
    return `${p} ${n}`;
  }
  return `${p}${n}`;
}

function rejoinWrappedScriptLines(rawLines) {
  const out = [];
  for (const line of rawLines) {
    const s = String(line || "").trim();
    if (!s || isPageNumberLine(s)) continue;
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const isTableLike = s.includes("\t") || (s.includes("|") && !prev.includes("|") === false);
      const isBreakLine =
        Boolean(isEpisodeHeaderLine(s)) ||
        /^\d{1,3}-\d{1,3}[A-Za-z]?\s+/.test(s) ||
        /^[△▲▶]/.test(s) ||
        Boolean(parseInlineSpeakerDialogue(s)) ||
        Boolean(parseSpeakerHeaderLine(s)) ||
        s.includes("\t") ||
        (prev.includes("\t") && !hasUnbalancedOpenDelim(prev));
      if (!isBreakLine && !isTableLike && hasUnbalancedOpenDelim(prev)) {
        out[out.length - 1] = smartJoinWrappedLine(prev, s);
        continue;
      }
    }
    out.push(s);
  }
  return out;
}

function isIgnorableMetaLine(line) {
  const s = String(line || "").trim();
  if (!s) return true;
  if (isPageNumberLine(s)) return true;
  if (/^[△▲▶]/.test(s)) return true;
  if (/^[-=—_]{3,}$/.test(s)) return true; // horizontal rule
  if (/^\|?[\s:-]+\|[\s|:-]*$/.test(s)) return true; // markdown table separator
  const noMdHeading = s.replace(/^#{1,4}\s+/, "").trim();
  if (/^\d{1,3}-\d{1,3}[A-Za-z]?\s+/.test(noMdHeading)) return true; // Scene header e.g. "### 1-1 夜 内 ...", "24-2A 夜 内 ..."
  if (/^[（(\[【](?:全剧终|本集完|完|闪回开始|闪回结束|字幕结束|转场)[）)\]】]$/.test(s)) return true;
  if (
    /^(出场人物|人物|角色|场次|场景|时间|地点|本集|字幕|画外字幕|说明|备注|注|图例|类型|体量|语言|版本|一句话故事|故事梗概|核心梗概|核心设定|核心亮点|世界观|人物小传|人物目标|核心阻碍|短剧类型|目标受众|题材类型|风格元素|姓名|年龄|定位|性别|性格|样子|身份|想要|怕的|怕的、瞒着的|受压时|说话|和谁|这一路|Personajes|Escena|Lugar|Subt[ií]tulos?|Texto en pantalla|Nota|Note|Leyenda|Género|Formato|Idioma|Versión|Historia|Espacio)\s*[：:]/i.test(
      s
    )
  ) {
    return true;
  }
  if (/^[【\[](?:场景|镜头|画面|字幕|片尾|片头|过渡|转场|音效|闪回)/.test(s)) return true;
  return false;
}

/**
 * Detect speaker-only header line like:
 *   "Tania（惊恐/蹲下身双手抱头）："
 *   "Tania (aterrada, se agacha y se cubre la cabeza):"
 *   "Regina（OS）："
 *   "Regina:"
 */
function parseSpeakerHeaderLine(line) {
  const s = String(line || "").trim();
  if (!s || s.length > 240) return null;
  if (isIgnorableMetaLine(s)) return null;
  if (!/[：:]$/.test(s)) return null;

  const body = s.slice(0, -1).trim();
  if (!body) return null;

  // Name followed by optional parenthetical stage direction
  const m = body.match(/^([A-Za-zÀ-ÖØ-öø-ÿ\u4e00-\u9fff0-9 .·'\-]{1,56})(?:\s*[（(]([^）)]{1,200})[）)])?$/);
  if (!m) return null;

  const speaker = m[1].trim();
  const stageDir = (m[2] || "").trim();
  if (!speaker) return null;
  if (/^(类型|体量|语言|版本|出场人物|人物|时间|地点|场景|Personajes|Género|Formato|Idioma|Versión|Nota)$/i.test(speaker)) {
    return null;
  }

  const isForeignHeader = s.endsWith(":") && (!stageDir || !isChineseDominant(stageDir));
  const isZhHeader = s.endsWith("：") || (stageDir && isChineseDominant(stageDir));

  return {
    speaker,
    stageDir,
    lang: isZhHeader && !isForeignHeader ? "zh" : isForeignHeader && !isZhHeader ? "foreign" : "any"
  };
}

/**
 * Detect inline speaker + dialogue like:
 *   "Regina：我没事。" or "Regina: I'm fine."
 */
function parseInlineSpeakerDialogue(line) {
  const s = String(line || "").trim();
  if (!s || isIgnorableMetaLine(s)) return null;
  const m = s.match(
    /^([A-Za-zÀ-ÖØ-öø-ÿ\u4e00-\u9fff0-9 .·'\-]{1,24})(?:\s*[（(][^）)]{1,45}[）)])?\s*[：:]\s*(.+)$/
  );
  if (!m) return null;
  const speaker = m[1].trim();
  const text = m[2].trim();
  if (!speaker || !text) return null;
  if (/^(类型|体量|语言|版本|出场人物|人物|时间|地点|场景|一句话故事|故事时空|Personajes|Género|Formato|Idioma|Versión|Historia|Espacio)$/i.test(speaker)) {
    return null;
  }
  return { speaker, text };
}

function splitScriptSentences(text, isZh, includeEllipsis = false) {
  const clean = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];

  const protectedStr = clean
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Srta|St|vs|etc)\./gi, (_, a) => `${a}${ABBR_DOT_HOLD}`)
    .replace(/(\d)\.(\d)/g, (_, a, b) => `${a}${ABBR_DOT_HOLD}${b}`);

  const re = isZh
    ? includeEllipsis
      ? /([。！？；]+|……+)(?=\s*|$)/g
      : /([。！？；]+)(?=\s*|$)/g
    : includeEllipsis
      ? /([.!?；;]+|…+)(?=\s+|[¿¡]|$)/g
      : /([.!?；;]+)(?=\s+|[¿¡]|$)/g;

  const out = [];
  let last = 0;
  for (const m of protectedStr.matchAll(re)) {
    const endIdx = m.index + m[0].length;
    const piece = protectedStr.slice(last, endIdx).replaceAll(ABBR_DOT_HOLD, ".").trim();
    if (piece) out.push(piece);
    last = endIdx;
  }
  if (last < protectedStr.length) {
    const rem = protectedStr.slice(last).replaceAll(ABBR_DOT_HOLD, ".").trim();
    if (rem) out.push(rem);
  }
  return out.length > 0 ? out : [clean];
}

function classifyScriptFlowLine(line) {
  const s = String(line || "").trim();
  if (!s) return null;
  if (isPageNumberLine(s)) return null;
  if (/^[-=—_]{3,}$/.test(s)) return null;
  if (/^\|?[\s:-]+\|[\s|:-]*$/.test(s)) return null;
  if (/^[△▲▶]/.test(s)) return { kind: "action", text: s };
  const noMdHeading = s.replace(/^#{1,4}\s+/, "").trim();
  if (/^\d{1,3}-\d{1,3}[A-Za-z]?\s+/.test(noMdHeading)) return { kind: "scene", text: noMdHeading };
  if (/^[【\[](?:场景|镜头|画面|转场|闪回|片尾|片头|过渡)/.test(s)) return { kind: "scene", text: s };
  if (/^(出场人物|人物|角色|Personajes)\s*[：:]/i.test(s)) return { kind: "action", text: s };
  return null;
}

function pushFlowEntry(epObj, entry) {
  if (!epObj || !entry) return;
  if (!Array.isArray(epObj.flow)) epObj.flow = [];
  if ((entry.kind === "scene" || entry.kind === "action") && epObj.flow.length > 0) {
    const prev = epObj.flow[epObj.flow.length - 1];
    if (prev && prev.kind === entry.kind && prev.text === entry.text) return;
  }
  epObj.flow.push(entry);
}

function pushTurnPairs(epObj, speaker, zhRaw, origRaw, turnCounter) {
  const zh = String(zhRaw || "").replace(/\s+/g, " ").trim();
  const orig = String(origRaw || "").replace(/\s+/g, " ").trim();
  if (!zh || !orig) return;

  const turnId = `ep${epObj.epNum}_t${turnCounter}`;
  let zhParts = splitScriptSentences(zh, true, false);
  let origParts = splitScriptSentences(orig, false, false);

  // Only split on ellipsis if hard sentence terminators didn't split both sides cleanly
  if (zhParts.length <= 1 && origParts.length <= 1) {
    const zhEl = splitScriptSentences(zh, true, true);
    const origEl = splitScriptSentences(orig, false, true);
    if (zhEl.length >= 2 && zhEl.length === origEl.length) {
      zhParts = zhEl;
      origParts = origEl;
    }
  }

  const pairIds = [];
  if (zhParts.length >= 2 && zhParts.length === origParts.length && zhParts.length <= 8) {
    for (let k = 0; k < zhParts.length; k++) {
      const id = `${turnId}_s${k + 1}`;
      pairIds.push(id);
      epObj.pairs.push({
        id,
        turnId,
        speaker: speaker || "",
        orig: origParts[k],
        zh: zhParts[k]
      });
    }
    epObj.turns.push({ turnId, speaker: speaker || "", orig, zh });
    pushFlowEntry(epObj, { kind: "turn", turnId, pairIds });
    return;
  }

  const id = `${turnId}_s1`;
  pairIds.push(id);
  epObj.pairs.push({
    id,
    turnId,
    speaker: speaker || "",
    orig,
    zh
  });
  epObj.turns.push({ turnId, speaker: speaker || "", orig, zh });
  pushFlowEntry(epObj, { kind: "turn", turnId, pairIds });
}

export function parseBilingualScriptText(rawText, fileName = "") {
  const rawLines = String(rawText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const lines = rejoinWrappedScriptLines(rawLines);

  const episodes = {};
  let currentEp = null;
  let turnCounter = 0;

  const ensureEpisode = (epNum, title) => {
    const key = String(epNum);
    if (!episodes[key]) {
      episodes[key] = {
        epNum,
        title: title || `第${epNum}集`,
        pairs: [],
        turns: [],
        flow: []
      };
    } else if (title && isChineseDominant(title) && !isChineseDominant(episodes[key].title)) {
      episodes[key].title = title;
    }
    return episodes[key];
  };

  const formatCounts = {};
  const recordFormat = (fmt) => {
    if (!fmt) return;
    formatCounts[fmt] = (formatCounts[fmt] || 0) + 1;
  };

  let totalZhCandidates = 0;
  let totalFgCandidates = 0;

  const parseLinesIntoEpisode = (epObj, epLines) => {
    let pendingZh = null; // { speaker, text, kind }
    let pendingForeign = null; // { speaker, text, kind }
    let pendingSpeaker = "";
    let actionStreak = 0;
    const unmatchedZh = [];
    const unmatchedFg = [];
    let firstFlushInfo = null;
    let tc = epObj.turns.length;

    const flushPending = () => {
      if (pendingZh && pendingForeign) {
        tc++;
        let fmt = "alternating_lines";
        if (pendingZh.kind === "label" && pendingForeign.kind === "speaker_3") fmt = "three_line_label";
        else if (pendingForeign.kind === "label" && pendingZh.kind === "speaker_3") fmt = "three_line_label";
        else if (pendingZh.kind === "paren_next" || pendingForeign.kind === "paren_next") fmt = "inline_paren";
        else if (pendingZh.kind === "label" || pendingForeign.kind === "label") fmt = "two_line_label";
        else if (pendingZh.kind === "header" && pendingForeign.kind === "header") fmt = "four_line_block";
        else if (pendingZh.kind === "inline" && pendingForeign.kind === "inline") fmt = "two_line_speaker";
        recordFormat(fmt);
        if (!firstFlushInfo) {
          firstFlushInfo = { fmt, zh: pendingZh, fg: pendingForeign };
        }
        pushTurnPairs(
          epObj,
          pendingZh.speaker || pendingForeign.speaker || pendingSpeaker || "",
          pendingZh.text,
          pendingForeign.text,
          tc
        );
        pendingZh = null;
        pendingForeign = null;
        pendingSpeaker = "";
      }
    };

    const setZh = (obj) => {
      if (pendingZh && !pendingForeign) unmatchedZh.push(pendingZh);
      pendingZh = obj;
      totalZhCandidates++;
      if (pendingForeign) flushPending();
    };

    const setFg = (obj) => {
      if (pendingForeign && !pendingZh) unmatchedFg.push(pendingForeign);
      pendingForeign = obj;
      totalFgCandidates++;
      if (pendingZh) flushPending();
    };

    for (let i = 0; i < epLines.length; i++) {
      const line = epLines[i];

      if (/^[△▲▶]/.test(line)) {
        actionStreak++;
        if (actionStreak >= 2) {
          if (pendingZh && !pendingForeign) unmatchedZh.push(pendingZh);
          if (pendingForeign && !pendingZh) unmatchedFg.push(pendingForeign);
          pendingZh = null;
          pendingForeign = null;
          pendingSpeaker = "";
        }
        pushFlowEntry(epObj, { kind: "action", text: line });
        continue;
      }
      actionStreak = 0;

      if (isIgnorableMetaLine(line)) {
        if (pendingZh && !pendingForeign) unmatchedZh.push(pendingZh);
        if (pendingForeign && !pendingZh) unmatchedFg.push(pendingForeign);
        pendingZh = null;
        pendingForeign = null;
        pendingSpeaker = "";
        const flowItem = classifyScriptFlowLine(line);
        if (flowItem) pushFlowEntry(epObj, flowItem);
        continue;
      }

      if (isPureStageDirectionLine(line)) {
        // Parenthesized next-line translation (e.g. "塞巴斯蒂安：Subió tres libras.\n（他重了三磅。整夜都能安睡。）")
        const inner = line.slice(1, -1).trim();
        const hasSentPunct = /[。！？…!?]/.test(inner);
        if (pendingForeign && !pendingZh && hasSentPunct && isChineseDominant(inner)) {
          setZh({
            speaker: pendingForeign.speaker || pendingSpeaker || "",
            text: inner,
            kind: "paren_next"
          });
          continue;
        }
        if (pendingZh && !pendingForeign && hasSentPunct && isForeignDominant(inner)) {
          setFg({
            speaker: pendingZh.speaker || pendingSpeaker || "",
            text: inner,
            kind: "paren_next"
          });
          continue;
        }
        pushFlowEntry(epObj, { kind: "action", text: line });
        continue;
      }

      // Format D: Same-line bilingual dialogue ("{外语}（中文）" or "中文（外语）")
      const sameLine = parseSameLineBilingualDialogue(line);
      if (sameLine) {
        flushPending();
        pendingZh = null;
        pendingForeign = null;
        pendingSpeaker = "";
        tc++;
        recordFormat(sameLine.format);
        totalZhCandidates++;
        totalFgCandidates++;
        pushTurnPairs(epObj, sameLine.speaker, sameLine.zh, sameLine.orig, tc);
        continue;
      }

      // Format C: Tab / Markdown pipe / " | " / " => " table row
      const tbl = parseTableRow(line);
      if (tbl) {
        flushPending();
        pendingZh = null;
        pendingForeign = null;
        pendingSpeaker = "";
        tc++;
        recordFormat(tbl.format);
        totalZhCandidates++;
        totalFgCandidates++;
        pushTurnPairs(epObj, tbl.speaker, tbl.zh, tbl.orig, tc);
        continue;
      }

      // Format L: Explicit language-label line ("中译 ...", "西语：...", "[EN] ...")
      const labeled = parseLanguageLabelLine(line);
      if (labeled) {
        if (labeled.lang === "zh") {
          setZh({
            speaker: pendingForeign?.speaker || pendingSpeaker || "",
            text: labeled.text,
            kind: "label"
          });
        } else {
          setFg({
            speaker: pendingZh?.speaker || pendingSpeaker || "",
            text: labeled.text,
            kind: "label"
          });
        }
        continue;
      }

      // Format A: 4-line speaker header ("角色（动作）：" followed by dialogue on next line)
      const spkHdr = parseSpeakerHeaderLine(line);
      if (spkHdr && i + 1 < epLines.length) {
        const nextLine = epLines[i + 1];
        if (
          !isEpisodeHeaderLine(nextLine) &&
          !isIgnorableMetaLine(nextLine) &&
          !parseSpeakerHeaderLine(nextLine) &&
          !isPureStageDirectionLine(nextLine)
        ) {
          const nextClean = stripLeadingStageDir(nextLine);
          if (isChineseDominant(nextClean)) {
            i++;
            setZh({ speaker: spkHdr.speaker, text: nextClean, kind: "header" });
            continue;
          }
          if (isForeignDominant(nextClean)) {
            i++;
            setFg({ speaker: spkHdr.speaker, text: nextClean, kind: "header" });
            continue;
          }
        }
      }
      if (spkHdr) {
        pendingSpeaker = spkHdr.speaker;
        continue;
      }

      // Format E: Bare (colon-less) speaker line ("Football Player 1（拎起披萨）")
      const bareSpk = parseBareSpeakerLine(line);
      if (bareSpk) {
        pendingSpeaker = bareSpk;
        continue;
      }

      // Format B: Inline "Speaker: (stageDir) dialogue"
      const inline = parseInlineSpeakerDialogue(line);
      if (inline) {
        const cleanTxt = stripLeadingStageDir(inline.text);
        if (isChineseDominant(cleanTxt)) {
          setZh({ speaker: inline.speaker, text: cleanTxt, kind: "inline" });
          continue;
        }
        if (isForeignDominant(cleanTxt)) {
          setFg({ speaker: inline.speaker, text: cleanTxt, kind: "inline" });
          continue;
        }
        // Short reply with Chinese speaker name (e.g. "Tiffany（接通）：Jake？") — skip instead of leaking
        continue;
      }

      // Plain dialogue line (either alternating or part of a 3-line speaker/foreign/label block)
      const cleanLine = stripLeadingStageDir(line);
      if (isChineseDominant(cleanLine)) {
        setZh({ speaker: pendingSpeaker, text: cleanLine, kind: pendingSpeaker ? "speaker_3" : "plain" });
      } else if (isForeignDominant(cleanLine)) {
        setFg({ speaker: pendingSpeaker, text: cleanLine, kind: pendingSpeaker ? "speaker_3" : "plain" });
      }
    }

    flushPending();
    if (pendingZh && !pendingForeign) unmatchedZh.push(pendingZh);
    if (pendingForeign && !pendingZh) unmatchedFg.push(pendingForeign);

    // Format S: Same-episode split-block fallback (all Chinese dialogue followed by all Foreign dialogue)
    if (
      epObj.pairs.length === 1 &&
      firstFlushInfo &&
      firstFlushInfo.fmt === "alternating_lines" &&
      unmatchedZh.length >= 2 &&
      unmatchedZh.length === unmatchedFg.length
    ) {
      const fullZh = [...unmatchedZh, firstFlushInfo.zh];
      const fullFg = [firstFlushInfo.fg, ...unmatchedFg];
      epObj.pairs = [];
      epObj.turns = [];
      epObj.flow = [];
      if (formatCounts.alternating_lines > 0) {
        formatCounts.alternating_lines--;
        if (formatCounts.alternating_lines === 0) delete formatCounts.alternating_lines;
      }
      tc = 0;
      for (let k = 0; k < fullZh.length; k++) {
        tc++;
        recordFormat("split_blocks");
        pushTurnPairs(
          epObj,
          fullZh[k].speaker || fullFg[k].speaker || "",
          fullZh[k].text,
          fullFg[k].text,
          tc
        );
      }
    } else if (epObj.pairs.length === 0 && unmatchedZh.length >= 3 && unmatchedZh.length === unmatchedFg.length) {
      for (let k = 0; k < unmatchedZh.length; k++) {
        tc++;
        recordFormat("split_blocks");
        pushTurnPairs(
          epObj,
          unmatchedZh[k].speaker || unmatchedFg[k].speaker || "",
          unmatchedZh[k].text,
          unmatchedFg[k].text,
          tc
        );
      }
    }
  };

  // Group raw lines by episode header
  const rawEpBuckets = [];
  let currentBucket = null;
  let sawAnyEpHeader = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const epHdr = isEpisodeHeaderLine(line);
    if (epHdr) {
      sawAnyEpHeader = true;
      currentBucket = {
        epObj: ensureEpisode(epHdr.epNum, epHdr.isForeign ? "" : epHdr.title),
        lines: []
      };
      rawEpBuckets.push(currentBucket);
      continue;
    }
    if (currentBucket) {
      currentBucket.lines.push(line);
    }
  }

  if (sawAnyEpHeader) {
    for (const bucket of rawEpBuckets) {
      parseLinesIntoEpisode(bucket.epObj, bucket.lines);
    }
  } else if (lines.length >= 2) {
    const ep1 = ensureEpisode(1, "第1集");
    parseLinesIntoEpisode(ep1, lines);
  }

  const finalEpKeys = Object.keys(episodes).filter((k) => episodes[k].pairs.length > 0);
  let cleanedEpisodes = {};
  let totalPairs = 0;
  let esHits = 0;
  let enHits = 0;
  for (const k of finalEpKeys) {
    cleanedEpisodes[k] = episodes[k];
    totalPairs += episodes[k].pairs.length;
    for (const p of episodes[k].pairs) {
      if (/[¡¿ñáéíóúü]/i.test(p.orig)) esHits++;
      else if (/\b(the|you|your|don't|what|this|that|with|is|are|was|will)\b/i.test(p.orig)) enHits++;
    }
  }

  let finalEpCount = finalEpKeys.length;
  // Whole-document monolingual guard: reject 1–4 accidental false pairs in long monolingual scripts
  if (totalPairs > 0 && totalPairs <= 4 && lines.length >= 40) {
    const imbalance = Math.min(totalZhCandidates, totalFgCandidates) / Math.max(1, Math.max(totalZhCandidates, totalFgCandidates));
    if (imbalance < 0.12) {
      cleanedEpisodes = {};
      totalPairs = 0;
      finalEpCount = 0;
    }
  }

  let detectedFormat = "monolingual";
  if (totalPairs > 0) {
    let topCount = 0;
    for (const [k, cnt] of Object.entries(formatCounts)) {
      if (cnt > topCount) {
        topCount = cnt;
        detectedFormat = k;
      }
    }
  }

  const foreignLang = totalPairs === 0 ? "unknown" : esHits >= enHits ? "es" : "en";
  let monolingualHint = "";
  if (totalPairs === 0) {
    if (totalZhCandidates >= totalFgCandidates * 3 && totalZhCandidates > 0) {
      monolingualHint = "检测到该文件似乎是纯中文剧本（未包含外语对白对照），请导入包含中文和外语双语台词的版本。";
    } else if (totalFgCandidates >= totalZhCandidates * 3 && totalFgCandidates > 0) {
      monolingualHint = "检测到该文件似乎是纯外语剧本（未包含中文翻译对照），请导入包含中文译文的双语对照版本。";
    } else {
      monolingualHint = "未在文件中识别出可配对的中/外双语台词，请确认文件是双语对照剧本（支持同行括号、花括号、双行、四行、三行中译、表格/Markdown/Word 表格等）。";
    }
  }

  return {
    title: String(fileName || "双语剧本").replace(/\.[^.]+$/, ""),
    fileName: fileName || "",
    totalEpisodes: finalEpCount,
    totalPairs,
    detectedFormat,
    formatLabel: FORMAT_LABELS[detectedFormat] || FORMAT_LABELS.monolingual,
    foreignLang,
    formatCounts,
    monolingualHint,
    episodes: cleanedEpisodes
  };
}

/* ---------------- Fuzzy Bilingual Script Alignment ---------------- */
function foldForeignText(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getWordTokens(folded) {
  if (!folded) return [];
  return folded.split(" ").filter(Boolean);
}

function diceBigrams(a, b) {
  const s1 = a.replace(/\s+/g, " ");
  const s2 = b.replace(/\s+/g, " ");
  if (s1 === s2) return 1;
  if (s1.length < 2 || s2.length < 2) return 0;

  const map = new Map();
  for (let i = 0; i < s1.length - 1; i++) {
    const bg = s1.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < s2.length - 1; i++) {
    const bg = s2.slice(i, i + 2);
    const cnt = map.get(bg) || 0;
    if (cnt > 0) {
      hits++;
      map.set(bg, cnt - 1);
    }
  }
  return (2 * hits) / (s1.length - 1 + (s2.length - 1));
}

function computeForeignSimilarity(spokenFolded, scriptFolded) {
  if (!spokenFolded || !scriptFolded) return { score: 0, containment: 0, lenRatio: 0 };
  if (spokenFolded === scriptFolded) return { score: 1, containment: 1, lenRatio: 1 };

  const wA = getWordTokens(spokenFolded);
  const wB = getWordTokens(scriptFolded);
  if (wA.length === 0 || wB.length === 0) return { score: 0, containment: 0, lenRatio: 0 };

  const bagB = new Map();
  for (const w of wB) bagB.set(w, (bagB.get(w) || 0) + 1);

  let common = 0;
  for (const w of wA) {
    const cnt = bagB.get(w) || 0;
    if (cnt > 0) {
      common++;
      bagB.set(w, cnt - 1);
    }
  }

  const wordF1 = (2 * common) / (wA.length + wB.length);
  const containment = common / wA.length;
  const charDice = diceBigrams(spokenFolded, scriptFolded);
  const lenRatio = spokenFolded.length / Math.max(1, scriptFolded.length);

  // Penalize extreme length mismatch so a 2-word fragment does not falsely match a 25-word monologue
  const lenPenalty = lenRatio < 0.5 ? lenRatio / 0.5 : lenRatio > 2.0 ? 2.0 / lenRatio : 1.0;
  const score = (0.55 * wordF1 + 0.45 * charDice) * (0.45 + 0.55 * lenPenalty);

  return { score, containment, lenRatio };
}

function splitZhProportionally(zhText, origPieces, cueDurations = null) {
  const m = origPieces.length;
  if (m <= 1) return [zhText];
  const clean = String(zhText || "").trim();
  if (clean.length < m * 2) return null;

  const charWeights = origPieces.map((p) => Math.max(2, String(p || "").trim().length));
  const charTotal = charWeights.reduce((a, b) => a + b, 0) || 1;
  const hasDurations =
    Array.isArray(cueDurations) &&
    cueDurations.length === m &&
    cueDurations.every((d) => Number.isFinite(d) && d > 0);
  const durTotal = hasDurations ? cueDurations.reduce((a, b) => a + b, 0) : 0;

  // Blend foreign character length (65%) with actual speaking duration (35%) when available
  const shares = origPieces.map((_, idx) => {
    const cShare = charWeights[idx] / charTotal;
    if (!hasDurations || durTotal <= 0) return cShare;
    const dShare = cueDurations[idx] / durTotal;
    return 0.65 * cShare + 0.35 * dShare;
  });

  const isWordChar = (ch) => /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/.test(ch || "");
  const strongPunctRe = /[。！？；…]/;
  const weakPunctRe = /[，、,;；:：—–]/;
  const splitPoints = [];
  let prev = 0;
  let accumShare = 0;

  for (let k = 0; k < m - 1; k++) {
    accumShare += shares[k];
    const ideal = Math.round(clean.length * accumShare);
    const minIdx = Math.max(prev + 2, ideal - Math.max(3, Math.round(clean.length * 0.34)));
    const maxIdx = Math.min(clean.length - 2 * (m - 1 - k), ideal + Math.max(3, Math.round(clean.length * 0.34)));
    if (minIdx > maxIdx) return null;

    const strongOrig = /[.!?…]\s*$/.test(String(origPieces[k] || "").trim());

    let bestStrong = -1;
    let bestStrongDist = Infinity;
    let bestWeak = -1;
    let bestWeakDist = Infinity;

    for (let pos = minIdx; pos <= maxIdx; pos++) {
      const chBefore = clean[pos - 1];
      if (chBefore === "…" && clean[pos] === "…") continue;
      if (strongPunctRe.test(chBefore)) {
        const d = Math.abs(pos - ideal);
        if (d < bestStrongDist) {
          bestStrongDist = d;
          bestStrong = pos;
        }
      } else if (weakPunctRe.test(chBefore)) {
        const d = Math.abs(pos - ideal);
        if (d < bestWeakDist) {
          bestWeakDist = d;
          bestWeak = pos;
        }
      }
    }

    let best = -1;
    if (strongOrig && bestStrong >= 0) {
      best = bestStrong;
    } else if (bestStrong >= 0 && bestWeak >= 0) {
      // Slightly prefer strong terminator when reasonably close to the ideal cut
      best = bestStrongDist <= bestWeakDist + 5 ? bestStrong : bestWeak;
    } else if (bestStrong >= 0) {
      best = bestStrong;
    } else if (bestWeak >= 0) {
      best = bestWeak;
    } else {
      best = Math.max(minIdx, Math.min(maxIdx, ideal));
    }

    // Never cut inside an embedded Latin word / character name (e.g. "Dafne", "Alarcón")
    if (isWordChar(clean[best - 1]) && isWordChar(clean[best])) {
      const hardMin = prev + 2;
      const hardMax = clean.length - 2 * (m - 1 - k);
      let left = best;
      while (left > hardMin && isWordChar(clean[left - 1]) && isWordChar(clean[left])) left--;
      let right = best;
      while (right < hardMax && isWordChar(clean[right - 1]) && isWordChar(clean[right])) right++;
      const leftOk = left >= hardMin && !(isWordChar(clean[left - 1]) && isWordChar(clean[left]));
      const rightOk = right <= hardMax && !(isWordChar(clean[right - 1]) && isWordChar(clean[right]));
      if (leftOk && rightOk) {
        best = Math.abs(best - left) <= Math.abs(right - best) ? left : right;
      } else if (leftOk) {
        best = left;
      } else if (rightOk) {
        best = right;
      }
    }

    splitPoints.push(best);
    prev = best;
  }

  const out = [];
  let start = 0;
  for (const pt of splitPoints) {
    out.push(clean.slice(start, pt).trim());
    start = pt;
  }
  out.push(clean.slice(start).trim());
  return out.every(Boolean) ? out : null;
}

/**
 * Align a clip's Whisper-transcribed foreign cues against the current episode's
 * bilingual script pairs.
 * - High confidence (>= 0.70): status="matched", directly supplies authentic Chinese script line
 *   (including 2-cue / 3-cue merged window matching when Whisper split a single script sentence).
 * - Medium confidence (0.45..0.70): status="partial", keeps script reference without overriding.
 * - Low confidence (< 0.45): status="deviated", flags spoken deviation for reviewer inspection.
 *
 * @param {string[]} origLines
 * @param {Array<{id: string, turnId?: string, speaker?: string, orig: string, zh: string}>} scriptPairs
 * @param {Array<{start?: number, end?: number}> | null} [cueMeta]
 * @param {{ usedIds?: Iterable<string>, startHintIdx?: number } | null} [options]
 */
export function alignCuesWithBilingualScript(origLines, scriptPairs, cueMeta = null, options = null) {
  const total = Array.isArray(origLines) ? origLines.length : 0;
  const results = new Array(total).fill(null);
  if (total === 0 || !Array.isArray(scriptPairs) || scriptPairs.length === 0) {
    return results;
  }

  const preparedPairs = scriptPairs
    .map((p, idx) => ({
      ...p,
      idx,
      ids: [p.id],
      folded: foldForeignText(p.orig)
    }))
    .filter((p) => p.folded.length >= 2 && p.zh);

  if (preparedPairs.length === 0) return results;

  // Also add combined adjacent same-turn sentence pairs (2 or 3 consecutive sentences)
  // so when Whisper merges two short script sentences into one cue, both sentences match cleanly.
  const allCandidates = [...preparedPairs];
  for (let idx = 0; idx < preparedPairs.length; idx++) {
    const base = preparedPairs[idx];
    if (!base.turnId) continue;
    for (let span = 2; span <= 3 && idx + span <= preparedPairs.length; span++) {
      const slice = preparedPairs.slice(idx, idx + span);
      if (slice.some((x) => x.turnId !== base.turnId)) break;
      const combOrig = slice.map((x) => x.orig).join(" ");
      const combZh = slice.map((x) => x.zh).join("");
      allCandidates.push({
        id: base.id,
        ids: slice.map((x) => x.id),
        turnId: base.turnId,
        speaker: base.speaker,
        orig: combOrig,
        zh: combZh,
        idx: base.idx,
        folded: foldForeignText(combOrig)
      });
    }
  }

  const findBestPair = (foldedQuery, usedIds, hintIdx) => {
    let best = null;
    let bestRankScore = -1;
    let bestRawScore = 0;
    let bestMetrics = null;

    for (const p of allCandidates) {
      const m = computeForeignSimilarity(foldedQuery, p.folded);
      let rank = m.score;
      const isVerbatimSub =
        foldedQuery.length >= 10 && m.containment >= 0.88 && p.folded.includes(foldedQuery);
      if (isVerbatimSub && rank < 0.52) {
        rank = 0.52;
      }
      // Stronger anti-reuse & forward chronological order across clips in the same episode
      const allUsed = p.ids.every((id) => usedIds.has(id));
      if (allUsed) rank -= 0.12;
      if (hintIdx >= 0) {
        const dist = p.idx - hintIdx;
        if (dist >= 0 && dist <= 5) rank += 0.035;
        else if (dist < -2 && allUsed) rank -= 0.04;
      }
      if (rank > bestRankScore) {
        bestRankScore = rank;
        bestRawScore = isVerbatimSub ? Math.max(m.score, 0.52) : m.score;
        best = p;
        bestMetrics = m;
      }
    }
    return best ? { pair: best, score: bestRawScore, metrics: bestMetrics } : null;
  };

  const usedIds = new Set(options?.usedIds || []);
  let lastMatchedPairIdx = Number.isInteger(options?.startHintIdx) ? options.startHintIdx : -1;

  let i = 0;
  while (i < total) {
    const foldedSingle = foldForeignText(origLines[i]);
    const wordCnt = getWordTokens(foldedSingle).length;
    if (!foldedSingle || wordCnt === 0) {
      results[i] = {
        status: "skip",
        score: 0,
        zh: "",
        scriptId: "",
        scriptIds: [],
        turnId: "",
        speaker: "",
        scriptOrig: "",
        scriptZh: "",
        pairIdx: -1
      };
      i++;
      continue;
    }

    const singleBest = findBestPair(foldedSingle, usedIds, lastMatchedPairIdx);

    // Try 2-cue and 3-cue merged windows if adjacent cues are close in time (<= 0.85s)
    let bestMerged = null;
    if (!singleBest || singleBest.score < 0.86) {
      for (let span = 2; span <= 3 && i + span <= total; span++) {
        let gapOk = true;
        if (cueMeta) {
          for (let g = 0; g < span - 1; g++) {
            const a = cueMeta[i + g];
            const b = cueMeta[i + g + 1];
            if (a && b && Number.isFinite(a.end) && Number.isFinite(b.start) && b.start - a.end > 0.85) {
              gapOk = false;
              break;
            }
          }
        }
        if (!gapOk) break;

        const pieces = origLines.slice(i, i + span);
        const foldedMerged = foldForeignText(pieces.join(" "));
        const mergedCand = findBestPair(foldedMerged, usedIds, lastMatchedPairIdx);
        const mergedLenOk =
          mergedCand && mergedCand.metrics.lenRatio >= 0.76 && mergedCand.metrics.lenRatio <= 1.32;
        if (
          mergedCand &&
          mergedCand.score >= 0.75 &&
          (mergedLenOk || mergedCand.score >= 0.88) &&
          mergedCand.score > (singleBest?.score || 0) + 0.08
        ) {
          const cueDurations = cueMeta
            ? Array.from({ length: span }, (_, k) => {
                const cm = cueMeta[i + k];
                return cm && Number.isFinite(cm.start) && Number.isFinite(cm.end) && cm.end > cm.start
                  ? cm.end - cm.start
                  : 0;
              })
            : null;
          const splitZh = splitZhProportionally(mergedCand.pair.zh, pieces, cueDurations);
          if (splitZh) {
            bestMerged = { span, cand: mergedCand, splitZh };
          }
        }
      }
    }

    if (bestMerged) {
      const { span, cand, splitZh } = bestMerged;
      cand.pair.ids.forEach((id) => usedIds.add(id));
      lastMatchedPairIdx = cand.pair.idx;
      for (let k = 0; k < span; k++) {
        results[i + k] = {
          status: "matched",
          score: Number(cand.score.toFixed(3)),
          zh: splitZh[k],
          scriptId: cand.pair.id,
          scriptIds: cand.pair.ids,
          turnId: cand.pair.turnId || cand.pair.id,
          speaker: cand.pair.speaker || "",
          scriptOrig: cand.pair.orig,
          scriptZh: cand.pair.zh,
          pairIdx: cand.pair.idx
        };
      }
      i += span;
      continue;
    }

    const matchThresh = wordCnt <= 2 ? 0.82 : 0.70;
    const lenRatioOk = singleBest && singleBest.metrics.lenRatio >= 0.74 && singleBest.metrics.lenRatio <= 1.35;
    const isHighMatch =
      singleBest &&
      ((singleBest.score >= matchThresh && (lenRatioOk || singleBest.score >= 0.88)) ||
        (wordCnt >= 4 && singleBest.metrics.containment >= 0.85 && lenRatioOk));

    if (isHighMatch) {
      singleBest.pair.ids.forEach((id) => usedIds.add(id));
      lastMatchedPairIdx = singleBest.pair.idx;
      results[i] = {
        status: "matched",
        score: Number(singleBest.score.toFixed(3)),
        zh: singleBest.pair.zh,
        scriptId: singleBest.pair.id,
        scriptIds: singleBest.pair.ids,
        turnId: singleBest.pair.turnId || singleBest.pair.id,
        speaker: singleBest.pair.speaker || "",
        scriptOrig: singleBest.pair.orig,
        scriptZh: singleBest.pair.zh,
        pairIdx: singleBest.pair.idx
      };
    } else if (
      singleBest &&
      (singleBest.score >= 0.45 ||
        (wordCnt >= 3 && singleBest.metrics.containment >= 0.78 && singleBest.metrics.lenRatio >= 0.25))
    ) {
      results[i] = {
        status: "partial",
        score: Number(singleBest.score.toFixed(3)),
        zh: "",
        scriptId: singleBest.pair.id,
        scriptIds: singleBest.pair.ids,
        turnId: singleBest.pair.turnId || singleBest.pair.id,
        speaker: singleBest.pair.speaker || "",
        scriptOrig: singleBest.pair.orig,
        scriptZh: singleBest.pair.zh,
        pairIdx: singleBest.pair.idx
      };
    } else {
      results[i] = {
        status: wordCnt >= 3 ? "deviated" : "partial",
        score: singleBest ? Number(singleBest.score.toFixed(3)) : 0,
        zh: "",
        scriptId: singleBest?.pair?.id || "",
        scriptIds: singleBest?.pair?.ids || [],
        turnId: singleBest?.pair?.turnId || "",
        speaker: singleBest?.pair?.speaker || "",
        scriptOrig: singleBest?.pair?.orig || "",
        scriptZh: singleBest?.pair?.zh || "",
        pairIdx: singleBest?.pair?.idx ?? -1
      };
    }
    i++;
  }

  return results;
}

/**
 * Identify which script episode matches spoken Whisper cues when folder/file names lack episode numbers.
 * Returns `{ epKey, epNum, epObj, hits }` on high-confidence unique match, else `null`.
 */
export function detectScriptEpisodeByCues(origLines, scriptEpisodes) {
  if (!Array.isArray(origLines) || !scriptEpisodes || typeof scriptEpisodes !== "object") return null;

  const queries = [];
  for (const raw of origLines) {
    const folded = foldForeignText(raw);
    if (!folded) continue;
    const words = getWordTokens(folded);
    if (words.length >= 3 || folded.length >= 12) {
      queries.push(folded);
      if (queries.length >= 10) break;
    }
  }
  if (queries.length === 0) return null;

  const ranked = [];
  for (const [epKey, epObj] of Object.entries(scriptEpisodes)) {
    const pairs = epObj?.pairs;
    if (!Array.isArray(pairs) || pairs.length === 0) continue;
    const foldedPairs = [];
    for (let i = 0; i < pairs.length; i++) {
      const f = foldForeignText(pairs[i].orig);
      if (f.length >= 4) foldedPairs.push(f);
      const tid = pairs[i].turnId;
      if (tid) {
        let comb = pairs[i].orig;
        for (let span = 2; span <= 3 && i + span - 1 < pairs.length; span++) {
          if (pairs[i + span - 1].turnId !== tid) break;
          comb += " " + pairs[i + span - 1].orig;
          const fc = foldForeignText(comb);
          if (fc.length >= 4) foldedPairs.push(fc);
        }
      }
    }
    let hits = 0;
    let sumScore = 0;
    let bestSingleScore = 0;

    for (const q of queries) {
      let bestM = null;
      let bestScore = 0;
      for (const pf of foldedPairs) {
        const m = computeForeignSimilarity(q, pf);
        if (m.score > bestScore) {
          bestScore = m.score;
          bestM = m;
        }
      }
      if (bestScore > bestSingleScore) bestSingleScore = bestScore;
      const isHit = bestM && (bestScore >= 0.72 || (q.length >= 12 && bestM.containment >= 0.85));
      if (isHit) {
        hits++;
        sumScore += bestScore;
      }
    }

    if (hits > 0) {
      ranked.push({ epKey, epObj, hits, sumScore, bestSingleScore });
    }
  }

  if (ranked.length === 0) return null;
  ranked.sort((a, b) => b.hits - a.hits || b.sumScore - a.sumScore);
  const best = ranked[0];
  const runnerUpHits = ranked[1]?.hits || 0;

  if (best.hits >= 2 && best.hits >= runnerUpHits + 1) {
    return { epKey: best.epKey, epNum: best.epObj.epNum, epObj: best.epObj, hits: best.hits };
  }
  if (best.hits === 1 && queries.length <= 2 && best.bestSingleScore >= 0.85 && runnerUpHits === 0) {
    return { epKey: best.epKey, epNum: best.epObj.epNum, epObj: best.epObj, hits: best.hits };
  }
  return null;
}

/**
 * Strictly isolated per-drama bilingual script storage.
 * - Never falls back to a global "__default" key across dramas.
 * - Allows a single pre-drama script imported on an empty workbench
 *   to be claimed once by the first loaded drama, then cleared.
 */
function stripFlowFromScript(parsedScript) {
  if (!parsedScript || !parsedScript.episodes) return parsedScript;
  const slimEps = {};
  for (const [k, ep] of Object.entries(parsedScript.episodes)) {
    if (!ep) continue;
    const { flow, ...rest } = ep;
    slimEps[k] = rest;
  }
  return { ...parsedScript, episodes: slimEps };
}

/**
 * Builds an ordered timeline model interleaving scene headings, △ action lines,
 * dialogue pairs, and matched/unmatched recognized video subtitle cues.
 * Ensures zero duplicate DOM IDs (isPrimaryCueDom) and zero hidden extra cues.
 */
export function buildScriptTimelineViewModel(epObj, clips = [], options = {}) {
  const activeClipIndex = Number.isInteger(options?.activeClipIndex) ? options.activeClipIndex : -1;
  const pairs = epObj && Array.isArray(epObj.pairs) ? epObj.pairs : [];
  const pairById = new Map();
  for (const p of pairs) {
    if (p && p.id) pairById.set(p.id, p);
  }

  const cuesByScriptId = new Map();
  const allCues = [];
  (Array.isArray(clips) ? clips : []).forEach((clip, clipIdx) => {
    const cues = clip && Array.isArray(clip.cues) ? clip.cues : [];
    cues.forEach((cue, cueIdx) => {
      const ref = { clipIdx, cueIdx, cue, clipName: clip.name || "", key: `${clipIdx}:${cueIdx}` };
      allCues.push(ref);
      const sm = cue && cue.scriptMatch;
      if (!sm) return;
      const isLinkable = sm.status === "matched" || (sm.status === "partial" && Boolean(sm.scriptId));
      if (!isLinkable) return;
      const ids = Array.isArray(sm.scriptIds) && sm.scriptIds.length > 0
        ? sm.scriptIds
        : sm.scriptId
          ? [sm.scriptId]
          : [];
      for (const sid of ids) {
        if (!sid) continue;
        if (!cuesByScriptId.has(sid)) {
          cuesByScriptId.set(sid, [ref]);
        } else {
          const arr = cuesByScriptId.get(sid);
          if (!arr.some((x) => x.key === ref.key)) arr.push(ref);
        }
      }
    });
  });

  const hasFlow = Boolean(epObj && Array.isArray(epObj.flow) && epObj.flow.length > 0);
  const flowSeq = hasFlow
    ? epObj.flow
    : pairs.map((p) => ({ kind: "turn", turnId: p.turnId || p.id, pairIds: [p.id] }));

  const rows = [];
  const placedCueKeys = new Set();
  const primaryAssignedKeys = new Set();
  const placedPairIds = new Set();
  let matchedCount = 0;

  for (const entry of flowSeq) {
    if (!entry) continue;
    if (entry.kind === "scene" || entry.kind === "action") {
      if (entry.text) rows.push({ kind: entry.kind, text: entry.text });
      continue;
    }
    if (entry.kind === "turn" && Array.isArray(entry.pairIds)) {
      for (const pid of entry.pairIds) {
        const pair = pairById.get(pid);
        if (!pair || placedPairIds.has(pid)) continue;
        placedPairIds.add(pid);
        const matches = cuesByScriptId.get(pid) || [];
        const primaryMatch =
          (activeClipIndex >= 0 ? matches.find((m) => m.clipIdx === activeClipIndex) : null) ||
          matches[0] ||
          null;
        let isPrimaryCueDom = false;
        if (matches.length > 0) {
          matchedCount++;
          for (const m of matches) placedCueKeys.add(m.key);
          if (primaryMatch && !primaryAssignedKeys.has(primaryMatch.key)) {
            primaryAssignedKeys.add(primaryMatch.key);
            isPrimaryCueDom = true;
          }
        }
        rows.push({
          kind: "dialogue",
          pairId: pair.id,
          speaker: pair.speaker || "",
          zh: pair.zh || "",
          orig: pair.orig || "",
          matched: matches.length > 0,
          matchStatus: primaryMatch?.cue?.scriptMatch?.status || "",
          clipIdx: primaryMatch ? primaryMatch.clipIdx : -1,
          cueIdx: primaryMatch ? primaryMatch.cueIdx : -1,
          cue: primaryMatch ? primaryMatch.cue : null,
          matches,
          cueKeys: matches.map((m) => m.key),
          isPrimaryCueDom
        });
      }
    }
  }

  const extras = allCues.filter((r) => !placedCueKeys.has(r.key));
  if (extras.length > 0) {
    rows.push({ kind: "scene", text: "未对应剧本的识别台词" });
    for (const ex of extras) {
      rows.push({
        kind: "extra_cue",
        clipIdx: ex.clipIdx,
        cueIdx: ex.cueIdx,
        cue: ex.cue,
        isPrimaryCueDom: true
      });
    }
  }

  return {
    rows,
    matchedCount,
    totalPairs: pairs.length,
    hasFlow
  };
}

export function createDramaScriptStore({ storage = null, keyPrefix = "drama_cloud_script_v1_" } = {}) {
  const byDrama = new Map();
  let pendingUnassigned = null;

  function normalizeName(dramaName) {
    return String(dramaName || "").trim();
  }

  function getStorageKey(dramaName) {
    const cleanName = normalizeName(dramaName);
    return cleanName ? `${keyPrefix}${cleanName}` : "";
  }

  function load(dramaName) {
    const cleanName = normalizeName(dramaName);
    if (!cleanName) {
      return pendingUnassigned;
    }
    if (byDrama.has(cleanName)) {
      return byDrama.get(cleanName);
    }

    let loaded = null;
    if (storage && typeof storage.getItem === "function") {
      try {
        const raw = storage.getItem(getStorageKey(cleanName));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.episodes && parsed.totalEpisodes > 0) {
            loaded = parsed;
          }
        }
      } catch {
        loaded = null;
      }
    }

    if (!loaded && pendingUnassigned) {
      loaded = pendingUnassigned;
      pendingUnassigned = null;
      if (storage && typeof storage.setItem === "function") {
        try {
          storage.setItem(getStorageKey(cleanName), JSON.stringify(loaded));
        } catch {
          // Ignore quota errors; kept in memory for this drama
        }
      }
    }

    byDrama.set(cleanName, loaded);
    return loaded;
  }

  function save(dramaName, parsedScript) {
    const cleanName = normalizeName(dramaName);
    if (!cleanName) {
      pendingUnassigned = parsedScript || null;
      return;
    }
    pendingUnassigned = null;
    byDrama.set(cleanName, parsedScript || null);
    if (storage && typeof storage.setItem === "function") {
      try {
        if (parsedScript) {
          storage.setItem(getStorageKey(cleanName), JSON.stringify(parsedScript));
        } else {
          storage.removeItem(getStorageKey(cleanName));
        }
      } catch {
        // Quota fallback: retry saving without flow metadata so script pairs stay persisted
        if (parsedScript) {
          try {
            storage.setItem(getStorageKey(cleanName), JSON.stringify(stripFlowFromScript(parsedScript)));
          } catch {
            // Keep safely in memory for this drama
          }
        }
      }
    }
  }

  function clear(dramaName) {
    const cleanName = normalizeName(dramaName);
    if (!cleanName) {
      pendingUnassigned = null;
      return;
    }
    byDrama.set(cleanName, null);
    if (storage && typeof storage.removeItem === "function") {
      try {
        storage.removeItem(getStorageKey(cleanName));
      } catch {
        // Ignore storage errors
      }
    }
  }

  return { getStorageKey, load, save, clear };
}
