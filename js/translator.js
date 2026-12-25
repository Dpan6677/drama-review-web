import { alignCuesWithBilingualScript } from "./script-matcher.js?v=41";

const CACHE_KEY = "drama_pure_trans_cache_v4";
const LLM_CONFIG_KEY = "drama_cloud_llm_config_v1";
const CONCURRENCY = 2;
const MAX_CACHE_ENTRIES = 3500;
const CHANNEL_COOLDOWN_MS = 15000;
const LLM_BATCH_SIZE = 20;

export const LLM_PRESETS = {
  deepseek: {
    name: "DeepSeek 官方（高性价比推荐）",
    apiUrl: "https://api.deepseek.com/chat/completions",
    model: "deepseek-chat"
  },
  gemini: {
    name: "Google Gemini（有免费额度）",
    apiUrl: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    model: "gemini-2.5-flash"
  },
  siliconflow: {
    name: "硅基流动 SiliconFlow（国内直连）",
    apiUrl: "https://api.siliconflow.cn/v1/chat/completions",
    model: "Qwen/Qwen2.5-7B-Instruct"
  },
  doubao: {
    name: "火山方舟 / 豆包（国内直连）",
    apiUrl: "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
    model: "doubao-1-5-pro-32k-250115"
  },
  openai: {
    name: "OpenAI 官方",
    apiUrl: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4o-mini"
  },
  custom: {
    name: "自定义 OpenAI 兼容接口",
    apiUrl: "",
    model: ""
  }
};

let memCache = null;

function isStaticCloudHost() {
  return (
    typeof location !== "undefined" &&
    /\.(github\.io|pages\.dev|netlify\.app|vercel\.app)$/i.test(location.hostname || "")
  );
}

const channelHealth = {
  localProxy: { failures: 0, cooldownUntil: 0, disabled: isStaticCloudHost() },
  googleGtx: { failures: 0, cooldownUntil: 0, disabled: false },
  googleDict: { failures: 0, cooldownUntil: 0, disabled: false },
  myMemory: { failures: 0, cooldownUntil: 0, disabled: false }
};

let lastTranslateStats = {
  total: 0,
  translated: 0,
  failed: 0,
  activeChannel: "",
  llmFallbackError: "",
  scriptMatched: 0,
  scriptMatches: []
};

export function resetChannelHealth() {
  channelHealth.localProxy = { failures: 0, cooldownUntil: 0, disabled: isStaticCloudHost() };
  channelHealth.googleGtx = { failures: 0, cooldownUntil: 0, disabled: false };
  channelHealth.googleDict = { failures: 0, cooldownUntil: 0, disabled: false };
  channelHealth.myMemory = { failures: 0, cooldownUntil: 0, disabled: false };
}

function isChannelAvailable(key) {
  const h = channelHealth[key];
  if (!h || h.disabled) return false;
  if (h.cooldownUntil && Date.now() < h.cooldownUntil) return false;
  return true;
}

export function getLastTranslateStats() {
  return { ...lastTranslateStats };
}

/* ---------------- LLM Config Management ---------------- */
export function normalizeLlmApiUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

