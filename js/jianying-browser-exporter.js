const DB_NAME = "drama_cloud_fs_v1";
const STORE_NAME = "handles";
const HANDLE_KEY = "jianyingDraftRoot";

export function isFileSystemAccessSupported() {
  return typeof window !== "undefined" && typeof window.showDirectoryPicker === "function";
}

function makeUuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().toUpperCase();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  }).toUpperCase();
}

export function makeSafeName(name, fallback = "短剧草稿") {
  return (
    String(name || fallback)
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, " ")
      .trim() || fallback
  );
}

function detectPlatformOs() {
  const p = String(navigator?.platform || navigator?.userAgent || "").toLowerCase();
  return p.includes("mac") ? "mac" : "windows";
}

/* ---------------- IndexedDB DirectoryHandle Persistence ---------------- */
function openHandleDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("IndexedDB open failed"));
  });
}

export async function saveDraftRootHandle(dirHandle) {
  if (!dirHandle) return;
  try {
    const db = await openHandleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(dirHandle, HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore persistence failures
  }
}

export async function loadDraftRootHandle() {
  try {
    const db = await openHandleDb();
    const handle = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(HANDLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function ensureReadWritePermission(dirHandle, interactive = false) {
  if (!dirHandle) return false;
  try {
    const opts = { mode: "readwrite" };
    if ((await dirHandle.queryPermission(opts)) === "granted") return true;
    if (!interactive) return false;
    return (await dirHandle.requestPermission(opts)) === "granted";
  } catch {
    return false;
  }
}

export async function ensureReadPermission(dirHandle, interactive = false) {
  if (!dirHandle) return false;
  try {
    const opts = { mode: "read" };
    if ((await dirHandle.queryPermission(opts)) === "granted") return true;
    if (!interactive) return false;
    return (await dirHandle.requestPermission(opts)) === "granted";
  } catch {
    return false;
  }
}

export async function saveDramaDirHandle(dramaName, dirHandle) {
  if (!dramaName || !dirHandle) return;
  try {
    const db = await openHandleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(dirHandle, `drama::${dramaName}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore persistence failures
  }
}

export async function loadDramaDirHandle(dramaName) {
  if (!dramaName) return null;
  try {
    const db = await openHandleDb();
    const handle = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(`drama::${dramaName}`);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

export async function deleteDramaDirHandle(dramaName) {
  if (!dramaName) return;
  try {
    const db = await openHandleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(`drama::${dramaName}`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore delete failures
  }
}

/* ---------------- File System Access Helpers ---------------- */
async function getDirSafe(parent, name) {
  try {
    return await parent.getDirectoryHandle(name, { create: false });
  } catch {
    return null;
  }
}

async function getFileSafe(parent, name) {
  try {
    return await parent.getFileHandle(name, { create: false });
  } catch {
    return null;
  }
}

async function readTextIfExists(parent, name) {
  const fh = await getFileSafe(parent, name);
  if (!fh) return null;
  const f = await fh.getFile();
  return f.text();
}

async function writeTextFile(dirHandle, fileName, text) {
  const fh = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  await writable.write(text);
  await writable.close();
}

async function copyBlobIfNeeded(dirHandle, fileName, fileObj) {
  if (!fileObj) return;
  const existing = await getFileSafe(dirHandle, fileName);
  if (existing) {
    try {
      const f = await existing.getFile();
      if (f.size === fileObj.size) return;
    } catch {
      // Proceed to overwrite
    }
  }
  const fh = await dirHandle.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  if (typeof fileObj.stream === "function") {
    try {
      await fileObj.stream().pipeTo(writable);
      return;
    } catch {
      // Fallback to single write if pipeTo fails on an edge implementation
    }
  }
  await writable.write(fileObj);
  await writable.close();
}

export async function isDraftLockedInHandle(rootHandle, draftName) {
  if (!rootHandle) return false;
  const baseSafe = makeSafeName(draftName || "短剧审片草稿");
  const draftDir = await getDirSafe(rootHandle, baseSafe);
  if (!draftDir) return false;
  return Boolean(await getFileSafe(draftDir, ".locked"));
}

export async function waitForDraftUnlock(
  rootHandle,
  draftName,
  { pollMs = 1000, onTick, signal } = {}
) {
  const start = Date.now();
  while (true) {
    if (signal?.aborted) {
      throw new DOMException("已取消等待", "AbortError");
    }
    const locked = await isDraftLockedInHandle(rootHandle, draftName);
    if (!locked) {
      await new Promise((r) => setTimeout(r, 500));
      if (signal?.aborted) {
        throw new DOMException("已取消等待", "AbortError");
      }
      return true;
    }
    if (typeof onTick === "function") {
      const elapsedSec = Math.floor((Date.now() - start) / 1000);
      onTick(elapsedSec);
    }
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener("abort", onAbort);
        resolve();
      }, pollMs);
      function onAbort() {
        clearTimeout(timer);
        reject(new DOMException("已取消等待", "AbortError"));
      }
      if (signal) {
        if (signal.aborted) {
          clearTimeout(timer);
          reject(new DOMException("已取消等待", "AbortError"));
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }
}

export async function listJianyingDraftsFromHandle(rootHandle) {
  if (!rootHandle) return { drafts: [], detectedRootPath: "" };
  const drafts = [];
  let detectedRootPath = "";

  for await (const [name, handle] of rootHandle.entries()) {
    if (handle.kind !== "directory" || name.startsWith(".")) continue;

    const tlDir = await getDirSafe(handle, "Timelines");
    const projTxt = tlDir ? await readTextIfExists(tlDir, "project.json") : null;
    const rootContent = await getFileSafe(handle, "draft_content.json");
    if (!projTxt && !rootContent) continue;

    let timelineNames = [];
    let timelineCount = 0;
    if (projTxt) {
      try {
        const proj = JSON.parse(projTxt);
        const active = (Array.isArray(proj.timelines) ? proj.timelines : []).filter(
          (t) => !t.is_marked_delete
        );
        timelineCount = active.length;
        timelineNames = active.map((t) => t.name || "未命名时间线");
      } catch {
        // Ignore malformed project.json
      }
    }

    if (!detectedRootPath) {
      const metaTxt = await readTextIfExists(handle, "draft_meta_info.json");
      if (metaTxt) {
        try {
          const meta = JSON.parse(metaTxt);
          const candidate =
            meta.draft_root_path ||
            (meta.draft_fold_path ? meta.draft_fold_path.replace(/[\\/][^\\/]+$/, "") : "");
          if (candidate && typeof candidate === "string") {
            detectedRootPath = candidate.replace(/[\\/]+$/, "");
          }
        } catch {
          // Encrypted Jianying 11.x draft_meta_info.json — ignore silently
        }
      }
    }

    const isLocked = Boolean(await getFileSafe(handle, ".locked"));
    drafts.push({
      name,
      timelineCount,
      timelineNames,
      isLocked
    });
  }

  drafts.sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-u-kn-true"));
  return { drafts, detectedRootPath };
}

export function probeVideoMetaInBrowser(file) {
  return new Promise((resolve) => {
    if (!file) {
      resolve({ durationMs: 0, width: 1080, height: 1920 });
      return;
    }
    const v = document.createElement("video");
    v.preload = "metadata";
    const url = URL.createObjectURL(file);
    const done = (dur, w, h) => {
      v.removeAttribute("src");
      try {
        v.load();
      } catch {
        // Ignore
      }
      URL.revokeObjectURL(url);
      resolve({
        durationMs: Number.isFinite(dur) && dur > 0 ? Math.round(dur * 1000) : 0,
        width: w > 0 ? w : 1080,
        height: h > 0 ? h : 1920
      });
    };
    v.onloadedmetadata = () => done(v.duration, v.videoWidth, v.videoHeight);
    v.onerror = () => done(0, 1080, 1920);
    v.src = url;
  });
}

/* ---------------- Jianying Pro 11.9.3 Schema Builders ---------------- */
function makeDefaultAttachmentPcCommon() {
  return {
    ai_packaging_infos: [],
    ai_packaging_report_info: {
      caption_id_list: [],
      commercial_material: "",
      material_source: "",
      method: "",
      page_from: "",
      style: "",
      task_id: "",
      text_style: "",
      tos_id: "",
      video_category: ""
    },
    broll: {
      ai_packaging_infos: [],
      ai_packaging_report_info: {
        caption_id_list: [],
        commercial_material: "",
        material_source: "",
        method: "",
        page_from: "",
        style: "",
        task_id: "",
        text_style: "",
        tos_id: "",
        video_category: ""
      }
    },
    commercial_music_category_ids: [],
    pc_feature_flag: 0,
    recognize_tasks: [],
    template_item_infos: [],
    unlock_template_ids: []
  };
}

function makeDefaultAttachmentEditing() {
  return {
    editing_draft: {
      ai_remove_filter_words: { enter_source: "", right_id: "" },
      ai_shorts_info: { report_params: "", type: 0 },
      cover_extra_info: {
        draft_id: "",
        position: 0,
        select_segment_id: "",
        select_segment_source_start: 0,
        select_segment_target_start: 0,
        slot_image_path: "",
        slot_info_config: { slot_image_path: "", used_video_algorithm_configs: [] },
        type: 1,
        video_draft_source: -1
      },
      crop_info_extra: { crop_mirror_type: 0, crop_rotate: 0.0, crop_rotate_total: 0.0 },
      cutsame_to_image_edit_template_id: "",
      digital_human_template_to_video_info: { has_upload_material: false, template_type: 0 },
      draft_used_recommend_function: "",
      edit_type: 0,
      eye_correct_enabled_multi_face_time: 0,
      has_adjusted_render_layer: false,
      version: "1.0.0"
    }
  };
}

function makeClipObject(yOffset = 0) {
  return {
    alpha: 1.0,
    flip: { horizontal: false, vertical: false },
    rotation: 0.0,
    scale: { x: 1.0, y: 1.0 },
    transform: { x: 0.0, y: yOffset }
  };
}

/**
 * Enforce strict monotonic non-overlapping subtitle segments on Jianying's single
 * text track so 30fps frame-grid quantization never pushes later cues forward.
 *
 * @param {Array<{startMs?: number, endMs?: number, text?: string}>} cues
 * @param {number} [maxTimelineUs=Infinity]
 * @returns {Array<{startUs: number, endUs: number, durUs: number, text: string}>}
 */
export function sanitizeTimelineCuesForJianying(cues, maxTimelineUs = Infinity) {
  const prepared = [];
  (cues || []).forEach((cue, origIdx) => {
    const text = String(cue?.text || "").trim();
    if (!text) return;
    const startUs = Math.max(0, Math.round((Number(cue?.startMs) || 0) * 1000));
    const rawEndUs = Math.round(
      (Number.isFinite(cue?.endMs) ? Number(cue.endMs) : (Number(cue?.startMs) || 0) + 1000) * 1000
    );
    const endUs = Math.max(startUs + 100000, rawEndUs);
    prepared.push({ startUs, endUs, text, origIdx });
  });

  prepared.sort((a, b) => a.startUs - b.startUs || a.origIdx - b.origIdx);

  const out = [];
  const hasMax = Number.isFinite(maxTimelineUs) && maxTimelineUs > 0;
  const GAP_US = 10000; // 10ms safety gap prevents Jianying frame-grid collision shift
  let prevEndUs = 0;

  for (let i = 0; i < prepared.length; i++) {
    const cur = prepared[i];
    let startUs = Math.max(cur.startUs, prevEndUs);
    if (hasMax && startUs >= maxTimelineUs - 80000) break;

    const nextStartRaw = i + 1 < prepared.length ? prepared[i + 1].startUs : Infinity;
    const maxByNext = Number.isFinite(nextStartRaw)
      ? nextStartRaw - startUs > 220000
        ? nextStartRaw - GAP_US
        : nextStartRaw
      : Infinity;
    const hardLimit = Math.min(hasMax ? maxTimelineUs : Infinity, maxByNext);
    if (hardLimit - startUs < 80000) {
      continue;
    }

    const desiredDurUs = Math.max(200000, cur.endUs - cur.startUs);
    let endUs = Math.min(startUs + desiredDurUs, hardLimit);
    if (endUs - startUs < 80000) {
      continue;
    }
    prevEndUs = endUs;
    out.push({ startUs, endUs, durUs: endUs - startUs, text: cur.text });
  }

  return out;
}

function buildTimelineDraftContent({ timelineId, timelineName, clipsWithMeta, cues, width, height }) {
  const osName = detectPlatformOs();
  const videoMaterials = [];
  const speedMaterials = [];
  const canvasMaterials = [];
  const textMaterials = [];

  const videoSegments = [];
  const textSegments = [];

  let offsetUs = 0;

  for (const clip of clipsWithMeta) {
    const durUs = Math.max(100000, Math.round((clip.durationMs || 0) * 1000));
    const matId = makeUuid();
    const speedId = makeUuid();
    const canvasId = makeUuid();
    const segId = makeUuid();
    const w = clip.width || width || 1080;
    const h = clip.height || height || 1920;

    videoMaterials.push({
      id: matId,
      type: "video",
      path: clip.path,
      material_name: clip.displayName,
      category_name: "local",
      duration: durUs,
      width: w,
      height: h,
      has_audio: true,
      crop: {
        lower_left_x: 0.0,
        lower_left_y: 1.0,
        lower_right_x: 1.0,
        lower_right_y: 1.0,
        upper_left_x: 0.0,
        upper_left_y: 0.0,
        upper_right_x: 1.0,
        upper_right_y: 0.0
      },
      crop_ratio: "free",
      crop_scale: 1.0,
      source_platform: 0,
      local_material_id: matId
    });

    speedMaterials.push({ id: speedId, mode: 0, speed: 1.0, type: "speed" });

    canvasMaterials.push({
      id: canvasId,
      type: "canvas_color",
      color: "",
      album_image: "",
      blur: 0.0,
      image: "",
      image_id: "",
      image_name: "",
      source_platform: 0,
      team_id: ""
    });

    videoSegments.push({
      id: segId,
      material_id: matId,
      extra_material_refs: [speedId, canvasId],
      source_timerange: { start: 0, duration: durUs },
      target_timerange: { start: offsetUs, duration: durUs },
      clip: makeClipObject(0),
      enable_adjust: true,
      enable_color_curves: true,
      enable_color_match_adjust: false,
      enable_color_wheels: true,
      enable_lut: true,
      enable_smart_color_adjust: false,
      hdr_settings: { intensity: 1.0, mode: 1, nits: 1000 },
      intensifies_audio: false,
      is_placeholder: false,
      is_tone_modify: false,
      keyframe_refs: [],
      last_nonzero_volume: 1.0,
      render_index: 0,
      reverse: false,
      speed: 1.0,
      template_id: "",
      template_scene: "default",
      track_attribute: 0,
      track_render_index: 0,
      uniform_scale: { on: true, value: 1.0 },
      visible: true,
      volume: 1.0
    });

    offsetUs += durUs;
  }

  let maxCueEndUs = 0;
  const safeCues = sanitizeTimelineCuesForJianying(
    cues,
    offsetUs > 0 ? offsetUs + 500000 : Infinity
  );
  for (const cue of safeCues) {
    const { startUs, durUs, text: txt } = cue;
    maxCueEndUs = Math.max(maxCueEndUs, startUs + durUs);

    const txtMatId = makeUuid();
    const txtSegId = makeUuid();

    const richContent = JSON.stringify({
      text: txt,
      styles: [
        {
          fill: {
            alpha: 1.0,
            content: {
              render_type: "solid",
              solid: { alpha: 1.0, color: [1.0, 1.0, 1.0] }
            }
          },
          strokes: [
            {
              content: { solid: { alpha: 1.0, color: [0.0, 0.0, 0.0] } },
              width: 0.08
            }
          ],
          size: 8.0,
          bold: true,
          range: [0, txt.length]
        }
      ]
    });

    textMaterials.push({
      id: txtMatId,
      type: "subtitle",
      content: richContent,
      font_size: 8.0,
      alignment: 1,
      text_color: "#ffffff",
      text_alpha: 1.0,
      border_color: "#000000",
      border_alpha: 1.0,
      border_width: 0.08,
      background_alpha: 0.0,
      background_color: "",
      line_spacing: 0.02,
      letter_spacing: 0.0,
      bold_width: 0.0,
      is_rich_text: false,
      global_alpha: 1.0
    });

    textSegments.push({
      id: txtSegId,
      material_id: txtMatId,
      extra_material_refs: [],
      source_timerange: { start: 0, duration: durUs },
      target_timerange: { start: startUs, duration: durUs },
      clip: makeClipObject(-0.75),
      enable_adjust: false,
      is_placeholder: false,
      keyframe_refs: [],
      render_index: 14000,
      track_attribute: 0,
      track_render_index: 1,
      uniform_scale: { on: true, value: 1.0 },
      visible: true,
      volume: 1.0
    });
  }

  const totalDurationUs = Math.max(offsetUs, maxCueEndUs);
  const w = width || clipsWithMeta[0]?.width || 1080;
  const h = height || clipsWithMeta[0]?.height || 1920;

  return {
    canvas_config: { background: null, height: h, ratio: "original", width: w },
    color_space: 0,
    config: {
      adjust_max_index: 1,
      attachment_info: [],
      combination_max_index: 1,
      export_range: null,
      extract_audio_last_index: 1,
      lyrics_recognition_id: "",
      lyrics_sync: true,
      lyrics_taskinfo: [],
      maintrack_adsorb: true,
      material_save_mode: 0,
      multi_language_current: "none",
      multi_language_list: [],
      multi_language_main: "none",
      multi_language_mode: "none",
      original_sound_last_index: 1,
      record_audio_last_index: 1,
      sticker_max_index: 1,
      subtitle_keywords_config: null,
      subtitle_recognition_id: "",
      subtitle_sync: true,
      subtitle_taskinfo: [],
      system_font_list: [],
      video_mute: false,
      zoom_info_params: null
    },
    cover: null,
    create_time: 0,
    duration: totalDurationUs,
    extra_info: null,
    fps: 30.0,
    free_render_index_mode_on: false,
    group_container: null,
    id: timelineId,
    is_drop_frame_timecode: false,
    keyframe_graph_list: [],
    keyframes: {
      adjusts: [],
      audios: [],
      effects: [],
      filters: [],
      handwrites: [],
      stickers: [],
      texts: [],
      videos: []
    },
    last_modified_platform: {
      app_id: 3704,
      app_source: "lv",
      app_version: "11.9.3",
      os: osName
    },
    materials: {
      ai_translates: [],
      audio_balances: [],
      audio_effects: [],
      audio_fades: [],
      audio_track_indexes: [],
      audios: [],
      beats: [],
      canvases: canvasMaterials,
      chromas: [],
      color_curves: [],
      common_mask: [],
      digital_humans: [],
      drafts: [],
      effects: [],
      flowers: [],
      green_screens: [],
      handwrites: [],
      hsl: [],
      images: [],
      log_color_wheels: [],
      loudnesses: [],
      manual_deformations: [],
      material_animations: [],
      material_colors: [],
      multi_language_refs: [],
      placeholders: [],
      plugin_effects: [],
      primary_color_wheels: [],
      realtime_denoises: [],
      shapes: [],
      smart_crops: [],
      smart_relights: [],
      sound_channel_mappings: [],
      speeds: speedMaterials,
      stickers: [],
      tail_leaders: [],
      text_templates: [],
      texts: textMaterials,
      time_marks: [],
      transitions: [],
      video_effects: [],
      video_trackings: [],
      videos: videoMaterials,
      vocal_beautifys: [],
      vocal_separations: []
    },
    mutable_config: null,
    name: timelineName || "",
    new_version: "119.0.0",
    platform: {
      app_id: 3704,
      app_source: "lv",
      app_version: "11.9.3",
      os: osName
    },
    relationships: [],
    render_index_track_mode_on: false,
    retouch_cover: null,
    source: "default",
    static_cover_image_path: "",
    time_marks: null,
    tracks: [
      {
        attribute: 0,
        flag: 0,
        id: makeUuid(),
        is_default_name: true,
        name: "",
        segments: videoSegments,
        type: "video"
      },
      {
        attribute: 0,
        flag: 0,
        id: makeUuid(),
        is_default_name: true,
        name: "",
        segments: textSegments,
        type: "text"
      }
    ],
    update_time: 0,
    version: 360000
  };
}

function makeUniqueTimelineName(desiredName, existingNamesSet) {
  const base = String(desiredName || "新时间线").trim() || "新时间线";
  if (!existingNamesSet.has(base)) {
    existingNamesSet.add(base);
    return base;
  }
  let n = 2;
  while (existingNamesSet.has(`${base} (${n})`)) n++;
  const unique = `${base} (${n})`;
  existingNamesSet.add(unique);
  return unique;
}

async function writeTimelineSubdir({
  timelinesDir,
  tlId,
  tlName,
  clipsWithMeta,
  cues,
  createTimeSec
}) {
  const firstW = clipsWithMeta[0]?.width || 1080;
  const firstH = clipsWithMeta[0]?.height || 1920;

  const tlDraft = buildTimelineDraftContent({
    timelineId: tlId,
    timelineName: tlName,
    clipsWithMeta,
    cues,
    width: firstW,
    height: firstH
  });

  const tlSubDir = await timelinesDir.getDirectoryHandle(tlId, { create: true });
  const tlContentStr = JSON.stringify(tlDraft);
  await writeTextFile(tlSubDir, "draft_content.json", tlContentStr);
  await writeTextFile(tlSubDir, "draft_content.json.bak", tlContentStr);
  await writeTextFile(
    tlSubDir,
    "attachment_pc_common.json",
    JSON.stringify(makeDefaultAttachmentPcCommon())
  );
  await writeTextFile(
    tlSubDir,
    "attachment_editing.json",
    JSON.stringify(makeDefaultAttachmentEditing())
  );

  const metaMaterials = clipsWithMeta.map((c) => ({
    create_time: createTimeSec,
    duration: Math.max(100000, Math.round((c.durationMs || 0) * 1000)),
    extra_info: c.displayName,
    file_Path: c.path,
    height: c.height || firstH,
    id: makeUuid(),
    import_time: createTimeSec,
    import_time_ms: Date.now(),
    md5: "",
    metetype: "video",
    roughcut_time_range: { duration: -1, start: -1 },
    sub_time_range: { duration: -1, start: -1 },
    type: 0,
    width: c.width || firstW
  }));

  return { tlDraft, metaMaterials };
}

function buildMediaPath(normRoot, finalDraftName, epSafe, clipSafeName) {
  if (normRoot) {
    return `${normRoot}/${finalDraftName}/Resources/${epSafe}/${clipSafeName}`;
  }
  return `##_draftpath_placeholder_0E685133-18CE-45ED-8CB8-2904A212EC80_##/Resources/${epSafe}/${clipSafeName}`;
}

async function copyEpisodeMedia({ draftDir, finalDraftName, normRoot, ep, epIdx, onProgress }) {
  const resRoot = await draftDir.getDirectoryHandle("Resources", { create: true });
  const epSafe = makeSafeName(ep.name || `Ep_${epIdx + 1}`, `Ep_${epIdx + 1}`);
  const epMediaDir = await resRoot.getDirectoryHandle(epSafe, { create: true });

  const clipsWithMeta = [];
  const usedNames = new Set();

  for (let i = 0; i < (ep.clips || []).length; i++) {
    const clip = ep.clips[i];
    let clipSafeName = makeSafeName(clip.displayName, `clip_${i + 1}.mp4`);
    if (usedNames.has(clipSafeName)) {
      const dot = clipSafeName.lastIndexOf(".");
      const stem = dot > 0 ? clipSafeName.slice(0, dot) : clipSafeName;
      const ext = dot > 0 ? clipSafeName.slice(dot) : ".mp4";
      clipSafeName = `${stem}_${i + 1}${ext}`;
    }
    usedNames.add(clipSafeName);

    if (onProgress) {
      onProgress(`正在拷贝视频素材到草稿 (${ep.name} · ${i + 1}/${ep.clips.length}): ${clipSafeName}`);
    }
    await copyBlobIfNeeded(epMediaDir, clipSafeName, clip.file);

    clipsWithMeta.push({
      displayName: clip.displayName,
      durationMs: clip.durationMs || 0,
      width: clip.width || 1080,
      height: clip.height || 1920,
      path: buildMediaPath(normRoot, finalDraftName, epSafe, clipSafeName)
    });
  }

  return clipsWithMeta;
}

async function appendToExistingDraft({ draftDir, baseSafe, normRoot, episodes, onProgress }) {
  if (await getFileSafe(draftDir, ".locked")) {
    throw new Error(
      `剪映正在打开草稿「${baseSafe}」，请先在剪映里返回首页或关闭剪映后再导入，避免保存冲突。`
    );
  }

  const timelinesDir = await draftDir.getDirectoryHandle("Timelines", { create: true });
  const nowUs = Date.now() * 1000;
  const nowSec = Math.floor(Date.now() / 1000);

  let projectJson;
  const rawProj = await readTextIfExists(timelinesDir, "project.json");
  if (rawProj) {
    try {
      await writeTextFile(timelinesDir, "project.json.bak", rawProj);
    } catch {
      // Ignore backup error
    }
    projectJson = JSON.parse(rawProj);
    if (!Array.isArray(projectJson.timelines)) projectJson.timelines = [];
  } else {
    projectJson = {
      config: {
        color_space: -1,
        hdr_vivid: false,
        mixed_track_mode_on: false,
        render_index_track_mode_on: false,
        use_float_render: false
      },
      create_time: nowUs,
      id: makeUuid(),
      main_timeline_id: "",
      timelines: [],
      update_time: nowUs,
      version: 0
    };
  }

  const existingActive = projectJson.timelines.filter((t) => !t.is_marked_delete);
  const existingTimelineCount = existingActive.length;
  const existingNamesSet = new Set(existingActive.map((t) => String(t.name || "").trim()));

  const newIds = [];
  const newNames = [];
  const newMetaMaterials = [];
  const addedSummary = [];
  let totalClips = 0;
  let totalCues = 0;

  for (let epIdx = 0; epIdx < episodes.length; epIdx++) {
    const ep = episodes[epIdx];
    const tlId = makeUuid();
    const tlName = makeUniqueTimelineName(
      ep.name || `第${existingTimelineCount + epIdx + 1}集`,
      existingNamesSet
    );
    const clipsWithMeta = await copyEpisodeMedia({
      draftDir,
      finalDraftName: baseSafe,
      normRoot,
      ep,
      epIdx,
      onProgress
    });
    const cues = Array.isArray(ep.cues) ? ep.cues : [];

    totalClips += clipsWithMeta.length;
    totalCues += cues.length;

    const { metaMaterials } = await writeTimelineSubdir({
      timelinesDir,
      tlId,
      tlName,
      clipsWithMeta,
      cues,
      createTimeSec: nowSec
    });
    newMetaMaterials.push(...metaMaterials);

    const tUs = nowUs + epIdx * 1000;
    projectJson.timelines.push({
      create_time: tUs,
      id: tlId,
      is_marked_delete: false,
      name: tlName,
      update_time: tUs
    });
    if (!projectJson.main_timeline_id) {
      projectJson.main_timeline_id = tlId;
    }

    newIds.push(tlId);
    newNames.push(tlName);
    addedSummary.push({
      id: tlId,
      name: tlName,
      clipCount: clipsWithMeta.length,
      cueCount: cues.length
    });
  }

  projectJson.update_time = nowUs;
  await writeTextFile(timelinesDir, "project.json", JSON.stringify(projectJson));

  let layoutJson = null;
  const layoutTxt = await readTextIfExists(draftDir, "timeline_layout.json");
  if (layoutTxt) {
    try {
      layoutJson = JSON.parse(layoutTxt);
    } catch {
      layoutJson = null;
    }
  }
  if (!layoutJson || !Array.isArray(layoutJson.dockItems) || layoutJson.dockItems.length === 0) {
    const allActive = projectJson.timelines.filter((t) => !t.is_marked_delete);
    layoutJson = {
      activeTimeline: newIds[0] || allActive[0]?.id || "",
      dockItems: [
        {
          dockIndex: 0,
          ratio: 1,
          timelineIds: allActive.map((t) => t.id),
          timelineNames: allActive.map((t) => t.name || "")
        }
      ],
      layoutOrientation: 1
    };
  } else {
    const dock = layoutJson.dockItems[0];
    if (!Array.isArray(dock.timelineIds)) dock.timelineIds = [];
    if (!Array.isArray(dock.timelineNames)) dock.timelineNames = [];
    dock.timelineIds.push(...newIds);
    dock.timelineNames.push(...newNames);
    if (newIds[0]) layoutJson.activeTimeline = newIds[0];
  }
  await writeTextFile(draftDir, "timeline_layout.json", JSON.stringify(layoutJson));

  const metaTxt = await readTextIfExists(draftDir, "draft_meta_info.json");
  if (metaTxt) {
    try {
      const metaJson = JSON.parse(metaTxt);
      if (Array.isArray(metaJson.draft_materials)) {
        let bucket = metaJson.draft_materials.find((b) => b && b.type === 0);
        if (!bucket) {
          bucket = { type: 0, value: [] };
          metaJson.draft_materials.unshift(bucket);
        }
        if (!Array.isArray(bucket.value)) bucket.value = [];
        bucket.value.push(...newMetaMaterials);
      }
      metaJson.tm_draft_modified = nowUs;
      await writeTextFile(draftDir, "draft_meta_info.json", JSON.stringify(metaJson));
    } catch {
      // Encrypted draft_meta_info.json in Jianying 11.x — keep untouched
    }
  }

  const ini = await readTextIfExists(draftDir, "draft_settings");
  if (ini && /\[General\]/.test(ini)) {
    try {
      const updated = ini.includes("draft_last_edit_time=")
        ? ini.replace(/draft_last_edit_time=\d+/, `draft_last_edit_time=${nowSec}`)
        : `${ini.trimEnd()}\ndraft_last_edit_time=${nowSec}\n`;
      await writeTextFile(draftDir, "draft_settings", updated);
    } catch {
      // Ignore INI update error
    }
  }

  const finalActive = projectJson.timelines.filter((t) => !t.is_marked_delete);
  return {
    action: "appended",
    draftName: baseSafe,
    existingTimelineCount,
    addedTimelineCount: addedSummary.length,
    timelineCount: finalActive.length,
    totalClips,
    totalCues,
    timelines: addedSummary
  };
}

export async function exportToJianyingFromBrowser({
  rootHandle,
  rootPathText,
  draftName,
  episodes,
  appendIfExists = true,
  onProgress
}) {
  if (!rootHandle) throw new Error("请先点击「📁 授权剪映草稿目录」选择本地剪映草稿箱文件夹");
  if (!Array.isArray(episodes) || episodes.length === 0) {
    throw new Error("没有可导入剪映的剧集内容");
  }

  const normRoot = String(rootPathText || "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const baseSafe = makeSafeName(draftName || "短剧审片草稿");
  let finalName = baseSafe;

  const existingDir = await getDirSafe(rootHandle, finalName);
  if (existingDir) {
    if (appendIfExists) {
      return appendToExistingDraft({
        draftDir: existingDir,
        baseSafe,
        normRoot,
        episodes,
        onProgress
      });
    }
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(
      now.getHours()
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    finalName = `${baseSafe}_${stamp}`;
  }

  const draftDir = await rootHandle.getDirectoryHandle(finalName, { create: true });
  const timelinesDir = await draftDir.getDirectoryHandle("Timelines", { create: true });

  const projectId = makeUuid();
  const createTimeUs = Date.now() * 1000;
  const createTimeSec = Math.floor(Date.now() / 1000);

  const timelineMetaList = [];
  const timelineIds = [];
  const timelineNames = [];
  const allMetaMaterials = [];
  const existingNamesSet = new Set();
  let totalClips = 0;
  let totalCues = 0;
  let firstTimelineJson = null;

  for (let epIdx = 0; epIdx < episodes.length; epIdx++) {
    const ep = episodes[epIdx];
    const tlId = makeUuid();
    const tlName = makeUniqueTimelineName(ep.name || `第${epIdx + 1}集`, existingNamesSet);

    const clipsWithMeta = await copyEpisodeMedia({
      draftDir,
      finalDraftName: finalName,
      normRoot,
      ep,
      epIdx,
      onProgress
    });
    const cues = Array.isArray(ep.cues) ? ep.cues : [];

    totalClips += clipsWithMeta.length;
    totalCues += cues.length;

    const { tlDraft, metaMaterials } = await writeTimelineSubdir({
      timelinesDir,
      tlId,
      tlName,
      clipsWithMeta,
      cues,
      createTimeSec
    });

    if (epIdx === 0) firstTimelineJson = tlDraft;

    const tNowUs = createTimeUs + epIdx * 1000;
    timelineMetaList.push({
      create_time: tNowUs,
      id: tlId,
      is_marked_delete: false,
      name: tlName,
      update_time: tNowUs
    });
    timelineIds.push(tlId);
    timelineNames.push(tlName);
    allMetaMaterials.push(...metaMaterials);
  }

  if (onProgress) onProgress("正在写入剪映工程与时间线配置...");

  const rootContentStr = JSON.stringify(firstTimelineJson);
  await writeTextFile(draftDir, "draft_content.json", rootContentStr);
  await writeTextFile(draftDir, "draft_content.json.bak", rootContentStr);

  const projectJson = {
    config: {
      color_space: -1,
      hdr_vivid: false,
      mixed_track_mode_on: false,
      render_index_track_mode_on: false,
      use_float_render: false
    },
    create_time: createTimeUs,
    id: projectId,
    main_timeline_id: timelineIds[0],
    timelines: timelineMetaList,
    update_time: createTimeUs,
    version: 0
  };
  const projectJsonStr = JSON.stringify(projectJson);
  await writeTextFile(timelinesDir, "project.json", projectJsonStr);
  await writeTextFile(timelinesDir, "project.json.bak", projectJsonStr);

  const layoutJson = {
    activeTimeline: timelineIds[0],
    dockItems: [
      {
        dockIndex: 0,
        ratio: 1,
        timelineIds,
        timelineNames
      }
    ],
    layoutOrientation: 1
  };
  await writeTextFile(draftDir, "timeline_layout.json", JSON.stringify(layoutJson));

  const foldPath = normRoot ? `${normRoot}/${finalName}` : "";
  const metaJson = {
    cloud_package_completed_time: "",
    draft_cloud_capcut_purchase_info: "",
    draft_cloud_last_action_download: false,
    draft_cloud_materials: [],
    draft_cloud_purchase_info: "",
    draft_cloud_template_id: "",
    draft_cloud_tutorial_info: "",
    draft_cloud_videocut_purchase_info: "",
    draft_cover: "",
    draft_deeplink_url: "",
    draft_enterprise_info: {
      draft_enterprise_extra: "",
      draft_enterprise_id: "",
      draft_enterprise_name: "",
      enterprise_material: []
    },
    draft_fold_path: foldPath,
    draft_id: projectId,
    draft_is_ae_produce: false,
    draft_is_ai_packaging_used: false,
    draft_is_ai_shorts: false,
    draft_is_ai_translate: false,
    draft_is_article_video_draft: false,
    draft_is_from_deeplink: "false",
    draft_is_invisible: false,
    draft_materials: [
      { type: 0, value: allMetaMaterials },
      { type: 1, value: [] },
      { type: 2, value: [] },
      { type: 3, value: [] },
      { type: 6, value: [] },
      { type: 7, value: [] },
      { type: 8, value: [] }
    ],
    draft_materials_copied_info: [],
    draft_name: finalName,
    draft_new_version: "",
    draft_removable_storage_device: "",
    draft_root_path: normRoot,
    draft_segment_extra_info: [],
    draft_timeline_materials_size_: 0,
    draft_type: "",
    tm_draft_cloud_completed: "",
    tm_draft_cloud_modified: 0,
    tm_draft_create: createTimeUs,
    tm_draft_modified: createTimeUs,
    tm_draft_removed: 0,
    tm_duration: firstTimelineJson ? firstTimelineJson.duration : 0
  };
  await writeTextFile(draftDir, "draft_meta_info.json", JSON.stringify(metaJson));

  await writeTextFile(
    draftDir,
    "draft_virtual_store.json",
    JSON.stringify({
      draft_materials: [],
      draft_virtual_store: [
        { type: 0, value: [] },
        { type: 1, value: [] },
        { type: 2, value: [] }
      ]
    })
  );

  await writeTextFile(
    draftDir,
    "attachment_pc_common.json",
    JSON.stringify(makeDefaultAttachmentPcCommon())
  );
  await writeTextFile(
    draftDir,
    "attachment_editing.json",
    JSON.stringify(makeDefaultAttachmentEditing())
  );
  await writeTextFile(
    draftDir,
    "draft_settings",
    `[General]\ndraft_create_time=${createTimeSec}\nenable10bit=false\ndraft_last_edit_time=${createTimeSec}\nreal_edit_seconds=0\nreal_edit_keys=0\n`
  );

  return {
    action: "created",
    draftName: finalName,
    existingTimelineCount: 0,
    addedTimelineCount: timelineMetaList.length,
    timelineCount: timelineMetaList.length,
    totalClips,
    totalCues,
    timelines: timelineMetaList.map((t, idx) => ({
      id: t.id,
      name: t.name,
      clipCount: (episodes[idx].clips || []).length,
      cueCount: (episodes[idx].cues || []).length
    }))
  };
}

/* ---------------- Zero-Authorization Pure-JS UTF-8 Store ZIP Exporter ---------------- */
let _crcTable = null;
function getCrc32Table() {
  if (_crcTable) return _crcTable;
  _crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    _crcTable[i] = c >>> 0;
  }
  return _crcTable;
}

export function crc32Bytes(bytes) {
  const table = getCrc32Table();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Build a standard Store (method=0) ZIP Blob with UTF-8 filename flag (0x0800)
 * so Chinese draft/episode/clip names extract cleanly on Windows & macOS.
 *
 * @param {Array<{name: string, data: Uint8Array | string}>} entries
 * @returns {Blob}
 */
export function buildStoreZipBlob(entries) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((Math.floor(now.getSeconds() / 2)) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const blobParts = [];
  const centralDirs = [];
  let offset = 0;

  for (const entry of entries || []) {
    const cleanName = String(entry.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
    const nameBytes = encoder.encode(cleanName);
    const dataBytes =
      entry.data instanceof Uint8Array
        ? entry.data
        : encoder.encode(String(entry.data ?? ""));
    const size = dataBytes.byteLength;
    const crc = crc32Bytes(dataBytes);

    // Local file header (30 bytes + filename)
    const lfh = new ArrayBuffer(30);
    const lv = new DataView(lfh);
    lv.setUint32(0, 0x04034b50, true); // PK\x03\x04
    lv.setUint16(4, 20, true); // version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // method = store (0)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lv.setUint16(28, 0, true);

    blobParts.push(new Uint8Array(lfh), nameBytes, dataBytes);

    // Central directory header (46 bytes + filename)
    const cdh = new ArrayBuffer(46);
    const cv = new DataView(cdh);
    cv.setUint32(0, 0x02014b50, true); // PK\x01\x02
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cv.setUint16(10, 0, true); // method = store
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint16(30, 0, true); // extra length
    cv.setUint16(32, 0, true); // comment length
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // relative offset of local header

    centralDirs.push(new Uint8Array(cdh), nameBytes);
    offset += 30 + nameBytes.byteLength + size;
  }

  let cdSize = 0;
  for (const part of centralDirs) cdSize += part.byteLength;

  // End of central directory (22 bytes)
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true); // PK\x05\x06
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...blobParts, ...centralDirs, new Uint8Array(eocd)], {
    type: "application/zip"
  });
}

/**
 * Package a complete Jianying Pro 11.9.3 multi-timeline draft as a downloadable .zip
 * WITHOUT requiring File System Access API folder authorization (works even when
 * Jianying drafts live inside C:\Users\<name>\AppData or on Safari / Firefox).
 */
export async function exportJianyingZipBlob({
  rootPathText = "",
  draftName,
  episodes,
  onProgress
}) {
  if (!Array.isArray(episodes) || episodes.length === 0) {
    throw new Error("没有可打包导入剪映的剧集内容");
  }

  const normRoot = String(rootPathText || "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
  const finalName = makeSafeName(draftName || "短剧审片草稿");
  const projectId = makeUuid();
  const createTimeUs = Date.now() * 1000;
  const createTimeSec = Math.floor(Date.now() / 1000);

  const zipEntries = [];
  const timelineMetaList = [];
  const timelineIds = [];
  const timelineNames = [];
  const allMetaMaterials = [];
  const existingNamesSet = new Set();
  let totalClips = 0;
  let totalCues = 0;
  let firstTimelineJson = null;

  for (let epIdx = 0; epIdx < episodes.length; epIdx++) {
    const ep = episodes[epIdx];
    const tlId = makeUuid();
    const tlName = makeUniqueTimelineName(ep.name || `第${epIdx + 1}集`, existingNamesSet);
    const epSafe = makeSafeName(ep.name || `Ep_${epIdx + 1}`, `Ep_${epIdx + 1}`);
    const usedNames = new Set();
    const clipsWithMeta = [];

    for (let i = 0; i < (ep.clips || []).length; i++) {
      const clip = ep.clips[i];
      let clipSafeName = makeSafeName(clip.displayName, `clip_${i + 1}.mp4`);
      if (usedNames.has(clipSafeName)) {
        const dot = clipSafeName.lastIndexOf(".");
        const stem = dot > 0 ? clipSafeName.slice(0, dot) : clipSafeName;
        const ext = dot > 0 ? clipSafeName.slice(dot) : ".mp4";
        clipSafeName = `${stem}_${i + 1}${ext}`;
      }
      usedNames.add(clipSafeName);

      if (onProgress) {
        onProgress(`正在打包视频素材 (${ep.name} · ${i + 1}/${ep.clips.length}): ${clipSafeName}`);
      }
      if (clip.file && typeof clip.file.arrayBuffer === "function") {
        const ab = await clip.file.arrayBuffer();
        zipEntries.push({
          name: `${finalName}/Resources/${epSafe}/${clipSafeName}`,
          data: new Uint8Array(ab)
        });
      }

      clipsWithMeta.push({
        displayName: clip.displayName,
        durationMs: clip.durationMs || 0,
        width: clip.width || 1080,
        height: clip.height || 1920,
        path: buildMediaPath(normRoot, finalName, epSafe, clipSafeName)
      });
    }

    const cues = Array.isArray(ep.cues) ? ep.cues : [];
    totalClips += clipsWithMeta.length;
    totalCues += cues.length;

    const firstW = clipsWithMeta[0]?.width || 1080;
    const firstH = clipsWithMeta[0]?.height || 1920;
    const tlDraft = buildTimelineDraftContent({
      timelineId: tlId,
      timelineName: tlName,
      clipsWithMeta,
      cues,
      width: firstW,
      height: firstH
    });

    if (epIdx === 0) firstTimelineJson = tlDraft;

    const tlContentStr = JSON.stringify(tlDraft);
    zipEntries.push(
      { name: `${finalName}/Timelines/${tlId}/draft_content.json`, data: tlContentStr },
      { name: `${finalName}/Timelines/${tlId}/draft_content.json.bak`, data: tlContentStr },
      {
        name: `${finalName}/Timelines/${tlId}/attachment_pc_common.json`,
        data: JSON.stringify(makeDefaultAttachmentPcCommon())
      },
      {
        name: `${finalName}/Timelines/${tlId}/attachment_editing.json`,
        data: JSON.stringify(makeDefaultAttachmentEditing())
      }
    );

    allMetaMaterials.push(
      ...clipsWithMeta.map((c) => ({
        create_time: createTimeSec,
        duration: Math.max(100000, Math.round((c.durationMs || 0) * 1000)),
        extra_info: c.displayName,
        file_Path: c.path,
        height: c.height || firstH,
        id: makeUuid(),
        import_time: createTimeSec,
        import_time_ms: Date.now(),
        md5: "",
        metetype: "video",
        roughcut_time_range: { duration: -1, start: -1 },
        sub_time_range: { duration: -1, start: -1 },
        type: 0,
        width: c.width || firstW
      }))
    );

    const tNowUs = createTimeUs + epIdx * 1000;
    timelineMetaList.push({
      create_time: tNowUs,
      id: tlId,
      is_marked_delete: false,
      name: tlName,
      update_time: tNowUs
    });
    timelineIds.push(tlId);
    timelineNames.push(tlName);
  }

  if (onProgress) onProgress("正在封装剪映草稿工程 ZIP...");

  const rootContentStr = JSON.stringify(firstTimelineJson);
  const projectJsonStr = JSON.stringify({
    config: {
      color_space: -1,
      hdr_vivid: false,
      mixed_track_mode_on: false,
      render_index_track_mode_on: false,
      use_float_render: false
    },
    create_time: createTimeUs,
    id: projectId,
    main_timeline_id: timelineIds[0],
    timelines: timelineMetaList,
    update_time: createTimeUs,
    version: 0
  });
  const layoutJsonStr = JSON.stringify({
    activeTimeline: timelineIds[0],
    dockItems: [{ dockIndex: 0, ratio: 1, timelineIds, timelineNames }],
    layoutOrientation: 1
  });
  const foldPath = normRoot ? `${normRoot}/${finalName}` : "";
  const metaJsonStr = JSON.stringify({
    cloud_package_completed_time: "",
    draft_cloud_capcut_purchase_info: "",
    draft_cloud_last_action_download: false,
    draft_cloud_materials: [],
    draft_cloud_purchase_info: "",
    draft_cloud_template_id: "",
    draft_cloud_tutorial_info: "",
    draft_cloud_videocut_purchase_info: "",
    draft_cover: "",
    draft_deeplink_url: "",
    draft_enterprise_info: {
      draft_enterprise_extra: "",
      draft_enterprise_id: "",
      draft_enterprise_name: "",
      enterprise_material: []
    },
    draft_fold_path: foldPath,
    draft_id: projectId,
    draft_is_ae_produce: false,
    draft_is_ai_packaging_used: false,
    draft_is_ai_shorts: false,
    draft_is_ai_translate: false,
    draft_is_article_video_draft: false,
    draft_is_from_deeplink: "false",
    draft_is_invisible: false,
    draft_materials: [
      { type: 0, value: allMetaMaterials },
      { type: 1, value: [] },
      { type: 2, value: [] },
      { type: 3, value: [] },
      { type: 6, value: [] },
      { type: 7, value: [] },
      { type: 8, value: [] }
    ],
    draft_materials_copied_info: [],
    draft_name: finalName,
    draft_new_version: "",
    draft_removable_storage_device: "",
    draft_root_path: normRoot,
    draft_segment_extra_info: [],
    draft_timeline_materials_size_: 0,
    draft_type: "",
    tm_draft_cloud_completed: "",
    tm_draft_cloud_modified: 0,
    tm_draft_create: createTimeUs,
    tm_draft_modified: createTimeUs,
    tm_draft_removed: 0,
    tm_duration: firstTimelineJson ? firstTimelineJson.duration : 0
  });
  const guideTxt = [
    `剪映草稿导入说明（${finalName}）`,
    `1. 解压后，将整个「${finalName}」文件夹放入你的剪映草稿箱目录：`,
    `   - 默认 C 盘路径：%LOCALAPPDATA%\\JianyingPro\\User Data\\Projects\\com.lveditor.draft`,
    `   - 或你在剪映「设置 -> 全局设置 -> 草稿位置」里自定义的文件夹（推荐改到 D:\\JianyingPro Drafts 或 C:\\JianyingDrafts，之后就能直接一键授权追加时间线）。`,
    `2. 重新打开剪映首页即可看到草稿「${finalName}」，含 ${timelineMetaList.length} 条独立时间线。`,
    `3. 如首次打开提示链接素材，指向本文件夹下的 Resources 子目录即可。`
  ].join("\r\n");

  zipEntries.push(
    { name: `${finalName}/draft_content.json`, data: rootContentStr },
    { name: `${finalName}/draft_content.json.bak`, data: rootContentStr },
    { name: `${finalName}/Timelines/project.json`, data: projectJsonStr },
    { name: `${finalName}/Timelines/project.json.bak`, data: projectJsonStr },
    { name: `${finalName}/timeline_layout.json`, data: layoutJsonStr },
    { name: `${finalName}/draft_meta_info.json`, data: metaJsonStr },
    {
      name: `${finalName}/draft_virtual_store.json`,
      data: JSON.stringify({
        draft_materials: [],
        draft_virtual_store: [
          { type: 0, value: [] },
          { type: 1, value: [] },
          { type: 2, value: [] }
        ]
      })
    },
    {
      name: `${finalName}/attachment_pc_common.json`,
      data: JSON.stringify(makeDefaultAttachmentPcCommon())
    },
    {
      name: `${finalName}/attachment_editing.json`,
      data: JSON.stringify(makeDefaultAttachmentEditing())
    },
    {
      name: `${finalName}/draft_settings`,
      data: `[General]\ndraft_create_time=${createTimeSec}\nenable10bit=false\ndraft_last_edit_time=${createTimeSec}\nreal_edit_seconds=0\nreal_edit_keys=0\n`
    },
    { name: `${finalName}/导入说明.txt`, data: guideTxt }
  );

  const blob = buildStoreZipBlob(zipEntries);
  return {
    blob,
    fileName: `${finalName}_剪映草稿.zip`,
    draftName: finalName,
    timelineCount: timelineMetaList.length,
    totalClips,
    totalCues
  };
}
