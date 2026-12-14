import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
import { alignCuesToAudioOnset } from "./audio-aligner.js";

env.allowLocalModels = false;
env.useBrowserCache = true;

let currentModelId = null;
let currentRemoteHost = "";
let currentDevice = null;
let transcriber = null;
let webgpuDisabled = false;
let workerJobChain = Promise.resolve();

const HALLUCINATION_RE = /^(\[[^\]]{1,28}\]|\([^)]{1,28}\)|♪+|…+|\.+|-+|_+)$/i;
const BOILERPLATE_HALLUCINATION_RE =
  /^(subt[ií]tulos\s+(realizados\s+)?por\b.*|gracias\s+por\s+ver.*|suscr[ií]bete.*|amara\.org.*|thanks?\s+for\s+watching.*|please\s+subscribe.*)$/i;

const WHISPER_LANG_MAP = {
  es: "spanish",
  en: "english",
  zh: "chinese",
  ja: "japanese",
  ko: "korean",
  fr: "french",
  de: "german",
  pt: "portuguese",
  ru: "russian",
  it: "italian",
  ar: "arabic",
  th: "thai",
  vi: "vietnamese",
  id: "indonesian",
  ms: "malay",
  tr: "turkish",
  hi: "hindi"
};

const ES_SIGNAL_RE =
  /\b(que|porque|pero|para|con|como|por|los|las|una|esto|esta|ese|esa|eso|donde|cuando|quien|todo|toda|todos|todas|nada|siempre|nunca|ahora|muy|usted|nosotros|ellos|ellas|estoy|estas|estan|tengo|tienes|tiene|quiero|quieres|quiere|puedo|puedes|puede|vamos|vete|dime|mira|espera|deja|dejame|callate|basta|perdon|gracias|hola|adios|siento|senor|senora|verdad|mentira|culpa|claro|listo|largate|imposible|tranquilo|tranquila|sabes|entiendo|necesito|importa|pasa|hacer|decir|soy|eres|somos|voy|vas)\b/i;