export function getLlmConfig() {
  const def = LLM_PRESETS.deepseek;
  const fallback = {
    enabled: false,
    provider: "deepseek",
    apiUrl: def.apiUrl,
    model: def.model,
    apiKey: "",
    glossary: "",
    styleHint: ""
  };
  try {
    if (typeof localStorage === "undefined") return fallback;
    const raw = localStorage.getItem(LLM_CONFIG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return fallback;
    return {
      enabled: Boolean(parsed.enabled),
      provider: LLM_PRESETS[parsed.provider] ? parsed.provider : "custom",
      apiUrl: String(parsed.apiUrl || def.apiUrl).trim(),
      model: String(parsed.model || def.model).trim(),
      apiKey: String(parsed.apiKey || "").trim(),
      glossary: String(parsed.glossary || ""),
      styleHint: String(parsed.styleHint || "").trim()
    };
  } catch {
    return fallback;
  }
}

export function saveLlmConfig(partial = {}) {
  const cur = getLlmConfig();
  const next = {
    ...cur,
    ...partial,
    enabled: typeof partial.enabled === "boolean" ? partial.enabled : cur.enabled,
    provider: partial.provider ? (LLM_PRESETS[partial.provider] ? partial.provider : "custom") : cur.provider,
    apiUrl: normalizeLlmApiUrl(partial.apiUrl !== undefined ? partial.apiUrl : cur.apiUrl),
    model: String(partial.model !== undefined ? partial.model : cur.model).trim(),
    apiKey: String(partial.apiKey !== undefined ? partial.apiKey : cur.apiKey).trim(),
    glossary: String(partial.glossary !== undefined ? partial.glossary : cur.glossary),
    styleHint: String(partial.styleHint !== undefined ? partial.styleHint : cur.styleHint).trim()
  };
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(LLM_CONFIG_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function isLlmActive(cfg = getLlmConfig()) {
  return Boolean(cfg && cfg.enabled && cfg.apiKey && cfg.apiUrl && cfg.model);
}

/* ---------------- Normalization, Validation & Drama Polish ---------------- */
const ACRONYM_ONLY_RE = /^(OK|VIP|CEO|AI|TV|DJ|ID|APP|DNA|SOS|PDF|PPT)$/i;
const EN_FUNCTION_WORDS_RE =
  /\b(the|and|you|your|that|this|with|from|have|will|would|could|should|what|why|where|when|please|sorry|stop|wait|leave|because|really|never|always|nothing|everything|don't|can't|won't|isn't|aren't|didn't)\b/gi;
const ABBR_END_RE = /\b(Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Srta|St|vs|etc)\.$/i;

export function normalizeSourceForTranslate(text) {
  let out = String(text || "")
    .replace(/([¿¡])\s+/g, "$1")
    .replace(/\s+([?!.,;:])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  if (!out) return "";

  const hasLower = /[a-záéíóúüñ]/.test(out);
  const upperLetters = (out.match(/[A-ZÁÉÍÓÚÜÑ]/g) || []).length;
  if (out.length >= 6 && !hasLower && upperLetters >= 4 && !ACRONYM_ONLY_RE.test(out)) {
    const lower = out.toLowerCase();
    out = lower.replace(/([a-záéíóúüñ])/, (m) => m.toUpperCase());
  }
  return out;
}

export function polishDramaChinese(text, targetLang = "zh-CN") {
  let out = String(text || "").trim();
  if (!out) return "";
  const base = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  if (base !== "zh") return out;

  // Collapse spaces inserted between Chinese characters (safe across all JS engines)
  let prev = "";
  while (out !== prev) {
    prev = out;
    out = out.replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, "$1$2");
  }

  // Normalize ASCII sentence punctuation adjacent to CJK characters into full-width
  out = out
    .replace(/([\u4e00-\u9fff])[ \t]*\?+/g, "$1？")
    .replace(/([\u4e00-\u9fff])[ \t]*!+/g, "$1！")
    .replace(/([\u4e00-\u9fff])[ \t]*,+/g, "$1，")
    .replace(/([\u4e00-\u9fff])[ \t]*;+/g, "$1；")
    .replace(/([\u4e00-\u9fff])[ \t]*:+/g, "$1：")
    .replace(/\s+([，。！？；：、])/g, "$1")
    .replace(/([，。！？；：])\s+(?=[\u4e00-\u9fff])/g, "$1");

  // Deduplicate repeated Chinese punctuation while leaving ellipsis (...) / …… intact
  out = out
    .replace(/，{2,}/g, "，")
    .replace(/。{2,}/g, "。")
    .replace(/！{2,}/g, "！")
    .replace(/？{2,}/g, "？");

  return out.trim();
}

export function isSuspiciousTranslation(orig, tr, targetLang) {
  const o = String(orig || "").trim();
  const t = String(tr || "").trim();
  if (!t) return true;
  if (/\uFFFD|<html|<body/i.test(t)) return true;
  if (/[ÃÂâ€è¯ç¨]{3,}/.test(t)) return true;
  if (/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(t)) return true;

  const base = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  const origHasLatinWords = /[A-Za-zÀ-ÖØ-öø-ÿ]{3,}/.test(o);
  const isAcronym = ACRONYM_ONLY_RE.test(o);

  if (base === "zh" && origHasLatinWords && !isAcronym) {
    const hanziCount = (t.match(/[\u4e00-\u9fff]/g) || []).length;
    if (hanziCount === 0) return true;
    const fnWordHits = (t.match(EN_FUNCTION_WORDS_RE) || []).length;
    if (fnWordHits >= 3) return true;
  }

  return false;
}

/* ---------------- Cross-Cue Sentence Merging & Splitting ---------------- */
function hasTerminalPunctuation(text) {
  const t = String(text || "").trim();
  if (!t) return true;
  if (!/[.!?。！？…]$/.test(t)) return false;
  if (ABBR_END_RE.test(t)) return false;
  return true;
}

export function groupIncompleteCueIndices(lines, cueMeta = null) {
  const total = Array.isArray(lines) ? lines.length : 0;
  if (total === 0) return [];

  const groups = [];
  let curGroup = [0];
  let curText = normalizeSourceForTranslate(lines[0]);

  for (let i = 1; i < total; i++) {
    const nextText = normalizeSourceForTranslate(lines[i]);
    const prevMeta = cueMeta && cueMeta[i - 1];
    const nextMeta = cueMeta && cueMeta[i];
    const pauseOk =
      !prevMeta ||
      !nextMeta ||
      !Number.isFinite(prevMeta.end) ||
      !Number.isFinite(nextMeta.start) ||
      nextMeta.start - prevMeta.end <= 1.2;

    const canMerge =
      curGroup.length < 3 &&
      Boolean(curText) &&
      Boolean(nextText) &&
      !hasTerminalPunctuation(curText) &&
      curText.length + 1 + nextText.length <= 160 &&
      pauseOk;

    if (canMerge) {
      curGroup.push(i);
      curText = `${curText} ${nextText}`;
    } else {
      groups.push(curGroup);
      curGroup = [i];
      curText = nextText;
    }
  }
  groups.push(curGroup);
  return groups;
}

const SPLIT_PUNCT_RE = /[，,;；:：、—–。！？!?]/;
const ASCII_ALNUM_RE = /[A-Za-z0-9]/;

export function splitTranslatedMergedSentence(translatedText, origPieces, targetLang = "zh-CN") {
  const m = Array.isArray(origPieces) ? origPieces.length : 0;
  if (m <= 1) return [String(translatedText || "").trim()];

  const clean = polishDramaChinese(translatedText, targetLang);
  if (!clean || clean.length < m * 2) return null;

  const isCjkTarget = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase() === "zh";
  const weights = origPieces.map((p) => Math.max(2, normalizeSourceForTranslate(p).length));
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;

  const splitPoints = [];
  let prevIdx = 0;
  let accumW = 0;

  for (let k = 0; k < m - 1; k++) {
    accumW += weights[k];
    const ratio = accumW / totalW;
    const ideal = Math.round(clean.length * ratio);
    const minIdx = Math.max(prevIdx + 2, ideal - Math.max(3, Math.round(clean.length * 0.32)));
    const maxIdx = Math.min(
      clean.length - 2 * (m - 1 - k),
      ideal + Math.max(3, Math.round(clean.length * 0.32))
    );
    if (minIdx > maxIdx) return null;

    let bestSplit = -1;
    let bestDist = Infinity;

    for (let pos = minIdx; pos <= maxIdx; pos++) {
      const prevChar = clean[pos - 1];
      if (SPLIT_PUNCT_RE.test(prevChar)) {
        const d = Math.abs(pos - ideal);
        if (d < bestDist) {
          bestDist = d;
          bestSplit = pos;
        }
      }
    }

    if (bestSplit < 0 && !isCjkTarget) {
      for (let pos = minIdx; pos <= maxIdx; pos++) {
        if (clean[pos] === " ") {
          const d = Math.abs(pos - ideal);
          if (d < bestDist) {
            bestDist = d;
            bestSplit = pos + 1;
          }
        }
      }
    }

    if (bestSplit < 0) {
      bestSplit = Math.max(minIdx, Math.min(maxIdx, ideal));
      // Avoid slicing mid-word inside ASCII alphanumeric sequences
      while (
        bestSplit < maxIdx &&
        ASCII_ALNUM_RE.test(clean[bestSplit - 1] || "") &&
        ASCII_ALNUM_RE.test(clean[bestSplit] || "")
      ) {
        bestSplit++;
      }
    }

    splitPoints.push(bestSplit);
    prevIdx = bestSplit;
  }

  const out = [];
  let start = 0;
  for (const pt of splitPoints) {
    out.push(clean.slice(start, pt).trim());
    start = pt;
  }
  out.push(clean.slice(start).trim());

  if (out.length !== m || out.some((seg) => !seg)) return null;
  return out;
}

/* ---------------- Cache Management ---------------- */
function hashStr(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function parseCacheKey(key) {
  const parts = String(key || "").split("::");
  if (parts.length === 3) {
    return {
      ns: "legacy",
      sl: parts[0],
      tl: parts[1],
      orig: parts[2]
    };
  }
  if (parts.length >= 4) {
    return {
      ns: parts[0],
      sl: parts[1],
      tl: parts[2],
      orig: parts.slice(3).join("::")
    };
  }
  return null;
}

function loadCache() {
  if (memCache) return memCache;
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CACHE_KEY) : null;
    memCache = raw ? JSON.parse(raw) : {};
    if (!memCache || typeof memCache !== "object") memCache = {};
  } catch {
    memCache = {};
  }
  let changed = false;
  for (const key of Object.keys(memCache)) {
    const parsed = parseCacheKey(key);
    if (!parsed) {
      delete memCache[key];
      changed = true;
      continue;
    }
    const val = memCache[key];
    if (typeof val !== "string" || isSuspiciousTranslation(parsed.orig, val, parsed.tl)) {
      delete memCache[key];
      changed = true;
    }
  }
  if (changed) saveCache();
  return memCache;
}

function saveCache() {
  if (!memCache) return;
  try {
    const keys = Object.keys(memCache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      const trimCount = keys.length - MAX_CACHE_ENTRIES;
      for (let i = 0; i < trimCount; i++) {
        delete memCache[keys[i]];
      }
    }
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CACHE_KEY, JSON.stringify(memCache));
    }
  } catch {
    // Ignore quota exceeded or non-browser runtimes
  }
}

