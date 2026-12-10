const VIDEO_EXTS = new Set(["mp4", "mov", "mkv", "webm", "m4v", "avi", "flv", "wmv"]);
const SUB_EXTS = new Set(["srt", "vtt"]);
const IGNORED_DIRS = new Set([".git", "node_modules", ".sub_cache", "08其他", "10封面", "__macosx"]);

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
  for (const ep of epMap.values()) {
    if (ep.clips.length === 0) continue;
    ep.clips.sort((a, b) => naturalCompare(a.name, b.name));
    episodes.push(ep);
  }

  episodes.sort((a, b) => naturalCompare(a.name, b.name));
  return episodes;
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
