import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 18768);
const HOST = "127.0.0.1";
const JY_SCRIPT = path.join(__dirname, "jianying-capture.ps1");
const NATIVE_ASR_STAGE_DIR = path.join(
  process.env.LOCALAPPDATA || os.tmpdir(),
  "DramaDeliveryHelper",
  "native-asr"
);
const ASR_MUSIC_RE = /^\s*(?:\[[^\]]*(?:blank|music|m[uú]sica|applause|aplausos|laughter|risas|silence|silencio|noise|ruido|inaudible|sound|sfx)[^\]]*\]|\([^)]*(?:music|m[uú]sica|applause|aplausos|laughter|risas|silence|silencio|noise|ruido|inaudible|sound|sfx)[^)]*\)|[♪♫♬\s.,!?¡¿\-—]+)\s*$/i;
let asrQueue = Promise.resolve();
let cachedNativeAsr = null;

function isAsciiPath(p) {
  return /^[\x20-\x7E]*$/.test(String(p || ""));
}

function copyFileIfSizeDiffers(src, dst) {
  if (!fs.existsSync(src)) return false;
  const srcStat = fs.statSync(src);
  if (fs.existsSync(dst)) {
    const dstStat = fs.statSync(dst);
    if (dstStat.size === srcStat.size) return false;
  }
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return true;
}

function pickBestModelFile(modelsDir) {
  if (!modelsDir || !fs.existsSync(modelsDir)) return "";
  let files = [];
  try {
    files = fs.readdirSync(modelsDir).filter((f) => /^ggml-.*\.bin$/i.test(f));
  } catch {
    return "";
  }
  if (files.length === 0) return "";
  const priority = [
    /ggml-small\.bin$/i,
    /ggml-medium\.bin$/i,
    /ggml-large-v3-turbo/i,
    /ggml-base\.bin$/i,
    /ggml-tiny\.bin$/i
  ];
  for (const re of priority) {
    const hit = files.find((f) => re.test(f));
    if (hit) return path.join(modelsDir, hit);
  }
  return path.join(modelsDir, files[0]);
}

function ensureNativeWhisperReady() {
  if (
    cachedNativeAsr &&
    fs.existsSync(cachedNativeAsr.cliPath) &&
    fs.existsSync(cachedNativeAsr.modelPath)
  ) {
    return cachedNativeAsr;
  }

  const localAppData = process.env.LOCALAPPDATA || "";
  const cliCandidates = [
    process.env.WHISPER_CLI_PATH || "",
    path.join(__dirname, "bin", "whisper-cli.exe"),
    path.join(NATIVE_ASR_STAGE_DIR, "whisper-cli.exe"),
    "D:\\方治平\\短剧审片工作台——桑版\\_release\\runtime-win\\whisper-cli.exe",
    "W:\\短剧审片工作台\\_release\\runtime-win\\whisper-cli.exe",
    "\\\\192.168.110.96\\public\\短剧审片工作台\\_release\\runtime-win\\whisper-cli.exe",
    localAppData ? path.join(localAppData, "VideoTranslatorWeb", "client_app", "bin", "win", "whisper-cli.exe") : ""
  ].filter(Boolean);

  const modelDirCandidates = [
    process.env.WHISPER_MODEL_PATH || "",
    path.join(__dirname, "models"),
    NATIVE_ASR_STAGE_DIR,
    "D:\\方治平\\短剧审片工作台——桑版\\_release\\models",
    "W:\\短剧审片工作台\\_release\\models",
    "\\\\192.168.110.96\\public\\短剧审片工作台\\_release\\models",
    localAppData ? path.join(localAppData, "VideoTranslatorWeb", "client_app", "models") : ""
  ].filter(Boolean);

  let foundCli = "";
  for (const c of cliCandidates) {
    if (fs.existsSync(c)) {
      foundCli = c;
      break;
    }
  }

  let foundModel = "";
  for (const m of modelDirCandidates) {
    if (fs.existsSync(m)) {
      const st = fs.statSync(m);
      if (st.isFile() && /\.bin$/i.test(m)) {
        foundModel = m;
        break;
      }
      if (st.isDirectory()) {
        const picked = pickBestModelFile(m);
        if (picked) {
          foundModel = picked;
          break;
        }
      }
    }
  }

  if (!foundCli || !foundModel) {
    return { ready: false, engine: "whisper.cpp", cliPath: "", modelPath: "", modelName: "", threads: 0 };
  }

  let runCli = foundCli;
  let runModel = foundModel;

  // whisper-cli.exe on Windows uses ANSI fopen, which fails on non-ASCII (Chinese) paths.
  // Stage executable, sibling DLLs, and model once into an ASCII-safe directory.
  if (!isAsciiPath(foundCli) || !isAsciiPath(foundModel)) {
    try {
      fs.mkdirSync(NATIVE_ASR_STAGE_DIR, { recursive: true });
      const cliDir = path.dirname(foundCli);
      const cliTarget = path.join(NATIVE_ASR_STAGE_DIR, path.basename(foundCli));
      copyFileIfSizeDiffers(foundCli, cliTarget);
      for (const ent of fs.readdirSync(cliDir)) {
        if (/\.dll$/i.test(ent)) {
          copyFileIfSizeDiffers(path.join(cliDir, ent), path.join(NATIVE_ASR_STAGE_DIR, ent));
        }
      }
      const modelTarget = path.join(NATIVE_ASR_STAGE_DIR, path.basename(foundModel));
      copyFileIfSizeDiffers(foundModel, modelTarget);
      runCli = cliTarget;
      runModel = modelTarget;
    } catch (err) {
      console.error("[native-asr] stage error:", err?.message || err);
    }
  }

  const threads = Math.max(2, Math.min(8, os.cpus()?.length || 4));
  cachedNativeAsr = {
    ready: fs.existsSync(runCli) && fs.existsSync(runModel),
    engine: "whisper.cpp",
    cliPath: runCli,
    modelPath: runModel,
    modelName: path.basename(runModel),
    threads
  };
  return cachedNativeAsr;
}

