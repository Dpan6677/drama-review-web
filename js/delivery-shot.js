const DELIVERY_CONFIG_KEY = "drama_cloud_delivery_shot_v1";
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

export const DEFAULT_DELIVERY_CONFIG = {
  outputDir: "",
  mountainUrl: "",
  mountainSubdir: "02视频制作（20张）",
  jianyingSubdir: "03剪辑工程（20张）",
  startEp: 1,
  endEp: 20,
  segmentNum: 1,
  doMountain: true,
  doJianying: true
};

export function buildDeliveryJobPayload(formState = {}) {
  const startEp = Math.max(1, Math.min(300, Math.floor(Number(formState.startEp) || 1)));
  const endEp = Math.max(startEp, Math.min(300, Math.floor(Number(formState.endEp) || 20)));
  const segmentNum = Math.max(1, Math.min(50, Math.floor(Number(formState.segmentNum) || 1)));
  const doMountain = Boolean(formState.doMountain);
  const doJianying = Boolean(formState.doJianying);
  const outputDir = String(formState.outputDir || "").trim();
  const mountainUrl = String(formState.mountainUrl || "").trim();
  const mountainSubdir =
    String(formState.mountainSubdir || DEFAULT_DELIVERY_CONFIG.mountainSubdir).trim() ||
    DEFAULT_DELIVERY_CONFIG.mountainSubdir;
  const jianyingSubdir =
    String(formState.jianyingSubdir || DEFAULT_DELIVERY_CONFIG.jianyingSubdir).trim() ||
    DEFAULT_DELIVERY_CONFIG.jianyingSubdir;

  if (!outputDir) {
    return { ok: false, error: "请先选择或填写交付截图根目录" };
  }
  if (!doMountain && !doJianying) {
    return { ok: false, error: "请至少勾选一项截图任务（Mountain 或剪映）" };
  }
  if (doMountain && !/^https?:\/\//i.test(mountainUrl)) {
    return { ok: false, error: "请输入有效的 Mountain 项目网址（以 http:// 或 https:// 开头）" };
  }

  return {
    ok: true,
    payload: {
      outputDir,
      doMountain,
      mountainUrl,
      mountainSubdir,
      doJianying,
      jianyingSubdir,
      startEp,
      endEp,
      segmentNum
    }
  };
}

function loadConfig() {
  try {
    const raw = localStorage.getItem(DELIVERY_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_DELIVERY_CONFIG };
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_DELIVERY_CONFIG, ...(parsed || {}) };
  } catch {
    return { ...DEFAULT_DELIVERY_CONFIG };
  }
}

