import { extractEpisodeNumber } from "./script-matcher.js?v=54";

const VIDEO_EXTS = new Set(["mp4", "mov", "mkv", "webm", "m4v", "avi", "flv", "wmv"]);
const SUB_EXTS = new Set(["srt", "vtt"]);
const SCRIPT_EXTS = new Set(["docx", "pdf", "txt", "md", "tsv", "csv"]);
const SCRIPT_PICK_EXTS = new Set(["docx", "pdf", "txt", "md", "tsv", "csv", "doc"]);
const IGNORED_DIRS = new Set([".git", "node_modules", ".sub_cache", "08其他", "10封面", "__macosx"]);

export function isScriptFileName(name) {
  const s = String(name || "").trim();
  if (!s || s.startsWith("~$") || s.startsWith("._")) return false;
  return SCRIPT_PICK_EXTS.has(getExt(s));
}

function scoreScriptCandidate(file) {
  if (!file) return -1;
  const name = String(file.name || "");
  const ext = getExt(name);
  let score = 0;
  if (ext === "docx") score += 300;
  else if (ext === "pdf") score += 200;
  else if (ext === "txt" || ext === "md") score += 100;
  else if (ext === "tsv" || ext === "csv") score += 80;
  if (/剧本|台词|完本|对白|双语|script/i.test(name)) score += 50;
  return score;
}

export function pickBestScriptFile(files) {
  const list = Array.from(files || []).filter((f) => f && isScriptFileName(f.name) && getExt(f.name) !== "doc");
  if (list.length === 0) return null;
  list.sort((a, b) => {
    const diff = scoreScriptCandidate(b) - scoreScriptCandidate(a);
    if (diff !== 0) return diff;
    return (b.size || 0) - (a.size || 0);
  });
  return list[0];
}

const naturalCollator = new Intl.Collator("zh-Hans-u-kn-true", {
  numeric: true,
  sensitivity: "base"
});

export function naturalCompare(a, b) {
  return naturalCollator.compare(a || "", b || "");
}

function getExt(name) {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : "";
}

function getStem(name) {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(0, idx) : name;
}

function parseTimeToSec(str) {
  const s = (str || "").trim().replace(",", ".");
  const parts = s.split(":").map((p) => parseFloat(p));
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] || 0;
}

/**
 * Parse .srt or .vtt subtitle text into normalized cue objects.
 * @param {string} text
 * @returns {Array<{ start: number, end: number, text: string }>}
 */
export function parseSrtOrVtt(text) {
  if (!text) return [];
  const normalized = text.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "");
  const blocks = normalized.split(/\n{2,}/);
  const cues = [];

  for (const block of blocks) {
    const lines = block
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => l !== "");
    if (lines.length === 0) continue;

    if (/^WEBVTT/i.test(lines[0]) || /^NOTE\b/i.test(lines[0])) continue;

    const timeIdx = lines.findIndex((l) => l.includes("-->"));
    if (timeIdx === -1) continue;

    const timeLine = lines[timeIdx];
    const [startRaw, endRaw] = timeLine.split("-->").map((p) => p.trim().split(/\s+/)[0]);
    const start = parseTimeToSec(startRaw);
    const end = parseTimeToSec(endRaw);
    const textLines = lines.slice(timeIdx + 1);
    const cleanText = textLines
      .join("\n")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (!cleanText) continue;

    cues.push({
      start,
      end: end > start ? end : start + 2,
      text: cleanText
    });
  }

  return cues;
}

function isPathIgnored(relParts) {
  for (let i = 0; i < relParts.length - 1; i++) {
    if (IGNORED_DIRS.has(relParts[i].toLowerCase())) return true;
  }
  return false;
}