export function clearCachedLines(lines, targetLang) {
  const tl = targetLang || "zh-CN";
  const cache = loadCache();
  const targetSet = new Set();
  for (const line of lines || []) {
    const raw = String(line || "").trim();
    const norm = normalizeSourceForTranslate(raw);
    if (raw) targetSet.add(raw);
    if (norm) targetSet.add(norm);
  }
  if (targetSet.size === 0) return;

  let removed = false;
  for (const key of Object.keys(cache)) {
    const parsed = parseCacheKey(key);
    if (!parsed) continue;
    if (parsed.tl === tl && targetSet.has(parsed.orig)) {
      delete cache[key];
      removed = true;
    }
  }
  if (removed) saveCache();
}

const ES_EMERGENCY_WORDS_RE =
  /\b(que|porque|pero|para|como|por|los|las|una|donde|cuando|quien|todo|nada|siempre|nunca|ahora|muy|estoy|estas|tengo|tienes|quiero|quieres|puedo|vamos|vete|dime|mira|espera|dejame|callate|basta|perdon|gracias|hola|adios|siento|senor|senora|verdad|mentira|culpa|claro|listo|largate)\b/i;

function guessEnOrEs(text) {
  const t = String(text || "");
  if (/[¿¡ñáéíóúü]/i.test(t)) return "es";
  const folded = t.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (ES_EMERGENCY_WORDS_RE.test(folded)) return "es";
  return "en";
}

