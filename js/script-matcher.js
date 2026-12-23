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
  const s = String(label || "").trim();
  if (!s) return null;

  let m = s.match(/第\s*(\d{1,3})\s*[集话回幕]/);
  if (m) return parseInt(m[1], 10);

  m = s.match(/第\s*([零〇一二两三四五六七八九十百]{1,6})\s*[集话回幕]/);
  if (m) return chineseNumToInt(m[1]);

  m = s.match(/(?:^|[\s_\-【\[(])(?:ep|episode|episodio|cap[ií]tulo|e)\s*\.?\s*(\d{1,3})(?=$|[\s_\-】\])：:.])/i);
  if (m) return parseInt(m[1], 10);

  m = s.match(/^0*(\d{1,3})(?:$|[\s_\-集])/);
  if (m) return parseInt(m[1], 10);

  return null;
}

/* ---------------- Pure Browser/Node DOCX Extractor (Zero Dependencies) ---------------- */
async function inflateRawBytes(compressedUint8) {
  if (typeof DecompressionStream !== "undefined") {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedUint8);
    writer.close();
    const chunks = [];
    const reader = ds.readable.getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
    const out = new Uint8Array(totalLen);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out;
  }
  throw new Error("当前浏览器不支持 DecompressionStream，请另存为 .txt 导入");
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

    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name === "word/document.xml") {
      const lNameLen = view.getUint16(localOff + 26, true);
      const lExtraLen = view.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const compSlice = bytes.subarray(dataStart, dataStart + compSize);
      const xmlBytes = compMethod === 8 ? await inflateRawBytes(compSlice) : compSlice;
      const xml = decoder.decode(xmlBytes);

      const paras = [];
      const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
      let m;
      while ((m = pRe.exec(xml)) !== null) {
        const inner = m[1]
          .replace(/<w:tab\b[^>]*\/>/g, "\t")
          .replace(/<w:br\b[^>]*\/>/g, "\n")
          .replace(/<[^>]+>/g, "");
        const decoded = decodeXmlEntities(inner).trim();
        if (decoded) paras.push(decoded);
      }
      return paras.join("\n");
    }

    p += 46 + nameLen + extraLen + commentLen;
  }

  throw new Error(".docx 中未找到正文 word/document.xml");
}

/* ---------------- Bilingual Script Parser ---------------- */
function countHanzi(s) {
  return (String(s || "").match(/[\u4e00-\u9fff]/g) || []).length;
}

