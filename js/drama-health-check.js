import { extractEpisodeNumber } from "./script-matcher.js?v=50";

export function analyzeEpisodeNumbers(episodeNames = []) {
  const counts = new Map();
  for (const name of episodeNames) {
    const num = extractEpisodeNumber(name);
    if (num !== null && num >= 1 && num <= 500) {
      counts.set(num, (counts.get(num) || 0) + 1);
    }
  }
  const epNumbers = Array.from(counts.keys()).sort((a, b) => a - b);
  const duplicateEps = epNumbers.filter((n) => counts.get(n) > 1);
  const minEp = epNumbers.length > 0 ? epNumbers[0] : 0;
  const maxEp = epNumbers.length > 0 ? epNumbers[epNumbers.length - 1] : 0;
  const missingEps = [];
  if (epNumbers.length > 0) {
    for (let n = minEp; n <= maxEp; n++) {
      if (!counts.has(n)) missingEps.push(n);
    }
  }
  return { epNumbers, missingEps, duplicateEps, minEp, maxEp };
}

export function analyzeFrameLuminance(rgbaBytes) {
  if (!rgbaBytes || rgbaBytes.length < 4) {
    return { avgLuma: 255, stdDev: 0, isBlackFrame: false };
  }
  const pixels = Math.floor(rgbaBytes.length / 4);
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    const luma = 0.299 * rgbaBytes[i] + 0.587 * rgbaBytes[i + 1] + 0.114 * rgbaBytes[i + 2];
    sum += luma;
    sumSq += luma * luma;
  }
  const avgLuma = sum / pixels;
  const variance = Math.max(0, sumSq / pixels - avgLuma * avgLuma);
  const stdDev = Math.sqrt(variance);
  return {
    avgLuma: Number(avgLuma.toFixed(2)),
    stdDev: Number(stdDev.toFixed(2)),
    isBlackFrame: avgLuma < 14 && stdDev < 10
  };
}

export function evaluateDramaHealth(epMetricsList = [], { minDurationSec = 55 } = {}) {
  const resCounts = new Map();
  for (const ep of epMetricsList) {
    for (const r of ep.resolutions || []) {
      if (!r || r === "0x0") continue;
      resCounts.set(r, (resCounts.get(r) || 0) + 1);
    }
  }

  let majorityRes = "";
  let bestCnt = 0;
  for (const [res, cnt] of resCounts.entries()) {
    if (cnt > bestCnt) {
      bestCnt = cnt;
      majorityRes = res;
    }
  }

  const numInfo = analyzeEpisodeNumbers(epMetricsList.map((e) => e.name));
  const dupSet = new Set(numInfo.duplicateEps);

  let issueEpCount = 0;
  const episodes = epMetricsList.map((ep) => {
    const issues = [];
    const epNum = extractEpisodeNumber(ep.name);
    if (epNum !== null && dupSet.has(epNum)) {
      issues.push({ code: "duplicate_ep", label: `重复集号(第${epNum}集)` });
    }
    if ((ep.totalDurationSec || 0) > 0 && ep.totalDurationSec < minDurationSec) {
      issues.push({
        code: "short_duration",
        label: `时长不足(${Math.round(ep.totalDurationSec)}s < ${minDurationSec}s)`
      });
    }
    if (majorityRes) {
      const badRes = (ep.resolutions || []).filter((r) => r && r !== "0x0" && r !== majorityRes);
      if (badRes.length > 0) {
        const uniq = Array.from(new Set(badRes)).join("/");
        issues.push({ code: "resolution_mismatch", label: `分辨率不一致(${uniq})` });
      }
    }
    if (ep.tailBlackFrame) {
      issues.push({ code: "tail_blackout", label: "片尾黑幕" });
    }
    if (ep.error) {
      issues.push({ code: "decode_error", label: `读取失败` });
    }
    if (issues.length > 0) issueEpCount++;
    return {
      ...ep,
      epNum,
      issues
    };
  });

  return {
    majorityRes,
    missingEps: numInfo.missingEps,
    duplicateEps: numInfo.duplicateEps,
    episodes,
    summary: {
      totalEps: epMetricsList.length,
      issueEpCount,
      missingCount: numInfo.missingEps.length,
      duplicateCount: numInfo.duplicateEps.length,
      majorityRes
    }
  };
}

function waitVideoEvent(video, eventName, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`等待 ${eventName} 超时`));
    }, timeoutMs);
    const onOk = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onErr = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("视频解码失败"));
    };
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener(eventName, onOk);
      video.removeEventListener("error", onErr);
    };
    video.addEventListener(eventName, onOk, { once: true });
    video.addEventListener("error", onErr, { once: true });
  });
}

