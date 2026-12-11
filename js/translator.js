const CACHE_KEY = "drama_pure_trans_cache_v1";
const CONCURRENCY = 4;
const MAX_CACHE_ENTRIES = 3000;

let memCache = null;

function isStaticCloudHost() {
  return (
    typeof location !== "undefined" &&
    /\.(github\.io|pages\.dev|netlify\.app|vercel\.app)$/i.test(location.hostname || "")
  );
}

const channelHealth = {
  localProxy: { failures: 0, disabled: isStaticCloudHost() },
  googleGtx: { failures: 0, disabled: false },
  googleDict: { failures: 0, disabled: false },
  myMemory: { failures: 0, disabled: false }
};

let lastTranslateStats = {
  total: 0,
  translated: 0,
  failed: 0,
  activeChannel: ""
};

export function resetChannelHealth() {
  channelHealth.localProxy = { failures: 0, disabled: isStaticCloudHost() };
  channelHealth.googleGtx = { failures: 0, disabled: false };
  channelHealth.googleDict = { failures: 0, disabled: false };
  channelHealth.myMemory = { failures: 0, disabled: false };
}

export function getLastTranslateStats() {
  return { ...lastTranslateStats };
}

function isNonLatinTarget(targetLang) {
  const base = String(targetLang || "").split(/[-_]/)[0].toLowerCase();
  return base === "zh" || base === "ja" || base === "ko" || base === "ru" || base === "ar" || base === "th";
}

function isSuspiciousTranslation(orig, tr, targetLang) {
  const o = String(orig || "").trim();
  const t = String(tr || "").trim();
  if (!t) return true;
  if (/\uFFFD|<html|<body/i.test(t)) return true;
  if (/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(t)) return true;
  if (isNonLatinTarget(targetLang)) {
    const isLatinMultiWord =
      /^[A-Za-zÀ-ÖØ-öø-ÿ0-9\s.,!?'"¿¡:;()-]+$/.test(o) && o.length >= 12 && o.includes(" ");
    if (isLatinMultiWord && t.toLowerCase() === o.toLowerCase()) return true;
  }
  return false;
}

function loadCache() {
  if (memCache) return memCache;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    memCache = raw ? JSON.parse(raw) : {};
  } catch {
    memCache = {};
  }
  let changed = false;
  for (const key of Object.keys(memCache)) {
    const idx = key.indexOf("::");
    if (idx < 0) continue;
    const tl = key.slice(0, idx);
    const orig = key.slice(idx + 2);
    const val = memCache[key];
    if (typeof val !== "string" || isSuspiciousTranslation(orig, val, tl)) {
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
    localStorage.setItem(CACHE_KEY, JSON.stringify(memCache));
  } catch {
    // Ignore quota exceeded
  }
}

export function clearCachedLines(lines, targetLang) {
  const tl = targetLang || "zh-CN";
  const cache = loadCache();
  let removed = false;
  for (const line of lines || []) {
    const trimmed = String(line || "").trim();
    if (!trimmed) continue;
    const key = `${tl}::${trimmed}`;
    if (Object.prototype.hasOwnProperty.call(cache, key)) {
      delete cache[key];
      removed = true;
    }
  }
  if (removed) saveCache();
}

/**
 * Lightweight Unicode script detector to avoid unnecessary translation calls.
 * @param {string} text
 * @returns {"ja"|"ko"|"zh"|"ru"|"ar"|"th"|"hi"|"es"|"en"|"auto"}
 */
export function detectClientLang(text) {
  if (!text) return "auto";
  if (/[\u3040-\u30ff\u31f0-\u31ff]/.test(text)) return "ja";
  if (/[\uac00-\ud7af\u1100-\u11ff]/.test(text)) return "ko";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  if (/[\u0400-\u04FF]/.test(text)) return "ru";
  if (/[\u0600-\u06FF]/.test(text)) return "ar";
  if (/[\u0E00-\u0E7F]/.test(text)) return "th";
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  if (/[¿¡ñáéíóúü]/i.test(text)) return "es";
  const latinMatches = text.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g);
  if (latinMatches && latinMatches.length >= 2) return "en";
  return "auto";
}

function normalizeSourceLang(sourceLang) {
  const s = String(sourceLang || "").trim();
  if (!s || s === "auto") return "auto";
  return s.split(/[-_]/)[0].toLowerCase();
}