function isExplicitEpisodeFolder(folderName) {
  const s = String(folderName || "").trim();
  if (!s) return false;
  return (
    /第\s*\d{1,3}\s*[集话回幕期]/.test(s) ||
    /第\s*[零〇一二两三四五六七八九十百]{1,6}\s*[集话回幕期]/.test(s) ||
    /(?<!\d)0*\d{1,3}\s*[集话回幕]/.test(s) ||
    /(?<![A-Za-z])s\d{1,2}\s*e\s*0*\d{1,3}(?!\d)/i.test(s) ||
    /(?<![A-Za-z])(?:ep|episode|episodio|cap[ií]tulo|cap)\s*[._\-#]?\s*0*\d{1,3}(?!\d)/i.test(s) ||
    /(?<![A-Za-z0-9])e\s*[._\-#]?\s*0*\d{1,3}(?![0-9A-Za-z])/i.test(s) ||
    /第\s*0*\d{1,3}(?!\d|[段场幕秒分天次遍版])/.test(s) ||
    /^\s*0*\d{1,3}\s*$/.test(s)
  );
}

function extractExplicitEpisodeFromFile(fileName) {
  let s = String(fileName || "").trim();
  if (!s) return null;
  s = s.replace(/\.(mp4|mov|mkv|webm|m4v|avi|flv|wmv|srt|vtt)$/i, "").trim();
  const noDates = s
    .replace(
      /(?:^|[\s_\-【\[(])(?:20\d{2}|\d{2})[.\-/](?:0?[1-9]|1[0-2])[.\-/](?:0?[1-9]|[12]\d|3[01])(?=$|[\s_\-】\])])/g,
      " "
    )
    .replace(/(?:^|[\s_\-【\[(])20\d{6}(?=$|[\s_\-】\])])/g, " ")
    .trim();
  if (!noDates) return null;
  if (
    /第\s*\d{1,3}\s*[集话回幕期]/.test(noDates) ||
    /第\s*[零〇一二两三四五六七八九十百]{1,6}\s*[集话回幕期]/.test(noDates) ||
    /(?<!\d)0*\d{1,3}\s*[集话回幕]/.test(noDates) ||
    /(?<![A-Za-z])s\d{1,2}\s*e\s*0*\d{1,3}(?!\d)/i.test(noDates) ||
    /(?<![A-Za-z])(?:ep|episode|episodio|cap[ií]tulo|cap)\s*[._\-#]?\s*0*\d{1,3}(?!\d)/i.test(noDates) ||
    /(?<![A-Za-z0-9])e\s*[._\-#]?\s*0*\d{1,3}(?![0-9A-Za-z])/i.test(noDates) ||
    /第\s*0*\d{1,3}(?!\d|[段场幕秒分天次遍版])/.test(noDates)
  ) {
    return extractEpisodeNumber(fileName);
  }
  return null;
}

function splitFlatMultiEpisodeBucket(ep) {
  if (!ep || !Array.isArray(ep.clips) || ep.clips.length < 2) return [ep];
  if (isExplicitEpisodeFolder(ep.name)) return [ep];

  const explicitNums = ep.clips.map((c) => extractExplicitEpisodeFromFile(c.name));
  const explicitSet = new Set(explicitNums.filter((n) => n !== null));

  let chosenNums = null;
  if (explicitSet.size >= 2) {
    chosenNums = explicitNums;
  } else {
    const bareNums = ep.clips.map((c) => extractEpisodeNumber(c.name));
    const bareSet = new Set(bareNums.filter((n) => n !== null));
    const isFinishedDir = /成片|正片|全集|导出|成剧|finals?|episodes?/i.test(ep.name || "");
    if (bareSet.size >= 5 || (bareSet.size >= 2 && isFinishedDir)) {
      chosenNums = bareNums;
    }
  }

  if (!chosenNums) return [ep];

  const groups = new Map();
  const leftovers = [];
  for (let i = 0; i < ep.clips.length; i++) {
    const clip = ep.clips[i];
    const epNum = chosenNums[i];
    if (epNum === null) {
      leftovers.push(clip);
      continue;
    }
    const targetName = `第${epNum}集`;
    if (!groups.has(targetName)) {
      groups.set(targetName, { id: targetName, name: targetName, clips: [] });
    }
    clip.epName = targetName;
    groups.get(targetName).clips.push(clip);
  }

  const out = Array.from(groups.values());
  if (leftovers.length > 0) {
    out.push({ id: ep.id, name: ep.name, clips: leftovers });
  }
  return out;
}

/**
 * Build episode -> flat naturally sorted clips[] tree from `{ file, relPath }` entries
 * so users can drag-reorder, delete unwanted takes, undo, and append clips in `#clipStrip`.
 *
 * @param {Array<{ file: File, relPath: string }>} entries
 */
export function buildEpisodeTree(entries) {
  const videoEntries = [];
  const subMap = new Map(); // folderKey + "::" + stemLower -> File

  for (const item of entries) {
    const rel = (item.relPath || item.file.name).replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = rel.split("/").filter(Boolean);
    if (parts.length === 0 || isPathIgnored(parts)) continue;

    const fileName = parts[parts.length - 1];
    if (fileName.startsWith("._") || fileName.startsWith(".")) continue;

    const ext = getExt(fileName);
    const folderParts = parts.slice(0, -1);
    let epName = "默认单集";
    if (folderParts.length >= 1) {
      epName = folderParts[folderParts.length - 1];
    }
    const folderKey = folderParts.join("/");
    const stem = getStem(fileName);

    if (VIDEO_EXTS.has(ext)) {
      videoEntries.push({ file: item.file, relPath: rel, folderKey, epName, fileName, stem });
    } else if (SUB_EXTS.has(ext)) {
      subMap.set(`${folderKey}::${stem.toLowerCase()}`, item.file);
    }
  }

  const epMap = new Map();
  let seq = 0;
  for (const v of videoEntries) {
    if (!epMap.has(v.epName)) {
      epMap.set(v.epName, {
        id: v.epName,
        name: v.epName,
        clips: []
      });
    }
    const ep = epMap.get(v.epName);
    const subFile = subMap.get(`${v.folderKey}::${v.stem.toLowerCase()}`) || null;
    ep.clips.push({
      id: `${v.epName}::${v.fileName}::${seq++}`,
      epName: v.epName,
      name: v.fileName,
      stem: v.stem,
      relPath: v.relPath,
      file: v.file,
      subFile,
      duration: 0,
      cues: [],
      status: "idle",
      error: ""
    });
  }

  const episodes = [];
  for (const rawEp of epMap.values()) {
    if (rawEp.clips.length === 0) continue;
    rawEp.clips.sort((a, b) => naturalCompare(a.name, b.name));
    const splitList = splitFlatMultiEpisodeBucket(rawEp);
    for (const ep of splitList) {
      ep.clips.sort((a, b) => naturalCompare(a.name, b.name));
      episodes.push(ep);
    }
  }

  // Merge duplicate episode names if two buckets split into the same 第N集
  const merged = new Map();
  for (const ep of episodes) {
    if (!merged.has(ep.name)) {
      merged.set(ep.name, ep);
    } else {
      const target = merged.get(ep.name);
      target.clips.push(...ep.clips);
      target.clips.sort((a, b) => naturalCompare(a.name, b.name));
    }
  }
  const finalList = Array.from(merged.values());
  finalList.sort((a, b) => naturalCompare(a.name, b.name));
  return finalList;
}

/**
 * Convert user-selected files into clip objects ready to append to an active episode.
 * @param {FileList | File[]} fileList
 * @param {string} epName
 */
export function buildClipsFromFiles(fileList, epName = "默认单集") {
  const files = Array.from(fileList || []);
  const subMap = new Map();
  const videos = [];

  for (const file of files) {
    const ext = getExt(file.name);
    const stem = getStem(file.name);
    if (SUB_EXTS.has(ext)) {
      subMap.set(stem.toLowerCase(), file);
    } else if (VIDEO_EXTS.has(ext)) {
      videos.push({ file, stem });
    }
  }

  videos.sort((a, b) => naturalCompare(a.file.name, b.file.name));
  const stamp = Date.now();
  return videos.map((v, idx) => ({
    id: `${epName}::${v.file.name}::append_${stamp}_${idx}`,
    epName,
    name: v.file.name,
    stem: v.stem,
    relPath: `${epName}/${v.file.name}`,
    file: v.file,
    subFile: subMap.get(v.stem.toLowerCase()) || null,
    duration: 0,
    cues: [],
    status: "idle",
    error: ""
  }));
}

export async function parseDirectoryHandle(dirHandle) {
  const entries = [];

  async function walk(handle, prefix) {
    for await (const [name, child] of handle.entries()) {
      if (child.kind === "directory") {
        if (IGNORED_DIRS.has(name.toLowerCase())) continue;
        await walk(child, `${prefix}${name}/`);
      } else if (child.kind === "file") {
        const file = await child.getFile();
        entries.push({ file, relPath: `${prefix}${name}` });
      }
    }
  }

  await walk(dirHandle, `${dirHandle.name}/`);
  return buildEpisodeTree(entries);
}

export function parseFileList(fileList) {
  const entries = [];
  for (const file of Array.from(fileList || [])) {
    entries.push({
      file,
      relPath: file.webkitRelativePath || file.name
    });
  }
  return buildEpisodeTree(entries);
}

export async function parseDroppedItems(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entryList = items
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entryList.length === 0) {
    return parseFileList(dataTransfer?.files || []);
  }

  const collected = [];

  async function readEntry(entry, prefix) {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      collected.push({ file, relPath: `${prefix}${entry.name}` });
      return;
    }
    if (entry.isDirectory) {
      if (IGNORED_DIRS.has(entry.name.toLowerCase())) return;
      const reader = entry.createReader();
      const children = [];
      while (true) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch || batch.length === 0) break;
        children.push(...batch);
      }
      for (const child of children) {
        await readEntry(child, `${prefix}${entry.name}/`);
      }
    }
  }

  for (const entry of entryList) {
    await readEntry(entry, "");
  }

  return buildEpisodeTree(collected);
}