export async function runDramaHealthScan(
  episodeFolders,
  { minDurationSec = 55, onProgress, signal } = {}
) {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "metadata";

  const blackCanvas = document.createElement("canvas");
  blackCanvas.width = 64;
  blackCanvas.height = 64;
  const blackCtx = blackCanvas.getContext("2d", { willReadFrequently: true });

  const coverCanvas = document.createElement("canvas");
  const coverCtx = coverCanvas.getContext("2d");

  const metrics = [];
  const total = episodeFolders.length;

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) break;
    const ep = episodeFolders[i];
    if (onProgress) onProgress(i + 1, total, ep.name);

    let totalDurationSec = 0;
    const resolutions = [];
    let coverDataUrl = "";
    let tailBlackFrame = false;
    let tailLuma = null;
    let error = "";

    const clips = Array.isArray(ep.clips) ? ep.clips : [];
    for (let ci = 0; ci < clips.length; ci++) {
      if (signal?.aborted) break;
      const clip = clips[ci];
      const url = URL.createObjectURL(clip.file);
      try {
        video.src = url;
        video.load();
        await waitVideoEvent(video, "loadedmetadata", 5000);
        const dur = Number(video.duration) || 0;
        const w = Number(video.videoWidth) || 0;
        const h = Number(video.videoHeight) || 0;
        totalDurationSec += dur;
        if (w > 0 && h > 0) resolutions.push(`${w}x${h}`);
        if (!clip.duration && dur > 0) clip.duration = dur;

        // First clip: grab opening cover thumbnail
        if (ci === 0 && dur > 0 && w > 0 && h > 0 && coverCtx) {
          const seekT = Math.min(0.12, dur * 0.1);
          video.currentTime = seekT;
          await waitVideoEvent(video, "seeked", 4000).catch(() => {});
          const cw = 180;
          const ch = Math.max(1, Math.round((h / w) * cw));
          coverCanvas.width = cw;
          coverCanvas.height = ch;
          coverCtx.drawImage(video, 0, 0, cw, ch);
          coverDataUrl = coverCanvas.toDataURL("image/jpeg", 0.72);
        }

        // Last clip: check tail blackout frame
        if (ci === clips.length - 1 && dur > 0.3 && blackCtx) {
          video.currentTime = Math.max(0, dur - 0.18);
          await waitVideoEvent(video, "seeked", 4000).catch(() => {});
          blackCtx.drawImage(video, 0, 0, 64, 64);
          const imgData = blackCtx.getImageData(0, 0, 64, 64).data;
          const luma = analyzeFrameLuminance(imgData);
          tailBlackFrame = luma.isBlackFrame;
          tailLuma = luma.avgLuma;
        }
      } catch (err) {
        if (!error) error = err?.message || "读取失败";
      } finally {
        video.removeAttribute("src");
        video.load();
        URL.revokeObjectURL(url);
      }
    }

    metrics.push({
      epId: ep.id,
      name: ep.name,
      clipCount: clips.length,
      totalDurationSec,
      resolutions,
      coverDataUrl,
      tailBlackFrame,
      tailLuma,
      error
    });
  }

  return evaluateDramaHealth(metrics, { minDurationSec });
}

export function buildEpisodeHealthCardModel(report, ep, ignoredSet = new Set()) {
  if (!ep) return { visible: false, state: "none" };
  if (!report || !Array.isArray(report.episodes)) {
    return { visible: true, state: "unscanned", epName: ep.name, issues: [], activeIssues: [] };
  }
  const hit =
    report.episodes.find((h) => h.epId === ep.id) ||
    report.episodes.find((h) => h.name === ep.name) ||
    null;
  if (!hit) {
    return {
      visible: true,
      state: "missing_in_report",
      epName: ep.name,
      issues: [],
      activeIssues: [],
      missingEps: report.missingEps || []
    };
  }
  const issues = Array.isArray(hit.issues) ? hit.issues : [];
  const ignored = Boolean(ignoredSet && typeof ignoredSet.has === "function" && ignoredSet.has(ep.name));
  const activeIssues = ignored ? [] : issues;
  const resolutionText = Array.from(new Set(hit.resolutions || [])).join(" / ") || "-";
  const noteFillText =
    activeIssues.length > 0 ? `质检异常：${activeIssues.map((it) => it.label).join("、")}` : "";

  return {
    visible: true,
    state: issues.length === 0 ? "ok" : ignored ? "ignored" : "warn",
    epId: hit.epId,
    epName: ep.name,
    clipCount: hit.clipCount || 0,
    durationSec: Math.round(hit.totalDurationSec || 0),
    resolutionText,
    tailBlackFrame: Boolean(hit.tailBlackFrame),
    tailLuma: hit.tailLuma,
    issues,
    activeIssues,
    ignored,
    missingEps: report.missingEps || [],
    noteFillText
  };
}
