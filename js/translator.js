const CACHE_KEY = "drama_pure_trans_cache_v4";
const CONCURRENCY = 2;
const MAX_CACHE_ENTRIES = 3000;
const CHANNEL_COOLDOWN_MS = 15000;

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
  activeChannel: ""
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

const ACRONYM_ONLY_RE = /^(OK|VIP|CEO|AI|TV|DJ|ID|APP|DNA|SOS|PDF|PPT)$/i;
const EN_FUNCTION_WORDS_RE =
  /\b(the|and|you|your|that|this|with|from|have|will|would|could|should|what|why|where|when|please|sorry|stop|wait|leave|because|really|never|always|nothing|everything|don't|can't|won't|isn't|aren't|didn't)\b/gi;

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

function parseCacheKey(key) {
  const firstIdx = key.indexOf("::");
  if (firstIdx < 0) return null;
  const secondIdx = key.indexOf("::", firstIdx + 2);
  if (secondIdx < 0) return null;
  return {
    sl: key.slice(0, firstIdx),
    tl: key.slice(firstIdx + 2, secondIdx),
    orig: key.slice(secondIdx + 2)
  };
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

async function translateSingle(rawText, targetLang, normSl) {
  const normText = normalizeSourceForTranslate(rawText);
  if (shouldSkipTranslate(normText, targetLang, normSl)) {
    return { text: normText, ok: true, channel: "skip" };
  }

  const cache = loadCache();
  const key = `${normSl}::${targetLang}::${normText}`;
  if (cache[key]) {
    return { text: cache[key], ok: true, channel: "本地缓存" };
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

    const cleaned = String(out || "").trim();
    if (cleaned && !isSuspiciousTranslation(normText, cleaned, targetLang)) {
      if (ch.key !== "myMemory") {
        cache[key] = cleaned;
      }
      return { text: cleaned, ok: true, channel: ch.label };
    }
  }

  if (normSl !== "auto" && isChannelAvailable("googleGtx")) {
    try {
      const autoOut = await translateViaGtx(normText, targetLang, "auto");
      const cleanedAuto = String(autoOut || "").trim();
      if (cleanedAuto && !isSuspiciousTranslation(normText, cleanedAuto, targetLang)) {
        cache[key] = cleanedAuto;
        return { text: cleanedAuto, ok: true, channel: "Google GTX (自动)" };
      }
    } catch {
      // Ignore single fallback error
    }
  }

  return { text: normText, ok: false, channel: "" };
}

/**
 * Clean 1-to-1 cue translator tailored for English & Spanish short dramas.
 *
 * @param {string[]} lines
 * @param {string} targetLang
 * @param {(done: number, total: number) => void} [onProgress]
 * @param {string} [sourceLang]
 * @returns {Promise<string[]>}
 */
export async function translateLines(lines, targetLang, onProgress, sourceLang = "auto") {
  const total = lines.length;
  const results = new Array(total).fill("");
  lastTranslateStats = { total, translated: 0, failed: 0, activeChannel: "" };
  if (total === 0) return results;

  const normSl = normalizeSourceLang(sourceLang);
  let cursor = 0;
  let completed = 0;

  async function worker() {
    while (cursor < total) {
      const idx = cursor++;
      const res = await translateSingle(lines[idx], targetLang, normSl);
      results[idx] = res.text;
      if (res.ok) {
        lastTranslateStats.translated++;
        if (res.channel && res.channel !== "skip") {
          lastTranslateStats.activeChannel = res.channel;
        }
      } else {
        lastTranslateStats.failed++;
      }
      completed++;
      if (onProgress) onProgress(completed, total);
    }
  }

  const workers = [];
  const count = Math.min(CONCURRENCY, total);
  for (let i = 0; i < count; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  saveCache();
  return results;
}