const EN_SIGNAL_RE =
  /\b(the|and|you|your|that|this|with|have|will|would|could|should|what|when|where|why|who|how|are|was|were|don't|can't|won't|isn't|aren't|didn't|i'm|you're|he's|she's|we're|they're|it's|please|sorry|thank|thanks|hello|hey|stop|wait|leave|because|really|never|always|nothing|everything)\b/i;

function foldLatinAccents(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function classifyCuesLanguage(cues) {
  let esCues = 0;
  let enCues = 0;
  let esStrongMarks = 0;
  for (const c of cues || []) {
    const raw = String(c?.text || "").trim();
    if (!raw) continue;
    const folded = foldLatinAccents(raw);
    const esDiacriticHits = (raw.match(/[¿¡ñáéíóúü]/gi) || []).length;
    const hasEsMark = esDiacriticHits > 0;
    const esWordHits = (folded.match(new RegExp(ES_SIGNAL_RE.source, "gi")) || []).length;
    const enWordHits = (raw.match(new RegExp(EN_SIGNAL_RE.source, "gi")) || []).length;
    const hasEnContraction =
      /\b(don't|can't|won't|isn't|aren't|didn't|i'm|you're|he's|she's|we're|they're|it's)\b/i.test(raw);

    esStrongMarks += esDiacriticHits + esWordHits;

    if (hasEsMark || (esWordHits >= 2 && esWordHits > enWordHits)) {
      esCues++;
    } else if (!hasEsMark && ((enWordHits >= 2 && esWordHits === 0) || (hasEnContraction && esWordHits === 0))) {
      enCues++;
    }
  }
  return { esCues, enCues, esStrongMarks };
}

async function detectWebGpu() {
  if (webgpuDisabled) return false;
  if (typeof navigator !== "undefined" && navigator.gpu) {
    try {
      const adapter = await navigator.gpu.requestAdapter();
      return Boolean(adapter);
    } catch {
      // Ignore and fallback to wasm
    }
  }
  return false;
}

function makeProgressCallback() {
  return (info) => {
    if (!info) return;
    if (
      info.status === "progress" ||
      info.status === "download" ||
      info.status === "initiate" ||
      info.status === "done"
    ) {
      self.postMessage({
        type: "progress",
        status: info.status,
        file: info.file || "",
        progress: typeof info.progress === "number" ? info.progress : null,
        loaded: typeof info.loaded === "number" ? info.loaded : 0,
        total: typeof info.total === "number" ? info.total : 0
      });
    }
  };
}

async function loadPipelineOnHost(host, model, forceWasm, progressCallback) {
  env.remoteHost = host;
  const tryGpu = !forceWasm && (await detectWebGpu());
  const shortName = model.split("/").pop();
  let pipe = null;
  let deviceUsed = "wasm";

  if (tryGpu) {
    self.postMessage({
      type: "status",
      state: "loading",
      message: `正在加载 ${shortName} (WebGPU)...`
    });
    try {
      const decoderDtype = model.includes("small") ? "q8" : "fp32";
      pipe = await pipeline("automatic-speech-recognition", model, {
        device: "webgpu",
        dtype: { encoder_model: "fp32", decoder_model_merged: decoderDtype },
        progress_callback: progressCallback
      });
      await pipe(new Float32Array(16000), {
        return_timestamps: false,
        task: "transcribe",
        condition_on_previous_text: false
      });
      deviceUsed = "webgpu";
    } catch {
      webgpuDisabled = true;
      self.postMessage({
        type: "status",
        state: "loading",
        message: "WebGPU 不可用，自动切换 WASM (q8)..."
      });
      pipe = null;
    }
  }

  if (!pipe) {
    self.postMessage({
      type: "status",
      state: "loading",
      message: `正在加载 ${shortName} (WASM q8)...`
    });
    pipe = await pipeline("automatic-speech-recognition", model, {
      device: "wasm",
      dtype: { encoder_model: "q8", decoder_model_merged: "q8" },
      progress_callback: progressCallback
    });
    deviceUsed = "wasm";
  }

  return { pipe, deviceUsed };
}

async function ensureModel({ model, mirror = false, forceWasm = false }) {
  const hosts = mirror
    ? ["https://hf-mirror.com/", "https://huggingface.co/"]
    : ["https://huggingface.co/", "https://hf-mirror.com/"];

  if (
    transcriber &&
    currentModelId === model &&
    (!forceWasm || currentDevice === "wasm") &&
    (currentRemoteHost === hosts[0] || !mirror)
  ) {
    return { model: currentModelId, device: currentDevice, host: currentRemoteHost };
  }

  if (transcriber && typeof transcriber.dispose === "function") {
    try {
      await transcriber.dispose();
    } catch {
      // Ignore dispose errors
    }
  }
  transcriber = null;

  const progressCallback = makeProgressCallback();
  let lastErr = null;

  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i];
    try {
      const { pipe, deviceUsed } = await loadPipelineOnHost(host, model, forceWasm, progressCallback);
      transcriber = pipe;
      currentDevice = deviceUsed;
      currentModelId = model;
      currentRemoteHost = host;

      self.postMessage({
        type: "status",
        state: "ready",
        device: currentDevice,
        model: currentModelId,
        host: currentRemoteHost,
        message: `AI 模型就绪 (${currentDevice.toUpperCase()})`
      });

      return { model: currentModelId, device: currentDevice, host: currentRemoteHost };
    } catch (err) {
      lastErr = err;
      if (i + 1 < hosts.length) {
        self.postMessage({
          type: "status",
          state: "loading",
          message: "当前线路受限，自动切换备用线路加载模型..."
        });
      }
    }
  }

  throw new Error(
    `模型下载失败（所有线路均不可达，请检查网络或代理设置）${lastErr?.message ? `: ${lastErr.message}` : ""}`
  );
}

function cleanText(raw) {
  return String(raw || "")
    .replace(/<\|[^|>]+\|>/g, " ")
    .replace(/\uFFFD/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isFilteredCueText(text) {
  if (!text) return true;
  if (HALLUCINATION_RE.test(text)) return true;
  if (BOILERPLATE_HALLUCINATION_RE.test(text)) return true;
  return false;
}

function normalizeLanguage(langRaw) {
  const s = String(langRaw || "").trim().toLowerCase();
  if (!s || s === "auto") return "";
  const base = s.split(/[-_]/)[0];
  return WHISPER_LANG_MAP[base] || base;
}

function normalizeChunks(result, durationFallback = 0) {
  const rawChunks = Array.isArray(result?.chunks) ? result.chunks : [];
  const cues = [];
  let prevEnd = 0;

  for (let i = 0; i < rawChunks.length; i++) {
    const c = rawChunks[i];
    const text = cleanText(c?.text);
    if (isFilteredCueText(text)) continue;

    const ts = Array.isArray(c.timestamp) ? c.timestamp : [prevEnd, null];
    let start = typeof ts[0] === "number" && Number.isFinite(ts[0]) ? Math.max(0, ts[0]) : prevEnd;
    if (start < prevEnd) start = prevEnd;

    let end = typeof ts[1] === "number" && Number.isFinite(ts[1]) ? ts[1] : null;
    if (end === null) {
      const nextTs = rawChunks[i + 1]?.timestamp?.[0];
      end =
        typeof nextTs === "number" && nextTs > start
          ? nextTs
          : Math.max(start + 1.5, durationFallback || start + 2.5);
    }
    if (durationFallback > 0) {
      end = Math.min(durationFallback + 0.3, end);
    }
    if (end <= start) end = start + 0.4;

    const prev = cues[cues.length - 1];
    if (prev && prev.text.toLowerCase() === text.toLowerCase()) {
      prev.end = Number(Math.max(prev.end, end).toFixed(3));
      prevEnd = prev.end;
      continue;
    }

    const row = {
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text
    };
    cues.push(row);
    prevEnd = row.end;
  }

  if (cues.length === 0 && typeof result?.text === "string") {
    const t = cleanText(result.text);
    if (!isFilteredCueText(t)) {
      cues.push({
        start: 0,
        end: Math.max(1.5, durationFallback || 3),
        text: t
      });
    }
  }

  return cues;
}

function isGarbledOutput(cues, duration, rawText) {
  if (/\uFFFD|[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(String(rawText || ""))) return true;
  if (!cues.length) return false;
  if (cues.length > Math.max(16, Math.ceil((duration || 10) * 1.5))) return true;
  let streak = 1;
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].text.toLowerCase() === cues[i - 1].text.toLowerCase()) {
      streak++;
      if (streak >= 3) return true;
    } else {
      streak = 1;
    }
  }
  return false;
}

async function runTranscribe({ model, mirror, audio, language, hintLanguage, durationSec }) {
  await ensureModel({ model, mirror, forceWasm: false });
  const options = {
    task: "transcribe",
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: true,
    condition_on_previous_text: false
  };
  const normLang = normalizeLanguage(language);
  if (normLang) options.language = normLang;

  let out;
  let cues = [];
  let needWasmRetry = false;

  try {
    out = await transcriber(audio, options);
    cues = normalizeChunks(out, durationSec || 0);
    if (currentDevice === "webgpu" && isGarbledOutput(cues, durationSec || 0, out?.text)) {
      needWasmRetry = true;
    }
  } catch (err) {
    if (currentDevice === "webgpu") {
      needWasmRetry = true;
    } else {
      throw err;
    }
  }

  if (needWasmRetry) {
    webgpuDisabled = true;
    self.postMessage({
      type: "status",
      state: "loading",
      message: "WebGPU 推理异常，切换 WASM 重跑本段..."
    });
    await ensureModel({ model, mirror, forceWasm: true });
    out = await transcriber(audio, options);
    cues = normalizeChunks(out, durationSec || 0);
  }

  let detectedLanguage = "";
  if (normLang === "spanish") {
    detectedLanguage = "es";
  } else if (normLang === "english") {
    detectedLanguage = "en";
  } else if (!normLang && cues.length > 0) {
    const { esCues, enCues, esStrongMarks } = classifyCuesLanguage(cues);
    const joinedText = cues.map((c) => c.text).join(" ");
    const hasNonLatinScript = /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(joinedText);
    const shouldRetrySpanish =
      (esCues >= 1 && enCues >= 1 && esStrongMarks >= 2) ||
      (hintLanguage === "es" && enCues >= 1 && esCues === 0 && !hasNonLatinScript);

    if (shouldRetrySpanish) {
      try {
        self.postMessage({
          type: "status",
          state: "loading",
          message: "检测到西语混合/漂移，锁定西语 (ES) 重新识别本段..."
        });
        const esOut = await transcriber(audio, { ...options, language: "spanish" });
        const esRetryCues = normalizeChunks(esOut, durationSec || 0);
        const retryStats = classifyCuesLanguage(esRetryCues);
        if (
          esRetryCues.length > 0 &&
          !isGarbledOutput(esRetryCues, durationSec || 0, esOut?.text) &&
          retryStats.esCues > esCues
        ) {
          cues = esRetryCues;
          detectedLanguage = "es";
        }
      } catch {
        // Keep initial cues if Spanish retry fails
      }
    }

    if (!detectedLanguage) {
      if (esCues >= 2 && esCues >= enCues * 2) {
        detectedLanguage = "es";
      } else if (enCues >= 1 && esCues === 0) {
        detectedLanguage = "en";
      }
    }
  }

  if (cues.length > 0 && audio && audio.length > 0) {
    cues = alignCuesToAudioOnset(cues, audio, 16000);
  }

  return { cues, detectedLanguage };
}

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  workerJobChain = workerJobChain
    .then(async () => {
      if (msg.type === "init") {
        const info = await ensureModel({ model: msg.model, mirror: msg.mirror });
        self.postMessage({ type: "result", id: msg.id, ok: true, info });
        return;
      }

      if (msg.type === "transcribe") {
        const { cues, detectedLanguage } = await runTranscribe(msg);
        self.postMessage({
          type: "result",
          id: msg.id,
          ok: true,
          cues,
          device: currentDevice,
          detectedLanguage
        });
      }
    })
    .catch((err) => {
      self.postMessage({
        type: "status",
        state: "error",
        message: `模型错误: ${err?.message || err}`
      });
      self.postMessage({
        type: "result",
        id: msg.id,
        ok: false,
        error: err?.message || String(err)
      });
    });
});