function readRawBodyBuffer(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("音频请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function runWhisperCppOnce(asrInfo, wavBuffer, lang = "auto") {
  const id = crypto.randomBytes(6).toString("hex");
  const wavPath = path.join(os.tmpdir(), `drama-asr-${id}.wav`);
  const outPrefix = path.join(os.tmpdir(), `drama-asr-${id}-out`);
  const jsonPath = `${outPrefix}.json`;
  const cleanLang = ["es", "en", "auto", "zh", "fr", "pt", "de", "ja", "ko"].includes(String(lang || "").toLowerCase())
    ? String(lang).toLowerCase()
    : "auto";
  const t0 = Date.now();

  return new Promise((resolve, reject) => {
    try {
      fs.writeFileSync(wavPath, wavBuffer);
    } catch (err) {
      reject(new Error(`写入临时 WAV 失败: ${err?.message || err}`));
      return;
    }

    const args = [
      "-m",
      asrInfo.modelPath,
      "-f",
      wavPath,
      "-l",
      cleanLang,
      "-t",
      String(asrInfo.threads || 4),
      "-oj",
      "-of",
      outPrefix,
      "-sns",
      "-np"
    ];

    execFile(
      asrInfo.cliPath,
      args,
      { cwd: path.dirname(asrInfo.cliPath), timeout: 180000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (err, _stdout, stderr) => {
        try {
          if (err) {
            reject(new Error(`whisper-cli 失败: ${String(stderr || err.message).trim().slice(0, 240)}`));
            return;
          }
          if (!fs.existsSync(jsonPath)) {
            reject(new Error("whisper-cli 未生成输出 JSON"));
            return;
          }
          const raw = fs.readFileSync(jsonPath, "utf8");
          const parsed = JSON.parse(raw);
          const cues = [];
          for (const seg of parsed?.transcription || []) {
            const text = String(seg?.text || "")
              .replace(/\s+/g, " ")
              .trim();
            if (!text || ASR_MUSIC_RE.test(text)) continue;
            const fromMs = Number(seg?.offsets?.from ?? 0);
            const toMs = Number(seg?.offsets?.to ?? fromMs + 500);
            const start = Math.max(0, fromMs / 1000);
            const end = Math.max(start + 0.1, toMs / 1000);
            cues.push({ start, end, text });
          }
          resolve({
            ok: true,
            cues,
            language: parsed?.result?.language || cleanLang,
            elapsedMs: Date.now() - t0,
            engine: "whisper.cpp",
            model: asrInfo.modelName
          });
        } catch (parseErr) {
          reject(new Error(`解析 whisper.cpp 输出失败: ${parseErr?.message || parseErr}`));
        } finally {
          for (const p of [wavPath, jsonPath]) {
            try {
              if (fs.existsSync(p)) fs.unlinkSync(p);
            } catch {
              // Ignore cleanup error
            }
          }
        }
      }
    );
  });
}

function enqueueNativeAsr(wavBuffer, lang) {
  const task = () => {
    const asrInfo = ensureNativeWhisperReady();
    if (!asrInfo.ready) {
      throw new Error("未检测到本地 whisper-cli.exe 或 ggml 模型文件");
    }
    return runWhisperCppOnce(asrInfo, wavBuffer, lang);
  };
  const p = asrQueue.then(task, task);
  asrQueue = p.catch(() => {});
  return p;
}

const nativeAsrInstallState = {
  status: "idle", // idle | running | done | error
  percent: 0,
  message: "",
  error: ""
};

async function downloadFileWithFallback(urls, destPath, onProgress) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;
  let lastErr = null;
  for (const u of urls) {
    try {
      const resp = await fetch(u, { redirect: "follow" });
      if (!resp.ok || !resp.body) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const total = Number(resp.headers.get("content-length") || 0);
      const out = fs.createWriteStream(partPath);
      const reader = resp.body.getReader();
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            out.write(Buffer.from(value));
            received += value.byteLength;
            if (onProgress) onProgress(received, total);
          }
        }
      } finally {
        await new Promise((r) => out.end(r));
      }
      if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      fs.renameSync(partPath, destPath);
      return;
    } catch (err) {
      lastErr = err;
      try {
        if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
      } catch {
        // Ignore cleanup
      }
    }
  }
  throw lastErr || new Error("下载失败");
}