/**
 * Automatically split entries into 1 or multiple dramas depending on folder depth:
 * - Multiple top-level folders dropped together each with episode subfolders -> multi-drama
 * - One super-root folder containing >=2 drama subfolders that themselves have episode subfolders -> multi-drama
 * - Standard single drama folder (剧名/第1集/01.mp4) or flat clips -> 1 drama
 *
 * @param {Array<{ file: File, relPath: string }>} entries
 * @param {string} rootNameHint
 * @returns {Array<{ name: string, episodes: Array, dirHandle?: FileSystemDirectoryHandle | null }>}
 */
export function buildDramaBatches(entries, rootNameHint = "") {
  const cleanItems = [];
  const scriptItems = [];
  for (const item of entries || []) {
    const rel = (item.relPath || item.file?.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = rel.split("/").filter(Boolean);
    if (parts.length === 0 || isPathIgnored(parts)) continue;
    const fileName = parts[parts.length - 1];
    if (fileName.startsWith("._") || fileName.startsWith(".") || fileName.startsWith("~$")) continue;
    const ext = getExt(fileName);
    if (SCRIPT_EXTS.has(ext) && item.file) {
      scriptItems.push({ file: item.file, relPath: rel, parts });
      continue;
    }
    if (!VIDEO_EXTS.has(ext) && !SUB_EXTS.has(ext)) continue;
    cleanItems.push({ file: item.file, relPath: rel, parts, isVideo: VIDEO_EXTS.has(ext) });
  }

  const videoItems = cleanItems.filter((x) => x.isVideo);
  if (videoItems.length === 0) return [];

  const topDirs = new Set(videoItems.filter((x) => x.parts.length >= 2).map((x) => x.parts[0]));

  // Case A: Multiple top-level drama folders dropped together (each containing episode subfolders)
  if (topDirs.size >= 2 && videoItems.some((x) => x.parts.length >= 3)) {
    const byDrama = new Map();
    for (const item of cleanItems) {
      const dramaName = item.parts.length >= 2 ? item.parts[0] : rootNameHint || "默认剧集";
      const subRel = item.parts.length >= 3 ? item.parts.slice(1).join("/") : item.relPath;
      if (!byDrama.has(dramaName)) byDrama.set(dramaName, []);
      byDrama.get(dramaName).push({ file: item.file, relPath: subRel });
    }
    const dramas = [];
    for (const [name, list] of byDrama.entries()) {
      const episodes = buildEpisodeTree(list);
      const matchedScripts = scriptItems.filter((s) => s.parts[0] === name).map((s) => s.file);
      if (episodes.length > 0) {
        dramas.push({ name, episodes, dirHandle: null, scriptFile: pickBestScriptFile(matchedScripts) });
      }
    }
    dramas.sort((a, b) => naturalCompare(a.name, b.name));
    return dramas;
  }

  // Case B: Super-root folder containing >=2 drama subfolders (e.g. 总目录/剧A/第1集/01.mp4)
  if (topDirs.size === 1) {
    const secondDirs = new Set(videoItems.filter((x) => x.parts.length >= 4).map((x) => x.parts[1]));
    if (secondDirs.size >= 2) {
      const byDrama = new Map();
      for (const item of cleanItems) {
        const dramaName = item.parts.length >= 3 ? item.parts[1] : item.parts[0];
        const subRel = item.parts.length >= 4 ? item.parts.slice(2).join("/") : item.parts.slice(1).join("/");
        if (!byDrama.has(dramaName)) byDrama.set(dramaName, []);
        byDrama.get(dramaName).push({ file: item.file, relPath: subRel || item.file.name });
      }
      const dramas = [];
      for (const [name, list] of byDrama.entries()) {
        const episodes = buildEpisodeTree(list);
        const matchedScripts = scriptItems
          .filter((s) => (s.parts.length >= 3 ? s.parts[1] : s.parts[0]) === name)
          .map((s) => s.file);
        if (episodes.length > 0) {
          dramas.push({ name, episodes, dirHandle: null, scriptFile: pickBestScriptFile(matchedScripts) });
        }
      }
      dramas.sort((a, b) => naturalCompare(a.name, b.name));
      return dramas;
    }
  }

  // Case C: Single drama
  const episodes = buildEpisodeTree(cleanItems.map((x) => ({ file: x.file, relPath: x.relPath })));
  if (episodes.length === 0) return [];
  const onlyTop = topDirs.size === 1 ? Array.from(topDirs)[0] : "";
  const dramaName =
    rootNameHint || onlyTop || (episodes.length === 1 ? episodes[0].name : "默认剧集");
  return [
    {
      name: dramaName,
      episodes,
      dirHandle: null,
      scriptFile: pickBestScriptFile(scriptItems.map((s) => s.file))
    }
  ];
}

export async function parseDirectoryHandleMulti(dirHandle) {
  const entries = [];
  const childHandles = new Map();

  async function walk(handle, prefix, depth) {
    for await (const [name, child] of handle.entries()) {
      if (child.kind === "directory") {
        if (IGNORED_DIRS.has(name.toLowerCase())) continue;
        if (depth === 0) childHandles.set(name, child);
        await walk(child, `${prefix}${name}/`, depth + 1);
      } else if (child.kind === "file") {
        const file = await child.getFile();
        entries.push({ file, relPath: `${prefix}${name}` });
      }
    }
  }

  await walk(dirHandle, `${dirHandle.name}/`, 0);
  const dramas = buildDramaBatches(entries, dirHandle.name);
  if (dramas.length === 1) {
    dramas[0].dirHandle = dirHandle;
  } else {
    for (const d of dramas) {
      d.dirHandle = childHandles.get(d.name) || null;
    }
  }
  return dramas;
}

export function parseFileListMulti(fileList, rootNameHint = "") {
  const entries = [];
  for (const file of Array.from(fileList || [])) {
    entries.push({
      file,
      relPath: file.webkitRelativePath || file.name
    });
  }
  return buildDramaBatches(entries, rootNameHint);
}

export async function parseDroppedItemsWithScripts(dataTransfer) {
  const items = Array.from(dataTransfer?.items || []);
  const entryList = items
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entryList.length === 0) {
    const rawFiles = Array.from(dataTransfer?.files || []);
    const entries = rawFiles.map((f) => ({ file: f, relPath: f.name }));
    const scriptFiles = rawFiles.filter((f) => isScriptFileName(f.name));
    return { dramas: buildDramaBatches(entries, ""), scriptFiles };
  }

  const collected = [];
  let rootHint = "";
  if (entryList.length === 1 && entryList[0].isDirectory) {
    rootHint = entryList[0].name;
  }

  async function readEntry(entry, prefix) {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      collected.push({ file, relPath: `${prefix}${entry.name}` });
      return;
    }
    if (entry.isDirectory) {
      if (IGNORED_DIRS.has(entry.name.toLowerCase())) return;
      const reader = entry.createReader();
      const children = [];
      while (true) {
        const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch || batch.length === 0) break;
        children.push(...batch);
      }
      for (const child of children) {
        await readEntry(child, `${prefix}${entry.name}/`);
      }
    }
  }

  for (const entry of entryList) {
    await readEntry(entry, "");
  }

  const scriptFiles = collected
    .map((x) => x.file)
    .filter((f) => f && isScriptFileName(f.name));
  return {
    dramas: buildDramaBatches(collected, rootHint),
    scriptFiles
  };
}

export async function parseDroppedItemsMulti(dataTransfer) {
  const { dramas } = await parseDroppedItemsWithScripts(dataTransfer);
  return dramas;
}
