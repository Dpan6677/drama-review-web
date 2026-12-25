const EXPORT_CONFIG_KEY = "drama_cloud_batch_export_v1";
const HELPER_BASE = "http://127.0.0.1:18765";
const MIN_HELPER_VERSION = "1.2.0";

function isHelperOutdated(ver) {
  const a = String(ver || "0.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  const b = MIN_HELPER_VERSION.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) < (b[i] || 0)) return true;
    if ((a[i] || 0) > (b[i] || 0)) return false;
  }
  return false;
}

export const DEFAULT_EXPORT_CONFIG = {
  outputDir: "",
  watchDir: "",
  coverDir: "",
  startEp: 1,
  endEp: 20,
  setCover: true,
  muteSubtitles: true,
  doExport: true,
  skipExisting: true,
  useCtrlM: false
};

export function buildBatchExportPayload(formState = {}) {
  const startEp = Math.max(1, Math.min(300, Math.floor(Number(formState.startEp) || 1)));
  const endEp = Math.max(startEp, Math.min(300, Math.floor(Number(formState.endEp) || 20)));
  const setCover = Boolean(formState.setCover);
  const muteSubtitles = Boolean(formState.muteSubtitles);
  const doExport = Boolean(formState.doExport);
  const skipExisting = Boolean(formState.skipExisting);
  const useCtrlM = Boolean(formState.useCtrlM);
  const outputDir = String(formState.outputDir || "").trim();
  const watchDir = String(formState.watchDir || outputDir).trim() || outputDir;
  const coverDir = String(formState.coverDir || "").trim();

  if (!setCover && !muteSubtitles && !doExport) {
    return { ok: false, error: "请至少勾选一项操作（放封面 / 屏蔽字幕 / 导出 MP4）" };
  }
  if (doExport && !outputDir) {
    return { ok: false, error: "请先选择或填写成片输出文件夹" };
  }
  if (setCover && !coverDir) {
    return { ok: false, error: "已勾选自动放入封面，请先选择封面文件夹" };
  }

  return {
    ok: true,
    payload: {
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
    }
  };
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(EXPORT_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_EXPORT_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_EXPORT_CONFIG, ...(parsed || {}) };
  } catch {
    return { ...DEFAULT_EXPORT_CONFIG };
  }
}