/**
 * Lightweight script & EN/ES detector.
 * @param {string} text
 * @returns {"zh"|"es"|"en"|"auto"}
 */
export function detectClientLang(text) {
  if (!text) return "auto";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  if (/[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/.test(text)) {
    return guessEnOrEs(text);
  }
  return "auto";
}

function normalizeSourceLang(sourceLang) {
  const s = String(sourceLang || "").trim();
  if (!s || s === "auto") return "auto";
  return s.split(/[-_]/)[0].toLowerCase();
}

function shouldSkipTranslate(text, targetLang, normSl) {
  const trimmed = (text || "").trim();
  if (!trimmed) return true;
  if (/^[\d\s.,!?;:'"()\-–—~…♪♫¿¡]+$/.test(trimmed)) return true;

  const targetBase = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  if (normSl && normSl !== "auto") {
    if (normSl === targetBase) {
      if (normSl === "zh" && targetLang === "zh-TW") return false;
      return true;
    }
    return false;
  }

  if (targetLang === "zh-CN" && /^[\u4e00-\u9fff\s\d.,!?;:'"()\-–—~…]+$/.test(trimmed)) {
    return true;
  }
  return false;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- Free Translation Channels ---------------- */
async function translateViaLocalProxy(text, targetLang, sourceLang) {
  const data = await fetchJsonWithTimeout(
    "/api/translate",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        sl: sourceLang || "auto",
        tl: targetLang
      })
    },
    4500
  );
  if (!data || !data.ok || typeof data.translated !== "string") {
    throw new Error("Proxy unavailable");
  }
  return data.translated.trim();
}

async function translateViaGtx(text, targetLang, sourceLang) {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
    sl
  )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const data = await fetchJsonWithTimeout(url, {}, 6500);
      if (!Array.isArray(data?.[0])) throw new Error("Invalid GTX payload");
      return data[0].map((seg) => seg?.[0] || "").join("").trim();
    } catch (err) {
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      throw err;
    }
  }
  throw new Error("GTX failed");
}

async function translateViaDictChromeEx(text, targetLang, sourceLang) {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(
    sl
  )}&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout(url, {}, 5500);
  if (Array.isArray(data)) {
    const first = data[0];
    if (typeof first === "string") return first.trim();
    if (Array.isArray(first) && typeof first[0] === "string") return first[0].trim();
  }
  throw new Error("Invalid clients5 payload");
}

function mapToMyMemoryCode(code, isTarget = false) {
  if (!code || code === "auto") return "en";
  if (code === "zh" || code === "zh-cn") return "zh-CN";
  if (code === "zh-tw") return "zh-TW";
  const valid = new Set(["zh-CN", "zh-TW", "en", "es"]);
  if (valid.has(code)) return code;
  const base = code.split(/[-_]/)[0].toLowerCase();
  if (base === "zh") return isTarget ? "zh-CN" : "zh-CN";
  return valid.has(base) ? base : "en";
}