async function runInstallNativeAsr() {
  if (nativeAsrInstallState.status === "running") return;
  nativeAsrInstallState.status = "running";
  nativeAsrInstallState.percent = 2;
  nativeAsrInstallState.error = "";
  nativeAsrInstallState.message = "正在检测本地及公司共享盘是否已有组件...";

  try {
    cachedNativeAsr = null;
    const existing = ensureNativeWhisperReady();
    if (existing.ready) {
      nativeAsrInstallState.status = "done";
      nativeAsrInstallState.percent = 100;
      nativeAsrInstallState.message = `✅ 已就绪（${existing.modelName}）`;
      return;
    }

    fs.mkdirSync(NATIVE_ASR_STAGE_DIR, { recursive: true });
    const cliTarget = path.join(NATIVE_ASR_STAGE_DIR, "whisper-cli.exe");
    if (!fs.existsSync(cliTarget)) {
      nativeAsrInstallState.message = "正在下载 whisper.cpp 可执行引擎（约 15MB）...";
      const zipPath = path.join(NATIVE_ASR_STAGE_DIR, "whisper-bin-x64.zip");
      await downloadFileWithFallback(
        [
          "https://github.com/ggml-org/whisper.cpp/releases/latest/download/whisper-bin-x64.zip",
          "https://gh-proxy.com/https://github.com/ggml-org/whisper.cpp/releases/latest/download/whisper-bin-x64.zip"
        ],
        zipPath,
        (got, total) => {
          const pct = total > 0 ? Math.min(24, Math.round((got / total) * 24)) : 12;
          nativeAsrInstallState.percent = Math.max(2, pct);
          nativeAsrInstallState.message = `正在下载 whisper.cpp 引擎 (${(got / 1048576).toFixed(1)} MB)...`;
        }
      );

      nativeAsrInstallState.message = "正在解压 whisper.cpp 引擎组件...";
      const tmpExtract = path.join(NATIVE_ASR_STAGE_DIR, "_extract");
      const ps = `
if (Test-Path -LiteralPath '${tmpExtract.replace(/'/g, "''")}') { Remove-Item -LiteralPath '${tmpExtract.replace(/'/g, "''")}' -Recurse -Force }
Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${tmpExtract.replace(/'/g, "''")}' -Force
Get-ChildItem -LiteralPath '${tmpExtract.replace(/'/g, "''")}' -Recurse -File | Where-Object { $_.Extension -in @('.exe','.dll') } | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination '${NATIVE_ASR_STAGE_DIR.replace(/'/g, "''")}' -Force }
Remove-Item -LiteralPath '${tmpExtract.replace(/'/g, "''")}' -Recurse -Force
Remove-Item -LiteralPath '${zipPath.replace(/'/g, "''")}' -Force -ErrorAction SilentlyContinue
`;
      await new Promise((resolve, reject) => {
        execFile(
          "powershell.exe",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePsCommand(ps)],
          { timeout: 120000, windowsHide: true },
          (err, _out, stderr) => {
            if (err) reject(new Error(`解压失败: ${String(stderr || err.message).slice(0, 180)}`));
            else resolve();
          }
        );
      });
    }

    const modelTarget = path.join(NATIVE_ASR_STAGE_DIR, "ggml-small.bin");
    if (!fs.existsSync(modelTarget)) {
      nativeAsrInstallState.percent = 26;
      nativeAsrInstallState.message = "正在下载 ggml-small.bin 语音模型（约 465MB，国内镜像）...";
      await downloadFileWithFallback(
        [
          "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
          "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin"
        ],
        modelTarget,
        (got, total) => {
          const base = total > 0 ? Math.round((got / total) * 72) : 35;
          nativeAsrInstallState.percent = Math.min(98, 26 + base);
          nativeAsrInstallState.message = `正在下载 ggml-small.bin 模型 (${(got / 1048576).toFixed(1)} MB${
            total > 0 ? ` / ${(total / 1048576).toFixed(1)} MB` : ""
          })...`;
        }
      );
    }

    cachedNativeAsr = null;
    const verified = ensureNativeWhisperReady();
    if (!verified.ready) {
      throw new Error("组件下载完成但未检测到 whisper-cli.exe 或 ggml-small.bin");
    }
    nativeAsrInstallState.status = "done";
    nativeAsrInstallState.percent = 100;
    nativeAsrInstallState.message = `✅ 安装完成！已就绪（${verified.modelName}）`;
  } catch (err) {
    nativeAsrInstallState.status = "error";
    nativeAsrInstallState.error = err?.message || String(err);
    nativeAsrInstallState.message = `下载失败：${nativeAsrInstallState.error}`;
  }
}

