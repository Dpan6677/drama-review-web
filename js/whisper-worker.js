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
  const hosts = mirror
    ? ["https://hf-mirror.com/", "https://huggingface.co/"]
    : ["https://huggingface.co/", "https://hf-mirror.com/"];

  const deviceMatches = forceWasm
    ? currentDevice === "wasm"
    : currentDevice === "webgpu" || webgpuDisabled;

  if (
    transcriber &&
    currentModelId === model &&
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

async function runTranscribe({ model, mirror, audio, language, durationSec, forceWasm = true }) {
  await ensureModel({ model, mirror, forceWasm: Boolean(forceWasm) });
  const options = {
    task: "transcribe",
    return_timestamps: true,
    condition_on_previous_text: false
  };
  if (audio && audio.length > 29 * 16000) {
    options.chunk_length_s = 30;
    options.stride_length_s = 5;
  }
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

  if (cues.length > 0 && audio && audio.length > 0) {
    cues = alignCuesToAudioOnset(cues, audio, 16000);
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