async function translateViaMyMemory(text, targetLang, sourceLang) {
  let sl = sourceLang && sourceLang !== "auto" ? sourceLang : guessEnOrEs(text);
  sl = mapToMyMemoryCode(sl, false);
  const tl = mapToMyMemoryCode(targetLang, true);
  if (sl === tl) return text;

  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text
  )}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`;
  const data = await fetchJsonWithTimeout(url, {}, 6500);
  const translated = data?.responseData?.translatedText;
  if (!translated || typeof translated !== "string") throw new Error("Invalid MyMemory payload");
  return translated.trim();
}

const CHANNELS = [
  { key: "localProxy", label: "本地代理", fn: translateViaLocalProxy, maxFailures: 1 },
  { key: "googleGtx", label: "Google GTX", fn: translateViaGtx, maxFailures: 3 },
  { key: "googleDict", label: "Google Dict", fn: translateViaDictChromeEx, maxFailures: 3 },
  {
    key: "myMemory",
    label: "MyMemory备用(建议开代理走Google)",
    fn: translateViaMyMemory,
    maxFailures: 4
  }
];

async function translateSingle(rawText, targetLang, normSl, { saveToCache = true } = {}) {
  const normText = normalizeSourceForTranslate(rawText);
  if (shouldSkipTranslate(normText, targetLang, normSl)) {
    return { text: normText, ok: true, channel: "skip", cacheable: false };
  }

  const cache = loadCache();
  const key = `free::${normSl}::${targetLang}::${normText}`;
  if (saveToCache && cache[key]) {
    return { text: cache[key], ok: true, channel: "本地缓存", cacheable: true };
  }

  for (const ch of CHANNELS) {
    if (!isChannelAvailable(ch.key)) continue;
    const health = channelHealth[ch.key];

    let out = "";
    try {
      out = await ch.fn(normText, targetLang, normSl);
      health.failures = 0;
      health.cooldownUntil = 0;
    } catch {
      health.failures++;
      if (health.failures >= ch.maxFailures) {
        health.failures = 0;
        health.cooldownUntil = Date.now() + CHANNEL_COOLDOWN_MS;
      }
      continue;
    }

    const polished = polishDramaChinese(out, targetLang);
    if (polished && !isSuspiciousTranslation(normText, polished, targetLang)) {
      const cacheable = ch.key !== "myMemory";
      if (saveToCache && cacheable) {
        cache[key] = polished;
      }
      return { text: polished, ok: true, channel: ch.label, cacheable };
    }
  }

  if (normSl !== "auto" && isChannelAvailable("googleGtx")) {
    try {
      const autoOut = await translateViaGtx(normText, targetLang, "auto");
      const polishedAuto = polishDramaChinese(autoOut, targetLang);
      if (polishedAuto && !isSuspiciousTranslation(normText, polishedAuto, targetLang)) {
        if (saveToCache) {
          cache[key] = polishedAuto;
        }
        return { text: polishedAuto, ok: true, channel: "Google GTX (自动)", cacheable: true };
      }
    } catch {
      // Ignore single fallback error
    }
  }

  return { text: normText, ok: false, channel: "", cacheable: false };
}

/* ---------------- Optional LLM Context Batch Translator ---------------- */
export function parseLlmBatchResponse(rawContent, expectedCount) {
  const out = new Array(expectedCount).fill("");
  if (expectedCount <= 0) return out;

  let text = String(rawContent || "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  }

  let parsed = null;
  const tryParse = (candidate) => {
    try {
      return JSON.parse(candidate);
    } catch {
      return null;
    }
  };

  parsed = tryParse(text);
  if (!parsed) {
    const objStart = text.indexOf("{");
    const objEnd = text.lastIndexOf("}");
    const arrStart = text.indexOf("[");
    const arrEnd = text.lastIndexOf("]");
    if (objStart >= 0 && objEnd > objStart && (arrStart < 0 || objStart < arrStart)) {
      parsed = tryParse(text.slice(objStart, objEnd + 1));
    } else if (arrStart >= 0 && arrEnd > arrStart) {
      parsed = tryParse(text.slice(arrStart, arrEnd + 1));
    }
  }

  if (!parsed || typeof parsed !== "object") return out;

  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.items)
      ? parsed.items
      : Array.isArray(parsed.translations)
        ? parsed.translations
        : Array.isArray(parsed.lines)
          ? parsed.lines
          : null;

  if (!Array.isArray(list)) return out;

  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (typeof entry === "string") {
      if (i < expectedCount) out[i] = entry.trim();
      continue;
    }
    if (!entry || typeof entry !== "object") continue;

    const rawId = entry.id !== undefined ? Number(entry.id) : entry.index !== undefined ? Number(entry.index) : i;
    const idx = Number.isInteger(rawId) && rawId >= 0 && rawId < expectedCount ? rawId : i;
    if (idx < 0 || idx >= expectedCount) continue;

    const val =
      typeof entry.t === "string"
        ? entry.t
        : typeof entry.text === "string"
          ? entry.text
          : typeof entry.tr === "string"
            ? entry.tr
            : typeof entry.translation === "string"
              ? entry.translation
              : "";
    if (val) out[idx] = val.trim();
  }

  return out;
}

function getTargetLangDisplayName(targetLang) {
  switch (targetLang) {
    case "zh-CN":
      return "Simplified Chinese (简体中文)";
    case "zh-TW":
      return "Traditional Chinese (繁體中文)";
    case "en":
      return "English";
    case "es":
      return "Spanish (Español)";
    default:
      return targetLang || "Simplified Chinese";
  }
}

async function translateBatchViaLlm(
  batchLines,
  targetLang,
  sourceLang,
  contextLines = [],
  cfg = getLlmConfig(),
  scriptReferencePairs = []
) {
  const endpoint = normalizeLlmApiUrl(cfg.apiUrl);
  if (!endpoint || !cfg.apiKey || !cfg.model) {
    throw new Error("AI 接口地址、模型或 API Key 未填写完整");
  }

  const targetName = getTargetLangDisplayName(targetLang);
  const srcHint =
    sourceLang && sourceLang !== "auto" ? `Source language hint: ${sourceLang}. ` : "Source lines are English or Spanish. ";
  const glossaryBlock = cfg.glossary?.trim()
    ? `\nMandatory Character/Term Glossary (strictly follow):\n${cfg.glossary.trim()}`
    : "";
  const styleBlock = cfg.styleHint?.trim() ? `\nExtra Style Preference: ${cfg.styleHint.trim()}` : "";
  const hasScriptRef = Array.isArray(scriptReferencePairs) && scriptReferencePairs.length > 0;
  const scriptRule = hasScriptRef
    ? `\n6. Official bilingual script reference lines (script_reference) are provided for this episode. If a spoken line matches or is a slight Whisper typo / sub-clause of a script_reference line, adopt the exact wording, character names, and tone of the script's official Chinese line. However, if the actor clearly spoke different words than the script, translate what was ACTUALLY spoken faithfully without hiding the mistake.`
    : "";

  const systemPrompt = [
    `You are an elite short-drama subtitle translator translating spoken dialogue into natural, punchy ${targetName}.`,
    `${srcHint}Rules:`,
    `1. Translate as vivid, authentic spoken drama dialogue — avoid stiff literal machine translation.`,
    `2. The source text comes from Whisper ASR and may have minor homophone typos or split clauses. Use the full context (including read-only context_before) to infer the true spoken meaning cleanly.`,
    `3. Preserve strict 1-to-1 line count: return EXACTLY one translated string for each input id (0..${batchLines.length - 1}). If a sentence spans two adjacent lines, split the natural translation smoothly across those two IDs.`,
    `4. Do NOT output explanations or source text unless it is an acronym/brand name.`,
    `5. Output pure JSON only: {"items":[{"id":0,"t":"..."}]}.${scriptRule}${glossaryBlock}${styleBlock}`
  ].join("\n");

  const payloadBody = {
    lines: batchLines.map((line, id) => ({ id, orig: line }))
  };
  if (Array.isArray(contextLines) && contextLines.length > 0) {
    payloadBody.context_before = contextLines.slice(-2);
  }
  if (hasScriptRef) {
    payloadBody.script_reference = scriptReferencePairs.slice(0, 25).map((p) => ({
      orig: p.orig,
      zh: p.zh
    }));
  }

  const data = await fetchJsonWithTimeout(
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        temperature: 0.25,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(payloadBody) }
        ]
      })
    },
    22000
  );

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("AI 返回内容为空");
  }

  const parsed = parseLlmBatchResponse(content, batchLines.length);
  return parsed.map((rawTr, i) => {
    const polished = polishDramaChinese(rawTr, targetLang);
    if (!polished || isSuspiciousTranslation(batchLines[i], polished, targetLang)) {
      return "";
    }
    return polished;
  });
}