function saveConfig(cfg) {
  try {
    localStorage.setItem(EXPORT_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota issues
  }
}

async function fetchHelper(pathName, options = {}, timeoutMs = 2500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${HELPER_BASE}${pathName}`, {
      ...options,
      signal: ctrl.signal
    });
    const data = await resp.json().catch(() => ({}));
    return { ok: resp.ok, status: resp.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export function createBatchExportController({ elements: el, showToast }) {
  if (!el || !el.modal) {
    return { open: () => {} };
  }

  let helperOnline = false;
  let activeJobId = "";
  let pollTimer = null;

  const readForm = () => ({
    outputDir: el.inpOutDir?.value || "",
    watchDir: el.inpWatchDir?.value || "",
    coverDir: el.inpCoverDir?.value || "",
    startEp: Number(el.inpStartEp?.value || 1),
    endEp: Number(el.inpEndEp?.value || 20),
    setCover: Boolean(el.chkSetCover?.checked),
    muteSubtitles: Boolean(el.chkMuteSub?.checked),
    doExport: Boolean(el.chkDoExport?.checked),
    skipExisting: Boolean(el.chkSkipExisting?.checked),
    useCtrlM: Boolean(el.chkUseCtrlM?.checked)
  });

  const applyForm = (cfg) => {
    if (el.inpOutDir) el.inpOutDir.value = cfg.outputDir || "";
    if (el.inpWatchDir) el.inpWatchDir.value = cfg.watchDir || "";
    if (el.inpCoverDir) el.inpCoverDir.value = cfg.coverDir || "";
    if (el.inpStartEp) el.inpStartEp.value = String(cfg.startEp || 1);
    if (el.inpEndEp) el.inpEndEp.value = String(cfg.endEp || 20);
    if (el.chkSetCover) el.chkSetCover.checked = cfg.setCover !== false;
    if (el.chkMuteSub) el.chkMuteSub.checked = cfg.muteSubtitles !== false;
    if (el.chkDoExport) el.chkDoExport.checked = cfg.doExport !== false;
    if (el.chkSkipExisting) el.chkSkipExisting.checked = cfg.skipExisting !== false;
    if (el.chkUseCtrlM) el.chkUseCtrlM.checked = Boolean(cfg.useCtrlM);
  };

  const setRunningUi = (running) => {
    if (el.btnStart) el.btnStart.disabled = running || !helperOnline;
    if (el.btnStop) el.btnStop.style.display = running ? "inline-flex" : "none";
    if (el.btnCalibrate) el.btnCalibrate.disabled = running || !helperOnline;
    if (el.btnPickCoverDir) el.btnPickCoverDir.disabled = running || !helperOnline;
    if (el.btnPickOutDir) el.btnPickOutDir.disabled = running || !helperOnline;
    if (el.btnPickWatchDir) el.btnPickWatchDir.disabled = running || !helperOnline;
  };

  const setStatusBanner = (mode, text) => {
    if (!el.statusBar || !el.statusText) return;
    el.statusBar.className = "delivery-status-bar" + (mode ? ` is-${mode}` : "");
    el.statusText.textContent = text;
    if (el.downloadHelperLink) {
      el.downloadHelperLink.style.display = mode === "offline" ? "inline-flex" : "none";
    }
  };

  const scanCovers = async () => {
    if (!el.coverScanInfo) return;
    const cfg = readForm();
    if (!cfg.coverDir.trim()) {
      el.coverScanInfo.textContent = "支持平铺文件（如 第1集.jpg / 01.png）或子文件夹（第1集/cover.jpg）";
      el.coverScanInfo.style.color = "var(--muted)";
      return;
    }
    if (!helperOnline) return;
    try {
      const res = await fetchHelper(
        "/api/scan-covers",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ coverDir: cfg.coverDir, startEp: cfg.startEp, endEp: cfg.endEp })
        },
        4000
      );
      if (!res.ok || !res.data?.ok) {
        el.coverScanInfo.textContent = `⚠️ ${res.data?.error || "扫描封面目录失败"}`;
        el.coverScanInfo.style.color = "var(--amber-text)";
        return;
      }
      const d = res.data;
      if (d.matchedCount === d.totalTarget) {
        el.coverScanInfo.textContent = `✅ 已匹配 ${d.matchedCount}/${d.totalTarget} 张封面（${(d.samples || []).slice(0, 3).join(" · ")}）`;
        el.coverScanInfo.style.color = "var(--green-text)";
      } else {
        const missTip = d.missingEps?.length ? ` · 缺少第 ${d.missingEps.slice(0, 8).join("、")}${d.missingEps.length > 8 ? "…" : ""} 集` : "";
        el.coverScanInfo.textContent = `⚠️ 已匹配 ${d.matchedCount}/${d.totalTarget} 张封面（共 ${d.totalImages} 张图）${missTip}`;
        el.coverScanInfo.style.color = "var(--amber-text)";
      }
    } catch {
      // Ignore transient error
    }
  };

  const checkHealth = async () => {
    setStatusBanner("", "正在检测本地助手...");
    try {
      const res = await fetchHelper("/health", {}, 2200);
      if (res.ok && res.data?.ok) {
        const ver = String(res.data.version || "1.0.0");
        if (isHelperOutdated(ver)) {
          helperOnline = false;
          setStatusBanner(
            "offline",
            `⚠️ 当前运行的是旧版助手 (v${ver})，不支持批量导出及新版弹窗，请关闭旧黑框、重新下载覆盖并重启「启动交付截图助手.bat」（需 v${MIN_HELPER_VERSION}+）`
          );
          setRunningUi(false);
          return false;
        }
        helperOnline = true;
        const jyTxt = res.data.jianyingRunning ? "剪映：已打开" : "剪映：未打开";
        const calTxt = res.data.exportCalibrated ? "已校准" : "未校准（建议先点校准）";
        const ocrTxt = res.data.ocrReady ? "OCR 就绪" : "OCR 不可用";
        setStatusBanner("online", `✅ 本地助手已连接 (v${ver}) · ${jyTxt} · ${calTxt} · ${ocrTxt}`);
        setRunningUi(Boolean(activeJobId));
        scanCovers();
        return true;
      }
    } catch {
      // Offline
    }
    helperOnline = false;
    setStatusBanner(
      "offline",
      "⚠️ 未检测到本地助手（下载免安装包，双击「启动交付截图助手.bat」即可同时支持截图与导出）"
    );
    setRunningUi(false);
    return false;
  };

  const updateProgressUi = (job) => {
    if (el.progressWrap) el.progressWrap.style.display = "block";
    const done = job.exportDone || 0;
    const tot = job.exportTotal || 0;
    if (el.progLabel) {
      el.progLabel.textContent = `进度：${done} / ${tot} 集`;
    }
    if (el.progFill) {
      el.progFill.style.width = tot > 0 ? `${Math.round((done / tot) * 100)}%` : "0%";
    }
    if (el.logBox && Array.isArray(job.logs)) {
      el.logBox.textContent = job.logs.join("\n");
      el.logBox.scrollTop = el.logBox.scrollHeight;
    }
  };

  const stopPolling = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  };

  const pollJob = async () => {
    if (!activeJobId) {
      stopPolling();
      return;
    }
    try {
      const res = await fetchHelper(`/api/job-status?id=${encodeURIComponent(activeJobId)}`, {}, 3000);
      if (!res.ok || !res.data?.job) return;
      const job = res.data.job;
      updateProgressUi(job);
      if (job.status === "running") {
        setStatusBanner("online", `⏳ ${job.message}`);
      } else if (job.status === "done") {
        setStatusBanner("online", `🎉 ${job.message}`);
        activeJobId = "";
        stopPolling();
        setRunningUi(false);
        showToast(job.message, 5200);
      } else if (job.status === "cancelled") {
        setStatusBanner("warn", `⏹ ${job.message}`);
        activeJobId = "";
        stopPolling();
        setRunningUi(false);
      } else if (job.status === "error") {
        setStatusBanner("error", `❌ ${job.message}`);
        activeJobId = "";
        stopPolling();
        setRunningUi(false);
        showToast(`批量导出中断：${job.message}`, 5200);
      }
    } catch {
      // Retry next poll
    }
  };

  const bindPickFolder = (btn, inp, title, onAfterPick) => {
    if (!btn || !inp) return;
    btn.addEventListener("click", async () => {
      const origTxt = btn.textContent;
      btn.disabled = true;
      btn.textContent = "等待选择...";
      try {
        const res = await fetchHelper(
          "/api/pick-folder",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: title || "请选择文件夹",
              initialDir: String(inp.value || "").trim()
            })
          },
          120000
        );
        if (res.data?.ok && res.data.path) {
          inp.value = res.data.path;
          saveConfig(readForm());
          if (typeof onAfterPick === "function") onAfterPick(res.data.path);
        }
      } catch {
        showToast("打开系统文件夹选择框失败，请确认本地助手正在运行");
      } finally {
        btn.disabled = !helperOnline;
        btn.textContent = origTxt;
      }
    });
  };

  const bindEvents = () => {
    if (el.btnOpen) {
      el.btnOpen.addEventListener("click", () => {
        applyForm(loadConfig());
        el.modal.classList.add("show");
        checkHealth();
      });
    }
    if (el.btnClose) {
      el.btnClose.addEventListener("click", () => el.modal.classList.remove("show"));
    }
    el.modal.addEventListener("click", (e) => {
      if (e.target === el.modal) el.modal.classList.remove("show");
    });
    if (el.btnCheck) el.btnCheck.addEventListener("click", checkHealth);

    bindPickFolder(el.btnPickCoverDir, el.inpCoverDir, "请选择每集封面文件夹", () => scanCovers());
    bindPickFolder(el.btnPickOutDir, el.inpOutDir, "请选择成片输出文件夹", (p) => {
      if (el.inpWatchDir && !el.inpWatchDir.value.trim()) {
        el.inpWatchDir.value = p;
        saveConfig(readForm());
      }
    });
    bindPickFolder(el.btnPickWatchDir, el.inpWatchDir, "请选择剪映导出弹窗里的「导出至」文件夹");

    if (el.btnSameAsOut) {
      el.btnSameAsOut.addEventListener("click", () => {
        if (el.inpWatchDir && el.inpOutDir) {
          el.inpWatchDir.value = el.inpOutDir.value.trim();
          saveConfig(readForm());
          showToast("已将「剪映导出至」同步为成片目录");
        }
      });
    }
    if (el.btnOpenOutDir) {
      el.btnOpenOutDir.addEventListener("click", async () => {
        const dir = String(el.inpOutDir?.value || "").trim();
        if (!dir) {
          showToast("请先选择或填写成片输出文件夹");
          return;
        }
        try {
          await fetchHelper(
            "/api/open-folder",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ path: dir })
            },
            4000
          );
        } catch {
          showToast("无法打开文件夹，请确认本地助手已启动");
        }
      });
    }
    if (el.inpCoverDir) {
      el.inpCoverDir.addEventListener("change", () => {
        saveConfig(readForm());
        scanCovers();
      });
    }
    if (el.inpStartEp) el.inpStartEp.addEventListener("change", () => { saveConfig(readForm()); scanCovers(); });
    if (el.inpEndEp) el.inpEndEp.addEventListener("change", () => { saveConfig(readForm()); scanCovers(); });

    if (el.btnCalibrate) {
      el.btnCalibrate.addEventListener("click", async () => {
        if (!helperOnline) {
          showToast("请先启动本地助手再校准");
          return;
        }
        el.btnCalibrate.disabled = true;
        el.btnCalibrate.textContent = "请在剪映中按 F8 校准...";
        showToast("已弹出校准提示框：请按提示把鼠标移到 4 个位置分别按 F8（按 Esc 取消）", 5200);
        try {
          const res = await fetchHelper("/api/calibrate-export", { method: "POST" }, 185000);
          if (res.ok && res.data?.ok) {
            showToast("✅ 4 点校准已保存！后续无需重复校准", 4200);
            checkHealth();
          } else {
            showToast(res.data?.error || "已取消校准", 3600);
          }
        } catch {
          showToast("校准请求超时或助手未响应", 3800);
        } finally {
          el.btnCalibrate.disabled = !helperOnline;
          el.btnCalibrate.textContent = "🎯 10秒按钮校准";
        }
      });
    }

    if (el.btnStart) {
      el.btnStart.addEventListener("click", async () => {
        const cfg = readForm();
        saveConfig(cfg);
        const built = buildBatchExportPayload(cfg);
        if (!built.ok) {
          showToast(built.error, 4200);
          return;
        }
        if (!helperOnline) {
          const ok = await checkHealth();
          if (!ok) {
            showToast("请先启动本地助手后再试", 4200);
            return;
          }
        }
        try {
          const res = await fetchHelper(
            "/api/start-export-job",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(built.payload)
            },
            5000
          );
          if (!res.ok || !res.data?.ok) {
            const msg = res.data?.error || "启动导出任务失败";
            showToast(msg, 4500);
            setStatusBanner("error", `❌ ${msg}`);
            return;
          }
          activeJobId = res.data.jobId;
          setRunningUi(true);
          if (el.progressWrap) el.progressWrap.style.display = "block";
          if (el.logBox) el.logBox.textContent = "任务已启动，正在切换剪映时间线（随时按 F9 可停止）...\n";
          stopPolling();
          pollTimer = setInterval(pollJob, 700);
          pollJob();
        } catch (err) {
          showToast(`连接本地助手失败：${err?.message || err}`, 4500);
        }
      });
    }

    if (el.btnStop) {
      el.btnStop.addEventListener("click", async () => {
        if (!activeJobId) return;
        try {
          await fetchHelper(
            "/api/cancel-job",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: activeJobId })
            },
            4000
          );
          showToast("正在停止批量导出任务...");
        } catch {
          // Ignore
        }
      });
    }
  };

  bindEvents();
  return {
    open: () => {
      applyForm(loadConfig());
      el.modal.classList.add("show");
      checkHealth();
    }
  };
}