function countLatinLetters(s) {
  return (String(s || "").match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;
}

function isChineseDominant(s) {
  const hz = countHanzi(s);
  const lat = countLatinLetters(s);
  return hz >= 2 && hz * 2 >= lat;
}

function isForeignDominant(s) {
  const hz = countHanzi(s);
  const lat = countLatinLetters(s);
  if (lat < 3 || hz > 2) return false;
  const words = (String(s || "").match(/[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/g) || []).length;
  return words >= 2 || lat >= 6 || /[¡¿]/.test(s);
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
    const left = braceMatch[1].trim();
    const right = braceMatch[2].trim();
    if (isForeignDominant(left) && isChineseDominant(right)) {
      return { speaker, orig: left, zh: right };
    }
    if (isChineseDominant(left) && isForeignDominant(right)) {
      return { speaker, zh: left, orig: right };
    }
  }

  // Case D1: "中文台词（Foreign dialogue）" or "Foreign dialogue（中文台词）"
  const tailParenMatch = body.match(/^(.+?)\s*[（(]([^（）()]+)[）)]\s*$/);
  if (tailParenMatch) {
    const left = tailParenMatch[1].trim();
    const right = tailParenMatch[2].trim();
    if (isChineseDominant(left) && isForeignDominant(right)) {
      return { speaker, zh: left, orig: right };
    }
    if (isForeignDominant(left) && isChineseDominant(right)) {
      return { speaker, orig: left, zh: right };
    }
  }

  return null;
}

function isEpisodeHeaderLine(line) {
  const s = String(line || "").trim();
  if (!s || s.length > 90) return null;
  if (/^[△▲▶★•]/.test(s)) return null;

  let m = s.match(/^第\s*(\d{1,3})\s*集(?:\s|$|[：:·\-—])/);
  if (m) return { epNum: parseInt(m[1], 10), title: s, isForeign: false };

  m = s.match(/^第\s*([零〇一二两三四五六七八九十百]{1,6})\s*集(?:\s|$|[：:·\-—])/);
  if (m) {
    const num = chineseNumToInt(m[1]);
    if (num) return { epNum: num, title: s, isForeign: false };
  }

  m = s.match(/^(?:Episodio|Episode|EP|Cap[ií]tulo)\s*\.?\s*(\d{1,3})(?:\s|$|[：:·\-—])/i);
  if (m) return { epNum: parseInt(m[1], 10), title: s, isForeign: true };

  return null;
}

function isIgnorableMetaLine(line) {
  const s = String(line || "").trim();
  if (!s) return true;
  if (/^[△▲▶]/.test(s)) return true;
  if (/^\d{1,3}-\d{1,3}\s+/.test(s)) return true; // Scene header e.g. "1-1 夜 内 ..."
  if (/^(出场人物|人物|场景|时间|地点|本集|字幕|画外字幕|Personajes|Escena|Lugar|Subt[ií]tulos?|Texto en pantalla|Nota|Leyenda|图例|类型|体量|语言|版本|一句话故事)\s*[：:]/i.test(s)) {
    return true;
  }
  if (/^[【\[](?:场景|镜头|画面|字幕|片尾|片头|过渡|转场|音效)/.test(s)) return true;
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

  if (zhParts.length >= 2 && zhParts.length === origParts.length && zhParts.length <= 8) {
    for (let k = 0; k < zhParts.length; k++) {
      epObj.pairs.push({
        id: `${turnId}_s${k + 1}`,
        turnId,
        speaker: speaker || "",
        orig: origParts[k],
        zh: zhParts[k]
      });
    }
    epObj.turns.push({ turnId, speaker: speaker || "", orig, zh });
    return;
  }

  epObj.pairs.push({
    id: `${turnId}_s1`,
    turnId,
    speaker: speaker || "",
    orig,
    zh
  });
  epObj.turns.push({ turnId, speaker: speaker || "", orig, zh });
}

export function parseBilingualScriptText(rawText, fileName = "") {
  const lines = String(rawText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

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
        turns: []
      };
    } else if (title && isChineseDominant(title) && !isChineseDominant(episodes[key].title)) {
      episodes[key].title = title;
    }
    return episodes[key];
  };

  let pendingZh = null; // { speaker, text }
  let pendingForeign = null; // { speaker, text }

  const flushPendingPair = () => {
    if (currentEp && pendingZh && pendingForeign) {
      turnCounter++;
      pushTurnPairs(
        currentEp,
        pendingZh.speaker || pendingForeign.speaker || "",
        pendingZh.text,
        pendingForeign.text,
        turnCounter
      );
      pendingZh = null;
      pendingForeign = null;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Check episode header
    const epHdr = isEpisodeHeaderLine(line);
    if (epHdr) {
      flushPendingPair();
      pendingZh = null;
      pendingForeign = null;
      currentEp = ensureEpisode(epHdr.epNum, epHdr.isForeign ? "" : epHdr.title);
      turnCounter = currentEp.turns.length;
      continue;
    }

    // Skip front-matter before Episode 1 unless no episode headers exist in entire file
    if (!currentEp) {
      continue;
    }

    if (isIgnorableMetaLine(line)) {
      pendingZh = null;
      pendingForeign = null;
      continue;
    }

    // Format D: Same-line bilingual dialogue ("角色：中文（外语）" or "角色：{外语}（中文）")
    const sameLine = parseSameLineBilingualDialogue(line);
    if (sameLine) {
      flushPendingPair();
      pendingZh = null;
      pendingForeign = null;
      turnCounter++;
      pushTurnPairs(currentEp, sameLine.speaker, sameLine.zh, sameLine.orig, turnCounter);
      continue;
    }

    // Format C: Tab or " | " or " => " separated bilingual row
    if (line.includes("\t") || /\s+\|\s+/.test(line) || /\s*=>\s*/.test(line)) {
      const cols = line
        .split(/\t|\s+\|\s+|\s*=>\s*/)
        .map((c) => c.trim())
        .filter(Boolean);
      if (cols.length >= 2) {
        const zhCol = cols.find((c) => isChineseDominant(c));
        const fgCol = cols.find((c) => isForeignDominant(c));
        if (zhCol && fgCol) {
          turnCounter++;
          pushTurnPairs(currentEp, "", zhCol, fgCol, turnCounter);
          pendingZh = null;
          pendingForeign = null;
          continue;
        }
      }
    }

    // Format A: 4-line speaker header + dialogue block
    const spkHdr = parseSpeakerHeaderLine(line);
    if (spkHdr && i + 1 < lines.length) {
      const nextLine = lines[i + 1];
      if (!isEpisodeHeaderLine(nextLine) && !isIgnorableMetaLine(nextLine) && !parseSpeakerHeaderLine(nextLine)) {
        if (isChineseDominant(nextLine)) {
          pendingZh = { speaker: spkHdr.speaker, text: nextLine };
          if (pendingForeign) flushPendingPair();
          i++;
          continue;
        }
        if (isForeignDominant(nextLine)) {
          pendingForeign = { speaker: spkHdr.speaker, text: nextLine };
          if (pendingZh) flushPendingPair();
          i++;
          continue;
        }
      }
    }
    if (spkHdr) {
      continue;
    }

    // Format B: inline "Speaker: text"
    const inline = parseInlineSpeakerDialogue(line);
    if (inline) {
      if (isChineseDominant(inline.text)) {
        pendingZh = { speaker: inline.speaker, text: inline.text };
        if (pendingForeign) flushPendingPair();
        continue;
      }
      if (isForeignDominant(inline.text)) {
        pendingForeign = { speaker: inline.speaker, text: inline.text };
        if (pendingZh) flushPendingPair();
        continue;
      }
    }

    // Plain alternating bilingual lines inside an episode
    if (isChineseDominant(line)) {
      pendingZh = { speaker: "", text: line };
      if (pendingForeign) flushPendingPair();
    } else if (isForeignDominant(line)) {
      pendingForeign = { speaker: "", text: line };
      if (pendingZh) flushPendingPair();
    }
  }
  flushPendingPair();

  // Fallback for single-episode pasted script without any "第N集" header
  const epKeys = Object.keys(episodes);
  if (epKeys.length === 0 && lines.length >= 2) {
    const ep1 = ensureEpisode(1, "第1集");
    let pZh = null;
    let pFg = null;
    let tc = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (isIgnorableMetaLine(line)) continue;
      const sameLine = parseSameLineBilingualDialogue(line);
      if (sameLine) {
        tc++;
        pushTurnPairs(ep1, sameLine.speaker, sameLine.zh, sameLine.orig, tc);
        pZh = null;
        pFg = null;
        continue;
      }
      if (line.includes("\t")) {
        const cols = line.split("\t").map((c) => c.trim()).filter(Boolean);
        const z = cols.find((c) => isChineseDominant(c));
        const f = cols.find((c) => isForeignDominant(c));
        if (z && f) {
          tc++;
          pushTurnPairs(ep1, "", z, f, tc);
          continue;
        }
      }
      const spk = parseSpeakerHeaderLine(line);
      if (spk && i + 1 < lines.length) {
        const nxt = lines[i + 1];
        if (isChineseDominant(nxt)) {
          pZh = { speaker: spk.speaker, text: nxt };
          if (pFg) {
            tc++;
            pushTurnPairs(ep1, pZh.speaker || pFg.speaker, pZh.text, pFg.text, tc);
            pZh = null;
            pFg = null;
          }
          i++;
          continue;
        }
        if (isForeignDominant(nxt)) {
          pFg = { speaker: spk.speaker, text: nxt };
          if (pZh) {
            tc++;
            pushTurnPairs(ep1, pZh.speaker || pFg.speaker, pZh.text, pFg.text, tc);
            pZh = null;
            pFg = null;
          }
          i++;
          continue;
        }
      }
      if (spk) {
        continue;
      }
      const inl = parseInlineSpeakerDialogue(line);
      const txt = inl ? inl.text : line;
      const spName = inl ? inl.speaker : "";
      if (isChineseDominant(txt)) {
        pZh = { speaker: spName, text: txt };
        if (pFg) {
          tc++;
          pushTurnPairs(ep1, pZh.speaker || pFg.speaker, pZh.text, pFg.text, tc);
          pZh = null;
          pFg = null;
        }
      } else if (isForeignDominant(txt)) {
        pFg = { speaker: spName, text: txt };
        if (pZh) {
          tc++;
          pushTurnPairs(ep1, pZh.speaker || pFg.speaker, pZh.text, pFg.text, tc);
          pZh = null;
          pFg = null;
        }
      }
    }
  }

  const finalEpKeys = Object.keys(episodes).filter((k) => episodes[k].pairs.length > 0);
  const cleanedEpisodes = {};
  let totalPairs = 0;
  for (const k of finalEpKeys) {
    cleanedEpisodes[k] = episodes[k];
    totalPairs += episodes[k].pairs.length;
  }

  return {
    title: String(fileName || "双语剧本").replace(/\.[^.]+$/, ""),
    fileName: fileName || "",
    totalEpisodes: finalEpKeys.length,
    totalPairs,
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