export async function testLlmConnection(cfgOverride = {}) {
  const cfg = {
    ...getLlmConfig(),
    ...cfgOverride,
    apiUrl: normalizeLlmApiUrl(cfgOverride.apiUrl !== undefined ? cfgOverride.apiUrl : getLlmConfig().apiUrl),
    model: String(cfgOverride.model !== undefined ? cfgOverride.model : getLlmConfig().model).trim(),
    apiKey: String(cfgOverride.apiKey !== undefined ? cfgOverride.apiKey : getLlmConfig().apiKey).trim()
  };
  const startedAt = Date.now();
  try {
    const samples = await translateBatchViaLlm(
      ["¡No te vayas, por favor!", "Wait, I can explain everything."],
      "zh-CN",
      "auto",
      [],
      cfg
    );
    const latencyMs = Date.now() - startedAt;
    if (!samples[0] || !samples[1]) {
      return { ok: false, samples, latencyMs, error: "模型返回格式异常或未按要求返回双语对照 JSON" };
    }
    return { ok: true, samples, latencyMs, error: "" };
  } catch (err) {
    return {
      ok: false,
      samples: [],
      latencyMs: Date.now() - startedAt,
      error: err?.message || String(err)
    };
  }
}

/* ---------------- Main Entrypoint ---------------- */
/**
 * Context-aware cue translator tailored for English & Spanish short dramas.
 * - Optional AI LLM batch translator (when configured and enabled by user)
 * - Free-tier upgrade: cross-cue incomplete-sentence merging + Chinese short-drama polish
 *
 * @param {string[]} lines
 * @param {string} targetLang
 * @param {(done: number, total: number) => void} [onProgress]
 * @param {string} [sourceLang]
 * @param {{ cueMeta?: Array<{start?: number, end?: number}> | null, contextLines?: string[] }} [options]
 * @returns {Promise<string[]>}
 */
