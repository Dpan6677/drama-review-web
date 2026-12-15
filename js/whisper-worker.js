import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1";
import { splitAndAlignCues, groupWordChunksIntoCues, sanitizeRepetitiveCues } from "./audio-aligner.js?v=23";

env.allowLocalModels = false;
env.useBrowserCache = true;

const TIMESTAMPED_MODEL_MAP = {
  "onnx-community/whisper-tiny": "onnx-community/whisper-tiny_timestamped",
  "onnx-community/whisper-base": "onnx-community/whisper-base_timestamped",
  "onnx-community/whisper-small": "onnx-community/whisper-small_timestamped",
  "onnx-community/whisper-large-v3-turbo": "onnx-community/whisper-large-v3-turbo_timestamped"
};

function resolveModelId(model) {
  return TIMESTAMPED_MODEL_MAP[model] || model;
}

let currentModelId = null;
let currentSupportsWordTs = false;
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
  en: "english"
};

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

function getModelDtypes(model, device) {
  const m = String(model || "").toLowerCase();
  if (m.includes("large-v3-turbo")) {
    return { encoder_model: "q4", decoder_model_merged: "q4" };
  }
  if (device === "webgpu") {
    return {
      encoder_model: "fp32",
      decoder_model_merged: m.includes("small") ? "q8" : "fp32"
    };
  }
  return { encoder_model: "q8", decoder_model_merged: "q8" };
}

async function loadPipelineOnHost(host, model, forceWasm, progressCallback) {
  env.remoteHost = host;
  const tryGpu = !forceWasm && (await detectWebGpu());
  const shortName = model.split("/").pop();
  const isTurbo = String(model || "").toLowerCase().includes("large-v3-turbo");
  const wasmTag = isTurbo ? "q4" : "q8";
  let pipe = null;
  let deviceUsed = "wasm";

  if (tryGpu) {
    self.postMessage({
      type: "status",
      state: "loading",
      message: `正在加载 ${shortName} (WebGPU)...`
    });
    try {
      pipe = await pipeline("automatic-speech-recognition", model, {
        device: "webgpu",
        dtype: getModelDtypes(model, "webgpu"),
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
        message: `WebGPU 不可用，自动切换 WASM (${wasmTag})...`
      });
      pipe = null;
    }
  }

  if (!pipe) {
    self.postMessage({
      type: "status",
      state: "loading",
      message: `正在加载 ${shortName} (WASM ${wasmTag})...`
    });
    pipe = await pipeline("automatic-speech-recognition", model, {
      device: "wasm",
      dtype: getModelDtypes(model, "wasm"),
      progress_callback: progressCallback
    });
    deviceUsed = "wasm";
  }

  return { pipe, deviceUsed };
}

