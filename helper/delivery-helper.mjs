import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 18765);
const HOST = "127.0.0.1";
const JY_SCRIPT = path.join(__dirname, "jianying-capture.ps1");
const JY_EXPORT_SCRIPT = path.join(__dirname, "jianying-batch-export.ps1");
const JY_CALIB_PATH = path.join(
  process.env.LOCALAPPDATA || __dirname,
  "DramaDeliveryHelper",
  "jy-export-calib.json"
);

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

function extractEpNumFromName(label) {
  let s = path.parse(String(label || "")).name.trim();
  if (!s) return null;
  s = s
    .replace(
      /(?:^|[\s_\-【\[(])(?:20\d{2}|\d{2})[.\-/](?:0?[1-9]|1[0-2])[.\-/](?:0?[1-9]|[12]\d|3[01])(?=$|[\s_\-】\])])/g,
      " "
    )
    .replace(/(?:^|[\s_\-【\[(])20\d{6}(?=$|[\s_\-】\])])/g, " ")
    .trim();
  let m = s.match(/第\s*(\d{1,3})\s*[集话回幕]/);
  if (m) return Number(m[1]);
  m = s.match(/(?<!\d)0*(\d{1,3})\s*[集话回幕]/);
  if (m) return Number(m[1]);
  m = s.match(/(?<![A-Za-z])(?:ep|episode|episodio|cap[ií]tulo|cap)\s*[._\-#]?\s*0*(\d{1,3})(?!\d)/i);
  if (m) return Number(m[1]);
  m = s.match(/(?<![A-Za-z0-9])e\s*[._\-#]?\s*0*(\d{1,3})(?![0-9A-Za-z])/i);
  if (m) return Number(m[1]);
  m = s.match(/^0*(\d{1,3})(?:$|[\s_\-.\u4e00-\u9fff])/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 300) return n;
  }
  m = s.match(/(?:^|[\s_\-\u4e00-\u9fff])0*(\d{1,3})$/);
  if (m) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 300) return n;
  }
  return null;
}

function scanCoverFolder(coverDir, startEp = 1, endEp = 20) {
  const dir = String(coverDir || "").trim();
  if (!dir || !fs.existsSync(dir)) {
    return { ok: false, error: "封面文件夹不存在" };
  }
  const exts = new Set([".jpg", ".jpeg", ".png", ".webp", ".bmp"]);
  const found = [];
  const walk = (cur, depth) => {
    if (depth > 2) return;
    let items = [];
    try {
      items = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of items) {
      if (ent.name.startsWith("._") || ent.name.startsWith(".")) continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && exts.has(path.extname(ent.name).toLowerCase())) {
        found.push({ full, name: ent.name, parent: path.basename(cur) });
      }
    }
  };
  walk(dir, 0);

  const rootBase = path.basename(dir);
  const byEp = new Map();
  for (const item of found) {
    let ep = extractEpNumFromName(item.name);
    if (ep === null && item.parent && item.parent !== rootBase) {
      ep = extractEpNumFromName(item.parent);
    }
    if (ep !== null && !byEp.has(ep)) {
      byEp.set(ep, item.name);
    }
  }

  const matchedEps = [];
  const missingEps = [];
  const samples = [];
  for (let e = startEp; e <= endEp; e++) {
    if (byEp.has(e)) {
      matchedEps.push(e);
      if (samples.length < 6) samples.push(`第${e}集 → ${byEp.get(e)}`);
    } else {
      missingEps.push(e);
    }
  }

  return {
    ok: true,
    totalImages: found.length,
    matchedCount: matchedEps.length,
    totalTarget: endEp - startEp + 1,
    matchedEps,
    missingEps,
    samples
  };
}