export async function translateLines(
  lines,
  targetLang,
  onProgress,
  sourceLang = "auto",
  options = {}
) {
  const total = lines.length;
  const results = new Array(total).fill("");
  lastTranslateStats = {
    total,
    translated: 0,
    failed: 0,
    activeChannel: "",
    llmFallbackError: "",
    scriptMatched: 0,
    scriptMatches: new Array(total).fill(null)
  };
  if (total === 0) return results;

  const normSl = normalizeSourceLang(sourceLang);
  const normOrigs = lines.map((l) => normalizeSourceForTranslate(l));
  const doneFlags = new Array(total).fill(false);
  let completed = 0;

  const reportDone = (idx, text, ok, channelLabel = "") => {
    if (doneFlags[idx]) return;
    doneFlags[idx] = true;
    results[idx] = text;
    if (ok) {
      lastTranslateStats.translated++;
      if (channelLabel && channelLabel !== "skip") {
        lastTranslateStats.activeChannel = channelLabel;
      }
    } else {
      lastTranslateStats.failed++;
    }
    completed++;
    if (onProgress) onProgress(completed, total);
  };

  // Pass 0: Bilingual script alignment (works 100% free & offline when target is Chinese)
  const targetBase = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  const scriptPairs = Array.isArray(options?.scriptPairs) ? options.scriptPairs : [];
  if (scriptPairs.length > 0 && targetBase === "zh") {
    const matches = alignCuesWithBilingualScript(
      normOrigs,
      scriptPairs,
      options?.cueMeta || null,
      {
        usedIds: options?.scriptUsedIds,
        startHintIdx: options?.scriptStartHintIdx
      }
    );
    lastTranslateStats.scriptMatches = matches;
    for (let i = 0; i < total; i++) {
      const m = matches[i];
      if (m && m.status === "matched" && m.zh) {
        lastTranslateStats.scriptMatched++;
        reportDone(i, polishDramaChinese(m.zh, targetLang), true, "📖 剧本原句");
      }
    }
  }

  const llmCfg = getLlmConfig();
  const useLlm = isLlmActive(llmCfg);
  const scriptHash = scriptPairs.length > 0 ? hashStr(scriptPairs.map((p) => p.id).join(",")) : "0";
  const llmNs = useLlm
    ? `llm:${llmCfg.model}:${hashStr(`${llmCfg.glossary || ""}|${llmCfg.styleHint || ""}|${scriptHash}`)}`
    : "";
  const freeNs = "free";
  const cache = loadCache();

  // Pass 1: resolve skips & cache hits for cues not directly satisfied by bilingual script
  const pendingIndices = [];
  for (let i = 0; i < total; i++) {
    if (doneFlags[i]) continue;
    const norm = normOrigs[i];
    if (shouldSkipTranslate(norm, targetLang, normSl)) {
      reportDone(i, norm, true, "skip");
      continue;
    }
    const cacheKey = `${useLlm ? llmNs : freeNs}::${normSl}::${targetLang}::${norm}`;
    if (cache[cacheKey]) {
      reportDone(i, cache[cacheKey], true, useLlm ? `✨ AI精翻 (${llmCfg.model.split("/").pop()})` : "本地缓存");
      continue;
    }
    pendingIndices.push(i);
  }

  // Pass 2: optional LLM context batch translation
  let llmFailed = false;
  if (useLlm && pendingIndices.length > 0) {
    const shortModel = llmCfg.model.split("/").pop();
    const llmLabel = `✨ AI精翻 (${shortModel})`;

    for (let offset = 0; offset < pendingIndices.length; offset += LLM_BATCH_SIZE) {
      const batchIndices = pendingIndices.slice(offset, offset + LLM_BATCH_SIZE);
      const batchOrigs = batchIndices.map((idx) => normOrigs[idx]);

      // Gather up to 2 preceding lines as read-only continuity context
      const firstIdx = batchIndices[0];
      let ctxLines = [];
      if (firstIdx >= 2) {
        ctxLines = [normOrigs[firstIdx - 2], normOrigs[firstIdx - 1]].filter(Boolean);
      } else if (firstIdx === 1) {
        ctxLines = [
          ...(Array.isArray(options?.contextLines) ? options.contextLines.slice(-1) : []),
          normOrigs[0]
        ].filter(Boolean);
      } else if (Array.isArray(options?.contextLines)) {
        ctxLines = options.contextLines.slice(-2).filter(Boolean);
      }

      try {
        const trBatch = await translateBatchViaLlm(
          batchOrigs,
          targetLang,
          normSl,
          ctxLines,
          llmCfg,
          targetBase === "zh" ? scriptPairs : []
        );
        for (let b = 0; b < batchIndices.length; b++) {
          const origIdx = batchIndices[b];
          const trText = trBatch[b];
          if (trText) {
            cache[`${llmNs}::${normSl}::${targetLang}::${normOrigs[origIdx]}`] = trText;
            reportDone(origIdx, trText, true, llmLabel);
          }
        }
      } catch (err) {
        llmFailed = true;
        lastTranslateStats.llmFallbackError = err?.message || String(err);
      }
    }
  }

  // Pass 3: improved free channel (cross-cue incomplete-sentence merging + Chinese polish)
  const remainingSet = new Set();
  for (let i = 0; i < total; i++) {
    if (!doneFlags[i]) remainingSet.add(i);
  }

  if (remainingSet.size > 0) {
    const allGroups = groupIncompleteCueIndices(lines, options?.cueMeta || null);
    const workUnits = [];

    for (const grp of allGroups) {
      const allPendingInGroup = grp.length > 1 && grp.every((idx) => remainingSet.has(idx));
      if (allPendingInGroup) {
        workUnits.push({ type: "merged", indices: grp });
      } else {
        for (const idx of grp) {
          if (remainingSet.has(idx)) {
            workUnits.push({ type: "single", indices: [idx] });
          }
        }
      }
    }

    let cursor = 0;
    const freeWorker = async () => {
      while (cursor < workUnits.length) {
        const unit = workUnits[cursor++];
        if (unit.type === "merged") {
          const indices = unit.indices;
          const origPieces = indices.map((idx) => normOrigs[idx]);
          const mergedText = origPieces.join(" ");
          const res = await translateSingle(mergedText, targetLang, normSl, { saveToCache: false });
          const splits = res.ok ? splitTranslatedMergedSentence(res.text, origPieces, targetLang) : null;

          if (
            splits &&
            splits.length === indices.length &&
            splits.every((seg, k) => !isSuspiciousTranslation(origPieces[k], seg, targetLang))
          ) {
            for (let k = 0; k < indices.length; k++) {
              const idx = indices[k];
              if (res.cacheable) {
                cache[`${freeNs}::${normSl}::${targetLang}::${origPieces[k]}`] = splits[k];
              }
              const chLabel = llmFailed && res.channel ? `${res.channel} (AI回退)` : res.channel;
              reportDone(idx, splits[k], true, chLabel);
            }
            continue;
          }

          // Fallback: translate each cue in the group individually
          for (const idx of indices) {
            const singleRes = await translateSingle(lines[idx], targetLang, normSl, { saveToCache: true });
            const chLabel = llmFailed && singleRes.channel ? `${singleRes.channel} (AI回退)` : singleRes.channel;
            reportDone(idx, singleRes.text, singleRes.ok, chLabel);
          }
        } else {
          const idx = unit.indices[0];
          const res = await translateSingle(lines[idx], targetLang, normSl, { saveToCache: true });
          const chLabel = llmFailed && res.channel ? `${res.channel} (AI回退)` : res.channel;
          reportDone(idx, res.text, res.ok, chLabel);
        }
      }
    };

    const workers = [];
    const count = Math.min(CONCURRENCY, workUnits.length);
    for (let w = 0; w < count; w++) {
      workers.push(freeWorker());
    }
    await Promise.all(workers);
  }

  if (lastTranslateStats.scriptMatched > 0) {
    if (lastTranslateStats.scriptMatched >= total) {
      lastTranslateStats.activeChannel = "📖 剧本原句";
    } else if (lastTranslateStats.activeChannel && lastTranslateStats.activeChannel !== "📖 剧本原句") {
      lastTranslateStats.activeChannel = `📖 剧本(${lastTranslateStats.scriptMatched}/${total}) + ${lastTranslateStats.activeChannel}`;
    } else {
      lastTranslateStats.activeChannel = `📖 剧本(${lastTranslateStats.scriptMatched}/${total})`;
    }
  }

  saveCache();
  return results;
}