const jobs = new Map();
let activeChild = null;
let activeBrowserProc = null;
let activePickerProc = null;

function encodePsCommand(script) {
  return Buffer.from(String(script || ""), "utf16le").toString("base64");
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function nowTimeStr() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function addLog(job, msg) {
  if (!job) return;
  job.logs.push(`[${nowTimeStr()}] ${msg}`);
  if (job.logs.length > 160) job.logs.shift();
  console.log(`[job ${job.id}] ${msg}`);
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Cache-Control", "no-store");
}

function sendJson(res, status, obj) {
  setCorsHeaders(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > 2 * 1024 * 1024) {
        reject(new Error("请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(new Error("JSON 格式无效"));
      }
    });
    req.on("error", reject);
  });
}

function findBrowserExecutable() {
  const candidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe")
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return "";
}

function checkJianyingDry() {
  return new Promise((resolve) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", JY_SCRIPT, "-DryCheck"],
      { timeout: 12000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          resolve({ running: false, title: "", ocrReady: false });
          return;
        }
        const line = String(stdout || "")
          .split(/\r?\n/)
          .find((l) => l.startsWith("JSON:"));
        if (!line) {
          resolve({ running: false, title: "", ocrReady: false });
          return;
        }
        try {
          const parsed = JSON.parse(line.slice(5));
          resolve({
            running: Boolean(parsed.running),
            title: String(parsed.title || ""),
            ocrReady: Boolean(parsed.ocrReady)
          });
        } catch {
          resolve({ running: false, title: "", ocrReady: false });
        }
      }
    );
  });
}