function saveConfig(cfg) {
  try {
    localStorage.setItem(DELIVERY_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota issues
  }
}

async function fetchHelper(pathName, options = {}, timeoutMs = 2000) {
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

export function createDeliveryShotController({ elements: el, showToast }) {
  if (!el || !el.modal) {
    return { open: () => {} };
  }

  let helperOnline = false;
  let activeJobId = "";
  let pollTimer = null;

  const readForm = () => ({
    outputDir: el.inpOutDir?.value || "",
    mountainUrl: el.inpMountainUrl?.value || "",
    mountainSubdir: el.inpMountainSubdir?.value || DEFAULT_DELIVERY_CONFIG.mountainSubdir,
    jianyingSubdir: el.inpJianyingSubdir?.value || DEFAULT_DELIVERY_CONFIG.jianyingSubdir,
    startEp: Number(el.inpStartEp?.value || 1),
    endEp: Number(el.inpEndEp?.value || 20),
    segmentNum: Number(el.inpSegmentNum?.value || 1),
    doMountain: Boolean(el.chkMountain?.checked),
    doJianying: Boolean(el.chkJianying?.checked)
  });

  const applyForm = (cfg) => {
    if (el.inpOutDir) el.inpOutDir.value = cfg.outputDir || "";
    if (el.inpMountainUrl) el.inpMountainUrl.value = cfg.mountainUrl || "";
    if (el.inpMountainSubdir) el.inpMountainSubdir.value = cfg.mountainSubdir || DEFAULT_DELIVERY_CONFIG.mountainSubdir;
    if (el.inpJianyingSubdir) el.inpJianyingSubdir.value = cfg.jianyingSubdir || DEFAULT_DELIVERY_CONFIG.jianyingSubdir;
    if (el.inpStartEp) el.inpStartEp.value = String(cfg.startEp || 1);
    if (el.inpEndEp) el.inpEndEp.value = String(cfg.endEp || 20);
    if (el.inpSegmentNum) el.inpSegmentNum.value = String(cfg.segmentNum || 1);
    if (el.chkMountain) el.chkMountain.checked = cfg.doMountain !== false;
    if (el.chkJianying) el.chkJianying.checked = cfg.doJianying !== false;
  };

  const setRunningUi = (running) => {
    if (el.btnStart) el.btnStart.disabled = running || !helperOnline;
    if (el.btnStop) el.btnStop.style.display = running ? "inline-flex" : "none";
    if (el.btnPickDir) el.btnPickDir.disabled = running || !helperOnline;
  };

  const setStatusBanner = (mode, text) => {
    if (!el.statusBar || !el.statusText) return;
    el.statusBar.className = "delivery-status-bar" + (mode ? ` is-${mode}` : "");
    el.statusText.textContent = text;
    if (el.downloadHelperLink) {
      el.downloadHelperLink.style.display = mode === "offline" ? "inline-flex" : "none";
    }
  };

  const updateProgressUi = (job) => {
    if (el.progressWrap) el.progressWrap.style.display = "block";
    const mDone = job.mountainDone || 0;
    const mTot = job.mountainTotal || 0;
    const jDone = job.jianyingDone || 0;
    const jTot = job.jianyingTotal || 0;

    if (el.mountainProgLabel) {
      el.mountainProgLabel.textContent = mTot > 0 ? `Mountain：${mDone} / ${mTot} 张` : "Mountain：未勾选";
    }
    if (el.mountainProgFill) {
      el.mountainProgFill.style.width = mTot > 0 ? `${Math.round((mDone / mTot) * 100)}%` : "0%";
    }
    if (el.jianyingProgLabel) {
      el.jianyingProgLabel.textContent = jTot > 0 ? `剪映：${jDone} / ${jTot} 张` : "剪映：未勾选";
    }
    if (el.jianyingProgFill) {
      el.jianyingProgFill.style.width = jTot > 0 ? `${Math.round((jDone / jTot) * 100)}%` : "0%";
    }
    if (el.logBox && Array.isArray(job.logs)) {
      el.logBox.textContent = job.logs.join("\n");
      el.logBox.scrollTop = el.logBox.scrollHeight;
    }
  };

  const checkHealth = async () => {
    setStatusBanner("", "正在检测本地截图助手...");
    try {
      const res = await fetchHelper("/health", {}, 2200);
      if (res.ok && res.data?.ok) {
        const ver = String(res.data.version || "1.0.0");
        if (isHelperOutdated(ver)) {
          helperOnline = false;
          setStatusBanner(
            "offline",
            `⚠️ 当前运行的是旧版助手 (v${ver})，请关闭旧黑框、重新下载覆盖并重启「启动交付截图助手.bat」（需 v${MIN_HELPER_VERSION}+）`
          );
          setRunningUi(false);
          return false;
        }
        helperOnline = true;
        const jyTxt = res.data.jianyingRunning ? "剪映：已打开" : "剪映：未打开";
        const brTxt = res.data.browserPath ? `${res.data.browserName || "浏览器"} 就绪` : "未找到 Edge/Chrome";
        const ocrTxt = res.data.ocrReady ? "OCR 就绪" : "OCR 不可用";
        setStatusBanner("online", `✅ 本地助手已连接 (v${ver}) · ${jyTxt} · ${brTxt} · ${ocrTxt}`);
        setRunningUi(Boolean(activeJobId));
        return true;
      }
    } catch {
      // Offline
    }
    helperOnline = false;
    setStatusBanner(
      "offline",
      "⚠️ 未检测到本地截图助手（首次使用请下载免安装包，解压后双击「启动交付截图助手.bat」，再点右侧检测）"
    );
    setRunningUi(false);
    return false;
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
      if (job.phase === "waiting_login") {
        setStatusBanner("warn", `🔐 ${job.message}`);
      } else if (job.status === "running") {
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
        showToast(`交付截图失败：${job.message}`, 5200);
      }
    } catch {
      // Keep polling briefly in case helper is busy capturing
    }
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
    if (el.btnCheck) {
      el.btnCheck.addEventListener("click", checkHealth);
    }
    if (el.btnSwapSubdirs) {
      el.btnSwapSubdirs.addEventListener("click", () => {
        const a = el.inpMountainSubdir.value;
        el.inpMountainSubdir.value = el.inpJianyingSubdir.value;
        el.inpJianyingSubdir.value = a;
        saveConfig(readForm());
        showToast("已互换 Mountain 与剪映的输出子目录名");
      });
    }
    if (el.btnPickDir) {
      el.btnPickDir.addEventListener("click", async () => {
        el.btnPickDir.disabled = true;
        el.btnPickDir.textContent = "等待选择...";
        try {
          const res = await fetchHelper(
            "/api/pick-folder",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                title: "请选择交付截图根目录（如：07交付清单截图）",
                initialDir: String(el.inpOutDir?.value || "").trim()
              })
            },
            120000
          );
          if (res.data?.ok && res.data.path) {
            el.inpOutDir.value = res.data.path;
            saveConfig(readForm());
            showToast(`已选择目录：${res.data.path}`);
          }
        } catch {
          showToast("打开系统文件夹选择框失败，请确认本地助手仍在运行", 4000);
        } finally {
          el.btnPickDir.disabled = !helperOnline;
          el.btnPickDir.textContent = "📂 选择文件夹";
        }
      });
    }
    if (el.btnOpenDir) {
      el.btnOpenDir.addEventListener("click", async () => {
        const dir = String(el.inpOutDir?.value || "").trim();
        if (!dir) {
          showToast("请先选择或填写交付截图根目录");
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
    if (el.btnStart) {
      el.btnStart.addEventListener("click", async () => {
        const cfg = readForm();
        saveConfig(cfg);
        const built = buildDeliveryJobPayload(cfg);
        if (!built.ok) {
          showToast(built.error, 4200);
          return;
        }
        if (!helperOnline) {
          const ok = await checkHealth();
          if (!ok) {
            showToast("请先启动本地交付截图助手后再试", 4200);
            return;
          }
        }
        try {
          const res = await fetchHelper(
            "/api/start-job",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(built.payload)
            },
            5000
          );
          if (!res.ok || !res.data?.ok) {
            const msg = res.data?.error || "启动任务失败";
            showToast(msg, 4500);
            setStatusBanner("error", `❌ ${msg}`);
            return;
          }
          activeJobId = res.data.jobId;
          setRunningUi(true);
          if (el.progressWrap) el.progressWrap.style.display = "block";
          if (el.logBox) el.logBox.textContent = "任务已启动，正在准备截图...\n";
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
          showToast("正在停止交付截图任务...");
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