function shouldSkipTranslate(text, targetLang, sourceLang = "auto") {
  const trimmed = (text || "").trim();
  if (!trimmed) return true;
  if (/^[\d\s.,!?;:'"()\-–—~…♪♫¿¡]+$/.test(trimmed)) return true;

  const targetBase = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  const normSl = normalizeSourceLang(sourceLang);

  if (normSl && normSl !== "auto") {
    if (normSl === targetBase) {
      // Allow Simplified <-> Traditional Chinese conversion when explicitly translating to zh-TW
      if (normSl === "zh" && targetLang === "zh-TW") return false;
      return true;
    }
    return false;
  }

  const detected = detectClientLang(trimmed);
  if (detected === "zh" && targetLang === "zh-CN") return true;
  if (detected === "ja" && targetBase === "ja") return true;
  if (detected === "ko" && targetBase === "ko") return true;
  if (detected === "ru" && targetBase === "ru") return true;
  if (detected === "ar" && targetBase === "ar") return true;
  if (detected === "th" && targetBase === "th") return true;
  return false;
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4000) {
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
    3500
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
  const data = await fetchJsonWithTimeout(url, {}, 4000);
  if (!Array.isArray(data?.[0])) throw new Error("Invalid GTX payload");
  return data[0].map((seg) => seg?.[0] || "").join("").trim();
}

async function translateViaDictChromeEx(text, targetLang, sourceLang) {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(
    sl
  )}&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout(url, {}, 4000);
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
  const validTargets = new Set([
    "zh-CN", "zh-TW", "en", "es", "ja", "ko", "fr", "de", "pt", "ru", "ar", "th", "vi", "id",
    "it", "ms", "tr", "hi"
  ]);
  if (validTargets.has(code)) return code;
  const base = code.split(/[-_]/)[0].toLowerCase();
  if (base === "zh") return isTarget ? "zh-CN" : "zh-CN";
  return validTargets.has(base) ? base : "en";
}

async function translateViaMyMemory(text, targetLang, sourceLang) {
  const detected = detectClientLang(text);
  let sl = sourceLang && sourceLang !== "auto" ? sourceLang : detected;
  if (!sl || sl === "auto") sl = /[¿¡áéíóúñ]/i.test(text) ? "es" : "en";
  sl = mapToMyMemoryCode(sl, false);
  const tl = mapToMyMemoryCode(targetLang, true);
  if (sl === tl) return text;

  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text
  )}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`;
  const data = await fetchJsonWithTimeout(url, {}, 6000);
  const translated = data?.responseData?.translatedText;
  if (!translated || typeof translated !== "string") throw new Error("Invalid MyMemory payload");
  return translated.trim();
}

const CHANNELS = [
  { key: "localProxy", label: "本地代理", fn: translateViaLocalProxy, maxFailures: 1 },
  { key: "googleGtx", label: "Google GTX", fn: translateViaGtx, maxFailures: 2 },
  { key: "googleDict", label: "Google Dict", fn: translateViaDictChromeEx, maxFailures: 2 },
  { key: "myMemory", label: "MyMemory", fn: translateViaMyMemory, maxFailures: 4 }
];

async function translateSingle(text, targetLang, sourceLang) {
  const trimmed = (text || "").trim();
  if (shouldSkipTranslate(trimmed, targetLang, sourceLang)) {
    return { text: trimmed, ok: true, channel: "skip" };
  }

  const cache = loadCache();
  const key = `${targetLang}::${trimmed}`;
  if (cache[key]) {
    return { text: cache[key], ok: true, channel: "本地缓存" };
  }

  for (const ch of CHANNELS) {
    const health = channelHealth[ch.key];
    if (health.disabled) continue;

    try {
      const out = await ch.fn(trimmed, targetLang, sourceLang);
      if (out && !isSuspiciousTranslation(trimmed, out, targetLang)) {
        health.failures = 0;
        cache[key] = out;
        return { text: out, ok: true, channel: ch.label };
      }
      throw new Error("Suspicious translation");
    } catch {
      health.failures++;
      if (health.failures >= ch.maxFailures) {
        health.disabled = true;
      }
    }
  }

  return { text: trimmed, ok: false, channel: "" };
}

/**
 * Translate an array of cue texts with bounded concurrency and fast circuit-breaking.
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