async function ensureModel({ model, mirror = false, forceWasm = true }) {
  const resolvedModel = resolveModelId(model);
  const hosts = mirror
    ? ["https://hf-mirror.com/", "https://huggingface.co/"]
    : ["https://huggingface.co/", "https://hf-mirror.com/"];

  const deviceMatches = forceWasm
    ? currentDevice === "wasm"
    : currentDevice === "webgpu" || webgpuDisabled;

  if (
    transcriber &&
    currentModelId === resolvedModel &&
    deviceMatches &&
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
  currentSupportsWordTs = false;

  const progressCallback = makeProgressCallback();
  let lastErr = null;

  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i];
    try {
      const { pipe, deviceUsed } = await loadPipelineOnHost(host, resolvedModel, forceWasm, progressCallback);
      transcriber = pipe;
      currentDevice = deviceUsed;
      currentModelId = resolvedModel;
      currentSupportsWordTs = resolvedModel.endsWith("_timestamped");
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

function normalizeCueKeyForLoop(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/^[-–—•\s]+/, "")
    .replace(/[.,!?¡¿。！？…:;'"«»()\[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hasRawTextRepetitionLoop(rawText) {
  const s = String(rawText || "").replace(/\s+/g, " ").trim();
  if (s.length < 18) return false;
  const loopRe =
    /((?:[-–—]\s*)?[A-Za-zÀ-ÖØ-öø-ÿ0-9¡¿\u4e00-\u9fff']+(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ0-9¡¿\u4e00-\u9fff']+){0,3}[.,!?¡¿。！？…]*)(?:\s+\1){4,}/i;
  return loopRe.test(s);
}

function hasRawWordLoop(wordChunks, rawText, durationSec) {
  if (hasRawTextRepetitionLoop(rawText)) return true;
  if (!Array.isArray(wordChunks) || wordChunks.length < 10) return false;

  // Check if an excessive number of tokens piled up at the very end of the clip
  if (durationSec > 0) {
    const tailThreshold = Math.max(0, durationSec - 0.6);
    let tailCount = 0;
    for (const c of wordChunks) {
      const t0 = Array.isArray(c?.timestamp) ? c.timestamp[0] : null;
      if (typeof t0 === "number" && Number.isFinite(t0) && t0 >= tailThreshold) {
        tailCount++;
      }
    }
    if (tailCount >= 12 && tailCount / wordChunks.length >= 0.45) {
      return true;
    }
  }

  // Check consecutive identical normalized tokens (e.g. "dios" repeated >= 6 times)
  let streak = 1;
  let prevTok = "";
  for (const c of wordChunks) {
    const tok = normalizeCueKeyForLoop(c?.text);
    if (!tok) continue;
    if (tok === prevTok) {
      streak++;
      if (streak >= 6) return true;
    } else {
      prevTok = tok;
      streak = 1;
    }
  }
  return false;
}

function isGarbledOutput(cues, duration, rawText) {
  if (/\uFFFD|[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(String(rawText || ""))) return true;
  if (hasRawTextRepetitionLoop(rawText)) return true;
  if (!cues.length) return false;
  if (cues.length > Math.max(16, Math.ceil((duration || 10) * 1.4))) return true;
  let streak = 1;
  for (let i = 1; i < cues.length; i++) {
    const prevK = normalizeCueKeyForLoop(cues[i - 1].text);
    const curK = normalizeCueKeyForLoop(cues[i].text);
    if (curK && curK === prevK) {
      streak++;
      if (streak >= 3) return true;
    } else {
      streak = 1;
    }
  }
  return false;
}

async function runTranscribe({ model, mirror, audio, language, durationSec, forceWasm = true }) {
  await ensureModel({ model, mirror, forceWasm: Boolean(forceWasm) });
  const effDur = durationSec || (audio ? audio.length / 16000 : 0);
  const baseOptions = {
    task: "transcribe",
    condition_on_previous_text: false
  };
  if (audio && audio.length > 29 * 16000) {
    baseOptions.chunk_length_s = 30;
    baseOptions.stride_length_s = 5;
  }
  const normLang = normalizeLanguage(language);
  if (normLang) baseOptions.language = normLang;

  const runOnce = async (pipe) => {
    if (currentSupportsWordTs) {
      try {
        const outWord = await pipe(audio, { ...baseOptions, return_timestamps: "word" });
        const rawLooped = hasRawWordLoop(outWord?.chunks, outWord?.text, effDur);
        if (!rawLooped && Array.isArray(outWord?.chunks) && outWord.chunks.length > 0) {
          let wordCues = groupWordChunksIntoCues(outWord.chunks, audio, 16000, effDur);
          wordCues = wordCues.filter((c) => !isFilteredCueText(c.text));
          if (
            !isGarbledOutput(wordCues, effDur, outWord?.text) &&
            (wordCues.length > 0 || !cleanText(outWord?.text))
          ) {
            return { out: outWord, cues: wordCues, usedWordTs: true };
          }
        }
        if (rawLooped) {
          console.warn("Word-level timestamps hit repetition loop, falling back to segment timestamps.");
        }
      } catch (wordErr) {
        console.warn("Word-level timestamps failed, falling back to segment timestamps:", wordErr);
      }
    }

    let outSeg = await pipe(audio, { ...baseOptions, return_timestamps: true });
    let segCues = normalizeChunks(outSeg, effDur);
    if (segCues.length > 0) {
      segCues = splitAndAlignCues(segCues, audio, 16000, effDur);
    }

    if (isGarbledOutput(segCues, effDur, outSeg?.text)) {
      try {
        const dampedOut = await pipe(audio, {
          ...baseOptions,
          return_timestamps: true,
          no_repeat_ngram_size: 4
        });
        let dampedCues = normalizeChunks(dampedOut, effDur);
        if (dampedCues.length > 0) {
          dampedCues = splitAndAlignCues(dampedCues, audio, 16000, effDur);
        }
        if (!isGarbledOutput(dampedCues, effDur, dampedOut?.text)) {
          outSeg = dampedOut;
          segCues = dampedCues;
        }
      } catch {
        // Keep sanitized segment cues
      }
    }

    segCues = sanitizeRepetitiveCues(segCues, effDur);
    return { out: outSeg, cues: segCues, usedWordTs: false };
  };

  let out;
  let cues = [];
  let needWasmRetry = false;

  try {
    const res = await runOnce(transcriber);
    out = res.out;
    cues = res.cues;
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
    const res = await runOnce(transcriber);
    out = res.out;
    cues = res.cues;
  }

  return cues;
}

self.addEventListener("message", (event) => {
  const msg = event.data;
  if (!msg || !msg.type) return;

  workerJobChain = workerJobChain
    .then(async () => {
      if (msg.type === "init") {
        const info = await ensureModel({
          model: msg.model,
          mirror: msg.mirror,
          forceWasm: typeof msg.forceWasm === "boolean" ? msg.forceWasm : true
        });
        self.postMessage({ type: "result", id: msg.id, ok: true, info });
        return;
      }

      if (msg.type === "transcribe") {
        const cues = await runTranscribe(msg);
        self.postMessage({
          type: "result",
          id: msg.id,
          ok: true,
          cues,
          device: currentDevice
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