function pickFolderDialog(title = "请选择文件夹", initialDir = "") {
  if (activePickerProc) {
    try {
      activePickerProc.kill();
    } catch {
      // Ignore
    }
    activePickerProc = null;
  }

  return new Promise((resolve) => {
    const safeTitle = String(title || "请选择文件夹").replace(/'/g, "''");
    const safeDir = String(initialDir || "").replace(/'/g, "''");
    const ps = `
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$owner = New-Object System.Windows.Forms.Form
$owner.Text = '${safeTitle}'
$owner.TopMost = $true
$owner.ShowInTaskbar = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow
$owner.Width = 10
$owner.Height = 10
$owner.Opacity = 0.01
$owner.Show()
$owner.BringToFront()
$owner.Activate()
[System.Windows.Forms.Application]::DoEvents()

$selectedPath = ""
try {
  $ofd = New-Object System.Windows.Forms.OpenFileDialog
  $ofd.Title = '${safeTitle}'
  $ofd.ValidateNames = $false
  $ofd.CheckFileExists = $false
  $ofd.CheckPathExists = $true
  $ofd.FileName = "选择此文件夹"
  $init = '${safeDir}'
  if ($init -and (Test-Path -LiteralPath $init)) {
    $ofd.InitialDirectory = $init
  }
  $res = $ofd.ShowDialog($owner)
  if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $ofd.FileName) {
    $selectedPath = [System.IO.Path]::GetDirectoryName($ofd.FileName)
  }
} catch {
  $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
  $dlg.Description = '${safeTitle}'
  $dlg.ShowNewFolderButton = $true
  $init = '${safeDir}'
  if ($init -and (Test-Path -LiteralPath $init)) {
    $dlg.SelectedPath = $init
  }
  if ($dlg.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    $selectedPath = $dlg.SelectedPath
  }
} finally {
  $owner.Close()
  $owner.Dispose()
}

if ($selectedPath) {
  Write-Output ("PATH:" + $selectedPath)
} else {
  Write-Output "CANCEL"
}
`;
    const child = execFile(
      "powershell.exe",
      ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePsCommand(ps)],
      { timeout: 120000 },
      (err, stdout) => {
        if (activePickerProc === child) activePickerProc = null;
        if (err) {
          resolve({ ok: false, error: err.message });
          return;
        }
        const pathLine = String(stdout || "")
          .split(/\r?\n/)
          .find((l) => l.startsWith("PATH:"));
        if (pathLine) {
          resolve({ ok: true, path: pathLine.slice(5).trim() });
        } else {
          resolve({ ok: false, cancelled: true });
        }
      }
    );
    activePickerProc = child;
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

class SimpleCdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
  }

  connect() {
    if (typeof WebSocket !== "function") {
      throw new Error("当前 Node.js 版本不支持内置 WebSocket，请升级至 Node.js 22+");
    }
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener("open", () => resolve());
      ws.addEventListener("error", () => reject(new Error("无法连接浏览器调试接口")));
      ws.addEventListener("close", () => {
        for (const [, entry] of this.pending) {
          entry.reject(new Error("浏览器连接已关闭"));
        }
        this.pending.clear();
      });
      ws.addEventListener("message", (evt) => {
        try {
          const msg = JSON.parse(String(evt.data));
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve: res, reject: rej } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
            else res(msg.result);
          }
        } catch {
          // Ignore malformed CDP events
        }
      });
    });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || "页面脚本执行失败");
    }
    return res?.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // Ignore
    }
  }
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runMountainCapture(job, cfg) {
  const browserPath = findBrowserExecutable();
  if (!browserPath) {
    throw new Error("未找到 Microsoft Edge 或 Google Chrome，无法自动截取 Mountain 提示词");
  }
  const outDir = path.join(cfg.outputDir, cfg.mountainSubdir);
  fs.mkdirSync(outDir, { recursive: true });

  const cdpPort = await getFreePort();
  const profileDir = path.join(
    process.env.LOCALAPPDATA || __dirname,
    "DramaDeliveryHelper",
    "browser-profile"
  );
  fs.mkdirSync(profileDir, { recursive: true });

  job.phase = "mountain_open";
  job.message = "正在打开浏览器访问 Mountain 项目...";
  addLog(job, `启动浏览器截取 Mountain：${cfg.mountainUrl}`);

  const proc = spawn(
    browserPath,
    [
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${profileDir}`,
      "--window-size=1520,880",
      "--no-first-run",
      "--no-default-browser-check",
      cfg.mountainUrl
    ],
    { stdio: "ignore", windowsHide: false }
  );
  activeBrowserProc = proc;

  let cdp = null;
  try {
    // Wait for CDP endpoint
    let pageTarget = null;
    for (let i = 0; i < 40; i++) {
      if (job.cancelled) throw new Error("已取消任务");
      try {
        const resp = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
        const list = await resp.json();
        pageTarget =
          list.find((t) => t.type === "page" && t.url && !t.url.startsWith("devtools://")) || null;
        if (pageTarget?.webSocketDebuggerUrl) break;
      } catch {
        // Still starting
      }
      await sleep(300);
    }
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("等待浏览器调试端口超时");
    }

    cdp = new SimpleCdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1500,
      height: 850,
      deviceScaleFactor: 1,
      mobile: false
    });

    // Wait for login if redirected to login page
    let loggedIn = false;
    for (let wait = 0; wait < 200; wait++) {
      if (job.cancelled) throw new Error("已取消任务");
      const st = await cdp.eval(`(() => {
        const isLogin = location.pathname.includes('/login') || !!document.querySelector('input[type="password"]');
        const articles = document.querySelectorAll('main article').length;
        return { isLogin, articles, url: location.href };
      })()`);
      if (st && !st.isLogin && st.articles > 0) {
        loggedIn = true;
        break;
      }
      if (st && st.isLogin) {
        job.phase = "waiting_login";
        job.message = "请在弹出的浏览器窗口中登录一次 Mountain（登录后自动继续并记住状态）";
        if (wait === 0) addLog(job, "检测到需要登录 Mountain，等待你完成登录...");
      }
      await sleep(1500);
    }
    if (!loggedIn) {
      throw new Error("等待 Mountain 登录或记录加载超时，请确认地址正确并已登录");
    }

    job.phase = "mountain_loading";
    job.message = "正在加载历史生成记录以找齐目标集数...";
    addLog(job, "Mountain 已就绪，正在扫描分集记录...");

    const scanExpr = `(() => {
      const arts = Array.from(document.querySelectorAll('main article'));
      const items = arts.map((el, idx) => {
        const t = el.innerText || '';
        const epM = t.match(/第\\s*(\\d{1,3})\\s*集|EP\\s*\\.?\\s*(\\d{1,3})/i);
        const segM = t.match(/第\\s*(\\d{1,2})\\s*段|段\\s*(\\d{1,2})/);
        const ep = epM ? Number(epM[1] || epM[2]) : null;
        const seg = segM ? Number(segM[1] || segM[2]) : null;
        const done = t.includes('已完成');
        return { idx, ep, seg, done };
      });
      const btns = Array.from(document.querySelectorAll('main button'));
      const moreRe = /加载更早|加载更多|加载中|正在加载/;
      const clickRe = /加载更早|加载更多/;
      const hasAnyMoreBtn = btns.some(b => moreRe.test(b.innerText || ''));
      const canClickMore = btns.some(b => clickRe.test(b.innerText || '') && !b.disabled);
      return { total: arts.length, items, hasAnyMoreBtn, canClickMore };
    })()`;

    const countFoundTarget = (sc) => {
      const foundSet = new Set(
        (sc?.items || []).filter((it) => it.ep && it.seg === cfg.segmentNum).map((it) => it.ep)
      );
      let foundCount = 0;
      for (let e = cfg.startEp; e <= cfg.endEp; e++) {
        if (foundSet.has(e)) foundCount++;
      }
      return foundCount;
    };

    const totalTarget = cfg.endEp - cfg.startEp + 1;
    let scan = await cdp.eval(scanExpr);
    let absentChecks = 0;
    for (let clicks = 0; clicks < 80; clicks++) {
      if (job.cancelled) throw new Error("已取消任务");
      const foundCount = countFoundTarget(scan);
      job.message = `正在加载更早记录（已载入 ${scan.total || 0} 条，已找到 ${foundCount}/${totalTarget} 集）...`;
      if (foundCount >= totalTarget) break;

      if (!scan.canClickMore) {
        if (scan.hasAnyMoreBtn) {
          // Button is temporarily disabled / showing "加载中...", poll until re-enabled or truly gone
          let goneStreak = 0;
          for (let w = 0; w < 34; w++) {
            await sleep(300);
            scan = await cdp.eval(scanExpr);
            if (scan.canClickMore) break;
            if (!scan.hasAnyMoreBtn) {
              goneStreak++;
              if (goneStreak >= 2) break;
            } else {
              goneStreak = 0;
            }
          }
          if (countFoundTarget(scan) >= totalTarget) break;
          if (!scan.canClickMore && !scan.hasAnyMoreBtn) {
            absentChecks++;
            if (absentChecks >= 2) break;
            await sleep(500);
            scan = await cdp.eval(scanExpr);
            continue;
          }
          if (!scan.canClickMore) continue;
        } else {
          absentChecks++;
          if (absentChecks >= 2) break;
          await sleep(500);
          scan = await cdp.eval(scanExpr);
          continue;
        }
      }

      absentChecks = 0;
      const beforeTotal = scan.total || 0;
      const clicked = await cdp.eval(`(() => {
        const b = Array.from(document.querySelectorAll('main button')).find(x =>
          /加载更早|加载更多/.test(x.innerText || '') && !x.disabled
        );
        if (!b) return false;
        b.scrollIntoView({ block: 'center' });
        b.click();
        return true;
      })()`);
      if (!clicked) {
        await sleep(300);
        scan = await cdp.eval(scanExpr);
        continue;
      }

      let goneAfterClick = 0;
      for (let w = 0; w < 40; w++) {
        await sleep(300);
        scan = await cdp.eval(scanExpr);
        if ((scan.total || 0) > beforeTotal) break;
        if (!scan.hasAnyMoreBtn && w >= 3) {
          goneAfterClick++;
          if (goneAfterClick >= 2) break;
        } else {
          goneAfterClick = 0;
        }
      }
    }

    // Pick best article index per target episode (prefer done + exact segmentNum)
    const chosen = new Map();
    for (let e = cfg.startEp; e <= cfg.endEp; e++) {
      const cands = (scan.items || []).filter((it) => it.ep === e);
      if (cands.length === 0) continue;
      const pick =
        cands.find((c) => c.seg === cfg.segmentNum && c.done) ||
        cands.find((c) => c.seg === cfg.segmentNum) ||
        cands.find((c) => c.done) ||
        cands[0];
      chosen.set(e, pick.idx);
    }
    addLog(job, `共扫描 ${scan.total || 0} 条记录，匹配到 ${chosen.size}/${totalTarget} 集`);

    job.phase = "mountain_capturing";
    const missing = [];
    for (let e = cfg.startEp; e <= cfg.endEp; e++) {
      if (job.cancelled) throw new Error("已取消任务");
      const idx = chosen.get(e);
      if (idx === undefined) {
        missing.push(e);
        addLog(job, `Mountain 未找到第 ${pad2(e)} 集记录，跳过`);
        continue;
      }
      job.message = `正在截取 Mountain 第 ${pad2(e)} 集（第 ${cfg.segmentNum} 段）...`;

      const opened = await cdp.eval(`(() => {
        const arts = document.querySelectorAll('main article');
        const card = arts[${idx}];
        if (!card) return false;
        card.scrollIntoView({ block: 'center' });
        const btns = Array.from(card.querySelectorAll('button'));
        const btn = btns.find(b => /展开提示词|完整提示词/.test(b.innerText || '')) || null;
        if (!btn) return false;
        btn.click();
        return true;
      })()`);
      if (!opened) {
        missing.push(e);
        addLog(job, `Mountain 第 ${pad2(e)} 集未找到「展开提示词」按钮`);
        continue;
      }

      let modalReady = false;
      for (let w = 0; w < 24; w++) {
        await sleep(200);
        modalReady = await cdp.eval(`(() => {
          const all = Array.from(document.querySelectorAll('h1,h2,h3,div,span'));
          return all.some(el => el.children.length === 0 && el.textContent.trim() === '完整提示词' && el.getBoundingClientRect().width > 0);
        })()`);
        if (modalReady) break;
      }
      if (!modalReady) {
        missing.push(e);
        addLog(job, `Mountain 第 ${pad2(e)} 集提示词弹窗未弹出`);
        continue;
      }

      await sleep(350);
      const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 92 });
      const fileName = `第${pad2(e)}集_第${cfg.segmentNum}段.jpg`;
      fs.writeFileSync(path.join(outDir, fileName), Buffer.from(shot.data, "base64"));
      job.mountainDone++;
      addLog(job, `Mountain 第 ${pad2(e)} 集已保存：${fileName}`);

      // Close modal cleanly
      await cdp.eval(`(() => {
        const dlg = document.querySelector('[role="dialog"]');
        if (dlg) {
          const closeBtn = Array.from(dlg.querySelectorAll('button')).find(b =>
            /关闭|×|✕/.test(b.innerText || '') || /close|关闭/i.test(b.getAttribute('aria-label') || '')
          );
          if (closeBtn) closeBtn.click();
        }
      })()`);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape" });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape" });
      await sleep(220);
    }

    job.mountainMissing = missing;
    addLog(job, `Mountain 截图完成：成功 ${job.mountainDone}/${job.mountainTotal} 张`);
  } finally {
    cdp?.close();
    if (activeBrowserProc === proc) activeBrowserProc = null;
    try {
      proc.kill();
    } catch {
      // Ignore
    }
  }
}

async function runJianyingCapture(job, cfg) {
  const outDir = path.join(cfg.outputDir, cfg.jianyingSubdir);
  fs.mkdirSync(outDir, { recursive: true });
  job.phase = "jianying_capturing";
  job.message = "正在自动切换剪映时间线并逐集截图（期间请勿动鼠标）...";
  addLog(job, `启动剪映时间线截图 -> ${outDir}`);

  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        JY_SCRIPT,
        "-OutputDir",
        outDir,
        "-StartEp",
        String(cfg.startEp),
        "-EndEp",
        String(cfg.endEp)
      ],
      { windowsHide: true }
    );
    activeChild = child;
    let buf = "";
    let errText = "";

    const handleLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      if (line.startsWith("PROGRESS:")) {
        const parts = line.split(":");
        const ep = parts[1];
        const fileName = parts.slice(2).join(":");
        job.jianyingDone++;
        job.message = `正在截取剪映第 ${pad2(ep)} 集（${job.jianyingDone}/${job.jianyingTotal}）...`;
        addLog(job, `剪映第 ${pad2(ep)} 集已保存：${fileName}`);
      } else if (line.startsWith("SUMMARY:")) {
        try {
          const sum = JSON.parse(line.slice(8));
          job.jianyingMissing = Array.isArray(sum.missing) ? sum.missing : [];
          addLog(
            job,
            `剪映截图完成：成功 ${(sum.captured || []).length}/${job.jianyingTotal} 张` +
              (job.jianyingMissing.length > 0 ? `，未找到：第 ${job.jianyingMissing.join("、")} 集` : "")
          );
        } catch {
          // Ignore
        }
      } else if (line.startsWith("ERR:")) {
        errText = line.slice(4);
      }
    };

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      lines.forEach(handleLine);
    });
    child.stderr.on("data", (chunk) => {
      const s = chunk.toString("utf8").trim();
      if (s && !errText) errText = s;
    });
    child.on("close", (code) => {
      if (buf) handleLine(buf);
      if (activeChild === child) activeChild = null;
      if (job.cancelled) {
        reject(new Error("已取消任务"));
      } else if (code !== 0) {
        reject(new Error(errText || `剪映截图脚本异常退出 (code ${code})`));
      } else {
        resolve();
      }
    });
  });
}

async function runDeliveryJob(job, cfg) {
  try {
    if (cfg.doMountain) {
      await runMountainCapture(job, cfg);
    }
    if (cfg.doJianying && !job.cancelled) {
      await runJianyingCapture(job, cfg);
    }
    if (job.cancelled) {
      job.status = "cancelled";
      job.phase = "cancelled";
      job.message = "任务已手动停止";
      return;
    }
    job.status = "done";
    job.phase = "done";
    job.message = `全部完成！Mountain ${job.mountainDone}/${job.mountainTotal} 张 · 剪映 ${job.jianyingDone}/${job.jianyingTotal} 张`;
    addLog(job, job.message);
  } catch (err) {
    if (job.cancelled) {
      job.status = "cancelled";
      job.phase = "cancelled";
      job.message = "任务已手动停止";
      addLog(job, "已停止任务");
    } else {
      job.status = "error";
      job.phase = "error";
      job.message = err?.message || String(err);
      addLog(job, `出错：${job.message}`);
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  if (req.method === "OPTIONS") {
    setCorsHeaders(res);
    res.writeHead(204);
    res.end();
    return;
  }

  try {
    if (req.method === "GET" && url.pathname === "/health") {
      const jy = await checkJianyingDry();
      const browserPath = findBrowserExecutable();
      const asr = ensureNativeWhisperReady();
      sendJson(res, 200, {
        ok: true,
        version: "1.4.0",
        port: PORT,
        jianyingRunning: jy.running,
        jianyingTitle: jy.title,
        ocrReady: jy.ocrReady,
        browserPath: Boolean(browserPath),
        browserName: browserPath ? path.basename(browserPath) : "",
        nativeAsr: {
          ready: asr.ready,
          engine: asr.engine,
          modelName: asr.modelName,
          threads: asr.threads
        }
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/install-native-asr") {
      runInstallNativeAsr();
      sendJson(res, 200, { ok: true, state: nativeAsrInstallState });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/install-native-asr-status") {
      sendJson(res, 200, { ok: true, state: nativeAsrInstallState });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/asr") {
      const lang = url.searchParams.get("lang") || "auto";
      const wavBuf = await readRawBodyBuffer(req, 25 * 1024 * 1024);
      if (!wavBuf || wavBuf.length < 44) {
        sendJson(res, 400, { ok: false, error: "WAV 音频数据为空或过短" });
        return;
      }
      const result = await enqueueNativeAsr(wavBuf, lang);
      sendJson(res, 200, result);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/pick-folder") {
      const body = await readJsonBody(req).catch(() => ({}));
      const picked = await pickFolderDialog(body?.title || "请选择文件夹", body?.initialDir || "");
      sendJson(res, 200, picked);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/open-folder") {
      const body = await readJsonBody(req);
      const target = String(body.path || "").trim();
      if (!target) {
        sendJson(res, 400, { ok: false, error: "目录路径为空" });
        return;
      }
      if (!fs.existsSync(target)) {
        fs.mkdirSync(target, { recursive: true });
      }
      spawn("explorer.exe", [target], { detached: true, stdio: "ignore" }).unref();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/start-job") {
      for (const [, existing] of jobs) {
        if (existing.status === "running") {
          sendJson(res, 409, { ok: false, error: "当前已有截图任务正在运行，请先等待完成或点击停止" });
          return;
        }
      }
      const body = await readJsonBody(req);
      const outputDir = String(body.outputDir || "").trim();
      const doMountain = Boolean(body.doMountain);
      const doJianying = Boolean(body.doJianying);
      const mountainUrl = String(body.mountainUrl || "").trim();
      const mountainSubdir = String(body.mountainSubdir || "02视频制作（20张）").trim() || "02视频制作（20张）";
      const jianyingSubdir = String(body.jianyingSubdir || "03剪辑工程（20张）").trim() || "03剪辑工程（20张）";
      const startEp = Math.max(1, Number(body.startEp) || 1);
      const endEp = Math.max(startEp, Math.min(300, Number(body.endEp) || 20));
      const segmentNum = Math.max(1, Math.min(50, Number(body.segmentNum) || 1));

      if (!outputDir) {
        sendJson(res, 400, { ok: false, error: "请先选择或填写交付截图根目录" });
        return;
      }
      if (!doMountain && !doJianying) {
        sendJson(res, 400, { ok: false, error: "请至少勾选一项截图任务（Mountain 或剪映）" });
        return;
      }
      if (doMountain && !/^https?:\/\//i.test(mountainUrl)) {
        sendJson(res, 400, { ok: false, error: "请输入有效的 Mountain 项目地址（以 http:// 或 https:// 开头）" });
        return;
      }

      const totalCount = endEp - startEp + 1;
      const id = crypto.randomBytes(6).toString("hex");
      const job = {
        id,
        status: "running",
        phase: "starting",
        message: "正在初始化任务...",
        outputDir,
        mountainSubdir,
        jianyingSubdir,
        mountainDone: 0,
        mountainTotal: doMountain ? totalCount : 0,
        mountainMissing: [],
        jianyingDone: 0,
        jianyingTotal: doJianying ? totalCount : 0,
        jianyingMissing: [],
        logs: [],
        cancelled: false
      };
      jobs.set(id, job);
      runDeliveryJob(job, {
        outputDir,
        doMountain,
        mountainUrl,
        mountainSubdir,
        doJianying,
        jianyingSubdir,
        startEp,
        endEp,
        segmentNum
      });
      sendJson(res, 200, { ok: true, jobId: id });
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/job-status") {
      const id = url.searchParams.get("id") || "";
      const job = jobs.get(id);
      if (!job) {
        sendJson(res, 404, { ok: false, error: "未找到对应任务" });
        return;
      }
      sendJson(res, 200, { ok: true, job });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/cancel-job") {
      const body = await readJsonBody(req);
      const id = String(body.id || "");
      const job = id ? jobs.get(id) : Array.from(jobs.values()).find((j) => j.status === "running");
      if (job) {
        job.cancelled = true;
        job.message = "正在停止任务...";
      }
      try {
        activeChild?.kill();
      } catch {
        // Ignore
      }
      try {
        activeBrowserProc?.kill();
      } catch {
        // Ignore
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { ok: false, error: "接口不存在" });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err?.message || String(err) });
  }
});

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    console.log("========================================");
    console.log(`  ✅ 本地助手（127.0.0.1:${PORT}）已在运行中，无需重复启动！`);
    console.log("  直接回到审片台使用「📸 交付截图」或「⚡ 本地极速」识别即可。");
    console.log("========================================");
    process.exit(0);
  }
  console.error("[helper] 服务启动失败:", err?.message || err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log("========================================");
  console.log("  短剧本地加速与交付截图助手 已启动");
  console.log(`  监听地址: http://${HOST}:${PORT}`);
  console.log("  支持功能: 📸 交付截图 · ⚡ 本地极速语音识别 (whisper.cpp)");
  console.log("  请保持本窗口开启（可最小化），回到审片台即可使用！");
  console.log("========================================");
});