async function runBatchExportJob(job, cfg) {
  job.phase = "exporting";
  job.message = "正在启动剪映批量放封面 + 去字幕导出...";
  addLog(job, `启动剪映批量导出（第 ${cfg.startEp}-${cfg.endEp} 集） -> ${cfg.outputDir}`);

  return new Promise((resolve) => {
    const args = [
      "-NoProfile",
      "-STA",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      JY_EXPORT_SCRIPT,
      "-OutputDir",
      cfg.outputDir,
      "-WatchDir",
      cfg.watchDir || cfg.outputDir,
      "-CoverDir",
      cfg.coverDir || "",
      "-StartEp",
      String(cfg.startEp),
      "-EndEp",
      String(cfg.endEp),
      "-SetCover",
      cfg.setCover ? "$true" : "$false",
      "-MuteSubtitles",
      cfg.muteSubtitles ? "$true" : "$false",
      "-DoExport",
      cfg.doExport ? "$true" : "$false",
      "-SkipExisting",
      cfg.skipExisting ? "$true" : "$false",
      "-UseCtrlM",
      cfg.useCtrlM ? "$true" : "$false",
      "-CalibPath",
      JY_CALIB_PATH
    ];
    // Pass PowerShell boolean switch values cleanly via hashtable-safe string parsing? Use integer-free bool args via -Command!
    const psEscape = (s) => String(s || "").replace(/'/g, "''");
    const cmdLine = `& '${psEscape(JY_EXPORT_SCRIPT)}' -OutputDir '${psEscape(cfg.outputDir)}' -WatchDir '${psEscape(
      cfg.watchDir || cfg.outputDir
    )}' -CoverDir '${psEscape(cfg.coverDir || "")}' -StartEp ${cfg.startEp} -EndEp ${cfg.endEp} -SetCover:$${
      cfg.setCover ? "true" : "false"
    } -MuteSubtitles:$${cfg.muteSubtitles ? "true" : "false"} -DoExport:$${
      cfg.doExport ? "true" : "false"
    } -SkipExisting:$${cfg.skipExisting ? "true" : "false"} -UseCtrlM:$${
      cfg.useCtrlM ? "true" : "false"
    } -CalibPath '${psEscape(JY_CALIB_PATH)}'`;
    void args;

    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePsCommand(`[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${cmdLine}`)],
      { windowsHide: true }
    );
    activeChild = child;
    let buf = "";
    let errText = "";
    let wasCancelled = false;

    const handleLine = (rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      if (line.startsWith("STEP:")) {
        const parts = line.split(":");
        const ep = parts[1];
        const stage = parts[2];
        const detail = parts.slice(3).join(":");
        job.message = `第 ${pad2(ep)} 集：${detail || stage}`;
        addLog(job, `第 ${pad2(ep)} 集 ${detail || stage}`);
      } else if (line.startsWith("SKIP:")) {
        const parts = line.split(":");
        const ep = parts[1];
        job.exportDone++;
        job.skippedEps.push(Number(ep));
        addLog(job, `⏭ 跳过第 ${pad2(ep)} 集（${parts.slice(2).join(":") || "已存在"}）`);
      } else if (line.startsWith("MISS:")) {
        const parts = line.split(":");
        const ep = Number(parts[1]);
        job.exportMissing.push(ep);
        addLog(job, `⚠️ 未找到第 ${pad2(ep)} 集时间线`);
      } else if (line.startsWith("PROGRESS:")) {
        const parts = line.split(":");
        const ep = parts[1];
        const fname = parts[2] || `第${ep}集.mp4`;
        const sizeMb = parts[3] || "";
        job.exportDone++;
        job.message = `已完成第 ${pad2(ep)} 集（${job.exportDone}/${job.exportTotal}）`;
        addLog(job, `✅ 第 ${pad2(ep)} 集完成：${fname}${sizeMb ? ` (${sizeMb} MB)` : ""}`);
      } else if (line.startsWith("SUMMARY:")) {
        try {
          const sum = JSON.parse(line.slice(8));
          if (Array.isArray(sum.missing)) job.exportMissing = sum.missing;
          if (Array.isArray(sum.skipped)) job.skippedEps = sum.skipped;
        } catch {
          // Ignore
        }
      } else if (line.startsWith("CANCELLED:")) {
        wasCancelled = true;
        errText = line.slice(10);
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
      if (job.cancelled || wasCancelled) {
        job.status = "cancelled";
        job.phase = "cancelled";
        job.message = errText || "任务已手动停止";
        addLog(job, job.message);
      } else if (code !== 0) {
        job.status = "error";
        job.phase = "error";
        job.message = errText || `剪映批量导出脚本异常退出 (code ${code})`;
        addLog(job, `❌ 出错：${job.message}`);
      } else {
        job.status = "done";
        job.phase = "done";
        job.message = `全部完成！已处理 ${job.exportDone}/${job.exportTotal} 集` +
          (job.exportMissing.length > 0 ? ` · 未找到第 ${job.exportMissing.join("、")} 集` : "");
        addLog(job, `🎉 ${job.message}`);
      }
      resolve();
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
      sendJson(res, 200, {
        ok: true,
        version: "1.2.0",
        port: PORT,
        jianyingRunning: jy.running,
        jianyingTitle: jy.title,
        ocrReady: jy.ocrReady,
        browserPath: Boolean(browserPath),
        browserName: browserPath ? path.basename(browserPath) : "",
        exportCalibrated: fs.existsSync(JY_CALIB_PATH)
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/scan-covers") {
      const body = await readJsonBody(req);
      const startEp = Math.max(1, Number(body.startEp) || 1);
      const endEp = Math.max(startEp, Math.min(300, Number(body.endEp) || 20));
      sendJson(res, 200, scanCoverFolder(body.coverDir, startEp, endEp));
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/calibrate-export") {
      const psEscape = (s) => String(s || "").replace(/'/g, "''");
      const cmdLine = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; & '${psEscape(JY_EXPORT_SCRIPT)}' -Calibrate -CalibPath '${psEscape(JY_CALIB_PATH)}'`;
      const result = await new Promise((resolve) => {
        execFile(
          "powershell.exe",
          ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encodePsCommand(cmdLine)],
          { timeout: 180000 },
          (err, stdout) => {
            const out = String(stdout || "");
            if (out.includes("CALIB_OK:")) {
              resolve({ ok: true, calibrated: true });
            } else if (out.includes("CANCELLED:")) {
              resolve({ ok: false, cancelled: true, error: "已取消校准" });
            } else {
              const errLine = out.split(/\r?\n/).find((l) => l.startsWith("ERR:"));
              resolve({
                ok: false,
                error: errLine ? errLine.slice(4) : (err?.message || "校准失败，请确认剪映已打开")
              });
            }
          }
        );
      });
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/start-export-job") {
      for (const [, existing] of jobs) {
        if (existing.status === "running") {
          sendJson(res, 409, { ok: false, error: "当前已有任务正在运行，请先等待完成或点击停止" });
          return;
        }
      }
      const body = await readJsonBody(req);
      const outputDir = String(body.outputDir || "").trim();
      const watchDir = String(body.watchDir || outputDir).trim() || outputDir;
      const coverDir = String(body.coverDir || "").trim();
      const setCover = body.setCover !== false;
      const muteSubtitles = body.muteSubtitles !== false;
      const doExport = body.doExport !== false;
      const skipExisting = body.skipExisting !== false;
      const useCtrlM = Boolean(body.useCtrlM);
      const startEp = Math.max(1, Number(body.startEp) || 1);
      const endEp = Math.max(startEp, Math.min(300, Number(body.endEp) || 20));

      if (!setCover && !muteSubtitles && !doExport) {
        sendJson(res, 400, { ok: false, error: "请至少勾选一项操作（放封面 / 屏蔽字幕 / 导出 MP4）" });
        return;
      }
      if (doExport && !outputDir) {
        sendJson(res, 400, { ok: false, error: "请先选择或填写成片输出文件夹" });
        return;
      }
      if (setCover && !coverDir) {
        sendJson(res, 400, { ok: false, error: "已勾选自动放入封面，请先选择封面文件夹" });
        return;
      }

      const id = crypto.randomBytes(6).toString("hex");
      const job = {
        id,
        type: "export",
        status: "running",
        phase: "starting",
        message: "正在初始化剪映批量导出任务...",
        outputDir,
        exportDone: 0,
        exportTotal: endEp - startEp + 1,
        exportMissing: [],
        skippedEps: [],
        logs: [],
        cancelled: false
      };
      jobs.set(id, job);
      runBatchExportJob(job, {
        outputDir,
        watchDir,
        coverDir,
        startEp,
        endEp,
        setCover,
        muteSubtitles,
        doExport,
        skipExisting,
        useCtrlM
      });
      sendJson(res, 200, { ok: true, jobId: id });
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

server.listen(PORT, HOST, () => {
  console.log("========================================");
  console.log("  短剧交付截图本地助手 已启动");
  console.log(`  监听地址: http://${HOST}:${PORT}`);
  console.log("  请保持本窗口开启，回到审片台点击「📸 交付截图」即可！");
  console.log("========================================");
});
