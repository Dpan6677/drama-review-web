const CACHE_KEY = "drama_pure_trans_cache_v2";
const CONCURRENCY = 4;
const MAX_CACHE_ENTRIES = 3000;
const BATCH_MAX_LINES = 6;
const BATCH_MAX_CHARS = 800;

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

const ACRONYM_ONLY_RE = /^(OK|VIP|CEO|AI|TV|DJ|ID|APP|DNA|SOS|PDF|PPT)$/i;
const EN_LEAK_WORDS_RE =
  /\b(the|and|you|your|don't|can't|won't|isn't|aren't|didn't|what|why|where|when|this|that|with|from|have|will|would|could|should|please|sorry|stop|wait|leave|because|really|never|always|nothing|everything)\b/i;

export function isSuspiciousTranslation(orig, tr, targetLang) {
  const o = String(orig || "").trim();
  const t = String(tr || "").trim();
  if (!t) return true;
  if (/\uFFFD|<html|<body/i.test(t)) return true;
  if (/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(t)) return true;

  const base = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  const origHasLatinWords = /[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/.test(o);
  const isAcronym = ACRONYM_ONLY_RE.test(o);

  if (base === "zh") {
    const hanziCount = (t.match(/[\u4e00-\u9fff]/g) || []).length;
    const latinWords = t.match(/[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/g) || [];
    const latinLetters = (t.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/g) || []).length;

    if (origHasLatinWords && !isAcronym && hanziCount === 0) return true;
    if (latinWords.length >= 2 && latinLetters > hanziCount * 2) return true;
    if (latinWords.length >= 2 && EN_LEAK_WORDS_RE.test(t)) return true;
    if (/[¿¡]/.test(t) && latinWords.length > 0) return true;
    return false;
  }

  if (isNonLatinTarget(targetLang) && origHasLatinWords && !isAcronym) {
    const targetScriptRe = {
      ja: /[\u3040-\u30ff\u4e00-\u9fff]/,
      ko: /[\uac00-\ud7af]/,
      ru: /[\u0400-\u04FF]/,
      ar: /[\u0600-\u06FF]/,
      th: /[\u0E00-\u0E7F]/
    }[base];
    if (targetScriptRe && !targetScriptRe.test(t)) return true;
  }

  return false;
}

function parseCacheKey(key) {
  const firstIdx = key.indexOf("::");
  if (firstIdx < 0) return null;
  const secondIdx = key.indexOf("::", firstIdx + 2);
  if (secondIdx >= 0) {
    return {
      sl: key.slice(0, firstIdx),
      tl: key.slice(firstIdx + 2, secondIdx),
      orig: key.slice(secondIdx + 2)
    };
  }
  return {
    sl: "",
    tl: key.slice(0, firstIdx),
    orig: key.slice(firstIdx + 2)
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
    if (!parsed) continue;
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
    // Ignore quota exceeded or missing localStorage in non-browser runtimes
  }
}

export function clearCachedLines(lines, targetLang) {
  const tl = targetLang || "zh-CN";
  const cache = loadCache();
  const targetSet = new Set();
  for (const line of lines || []) {
    const trimmed = String(line || "").trim();
    if (trimmed) targetSet.add(trimmed);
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

const ES_WORDS_RE =
  /\b(que|de|la|el|los|las|un|una|por|para|con|como|pero|sin|sobre|entre|desde|hasta|porque|cuando|donde|quien|cual|todo|toda|todos|todas|nada|nadie|algo|alguien|siempre|nunca|aqui|alli|ahora|hoy|ayer|manana|muy|mas|menos|bien|mal|mucho|mucha|poco|yo|tu|usted|ella|nosotros|ellos|ellas|te|se|nos|le|les|lo|mi|mis|tus|su|sus|esto|esta|ese|esa|eso|es|son|era|fue|soy|eres|somos|estoy|estas|estan|tengo|tienes|tiene|tenemos|quiero|quieres|quiere|puedo|puedes|puede|voy|vas|va|vamos|van|ven|vete|dime|mira|escucha|espera|deja|dejame|sueltame|callate|basta|perdon|disculpa|gracias|hola|adios|siento|amo|senor|senora|senorita|jefe|papa|mama|hijo|hija|hermano|hermana|esposo|esposa|amor|vida|casa|dinero|verdad|mentira|culpa|favor|claro|listo|dale|oye|calma|cuidado|idiota|maldito|maldita|bastardo|largate|imposible|tranquilo|tranquila|seguro|segura|crees|sabes|entiendo|necesito|importa|pasa|paso|hizo|hacer|decir|saber|poder|querer|tener|volver|salir|entrar)\b/gi;
const ES_SUFFIX_RE = /\b[a-z]+(cion|sion|miento|ando|iendo|aste|iste|aron|ieron)\b/gi;

const EN_WORDS_RE =
  /\b(the|and|you|your|yours|that|this|these|those|with|from|have|has|had|will|would|could|should|can|cant|dont|doesnt|didnt|wont|isnt|arent|wasnt|werent|what|when|where|why|who|how|are|is|was|were|been|being|not|but|for|out|about|into|over|after|before|just|like|know|think|want|need|come|go|get|got|make|take|give|tell|say|said|please|sorry|thank|thanks|hello|hey|stop|wait|leave|love|money|truth|lie|boss|sir|madam|husband|wife|baby|honey|darling|really|never|always|nothing|everything|someone|anyone|because|right|wrong|here|there|now|today|tomorrow|my|our|their|his|her|she|he|they|them|him|we|us|its|im|youre|hes|shes|theyre|ive|youve)\b/gi;
const EN_CONTRACTIONS_RE =
  /\b(don't|can't|won't|isn't|aren't|didn't|doesn't|wouldn't|couldn't|shouldn't|i'm|you're|he's|she's|we're|they're|it's|i've|you've|that's|what's)\b/gi;

function foldLatinAccents(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function scoreSpanishVsEnglish(text) {
  const raw = String(text || "");
  if (!raw) return { esScore: 0, enScore: 0 };

  const esPunctMatches = raw.match(/[¿¡ñ]/gi) || [];
  const esDiacriticMatches = raw.match(/[áéíóúü]/gi) || [];
  const enContractions = raw.match(EN_CONTRACTIONS_RE) || [];

  const folded = foldLatinAccents(raw);
  const esWordMatches = folded.match(ES_WORDS_RE) || [];
  const esSuffixMatches = folded.match(ES_SUFFIX_RE) || [];
  const enWordMatches = folded.match(EN_WORDS_RE) || [];

  const esScore =
    esPunctMatches.length * 3 +
    esDiacriticMatches.length * 2 +
    esWordMatches.length * 1.5 +
    esSuffixMatches.length * 1;
  const enScore = enContractions.length * 2 + enWordMatches.length * 1.5;

  return { esScore, enScore };
}

/**
 * Lightweight Unicode script & Spanish/English lexical detector.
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

  const { esScore, enScore } = scoreSpanishVsEnglish(text);
  if (esScore >= 2 && esScore >= enScore) return "es";
  if (enScore >= 2 && enScore > esScore) return "en";
  if (esScore > 0 && enScore === 0) return "es";
  if (enScore > 0 && esScore === 0) return "en";
  return "auto";
}

function normalizeSourceLang(sourceLang) {
  const s = String(sourceLang || "").trim();
  if (!s || s === "auto") return "auto";
  return s.split(/[-_]/)[0].toLowerCase();
}

function inferClipSourceLang(lines, explicitSourceLang) {
  const norm = normalizeSourceLang(explicitSourceLang);
  if (norm && norm !== "auto") return norm;

  let totalEs = 0;
  let totalEn = 0;
  for (const line of lines || []) {
    const { esScore, enScore } = scoreSpanishVsEnglish(line);
    totalEs += esScore;
    totalEn += enScore;
  }

  if (totalEs >= 2.5 && totalEs >= totalEn * 1.15) return "es";
  if (totalEn >= 3 && totalEn > totalEs * 1.25) return "en";
  return "auto";
}

function resolveLineSourceLang(trimmed, clipSl) {
  if (clipSl && clipSl !== "auto" && clipSl !== "en") {
    const { esScore, enScore } = scoreSpanishVsEnglish(trimmed);
    if (enScore >= 3 && esScore === 0) return "en";
  }
  return clipSl || "auto";
}

function cleanTranslatedOutput(tr, targetLang) {
  let out = String(tr || "").trim();
  const base = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  if (base === "zh") {
    out = out.replace(/[¿¡]/g, "").replace(/\s{2,}/g, " ").trim();
  }
  return out;
}

function shouldSkipTranslate(text, targetLang, sourceLang = "auto") {
  const trimmed = (text || "").trim();
  if (!trimmed) return true;
  if (/^[\d\s.,!?;:'"()\-–—~…♪♫¿¡]+$/.test(trimmed)) return true;

  const targetBase = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  const normSl = normalizeSourceLang(sourceLang);

  if (normSl && normSl !== "auto") {
    if (normSl === targetBase) {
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

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 4500) {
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
  return cleanTranslatedOutput(data.translated, targetLang);
}

async function translateViaGtx(text, targetLang, sourceLang, timeoutMs = 4500) {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
    sl
  )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout(url, {}, timeoutMs);
  if (!Array.isArray(data?.[0])) throw new Error("Invalid GTX payload");
  return data[0].map((seg) => seg?.[0] || "").join("").trim();
}

async function translateViaGtxBatch(texts, targetLang, sourceLang) {
  const payload = texts.map((t) => String(t || "").replace(/\r?\n/g, " ").trim()).join("\n");
  const raw = await translateViaGtx(payload, targetLang, sourceLang, 5500);
  const parts = raw.split(/\r?\n/);
  if (parts.length !== texts.length) {
    throw new Error("Batch line count mismatch");
  }
  return parts.map((p) => cleanTranslatedOutput(p, targetLang));
}

async function translateViaDictChromeEx(text, targetLang, sourceLang) {
  const sl = sourceLang && sourceLang !== "auto" ? sourceLang : "auto";
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(
    sl
  )}&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(text)}`;
  const data = await fetchJsonWithTimeout(url, {}, 4000);
  if (Array.isArray(data)) {
    const first = data[0];
    if (typeof first === "string") return cleanTranslatedOutput(first, targetLang);
    if (Array.isArray(first) && typeof first[0] === "string") {
      return cleanTranslatedOutput(first[0], targetLang);
    }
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
  if (!sl || sl === "auto") {
    const { esScore, enScore } = scoreSpanishVsEnglish(text);
    sl = esScore >= enScore && esScore > 0 ? "es" : "en";
  }
  sl = mapToMyMemoryCode(sl, false);
  const tl = mapToMyMemoryCode(targetLang, true);
  if (sl === tl) return text;

  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
    text
  )}&langpair=${encodeURIComponent(`${sl}|${tl}`)}`;
  const data = await fetchJsonWithTimeout(url, {}, 6000);
  const translated = data?.responseData?.translatedText;
  if (!translated || typeof translated !== "string") throw new Error("Invalid MyMemory payload");
  return cleanTranslatedOutput(translated, targetLang);
}

const CHANNELS = [
  { key: "localProxy", label: "本地代理", fn: translateViaLocalProxy, maxFailures: 1 },
  { key: "googleGtx", label: "Google GTX", fn: translateViaGtx, maxFailures: 2 },
  { key: "googleDict", label: "Google Dict", fn: translateViaDictChromeEx, maxFailures: 2 },
  { key: "myMemory", label: "MyMemory", fn: translateViaMyMemory, maxFailures: 4 }
];

function makeCacheKey(effectiveSl, targetLang, trimmed) {
  return `${effectiveSl || "auto"}::${targetLang}::${trimmed}`;
}

async function translateSingle(text, targetLang, clipSl) {
  const trimmed = (text || "").trim();
  const effectiveSl = resolveLineSourceLang(trimmed, clipSl);

  if (shouldSkipTranslate(trimmed, targetLang, effectiveSl)) {
    return { text: trimmed, ok: true, channel: "skip" };
  }

  const cache = loadCache();
  const key = makeCacheKey(effectiveSl, targetLang, trimmed);
  if (cache[key]) {
    return { text: cache[key], ok: true, channel: "本地缓存" };
  }

  let suspectCandidate = "";

  for (const ch of CHANNELS) {
    const health = channelHealth[ch.key];
    if (health.disabled) continue;

    let rawOut = "";
    try {
      rawOut = await ch.fn(trimmed, targetLang, effectiveSl);
      health.failures = 0;
    } catch {
      health.failures++;
      if (health.failures >= ch.maxFailures) {
        health.disabled = true;
      }
      continue;
    }

    const cleaned = cleanTranslatedOutput(rawOut, targetLang);
    if (cleaned && !isSuspiciousTranslation(trimmed, cleaned, targetLang)) {
      cache[key] = cleaned;
      return { text: cleaned, ok: true, channel: ch.label };
    }
    if (cleaned && !suspectCandidate) {
      suspectCandidate = cleaned;
    }
  }

  // Fallback 1: if explicit source language failed quality check, try Google GTX auto-detect
  if (effectiveSl !== "auto" && !channelHealth.googleGtx.disabled) {
    try {
      const autoOut = cleanTranslatedOutput(await translateViaGtx(trimmed, targetLang, "auto"), targetLang);
      if (autoOut && !isSuspiciousTranslation(trimmed, autoOut, targetLang)) {
        cache[key] = autoOut;
        return { text: autoOut, ok: true, channel: "Google GTX (自动纠偏)" };
      }
      if (autoOut && !suspectCandidate) suspectCandidate = autoOut;
    } catch {
      // Ignore fallback error
    }
  }

  // Fallback 2: repair leaked English / mixed Latin candidate targeting Chinese
  const targetBase = String(targetLang || "zh-CN").split(/[-_]/)[0].toLowerCase();
  if (
    targetBase === "zh" &&
    suspectCandidate &&
    suspectCandidate.toLowerCase() !== trimmed.toLowerCase() &&
    /[A-Za-zÀ-ÖØ-öø-ÿ]{2,}/.test(suspectCandidate) &&
    !channelHealth.googleGtx.disabled
  ) {
    for (const repairSl of ["en", "auto"]) {
      try {
        const repaired = cleanTranslatedOutput(
          await translateViaGtx(suspectCandidate, targetLang, repairSl),
          targetLang
        );
        if (repaired && !isSuspiciousTranslation(trimmed, repaired, targetLang)) {
          cache[key] = repaired;
          return { text: repaired, ok: true, channel: "Google GTX (英译中修复)" };
        }
      } catch {
        // Ignore repair error
      }
    }
  }

  return { text: trimmed, ok: false, channel: "" };
}

/**
 * Translate an array of cue texts with clip-level language voting, contextual GTX batching,
 * bounded concurrency fallback, and strict anti-English-leak validation.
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
  const clipSl = inferClipSourceLang(lines, normSl);
  const cache = loadCache();

  let completed = 0;
  const pendingItems = [];

  for (let idx = 0; idx < total; idx++) {
    const trimmed = String(lines[idx] || "").trim();
    const effectiveSl = resolveLineSourceLang(trimmed, clipSl);

    if (shouldSkipTranslate(trimmed, targetLang, effectiveSl)) {
      results[idx] = trimmed;
      lastTranslateStats.translated++;
      completed++;
      if (onProgress) onProgress(completed, total);
      continue;
    }

    const key = makeCacheKey(effectiveSl, targetLang, trimmed);
    if (cache[key]) {
      results[idx] = cache[key];
      lastTranslateStats.translated++;
      if (!lastTranslateStats.activeChannel) lastTranslateStats.activeChannel = "本地缓存";
      completed++;
      if (onProgress) onProgress(completed, total);
      continue;
    }

    pendingItems.push({ idx, trimmed, effectiveSl, key });
  }

  if (pendingItems.length === 0) return results;

  // Step 1: Try contextual multi-line Google GTX batching for pending chunks
  const singleFallbackQueue = [];
  if (!channelHealth.googleGtx.disabled && pendingItems.length >= 2) {
    let i = 0;
    while (i < pendingItems.length) {
      if (channelHealth.googleGtx.disabled) {
        while (i < pendingItems.length) singleFallbackQueue.push(pendingItems[i++]);
        break;
      }

      const batchSl = pendingItems[i].effectiveSl;
      const batch = [];
      let charLen = 0;
      while (i < pendingItems.length && batch.length < BATCH_MAX_LINES) {
        const item = pendingItems[i];
        if (item.effectiveSl !== batchSl) break;
        const addLen = item.trimmed.length + (batch.length > 0 ? 1 : 0);
        if (batch.length > 0 && charLen + addLen > BATCH_MAX_CHARS) break;
        batch.push(item);
        charLen += addLen;
        i++;
      }

      if (batch.length < 2) {
        singleFallbackQueue.push(...batch);
        continue;
      }

      try {
        const translatedBatch = await translateViaGtxBatch(
          batch.map((b) => b.trimmed),
          targetLang,
          batchSl
        );
        channelHealth.googleGtx.failures = 0;

        for (let j = 0; j < batch.length; j++) {
          const item = batch[j];
          const tr = translatedBatch[j];
          if (tr && !isSuspiciousTranslation(item.trimmed, tr, targetLang)) {
            results[item.idx] = tr;
            cache[item.key] = tr;
            lastTranslateStats.translated++;
            lastTranslateStats.activeChannel = "Google GTX";
            completed++;
            if (onProgress) onProgress(completed, total);
          } else {
            singleFallbackQueue.push(item);
          }
        }
      } catch {
        // Network/HTTP/delimiter mismatch on batch: do not penalize channel unless single calls fail too
        singleFallbackQueue.push(...batch);
      }
    }
  } else {
    singleFallbackQueue.push(...pendingItems);
  }

  // Step 2: Process remaining or suspicious lines through single-line multi-channel + repair pipeline
  if (singleFallbackQueue.length > 0) {
    let cursor = 0;
    async function worker() {
      while (cursor < singleFallbackQueue.length) {
        const item = singleFallbackQueue[cursor++];
        const res = await translateSingle(item.trimmed, targetLang, clipSl);
        results[item.idx] = res.text;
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
    const count = Math.min(CONCURRENCY, singleFallbackQueue.length);
    for (let i = 0; i < count; i++) {
      workers.push(worker());
    }
    await Promise.all(workers);
  }

  saveCache();
  return results;
}
