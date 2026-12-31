import { extractAudio16kMono, encodePcm16Wav } from "./audio-extractor.js?v=56";
import { pickNextTranslationTask, enqueuePriorityEpisodes } from "./translation-queue.js?v=56";
import {
  extractTextFromDocxArrayBuffer,
  extractTextFromPdfArrayBuffer,
  parseBilingualScriptText,
  extractEpisodeNumber,
  detectScriptEpisodeByCues,
  createDramaScriptStore,
  buildScriptTimelineViewModel
} from "./script-matcher.js?v=56";
import {
  translateLines,
  getLastTranslateStats,
  resetChannelHealth,
  clearCachedLines,
  isSuspiciousTranslation,
  LLM_PRESETS,
  getLlmConfig,
  saveLlmConfig,
  isLlmActive,
  testLlmConnection
} from "./translator.js?v=56";
import { createTetrisModalController } from "./tetris-game.js?v=56";
import { createDeliveryShotController } from "./delivery-shot.js?v=56";
import {
  saveSnapshotDataUrl,
  loadSnapshotDataUrl,
  deleteSnapshotDataUrl,
  captureVideoFrameDataUrl,
  openIllustratedPdfExport,
  createAnnotatorController,
  buildClipFileFingerprint,
  saveClipSubtitleCache,
  loadClipSubtitleCache,
  deleteClipSubtitleCache,
  selectReusableClipCache
} from "./review-snapshot.js?v=56";
import { runDramaHealthScan, buildEpisodeHealthCardModel } from "./drama-health-check.js?v=56";
import {
  parseDroppedItemsWithScripts,
  parseDirectoryHandleMulti,
  parseFileListMulti,
  parseSrtOrVtt,
  buildClipsFromFiles,
  naturalCompare,
  isScriptFileName,
  pickBestScriptFile
} from "./folder-parser.js?v=56";
import {
  isFileSystemAccessSupported,
  saveDraftRootHandle,
  loadDraftRootHandle,
  ensureReadWritePermission,
  ensureReadPermission,
  saveDramaDirHandle,
  loadDramaDirHandle,
  deleteDramaDirHandle,
  listJianyingDraftsFromHandle,
  probeVideoMetaInBrowser,
  exportToJianyingFromBrowser,
  exportJianyingZipBlob,
  isDraftLockedInHandle,
  waitForDraftUnlock
} from "./jianying-browser-exporter.js?v=56";

const PREFS_KEY = "drama_cloud_prefs_v1";
const REVIEW_KEY_PREFIX = "drama_cloud_review_v1_";
const HISTORY_KEY = "drama_cloud_history_v1";
const SCRIPT_KEY_PREFIX = "drama_cloud_script_v1_";
const SCRIPT_OVERRIDES_KEY = "drama_cloud_script_ep_map_v1";
const JY_ROOT_PATH_KEY = "drama_cloud_jy_root_path_v1";
const NEUMORPHIC_THEMES = ["nordic-slate", "obsidian-gold", "racing-pine", "smoked-bronze"];
const THEMES = [...NEUMORPHIC_THEMES, "ocean", "matcha", "peach", "cocoa", "sakura", "lavender", "nordic", "cyber", "cinema", "forest"];

const ISSUE_TAGS = [
  "翻译有误",
  "时间轴偏",
  "画面崩坏",
  "口型不对",
  "字幕遮挡",
  "节奏拖沓",
  "音效问题"
];

const REDO_TAGS = [
  "人物错乱",
  "脸部崩坏",
  "换脸/脸型漂移",
  "手部/肢体畸形",
  "人物穿模/瞬移",
  "视线/站位错乱",
  "服装/造型不对",
  "穿帮/道具错乱",
  "场景/光影跳变",
  "动作不连贯",
  "口型对不上",
  "声线/音色不对",
  "台词/配音重录",
  "节奏太慢/卡顿",
  "画面模糊/闪烁",
  "构图/景别重拍",
  "整体重跑"
];

const $ = (id) => document.getElementById(id);

const el = {
  inputRootFolder: $("inputRootFolder"),
  inputFiles: $("inputFiles"),
  inputAppendClips: $("inputAppendClips"),
  inputScriptFile: $("inputScriptFile"),
  dropOverlay: $("dropOverlay"),
  dropOverlayTitle: $("dropOverlayTitle"),

  btnPickFolder: $("btnPickFolder"),
  btnPickFile: $("btnPickFile"),
  btnEmptyFolder: $("btnEmptyFolder"),
  btnEmptyFile: $("btnEmptyFile"),
  folderPill: $("folderPill"),
  btnOpenHistory: $("btnOpenHistory"),
  dramaBar: $("dramaBar"),
  emptyHistoryBox: $("emptyHistoryBox"),

  selLang: $("selLang"),
  selTargetLang: $("selTargetLang"),
  selModel: $("selModel"),
  selSubMode: $("selSubMode"),
  chkVocalEnhance: $("chkVocalEnhance"),
  chkForceWasm: $("chkForceWasm"),
  chkMirror: $("chkMirror"),
  btnPreloadModel: $("btnPreloadModel"),
  btnLlmSettings: $("btnLlmSettings"),
  btnScriptCompare: $("btnScriptCompare"),
  btnDeliveryShot: $("btnDeliveryShot"),
  aiStatusPill: $("aiStatusPill"),
  aiProgressBar: $("aiProgressBar"),
  aiProgressFill: $("aiProgressFill"),

  btnToggleLayout: $("btnToggleLayout"),
  btnOpenTetris: $("btnOpenTetris"),
  selTheme: $("selTheme"),
  btnToggleSubRail: $("btnToggleSubRail"),
  btnRetranslateClip: $("btnRetranslateClip"),
  btnRetranslate: $("btnRetranslate"),
  btnBatchRetranslate: $("btnBatchRetranslate"),
  batchRetranslateModal: $("batchRetranslateModal"),
  btnBrSelAll: $("btnBrSelAll"),
  btnBrSelTranslated: $("btnBrSelTranslated"),
  btnBrSelNeedsFix: $("btnBrSelNeedsFix"),
  btnBrSelIncomplete: $("btnBrSelIncomplete"),
  btnBrSelNone: $("btnBrSelNone"),
  brSelectedCount: $("brSelectedCount"),
  inpBrRangeStart: $("inpBrRangeStart"),
  inpBrRangeEnd: $("inpBrRangeEnd"),
  btnBrSelectRange: $("btnBrSelectRange"),
  brEpChecklist: $("brEpChecklist"),
  chkBrRetranslateOnly: $("chkBrRetranslateOnly"),
  btnCloseBrModal: $("btnCloseBrModal"),
  btnStartBatchRetranslate: $("btnStartBatchRetranslate"),
  btnToggleSidebar: $("btnToggleSidebar"),
  btnEnginePopover: $("btnEnginePopover"),
  enginePopover: $("enginePopover"),
  mainWorkspace: $("mainWorkspace"),
  leftDeckSlot: $("leftDeckSlot"),
  leftExportSlot: $("leftExportSlot"),
  stageDeck: $("stageDeck"),
  subControlsBar: $("subControlsBar"),
  deckTuningPanel: $("deckTuningPanel"),
  deckActionsBlock: $("deckActionsBlock"),

  subRail: $("subRail"),
  subRailTitle: $("subRailTitle"),
  chkSubAutoScroll: $("chkSubAutoScroll"),
  btnSubRailScriptMode: $("btnSubRailScriptMode"),
  btnSubRailScope: $("btnSubRailScope"),
  subRailList: $("subRailList"),

  videoWrap: $("videoWrap"),
  player: $("player"),
  playerDropHintText: $("playerDropHintText"),
  emptyStage: $("emptyStage"),
  subPendingBadge: $("subPendingBadge"),
  subOverlay: $("subOverlay"),
  subBox: $("subBox"),
  subZh: $("subZh"),
  subOrig: $("subOrig"),

  clipStripBar: $("clipStripBar"),
  btnClipScrollLeft: $("btnClipScrollLeft"),
  clipStrip: $("clipStrip"),
  btnClipScrollRight: $("btnClipScrollRight"),
  clipStripTools: $("clipStripTools"),
  epTimelineInfo: $("epTimelineInfo"),
  transProgress: $("transProgress"),
  transChannelBadge: $("transChannelBadge"),
  rngFontSize: $("rngFontSize"),
  rngBottom: $("rngBottom"),
  btnSubOffsetMinus: $("btnSubOffsetMinus"),
  btnSubOffsetReset: $("btnSubOffsetReset"),
  btnSubOffsetPlus: $("btnSubOffsetPlus"),
  btnSolidMask: $("btnSolidMask"),
  chkAutoChain: $("chkAutoChain"),
  chkAutoNextEp: $("chkAutoNextEp"),
  chkJianying: $("chkJianying"),
  emptyTitle: $("emptyTitle"),
  emptyDesc: $("emptyDesc"),
  btnExportEpisodeSrt: $("btnExportEpisodeSrt"),
  btnExportJianying: $("btnExportJianying"),
  btnHeaderExportJianying: $("btnHeaderExportJianying"),
  btnQuickMark: $("btnQuickMark"),
  btnQuickRedo: $("btnQuickRedo"),

  deckReviewSlot: $("deckReviewSlot"),
  sidebar: $("sidebar"),
  sideSectionNotes: $("sideSectionNotes"),
  epTitle: $("epTitle"),
  epStats: $("epStats"),
  btnSyncDramaFolder: $("btnSyncDramaFolder"),
  epFilterRow: $("epFilterRow"),
  epList: $("epList"),
  btnApproveEp: $("btnApproveEp"),
  btnNeedsFixEp: $("btnNeedsFixEp"),
  btnResetEp: $("btnResetEp"),
  optLocalWhisperCpp: $("optLocalWhisperCpp"),
  btnNativeAsrModal: $("btnNativeAsrModal"),
  nativeAsrModal: $("nativeAsrModal"),
  nativeAsrStatusBar: $("nativeAsrStatusBar"),
  nativeAsrStatusText: $("nativeAsrStatusText"),
  btnCheckNativeAsr: $("btnCheckNativeAsr"),
  nativeAsrInstallWrap: $("nativeAsrInstallWrap"),
  btnInstallNativeAsr: $("btnInstallNativeAsr"),
  nativeAsrProgFill: $("nativeAsrProgFill"),
  nativeAsrProgText: $("nativeAsrProgText"),
  btnEnableNativeAsr: $("btnEnableNativeAsr"),
  btnCloseNativeAsrModal: $("btnCloseNativeAsrModal"),
  btnFramePrev: $("btnFramePrev"),
  btnFrameNext: $("btnFrameNext"),
  btnLoop3s: $("btnLoop3s"),
  btnHealthCheck: $("btnHealthCheck"),

  tabModeNote: $("tabModeNote"),
  tabModeRedo: $("tabModeRedo"),
  badgeNoteCount: $("badgeNoteCount"),
  badgeRedoCount: $("badgeRedoCount"),
  panelNoteMode: $("panelNoteMode"),
  panelRedoMode: $("panelRedoMode"),
  epHealthCard: $("epHealthCard"),

  notesTitle: $("notesTitle"),
  btnNotesScope: $("btnNotesScope"),
  composerTime: $("composerTime"),
  btnCaptureNoteTime: $("btnCaptureNoteTime"),
  btnMinus1s: $("btnMinus1s"),
  btnPlus1s: $("btnPlus1s"),
  btnQuoteSub: $("btnQuoteSub"),
  tagChips: $("tagChips"),
  noteSnapRow: $("noteSnapRow"),
  noteSnapThumb: $("noteSnapThumb"),
  btnNoteSnapRecap: $("btnNoteSnapRecap"),
  btnNoteSnapAnnotate: $("btnNoteSnapAnnotate"),
  btnNoteSnapClear: $("btnNoteSnapClear"),
  noteInput: $("noteInput"),
  btnSaveNote: $("btnSaveNote"),
  notesList: $("notesList"),
  btnCopyReview: $("btnCopyReview"),
  btnExportNotePdf: $("btnExportNotePdf"),

  redosTitle: $("redosTitle"),
  btnRedoScope: $("btnRedoScope"),
  redoTargetHint: $("redoTargetHint"),
  chkRedoFullClip: $("chkRedoFullClip"),
  chkRedoFullEpisode: $("chkRedoFullEpisode"),
  redoRangeRow: $("redoRangeRow"),
  redoStartPill: $("redoStartPill"),
  btnSetRedoStart: $("btnSetRedoStart"),
  redoEndPill: $("redoEndPill"),
  btnSetRedoEnd: $("btnSetRedoEnd"),
  redoTagChips: $("redoTagChips"),
  redoSnapRow: $("redoSnapRow"),
  redoSnapThumb: $("redoSnapThumb"),
  btnRedoSnapRecap: $("btnRedoSnapRecap"),
  btnRedoSnapAnnotate: $("btnRedoSnapAnnotate"),
  btnRedoSnapClear: $("btnRedoSnapClear"),
  redoInput: $("redoInput"),
  btnSaveRedo: $("btnSaveRedo"),
  redoList: $("redoList"),
  btnCopyRedos: $("btnCopyRedos"),
  btnExportRedoPdf: $("btnExportRedoPdf"),

  annotateModal: $("annotateModal"),
  annotateCanvas: $("annotateCanvas"),
  btnAnnotToolRect: $("btnAnnotToolRect"),
  btnAnnotToolArrow: $("btnAnnotToolArrow"),
  btnAnnotToolText: $("btnAnnotToolText"),
  btnAnnotUndo: $("btnAnnotUndo"),
  btnAnnotClear: $("btnAnnotClear"),
  btnAnnotSave: $("btnAnnotSave"),
  btnAnnotClose: $("btnAnnotClose"),

  pdfExportModal: $("pdfExportModal"),
  inpPdfGenerator: $("inpPdfGenerator"),
  inpPdfReviewer: $("inpPdfReviewer"),
  selPdfScope: $("selPdfScope"),
  btnClosePdfModal: $("btnClosePdfModal"),
  btnConfirmPdfExport: $("btnConfirmPdfExport"),

  healthCheckModal: $("healthCheckModal"),
  inpHealthMinDur: $("inpHealthMinDur"),
  btnStartHealthScan: $("btnStartHealthScan"),
  btnStopHealthScan: $("btnStopHealthScan"),
  btnHealthTabOverview: $("btnHealthTabOverview"),
  btnHealthTabCovers: $("btnHealthTabCovers"),
  btnCloseHealthModal: $("btnCloseHealthModal"),
  healthProgText: $("healthProgText"),
  healthSummaryChips: $("healthSummaryChips"),
  healthOverviewPane: $("healthOverviewPane"),
  healthTableBody: $("healthTableBody"),
  healthCoverWallPane: $("healthCoverWallPane"),

  jianyingModal: $("jianyingModal"),
  btnPickJyDir: $("btnPickJyDir"),
  jyDirStatus: $("jyDirStatus"),
  txtJyDraftRoot: $("txtJyDraftRoot"),
  selJyExistingDraft: $("selJyExistingDraft"),
  btnRefreshJyDrafts: $("btnRefreshJyDrafts"),
  txtJyDraftName: $("txtJyDraftName"),
  jyModeHint: $("jyModeHint"),
  jyDramaRow: $("jyDramaRow"),
  selJyDrama: $("selJyDrama"),
  btnJySelAll: $("btnJySelAll"),
  btnJySelCurrent: $("btnJySelCurrent"),
  btnJySelApproved: $("btnJySelApproved"),
  btnJySelUnimported: $("btnJySelUnimported"),
  btnJySelNone: $("btnJySelNone"),
  jySelectedCount: $("jySelectedCount"),
  jyEpChecklist: $("jyEpChecklist"),
  jyResultBox: $("jyResultBox"),
  btnCloseJyModal: $("btnCloseJyModal"),
  btnCancelJyWait: $("btnCancelJyWait"),
  btnDownloadJyZip: $("btnDownloadJyZip"),
  btnStartJyExport: $("btnStartJyExport"),
  jyCDriveHelp: $("jyCDriveHelp"),
  jyJunctionCmd: $("jyJunctionCmd"),
  btnCopyJyJunctionCmd: $("btnCopyJyJunctionCmd"),

  historyModal: $("historyModal"),
  historyList: $("historyList"),
  btnClearAllHistory: $("btnClearAllHistory"),
  btnCloseHistoryModal: $("btnCloseHistoryModal"),

  llmModal: $("llmModal"),
  chkLlmEnabled: $("chkLlmEnabled"),
  selLlmProvider: $("selLlmProvider"),
  inpLlmUrl: $("inpLlmUrl"),
  inpLlmModel: $("inpLlmModel"),
  inpLlmKey: $("inpLlmKey"),
  btnToggleLlmKeyVis: $("btnToggleLlmKeyVis"),
  inpLlmGlossary: $("inpLlmGlossary"),
  inpLlmStyle: $("inpLlmStyle"),
  llmTestResult: $("llmTestResult"),
  btnTestLlm: $("btnTestLlm"),
  btnClearLlmKey: $("btnClearLlmKey"),
  btnCloseLlmModal: $("btnCloseLlmModal"),
  btnSaveLlmModal: $("btnSaveLlmModal"),

  scriptModal: $("scriptModal"),
  scriptModalSummary: $("scriptModalSummary"),
  scriptBindBar: $("scriptBindBar"),
  selScriptEpOverride: $("selScriptEpOverride"),
  btnAutoMapScriptSeq: $("btnAutoMapScriptSeq"),
  btnPickScriptFile: $("btnPickScriptFile"),
  btnApplyScriptToEp: $("btnApplyScriptToEp"),
  btnClearScript: $("btnClearScript"),
  btnCloseScriptModal: $("btnCloseScriptModal"),
  scriptModalList: $("scriptModalList"),

  tetrisModal: $("tetrisModal"),
  btnCloseTetris: $("btnCloseTetris"),
  tetrisCanvas: $("tetrisCanvas"),
  tetrisHoldCanvas: $("tetrisHoldCanvas"),
  btnTetrisHoldCard: $("btnTetrisHoldCard"),
  tetrisNextCanvas: $("tetrisNextCanvas"),
  tetrisOverlay: $("tetrisOverlay"),
  tetrisOverlayTitle: $("tetrisOverlayTitle"),
  tetrisOverlayDesc: $("tetrisOverlayDesc"),
  tetrisSpaceHint: $("tetrisSpaceHint"),
  btnTetrisStartPause: $("btnTetrisStartPause"),
  btnTetrisRestart: $("btnTetrisRestart"),
  chkTetrisSound: $("chkTetrisSound"),
  tetrisScore: $("tetrisScore"),
  tetrisLines: $("tetrisLines"),
  tetrisLevel: $("tetrisLevel"),
  tetrisCombo: $("tetrisCombo"),
  tetrisBestScore: $("tetrisBestScore"),
  tetrisBestLines: $("tetrisBestLines"),
  tetrisBestCombo: $("tetrisBestCombo"),
  tetrisBestTetris: $("tetrisBestTetris"),
  tetrisNewRecordBadge: $("tetrisNewRecordBadge"),

  toast: $("toast")
};

const state = {
  dramas: [], // { id, name, episodeFolders, notes, redos, jyImportedEps, activeEpisodeId, activeClipIndex, blobUrls, hasDirHandle }
  activeDramaId: "",
  rootName: "",
  episodeFolders: [], // { id, name, status, clips: [...], removedClips: [] }
  activeEpisodeId: "",
  activeClipIndex: -1,
  jyImportedEps: {},
  epFilter: "all",

  theme: "nordic-slate",
  layoutMode: "vertical", // "vertical" | "horizontal"
  subRailScriptFollow: true,
  reviewMode: "note", // "note" | "redo"
  notes: [],
  redos: [],
  notesOnlyCurrent: false,
  redosOnlyCurrent: false,

  selectedTags: new Set(),
  selectedRedoTags: new Set(),
  capturedMs: 0,
  capturedLocked: false,
  wasPlayingBeforeMark: false,
  pendingMetaHandler: null,
  activeNoteId: "",
  redoStartMs: 0,
  redoEndMs: 5000,
  wasPlayingBeforeRedo: false,

  solidMask: false,
  subOffsetMs: 0,
  subRailScope: "episode", // "episode" | "clip"
  lastActiveRailKey: "",
  lastSubKey: "",

  blobUrls: new Map(),
  draggingEpisodeId: "",
  draggingClipIndex: -1,
  dragCounter: 0,

  pipelineEpoch: 0,
  pipelineRunning: false,
  prioritySeq: 0,
  pipelineAnchorEpId: "",
  pipelineWorkingEpId: "",
  pipelineWorkingClipId: "",
  pipelineWorkingIsPriority: false,
  priorityQueue: [],
  brSelectedEpIds: new Set(),
  brLastClickedIdx: -1,
  worker: null,
  workerSeq: 0,
  workerPending: new Map(),
  workerReady: false,
  workerDownloadHint: "",

  jyRootHandle: null,
  jyExistingDrafts: [],
  jyWaitAbort: null,
  jySelectedEpNames: new Set(),
  jyTargetDramaId: "",
  pendingHistoryResumeName: "",
  bilingualScript: null,
  scriptStore: createDramaScriptStore({
    storage: typeof window !== "undefined" ? window.localStorage : null,
    keyPrefix: SCRIPT_KEY_PREFIX
  }),
  scriptEpOverrides: {},
  loop3sActive: false,
  loop3sStart: 0,
  loop3sEnd: 0,
  prevSubMode: "zh",
  draftNoteSnapDataUrl: "",
  draftRedoSnapDataUrl: "",
  healthReport: null,
  healthIgnoredEps: new Set(),
  healthByDrama: new Map(),
  healthScanning: false,
  healthScanStatusText: "",
  healthAbortCtrl: null,
  healthTab: "overview",
  nativeAsrInfo: { ready: false, modelName: "" }
};

const DEFAULT_EMPTY_TITLE = "丢入总文件夹，再把任意一集文件夹拖到播放框里";
const DEFAULT_EMPTY_DESC = `① 拖入<b>总文件夹</b>会在右侧保留每集子文件夹；<br />
              ② 把右侧的<b>一集文件夹</b>拖进此播放框（或点击），即按顺序连播该集所有片段，并自动在浏览器内识别+翻译；<br />
              ③ 上方片段条支持拖拽调序与删去多余重跑段，完成后点<b>「导出本集中文字幕 (.srt)」</b>。`;

/* ---------------- Helpers ---------------- */
function showToast(msg, ms = 2600) {
  el.toast.textContent = msg;
  el.toast.style.display = "block";
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.toast.style.display = "none";
  }, ms);
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatMs(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

function formatMsPrecise(ms) {
  const totalMs = Math.max(0, Math.round(ms || 0));
  const tenths = Math.floor((totalMs % 1000) / 100);
  const s = Math.floor(totalMs / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(
      2,
      "0"
    )}.${tenths}`;
  }
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${tenths}`;
}

function formatSrtTime(ms) {
  const totalMs = Math.max(0, Math.round(ms || 0));
  const mSec = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hr = Math.floor(totalMin / 60);
  return `${String(hr).padStart(2, "0")}:${String(min).padStart(2, "0")}:${String(sec).padStart(
    2,
    "0"
  )},${String(mSec).padStart(3, "0")}`;
}

function getActiveDrama() {
  return state.dramas.find((d) => d.id === state.activeDramaId) || null;
}

function getActiveEpisode() {
  return state.episodeFolders.find((e) => e.id === state.activeEpisodeId) || null;
}

function getActiveClip() {
  const ep = getActiveEpisode();
  if (!ep || state.activeClipIndex < 0 || state.activeClipIndex >= ep.clips.length) return null;
  return ep.clips[state.activeClipIndex];
}

function getClipOffsetMs(ep, clipIdx) {
  if (!ep) return 0;
  let sum = 0;
  for (let i = 0; i < clipIdx && i < ep.clips.length; i++) {
    sum += Math.round((ep.clips[i].duration || 0) * 1000);
  }
  return sum;
}

function getEpisodeTotalMs(ep) {
  if (!ep) return 0;
  return ep.clips.reduce((acc, c) => acc + Math.round((c.duration || 0) * 1000), 0);
}

/* ---------------- Persistence ---------------- */
function loadPrefs() {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return;
    const p = JSON.parse(raw);
    if (p.uiV52ThemeMigrated === true && THEMES.includes(p.theme)) {
      state.theme = p.theme;
    } else {
      state.theme = "nordic-slate";
    }
    if (typeof p.subRailScriptFollow === "boolean") {
      state.subRailScriptFollow = p.subRailScriptFollow;
    }
    if (p.layoutMode === "horizontal" || p.layoutMode === "vertical") {
      state.layoutMode = p.layoutMode;
    }
    if (p.reviewMode === "redo" || p.reviewMode === "note") state.reviewMode = p.reviewMode;
    if (p.lang && el.selLang.querySelector(`option[value="${p.lang}"]`)) el.selLang.value = p.lang;
    if (p.targetLang && el.selTargetLang.querySelector(`option[value="${p.targetLang}"]`)) {
      el.selTargetLang.value = p.targetLang;
    }
    if (p.model && el.selModel.querySelector(`option[value="${p.model}"]`)) el.selModel.value = p.model;
    if (p.subMode && el.selSubMode.querySelector(`option[value="${p.subMode}"]`)) {
      el.selSubMode.value = p.subMode;
    }
    if (typeof p.vocalEnhance === "boolean" && el.chkVocalEnhance) {
      el.chkVocalEnhance.checked = p.vocalEnhance;
    } else if (el.chkVocalEnhance) {
      el.chkVocalEnhance.checked = true;
    }
    if (p.forceWasmV2 === true && typeof p.forceWasm === "boolean" && el.chkForceWasm) {
      el.chkForceWasm.checked = p.forceWasm;
    } else if (el.chkForceWasm) {
      el.chkForceWasm.checked = true;
    }
    if (p.mirrorV2 === true && typeof p.mirror === "boolean") {
      el.chkMirror.checked = p.mirror;
    } else {
      el.chkMirror.checked = false;
    }
    if (typeof p.autoChain === "boolean") el.chkAutoChain.checked = p.autoChain;
    if (typeof p.autoNextEp === "boolean" && el.chkAutoNextEp) {
      el.chkAutoNextEp.checked = p.autoNextEp;
    } else if (el.chkAutoNextEp) {
      el.chkAutoNextEp.checked = true;
    }
    if (typeof p.jianying === "boolean") el.chkJianying.checked = p.jianying;
    if (typeof p.subAutoScroll === "boolean") el.chkSubAutoScroll.checked = p.subAutoScroll;
    if (p.subRailScope === "clip" || p.subRailScope === "episode") state.subRailScope = p.subRailScope;
    if (p.fontSize) el.rngFontSize.value = String(p.fontSize);
    if (p.bottomPct) el.rngBottom.value = String(p.bottomPct);
    if (typeof p.solidMask === "boolean") state.solidMask = p.solidMask;
    if (typeof p.subOffsetMs === "number" && Number.isFinite(p.subOffsetMs)) {
      state.subOffsetMs = Math.max(-3000, Math.min(3000, Math.round(p.subOffsetMs)));
    }
  } catch {
    // Ignore parse error
  }
}

function savePrefs() {
  try {
    localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({
        theme: state.theme,
        uiV52ThemeMigrated: true,
        subRailScriptFollow: state.subRailScriptFollow !== false,
        layoutMode: state.layoutMode,
        reviewMode: state.reviewMode,
        lang: el.selLang.value,
        targetLang: el.selTargetLang.value,
        model: el.selModel.value,
        subMode: el.selSubMode.value,
        vocalEnhance: el.chkVocalEnhance ? el.chkVocalEnhance.checked : true,
        forceWasm: el.chkForceWasm ? el.chkForceWasm.checked : true,
        forceWasmV2: true,
        mirror: el.chkMirror.checked,
        mirrorV2: true,
        autoChain: el.chkAutoChain.checked,
        autoNextEp: el.chkAutoNextEp ? el.chkAutoNextEp.checked : true,
        jianying: el.chkJianying.checked,
        subAutoScroll: el.chkSubAutoScroll.checked,
        subRailScope: state.subRailScope,
        fontSize: Number(el.rngFontSize.value),
        bottomPct: Number(el.rngBottom.value),
        solidMask: state.solidMask,
        subOffsetMs: state.subOffsetMs || 0
      })
    );
  } catch {
    // Ignore quota errors
  }
}

function syncActiveDramaToStore() {
  const d = getActiveDrama();
  if (!d) return;
  d.episodeFolders = state.episodeFolders;
  d.notes = state.notes;
  d.redos = state.redos;
  d.jyImportedEps = state.jyImportedEps || {};
  d.activeEpisodeId = state.activeEpisodeId;
  d.activeClipIndex = state.activeClipIndex;
}

function loadHistoryMap() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveHistoryMap(map) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

function getSavedDramaRecord(dramaName) {
  const hist = loadHistoryMap();
  if (hist && hist[dramaName]) return hist[dramaName];
  try {
    const raw = localStorage.getItem(REVIEW_KEY_PREFIX + dramaName);
    if (raw) return JSON.parse(raw);
  } catch {
    // Ignore
  }
  return { statuses: {}, notes: [], redos: [], jyImportedEps: {} };
}

function saveDramaToHistory(dramaObj = getActiveDrama()) {
  if (!dramaObj || !dramaObj.name) return;
  if (dramaObj.id === state.activeDramaId) syncActiveDramaToStore();

  const statuses = {};
  let approvedCount = 0;
  let needsFixCount = 0;
  const episodeNames = [];
  for (const ep of dramaObj.episodeFolders || []) {
    statuses[ep.name] = ep.status || "unreviewed";
    if (ep.status === "approved") approvedCount++;
    else if (ep.status === "needsfix") needsFixCount++;
    episodeNames.push(ep.name);
  }

  const activeEp = (dramaObj.episodeFolders || []).find((e) => e.id === dramaObj.activeEpisodeId);
  const hist = loadHistoryMap();
  const prev = hist[dramaObj.name] || {};
  const now = Date.now();

  hist[dramaObj.name] = {
    name: dramaObj.name,
    createdAt: prev.createdAt || now,
    updatedAt: now,
    totalEpisodes: (dramaObj.episodeFolders || []).length,
    approvedCount,
    needsFixCount,
    noteCount: (dramaObj.notes || []).length,
    redoPendingCount: (dramaObj.redos || []).filter((r) => !r.done).length,
    lastEpisodeName: activeEp?.name || prev.lastEpisodeName || episodeNames[0] || "",
    episodeNames,
    statuses,
    notes: dramaObj.notes || [],
    redos: dramaObj.redos || [],
    jyImportedEps: dramaObj.jyImportedEps || {},
    hasDirHandle: Boolean(dramaObj.hasDirHandle || prev.hasDirHandle)
  };
  saveHistoryMap(hist);
  updateHistoryUI();
}

function persistReview() {
  const d = getActiveDrama();
  const name = d ? d.name : state.rootName || "default_project";
  const statuses = {};
  for (const ep of state.episodeFolders) {
    statuses[ep.name] = ep.status;
  }
  try {
    localStorage.setItem(
      REVIEW_KEY_PREFIX + name,
      JSON.stringify({
        statuses,
        notes: state.notes,
        redos: state.redos,
        jyImportedEps: state.jyImportedEps || {}
      })
    );
  } catch {
    // Ignore quota errors
  }
  if (d) saveDramaToHistory(d);
}

function formatHistoryTime(ts) {
  if (!ts) return "";
  try {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}`;
  } catch {
    return "";
  }
}

function getSortedHistoryList() {
  const hist = loadHistoryMap();
  return Object.values(hist).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

function updateHistoryUI() {
  const items = getSortedHistoryList();
  if (el.btnOpenHistory) {
    el.btnOpenHistory.textContent = `📚 历史记录 (${items.length})`;
  }
  renderEmptyHistoryBox(items);
  if (el.historyModal && el.historyModal.classList.contains("show")) {
    renderHistoryModal(items);
  }
}

function renderEmptyHistoryBox(items = getSortedHistoryList()) {
  if (!el.emptyHistoryBox) return;
  if (!items || items.length === 0) {
    el.emptyHistoryBox.style.display = "none";
    el.emptyHistoryBox.innerHTML = "";
    return;
  }
  el.emptyHistoryBox.style.display = "block";
  el.emptyHistoryBox.innerHTML = `
    <div class="empty-history-title">
      <span>📚 最近审过的剧集（点一下可直接续审）</span>
      <button type="button" class="btn btn-xs" id="btnEmptySeeAllHistory">全部 (${items.length})</button>
    </div>
    <div class="empty-history-items" id="emptyHistoryChips"></div>
  `;
  const seeAll = document.getElementById("btnEmptySeeAllHistory");
  if (seeAll) seeAll.onclick = openHistoryModal;
  const wrap = document.getElementById("emptyHistoryChips");
  items.slice(0, 6).forEach((rec) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-xs";
    const jyCnt = Object.keys(rec.jyImportedEps || {}).length;
    const jyTag = jyCnt > 0 ? ` · 🎬${jyCnt}` : "";
    btn.textContent = `▶ ${rec.name} (${rec.approvedCount || 0}/${rec.totalEpisodes || 0}集${jyTag})`;
    btn.title = `上次看到：${rec.lastEpisodeName || "第1集"} · 更新于 ${formatHistoryTime(rec.updatedAt)}`;
    btn.onclick = () => resumeDramaFromHistory(rec.name);
    wrap.appendChild(btn);
  });
}

function applyTheme(themeName, persist = true) {
  const t = THEMES.includes(themeName) ? themeName : "nordic-slate";
  state.theme = t;
  document.documentElement.setAttribute("data-theme", t);
  document.body.classList.toggle("theme-neumorphism", NEUMORPHIC_THEMES.includes(t));
  if (el.selTheme) el.selTheme.value = t;
  if (persist) savePrefs();
}

function applyLayoutMode(mode, persist = true) {
  state.layoutMode = mode === "horizontal" ? "horizontal" : "vertical";
  const isVertical = state.layoutMode === "vertical";
  document.body.classList.toggle("layout-vertical", isVertical);

  if (isVertical) {
    if (el.leftDeckSlot && el.clipStripBar && el.clipStripBar.parentElement !== el.leftDeckSlot) {
      el.leftDeckSlot.appendChild(el.clipStripBar);
    }
    if (el.leftDeckSlot && el.deckTuningPanel && el.deckTuningPanel.parentElement !== el.leftDeckSlot) {
      el.leftDeckSlot.appendChild(el.deckTuningPanel);
    }
    if (el.leftExportSlot && el.deckActionsBlock && el.deckActionsBlock.parentElement !== el.leftExportSlot) {
      el.leftExportSlot.appendChild(el.deckActionsBlock);
    }
    if (el.sidebar && el.sideSectionNotes && el.sideSectionNotes.parentElement !== el.sidebar) {
      el.sidebar.appendChild(el.sideSectionNotes);
    }
  } else {
    if (el.stageDeck && el.clipStripBar && el.clipStripBar.parentElement !== el.stageDeck) {
      el.stageDeck.insertBefore(el.clipStripBar, el.subControlsBar || null);
    }
    if (el.subControlsBar && el.deckTuningPanel && el.deckTuningPanel.parentElement !== el.subControlsBar) {
      el.subControlsBar.insertBefore(el.deckTuningPanel, el.subControlsBar.firstChild);
    }
    if (el.subControlsBar && el.deckActionsBlock && el.deckActionsBlock.parentElement !== el.subControlsBar) {
      el.subControlsBar.appendChild(el.deckActionsBlock);
    }
    if (el.sidebar && el.sideSectionNotes && el.sideSectionNotes.parentElement !== el.sidebar) {
      el.sidebar.appendChild(el.sideSectionNotes);
    }
  }

  if (el.mainWorkspace) {
    el.mainWorkspace.classList.toggle("hide-left", Boolean(el.subRail?.classList.contains("hidden")));
    el.mainWorkspace.classList.toggle("hide-right", Boolean(el.sidebar?.classList.contains("hidden")));
  }
  if (el.btnToggleLayout) {
    el.btnToggleLayout.textContent = isVertical ? "竖屏居中" : "横屏模式";
    el.btnToggleLayout.classList.toggle("btn-active", isVertical);
  }
  renderClipStrip();
  updateClipScrollButtons();
  if (persist) savePrefs();
}

function setReviewMode(mode, persist = true) {
  state.reviewMode = mode === "redo" ? "redo" : "note";
  const isNote = state.reviewMode === "note";
  el.tabModeNote.classList.toggle("active", isNote);
  el.tabModeRedo.classList.toggle("active", !isNote);
  el.panelNoteMode.classList.toggle("hidden", !isNote);
  el.panelRedoMode.classList.toggle("hidden", isNote);
  if (persist) savePrefs();
}

function updateExportButtonLabel() {
  const tl = el.selTargetLang.value || "zh-CN";
  if (tl === "zh-CN") {
    el.btnExportEpisodeSrt.textContent = "导出本集中文字幕 (.srt)";
  } else if (tl === "zh-TW") {
    el.btnExportEpisodeSrt.textContent = "导出本集繁體字幕 (.srt)";
  } else {
    el.btnExportEpisodeSrt.textContent = `导出本集 ${tl} 字幕 (.srt)`;
  }
}

function applySubtitleVisualPrefs() {
  el.subBox.style.fontSize = `${el.rngFontSize.value}px`;
  el.subOverlay.style.bottom = `${el.rngBottom.value}%`;
  el.subBox.classList.toggle("solid-mask", state.solidMask);
  el.btnSolidMask.classList.toggle("btn-active", state.solidMask);
}

function getEffectiveCueRange(cue, maxDurMs = Infinity) {
  const offset = state.subOffsetMs || 0;
  const rawStart = (cue.startMs || 0) + offset;
  const rawEnd = Math.max((cue.startMs || 0) + 300, cue.endMs || 0) + offset;
  let startMs = Math.max(0, Math.round(rawStart));
  let endMs = Math.max(startMs + 250, Math.round(rawEnd));
  if (Number.isFinite(maxDurMs) && maxDurMs > 0) {
    startMs = Math.min(startMs, Math.max(0, maxDurMs - 250));
    endMs = Math.min(endMs, maxDurMs);
    if (endMs < startMs + 200 && maxDurMs >= startMs + 200) {
      endMs = startMs + 200;
    }
  }
  return { startMs, endMs };
}

function renderSubOffsetUi() {
  if (!el.btnSubOffsetReset) return;
  const sec = (state.subOffsetMs || 0) / 1000;
  const prefix = sec > 0 ? "+" : "";
  el.btnSubOffsetReset.textContent = `${prefix}${sec.toFixed(1)}s`;
  el.btnSubOffsetReset.classList.toggle("btn-active", (state.subOffsetMs || 0) !== 0);
}

function setSubOffsetMs(nextMs, announce = true) {
  const clamped = Math.max(-3000, Math.min(3000, Math.round(nextMs)));
  state.subOffsetMs = clamped;
  renderSubOffsetUi();
  savePrefs();
  state.lastSubKey = "";
  updateSubtitleOverlay();
  renderSubRail();
  if (announce) {
    const sec = clamped / 1000;
    const label = sec === 0 ? "已归零 (0.0s)" : `${sec > 0 ? "+" : ""}${sec.toFixed(1)}s（${sec > 0 ? "延后" : "提前"}）`;
    showToast(`字幕延时调整为 ${label}（导字幕与剪映将同步生效）`, 2200);
  }
}

/* ---------------- Whisper Web Worker ---------------- */
function setAiStatus(text, pct = null) {
  el.aiStatusPill.textContent = text;
  if (typeof pct === "number" && Number.isFinite(pct) && pct >= 0 && pct < 100) {
    el.aiProgressBar.classList.add("show");
    el.aiProgressFill.style.width = `${Math.round(pct)}%`;
  } else {
    el.aiProgressBar.classList.remove("show");
    el.aiProgressFill.style.width = "0%";
  }
}

function rejectAllWorkerPending(errMsg) {
  for (const [, pending] of state.workerPending.entries()) {
    pending.reject(new Error(errMsg));
  }
  state.workerPending.clear();
  state.worker = null;
  state.workerReady = false;
}

function ensureWorker() {
  if (state.worker) return state.worker;

  const worker = new Worker(new URL("./whisper-worker.js?v=56", import.meta.url), { type: "module" });

  worker.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg) return;

    if (msg.type === "progress") {
      const hasPct = typeof msg.progress === "number" && Number.isFinite(msg.progress);
      const pct = hasPct ? Math.min(100, Math.max(0, Math.round(msg.progress))) : 0;
      const shortFile = (msg.file || "").split("/").pop();
      const loadedMb = msg.loaded ? (msg.loaded / 1048576).toFixed(1) : "";
      const totalMb = msg.total ? (msg.total / 1048576).toFixed(1) : "";
      const sizeStr = loadedMb && totalMb ? ` (${loadedMb}/${totalMb} MB)` : "";

      if (msg.status === "progress" && shortFile) {
        const hint = `下载 ${shortFile}${sizeStr} ${pct}%`;
        state.workerDownloadHint = hint;
        setAiStatus(hint, pct);
        el.transProgress.textContent = `首次加载本地 AI 模型：${hint}`;
        const activeClip = getActiveClip();
        if (activeClip && activeClip.status === "working" && activeClip.cues.length === 0) {
          renderSubRail();
        }
      }
      return;
    }

    if (msg.type === "status") {
      state.workerDownloadHint = msg.message || "";
      setAiStatus(msg.message || "AI 处理中");
      if (msg.state === "ready") {
        state.workerReady = true;
        state.workerDownloadHint = "";
      } else if (msg.state === "error") {
        state.workerDownloadHint = msg.message || "模型加载失败";
      }
      return;
    }

    if (msg.type === "result" && msg.id != null) {
      const pending = state.workerPending.get(msg.id);
      if (pending) {
        state.workerPending.delete(msg.id);
        if (msg.ok) pending.resolve(msg);
        else pending.reject(new Error(msg.error || "语音识别失败"));
      }
    }
  });

  worker.addEventListener("error", (err) => {
    const reason = err?.message || "Web Worker 加载失败";
    setAiStatus("AI Worker 异常");
    rejectAllWorkerPending(reason);
  });

  worker.addEventListener("messageerror", () => {
    setAiStatus("Worker 通信异常");
    rejectAllWorkerPending("Web Worker 消息序列化失败");
  });

  state.worker = worker;
  return worker;
}

function callWorker(payload, transfer = []) {
  const worker = ensureWorker();
  const id = ++state.workerSeq;
  return new Promise((resolve, reject) => {
    state.workerPending.set(id, { resolve, reject });
    try {
      worker.postMessage({ ...payload, id }, transfer);
    } catch (err) {
      state.workerPending.delete(id);
      reject(err);
    }
  });
}

async function preloadModel() {
  el.btnPreloadModel.disabled = true;
  el.btnPreloadModel.textContent = "加载中...";
  setAiStatus("正在准备本地 AI 模型...", 5);
  try {
    const info = await callWorker({
      type: "init",
      model: el.selModel.value,
      mirror: el.chkMirror.checked,
      forceWasm: el.chkForceWasm ? el.chkForceWasm.checked : true
    });
    const devLabel = info?.info?.device ? info.info.device.toUpperCase() : "READY";
    setAiStatus(`AI 就绪 (${devLabel})`);
    showToast("本地 Whisper AI 模型已缓存并就绪，离线也能秒开！", 3500);
  } catch (err) {
    setAiStatus("模型加载失败");
    showToast(`模型加载失败：${err?.message || err}`, 4000);
  } finally {
    el.btnPreloadModel.disabled = false;
    el.btnPreloadModel.textContent = "预加载 AI";
  }
}

/* ---------------- Duration Probing ---------------- */
function probeVideoDuration(file) {
  return new Promise((resolve) => {
    if (!file) {
      resolve(0);
      return;
    }
    const v = document.createElement("video");
    v.preload = "metadata";
    const url = URL.createObjectURL(file);
    const cleanup = (dur) => {
      v.removeAttribute("src");
      try {
        v.load();
      } catch {
        // Ignore
      }
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 0);
    };
    v.onloadedmetadata = () => cleanup(v.duration);
    v.onerror = () => cleanup(0);
    v.src = url;
  });
}

async function hydrateEpisodeDurations(ep) {
  if (!ep) return;
  let changed = false;
  for (const clip of ep.clips) {
    if (!clip.videoDurationConfirmed && clip.file) {
      const dur = await probeVideoDuration(clip.file);
      if (dur > 0) {
        clip.duration = dur;
        clip.videoDurationConfirmed = true;
        changed = true;
      }
    }
  }
  if (changed && state.activeEpisodeId === ep.id) {
    renderClipStrip();
    updateTimelineStrip();
  }
}

/* ---------------- Clip Processing (Whisper / Sidecar SRT + Translation) ---------------- */
function isCjkText(text) {
  return /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(String(text || ""));
}

function hasReadableTargetText(tr, orig, targetLang) {
  const t = String(tr || "").trim();
  if (!t) return false;
  return !isSuspiciousTranslation(orig, t, targetLang);
}

function getClipScriptCacheKey(ep, clip) {
  const sc = state.bilingualScript;
  if (!sc) return "";
  const epObj = getScriptEpisodeObj(ep, clip);
  const epKey = epObj ? String(epObj.epNum ?? "") : "";
  return `${sc.title || ""}::${epKey}`;
}

async function hydrateDramaSubtitleCache(episodes) {
  if (!Array.isArray(episodes) || episodes.length === 0) return { exact: 0, asr: 0 };
  const targetDramaId = state.activeDramaId;
  const targetLang = el.selTargetLang?.value || "zh-CN";
  let restoredExact = 0;
  let restoredAsr = 0;

  for (const ep of episodes) {
    if (!ep || !Array.isArray(ep.clips)) continue;
    for (const clip of ep.clips) {
      if (state.activeDramaId !== targetDramaId) return { exact: restoredExact, asr: restoredAsr };
      if (!clip || !clip.file || clip.subFile || clip.status === "working" || clip.status === "done" || clip._bypassDiskCache) {
        continue;
      }
      const fp = buildClipFileFingerprint(clip.file);
      if (!fp) continue;
      const cached = await loadClipSubtitleCache(fp);
      if (!cached) continue;
      const scriptKey = getClipScriptCacheKey(ep, clip);
      const hit = selectReusableClipCache(cached, { targetLang, scriptKey });
      if (hit.mode === "exact") {
        clip.cues = hit.cues;
        clip._cachedRawCues = hit.rawCues.length > 0 ? hit.rawCues : null;
        if (hit.durationSec > 0 && !clip.duration) clip.duration = hit.durationSec;
        if (hit.durationSec > 0 && !clip.audioDuration) clip.audioDuration = hit.durationSec;
        const epObj = getScriptEpisodeObj(ep, clip);
        clip._scriptEpKey = epObj ? String(epObj.epNum) : "";
        clip.lastChannel = hit.channel || "";
        clip.status = "done";
        clip.error = "";
        restoredExact++;
      } else if (hit.mode === "reuse_asr") {
        clip._cachedRawCues = hit.rawCues;
        if (hit.durationSec > 0 && !clip.duration) clip.duration = hit.durationSec;
        if (hit.durationSec > 0 && !clip.audioDuration) clip.audioDuration = hit.durationSec;
        restoredAsr++;
      }
    }
  }

  if (state.activeDramaId === targetDramaId && (restoredExact > 0 || restoredAsr > 0)) {
    renderEpisodeFolders();
    renderClipStrip();
    renderSubRail();
    updateTimelineStrip();
    updateSubtitleOverlay();
    updateEpisodeProgressLabel(getActiveEpisode());
    const parts = [];
    if (restoredExact > 0) parts.push(`直接恢复 ${restoredExact} 段字幕`);
    if (restoredAsr > 0) parts.push(`复用 ${restoredAsr} 段识别结果`);
    showToast(`💾 已从本地永久缓存${parts.join("、")}（免重复识别）`, 3200);
  }
  return { exact: restoredExact, asr: restoredAsr };
}

async function processClip(
  ep,
  clip,
  { retranslateOnly = false, isPriority = false, expectedPrioritySeq = null } = {}
) {
  if (!clip) return { preempted: false };
  if (clip.promise) return clip.promise;

  const isPreempted = () =>
    !isPriority && expectedPrioritySeq !== null && state.prioritySeq !== expectedPrioritySeq;

  clip.status = "working";
  clip.error = "";
  if (state.activeEpisodeId === ep.id) {
    renderClipStrip();
    if (getActiveClip() === clip) {
      el.subPendingBadge.style.display = "flex";
      renderSubRail();
    }
  }
  renderEpisodeFolders();

  const run = async () => {
    const sourceLang = el.selLang.value || "auto";
    const targetLang = el.selTargetLang.value || "zh-CN";
    const model = el.selModel.value;
    const mirror = el.chkMirror.checked;
    const bypassDiskCache = Boolean(clip._bypassDiskCache);
    clip._bypassDiskCache = false;
    const clipFingerprint = !clip.subFile && clip.file ? buildClipFileFingerprint(clip.file) : "";
    const scriptCacheKeyAtStart = getClipScriptCacheKey(ep, clip);

    let rawCues = [];

    if (!retranslateOnly && !bypassDiskCache && clipFingerprint) {
      const cached = await loadClipSubtitleCache(clipFingerprint);
      const hit = selectReusableClipCache(cached, { targetLang, scriptKey: scriptCacheKeyAtStart });
      if (hit.mode === "exact") {
        clip.cues = hit.cues;
        clip._cachedRawCues = hit.rawCues.length > 0 ? hit.rawCues : null;
        if (hit.durationSec > 0 && !clip.duration) clip.duration = hit.durationSec;
        if (hit.durationSec > 0 && !clip.audioDuration) clip.audioDuration = hit.durationSec;
        const epObj = getScriptEpisodeObj(ep, clip);
        clip._scriptEpKey = epObj ? String(epObj.epNum) : "";
        clip.lastChannel = hit.channel || "";
        clip.status = "done";
        clip.error = "";
        if (state.activeEpisodeId === ep.id && clip.lastChannel) {
          renderChannelBadge(clip.lastChannel);
        }
        return { preempted: false };
      } else if (hit.mode === "reuse_asr") {
        rawCues = hit.rawCues;
        if (hit.durationSec > 0 && !clip.duration) clip.duration = hit.durationSec;
        if (hit.durationSec > 0 && !clip.audioDuration) clip.audioDuration = hit.durationSec;
      }
    }

    if (retranslateOnly && Array.isArray(clip.cues) && clip.cues.length > 0) {
      rawCues = clip.cues.map((c) => ({ start: c.start, end: c.end, text: c.orig }));
    } else if (rawCues.length > 0) {
      // Reused ASR cues from persistent disk cache
    } else if (clip.subFile) {
      if (isPreempted()) {
        clip.status = "idle";
        return { preempted: true };
      }
      if (getActiveClip() === clip) {
        el.transProgress.textContent = `读取外挂字幕：${clip.name}...`;
      }
      const rawText = await clip.subFile.text();
      rawCues = parseSrtOrVtt(rawText);
    } else if (Array.isArray(clip._cachedRawCues) && clip._cachedRawCues.length > 0 && !clip.needsRequeue) {
      rawCues = clip._cachedRawCues;
    } else {
      if (isPreempted()) {
        clip.status = "idle";
        return { preempted: true };
      }
      if (getActiveClip() === clip) {
        el.transProgress.textContent = `提取音轨：${clip.name}...`;
      }
      const vocalEnhance = el.chkVocalEnhance ? el.chkVocalEnhance.checked : true;
      const forceWasm = el.chkForceWasm ? el.chkForceWasm.checked : true;
      const { samples, durationSec } = await extractAudio16kMono(clip.file, { vocalEnhance });
      if (durationSec > 0) {
        clip.audioDuration = durationSec;
        if (!clip.duration) clip.duration = durationSec;
      }

      if (isPreempted()) {
        clip.status = "idle";
        return { preempted: true };
      }

      if (!samples) {
        clip._cachedRawCues = null;
        clip.cues = [];
        clip.status = "done";
        return { preempted: false };
      }

      let usedNative = false;
      if (model === "local-whisper-cpp") {
        if (getActiveClip() === clip) {
          el.transProgress.textContent = `本地原生 whisper.cpp 极速识别中：${clip.name}...`;
        }
        try {
          const wavBytes = encodePcm16Wav(samples, 16000);
          const asrUrl = `http://127.0.0.1:18768/api/asr?lang=${encodeURIComponent(sourceLang)}`;
          const resp = await fetch(asrUrl, {
            method: "POST",
            headers: { "Content-Type": "audio/wav" },
            body: wavBytes
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.ok) {
            throw new Error(data.error || `HTTP ${resp.status}`);
          }
          rawCues = Array.isArray(data.cues) ? data.cues : [];
          usedNative = true;
        } catch (nativeErr) {
          showToast(`本地 whisper.cpp 不可用（${nativeErr?.message || nativeErr}），自动切回浏览器 Base 模型`, 4200);
        }
      }

      if (!usedNative) {
        if (getActiveClip() === clip) {
          el.transProgress.textContent = state.workerDownloadHint
            ? `下载模型中：${state.workerDownloadHint}`
            : `浏览器 AI 识别中：${clip.name}...`;
        }

        const res = await callWorker(
          {
            type: "transcribe",
            model: model === "local-whisper-cpp" ? "onnx-community/whisper-base" : model,
            mirror,
            forceWasm,
            audio: samples,
            language: sourceLang,
            durationSec
          },
          [samples.buffer]
        );
        rawCues = Array.isArray(res?.cues) ? res.cues : [];
      }
    }

    if (clip.needsRequeue) {
      clip._cachedRawCues = null;
      clip.status = "idle";
      return { preempted: true };
    }

    if (isPreempted()) {
      if (rawCues.length > 0 && !retranslateOnly && !clip.subFile) {
        clip._cachedRawCues = rawCues;
      }
      clip.status = "idle";
      return { preempted: true };
    }

    if (rawCues.length === 0) {
      clip._cachedRawCues = null;
      clip.cues = [];
      clip.status = "done";
      return { preempted: false };
    }

    const origLines = rawCues.map((c) => c.text);
    const clipIdx = ep.clips.indexOf(clip);
    let contextLines = [];
    if (clipIdx > 0) {
      const prevCues = ep.clips[clipIdx - 1]?.cues;
      if (Array.isArray(prevCues) && prevCues.length > 0) {
        contextLines = prevCues
          .slice(-2)
          .map((c) => (c.tr ? `${c.orig} => ${c.tr}` : c.orig))
          .filter(Boolean);
      }
    }

    const mixedEpFolder = isMixedMultiEpisodeFolder(ep);
    let matchedEpObj = getScriptEpisodeObj(ep, clip);
    let scriptPairs = matchedEpObj && Array.isArray(matchedEpObj.pairs) ? matchedEpObj.pairs : [];
    if (
      scriptPairs.length === 0 &&
      origLines.length > 0 &&
      state.bilingualScript?.episodes &&
      Object.keys(state.bilingualScript.episodes).length > 1
    ) {
      const detected = detectScriptEpisodeByCues(origLines, state.bilingualScript.episodes);
      if (detected) {
        matchedEpObj = detected.epObj;
        scriptPairs = detected.epObj.pairs || [];
        if (!mixedEpFolder) {
          setScriptEpOverride(ep, detected.epKey);
          showToast(`📖 已根据台词自动将「${ep.name}」匹配到剧本「${detected.epObj.title}」`, 3600);
        }
        if (el.scriptModal?.classList.contains("show")) {
          renderScriptModal();
        }
      }
    }
    const currentScriptEpKey = matchedEpObj ? String(matchedEpObj.epNum) : "";
    clip._scriptEpKey = currentScriptEpKey;
    // Align every clip independently against the full episode script so reshoot/duplicate-scene clips
    // (e.g. 第3段 + 第3段补拍) still match the exact script lines instead of being penalized or missed.
    const scriptUsedIds = new Set();
    const scriptStartHintIdx = -1;
    const translated = await translateLines(
      origLines,
      targetLang,
      (done, total) => {
        if (getActiveClip() === clip) {
          el.transProgress.textContent = `翻译中 (${done}/${total}) · ${clip.name}`;
        }
      },
      sourceLang,
      { cueMeta: rawCues, contextLines, scriptPairs, scriptUsedIds, scriptStartHintIdx }
    );

    if (clip.needsRequeue) {
      clip._cachedRawCues = null;
      clip.status = "idle";
      return { preempted: true };
    }

    const stats = getLastTranslateStats();
    clip._cachedRawCues = null;
    clip.cues = rawCues.map((c, idx) => {
      const tr = translated[idx] || "";
      const trOk = hasReadableTargetText(tr, c.text, targetLang);
      const sm = Array.isArray(stats.scriptMatches) ? stats.scriptMatches[idx] || null : null;
      return {
        start: c.start,
        end: c.end,
        startMs: Math.round(c.start * 1000),
        endMs: Math.round(c.end * 1000),
        orig: c.text,
        tr: trOk ? tr : "",
        trFailed: !trOk,
        scriptMatch: sm
      };
    });
    clip.status = "done";
    clip.lastChannel = stats.activeChannel || "";
    if (clipFingerprint && clip.cues.length > 0) {
      const savedScriptKey = getClipScriptCacheKey(ep, clip);
      void saveClipSubtitleCache(clipFingerprint, {
        fingerprint: clipFingerprint,
        sourceLang,
        targetLang,
        model,
        scriptKey: savedScriptKey,
        durationSec: clip.audioDuration || clip.duration || 0,
        rawCues,
        cues: clip.cues,
        channel: clip.lastChannel,
        savedAt: Date.now()
      });
    }
    if (state.activeEpisodeId === ep.id && clip.lastChannel) {
      renderChannelBadge(clip.lastChannel);
    }
    return { preempted: false };
  };

  clip.promise = run()
    .catch((err) => {
      if (clip.needsRequeue) {
        clip.status = "idle";
        clip.error = "";
        return { preempted: true };
      }
      clip.status = "error";
      const rawMsg = err?.message || String(err);
      clip.error = /Failed to fetch/i.test(rawMsg)
        ? "模型或翻译网络请求失败（可点上方「预加载 AI」检查线路，或切换「优先镜像」）"
        : rawMsg;
      if (getActiveClip() === clip) {
        el.transProgress.textContent = `处理异常：${clip.error}`;
      }
      return { preempted: false };
    })
    .finally(() => {
      clip.promise = null;
      if (clip.needsRequeue) {
        clip.needsRequeue = false;
        clip._cachedRawCues = null;
        clip.cues = [];
        clip.status = "idle";
        clip.error = "";
        clip.lastChannel = "";
      }
      if (state.activeEpisodeId === ep.id) {
        if (getActiveClip() === clip) {
          el.subPendingBadge.style.display = "none";
          updateSubtitleOverlay();
        }
        renderClipStrip();
        renderSubRail();
        updateTimelineStrip();
      }
      renderEpisodeFolders();
      updateEpisodeProgressLabel(getActiveEpisode());
    });

  return clip.promise;
}

function activateForwardTranslationFrom(ep) {
  if (!ep || !Array.isArray(ep.clips) || ep.clips.length === 0) return;
  state.pipelineAnchorEpId = ep.id;
  if (
    state.pipelineWorkingEpId &&
    state.pipelineWorkingEpId !== ep.id &&
    !state.pipelineWorkingIsPriority &&
    ep.clips.some((c) => c.status === "idle")
  ) {
    state.prioritySeq++;
  }
  ensureTranslationScheduler();
}

function queueEpisodeRetranslate(ep, { retranslateOnly = false, forceReset = true, setAnchor = true } = {}) {
  if (!ep || !Array.isArray(ep.clips) || ep.clips.length === 0) return;
  state.prioritySeq++;
  if (setAnchor) {
    state.pipelineAnchorEpId = ep.id;
  }

  if (forceReset) {
    resetChannelHealth();
    for (const c of ep.clips) {
      c._cachedRawCues = null;
      if (c.status === "working" || c.promise) {
        c.needsRequeue = true;
      } else {
        if (!retranslateOnly) c.cues = [];
        c.status = "idle";
        c.error = "";
        c.lastChannel = "";
      }
    }
    if (state.activeEpisodeId === ep.id) {
      state.lastSubKey = "";
      updateSubtitleOverlay();
      renderClipStrip();
      renderSubRail();
    }
    renderEpisodeFolders();
    updateEpisodeProgressLabel(getActiveEpisode());
  }

  state.priorityQueue = state.priorityQueue.filter(
    (item) => !(item.dramaId === state.activeDramaId && item.epId === ep.id && item.type === "episode")
  );
  state.priorityQueue.unshift({
    type: "episode",
    dramaId: state.activeDramaId,
    epId: ep.id,
    retranslateOnly: Boolean(retranslateOnly)
  });

  ensureTranslationScheduler();
}

function getBatchRetranslateEpisodeMeta(ep) {
  const clips = Array.isArray(ep?.clips) ? ep.clips : [];
  const total = clips.length;
  const doneCnt = clips.filter((c) => c.status === "done").length;
  const errCnt = clips.filter((c) => c.status === "error").length;
  const workingCnt = clips.filter((c) => c.status === "working").length;
  const allDoneWithCues =
    total > 0 && clips.every((c) => c.status === "done" && Array.isArray(c.cues) && c.cues.length > 0);
  return { total, doneCnt, errCnt, workingCnt, allDoneWithCues };
}

function renderBatchRetranslateList() {
  if (!el.brEpChecklist) return;
  const eps = state.episodeFolders || [];
  const validIds = new Set(eps.map((e) => e.id));
  for (const id of [...state.brSelectedEpIds]) {
    if (!validIds.has(id)) state.brSelectedEpIds.delete(id);
  }

  el.brEpChecklist.innerHTML = "";
  eps.forEach((ep, idx) => {
    const meta = getBatchRetranslateEpisodeMeta(ep);
    const checked = state.brSelectedEpIds.has(ep.id);
    const row = document.createElement("label");
    row.className = "jy-ep-item" + (checked ? " is-selected" : "");
    row.style.cursor = "pointer";

    const stTag =
      ep.status === "approved"
        ? '<span class="jy-ep-tag is-ok">已通过</span>'
        : ep.status === "needsfix"
          ? '<span class="jy-ep-tag is-warn">需改</span>'
          : '<span class="jy-ep-tag">未审</span>';
    const trTag =
      meta.errCnt > 0
        ? `<span class="jy-ep-tag is-warn">异常 ${meta.errCnt}</span>`
        : meta.workingCnt > 0
          ? `<span class="jy-ep-tag">识别中 ${meta.doneCnt}/${meta.total}</span>`
          : meta.doneCnt === meta.total && meta.total > 0
            ? `<span class="jy-ep-tag is-ok">已译 ${meta.doneCnt}/${meta.total}</span>`
            : `<span class="jy-ep-tag">待译 ${meta.doneCnt}/${meta.total}</span>`;
    const activeMark = ep.id === state.activeEpisodeId ? " · 当前" : "";

    row.innerHTML = `
      <input type="checkbox" ${checked ? "checked" : ""} />
      <span class="jy-ep-name">${escapeHtml(ep.name)}${activeMark}</span>
      <span class="jy-ep-meta">${meta.total} 段</span>
      ${trTag}
      ${stTag}
    `;

    const cb = row.querySelector("input");
    cb.addEventListener("click", (e) => {
      const nextChecked = cb.checked;
      if (e.shiftKey && state.brLastClickedIdx >= 0 && state.brLastClickedIdx !== idx) {
        const start = Math.min(state.brLastClickedIdx, idx);
        const end = Math.max(state.brLastClickedIdx, idx);
        for (let k = start; k <= end; k++) {
          const targetEp = eps[k];
          if (!targetEp) continue;
          if (nextChecked) state.brSelectedEpIds.add(targetEp.id);
          else state.brSelectedEpIds.delete(targetEp.id);
        }
        state.brLastClickedIdx = idx;
        renderBatchRetranslateList();
        return;
      }
      if (nextChecked) state.brSelectedEpIds.add(ep.id);
      else state.brSelectedEpIds.delete(ep.id);
      state.brLastClickedIdx = idx;
      row.classList.toggle("is-selected", nextChecked);
      updateBatchRetranslateCountUi();
    });
    el.brEpChecklist.appendChild(row);
  });

  updateBatchRetranslateCountUi();
}

function updateBatchRetranslateCountUi() {
  const count = state.brSelectedEpIds.size;
  if (el.brSelectedCount) el.brSelectedCount.textContent = `已选 ${count} 集`;
  if (el.btnStartBatchRetranslate) {
    el.btnStartBatchRetranslate.disabled = count === 0;
    el.btnStartBatchRetranslate.textContent = count > 0 ? `⚡ 开始批量重译 (${count} 集)` : "⚡ 开始批量重译";
  }
}

function openBatchRetranslateModal() {
  if (!el.batchRetranslateModal) return;
  const eps = state.episodeFolders || [];
  if (eps.length === 0) {
    showToast("请先载入剧集文件夹后再使用批量重译");
    return;
  }
  state.brSelectedEpIds.clear();
  state.brLastClickedIdx = -1;
  if (state.activeEpisodeId && eps.some((e) => e.id === state.activeEpisodeId)) {
    state.brSelectedEpIds.add(state.activeEpisodeId);
  }
  if (el.inpBrRangeStart) {
    el.inpBrRangeStart.min = "1";
    el.inpBrRangeStart.max = String(eps.length);
    el.inpBrRangeStart.value = "1";
  }
  if (el.inpBrRangeEnd) {
    el.inpBrRangeEnd.min = "1";
    el.inpBrRangeEnd.max = String(eps.length);
    el.inpBrRangeEnd.value = String(eps.length);
  }
  if (el.chkBrRetranslateOnly) el.chkBrRetranslateOnly.checked = false;
  renderBatchRetranslateList();
  el.batchRetranslateModal.classList.add("show");
}

function queueBatchEpisodeRetranslate(selectedEps, { retranslateOnly = false } = {}) {
  const validEps = (Array.isArray(selectedEps) ? selectedEps : []).filter(
    (ep) => ep && Array.isArray(ep.clips) && ep.clips.length > 0
  );
  if (validEps.length === 0) return;

  const targetLang = el.selTargetLang.value || "zh-CN";
  state.prioritySeq++;
  resetChannelHealth();

  const queueEntries = [];
  let retranslateOnlyCount = 0;

  for (const ep of validEps) {
    const meta = getBatchRetranslateEpisodeMeta(ep);
    const epRetranslateOnly = Boolean(retranslateOnly && meta.allDoneWithCues);
    if (epRetranslateOnly) retranslateOnlyCount++;

    const allLines = ep.clips.flatMap((c) => (c.cues || []).map((cue) => cue.orig));
    clearCachedLines(allLines, targetLang);

    for (const c of ep.clips) {
      c._cachedRawCues = null;
      if (!epRetranslateOnly) {
        if (c.file) void deleteClipSubtitleCache(buildClipFileFingerprint(c.file));
        c._bypassDiskCache = true;
      }
      if (c.status === "working" || c.promise) {
        c.needsRequeue = true;
      } else {
        if (!epRetranslateOnly) c.cues = [];
        c.status = "idle";
        c.error = "";
        c.lastChannel = "";
      }
    }

    queueEntries.push({
      type: "episode",
      dramaId: state.activeDramaId,
      epId: ep.id,
      retranslateOnly: epRetranslateOnly
    });
  }

  state.priorityQueue = enqueuePriorityEpisodes(state.priorityQueue, queueEntries);

  state.lastSubKey = "";
  updateSubtitleOverlay();
  renderClipStrip();
  renderSubRail();
  renderEpisodeFolders();
  updateEpisodeProgressLabel(getActiveEpisode());

  const labels = validEps.slice(0, 4).map((e) => e.name).join("、") + (validEps.length > 4 ? ` 等 ${validEps.length} 集` : "");
  const modeHint = retranslateOnly && retranslateOnlyCount > 0 ? `（其中 ${retranslateOnlyCount} 集跳过识别仅重译）` : "";
  showToast(`⚡ 已将 ${labels} 加入优先重译队列${modeHint}`, 3800);
  ensureTranslationScheduler();
}

async function ensureTranslationScheduler() {
  if (state.pipelineRunning) return;
  const epoch = ++state.pipelineEpoch;
  state.pipelineRunning = true;

  try {
    while (state.pipelineEpoch === epoch) {
      const autoNext = el.chkAutoNextEp ? el.chkAutoNextEp.checked : true;
      const task = pickNextTranslationTask({
        episodes: state.episodeFolders,
        activeDramaId: state.activeDramaId,
        activeEpisodeId: state.activeEpisodeId,
        activeClipIndex: state.activeClipIndex,
        anchorEpId: state.pipelineAnchorEpId,
        autoTranslateNextEp: autoNext,
        priorityQueue: state.priorityQueue
      });

      if (!task) break;

      if (task.waitForWorking) {
        const workingClip = (task.ep?.clips || []).find((c) => c.promise);
        if (workingClip && workingClip.promise) {
          await workingClip.promise;
        } else {
          await new Promise((r) => setTimeout(r, 80));
        }
        continue;
      }

      state.pipelineWorkingEpId = task.ep.id;
      state.pipelineWorkingClipId = task.clip.id;
      state.pipelineWorkingIsPriority = Boolean(task.isPriority);
      renderEpisodeFolders();
      updateEpisodeProgressLabel(getActiveEpisode());

      const seqSnapshot = state.prioritySeq;
      await processClip(task.ep, task.clip, {
        retranslateOnly: task.retranslateOnly,
        isPriority: task.isPriority,
        expectedPrioritySeq: seqSnapshot
      });

      if (
        state.pipelineEpoch === epoch &&
        task.isPriority &&
        task.priorityType === "clip" &&
        task.clip.status !== "idle"
      ) {
        if (task.clip.status === "done") {
          showToast(`✓ 片段「${task.clip.name}」重译完成（共 ${(task.clip.cues || []).length} 句）`, 3200);
        } else if (task.clip.status === "error") {
          showToast(`⚠ 片段「${task.clip.name}」重译失败：${task.clip.error || "请检查网络"}`, 4000);
        }
      }
    }
  } finally {
    if (state.pipelineEpoch === epoch) {
      state.pipelineRunning = false;
      state.pipelineWorkingEpId = "";
      state.pipelineWorkingClipId = "";
      state.pipelineWorkingIsPriority = false;
      renderEpisodeFolders();
      updateEpisodeProgressLabel(getActiveEpisode());
    }
  }
}

async function startEpisodePipeline(ep, { retranslateOnly = false, forceReset = false } = {}) {
  if (!ep || ep.clips.length === 0) return;
  if (forceReset) {
    queueEpisodeRetranslate(ep, { retranslateOnly, forceReset: true, setAnchor: true });
    return;
  }
  activateForwardTranslationFrom(ep);
}

function renderChannelBadge(channelLabel) {
  if (!el.transChannelBadge) return;
  const label = String(channelLabel || "").trim();
  if (!label) {
    el.transChannelBadge.style.display = "none";
    el.transChannelBadge.textContent = "";
    el.transChannelBadge.title = "";
    el.transChannelBadge.classList.remove("is-ok", "is-warn");
    return;
  }
  el.transChannelBadge.style.display = "inline-flex";
  if (/MyMemory|回退/i.test(label)) {
    el.transChannelBadge.className = "trans-channel-badge is-warn";
    el.transChannelBadge.textContent = /回退/.test(label)
      ? `⚠️ ${label}（AI 请求异常）`
      : "⚠️ MyMemory 备用（未连通 Google，建议开代理）";
    el.transChannelBadge.title = /回退/.test(label)
      ? "AI 精翻本次请求未成功，已自动无缝回退到免费 Google 跨句合译通道；请打开「✨ AI精翻」检查 Key 或网络"
      : "当前网络无法直连 Google 翻译，已临时切至免费备选通道，结果不写入长期缓存";
  } else if (/AI精翻|剧本/.test(label)) {
    el.transChannelBadge.className = /AI精翻/.test(label)
      ? "trans-channel-badge is-ai"
      : "trans-channel-badge is-ok";
    el.transChannelBadge.textContent = label;
    el.transChannelBadge.title = `当前字幕来源通道：${label}`;
  } else {
    el.transChannelBadge.className = "trans-channel-badge is-ok";
    el.transChannelBadge.textContent = `🟢 ${label}`;
    el.transChannelBadge.title = `当前翻译主力通道：${label}`;
  }
}

function updateEpisodeProgressLabel(ep) {
  if (!ep || state.activeEpisodeId !== ep.id) return;
  const doneCnt = ep.clips.filter((c) => c.status === "done").length;
  const errCnt = ep.clips.filter((c) => c.status === "error").length;
  const workingCnt = ep.clips.filter((c) => c.status === "working").length;
  const totalCues = ep.clips.reduce((acc, c) => acc + (c.cues ? c.cues.length : 0), 0);
  const activeCh = [...ep.clips].reverse().find((c) => c.lastChannel)?.lastChannel || "";
  renderChannelBadge(activeCh);

  if (state.pipelineWorkingIsPriority && state.pipelineWorkingEpId === ep.id) {
    el.transProgress.textContent = `⚡ 优先重译中（已暂停其他集）：已完成 ${doneCnt}/${ep.clips.length} 段`;
    return;
  }

  if (doneCnt + errCnt >= ep.clips.length && ep.clips.length > 0) {
    const chTxt = activeCh ? ` · ${activeCh}` : "";
    let baseTxt = errCnt
      ? `本集处理完成（${doneCnt}/${ep.clips.length} 成功，${errCnt} 异常）`
      : `本集已译完 (${totalCues} 句${chTxt})`;

    if (state.pipelineWorkingEpId && state.pipelineWorkingEpId !== ep.id) {
      const bgEp = state.episodeFolders.find((e) => e.id === state.pipelineWorkingEpId);
      if (bgEp) {
        const bgDone = bgEp.clips.filter((c) => c.status === "done").length;
        baseTxt += state.pipelineWorkingIsPriority
          ? ` · ⚡ 优先重译：${bgEp.name} (${bgDone}/${bgEp.clips.length})`
          : ` · ⏭ 后台顺延：${bgEp.name} (${bgDone}/${bgEp.clips.length})`;
      }
    } else if (state.pipelineAnchorEpId && !state.pipelineRunning) {
      const epIdx = state.episodeFolders.findIndex((e) => e.id === ep.id);
      const anchorIdx = state.episodeFolders.findIndex((e) => e.id === state.pipelineAnchorEpId);
      const tailFromIdx = anchorIdx >= 0 ? anchorIdx : epIdx;
      if (
        tailFromIdx >= 0 &&
        state.episodeFolders.length - tailFromIdx > 1 &&
        (el.chkAutoNextEp ? el.chkAutoNextEp.checked : true)
      ) {
        const allTailDone = state.episodeFolders
          .slice(tailFromIdx)
          .every((e) => e.clips.length > 0 && e.clips.every((c) => c.status === "done" || c.status === "error"));
        if (allTailDone) {
          baseTxt += " · ✓ 后续至末集已全译完";
        }
      }
    }

    el.transProgress.textContent = baseTxt;
    el.subPendingBadge.style.display = "none";
  } else if (doneCnt === 0 && errCnt === 0 && workingCnt === 0 && !state.pipelineRunning) {
    el.transProgress.textContent = "待命未翻译 · 点击右侧本集或「重译本集」开始翻译并顺延后续";
  } else {
    el.transProgress.textContent = `按顺序识别翻译中：已完成 ${doneCnt}/${ep.clips.length} 段`;
  }
}

async function retranslateSingleClip(ep, clip) {
  if (!ep || !clip) {
    showToast("请先播放一个视频片段");
    return;
  }
  if (clip.status === "working" || clip.promise) {
    showToast("该片段正在识别翻译中，请稍候");
    return;
  }

  const targetLang = el.selTargetLang.value || "zh-CN";
  clearCachedLines((clip.cues || []).map((c) => c.orig), targetLang);
  resetChannelHealth();
  if (clip.file) {
    void deleteClipSubtitleCache(buildClipFileFingerprint(clip.file));
  }
  clip._bypassDiskCache = true;

  clip._cachedRawCues = null;
  clip.cues = [];
  clip.status = "idle";
  clip.error = "";
  clip.lastChannel = "";
  if (getActiveClip() === clip) {
    state.lastSubKey = "";
    updateSubtitleOverlay();
  }
  if (state.activeEpisodeId === ep.id) {
    renderClipStrip();
    renderSubRail();
  }
  renderEpisodeFolders();

  state.prioritySeq++;
  state.priorityQueue = state.priorityQueue.filter(
    (item) => !(item.dramaId === state.activeDramaId && item.epId === ep.id && item.clipId === clip.id)
  );
  state.priorityQueue.unshift({
    type: "clip",
    dramaId: state.activeDramaId,
    epId: ep.id,
    clipId: clip.id,
    retranslateOnly: false
  });

  showToast(`⚡ 优先重译片段「${clip.name}」（已暂停其他翻译，完成后自动继续）...`, 3200);
  ensureTranslationScheduler();
}

/* ---------------- Bilingual Script Comparison & Missing-Line Audit ---------------- */
function getScriptStorageKey(dramaName = state.rootName) {
  return state.scriptStore.getStorageKey(dramaName);
}

function updateScriptButtonUi() {
  if (!el.btnScriptCompare) return;
  const sc = state.bilingualScript;
  const dramaTag = state.rootName ? `当前剧集：《${state.rootName}》` : "";
  if (sc && sc.totalEpisodes > 0) {
    el.btnScriptCompare.textContent = `📖 剧本(${sc.totalEpisodes}集)`;
    el.btnScriptCompare.classList.add("btn-active");
    el.btnScriptCompare.title = `${dramaTag ? `${dramaTag} · ` : ""}已绑定《${sc.title}》（${sc.totalEpisodes} 集 / ${sc.totalPairs} 句对照）— 点击查看本集对照与漏句核查`;
  } else {
    el.btnScriptCompare.textContent = "📖 双语剧本";
    el.btnScriptCompare.classList.remove("btn-active");
    el.btnScriptCompare.title =
      `${dramaTag ? `${dramaTag}（未导入剧本）· ` : ""}导入双语剧本 (.docx / .pdf / .txt) 仅绑定当前剧集，不同剧集完全独立（纯浏览器本地解析，免费可用）`;
  }
}

function loadScriptForDrama(dramaName = state.rootName) {
  state.bilingualScript = state.scriptStore.load(dramaName);
  updateScriptButtonUi();
  if (el.scriptModal && el.scriptModal.classList.contains("show")) {
    renderScriptModal();
  }
}

function saveScriptForDrama(parsedScript, dramaName = state.rootName) {
  state.scriptStore.save(dramaName, parsedScript);
  if (String(dramaName || "").trim() === String(state.rootName || "").trim()) {
    state.bilingualScript = parsedScript;
    updateScriptButtonUi();
    renderSubRail();
  }
}

function loadScriptEpOverrides() {
  try {
    const raw = localStorage.getItem(SCRIPT_OVERRIDES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        state.scriptEpOverrides = parsed;
      }
    }
  } catch {
    state.scriptEpOverrides = {};
  }
}

function saveScriptEpOverrides() {
  try {
    localStorage.setItem(SCRIPT_OVERRIDES_KEY, JSON.stringify(state.scriptEpOverrides || {}));
  } catch {
    // Ignore storage quota issues
  }
}

function getEpOverrideKey(ep, dramaName = state.rootName) {
  const dn = String(dramaName || "").trim() || "__default";
  const en = String(ep?.name || "").trim();
  return `${dn}::${en}`;
}

function setScriptEpOverride(ep, scriptEpKey, dramaName = state.rootName) {
  if (!ep) return;
  const k = getEpOverrideKey(ep, dramaName);
  if (scriptEpKey) {
    state.scriptEpOverrides[k] = String(scriptEpKey);
  } else {
    delete state.scriptEpOverrides[k];
  }
  saveScriptEpOverrides();
}

function clearScriptForCurrentDrama() {
  const keyName = String(state.rootName || "").trim() || "__default";
  state.scriptStore.clear(state.rootName);
  state.bilingualScript = null;
  const prefix = `${keyName}::`;
  let clearedAnyOverride = false;
  for (const k of Object.keys(state.scriptEpOverrides || {})) {
    if (k.startsWith(prefix)) {
      delete state.scriptEpOverrides[k];
      clearedAnyOverride = true;
    }
  }
  if (clearedAnyOverride) saveScriptEpOverrides();
  renderSubRail();
  updateScriptButtonUi();
}

function findAutoMatchedScriptEpKey(ep, sc = state.bilingualScript) {
  if (!sc || !sc.episodes) return null;
  if (ep) {
    // 1. Check episode folder/name first — only accept if that episode actually exists in script
    const fromEpName = extractEpisodeNumber(ep.name);
    if (fromEpName !== null && sc.episodes[String(fromEpName)]) {
      return String(fromEpName);
    }
    // 2. Check clip filenames inside the episode
    if (Array.isArray(ep.clips) && ep.clips.length > 0) {
      for (const c of ep.clips) {
        const fromClip = extractEpisodeNumber(c.name);
        if (fromClip !== null && sc.episodes[String(fromClip)]) {
          return String(fromClip);
        }
      }
      // 3. Check parent path segments (e.g. 剧名/第1集/成片/01.mp4) from deepest folder upward
      for (const c of ep.clips) {
        const rel = String(c.relPath || "").replace(/\\/g, "/");
        const parts = rel.split("/").filter(Boolean);
        for (let i = parts.length - 2; i >= 0; i--) {
          if (i === 0 && parts.length >= 3) continue; // skip top drama root when deeper folders exist
          const fromDir = extractEpisodeNumber(parts[i]);
          if (fromDir !== null && sc.episodes[String(fromDir)]) {
            return String(fromDir);
          }
        }
      }
      // 4. Content-based match if this episode already has transcribed cues
      const origLines = [];
      for (const c of ep.clips) {
        for (const cue of c.cues || []) {
          if (cue?.orig) origLines.push(cue.orig);
          if (origLines.length >= 10) break;
        }
        if (origLines.length >= 10) break;
      }
      if (origLines.length > 0) {
        const detected = detectScriptEpisodeByCues(origLines, sc.episodes);
        if (detected) {
          setScriptEpOverride(ep, detected.epKey);
          return detected.epKey;
        }
      }
    }
  }
  const keys = Object.keys(sc.episodes);
  if (keys.length === 1) return keys[0];
  return null;
}

function isMixedMultiEpisodeFolder(ep) {
  if (!ep || !Array.isArray(ep.clips) || ep.clips.length < 2) return false;
  const nums = new Set();
  for (const c of ep.clips) {
    const n = extractEpisodeNumber(c?.name);
    if (n !== null) {
      nums.add(n);
      if (nums.size >= 2) return true;
    }
  }
  return false;
}

function getScriptEpisodeObj(ep, clip = null) {
  const sc = state.bilingualScript;
  if (!sc || !sc.episodes) return null;
  if (ep && clip && isMixedMultiEpisodeFolder(ep)) {
    const clipEpNum = extractEpisodeNumber(clip.name);
    if (clipEpNum !== null && sc.episodes[String(clipEpNum)]) {
      return sc.episodes[String(clipEpNum)];
    }
    if (clip._scriptEpKey && sc.episodes[String(clip._scriptEpKey)]) {
      return sc.episodes[String(clip._scriptEpKey)];
    }
  }
  if (ep) {
    const overrideKey = state.scriptEpOverrides?.[getEpOverrideKey(ep)];
    if (overrideKey && sc.episodes[String(overrideKey)]) {
      return sc.episodes[String(overrideKey)];
    }
  }
  const autoKey = findAutoMatchedScriptEpKey(ep, sc);
  return autoKey ? sc.episodes[autoKey] : null;
}

function getScriptPairsForEpisode(ep, clip = null) {
  const epObj = getScriptEpisodeObj(ep, clip);
  return epObj && Array.isArray(epObj.pairs) ? epObj.pairs : [];
}

async function importBilingualScriptFile(
  file,
  { openModalIfNoEpisode = false, silentNoMatch = false, targetDramaName } = {}
) {
  if (!file) return false;
  try {
    const name = file.name || "双语剧本";
    if (/\.doc$/i.test(name)) {
      if (!silentNoMatch) {
        showToast("暂不直接支持旧版 .doc 二进制格式，请用 Word 或 WPS 另存为 .docx 后再导入", 5200);
      }
      return false;
    }

    let rawText = "";
    if (/\.docx$/i.test(name)) {
      const ab = await file.arrayBuffer();
      rawText = await extractTextFromDocxArrayBuffer(ab);
    } else if (/\.pdf$/i.test(name)) {
      showToast(`正在本地解析 PDF 剧本「${name}」，请稍候...`, 6000);
      const ab = await file.arrayBuffer();
      rawText = await extractTextFromPdfArrayBuffer(ab, (pageNum, totalPages) => {
        if (totalPages >= 8 && (pageNum === 1 || pageNum % 5 === 0 || pageNum === totalPages)) {
          showToast(`正在解析 PDF 剧本：${pageNum} / ${totalPages} 页...`, 4000);
        }
      });
    } else {
      rawText = await file.text();
    }

    const parsed = parseBilingualScriptText(rawText, name);
    if (!parsed || parsed.totalPairs === 0) {
      if (!silentNoMatch) {
        showToast(
          parsed?.monolingualHint || "未在文件中识别出中/外双语对照台词，请确认文件包含中文与外语对白",
          5200
        );
      }
      return false;
    }

    const dramaTarget = targetDramaName !== undefined ? targetDramaName : state.rootName;
    const isActiveDrama = String(dramaTarget || "").trim() === String(state.rootName || "").trim();
    saveScriptForDrama(parsed, dramaTarget);
    if (!isActiveDrama) {
      return true;
    }
    renderScriptModal();

    const fmtTip = parsed.formatLabel ? ` · 格式：${parsed.formatLabel}` : "";
    const ep = getActiveEpisode();
    const matchedPairs = ep ? getScriptPairsForEpisode(ep) : [];
    if (ep && matchedPairs.length > 0) {
      const hasDoneCues = ep.clips.some((c) => c.status === "done" && Array.isArray(c.cues) && c.cues.length > 0);
      const canRetranslateOnly = ep.clips.every((c) => c.status === "done" && Array.isArray(c.cues));
      if (hasDoneCues) {
        showToast(
          `📖 已导入《${parsed.title}》（${parsed.totalEpisodes} 集 / ${parsed.totalPairs} 句${fmtTip}），正在自动刷新「${ep.name}」字幕...`,
          4600
        );
        queueEpisodeRetranslate(ep, {
          retranslateOnly: canRetranslateOnly,
          forceReset: true,
          setAnchor: true
        });
      } else {
        showToast(
          `📖 已导入《${parsed.title}》（${parsed.totalEpisodes} 集 / ${parsed.totalPairs} 句${fmtTip}），已匹配「${ep.name}」（${matchedPairs.length} 句），翻译时将自动套用剧本原句`,
          4800
        );
      }
    } else {
      showToast(`📖 已导入《${parsed.title}》（共 ${parsed.totalEpisodes} 集 / ${parsed.totalPairs} 句${fmtTip}）`, 4500);
      if (openModalIfNoEpisode && !ep) {
        openScriptModal();
      }
    }
    return true;
  } catch (err) {
    if (!silentNoMatch) {
      showToast(`剧本解析失败：${err?.message || err}`, 5000);
    }
    return false;
  }
}

function renderScriptModal() {
  if (!el.scriptModal || !el.scriptModalList || !el.scriptModalSummary) return;
  const sc = state.bilingualScript;
  const ep = getActiveEpisode();
  const dramaBadge = state.rootName ? `当前剧集：<b>《${escapeHtml(state.rootName)}》</b><br />` : "";

  if (!sc || sc.totalEpisodes === 0) {
    el.scriptModalSummary.innerHTML =
      `${dramaBadge}支持导入 <code>.docx</code>、<code>.pdf</code>、<code>.txt</code> 或 <code>.md</code> 中西/中英双语剧本（纯本地解析，不上传；每部剧的剧本完全独立保存）。<br />导入后：视频台词与本集剧本高度吻合时<b>直接采用剧本原版中文</b>（零机翻味）；若 AI 视频念错/乱编，会<b>如实翻译并标黄提醒「⚠️ 偏离」</b>，并列出本集疑似漏念的台词。`;
    if (el.scriptBindBar) el.scriptBindBar.style.display = "none";
    el.btnApplyScriptToEp.style.display = "none";
    el.btnClearScript.style.display = "none";
    el.scriptModalList.innerHTML =
      `<div style="color:var(--muted); text-align:center; padding:18px 8px; font-size:12.5px;">${state.rootName ? `「${escapeHtml(state.rootName)}」尚未导入双语剧本` : "尚未导入双语剧本"}（也可直接把 .docx / .pdf / .txt 双语剧本拖进网页窗口，或随视频文件夹一起拖入）</div>`;
    return;
  }

  el.btnClearScript.style.display = "inline-flex";
  const activeClip = getActiveClip();
  const mixedMode = isMixedMultiEpisodeFolder(ep);
  const epScript = getScriptEpisodeObj(ep, activeClip);
  el.btnApplyScriptToEp.style.display = ep && epScript ? "inline-flex" : "none";

  if (!ep) {
    if (el.scriptBindBar) el.scriptBindBar.style.display = "none";
    const fmtLine = sc.formatLabel ? `<br />自动识别格式：<b>${escapeHtml(sc.formatLabel)}</b>` : "";
    el.scriptModalSummary.innerHTML = `${dramaBadge}已载入 <b>《${escapeHtml(sc.title)}》</b>（共 <b>${sc.totalEpisodes} 集</b> · ${sc.totalPairs} 句双语对照）。${fmtLine}<br />请先在右侧点击任意一集开始审片，这里会自动展示当前集的剧本逐句核查。`;
    el.scriptModalList.innerHTML = "";
    return;
  }

  if (el.scriptBindBar && el.selScriptEpOverride) {
    const sortedKeys = Object.keys(sc.episodes).sort((a, b) => Number(a) - Number(b));
    const currentOverride = state.scriptEpOverrides?.[getEpOverrideKey(ep)] || "";
    const autoKey = currentOverride ? findAutoMatchedScriptEpKey(ep, sc) : epScript ? String(epScript.epNum) : null;
    el.selScriptEpOverride.innerHTML = "";
    const autoOpt = document.createElement("option");
    autoOpt.value = "";
    autoOpt.textContent = `自动识别${autoKey && sc.episodes[autoKey] ? `（第${autoKey}集）` : "（未匹配）"}`;
    el.selScriptEpOverride.appendChild(autoOpt);
    for (const k of sortedKeys) {
      const item = sc.episodes[k];
      const opt = document.createElement("option");
      opt.value = k;
      const cnt = Array.isArray(item.pairs) ? item.pairs.length : 0;
      opt.textContent = `${item.title || `第${k}集`}（${cnt}句）`;
      el.selScriptEpOverride.appendChild(opt);
    }
    el.selScriptEpOverride.value = currentOverride && sc.episodes[currentOverride] ? currentOverride : "";
    el.scriptBindBar.style.display = "flex";
  }

  if (!epScript) {
    const epNum = extractEpisodeNumber(ep.name);
    const fmtTag = sc.formatLabel ? ` · 格式：<b>${escapeHtml(sc.formatLabel)}</b>` : "";
    el.scriptModalSummary.innerHTML = `已载入 <b>《${escapeHtml(sc.title)}》</b>（共 ${sc.totalEpisodes} 集${fmtTag}），但未找到与当前集「${escapeHtml(
      ep.name
    )}」${epNum !== null ? `（识别为第 ${epNum} 集）` : "（未从命名中识别到集号）"}匹配的剧本分集。<br /><b>可直接从下方「对应剧本分集」下拉框手动指定，或点「🔢 按分集顺序一键映射」批量绑定。</b>`;
    el.scriptModalList.innerHTML = "";
    return;
  }

  const matchedPairIds = new Set();
  const matchedTurnIds = new Set();
  const targetEpKey = String(epScript.epNum);
  const relevantClips = mixedMode
    ? (ep.clips || []).filter((c) => {
        if (c?._scriptEpKey) return String(c._scriptEpKey) === targetEpKey;
        const n = extractEpisodeNumber(c?.name);
        return n !== null && String(n) === targetEpKey;
      })
    : ep.clips || [];
  for (const clip of relevantClips) {
    for (const cue of clip.cues || []) {
      const sm = cue.scriptMatch;
      if (sm && (sm.status === "matched" || sm.status === "partial")) {
        if (sm.scriptId) matchedPairIds.add(sm.scriptId);
        if (Array.isArray(sm.scriptIds)) sm.scriptIds.forEach((id) => matchedPairIds.add(id));
        if (sm.turnId) matchedTurnIds.add(sm.turnId);
      }
    }
  }

  const pairs = epScript.pairs || [];
  let hitCount = 0;
  for (const p of pairs) {
    if (matchedPairIds.has(p.id)) hitCount++;
  }
  const missCount = Math.max(0, pairs.length - hitCount);
  const epDoneClips = relevantClips.filter((c) => c.status === "done").length;

  const fmtTag = sc.formatLabel ? ` · 格式：<b>${escapeHtml(sc.formatLabel)}</b>` : "";
  const mixedTip = mixedMode
    ? `<br /><span style="color:var(--amber-text);">💡 检测到当前文件夹内包含多集视频，已自动改为<b>逐段按集号各自匹配剧本</b>；重新拖入/导入该文件夹即可自动拆成独立分集！</span>`
    : "";
  el.scriptModalSummary.innerHTML = `已载入 <b>《${escapeHtml(sc.title)}》</b>（${sc.totalEpisodes} 集${fmtTag}）· 当前分集「${escapeHtml(
    ep.name
  )}」对应剧本：<b>${escapeHtml(epScript.title)}</b>（已识别 ${epDoneClips}/${relevantClips.length} 段 · 已念到 <b style="color:var(--green-text);">${hitCount}/${pairs.length}</b> 句${
    epDoneClips > 0 && missCount > 0 ? ` · <b style="color:var(--amber-text);">待核查/未念到 ${missCount} 句</b>` : ""
  }）${mixedTip}`;

  el.scriptModalList.innerHTML = "";
  pairs.forEach((p, idx) => {
    const hit = matchedPairIds.has(p.id);
    const row = document.createElement("div");
    row.className = "script-row " + (hit ? "is-hit" : epDoneClips > 0 ? "is-miss" : "");
    const statusHtml = hit
      ? '<span class="sub-script-tag is-matched">✓ 已念到</span>'
      : epDoneClips > 0
      ? '<span class="sub-script-tag is-deviated">⚠️ 未念到 / 疑似漏句</span>'
      : '<span class="sub-script-tag">待核查</span>';
    row.innerHTML = `
      <div class="script-row-head">
        <span>#${idx + 1}${p.speaker ? ` · <b>${escapeHtml(p.speaker)}</b>` : ""}</span>
        ${statusHtml}
      </div>
      <div class="script-row-zh">${escapeHtml(p.zh)}</div>
      <div class="script-row-orig">${escapeHtml(p.orig)}</div>
    `;
    el.scriptModalList.appendChild(row);
  });
}

function openScriptModal() {
  if (!el.scriptModal) return;
  renderScriptModal();
  el.scriptModal.classList.add("show");
}

/* ---------------- Loading Multiple Dramas & Workspace Switching ---------------- */
function renderDramaBar() {
  if (!el.dramaBar) return;
  if (!state.dramas || state.dramas.length === 0) {
    el.dramaBar.classList.remove("show");
    el.dramaBar.innerHTML = "";
    el.folderPill.textContent = "未载入剧集";
    el.folderPill.title = "";
    return;
  }

  el.dramaBar.classList.add("show");
  el.dramaBar.innerHTML = `<span class="drama-bar-label">已载入剧集 (${state.dramas.length})：</span>`;

  state.dramas.forEach((d) => {
    const chip = document.createElement("div");
    chip.className = "drama-chip" + (d.id === state.activeDramaId ? " active" : "");
    const eps = d.id === state.activeDramaId ? state.episodeFolders : d.episodeFolders;
    const approvedCnt = eps.filter((e) => e.status === "approved").length;
    const jyCnt = Object.keys(d.id === state.activeDramaId ? state.jyImportedEps : d.jyImportedEps || {}).length;
    const metaParts = [`${approvedCnt}/${eps.length}集`];
    if (jyCnt > 0) metaParts.push(`🎬${jyCnt}`);

    chip.innerHTML = `
      <span>🎞️ ${escapeHtml(d.name)}</span>
      <span class="drama-chip-meta">${metaParts.join(" · ")}</span>
      <button type="button" class="drama-chip-close" title="从当前工作台关闭这部剧（历史记录仍会保留）">✕</button>
    `;
    chip.addEventListener("click", (e) => {
      if (e.target.closest(".drama-chip-close")) return;
      switchToDrama(d.id);
    });
    chip.querySelector(".drama-chip-close").addEventListener("click", (e) => {
      e.stopPropagation();
      closeDramaFromWorkspace(d.id);
    });
    el.dramaBar.appendChild(chip);
  });

  const tools = document.createElement("div");
  tools.className = "drama-bar-tools";
  const syncBtn = document.createElement("button");
  syncBtn.type = "button";
  syncBtn.className = "btn btn-xs";
  syncBtn.textContent = "🔄 刷新新视频";
  syncBtn.title = "增量扫描当前剧集文件夹，自动关联新放入的分集或片段";
  syncBtn.onclick = () => syncDramaFromDirectoryHandle(getActiveDrama(), { silent: false, interactive: true });
  tools.appendChild(syncBtn);

  const addMore = document.createElement("button");
  addMore.type = "button";
  addMore.className = "btn btn-xs";
  addMore.textContent = "+ 再加一部剧";
  addMore.onclick = pickRootFolder;
  tools.appendChild(addMore);
  el.dramaBar.appendChild(tools);

  const cur = getActiveDrama();
  if (cur) {
    el.folderPill.textContent = `${cur.name} (${state.episodeFolders.length}集)`;
    el.folderPill.title = `当前剧集：${cur.name}（共载入 ${state.dramas.length} 部剧）`;
  }
}

function resetStageToEmpty() {
  state.pipelineEpoch++;
  state.prioritySeq++;
  state.pipelineRunning = false;
  state.pipelineAnchorEpId = "";
  state.pipelineWorkingEpId = "";
  state.pipelineWorkingClipId = "";
  state.pipelineWorkingIsPriority = false;
  state.priorityQueue = [];
  try {
    el.player.pause();
    el.player.removeAttribute("src");
    el.player.load();
  } catch {
    // Ignore
  }
  state.activeDramaId = "";
  state.rootName = "";
  state.episodeFolders = [];
  state.notes = [];
  state.redos = [];
  state.jyImportedEps = {};
  state.activeEpisodeId = "";
  state.activeClipIndex = -1;
  state.blobUrls = new Map();
  state.healthReport = null;
  state.healthIgnoredEps = new Set();
  loadScriptForDrama("");
  if (el.emptyTitle) el.emptyTitle.textContent = DEFAULT_EMPTY_TITLE;
  if (el.emptyDesc) el.emptyDesc.innerHTML = DEFAULT_EMPTY_DESC;
  el.emptyStage.style.display = "flex";
  el.subPendingBadge.style.display = "none";
  el.subBox.style.display = "none";
  el.transProgress.textContent = "就绪";
  renderDramaBar();
  renderEpisodeFolders();
  renderClipStrip();
  renderSubRail();
  renderNotes();
  renderRedos();
  renderCurrentEpisodeHealthCard();
  updateTimelineStrip();
  updateHistoryUI();
}

function closeDramaFromWorkspace(dramaId) {
  const idx = state.dramas.findIndex((d) => d.id === dramaId);
  if (idx < 0) return;
  const target = state.dramas[idx];
  saveDramaToHistory(target);
  if (target.blobUrls) {
    target.blobUrls.forEach((u) => URL.revokeObjectURL(u));
    target.blobUrls.clear();
  }
  state.dramas.splice(idx, 1);

  if (state.dramas.length === 0) {
    resetStageToEmpty();
    showToast(`已关闭「${target.name}」，审片记录已自动保留在历史记录中`);
    return;
  }

  if (state.activeDramaId === dramaId) {
    const nextDrama = state.dramas[Math.min(idx, state.dramas.length - 1)];
    state.activeDramaId = "";
    switchToDrama(nextDrama.id);
  } else {
    renderDramaBar();
  }
}

async function switchToDrama(dramaId, targetEpisodeName = "", { autoTranslate = false } = {}) {
  const next = state.dramas.find((d) => d.id === dramaId);
  if (!next) return;

  if (state.activeDramaId && state.activeDramaId !== dramaId) {
    syncActiveDramaToStore();
    saveDramaToHistory();
  }

  state.pipelineEpoch++;
  state.prioritySeq++;
  state.pipelineRunning = false;
  state.pipelineAnchorEpId = "";
  state.pipelineWorkingEpId = "";
  state.pipelineWorkingClipId = "";
  state.pipelineWorkingIsPriority = false;
  state.priorityQueue = [];
  try {
    el.player.pause();
  } catch {
    // Ignore
  }

  state.activeDramaId = next.id;
  state.rootName = next.name;
  state.episodeFolders = next.episodeFolders;
  state.notes = next.notes;
  state.redos = next.redos;
  state.jyImportedEps = next.jyImportedEps || {};
  state.activeEpisodeId = next.activeEpisodeId || "";
  state.activeClipIndex = typeof next.activeClipIndex === "number" ? next.activeClipIndex : -1;
  state.blobUrls = next.blobUrls;
  const savedHealth = state.healthByDrama.get(next.name);
  state.healthReport = savedHealth?.report || null;
  state.healthIgnoredEps = savedHealth?.ignoredEps || new Set();
  loadScriptForDrama(next.name);
  await hydrateDramaSubtitleCache(state.episodeFolders);

  renderDramaBar();
  renderEpisodeFolders();
  renderNotes();
  renderRedos();
  renderCurrentEpisodeHealthCard();
  renderClipStrip();
  renderSubRail();
  updateTimelineStrip();

  let epToPlay = null;
  if (targetEpisodeName) {
    epToPlay = state.episodeFolders.find((e) => e.name === targetEpisodeName) || null;
  }
  if (!epToPlay && state.activeEpisodeId) {
    epToPlay = state.episodeFolders.find((e) => e.id === state.activeEpisodeId) || null;
  }
  if (!epToPlay && state.episodeFolders.length === 1) {
    epToPlay = state.episodeFolders[0];
  }

  if (epToPlay) {
    const clipIdx =
      epToPlay.id === state.activeEpisodeId && state.activeClipIndex >= 0 ? state.activeClipIndex : 0;
    await loadAndPlayEpisode(epToPlay, clipIdx, 0, {
      autoPlay: autoTranslate,
      autoTranslate
    });
  } else {
    try {
      el.player.removeAttribute("src");
      el.player.load();
    } catch {
      // Ignore
    }
    el.subPendingBadge.style.display = "none";
    el.subBox.style.display = "none";
    if (el.emptyTitle) {
      el.emptyTitle.textContent = `已载入「${next.name}」（共 ${next.episodeFolders.length} 集）`;
    }
    if (el.emptyDesc) {
      el.emptyDesc.innerHTML =
        "请点击右侧任意一集（例如第 16 集）开始播放与识别：系统会优先翻译该集并自动顺延翻译后续集数至最后一集，<b>不会自动从第 1 集开始</b>。";
    }
    el.transProgress.textContent = "待命 · 请点击右侧任意一集开始识别翻译";
    el.emptyStage.style.display = "flex";
  }
}

async function addOrUpdateDramas(
  dramaBatches,
  { autoPlayFirst = false, preferredEpisodeName = "", autoTranslateFirst = false } = {}
) {
  if (!dramaBatches || dramaBatches.length === 0) {
    showToast("未检测到支持的视频文件（支持 mp4 / mov / mkv / webm / m4v）");
    return;
  }

  let firstTargetId = "";
  let newlyAddedNames = [];

  for (const batch of dramaBatches) {
    const dramaName = batch.name || "默认剧集";
    const saved = getSavedDramaRecord(dramaName);
    const episodes = (batch.episodes || []).map((ep) => ({
      ...ep,
      status: (saved.statuses && saved.statuses[ep.name]) || "unreviewed",
      removedClips: []
    }));
    if (episodes.length === 0) continue;

    if (batch.dirHandle) {
      await saveDramaDirHandle(dramaName, batch.dirHandle);
    }

    const existing = state.dramas.find((d) => d.name === dramaName);
    if (existing) {
      if (existing.blobUrls) {
        existing.blobUrls.forEach((u) => URL.revokeObjectURL(u));
        existing.blobUrls.clear();
      }
      existing.episodeFolders = episodes;
      existing.notes = Array.isArray(saved.notes) ? saved.notes : existing.notes || [];
      existing.redos = Array.isArray(saved.redos) ? saved.redos : existing.redos || [];
      existing.jyImportedEps = saved.jyImportedEps || existing.jyImportedEps || {};
      existing.dirHandle = batch.dirHandle || existing.dirHandle || null;
      existing.hasDirHandle = Boolean(existing.dirHandle || existing.hasDirHandle);
      existing.activeEpisodeId = episodes.length === 1 ? episodes[0]?.id || "" : "";
      existing.activeClipIndex = episodes.length === 1 ? 0 : -1;
      if (existing.id === state.activeDramaId) {
        state.episodeFolders = existing.episodeFolders;
        state.notes = existing.notes;
        state.redos = existing.redos;
        state.jyImportedEps = existing.jyImportedEps;
      }
      saveDramaToHistory(existing);
      if (!firstTargetId) firstTargetId = existing.id;
    } else {
      const dramaObj = {
        id: `drama::${dramaName}::${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: dramaName,
        episodeFolders: episodes,
        notes: Array.isArray(saved.notes) ? saved.notes : [],
        redos: Array.isArray(saved.redos) ? saved.redos : [],
        jyImportedEps: saved.jyImportedEps || {},
        activeEpisodeId: "",
        activeClipIndex: -1,
        blobUrls: new Map(),
        dirHandle: batch.dirHandle || null,
        hasDirHandle: Boolean(batch.dirHandle),
        lastSyncAt: Date.now(),
        syncInFlight: false
      };
      state.dramas.push(dramaObj);
      saveDramaToHistory(dramaObj);
      newlyAddedNames.push(dramaName);
      if (!firstTargetId) firstTargetId = dramaObj.id;
    }
  }

  if (!firstTargetId) {
    showToast("未检测到支持的视频文件");
    return;
  }

  renderDramaBar();
  updateHistoryUI();

  if (autoPlayFirst || !state.activeDramaId || dramaBatches.length === 1) {
    await switchToDrama(firstTargetId, preferredEpisodeName, { autoTranslate: autoTranslateFirst });
  }

  if (dramaBatches.length > 1) {
    showToast(
      `已一次载入 ${dramaBatches.length} 部剧（${dramaBatches.map((d) => d.name).join("、")}），顶部可随时切换！`,
      4500
    );
  } else if (newlyAddedNames.length > 0 && state.dramas.length > 1) {
    showToast(`已新增剧集「${newlyAddedNames[0]}」（当前共 ${state.dramas.length} 部剧可切换）`, 3600);
  }
}

async function syncDramaFromDirectoryHandle(
  drama = getActiveDrama(),
  { silent = true, interactive = false } = {}
) {
  if (!drama || drama.syncInFlight) return;
  const now = Date.now();
  if (silent && now - (drama.lastSyncAt || 0) < 2500) return;

  let dirHandle = drama.dirHandle || (await loadDramaDirHandle(drama.name));
  if (!dirHandle) {
    if (silent) return;
    if (interactive && typeof window.showDirectoryPicker === "function") {
      try {
        showToast(`请选择「${drama.name}」的本地文件夹一次，之后即可自动检测新视频`, 3500);
        const picked = await window.showDirectoryPicker({ mode: "read" });
        dirHandle = picked;
        drama.dirHandle = picked;
        drama.hasDirHandle = true;
        await saveDramaDirHandle(drama.name, picked);
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    if (!dirHandle) {
      showToast("请用 Chrome / Edge 点击「+ 导入剧集文件夹」打开后，才能自动扫描新增视频", 3800);
      return;
    }
  }

  const permitted = await ensureReadPermission(dirHandle, interactive);
  if (!permitted) {
    if (!silent) showToast("需要本地文件夹读取权限才能扫描新视频");
    return;
  }
  drama.dirHandle = dirHandle;
  drama.hasDirHandle = true;
  drama.syncInFlight = true;
  drama.lastSyncAt = Date.now();

  if (!silent && el.btnSyncDramaFolder) {
    el.btnSyncDramaFolder.disabled = true;
    el.btnSyncDramaFolder.textContent = "扫描中...";
  }

  try {
    const batches = await parseDirectoryHandleMulti(dirHandle);
    const batch = batches.find((b) => b.name === drama.name) || batches[0];
    if (!batch || !Array.isArray(batch.episodes)) {
      if (!silent) showToast(`「${drama.name}」文件夹内未发现新视频`);
      return;
    }

    if (drama.id === state.activeDramaId) syncActiveDramaToStore();
    const eps = drama.episodeFolders || [];
    const existingEpMap = new Map(eps.map((e) => [e.name, e]));
    const saved = getSavedDramaRecord(drama.name);

    const addedEpisodes = [];
    const addedClips = [];
    let updatedSubs = 0;

    for (const scannedEp of batch.episodes) {
      const existingEp = existingEpMap.get(scannedEp.name);
      if (!existingEp) {
        const newEp = {
          ...scannedEp,
          status: (saved.statuses && saved.statuses[scannedEp.name]) || "unreviewed",
          removedClips: []
        };
        eps.push(newEp);
        existingEpMap.set(newEp.name, newEp);
        addedEpisodes.push(newEp.name);
      } else {
        const knownNames = new Set([
          ...(existingEp.clips || []).map((c) => c.name),
          ...((existingEp.removedClips || []).map((r) => r.clip?.name).filter(Boolean))
        ]);
        const clipByName = new Map((existingEp.clips || []).map((c) => [c.name, c]));

        for (const sc of scannedEp.clips || []) {
          const exClip = clipByName.get(sc.name);
          if (exClip) {
            if (!exClip.subFile && sc.subFile) {
              exClip.subFile = sc.subFile;
              updatedSubs++;
            }
          } else if (!knownNames.has(sc.name)) {
            existingEp.clips.push(sc);
            knownNames.add(sc.name);
            addedClips.push({ epId: existingEp.id, epName: existingEp.name, clipName: sc.name });
          }
        }
      }
    }

    if (addedEpisodes.length > 0) {
      eps.sort((a, b) => naturalCompare(a.name, b.name));
    }

    if (addedEpisodes.length > 0 || addedClips.length > 0 || updatedSubs > 0) {
      saveDramaToHistory(drama);
      if (drama.id === state.activeDramaId) {
        state.episodeFolders = eps;
        renderDramaBar();
        renderEpisodeFolders();
        renderClipStrip();
        renderSubRail();
        updateTimelineStrip();
        if (el.jianyingModal && el.jianyingModal.classList.contains("show")) {
          renderJyDramaOptions();
          renderJyEpChecklist();
        }
        const activeEp = getActiveEpisode();
        if (activeEp && addedClips.some((c) => c.epId === activeEp.id)) {
          hydrateEpisodeDurations(activeEp);
          if (!state.pipelineRunning) {
            startEpisodePipeline(activeEp);
          }
        }
      } else {
        renderDramaBar();
      }

      const parts = [];
      if (addedEpisodes.length > 0) parts.push(`${addedEpisodes.length} 个新分集`);
      if (addedClips.length > 0) parts.push(`${addedClips.length} 个新片段`);
      if (updatedSubs > 0) parts.push(`${updatedSubs} 个外挂字幕`);
      showToast(`🔄 检测到「${drama.name}」新增 ${parts.join("、")}，已自动关联（保留原字幕）！`, 4200);
    } else if (!silent) {
      showToast(`✓ 已扫描「${drama.name}」，暂无新增视频`);
    }
  } catch (err) {
    if (!silent) {
      showToast(`扫描失败：${err?.message || err}`, 3600);
    }
  } finally {
    drama.syncInFlight = false;
    if (!silent && el.btnSyncDramaFolder) {
      el.btnSyncDramaFolder.disabled = false;
      el.btnSyncDramaFolder.textContent = "🔄 刷新新视频";
    }
  }
}

async function pickRootFolder() {
  if (typeof window.showDirectoryPicker === "function") {
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: "read" });
      const dramas = await parseDirectoryHandleMulti(dirHandle);
      const isSingleEp = dramas.length === 1 && dramas[0].episodes.length === 1;
      await addOrUpdateDramas(dramas, { autoPlayFirst: isSingleEp, autoTranslateFirst: isSingleEp });
      for (const d of dramas) {
        if (d?.scriptFile) {
          await importBilingualScriptFile(d.scriptFile, {
            silentNoMatch: true,
            targetDramaName: d.name
          });
        }
      }
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }
  }
  el.inputRootFolder.value = "";
  el.inputRootFolder.click();
}

/* ---------------- History Modal & One-Click Resume ---------------- */
function openHistoryModal() {
  renderHistoryModal(getSortedHistoryList());
  el.historyModal.classList.add("show");
}

function renderHistoryModal(items = getSortedHistoryList()) {
  el.historyList.innerHTML = "";
  if (!items || items.length === 0) {
    el.historyList.innerHTML = `<div style="color:var(--muted); padding:26px 10px; text-align:center; line-height:1.6;">暂无历史审片记录<br />导入剧集并开始审核后，所有进度会自动保留在这里。</div>`;
    return;
  }

  items.forEach((rec) => {
    const isLoaded = state.dramas.some((d) => d.name === rec.name);
    const isCurrent = state.rootName === rec.name;
    const jyCnt = Object.keys(rec.jyImportedEps || {}).length;
    const card = document.createElement("div");
    card.className = "history-card" + (isCurrent ? " current" : "");
    card.innerHTML = `
      <div class="history-head">
        <span class="history-title">🎞️ ${escapeHtml(rec.name)} ${
      isCurrent ? '<span class="ep-jy-tag">当前审片中</span>' : isLoaded ? '<span class="ep-count-pill">已载入后台</span>' : ""
    }</span>
        <span class="history-time">最近更新：${formatHistoryTime(rec.updatedAt)}</span>
      </div>
      <div class="history-stats">
        <span>共 <b>${rec.totalEpisodes || 0}</b> 集</span>
        <span>· 通过 <b style="color:var(--green-text);">${rec.approvedCount || 0}</b></span>
        <span>· 需改 <b style="color:var(--amber-text);">${rec.needsFixCount || 0}</b></span>
        <span>· 💬批注 <b>${rec.noteCount || 0}</b></span>
        <span>· 🔁待重做 <b>${rec.redoPendingCount || 0}</b></span>
        <span>· 🎬已导剪映 <b style="color:var(--green-text);">${jyCnt}</b></span>
        ${rec.lastEpisodeName ? `<span>· 上次看到：<b>${escapeHtml(rec.lastEpisodeName)}</b></span>` : ""}
      </div>
      <div class="history-actions">
        <button type="button" class="btn btn-primary btn-xs btn-resume">${isLoaded ? "▶ 切换到这部剧" : "▶ 续审"}</button>
        <button type="button" class="btn btn-xs btn-rebind" title="重新关联或更换本地视频文件夹">${rec.hasDirHandle ? "📁 重选文件夹" : "📁 关联文件夹"}</button>
        <button type="button" class="btn btn-xs btn-copy-hnotes">复制批注</button>
        <button type="button" class="btn btn-red btn-xs btn-del-hist" style="margin-left:auto;">删除记录</button>
      </div>
    `;

    card.querySelector(".btn-resume").onclick = () => resumeDramaFromHistory(rec.name, false);
    card.querySelector(".btn-rebind").onclick = () => resumeDramaFromHistory(rec.name, true);
    card.querySelector(".btn-copy-hnotes").onclick = () => {
      const notes = rec.notes || [];
      if (notes.length === 0 && (!rec.redos || rec.redos.length === 0)) {
        showToast(`「${rec.name}」暂无批注或重做记录`);
        return;
      }
      const lines = [`【历史审片记录】剧目：${rec.name}`];
      notes.forEach((n) => {
        lines.push(`- ${n.episodeName} (${n.clipFileName || ""}) ${formatMs(n.timeMs)} ${n.tags ? `[${n.tags}] ` : ""}${n.comment || ""}`);
      });
      (rec.redos || []).filter((r) => !r.done).forEach((r) => {
        lines.push(`- [重做] ${r.episodeName} (${r.clipFileName}) ${r.reason || ""}`);
      });
      copyTextToClipboard(lines.join("\n"), `已复制「${rec.name}」的审片记录！`);
    };
    card.querySelector(".btn-del-hist").onclick = async () => {
      const hist = loadHistoryMap();
      delete hist[rec.name];
      saveHistoryMap(hist);
      try {
        localStorage.removeItem(REVIEW_KEY_PREFIX + rec.name);
      } catch {
        // Ignore
      }
      await deleteDramaDirHandle(rec.name);
      updateHistoryUI();
      showToast(`已删除「${rec.name}」的历史记录`);
    };

    el.historyList.appendChild(card);
  });
}

async function resumeDramaFromHistory(dramaName, forcePick = false) {
  const existing = state.dramas.find((d) => d.name === dramaName);
  const rec = getSavedDramaRecord(dramaName);
  const targetEp = rec.lastEpisodeName || "";

  if (existing && !forcePick) {
    el.historyModal.classList.remove("show");
    await switchToDrama(existing.id, targetEp);
    showToast(`已切换到「${dramaName}」`);
    return;
  }

  if (typeof window.showDirectoryPicker === "function") {
    let handle = forcePick ? null : await loadDramaDirHandle(dramaName);
    if (handle) {
      const granted = await ensureReadPermission(handle, true);
      if (!granted) handle = null;
    }
    if (!handle) {
      try {
        showToast(`请选择「${dramaName}」的本地文件夹以恢复视频画面`, 3500);
        handle = await window.showDirectoryPicker({ mode: "read" });
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    if (handle) {
      const dramas = await parseDirectoryHandleMulti(handle);
      const matched = dramas.find((d) => d.name === dramaName) || dramas[0];
      if (matched) {
        if (matched.name !== dramaName && dramas.length === 1) {
          // Allow matching a renamed folder back to the same history entry if user intentionally bound it
          await saveDramaDirHandle(dramaName, handle);
        } else {
          await saveDramaDirHandle(matched.name, handle);
        }
        el.historyModal.classList.remove("show");
        await addOrUpdateDramas([matched], {
          autoPlayFirst: false,
          preferredEpisodeName: targetEp,
          autoTranslateFirst: false
        });
        return;
      }
      showToast("所选文件夹内未检测到视频文件");
      return;
    }
  }

  // Fallback for browsers without showDirectoryPicker
  state.pendingHistoryResumeName = dramaName;
  el.inputRootFolder.value = "";
  el.inputRootFolder.click();
}

/* ---------------- Playback & Stage ---------------- */
function updateTimelineStrip() {
  const ep = getActiveEpisode();
  if (!ep || state.activeClipIndex < 0) {
    el.epTimelineInfo.textContent = "未播放分集";
    if (!state.capturedLocked) updateComposerTimeUi();
    return;
  }
  const curMs = Math.floor((el.player.currentTime || 0) * 1000);
  const mergedCur = getClipOffsetMs(ep, state.activeClipIndex) + curMs;
  const totalMs = getEpisodeTotalMs(ep);
  el.epTimelineInfo.textContent = `${ep.name} · 第 ${state.activeClipIndex + 1}/${ep.clips.length} 段 · 整集 ${formatMs(
    mergedCur
  )} / ${formatMs(totalMs)}`;
  if (!state.capturedLocked) updateComposerTimeUi();
}

async function loadAndPlayEpisode(ep, startClipIdx = 0, startSeekSec = 0, { autoPlay = true, autoTranslate = true } = {}) {
  if (!ep || ep.clips.length === 0) return;

  state.activeEpisodeId = ep.id;
  state.activeClipIndex = Math.max(0, Math.min(ep.clips.length - 1, startClipIdx || 0));

  el.emptyStage.style.display = "none";
  renderDramaBar();
  renderEpisodeFolders();
  renderClipStrip();
  renderSubRail();
  renderCurrentEpisodeHealthCard();
  if (state.notesOnlyCurrent) renderNotes();
  if (state.redosOnlyCurrent) renderRedos();
  saveDramaToHistory();

  await playClipAtIndex(state.activeClipIndex, startSeekSec, { autoPlay });
  hydrateEpisodeDurations(ep);
  updateEpisodeProgressLabel(ep);

  if (autoTranslate) {
    activateForwardTranslationFrom(ep);
  }
}

async function playClipAtIndex(clipIdx, seekSec = 0, { autoPlay = true } = {}) {
  const ep = getActiveEpisode();
  if (!ep || clipIdx < 0 || clipIdx >= ep.clips.length) return;

  state.activeClipIndex = clipIdx;
  const clip = ep.clips[clipIdx];

  if (state.pendingMetaHandler) {
    el.player.removeEventListener("loadedmetadata", state.pendingMetaHandler);
    state.pendingMetaHandler = null;
  }

  if (!state.blobUrls.has(clip.id)) {
    state.blobUrls.set(clip.id, URL.createObjectURL(clip.file));
  }
  const srcUrl = state.blobUrls.get(clip.id);

  toggleLoop3s(true);
  el.player.src = srcUrl;
  el.player.load();
  state.lastSubKey = "";
  updateSubtitleOverlay();
  renderClipStrip();
  updateRedoTargetHint();
  if (state.subRailScope === "clip" || (state.subRailScriptFollow !== false && getScriptEpisodeObj(ep))) {
    renderSubRail();
  } else {
    syncSubRailActiveHighlight(Math.floor((seekSec || 0) * 1000));
  }
  updateTimelineStrip();

  const onMeta = () => {
    state.pendingMetaHandler = null;
    if (Number.isFinite(el.player.duration) && el.player.duration > 0) {
      clip.duration = el.player.duration;
      clip.videoDurationConfirmed = true;
      renderClipStrip();
      updateTimelineStrip();
    }
    const maxDur = Number.isFinite(el.player.duration) && el.player.duration > 0 ? el.player.duration : Infinity;
    const clampedSec = Math.max(0, Math.min(Number(seekSec) || 0, Math.max(0, maxDur - 0.05)));
    if (Number.isFinite(clampedSec)) {
      el.player.currentTime = clampedSec;
    }
    updateSubtitleOverlay();
    updateTimelineStrip();
    syncSubRailActiveHighlight(Math.floor(clampedSec * 1000));
    if (autoPlay) el.player.play().catch(() => {});
  };
  state.pendingMetaHandler = onMeta;
  el.player.addEventListener("loadedmetadata", onMeta, { once: true });
}

async function seekToEpisodeClipTime(ep, clipIdx, targetSec, { autoPlay = true } = {}) {
  if (!ep || !ep.clips || ep.clips.length === 0) return;
  const safeClipIdx = Math.max(0, Math.min(ep.clips.length - 1, clipIdx || 0));
  const safeTargetSec = Math.max(0, Number(targetSec) || 0);

  if (state.activeEpisodeId === ep.id && state.activeClipIndex === safeClipIdx && el.player.src) {
    const applyImmediateSeek = () => {
      const maxDur = Number.isFinite(el.player.duration) && el.player.duration > 0 ? el.player.duration : Infinity;
      const clampedSec = Math.max(0, Math.min(safeTargetSec, Math.max(0, maxDur - 0.05)));
      el.player.currentTime = clampedSec;
      updateSubtitleOverlay();
      updateTimelineStrip();
      syncSubRailActiveHighlight(Math.floor(clampedSec * 1000));
      if (autoPlay) el.player.play().catch(() => {});
    };

    if (el.player.readyState >= 1) {
      applyImmediateSeek();
    } else {
      if (state.pendingMetaHandler) {
        el.player.removeEventListener("loadedmetadata", state.pendingMetaHandler);
        state.pendingMetaHandler = null;
      }
      const onMeta = () => {
        state.pendingMetaHandler = null;
        applyImmediateSeek();
      };
      state.pendingMetaHandler = onMeta;
      el.player.addEventListener("loadedmetadata", onMeta, { once: true });
    }
    return;
  }

  if (state.activeEpisodeId === ep.id) {
    await playClipAtIndex(safeClipIdx, safeTargetSec, { autoPlay });
  } else {
    await loadAndPlayEpisode(ep, safeClipIdx, safeTargetSec, { autoPlay });
  }
}

/* ---------------- Subtitle Overlay & Left Rail ---------------- */
function updateSubtitleOverlay() {
  const clip = getActiveClip();
  if (!clip) {
    el.subBox.style.display = "none";
    el.subPendingBadge.style.display = "none";
    return;
  }

  const mode = el.selSubMode.value;
  if (mode === "off") {
    el.subBox.style.display = "none";
    el.subPendingBadge.style.display = "none";
    syncSubRailActiveHighlight(Math.floor((el.player.currentTime || 0) * 1000));
    return;
  }

  const ms = Math.floor((el.player.currentTime || 0) * 1000);
  const active = (clip.cues || []).find((c) => {
    const r = getEffectiveCueRange(c);
    return ms >= r.startMs && ms <= r.endMs;
  });

  if (active) {
    el.subPendingBadge.style.display = "none";
    const key = `${clip.id}|${active.startMs}|${state.subOffsetMs}|${mode}|${active.tr}|${active.orig}`;
    if (state.lastSubKey !== key) {
      state.lastSubKey = key;
      const trText =
        active.tr ||
        (active.trFailed ? (active.orig ? `[待重译] ${active.orig}` : "[待重译]") : active.orig || "");
      if (mode === "zh") {
        el.subZh.textContent = trText;
        el.subOrig.style.display = "none";
      } else if (mode === "bilingual") {
        el.subZh.textContent = active.tr || (active.trFailed ? "[待重译]" : active.orig || "");
        el.subOrig.textContent = active.orig && active.orig !== el.subZh.textContent ? active.orig : "";
        el.subOrig.style.display = el.subOrig.textContent ? "block" : "none";
      } else {
        el.subZh.textContent = active.orig || "";
        el.subOrig.style.display = "none";
      }
    }
    el.subBox.style.display = el.subZh.textContent || el.subOrig.textContent ? "block" : "none";
  } else {
    el.subBox.style.display = "none";
    state.lastSubKey = "";
    el.subPendingBadge.style.display = clip.status === "working" ? "flex" : "none";
    if (clip.status === "working") {
      el.subPendingBadge.textContent = state.workerDownloadHint
        ? `AI 模型：${state.workerDownloadHint}`
        : `正在识别 + 翻译「${clip.name}」...`;
    }
  }
  syncSubRailActiveHighlight(ms);
}

function renderSubRail() {
  const ep = getActiveEpisode();
  const epObj = ep ? getScriptEpisodeObj(ep) : null;
  const hasScriptPairs = Boolean(epObj && Array.isArray(epObj.pairs) && epObj.pairs.length > 0);
  if (el.btnSubRailScriptMode) {
    el.btnSubRailScriptMode.classList.toggle("btn-active", state.subRailScriptFollow !== false);
    el.btnSubRailScriptMode.textContent = state.subRailScriptFollow !== false ? "📖 剧本伴随" : "仅看字幕";
  }

  if (!ep || ep.clips.length === 0) {
    el.subRailTitle.textContent = "字幕时间轴 (0)";
    el.subRailList.innerHTML = `<div class="sub-rail-empty">载入视频后，这里会按顺序显示整集台词（导入双语剧本后自动伴随完整剧情滚动，仅当前台词柔光高亮）。<br />播放时自动跟随跳转，点击任意台词即可定位到对应视频画面。</div>`;
    return;
  }

  const scopeClipOnly = state.subRailScope === "clip";
  const useScriptFlow = Boolean(state.subRailScriptFollow !== false && hasScriptPairs && !scopeClipOnly);
  const frag = document.createDocumentFragment();

  const activeClip = getActiveClip();
  if (activeClip && activeClip.status === "working" && activeClip.cues.length === 0) {
    const statusCard = document.createElement("div");
    statusCard.className = "sub-rail-status-card";
    statusCard.innerHTML = state.workerDownloadHint
      ? `<b>🧠 浏览器正在准备本地 AI 模型</b><br />${escapeHtml(state.workerDownloadHint)}<br /><span style="opacity:.85;">仅首次使用需缓存，之后离线秒开</span>`
      : `<b>⚡ 正在提取音轨并识别翻译</b><br />当前片段：${escapeHtml(activeClip.name)}`;
    frag.appendChild(statusCard);
  }

  if (useScriptFlow) {
    const vm = buildScriptTimelineViewModel(epObj, ep.clips, { activeClipIndex: state.activeClipIndex });
    const legend = document.createElement("div");
    legend.className = "sc-legend";
    legend.innerHTML = `
      <span class="sc-legend-item"><i class="sc-sw"></i>场景/动作不发亮</span>
      <span class="sc-legend-item"><i class="sc-sw is-match"></i>已对齐台词</span>
      <span class="sc-legend-item"><i class="sc-sw is-lit"></i>当前念出柔光</span>
    `;
    frag.appendChild(legend);

    if (ep.clips.length > 1 || ep.clips.some((c) => c.status === "working" || c.status === "error")) {
      const miniRow = document.createElement("div");
      miniRow.className = "sc-clip-mini-row";
      ep.clips.forEach((clip, clipIdx) => {
        const chip = document.createElement("span");
        chip.className = "sc-clip-mini";
        const stTxt = clip.status === "done" ? "✓" : clip.status === "working" ? "识别中" : clip.status === "error" ? "异常" : "待识别";
        chip.innerHTML = `<span>${clipIdx + 1}. ${escapeHtml(clip.name)} · ${stTxt}</span><button type="button" class="sub-rail-retry" style="padding:1px 5px;"${clip.status === "working" ? " disabled" : ""}>↻</button>`;
        chip.querySelector("button").addEventListener("click", (e) => {
          e.stopPropagation();
          retranslateSingleClip(ep, clip);
        });
        miniRow.appendChild(chip);
      });
      frag.appendChild(miniRow);
    }

    for (const row of vm.rows) {
      if (row.kind === "scene") {
        const scEl = document.createElement("div");
        scEl.className = "sc-scene";
        scEl.textContent = row.text;
        frag.appendChild(scEl);
        continue;
      }
      if (row.kind === "action") {
        const acEl = document.createElement("div");
        acEl.className = "sc-action";
        acEl.textContent = row.text;
        frag.appendChild(acEl);
        continue;
      }
      if (row.kind === "dialogue") {
        const item = document.createElement("div");
        item.className = `sub-rail-item sc-cue ${row.matched ? "is-matched" : "is-unspoken"}`;
        if (row.matched && row.isPrimaryCueDom) {
          item.id = `sri_${row.clipIdx}_${row.cueIdx}`;
        }
        if (row.matched && Array.isArray(row.cueKeys) && row.cueKeys.length > 0) {
          item.dataset.cueKeys = row.cueKeys.join(" ");
        }
        const cue = row.cue;
        const eff = cue ? getEffectiveCueRange(cue) : null;
        const segTime = eff ? formatMs(eff.startMs) : "未匹配";
        const spkHtml = row.speaker ? `<span class="sc-spk">${escapeHtml(row.speaker)}</span>` : "";
        const takeCount = Array.isArray(row.matches) ? row.matches.length : 0;
        const pillHtml = row.matched
          ? `<span class="sub-script-tag is-matched">${row.matchStatus === "partial" ? "≈ 局部" : "已对齐"}${takeCount > 1 ? ` · ${takeCount}版` : ""}</span>`
          : `<span class="sub-script-tag" style="opacity:.6;">剧本原句</span>`;
        item.innerHTML = `
          <div class="sub-rail-meta">
            <span style="display:inline-flex; align-items:center; gap:6px;">
              <span>${row.matched ? `▶ ${segTime}` : "· 剧本"}</span>
              ${spkHtml}
            </span>
            ${pillHtml}
          </div>
          <div class="sub-rail-zh">${escapeHtml(row.zh || row.orig || "")}</div>
          ${row.orig ? `<div class="sub-rail-orig">${escapeHtml(row.orig)}</div>` : ""}
        `;
        if (takeCount > 1) {
          const takeRow = document.createElement("div");
          takeRow.className = "sc-take-row";
          row.matches.forEach((m) => {
            const mEff = getEffectiveCueRange(m.cue);
            const chip = document.createElement("button");
            chip.type = "button";
            chip.className = "sc-take-chip" + (m.clipIdx === state.activeClipIndex ? " is-cur" : "");
            chip.title = `跳转至第 ${m.clipIdx + 1} 段（${m.clipName || ""}）${formatMs(mEff.startMs)}`;
            chip.textContent = `段${m.clipIdx + 1} ${formatMs(mEff.startMs)}`;
            chip.addEventListener("click", (e) => {
              e.stopPropagation();
              const seekSec = Math.max(0, (mEff.startMs || 0) / 1000);
              if (m.clipIdx === state.activeClipIndex) {
                el.player.currentTime = seekSec;
                el.player.play().catch(() => {});
              } else {
                playClipAtIndex(m.clipIdx, seekSec);
              }
            });
            takeRow.appendChild(chip);
          });
          item.appendChild(takeRow);
        }
        if (row.matched && eff) {
          const clipIdx = row.clipIdx;
          item.onclick = () => {
            const seekSec = Math.max(0, (eff.startMs || 0) / 1000);
            if (clipIdx === state.activeClipIndex) {
              el.player.currentTime = seekSec;
              el.player.play().catch(() => {});
            } else {
              playClipAtIndex(clipIdx, seekSec);
            }
          };
        }
        frag.appendChild(item);
        continue;
      }
      if (row.kind === "extra_cue") {
        const { clipIdx, cueIdx, cue } = row;
        const item = document.createElement("div");
        item.className = "sub-rail-item sc-cue";
        item.id = `sri_${clipIdx}_${cueIdx}`;
        const eff = getEffectiveCueRange(cue);
        const trTxt = cue.tr || cue.orig || "";
        item.innerHTML = `
          <div class="sub-rail-meta">
            <span>▶ ${formatMs(eff.startMs)}</span>
            <span class="sub-script-tag is-deviated">识别补充</span>
          </div>
          <div class="sub-rail-zh">${escapeHtml(trTxt)}</div>
          ${cue.orig && cue.orig !== trTxt ? `<div class="sub-rail-orig">${escapeHtml(cue.orig)}</div>` : ""}
        `;
        item.onclick = () => {
          const seekSec = Math.max(0, (eff.startMs || 0) / 1000);
          if (clipIdx === state.activeClipIndex) {
            el.player.currentTime = seekSec;
            el.player.play().catch(() => {});
          } else {
            playClipAtIndex(clipIdx, seekSec);
          }
        };
        frag.appendChild(item);
      }
    }

    el.subRailTitle.textContent = `剧本时间轴 (${vm.matchedCount}/${vm.totalPairs})`;
    el.subRailList.innerHTML = "";
    el.subRailList.appendChild(frag);
    state.lastActiveRailKey = "";
    syncSubRailActiveHighlight(Math.floor((el.player.currentTime || 0) * 1000));
    return;
  }

  let totalCount = 0;

  ep.clips.forEach((clip, clipIdx) => {
    if (scopeClipOnly && clipIdx !== state.activeClipIndex) return;
    const cues = clip.cues || [];
    totalCount += cues.length;

    const grp = document.createElement("div");
    grp.className = "sub-rail-group";
    const stTxt =
      clip.status === "done"
        ? "✓"
        : clip.status === "working"
        ? "⚡ 识别中"
        : clip.status === "error"
        ? "⚠ 异常"
        : "待识别";
    grp.innerHTML = `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${
      clipIdx + 1
    }. ${escapeHtml(clip.name)}</span><span style="display:inline-flex;align-items:center;gap:5px;flex-shrink:0;"><span>${stTxt}</span><button type="button" class="sub-rail-retry" title="仅重新识别并翻译这一段"${
      clip.status === "working" ? " disabled" : ""
    }>↻ 重译</button></span>`;
    grp.querySelector(".sub-rail-retry").addEventListener("click", (e) => {
      e.stopPropagation();
      retranslateSingleClip(ep, clip);
    });
    frag.appendChild(grp);

    if (cues.length === 0) {
      const emptyRow = document.createElement("div");
      emptyRow.style.cssText = "font-size:11px; color:var(--muted); padding:4px 8px;";
      emptyRow.textContent =
        clip.status === "done"
          ? "（该片段暂无人声台词）"
          : clip.status === "error"
          ? `（${clip.error || "识别失败"}）`
          : "（排队识别并翻译中...）";
      frag.appendChild(emptyRow);
      return;
    }

    const clipOffsetMs = getClipOffsetMs(ep, clipIdx);
    cues.forEach((c, cIdx) => {
      const item = document.createElement("div");
      item.className = "sub-rail-item";
      item.id = `sri_${clipIdx}_${cIdx}`;

      const eff = getEffectiveCueRange(c);
      const segTime = formatMs(eff.startMs);
      const totalTime =
        clipIdx > 0 || ep.clips.length > 1 ? ` · 整集 ${formatMs(clipOffsetMs + eff.startMs)}` : "";
      const trTxt = c.tr || c.orig || "";
      const origHtml =
        c.orig && trTxt && c.orig !== trTxt ? `<div class="sub-rail-orig">${escapeHtml(c.orig)}</div>` : "";
      const sm = c.scriptMatch;
      let scriptTagHtml = "";
      if (sm && sm.status === "matched") {
        const tip = `直接采用双语剧本原版中文${sm.speaker ? `（${sm.speaker}）` : ""}｜匹配度 ${Math.round(
          (sm.score || 0) * 100
        )}%`;
        scriptTagHtml = `<span class="sub-script-tag is-matched" title="${escapeHtml(tip)}">📖 剧本</span>`;
      } else if (sm && sm.status === "deviated") {
        const tip = sm.scriptZh
          ? `视频实际发音与剧本有偏离（按实际语音如实翻译）｜最接近剧本：${sm.scriptZh} (${sm.scriptOrig})`
          : "视频实际发音未在当前集剧本中匹配到（按实际语音如实翻译）";
        scriptTagHtml = `<span class="sub-script-tag is-deviated" title="${escapeHtml(tip)}">⚠️ 偏离</span>`;
      } else if (sm && sm.status === "partial" && sm.scriptZh) {
        const tip = `部分匹配剧本（按实际语音翻译）｜参考剧本：${sm.scriptZh}`;
        scriptTagHtml = `<span class="sub-script-tag is-partial" title="${escapeHtml(tip)}">≈ 局部</span>`;
      }
      item.innerHTML = `
        <div class="sub-rail-meta">
          <span>▶ ${segTime}${totalTime}</span>
          <span style="display:inline-flex; align-items:center; gap:4px;">
            ${scriptTagHtml}
            ${c.trFailed ? '<span style="color:var(--amber-text);">待重译</span>' : ""}
          </span>
        </div>
        <div class="sub-rail-zh">${escapeHtml(trTxt)}</div>
        ${origHtml}
      `;
      item.onclick = () => {
        const seekSec = Math.max(0, (eff.startMs || 0) / 1000);
        if (clipIdx === state.activeClipIndex) {
          el.player.currentTime = seekSec;
          el.player.play().catch(() => {});
        } else {
          playClipAtIndex(clipIdx, seekSec);
        }
      };
      frag.appendChild(item);
    });
  });

  el.subRailTitle.textContent = `字幕时间轴 (${totalCount})`;
  el.subRailList.innerHTML = "";
  el.subRailList.appendChild(frag);
  state.lastActiveRailKey = "";
  syncSubRailActiveHighlight(Math.floor((el.player.currentTime || 0) * 1000));
}

function scrollSubRailItemToCenter(container, target, smooth = true) {
  if (!container || !target) return;
  const cRect = container.getBoundingClientRect();
  const tRect = target.getBoundingClientRect();
  const targetTopInContent = container.scrollTop + (tRect.top - cRect.top);
  const idealScrollTop = targetTopInContent - (container.clientHeight - tRect.height) / 2;
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  const clampedTop = Math.max(0, Math.min(maxScrollTop, Math.round(idealScrollTop)));
  container.scrollTo({ top: clampedTop, behavior: smooth ? "smooth" : "auto" });
}

function syncSubRailActiveHighlight(ms) {
  const ep = getActiveEpisode();
  const clip = getActiveClip();
  if (!ep || !clip) return;
  const cues = clip.cues || [];
  let matchIdx = -1;
  for (let i = 0; i < cues.length; i++) {
    const eff = getEffectiveCueRange(cues[i]);
    if (ms >= eff.startMs && ms <= eff.endMs) {
      matchIdx = i;
      break;
    }
  }

  const key = matchIdx >= 0 ? `${state.activeClipIndex}:${matchIdx}` : "";
  if (key === state.lastActiveRailKey) return;
  state.lastActiveRailKey = key;

  el.subRailList.querySelectorAll(".sub-rail-item.active").forEach((n) => n.classList.remove("active"));
  if (matchIdx >= 0) {
    const cueKey = `${state.activeClipIndex}:${matchIdx}`;
    const target =
      document.getElementById(`sri_${state.activeClipIndex}_${matchIdx}`) ||
      el.subRailList.querySelector(`[data-cue-keys~="${cueKey}"]`);
    if (target) {
      target.classList.add("active");
      if (el.chkSubAutoScroll && el.chkSubAutoScroll.checked) {
        scrollSubRailItemToCenter(el.subRailList, target, true);
      }
    }
  }
}

/* ---------------- Editable Clip Strip ---------------- */
function clearClipDropMarkers() {
  el.clipStrip.querySelectorAll(".clip-pill").forEach((p) => {
    p.classList.remove("drop-before", "drop-after");
  });
}

function refreshEpisodeDerivedState(ep) {
  if (!ep) return;
  renderClipStrip();
  renderEpisodeFolders();
  renderSubRail();
  updateTimelineStrip();
  updateEpisodeProgressLabel(ep);
}

function moveClipInEpisode(fromIdx, delta) {
  const ep = getActiveEpisode();
  if (!ep) return;
  const toIdx = fromIdx + delta;
  if (toIdx < 0 || toIdx >= ep.clips.length) return;
  reorderClipInEpisode(fromIdx, toIdx);
}

function reorderClipInEpisode(fromIdx, toIdx) {
  const ep = getActiveEpisode();
  if (
    !ep ||
    fromIdx === toIdx ||
    fromIdx < 0 ||
    toIdx < 0 ||
    fromIdx >= ep.clips.length ||
    toIdx >= ep.clips.length
  ) {
    return;
  }
  const activeClipObj = getActiveClip();
  const [moved] = ep.clips.splice(fromIdx, 1);
  ep.clips.splice(toIdx, 0, moved);
  if (activeClipObj) {
    const nextIdx = ep.clips.indexOf(activeClipObj);
    if (nextIdx >= 0) state.activeClipIndex = nextIdx;
  }
  refreshEpisodeDerivedState(ep);
  showToast(`已调整顺序：${moved.name} -> 第 ${toIdx + 1} 段`);
}

function removeClipFromEpisode(idx) {
  const ep = getActiveEpisode();
  if (!ep || idx < 0 || idx >= ep.clips.length) return;
  if (ep.clips.length <= 1) {
    showToast("本集至少需要保留 1 个片段；如需替换，请先点右端「+ 追加片段」再删除旧段");
    return;
  }

  const activeClipObj = getActiveClip();
  const [removed] = ep.clips.splice(idx, 1);
  ep.removedClips = ep.removedClips || [];
  ep.removedClips.push({ clip: removed, origIdx: idx });

  const wasPlayingRemoved = activeClipObj === removed;
  if (wasPlayingRemoved) {
    const nextIdx = Math.min(idx, ep.clips.length - 1);
    refreshEpisodeDerivedState(ep);
    playClipAtIndex(nextIdx, 0);
  } else {
    const nextIdx = ep.clips.indexOf(activeClipObj);
    if (nextIdx >= 0) state.activeClipIndex = nextIdx;
    refreshEpisodeDerivedState(ep);
  }
  showToast(`已移出片段「${removed.name}」，导出字幕时将跳过它（可点「↩ 撤销删除」找回）`, 3500);
}

function restoreRemovedClip() {
  const ep = getActiveEpisode();
  if (!ep || !ep.removedClips || ep.removedClips.length === 0) return;
  const activeClipObj = getActiveClip();
  const { clip, origIdx } = ep.removedClips.pop();
  const insertAt = Math.max(0, Math.min(ep.clips.length, origIdx));
  ep.clips.splice(insertAt, 0, clip);
  if (activeClipObj) {
    const nextIdx = ep.clips.indexOf(activeClipObj);
    if (nextIdx >= 0) state.activeClipIndex = nextIdx;
  }
  refreshEpisodeDerivedState(ep);
  showToast(`已恢复片段：${clip.name}`);
}

function appendClipsToActiveEpisode(fileList) {
  const ep = getActiveEpisode();
  if (!ep) return;
  const added = buildClipsFromFiles(fileList, ep.name);
  if (added.length === 0) {
    showToast("未检测到支持的视频文件");
    return;
  }
  for (const clip of added) {
    ep.clips.push(clip);
  }
  refreshEpisodeDerivedState(ep);
  hydrateEpisodeDurations(ep);
  startEpisodePipeline(ep, { retranslateOnly: false, forceReset: false });
  showToast(`已向「${ep.name}」追加 ${added.length} 个片段`);
}

function updateClipScrollButtons() {
  if (!el.clipStrip || !el.btnClipScrollLeft || !el.btnClipScrollRight) return;
  const maxScroll = Math.max(0, el.clipStrip.scrollWidth - el.clipStrip.clientWidth);
  el.btnClipScrollLeft.disabled = el.clipStrip.scrollLeft <= 2;
  el.btnClipScrollRight.disabled = maxScroll <= 2 || el.clipStrip.scrollLeft >= maxScroll - 2;
}

function renderClipStrip() {
  const ep = getActiveEpisode();
  if (!ep || ep.clips.length === 0) {
    if (el.clipStripBar) el.clipStripBar.classList.remove("show");
    el.clipStrip.innerHTML = "";
    if (el.clipStripTools) el.clipStripTools.innerHTML = "";
    updateClipScrollButtons();
    return;
  }

  if (el.clipStripBar) el.clipStripBar.classList.add("show");
  el.clipStrip.innerHTML = "";
  if (el.clipStripTools) el.clipStripTools.innerHTML = "";

  ep.clips.forEach((c, idx) => {
    const clipRedoCnt = state.redos.filter(
      (r) => r.episodeName === ep.name && !r.done && (r.fullEpisode || r.clipFileName === c.name)
    ).length;

    const pill = document.createElement("div");
    pill.className =
      "clip-pill" +
      (idx === state.activeClipIndex ? " active" : "") +
      (clipRedoCnt > 0 ? " has-redo" : "") +
      (c.status === "error" ? " is-error" : "");
    pill.draggable = true;
    pill.title = c.error
      ? `识别/翻译异常：${c.error}（可点 ↻ 重新翻译该段）`
      : "点击播放该段；可拖动前后调整顺序，或点 ↻ / ◀ / ▶ / ✕ 管理";

    const statusIcon =
      c.status === "done" ? "✓" : c.status === "working" ? "⚡" : c.status === "error" ? "⚠" : "";
    const durTxt = c.duration > 0 ? ` (${formatMs(Math.round(c.duration * 1000))})` : "";

    const isVert = state.layoutMode === "vertical";
    pill.innerHTML = `
      <span class="clip-drag">⋮⋮</span>
      <span class="clip-label">${idx + 1}. ${escapeHtml(c.name)}${durTxt}</span>
      <span class="clip-state">${statusIcon}</span>
      ${clipRedoCnt > 0 ? `<span class="clip-redo-pill" title="该段有 ${clipRedoCnt} 条待重做标记">🔁${clipRedoCnt}</span>` : ""}
      <span class="clip-ops">
        <button type="button" class="clip-op-btn retry${c.status === "error" ? " is-error" : ""}" title="仅重新识别并翻译这一段"${
      c.status === "working" ? " disabled" : ""
    }>↻</button>
        <button type="button" class="clip-op-btn prev" title="前移一段" ${idx === 0 ? "disabled" : ""}>${isVert ? "▲" : "◀"}</button>
        <button type="button" class="clip-op-btn next" title="后移一段" ${idx === ep.clips.length - 1 ? "disabled" : ""}>${isVert ? "▼" : "▶"}</button>
        <button type="button" class="clip-op-btn del" title="从本集移除该片段（例如删去多余的重跑版本）">✕</button>
      </span>
    `;

    pill.addEventListener("click", (e) => {
      if (e.target.closest(".clip-op-btn")) return;
      playClipAtIndex(idx, 0);
      if (c.status === "idle") {
        activateForwardTranslationFrom(ep);
      }
    });
    pill.querySelector(".retry").addEventListener("click", (e) => {
      e.stopPropagation();
      retranslateSingleClip(ep, c);
    });
    pill.querySelector(".prev").addEventListener("click", (e) => {
      e.stopPropagation();
      moveClipInEpisode(idx, -1);
    });
    pill.querySelector(".next").addEventListener("click", (e) => {
      e.stopPropagation();
      moveClipInEpisode(idx, 1);
    });
    pill.querySelector(".del").addEventListener("click", (e) => {
      e.stopPropagation();
      removeClipFromEpisode(idx);
    });

    pill.addEventListener("dragstart", (e) => {
      e.stopPropagation();
      state.draggingClipIndex = idx;
      if (e.dataTransfer) {
        e.dataTransfer.setData("text/x-clip-index", String(idx));
        e.dataTransfer.effectAllowed = "move";
      }
    });
    pill.addEventListener("dragover", (e) => {
      if (state.draggingClipIndex < 0) return;
      e.preventDefault();
      e.stopPropagation();
      clearClipDropMarkers();
      const rect = pill.getBoundingClientRect();
      const after =
        state.layoutMode === "vertical"
          ? e.clientY - rect.top > rect.height / 2
          : e.clientX - rect.left > rect.width / 2;
      pill.classList.add(after ? "drop-after" : "drop-before");
    });
    pill.addEventListener("dragleave", () => {
      pill.classList.remove("drop-before", "drop-after");
    });
    pill.addEventListener("drop", (e) => {
      if (state.draggingClipIndex < 0) return;
      e.preventDefault();
      e.stopPropagation();
      const fromIdx = state.draggingClipIndex;
      state.draggingClipIndex = -1;
      const rect = pill.getBoundingClientRect();
      const after =
        state.layoutMode === "vertical"
          ? e.clientY - rect.top > rect.height / 2
          : e.clientX - rect.left > rect.width / 2;
      clearClipDropMarkers();
      let targetIdx = idx + (after ? 1 : 0);
      if (fromIdx < targetIdx) targetIdx--;
      targetIdx = Math.max(0, Math.min(ep.clips.length - 1, targetIdx));
      reorderClipInEpisode(fromIdx, targetIdx);
    });
    pill.addEventListener("dragend", () => {
      state.draggingClipIndex = -1;
      clearClipDropMarkers();
    });

    el.clipStrip.appendChild(pill);
  });

  const toolsWrap = el.clipStripTools || el.clipStrip;

  if (el.clipStripTools) {
    const titleEl = document.createElement("span");
    titleEl.className = "clip-strip-title";
    titleEl.textContent = `本集片段 (${ep.clips.length} 段)`;
    toolsWrap.appendChild(titleEl);
  }

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "btn btn-xs";
  addBtn.textContent = "+ 追加片段";
  addBtn.title = "往当前这一集里追加新的生成片段，方便对比并删去旧版本";
  addBtn.onclick = () => {
    el.inputAppendClips.value = "";
    el.inputAppendClips.click();
  };
  toolsWrap.appendChild(addBtn);

  const removedCnt = ep.removedClips ? ep.removedClips.length : 0;
  if (removedCnt > 0) {
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "btn btn-xs btn-amber";
    undoBtn.textContent = `↩ 撤销删除 (${removedCnt})`;
    undoBtn.title = "恢复刚刚从本集移出的片段";
    undoBtn.onclick = restoreRemovedClip;
    toolsWrap.appendChild(undoBtn);
  }

  requestAnimationFrame(() => {
    const activePill = el.clipStrip.querySelector(".clip-pill.active");
    if (activePill) {
      activePill.scrollIntoView({ behavior: "smooth", inline: "nearest", block: "nearest" });
    }
    updateClipScrollButtons();
  });
}

/* ---------------- Episode Folder Sidebar ---------------- */
function renderEpisodeFolders() {
  const approved = state.episodeFolders.filter((e) => e.status === "approved").length;
  const needsFix = state.episodeFolders.filter((e) => e.status === "needsfix").length;
  el.epTitle.textContent = `分集文件夹 (${state.episodeFolders.length})`;
  el.epStats.textContent = `通过 ${approved} · 需改 ${needsFix}`;

  el.epList.innerHTML = "";
  const filtered = state.episodeFolders.filter((e) => {
    if (state.epFilter === "all") return true;
    return e.status === state.epFilter;
  });

  if (filtered.length === 0) {
    el.epList.innerHTML = `<div style="color:var(--muted); padding:20px 8px; text-align:center;">暂无分集（点击左上角「+ 导入剧集」或直接拖入视频文件夹）</div>`;
    return;
  }

  filtered.forEach((ep) => {
    const div = document.createElement("div");
    div.className = "ep-folder-card" + (ep.id === state.activeEpisodeId ? " active" : "");
    div.setAttribute("draggable", "true");

    const badgeCls =
      ep.status === "approved" ? "st-approved" : ep.status === "needsfix" ? "st-needsfix" : "st-unreviewed";
    const badgeTxt = ep.status === "approved" ? "通过" : ep.status === "needsfix" ? "需改" : "未审";
    const noteCnt = state.notes.filter((n) => n.episodeName === ep.name).length;
    const redoPendingCnt = state.redos.filter((r) => r.episodeName === ep.name && !r.done).length;
    const jyInfo = (state.jyImportedEps || {})[ep.name];
    const doneCnt = ep.clips.filter((c) => c.status === "done").length;
    const allClipsDone = ep.clips.length > 0 && doneCnt === ep.clips.length;
    const isEpWorking =
      ep.id === state.pipelineWorkingEpId || ep.clips.some((c) => c.status === "working");
    let countPillCls = "ep-count-pill";
    let countPillTxt = `${ep.clips.length}段`;
    if (allClipsDone) {
      countPillCls += " is-done";
      countPillTxt = `${ep.clips.length}段 ✓`;
    } else if (isEpWorking) {
      countPillCls += " is-translating";
      countPillTxt = `${doneCnt}/${ep.clips.length} 译中⚡`;
    } else if (doneCnt > 0) {
      countPillCls += " is-paused";
      countPillTxt = `${doneCnt}/${ep.clips.length}${state.priorityQueue.length > 0 ? " 暂停" : " 已译"}`;
    }

    const healthEp = state.healthReport?.episodes?.find((h) => h.epId === ep.id);
    const hasHealthWarn =
      Boolean(healthEp && healthEp.issues && healthEp.issues.length > 0 && !state.healthIgnoredEps.has(ep.name));
    div.innerHTML = `
      <span class="ep-drag-handle" title="按住拖到左侧播放框">⋮⋮</span>
      <span class="ep-badge ${badgeCls}">${badgeTxt}</span>
      <span class="ep-name" title="${escapeHtml(ep.name)}">${escapeHtml(ep.name)}</span>
      ${hasHealthWarn ? `<span class="ep-health-tag" title="${escapeHtml(healthEp.issues.map((x) => x.label).join("；"))}">⚠️</span>` : ""}
      ${jyInfo ? `<span class="ep-jy-tag" title="已导入剪映草稿「${escapeHtml(jyInfo.draftName || "")}」">🎬</span>` : ""}
      <span class="${countPillCls}">${countPillTxt}</span>
      ${redoPendingCnt > 0 ? `<span class="ep-meta" title="待重做素材标记">🔁${redoPendingCnt}</span>` : ""}
      ${noteCnt > 0 ? `<span class="ep-meta">${noteCnt}条</span>` : ""}
    `;

    div.addEventListener("dragstart", (e) => {
      state.draggingEpisodeId = ep.id;
      if (e.dataTransfer) {
        e.dataTransfer.setData("text/x-episode-id", ep.id);
        e.dataTransfer.effectAllowed = "copy";
      }
    });
    div.addEventListener("dragend", () => {
      state.draggingEpisodeId = "";
      el.videoWrap.classList.remove("player-drop-active");
    });
    div.onclick = () => loadAndPlayEpisode(ep, 0);

    el.epList.appendChild(div);
  });
}

/* ---------------- Review Notes & Redo Mode ---------------- */
function updateRedoTargetHint() {
  const ep = getActiveEpisode();
  const clip = getActiveClip();
  if (!ep || !clip) {
    el.redoTargetHint.textContent = "未选择片段";
    return;
  }
  el.redoTargetHint.textContent = `第 ${state.activeClipIndex + 1} 段 · ${clip.name}`;
  el.redoTargetHint.title = `${ep.name} / ${clip.name}`;
}

function renderTagChips() {
  el.tagChips.innerHTML = "";
  ISSUE_TAGS.forEach((tag) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tag-chip" + (state.selectedTags.has(tag) ? " selected" : "");
    btn.textContent = tag;
    btn.onclick = () => {
      if (state.selectedTags.has(tag)) state.selectedTags.delete(tag);
      else state.selectedTags.add(tag);
      renderTagChips();
      el.noteInput.focus();
    };
    el.tagChips.appendChild(btn);
  });
}

function renderRedoTagChips() {
  el.redoTagChips.innerHTML = "";
  REDO_TAGS.forEach((tag) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tag-chip redo-chip" + (state.selectedRedoTags.has(tag) ? " selected" : "");
    btn.textContent = tag;
    btn.onclick = () => {
      if (state.selectedRedoTags.has(tag)) state.selectedRedoTags.delete(tag);
      else state.selectedRedoTags.add(tag);
      renderRedoTagChips();
      el.redoInput.focus();
    };
    el.redoTagChips.appendChild(btn);
  });
}

function updateComposerTimeUi() {
  if (!el.composerTime) return;
  const liveMs = el.player && el.player.src ? Math.floor((el.player.currentTime || 0) * 1000) : 0;
  const displayMs = state.capturedLocked ? state.capturedMs : liveMs;
  el.composerTime.textContent = formatMsPrecise(displayMs);
  el.composerTime.classList.toggle("locked", Boolean(state.capturedLocked));
}

let annotatorCtrl = null;
const PDF_PREFS_KEY = "drama_cloud_pdf_prefs_v1";

function renderDraftSnapshot(kind) {
  const isNote = kind === "note";
  const row = isNote ? el.noteSnapRow : el.redoSnapRow;
  const thumb = isNote ? el.noteSnapThumb : el.redoSnapThumb;
  const dataUrl = isNote ? state.draftNoteSnapDataUrl : state.draftRedoSnapDataUrl;
  if (!row || !thumb) return;
  if (dataUrl) {
    thumb.src = dataUrl;
    row.style.display = "flex";
  } else {
    thumb.removeAttribute("src");
    row.style.display = "none";
  }
}

function captureDraftSnapshot(kind) {
  const dataUrl = captureVideoFrameDataUrl(el.player);
  if (!dataUrl) return "";
  if (kind === "note") state.draftNoteSnapDataUrl = dataUrl;
  else state.draftRedoSnapDataUrl = dataUrl;
  renderDraftSnapshot(kind);
  return dataUrl;
}

function stepVideoFrame(deltaFrames) {
  if (!el.player || !el.player.src) return;
  if (!el.player.paused) el.player.pause();
  const dur = Number.isFinite(el.player.duration) && el.player.duration > 0 ? el.player.duration : 99999;
  el.player.currentTime = Math.max(0, Math.min(dur, (el.player.currentTime || 0) + deltaFrames / 30));
  updateSubtitleOverlay();
  updateTimelineStrip();
}

function toggleLoop3s(forceOff = false) {
  if (forceOff || state.loop3sActive) {
    state.loop3sActive = false;
    if (el.btnLoop3s) el.btnLoop3s.classList.remove("btn-active");
    return;
  }
  if (!el.player || !el.player.src) {
    showToast("请先打开视频再开启 3 秒循环复看");
    return;
  }
  const dur = Number.isFinite(el.player.duration) && el.player.duration > 0 ? el.player.duration : 99999;
  const t = el.player.currentTime || 0;
  if (t < 0.5) {
    state.loop3sStart = 0;
    state.loop3sEnd = Math.min(dur, 3);
  } else {
    state.loop3sStart = Math.max(0, t - 3);
    state.loop3sEnd = Math.min(dur, Math.max(t, state.loop3sStart + 3));
  }
  state.loop3sActive = true;
  if (el.btnLoop3s) el.btnLoop3s.classList.add("btn-active");
  el.player.currentTime = state.loop3sStart;
  el.player.play().catch(() => {});
  showToast(`🔁 已开启 3 秒循环 (${state.loop3sStart.toFixed(1)}s ~ ${state.loop3sEnd.toFixed(1)}s)，再按 L 取消`, 2200);
}

let nativeAsrPollTimer = null;
let nativeAsrInstallTimer = null;

function renderNativeAsrModalUi(helperOnline, asrInfo) {
  const ready = Boolean(helperOnline && asrInfo?.ready);
  if (el.btnNativeAsrModal) {
    el.btnNativeAsrModal.classList.toggle("btn-active", ready);
    el.btnNativeAsrModal.textContent = ready ? "⚡ 本地极速:已连" : "⚡ 本地加速";
  }
  if (el.optLocalWhisperCpp) {
    el.optLocalWhisperCpp.textContent = ready
      ? `⚡ 本地极速 (whisper.cpp · ${asrInfo.modelName || "small"})`
      : "⚡ 本地极速 (whisper.cpp Small · 需开助手)";
  }
  if (!el.nativeAsrStatusBar || !el.nativeAsrStatusText) return;
  if (ready) {
    el.nativeAsrStatusBar.className = "delivery-status-bar is-online";
    el.nativeAsrStatusText.textContent = `✅ 已连接 · 本地极速引擎就绪（${asrInfo.modelName || "ggml-small.bin"} · ${asrInfo.threads || 4} 线程）`;
    if (el.nativeAsrInstallWrap) el.nativeAsrInstallWrap.style.display = "none";
    if (el.btnEnableNativeAsr) el.btnEnableNativeAsr.disabled = false;
  } else if (helperOnline) {
    el.nativeAsrStatusBar.className = "delivery-status-bar is-warn";
    el.nativeAsrStatusText.textContent = "⚠️ 本地助手已连接，但尚未检测到 whisper.cpp 引擎或模型，可点下方一键下载";
    if (el.nativeAsrInstallWrap) el.nativeAsrInstallWrap.style.display = "flex";
    if (el.btnEnableNativeAsr) el.btnEnableNativeAsr.disabled = true;
  } else {
    el.nativeAsrStatusBar.className = "delivery-status-bar is-offline";
    el.nativeAsrStatusText.textContent = "未检测到本地助手：请点击下方下载，再双击启动小黑窗（启动后会自动变绿）";
    if (el.nativeAsrInstallWrap) el.nativeAsrInstallWrap.style.display = "none";
    if (el.btnEnableNativeAsr) el.btnEnableNativeAsr.disabled = true;
  }
}

async function probeLocalNativeAsr() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1600);
    const res = await fetch("http://127.0.0.1:18768/health", { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) {
      state.nativeAsrInfo = { ready: false, modelName: "" };
      renderNativeAsrModalUi(false, null);
      return { online: false, ready: false };
    }
    const data = await res.json();
    state.nativeAsrInfo = data?.nativeAsr || { ready: false, modelName: "" };
    renderNativeAsrModalUi(true, state.nativeAsrInfo);
    return { online: true, ready: Boolean(state.nativeAsrInfo.ready), data };
  } catch {
    state.nativeAsrInfo = { ready: false, modelName: "" };
    renderNativeAsrModalUi(false, null);
    return { online: false, ready: false };
  }
}

function stopNativeAsrPolling() {
  if (nativeAsrPollTimer) {
    clearInterval(nativeAsrPollTimer);
    nativeAsrPollTimer = null;
  }
  if (nativeAsrInstallTimer) {
    clearInterval(nativeAsrInstallTimer);
    nativeAsrInstallTimer = null;
  }
}

function openNativeAsrModal() {
  if (!el.nativeAsrModal) return;
  el.nativeAsrModal.classList.add("show");
  probeLocalNativeAsr();
  stopNativeAsrPolling();
  nativeAsrPollTimer = setInterval(() => {
    if (!el.nativeAsrModal.classList.contains("show")) {
      stopNativeAsrPolling();
      return;
    }
    probeLocalNativeAsr();
  }, 2500);
}

function captureCurrentNoteTime({ pauseVideo = false, announce = false } = {}) {
  const ep = getActiveEpisode();
  const clip = getActiveClip();
  if (!ep || !clip) {
    if (announce) showToast("请先打开要批注的视频片段");
    return false;
  }
  if (pauseVideo && !el.player.paused) {
    el.player.pause();
  }
  state.capturedMs = Math.floor((el.player.currentTime || 0) * 1000);
  state.capturedLocked = true;
  updateComposerTimeUi();
  captureDraftSnapshot("note");
  if (announce) {
    showToast(`已锁定批注时间点并抓取截图：${formatMsPrecise(state.capturedMs)}`, 1800);
  }
  return true;
}

function enterQuickMark() {
  const ep = getActiveEpisode();
  const clip = getActiveClip();
  if (!ep || !clip) {
    showToast("请先拖入一集视频播放再打点批注");
    return;
  }
  setReviewMode("note", true);
  state.wasPlayingBeforeMark = !el.player.paused;
  captureCurrentNoteTime({ pauseVideo: state.wasPlayingBeforeMark, announce: false });
  if (state.layoutMode !== "vertical" && el.sidebar.classList.contains("hidden")) {
    el.sidebar.classList.remove("hidden");
    el.btnToggleSidebar.textContent = "隐藏侧边栏";
  }
  el.noteInput.focus();
}

function enterQuickRedo() {
  const ep = getActiveEpisode();
  const clip = getActiveClip();
  if (!ep || !clip) {
    showToast("请先打开要审核的片段再标记重做");
    return;
  }
  setReviewMode("redo", true);
  updateRedoTargetHint();
  state.wasPlayingBeforeRedo = !el.player.paused;
  if (state.wasPlayingBeforeRedo) el.player.pause();
  const curMs = Math.floor((el.player.currentTime || 0) * 1000);
  const clipDur = Math.round((clip.duration || el.player.duration || 0) * 1000) || curMs + 5000;
  state.redoStartMs = curMs;
  state.redoEndMs = Math.min(clipDur, curMs + 5000);
  if (state.redoEndMs <= state.redoStartMs) state.redoEndMs = state.redoStartMs + 2000;
  el.redoStartPill.textContent = formatMs(state.redoStartMs);
  el.redoEndPill.textContent = formatMs(state.redoEndMs);
  captureDraftSnapshot("redo");
  if (state.layoutMode !== "vertical" && el.sidebar.classList.contains("hidden")) {
    el.sidebar.classList.remove("hidden");
    el.btnToggleSidebar.textContent = "隐藏侧边栏";
  }
  el.redoInput.focus();
}

function saveCurrentNote() {
  const ep = getActiveEpisode();
  const clip = getActiveClip();
  if (!ep || !clip) {
    showToast("请先打开视频");
    return;
  }
  const comment = el.noteInput.value.trim();
  const tags = Array.from(state.selectedTags).join(", ");
  if (!comment && !tags) {
    showToast("请至少选择一个问题标签或填写修改意见");
    el.noteInput.focus();
    return;
  }

  const ms = state.capturedLocked ? state.capturedMs : Math.floor((el.player.currentTime || 0) * 1000);
  const mergedMs = getClipOffsetMs(ep, state.activeClipIndex) + ms;
  const noteId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const snapData = state.draftNoteSnapDataUrl || captureVideoFrameDataUrl(el.player);
  let snapshotId = "";
  if (snapData) {
    snapshotId = `note_${noteId}`;
    saveSnapshotDataUrl(snapshotId, snapData);
  }

  state.notes.push({
    id: noteId,
    episodeName: ep.name,
    clipFileName: clip.name,
    clipIndex: state.activeClipIndex,
    timeMs: ms,
    mergedTimeMs: mergedMs,
    tags,
    comment,
    snapshotId
  });

  if (ep.status === "unreviewed") ep.status = "needsfix";

  el.noteInput.value = "";
  state.selectedTags.clear();
  state.capturedLocked = false;
  state.capturedMs = 0;
  state.draftNoteSnapDataUrl = "";
  renderDraftSnapshot("note");
  updateComposerTimeUi();
  renderTagChips();
  renderEpisodeFolders();
  renderNotes();
  persistReview();
  showToast(`已记录批注：${ep.name} / ${clip.name} · ${formatMsPrecise(ms)}`);

  if (state.wasPlayingBeforeMark) {
    state.wasPlayingBeforeMark = false;
    el.player.play().catch(() => {});
  }
}

function renderNotes() {
  const activeEp = getActiveEpisode();
  const visible = state.notes.filter(
    (n) => !state.notesOnlyCurrent || (activeEp && n.episodeName === activeEp.name)
  );
  const epOrder = new Map(state.episodeFolders.map((e, i) => [e.name, i]));
  visible.sort((a, b) => {
    const oa = epOrder.has(a.episodeName) ? epOrder.get(a.episodeName) : 99999;
    const ob = epOrder.has(b.episodeName) ? epOrder.get(b.episodeName) : 99999;
    if (oa !== ob) return oa - ob;
    const ca = typeof a.clipIndex === "number" ? a.clipIndex : 0;
    const cb = typeof b.clipIndex === "number" ? b.clipIndex : 0;
    return ca !== cb ? ca - cb : a.timeMs - b.timeMs;
  });

  el.badgeNoteCount.textContent = String(state.notes.length);
  el.notesTitle.textContent = `修改批注 (${visible.length})`;
  el.notesList.innerHTML = "";
  if (visible.length === 0) {
    el.notesList.innerHTML = `<div style="color:var(--muted); padding:18px 6px; text-align:center;">暂无批注，看片时按 <b>M</b> 或点「📍 抓取」即可打点定位</div>`;
    return;
  }

  visible.forEach((n) => {
    const ep = state.episodeFolders.find((e) => e.name === n.episodeName);
    const card = document.createElement("div");
    card.className = "note-card" + (state.activeNoteId === n.id ? " active-jump" : "");
    const clipLabel = n.clipFileName ? ` · ${n.clipFileName}` : "";
    const showMerged =
      (ep && ep.clips.length > 1) || (typeof n.mergedTimeMs === "number" && n.mergedTimeMs > (n.timeMs || 0));
    const subMetaHtml = showMerged
      ? `<div class="note-submeta">整集时间 ${formatMsPrecise(
          typeof n.mergedTimeMs === "number" ? n.mergedTimeMs : n.timeMs
        )}</div>`
      : "";
    card.innerHTML = `
      <div class="note-head">
        <button type="button" class="note-jump" title="点击定位并播放到该时间点">
          <span class="note-jump-time">📍 ${formatMsPrecise(n.timeMs)}</span>
          <span class="note-jump-clip">${escapeHtml(n.episodeName)}${escapeHtml(clipLabel)}</span>
          <span class="note-jump-go">定位 ▶</span>
        </button>
        <button type="button" class="btn btn-red btn-sm">删除</button>
      </div>
      ${subMetaHtml}
      ${n.tags ? `<div class="note-tags">[${escapeHtml(n.tags)}]</div>` : ""}
      ${
        n.snapshotId
          ? `<div class="note-body-with-snap"><img class="snap-thumb-card" data-snap-id="${escapeHtml(n.snapshotId)}" alt="截图" title="点击放大并画框标注" /><div class="note-text">${escapeHtml(n.comment || "（无文字说明）")}</div></div>`
          : `<div class="note-text">${escapeHtml(n.comment || "（无文字说明）")}</div>`
      }
    `;
    if (n.snapshotId) {
      const imgEl = card.querySelector(".snap-thumb-card");
      loadSnapshotDataUrl(n.snapshotId).then((url) => {
        if (url && imgEl) imgEl.src = url;
        else if (imgEl) imgEl.style.display = "none";
      });
      if (imgEl) {
        imgEl.onclick = async (e) => {
          e.stopPropagation();
          const curUrl = await loadSnapshotDataUrl(n.snapshotId);
          if (curUrl && annotatorCtrl) {
            annotatorCtrl.open(curUrl, async (merged) => {
              await saveSnapshotDataUrl(n.snapshotId, merged);
              imgEl.src = merged;
              showToast("已保存标注后的批注截图");
            });
          }
        };
      }
    }

    const jumpToThisNote = async () => {
      const targetEp = state.episodeFolders.find((e) => e.name === n.episodeName);
      if (!targetEp) {
        showToast(`未找到分集「${n.episodeName}」（请先载入对应剧集文件夹）`);
        return;
      }
      let clipIdx = n.clipFileName ? targetEp.clips.findIndex((c) => c.name === n.clipFileName) : -1;
      if (clipIdx < 0 && typeof n.clipIndex === "number" && n.clipIndex >= 0 && n.clipIndex < targetEp.clips.length) {
        clipIdx = n.clipIndex;
      }
      if (clipIdx < 0) clipIdx = 0;
      const targetClip = targetEp.clips[clipIdx];
      const targetSec = Math.max(0, (n.timeMs || 0) / 1000);

      state.activeNoteId = n.id;
      el.notesList.querySelectorAll(".note-card.active-jump").forEach((elCard) => {
        elCard.classList.remove("active-jump");
      });
      card.classList.add("active-jump");

      await seekToEpisodeClipTime(targetEp, clipIdx, targetSec, { autoPlay: true });
      showToast(
        `已定位：${targetEp.name}${targetClip ? ` · ${targetClip.name}` : ""} @ ${formatMsPrecise(n.timeMs)}`,
        2000
      );
    };

    card.querySelector(".note-jump").onclick = (e) => {
      e.stopPropagation();
      jumpToThisNote();
    };
    card.onclick = () => {
      jumpToThisNote();
    };
    card.querySelector(".btn-red").onclick = (e) => {
      e.stopPropagation();
      if (state.activeNoteId === n.id) state.activeNoteId = "";
      if (n.snapshotId) deleteSnapshotDataUrl(n.snapshotId);
      state.notes = state.notes.filter((x) => x.id !== n.id);
      renderEpisodeFolders();
      renderNotes();
      persistReview();
    };
    el.notesList.appendChild(card);
  });
}

function syncRedoScopeUi() {
  const ep = getActiveEpisode();
  const fullEpisode = Boolean(el.chkRedoFullEpisode && el.chkRedoFullEpisode.checked);
  const fullClip = !fullEpisode && Boolean(el.chkRedoFullClip && el.chkRedoFullClip.checked);

  if (el.redoRangeRow) {
    el.redoRangeRow.style.opacity = fullEpisode || fullClip ? "0.35" : "1";
    el.redoRangeRow.style.pointerEvents = fullEpisode || fullClip ? "none" : "auto";
  }

  if (fullEpisode && ep && el.redoTargetHint) {
    el.redoTargetHint.textContent = `${ep.name} · 整集全部 (${ep.clips.length}段)`;
    el.redoTargetHint.title = `${ep.name} 整集重做（共 ${ep.clips.length} 段）`;
  } else {
    updateRedoTargetHint();
  }
}

function saveCurrentRedo() {
  const ep = getActiveEpisode();
  const clip = getActiveClip();
  const fullEpisode = Boolean(el.chkRedoFullEpisode && el.chkRedoFullEpisode.checked);
  if (!ep || (!fullEpisode && !clip)) {
    showToast(fullEpisode ? "请先选择一集视频" : "请先打开视频片段");
    return;
  }
  const reason = el.redoInput.value.trim();
  const tags = Array.from(state.selectedRedoTags).join(", ");
  if (!reason && !tags) {
    showToast("请选择重做问题标签或输入重做要求");
    el.redoInput.focus();
    return;
  }

  const fullClip = !fullEpisode && Boolean(el.chkRedoFullClip.checked);
  const startMs = fullEpisode || fullClip ? 0 : Math.min(state.redoStartMs, state.redoEndMs);
  const endMs = fullEpisode
    ? 0
    : fullClip
    ? Math.round((clip.duration || 0) * 1000)
    : Math.max(state.redoStartMs, state.redoEndMs);

  const redoId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const redoSnap = state.draftRedoSnapDataUrl || captureVideoFrameDataUrl(el.player);
  let snapshotId = "";
  if (redoSnap) {
    snapshotId = `redo_${redoId}`;
    saveSnapshotDataUrl(snapshotId, redoSnap);
  }

  state.redos.push({
    id: redoId,
    episodeName: ep.name,
    clipFileName: fullEpisode ? `整集(${ep.clips.length}段)` : clip.name,
    clipIndex: fullEpisode ? -1 : state.activeClipIndex,
    fullEpisode,
    fullClip,
    startMs,
    endMs,
    tags,
    reason,
    snapshotId,
    done: false
  });

  ep.status = "needsfix";

  el.redoInput.value = "";
  state.draftRedoSnapDataUrl = "";
  renderDraftSnapshot("redo");
  el.chkRedoFullClip.checked = false;
  if (el.chkRedoFullEpisode) el.chkRedoFullEpisode.checked = false;
  syncRedoScopeUi();
  state.selectedRedoTags.clear();
  renderRedoTagChips();
  renderClipStrip();
  renderEpisodeFolders();
  renderRedos();
  renderCurrentEpisodeHealthCard();
  renderDramaBar();
  persistReview();
  showToast(
    fullEpisode
      ? `已添加【整集重做】标记：${ep.name}（共 ${ep.clips.length} 段）`
      : `已添加重做标记：${ep.name} / 第 ${state.activeClipIndex + 1} 段`
  );

  if (state.wasPlayingBeforeRedo) {
    state.wasPlayingBeforeRedo = false;
    el.player.play().catch(() => {});
  }
}

function renderRedos() {
  const activeEp = getActiveEpisode();
  const visible = state.redos.filter(
    (r) => !state.redosOnlyCurrent || (activeEp && r.episodeName === activeEp.name)
  );
  const epOrder = new Map(state.episodeFolders.map((e, i) => [e.name, i]));
  visible.sort((a, b) => {
    if (Boolean(a.done) !== Boolean(b.done)) return a.done ? 1 : -1;
    const oa = epOrder.has(a.episodeName) ? epOrder.get(a.episodeName) : 99999;
    const ob = epOrder.has(b.episodeName) ? epOrder.get(b.episodeName) : 99999;
    if (oa !== ob) return oa - ob;
    const ca = typeof a.clipIndex === "number" ? a.clipIndex : 0;
    const cb = typeof b.clipIndex === "number" ? b.clipIndex : 0;
    return ca !== cb ? ca - cb : (a.startMs || 0) - (b.startMs || 0);
  });

  const pendingTotal = state.redos.filter((r) => !r.done).length;
  el.badgeRedoCount.textContent = String(pendingTotal);
  el.redosTitle.textContent = `素材重做清单 (${visible.length})`;
  el.redoList.innerHTML = "";

  if (visible.length === 0) {
    el.redoList.innerHTML = `<div style="color:var(--muted); padding:18px 6px; text-align:center; line-height:1.6;">暂无重做标记<br />审素材时按 <b>R</b> 即可记录哪段哪几秒需要重跑</div>`;
    return;
  }

  visible.forEach((r) => {
    const card = document.createElement("div");
    card.className = "note-card redo-card" + (r.fullEpisode ? " full-ep" : "") + (r.done ? " done" : "");
    const titleLabel = r.fullEpisode
      ? `${escapeHtml(r.episodeName)} · 【整集重做】 ▶`
      : `${escapeHtml(r.episodeName)} · ${escapeHtml(r.clipFileName)} [${
          r.fullClip ? "整段重做" : `${formatMs(r.startMs)} ~ ${formatMs(r.endMs)}`
        }] ▶`;
    card.innerHTML = `
      <div class="note-head">
        <button class="note-jump redo-jump" title="${r.fullEpisode ? "跳到本集第 1 段开头" : "跳到该片段指定位置"}">${titleLabel}</button>
        <div style="display:flex; gap:4px; flex-shrink:0;">
          <button class="btn btn-xs ${r.done ? "btn-green" : ""}">${r.done ? "已重做 ✓" : "待重做"}</button>
          <button class="btn btn-red btn-xs">删除</button>
        </div>
      </div>
      ${r.tags ? `<div class="note-tags">[${escapeHtml(r.tags)}]</div>` : ""}
      ${
        r.snapshotId
          ? `<div class="note-body-with-snap"><img class="snap-thumb-card" data-snap-id="${escapeHtml(r.snapshotId)}" alt="截图" title="点击放大并画框标注" /><div class="note-text">${escapeHtml(r.reason || "（未填文字要求）")}</div></div>`
          : `<div class="note-text">${escapeHtml(r.reason || "（未填文字要求）")}</div>`
      }
    `;
    if (r.snapshotId) {
      const imgEl = card.querySelector(".snap-thumb-card");
      loadSnapshotDataUrl(r.snapshotId).then((url) => {
        if (url && imgEl) imgEl.src = url;
        else if (imgEl) imgEl.style.display = "none";
      });
      if (imgEl) {
        imgEl.onclick = async (e) => {
          e.stopPropagation();
          const curUrl = await loadSnapshotDataUrl(r.snapshotId);
          if (curUrl && annotatorCtrl) {
            annotatorCtrl.open(curUrl, async (merged) => {
              await saveSnapshotDataUrl(r.snapshotId, merged);
              imgEl.src = merged;
              showToast("已保存标注后的重做截图");
            });
          }
        };
      }
    }
    card.querySelector(".redo-jump").onclick = async () => {
      const ep = state.episodeFolders.find((e) => e.name === r.episodeName);
      if (!ep) {
        showToast(`未找到分集「${r.episodeName}」（请先载入对应剧集文件夹）`);
        return;
      }
      if (r.fullEpisode) {
        await seekToEpisodeClipTime(ep, 0, 0, { autoPlay: true });
        return;
      }
      let clipIdx = r.clipFileName ? ep.clips.findIndex((c) => c.name === r.clipFileName) : -1;
      if (clipIdx < 0 && typeof r.clipIndex === "number" && r.clipIndex >= 0 && r.clipIndex < ep.clips.length) {
        clipIdx = r.clipIndex;
      }
      if (clipIdx < 0) clipIdx = 0;
      const jumpSec = r.fullClip ? 0 : Math.max(0, (r.startMs || 0) / 1000);
      await seekToEpisodeClipTime(ep, clipIdx, jumpSec, { autoPlay: true });
    };
    const btns = card.querySelectorAll(".note-head .btn-xs");
    btns[0].onclick = () => {
      r.done = !r.done;
      renderClipStrip();
      renderEpisodeFolders();
      renderRedos();
      persistReview();
    };
    btns[1].onclick = () => {
      if (r.snapshotId) deleteSnapshotDataUrl(r.snapshotId);
      state.redos = state.redos.filter((x) => x.id !== r.id);
      renderClipStrip();
      renderEpisodeFolders();
      renderRedos();
      persistReview();
    };
    el.redoList.appendChild(card);
  });
}

async function copyTextToClipboard(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMsg, 3200);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast(okMsg, 3200);
  }
}

function copyReviewSummary() {
  if (state.episodeFolders.length === 0 && state.notes.length === 0) {
    showToast("暂无可复制的审片内容");
    return;
  }
  const lines = [];
  lines.push(`【短剧审片修改意见】项目：${state.rootName || "未命名"}`);
  const needs = state.episodeFolders.filter((e) => e.status === "needsfix").map((e) => e.name);
  const pass = state.episodeFolders.filter((e) => e.status === "approved").map((e) => e.name);
  if (needs.length) lines.push(`需修改分集：${needs.join("、")}`);
  if (pass.length) lines.push(`已通过分集：${pass.join("、")}`);
  lines.push("");

  const grouped = new Map();
  for (const n of state.notes) {
    if (!grouped.has(n.episodeName)) grouped.set(n.episodeName, []);
    grouped.get(n.episodeName).push(n);
  }
  for (const [epName, items] of grouped.entries()) {
    lines.push(`▼ ${epName}`);
    items.sort((a, b) => (a.clipIndex || 0) - (b.clipIndex || 0) || a.timeMs - b.timeMs);
    for (const item of items) {
      const tagStr = item.tags ? `[${item.tags}] ` : "";
      const clipStr = item.clipFileName ? `(${item.clipFileName}) ` : "";
      const mergedStr =
        typeof item.mergedTimeMs === "number" && item.mergedTimeMs > (item.timeMs || 0)
          ? `（整集 ${formatMsPrecise(item.mergedTimeMs)}）`
          : "";
      lines.push(`  - ${clipStr}${formatMsPrecise(item.timeMs)}${mergedStr} ${tagStr}${item.comment || ""}`);
    }
    lines.push("");
  }

  copyTextToClipboard(lines.join("\n").trim(), "已复制修改批注清单，可直接粘贴到微信 / 飞书！");
}

function copyRedoSummary() {
  const pending = state.redos.filter((r) => !r.done);
  if (pending.length === 0) {
    showToast("暂无待重做的素材标记");
    return;
  }
  const lines = [];
  lines.push(`【AI 素材重做清单（共 ${pending.length} 条待重跑）】项目：${state.rootName || "未命名"}`);
  lines.push("");

  const grouped = new Map();
  for (const r of pending) {
    if (!grouped.has(r.episodeName)) grouped.set(r.episodeName, []);
    grouped.get(r.episodeName).push(r);
  }
  for (const [epName, items] of grouped.entries()) {
    lines.push(`▼ ${epName}`);
    items.sort((a, b) => (a.clipIndex || 0) - (b.clipIndex || 0) || (a.startMs || 0) - (b.startMs || 0));
    for (const item of items) {
      const tagStr = item.tags ? `[${item.tags}] ` : "";
      if (item.fullEpisode) {
        lines.push(`  - 【整集重做】 ${tagStr}${item.reason || ""}`);
      } else {
        const rangeStr = item.fullClip ? "整段重做" : `${formatMs(item.startMs)}~${formatMs(item.endMs)}`;
        lines.push(`  - ${item.clipFileName} [${rangeStr}] ${tagStr}${item.reason || ""}`);
      }
    }
    lines.push("");
  }

  copyTextToClipboard(lines.join("\n").trim(), "已复制待重做清单，可直接发给剪辑 / AI 重跑！");
}

/* ---------------- Pure Target-Language SRT Export ---------------- */
function splitLongSubtitleText(text, maxChars, isCjk) {
  const clean = text.replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return [clean];

  const isWordChar = (ch) => /[A-Za-zÀ-ÖØ-öø-ÿ0-9]/.test(ch || "");
  const parts = [];
  let rest = clean;

  while (rest.length > maxChars) {
    let splitAt = -1;
    const minCut = Math.floor(maxChars * 0.45);
    const upper = Math.min(maxChars, rest.length - 1);

    if (isCjk) {
      // Prefer strong sentence terminators before weak pauses
      for (let i = upper; i >= minCut; i--) {
        if (/[。！？；]/.test(rest[i])) {
          splitAt = i + 1;
          break;
        }
      }
      if (splitAt <= 0) {
        for (let i = upper; i >= minCut; i--) {
          if (/[，、\s]/.test(rest[i])) {
            splitAt = i + 1;
            break;
          }
        }
      }
    } else {
      for (let i = upper; i >= minCut; i--) {
        if (/[\s,.;!?]/.test(rest[i])) {
          splitAt = i + 1;
          break;
        }
      }
    }

    if (splitAt <= 0) {
      splitAt = maxChars;
      // Avoid cutting inside an embedded Latin word / character name
      if (isWordChar(rest[splitAt - 1]) && isWordChar(rest[splitAt])) {
        let left = splitAt;
        while (left > minCut && isWordChar(rest[left - 1]) && isWordChar(rest[left])) left--;
        let right = splitAt;
        while (right < rest.length - 1 && isWordChar(rest[right - 1]) && isWordChar(rest[right])) right++;
        if (left >= minCut && !(isWordChar(rest[left - 1]) && isWordChar(rest[left]))) {
          splitAt = left;
        } else if (right < rest.length - 1 && right <= maxChars + 8) {
          splitAt = right;
        }
      }
    }

    const head = rest.slice(0, splitAt).trim();
    if (head) parts.push(head);
    rest = rest.slice(splitAt).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

function buildJianyingCues(rawCues, targetLang, jianyingOptimize) {
  const isCjkTarget = /^(zh|ja|ko)/i.test(targetLang);
  const maxChars = isCjkTarget ? 16 : 38;
  const out = [];

  // Pre-sort and clamp raw cues so adjacent cues never overlap before splitting
  const normalizedRaw = (rawCues || [])
    .map((c, idx) => ({
      startMs: Math.max(0, Math.round(Number(c?.startMs) || 0)),
      endMs: Math.max(0, Math.round(Number(c?.endMs) || 0)),
      text: String(c?.text || "").trim(),
      idx
    }))
    .filter((c) => c.text)
    .sort((a, b) => a.startMs - b.startMs || a.idx - b.idx);

  for (let i = 0; i < normalizedRaw.length; i++) {
    const cur = normalizedRaw[i];
    if (cur.endMs <= cur.startMs) cur.endMs = cur.startMs + 250;
    if (i + 1 < normalizedRaw.length && cur.endMs > normalizedRaw[i + 1].startMs) {
      cur.endMs = Math.max(cur.startMs + 150, normalizedRaw[i + 1].startMs);
    }
  }

  for (const c of normalizedRaw) {
    let txt = c.text;
    if (!jianyingOptimize) {
      out.push({ startMs: c.startMs, endMs: c.endMs, text: txt });
      continue;
    }

    txt = txt.replace(/[，。、；：,.;:]+$/g, "").trim();
    if (!txt) continue;

    const pieces = splitLongSubtitleText(txt, maxChars, isCjkTarget)
      .map((p) => p.replace(/[，。、；：,.;:]+$/g, "").trim())
      .filter(Boolean);

    if (pieces.length <= 1) {
      out.push({ startMs: c.startMs, endMs: c.endMs, text: pieces[0] || txt });
      continue;
    }

    // Distribute durations strictly inside c.startMs .. c.endMs so pieces never spill forward
    const totalChars = pieces.reduce((sum, p) => sum + p.length, 0) || 1;
    const totalDur = Math.max(pieces.length * 80, c.endMs - c.startMs);
    const minPieceDur = Math.min(200, Math.floor(totalDur / pieces.length));
    let cursorMs = c.startMs;

    pieces.forEach((p, idx) => {
      const isLast = idx === pieces.length - 1;
      const remainingPieces = pieces.length - 1 - idx;
      const maxAllowedEnd = c.endMs - remainingPieces * minPieceDur;
      const rawSliceDur = Math.round((totalDur * p.length) / totalChars);
      const pieceEnd = isLast
        ? c.endMs
        : Math.max(cursorMs + minPieceDur, Math.min(maxAllowedEnd, cursorMs + rawSliceDur));
      out.push({ startMs: cursorMs, endMs: Math.max(cursorMs + 80, pieceEnd), text: p });
      cursorMs = pieceEnd;
    });
  }

  // Final strict monotonic non-overlapping clamp pass
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].endMs > out[i + 1].startMs) {
      out[i].endMs = Math.max(out[i].startMs + 80, out[i + 1].startMs);
      if (out[i + 1].startMs < out[i].endMs) {
        out[i + 1].startMs = out[i].endMs;
      }
    }
  }

  return out;
}

function downloadTextFile(filename, content) {
  const blob = new Blob(["\uFEFF" + content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function prepareEpisodeCuesForExport(ep, { includeVideoDimensions = false } = {}) {
  const clipsWithMeta = [];
  for (let i = 0; i < ep.clips.length; i++) {
    const clip = ep.clips[i];
    if (
      (!clip.videoDurationConfirmed || (includeVideoDimensions && (!clip.videoWidth || !clip.videoHeight))) &&
      clip.file
    ) {
      const meta = await probeVideoMetaInBrowser(clip.file);
      if (meta.durationMs > 0) {
        clip.duration = meta.durationMs / 1000;
        clip.videoDurationConfirmed = true;
      }
      clip.videoWidth = meta.width;
      clip.videoHeight = meta.height;
    }
    if (clip.status === "idle") {
      await processClip(ep, clip, { isPriority: true });
    } else if (clip.promise) {
      await clip.promise;
    }
  }

  const targetLang = el.selTargetLang.value || "zh-CN";
  const sourceLang = el.selLang.value || "auto";

  // Retry any cue that failed translation before exporting
  const epScriptPairs = getScriptPairsForEpisode(ep);
  for (const clip of ep.clips) {
    const failedIndices = [];
    const retryLines = [];
    const retryMeta = [];
    (clip.cues || []).forEach((c, idx) => {
      if (!hasReadableTargetText(c.tr, c.orig, targetLang)) {
        failedIndices.push(idx);
        retryLines.push(c.orig);
        retryMeta.push({ start: c.start, end: c.end });
      }
    });
    if (retryLines.length > 0) {
      resetChannelHealth();
      const retried = await translateLines(retryLines, targetLang, null, sourceLang, {
        cueMeta: retryMeta,
        scriptPairs: epScriptPairs
      });
      failedIndices.forEach((cueIdx, rIdx) => {
        const val = retried[rIdx] || "";
        if (hasReadableTargetText(val, clip.cues[cueIdx].orig, targetLang)) {
          clip.cues[cueIdx].tr = val;
          clip.cues[cueIdx].trFailed = false;
        }
      });
    }
  }

  const mergedRawCues = [];
  let offsetMs = 0;
  let omittedForeignCount = 0;

  for (const clip of ep.clips) {
    const clipDurMs = Math.round((clip.duration || 0) * 1000);
    const effectiveClipLimitMs = clipDurMs > 0 ? clipDurMs : Infinity;
    let maxCueEndMs = 0;
    const clipCues = clip.cues || [];
    const clipEffRanges = clipCues.map((c) => {
      const eff = getEffectiveCueRange(c, effectiveClipLimitMs);
      if (eff.endMs > maxCueEndMs) maxCueEndMs = eff.endMs;
      return eff;
    });

    const effectiveDurMs = clipDurMs > 0 ? clipDurMs : Math.max(1000, maxCueEndMs);

    for (let i = 0; i < clipCues.length; i++) {
      const c = clipCues[i];
      const eff = clipEffRanges[i];
      if (!c.tr && targetLang.startsWith("zh")) {
        omittedForeignCount++;
        continue;
      }
      const outText = (c.tr || (!targetLang.startsWith("zh") ? c.orig : "")).trim();
      if (!outText) continue;

      const nextStartMs = i + 1 < clipEffRanges.length ? clipEffRanges[i + 1].startMs : Infinity;
      const startMs = offsetMs + eff.startMs;
      const maxEndLocal = Math.min(effectiveDurMs, nextStartMs);
      const endLocal = Math.min(maxEndLocal, Math.max(eff.startMs + 200, eff.endMs));
      const endMs = offsetMs + Math.max(eff.startMs + 100, endLocal);

      mergedRawCues.push({ startMs, endMs, text: outText });
    }

    clipsWithMeta.push({
      displayName: clip.name,
      file: clip.file,
      durationMs: effectiveDurMs,
      width: clip.videoWidth || 1080,
      height: clip.videoHeight || 1920
    });
    offsetMs += effectiveDurMs;
  }

  const finalCues = buildJianyingCues(mergedRawCues, targetLang, el.chkJianying.checked);
  return { finalCues, clipsWithMeta, offsetMs, omittedForeignCount, targetLang };
}

async function exportCurrentEpisodeSrt() {
  const ep = getActiveEpisode();
  if (!ep || ep.clips.length === 0) {
    showToast("请先载入并播放一集视频后再导出字幕");
    return;
  }

  el.btnExportEpisodeSrt.disabled = true;
  el.btnExportEpisodeSrt.textContent = "正在汇总本集字幕...";

  try {
    const { finalCues, offsetMs, omittedForeignCount, targetLang } = await prepareEpisodeCuesForExport(ep);
    if (finalCues.length === 0) {
      showToast("本集暂无可导出的有效译文字幕（可能无人声或翻译通道均超时）", 4200);
      return;
    }

    const srtBody = finalCues
      .map((c, idx) => `${idx + 1}\n${formatSrtTime(c.startMs)} --> ${formatSrtTime(c.endMs)}\n${c.text}\n`)
      .join("\n");

    const safeName = (ep.name || "episode").replace(/[\\/:*?"<>|]/g, "_");
    const fileName = `${safeName}_${targetLang}.srt`;
    downloadTextFile(fileName, srtBody);

    const warnTxt =
      omittedForeignCount > 0 ? `（已自动过滤 ${omittedForeignCount} 句未翻译原文）` : "";
    showToast(
      `已导出「${fileName}」共 ${finalCues.length} 句（总长 ${formatMs(offsetMs)}）${warnTxt}！`,
      4500
    );
  } catch (err) {
    showToast(`导出失败：${err?.message || err}`, 4000);
  } finally {
    el.btnExportEpisodeSrt.disabled = false;
    updateExportButtonLabel();
  }
}

/* ---------------- Browser One-Click Jianying Multi-Timeline Export ---------------- */
function getJyTargetDrama() {
  return state.dramas.find((d) => d.id === state.jyTargetDramaId) || getActiveDrama();
}

function renderJyDramaOptions() {
  if (!el.selJyDrama) return;
  el.selJyDrama.innerHTML = "";
  state.dramas.forEach((d) => {
    const opt = document.createElement("option");
    opt.value = d.id;
    const eps = d.id === state.activeDramaId ? state.episodeFolders : d.episodeFolders;
    const jyCnt = Object.keys(d.id === state.activeDramaId ? state.jyImportedEps : d.jyImportedEps || {}).length;
    opt.textContent = `${d.name} (${eps.length}集${jyCnt > 0 ? ` · 已导${jyCnt}集` : ""})`;
    el.selJyDrama.appendChild(opt);
  });
  const target = getJyTargetDrama();
  if (target) {
    state.jyTargetDramaId = target.id;
    el.selJyDrama.value = target.id;
  }
}

function applyJySelectionPreset(mode, drama = getJyTargetDrama()) {
  state.jySelectedEpNames.clear();
  if (!drama) {
    renderJyEpChecklist();
    return;
  }
  const eps = drama.id === state.activeDramaId ? state.episodeFolders : drama.episodeFolders || [];
  const activeEpId = drama.id === state.activeDramaId ? state.activeEpisodeId : drama.activeEpisodeId;
  const importedMap = (drama.id === state.activeDramaId ? state.jyImportedEps : drama.jyImportedEps) || {};

  if (mode === "all") {
    eps.forEach((e) => state.jySelectedEpNames.add(e.name));
  } else if (mode === "current") {
    const cur = eps.find((e) => e.id === activeEpId) || eps[0];
    if (cur) state.jySelectedEpNames.add(cur.name);
  } else if (mode === "approved") {
    eps.filter((e) => e.status === "approved").forEach((e) => state.jySelectedEpNames.add(e.name));
  } else if (mode === "unimported") {
    eps.filter((e) => !importedMap[e.name]).forEach((e) => state.jySelectedEpNames.add(e.name));
  }
  renderJyEpChecklist();
}

function renderJyEpChecklist() {
  if (!el.jyEpChecklist) return;
  const drama = getJyTargetDrama();
  el.jyEpChecklist.innerHTML = "";
  if (!drama) {
    el.jySelectedCount.textContent = "已选 0 集";
    return;
  }

  const eps = drama.id === state.activeDramaId ? state.episodeFolders : drama.episodeFolders || [];
  const importedMap = (drama.id === state.activeDramaId ? state.jyImportedEps : drama.jyImportedEps) || {};
  const activeEpId = drama.id === state.activeDramaId ? state.activeEpisodeId : drama.activeEpisodeId;

  eps.forEach((ep, idx) => {
    const checked = state.jySelectedEpNames.has(ep.name);
    const jyInfo = importedMap[ep.name];
    const badgeCls =
      ep.status === "approved" ? "st-approved" : ep.status === "needsfix" ? "st-needsfix" : "st-unreviewed";
    const badgeTxt = ep.status === "approved" ? "通过" : ep.status === "needsfix" ? "需改" : "未审";

    const row = document.createElement("label");
    row.className = "jy-ep-item";
    row.innerHTML = `
      <input type="checkbox" ${checked ? "checked" : ""} />
      <span class="jy-ep-name" title="${escapeHtml(ep.name)}">${idx + 1}. ${escapeHtml(ep.name)}${
      ep.id === activeEpId ? "（当前播放）" : ""
    }</span>
      <span class="jy-ep-pill ${badgeCls}">${badgeTxt}</span>
      <span class="ep-count-pill">${ep.clips.length}段</span>
      ${
        jyInfo
          ? `<span class="ep-jy-tag" title="上次已导入草稿：${escapeHtml(jyInfo.draftName || "")}">🎬 已导</span>`
          : ""
      }
    `;
    const cb = row.querySelector("input");
    cb.addEventListener("change", () => {
      if (cb.checked) state.jySelectedEpNames.add(ep.name);
      else state.jySelectedEpNames.delete(ep.name);
      el.jySelectedCount.textContent = `已选 ${state.jySelectedEpNames.size} 集`;
    });
    el.jyEpChecklist.appendChild(row);
  });

  el.jySelectedCount.textContent = `已选 ${state.jySelectedEpNames.size} 集`;
}

function updateJyModeHint() {
  const typedName = (el.txtJyDraftName.value || "").trim();
  const matched = state.jyExistingDrafts.find(
    (d) => d.name.toLowerCase() === typedName.toLowerCase()
  );
  if (!state.jyRootHandle) {
    el.jyModeHint.style.color = "var(--muted)";
    el.jyModeHint.textContent = "提示：请先点上方「📁 授权剪映草稿目录」，选一次剪映的 JianyingPro Drafts 文件夹。";
  } else if (matched) {
    el.jyModeHint.style.color = matched.isLocked ? "var(--amber-text)" : "var(--accent-text)";
    el.jyModeHint.textContent = matched.isLocked
      ? `⏳ 检测到剪映正在打开「${matched.name}」：点「开始导入剪映」后会原地自动等待，你切去剪映点一下左上角「首页」即可在 1 秒内自动完成追加！`
      : `✓ 已检测到同名剧集草稿「${matched.name}」（当前已有 ${matched.timelineCount} 条时间线），本次导入将自动在里面新增时间线，不覆盖旧剧集！`;
  } else {
    el.jyModeHint.style.color = "var(--amber-text)";
    el.jyModeHint.textContent = typedName
      ? `将新建剧集草稿「${typedName}」；以后再导后续分集时输入同一草稿名即可自动追加进同一草稿。`
      : "请输入草稿名称，或从上方下拉框选一个已有草稿。";
  }
}

async function refreshJianyingDrafts() {
  if (!state.jyRootHandle) return;
  try {
    const { drafts, detectedRootPath } = await listJianyingDraftsFromHandle(state.jyRootHandle);
    state.jyExistingDrafts = drafts || [];

    if (detectedRootPath && !el.txtJyDraftRoot.value.trim()) {
      el.txtJyDraftRoot.value = detectedRootPath;
      try {
        localStorage.setItem(JY_ROOT_PATH_KEY, detectedRootPath);
      } catch {
        // Ignore
      }
    }

    el.selJyExistingDraft.innerHTML = `<option value="">➕ 新建剧集草稿（输入下方名称）</option>`;
    for (const d of state.jyExistingDrafts) {
      const opt = document.createElement("option");
      opt.value = d.name;
      const lockMark = d.isLocked ? " 🔒打开中" : "";
      opt.textContent = `${d.name} (已有 ${d.timelineCount} 条时间线)${lockMark}`;
      el.selJyExistingDraft.appendChild(opt);
    }

    const curTyped = (el.txtJyDraftName.value || "").trim().toLowerCase();
    const matched = state.jyExistingDrafts.find((d) => d.name.toLowerCase() === curTyped);
    if (matched) {
      el.selJyExistingDraft.value = matched.name;
    }
  } catch (err) {
    el.jyResultBox.textContent = `扫描草稿目录失败：${err?.message || err}`;
  }
  updateJyModeHint();
}

async function pickJianyingDirectory() {
  if (!isFileSystemAccessSupported()) {
    if (el.jyCDriveHelp) el.jyCDriveHelp.open = true;
    showToast("当前浏览器不支持直接授权写入，请直接点「📦 免授权下载草稿包 (.zip)」", 4200);
    return false;
  }
  try {
    const handle = await window.showDirectoryPicker({
      id: "jianying-drafts",
      mode: "readwrite"
    });
    state.jyRootHandle = handle;
    await saveDraftRootHandle(handle);
    el.jyDirStatus.textContent = `已授权目录：${handle.name}`;
    el.jyDirStatus.style.color = "var(--green-text)";
    await refreshJianyingDrafts();
    return true;
  } catch (err) {
    if (err && err.name !== "AbortError") {
      if (el.jyCDriveHelp) el.jyCDriveHelp.open = true;
      el.jyResultBox.style.color = "var(--amber-text)";
      el.jyResultBox.innerHTML =
        `⚠️ 浏览器拒绝授权该目录（常见于 C 盘 <code>C:\\Users\\...\\AppData</code> 系统受保护路径）：${escapeHtml(err?.message || err)}<br />` +
        `你可以：① 直接点下方「<b>📦 免授权下载草稿包 (.zip)</b>」；或 ② 展开上方提示，把剪映草稿位置改到 <code>D:\\JianyingPro Drafts</code> / <code>C:\\JianyingDrafts</code>（或运行一行 Junction 映射命令）后再授权。`;
    }
    return false;
  }
}

async function openJianyingModal() {
  if (state.episodeFolders.length === 0) {
    showToast("请先载入剧集文件夹后再导入剪映");
    return;
  }

  syncActiveDramaToStore();
  el.jyResultBox.textContent = "";
  const activeDrama = getActiveDrama();
  state.jyTargetDramaId = activeDrama ? activeDrama.id : "";
  renderJyDramaOptions();

  const drama = getJyTargetDrama();
  const baseName = ((drama ? drama.name : state.rootName) || "短剧审片草稿").replace(/[\\/:*?"<>|]/g, "_");
  el.txtJyDraftName.value = `${baseName}_审片草稿`;
  applyJySelectionPreset("current", drama);

  try {
    const savedPath = localStorage.getItem(JY_ROOT_PATH_KEY) || "";
    if (savedPath && !el.txtJyDraftRoot.value.trim()) {
      el.txtJyDraftRoot.value = savedPath;
    }
  } catch {
    // Ignore
  }

  el.jianyingModal.classList.add("show");

  if (!isFileSystemAccessSupported()) {
    el.btnPickJyDir.disabled = true;
    el.btnStartJyExport.disabled = true;
    if (el.btnDownloadJyZip) el.btnDownloadJyZip.disabled = false;
    if (el.jyCDriveHelp) el.jyCDriveHelp.open = true;
    el.jyDirStatus.textContent = "当前浏览器不支持直接授权文件夹（可使用免授权 .zip 导出）";
    el.jyDirStatus.style.color = "var(--amber-text)";
    el.jyResultBox.style.color = "var(--accent-text)";
    el.jyResultBox.textContent = "当前浏览器暂不支持直接写入本地草稿目录；你可以直接点「📦 免授权下载草稿包 (.zip)」，解压后放入剪映草稿箱即可使用！";
    return;
  }

  el.btnPickJyDir.disabled = false;
  el.btnStartJyExport.disabled = false;
  if (el.btnDownloadJyZip) el.btnDownloadJyZip.disabled = false;
  el.jyResultBox.style.color = "var(--accent-text)";

  if (!state.jyRootHandle) {
    const stored = await loadDraftRootHandle();
    if (stored && (await ensureReadWritePermission(stored, false))) {
      state.jyRootHandle = stored;
    }
  }

  if (state.jyRootHandle) {
    el.jyDirStatus.textContent = `已授权目录：${state.jyRootHandle.name}`;
    el.jyDirStatus.style.color = "var(--green-text)";
    const importedAt = Date.now();
    if (targetDrama) {
      targetDrama.jyImportedEps = targetDrama.jyImportedEps || {};
      targetEps.forEach((ep) => {
        targetDrama.jyImportedEps[ep.name] = { draftName: res.draftName, importedAt };
      });
      if (targetDrama.id === state.activeDramaId) {
        state.jyImportedEps = targetDrama.jyImportedEps;
      }
      saveDramaToHistory(targetDrama);
      renderEpisodeFolders();
      renderDramaBar();
      renderJyEpChecklist();
    }

    await refreshJianyingDrafts();
  } else {
    el.jyDirStatus.textContent = "尚未授权目录（点击左侧按钮选一次 JianyingPro Drafts）";
    el.jyDirStatus.style.color = "var(--muted)";
    updateJyModeHint();
  }
}

async function startJianyingExport() {
  if (!isFileSystemAccessSupported()) return;

  if (!state.jyRootHandle) {
    const ok = await pickJianyingDirectory();
    if (!ok) return;
  } else {
    const granted = await ensureReadWritePermission(state.jyRootHandle, true);
    if (!granted) {
      el.jyResultBox.style.color = "var(--red-text)";
      el.jyResultBox.textContent = "需要读写剪映草稿目录的权限，请重新点击授权。";
      return;
    }
  }

  const rootPathText = (el.txtJyDraftRoot.value || "").trim();
  try {
    localStorage.setItem(JY_ROOT_PATH_KEY, rootPathText);
  } catch {
    // Ignore
  }

  const draftName = (el.txtJyDraftName.value || "").trim() || "短剧审片草稿";
  const targetDrama = getJyTargetDrama();
  const dramaEps = targetDrama
    ? targetDrama.id === state.activeDramaId
      ? state.episodeFolders
      : targetDrama.episodeFolders
    : [];
  const targetEps = dramaEps.filter((e) => state.jySelectedEpNames.has(e.name));
  if (targetEps.length === 0) {
    showToast("请至少勾选 1 个要导入的集数");
    return;
  }

  el.btnStartJyExport.disabled = true;
  el.btnStartJyExport.textContent = "正在生成剪映草稿...";
  el.jyResultBox.style.color = "var(--accent-text)";

  try {
    const preparedEpisodes = [];
    for (let i = 0; i < targetEps.length; i++) {
      const ep = targetEps[i];
      el.jyResultBox.textContent = `正在准备第 ${i + 1}/${targetEps.length} 集字幕与视频信息：${ep.name}...`;
      const { finalCues, clipsWithMeta } = await prepareEpisodeCuesForExport(ep, {
        includeVideoDimensions: true
      });
      preparedEpisodes.push({
        name: ep.name,
        clips: clipsWithMeta,
        cues: finalCues
      });
    }

    if (await isDraftLockedInHandle(state.jyRootHandle, draftName)) {
      state.jyWaitAbort = new AbortController();
      el.btnCancelJyWait.style.display = "inline-block";
      el.btnStartJyExport.textContent = "等待剪映解锁中...";
      await waitForDraftUnlock(state.jyRootHandle, draftName, {
        pollMs: 1000,
        signal: state.jyWaitAbort.signal,
        onTick: (sec) => {
          el.jyResultBox.style.color = "var(--amber-text)";
          el.jyResultBox.innerHTML = `⏳ 检测到剪映正在打开草稿「<b>${escapeHtml(draftName)}</b>」（已等待 ${sec} 秒）…<br />请切到剪映点左上角<b>「首页」</b>退回草稿箱，网页检测到解锁后 1 秒内会自动完成追加！`;
        }
      });
      el.btnCancelJyWait.style.display = "none";
      state.jyWaitAbort = null;
      el.jyResultBox.style.color = "var(--accent-text)";
      el.btnStartJyExport.textContent = "正在生成剪映草稿...";
    }

    const res = await exportToJianyingFromBrowser({
      rootHandle: state.jyRootHandle,
      rootPathText,
      draftName,
      episodes: preparedEpisodes,
      appendIfExists: true,
      onProgress: (msg) => {
        el.jyResultBox.textContent = msg;
      }
    });

    const isAppended = res.action === "appended";
    const pathTip = rootPathText
      ? ""
      : "<br /><span style='color:var(--amber-text);'>提示：未填草稿箱本地路径时，若剪映提示链接素材，指向草稿内 Resources 目录即可（填入一次路径后永久免链接）。</span>";

    el.jyResultBox.style.color = "var(--green-text)";
    el.jyResultBox.innerHTML = isAppended
      ? `✅ 已成功往剪映草稿「<b>${escapeHtml(res.draftName)}</b>」追加 <b>${res.addedTimelineCount}</b> 条新时间线！<br />草稿内现有时间线总数：<b>${res.timelineCount}</b> 条（本次共写入 ${res.totalClips} 段视频、${res.totalCues} 句译文字幕）。<br />打开剪映（如开着请先退回首页重进），即可在同一草稿顶部切换各集时间线！${pathTip}`
      : `✅ 已成功创建剪映草稿「<b>${escapeHtml(res.draftName)}</b>」！<br />共生成 <b>${res.timelineCount}</b> 条独立时间线（${res.totalClips} 段视频、${res.totalCues} 句译文字幕）。<br />下次导入下一集时选同一草稿即可自动追加时间线！${pathTip}`;

    const importedAt = Date.now();
    if (targetDrama) {
      targetDrama.jyImportedEps = targetDrama.jyImportedEps || {};
      targetEps.forEach((ep) => {
        targetDrama.jyImportedEps[ep.name] = { draftName: res.draftName, importedAt };
      });
      if (targetDrama.id === state.activeDramaId) {
        state.jyImportedEps = targetDrama.jyImportedEps;
      }
      saveDramaToHistory(targetDrama);
      renderEpisodeFolders();
      renderDramaBar();
      renderJyEpChecklist();
    }

    await refreshJianyingDrafts();
    showToast(
      isAppended
        ? `已追加进剪映草稿「${res.draftName}」（现有 ${res.timelineCount} 条时间线）`
        : `已生成剪映草稿「${res.draftName}」（共 ${res.timelineCount} 条时间线）`,
      4500
    );
  } catch (err) {
    if (err && err.name === "AbortError") {
      el.jyResultBox.style.color = "var(--muted)";
      el.jyResultBox.textContent = "已取消等待导入。";
    } else {
      el.jyResultBox.style.color = "var(--red-text)";
      el.jyResultBox.textContent = `导入失败：${err?.message || err}`;
      showToast(`导入剪映失败：${err?.message || err}`, 4200);
    }
  } finally {
    if (state.jyWaitAbort) {
      state.jyWaitAbort = null;
    }
    el.btnCancelJyWait.style.display = "none";
    el.btnStartJyExport.disabled = false;
    el.btnStartJyExport.textContent = "开始导入剪映";
  }
}

async function startJianyingZipDownload() {
  const draftName = (el.txtJyDraftName.value || "").trim() || "短剧审片草稿";
  const targetDrama = getJyTargetDrama();
  const dramaEps = targetDrama
    ? targetDrama.id === state.activeDramaId
      ? state.episodeFolders
      : targetDrama.episodeFolders
    : [];
  const targetEps = dramaEps.filter((e) => state.jySelectedEpNames.has(e.name));
  if (targetEps.length === 0) {
    showToast("请至少勾选 1 个要导出的集数");
    return;
  }

  const rootPathText = (el.txtJyDraftRoot.value || "").trim();
  if (el.btnDownloadJyZip) {
    el.btnDownloadJyZip.disabled = true;
    el.btnDownloadJyZip.textContent = "正在打包草稿...";
  }
  el.btnStartJyExport.disabled = true;
  el.jyResultBox.style.color = "var(--accent-text)";

  try {
    const preparedEpisodes = [];
    for (let i = 0; i < targetEps.length; i++) {
      const ep = targetEps[i];
      el.jyResultBox.textContent = `正在准备第 ${i + 1}/${targetEps.length} 集字幕与视频信息：${ep.name}...`;
      const { finalCues, clipsWithMeta } = await prepareEpisodeCuesForExport(ep, {
        includeVideoDimensions: true
      });
      preparedEpisodes.push({
        name: ep.name,
        clips: clipsWithMeta,
        cues: finalCues
      });
    }

    const res = await exportJianyingZipBlob({
      rootPathText,
      draftName,
      episodes: preparedEpisodes,
      onProgress: (msg) => {
        el.jyResultBox.textContent = msg;
      }
    });

    const url = URL.createObjectURL(res.blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = res.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);

    el.jyResultBox.style.color = "var(--green-text)";
    el.jyResultBox.innerHTML =
      `✅ 已开始下载免授权剪映草稿包「<b>${escapeHtml(res.fileName)}</b>」（<b>${res.timelineCount}</b> 条独立时间线 · ${res.totalClips} 段视频 · ${res.totalCues} 句译文字幕）！<br />` +
      `解压后将整个「<b>${escapeHtml(res.draftName)}</b>」文件夹放入剪映草稿箱目录（或改到 D 盘后打开），重启剪映首页即可直接编辑。`;

    const importedAt = Date.now();
    if (targetDrama) {
      targetDrama.jyImportedEps = targetDrama.jyImportedEps || {};
      targetEps.forEach((ep) => {
        targetDrama.jyImportedEps[ep.name] = { draftName: res.draftName, importedAt };
      });
      if (targetDrama.id === state.activeDramaId) {
        state.jyImportedEps = targetDrama.jyImportedEps;
      }
      saveDramaToHistory(targetDrama);
      renderEpisodeFolders();
      renderDramaBar();
      renderJyEpChecklist();
    }
    showToast(`已导出免授权剪映草稿包：${res.fileName}`, 4500);
  } catch (err) {
    el.jyResultBox.style.color = "var(--red-text)";
    el.jyResultBox.textContent = `打包下载失败：${err?.message || err}`;
    showToast(`打包剪映草稿失败：${err?.message || err}`, 4200);
  } finally {
    if (el.btnDownloadJyZip) {
      el.btnDownloadJyZip.disabled = false;
      el.btnDownloadJyZip.textContent = "📦 免授权下载草稿包 (.zip)";
    }
    el.btnStartJyExport.disabled = !isFileSystemAccessSupported();
  }
}

/* ---------------- Drag & Drop + File Inputs ---------------- */
function bindDragAndDrop() {
  el.videoWrap.addEventListener("dragover", (e) => {
    if (state.draggingEpisodeId) {
      e.preventDefault();
      e.stopPropagation();
      const ep = state.episodeFolders.find((x) => x.id === state.draggingEpisodeId);
      el.playerDropHintText.textContent = ep
        ? `松开鼠标：按顺序连播「${ep.name}」（共 ${ep.clips.length} 段）`
        : "松开鼠标：按顺序连播这一集";
      el.videoWrap.classList.add("player-drop-active");
    }
  });

  el.videoWrap.addEventListener("dragleave", () => {
    if (state.draggingEpisodeId) {
      el.videoWrap.classList.remove("player-drop-active");
    }
  });

  el.videoWrap.addEventListener("drop", (e) => {
    const epId = state.draggingEpisodeId || (e.dataTransfer && e.dataTransfer.getData("text/x-episode-id"));
    if (epId) {
      e.preventDefault();
      e.stopPropagation();
      state.draggingEpisodeId = "";
      el.videoWrap.classList.remove("player-drop-active");
      const ep = state.episodeFolders.find((x) => x.id === epId);
      if (ep) loadAndPlayEpisode(ep, 0);
    }
  });

  window.addEventListener("dragenter", (e) => {
    if (state.draggingEpisodeId || state.draggingClipIndex >= 0) return;
    e.preventDefault();
    state.dragCounter++;
    const insidePlayer = Boolean(e.target && el.videoWrap.contains(e.target));
    el.dropOverlayTitle.textContent = insidePlayer
      ? "松开鼠标：载入并立即播放"
      : "松开鼠标：载入分集文件夹或双语剧本 (.docx / .pdf / .txt)";
    el.dropOverlay.classList.add("show");
  });

  window.addEventListener("dragover", (e) => {
    if (state.draggingEpisodeId || state.draggingClipIndex >= 0) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });

  window.addEventListener("dragleave", (e) => {
    if (state.draggingEpisodeId || state.draggingClipIndex >= 0) return;
    e.preventDefault();
    state.dragCounter = Math.max(0, state.dragCounter - 1);
    if (state.dragCounter === 0) el.dropOverlay.classList.remove("show");
  });

  window.addEventListener("drop", async (e) => {
    if (state.draggingEpisodeId || state.draggingClipIndex >= 0) return;
    e.preventDefault();
    state.dragCounter = 0;
    el.dropOverlay.classList.remove("show");

    const droppedOnPlayer = Boolean(e.target && el.videoWrap.contains(e.target));
    const { dramas, scriptFiles } = await parseDroppedItemsWithScripts(e.dataTransfer);
    if (dramas.length === 0 && scriptFiles.length > 0) {
      const bestScript = pickBestScriptFile(scriptFiles) || scriptFiles[0];
      await importBilingualScriptFile(bestScript, { openModalIfNoEpisode: true });
      return;
    }
    const isSingleEp = dramas.length === 1 && dramas[0].episodes.length === 1;
    await addOrUpdateDramas(dramas, {
      autoPlayFirst: droppedOnPlayer || isSingleEp,
      autoTranslateFirst: droppedOnPlayer || isSingleEp
    });
    let boundActive = false;
    for (const d of dramas) {
      if (d?.scriptFile) {
        const ok = await importBilingualScriptFile(d.scriptFile, {
          silentNoMatch: true,
          targetDramaName: d.name
        });
        if (ok && d.name === state.rootName) boundActive = true;
      }
    }
    if (!boundActive && scriptFiles.length > 0) {
      const autoScript = pickBestScriptFile(scriptFiles);
      if (autoScript) {
        await importBilingualScriptFile(autoScript, { silentNoMatch: true });
      }
    }
  });
}

/* ---------------- Event Wiring & Init ---------------- */
function bindEvents() {
  el.btnPickFolder.onclick = pickRootFolder;
  el.btnEmptyFolder.onclick = pickRootFolder;
  el.btnPickFile.onclick = () => {
    el.inputFiles.value = "";
    el.inputFiles.click();
  };
  el.btnEmptyFile.onclick = () => {
    el.inputFiles.value = "";
    el.inputFiles.click();
  };

  el.inputRootFolder.addEventListener("change", async () => {
    if (el.inputRootFolder.files && el.inputRootFolder.files.length > 0) {
      const dramas = parseFileListMulti(el.inputRootFolder.files);
      const resumeName = state.pendingHistoryResumeName;
      state.pendingHistoryResumeName = "";
      let preferredEp = "";
      if (resumeName) {
        el.historyModal.classList.remove("show");
        preferredEp = getSavedDramaRecord(resumeName).lastEpisodeName || "";
      }
      const isSingleEp = dramas.length === 1 && dramas[0].episodes.length === 1;
      await addOrUpdateDramas(dramas, {
        autoPlayFirst: isSingleEp,
        preferredEpisodeName: preferredEp,
        autoTranslateFirst: isSingleEp
      });
      for (const d of dramas) {
        if (d?.scriptFile) {
          await importBilingualScriptFile(d.scriptFile, {
            silentNoMatch: true,
            targetDramaName: d.name
          });
        }
      }
      el.inputRootFolder.value = "";
    }
  });

  el.inputFiles.addEventListener("change", async () => {
    if (el.inputFiles.files && el.inputFiles.files.length > 0) {
      const files = Array.from(el.inputFiles.files);
      const scriptOnly = files.every((f) => isScriptFileName(f.name));
      if (scriptOnly) {
        const bestScript = pickBestScriptFile(files) || files[0];
        await importBilingualScriptFile(bestScript, { openModalIfNoEpisode: true });
        el.inputFiles.value = "";
        return;
      }
      const scriptFiles = files.filter((f) => isScriptFileName(f.name));
      const firstMedia = files.find((f) => !isScriptFileName(f.name)) || files[0];
      const firstName = firstMedia.name.replace(/\.[^.]+$/, "");
      const dramas = parseFileListMulti(files, `单集片段_${firstName}`);
      await addOrUpdateDramas(dramas, { autoPlayFirst: true, autoTranslateFirst: true });
      const autoScript = pickBestScriptFile(scriptFiles);
      if (autoScript) {
        await importBilingualScriptFile(autoScript, { silentNoMatch: true });
      }
      el.inputFiles.value = "";
    }
  });

  el.btnOpenHistory.addEventListener("click", openHistoryModal);
  el.btnCloseHistoryModal.addEventListener("click", () => el.historyModal.classList.remove("show"));
  el.historyModal.addEventListener("click", (e) => {
    if (e.target === el.historyModal) el.historyModal.classList.remove("show");
  });
  el.btnClearAllHistory.addEventListener("click", async () => {
    const items = getSortedHistoryList();
    if (items.length === 0) return;
    if (!window.confirm(`确定要清空全部 ${items.length} 部剧的历史审片记录吗？（不会删除你硬盘里的视频文件）`)) return;
    for (const rec of items) {
      try {
        localStorage.removeItem(REVIEW_KEY_PREFIX + rec.name);
      } catch {
        // Ignore
      }
      await deleteDramaDirHandle(rec.name);
    }
    saveHistoryMap({});
    updateHistoryUI();
    showToast("已清空全部历史审片记录");
  });

  el.inputAppendClips.addEventListener("change", () => {
    if (el.inputAppendClips.files && el.inputAppendClips.files.length > 0) {
      appendClipsToActiveEpisode(el.inputAppendClips.files);
      el.inputAppendClips.value = "";
    }
  });

  if (el.btnToggleLayout) {
    el.btnToggleLayout.addEventListener("click", () => {
      const nextMode = state.layoutMode === "vertical" ? "horizontal" : "vertical";
      applyLayoutMode(nextMode, true);
      showToast(nextMode === "vertical" ? "已切换为 9:16 竖屏影院大窗" : "已切换为传统横屏布局", 2200);
    });
  }
  el.selTheme.addEventListener("change", () => applyTheme(el.selTheme.value, true));

  el.selSubMode.addEventListener("change", () => {
    state.lastSubKey = "";
    savePrefs();
    updateSubtitleOverlay();
  });

  el.rngFontSize.addEventListener("input", () => {
    applySubtitleVisualPrefs();
    savePrefs();
  });
  el.rngBottom.addEventListener("input", () => {
    applySubtitleVisualPrefs();
    savePrefs();
  });
  el.btnSolidMask.addEventListener("click", () => {
    state.solidMask = !state.solidMask;
    applySubtitleVisualPrefs();
    savePrefs();
  });

  if (el.btnSubOffsetMinus) {
    el.btnSubOffsetMinus.addEventListener("click", () => setSubOffsetMs((state.subOffsetMs || 0) - 100));
  }
  if (el.btnSubOffsetPlus) {
    el.btnSubOffsetPlus.addEventListener("click", () => setSubOffsetMs((state.subOffsetMs || 0) + 100));
  }
  if (el.btnSubOffsetReset) {
    el.btnSubOffsetReset.addEventListener("click", () => setSubOffsetMs(0));
  }

  if (el.chkVocalEnhance) {
    el.chkVocalEnhance.addEventListener("change", () => {
      savePrefs();
      const on = el.chkVocalEnhance.checked;
      showToast(
        `${on ? "已开启🎙️ 人声增强（滤除低频 BGM）" : "已关闭人声增强"}，新片段或点「重译」即按此音轨重新识别`,
        2800
      );
    });
  }
  if (el.chkForceWasm) {
    el.chkForceWasm.addEventListener("change", () => {
      savePrefs();
      const on = el.chkForceWasm.checked;
      setAiStatus(on ? "待切换 CPU (WASM) 稳态" : "待切换自动加速");
      showToast(
        `${on ? "已开启 CPU (WASM) 稳态推理（避开显卡精度漂移）" : "已恢复自动硬件加速"}，新片段或点「重译」时生效`,
        2800
      );
    });
  }
  el.chkMirror.addEventListener("change", savePrefs);
  el.chkAutoChain.addEventListener("change", savePrefs);
  if (el.chkAutoNextEp) {
    el.chkAutoNextEp.addEventListener("change", () => {
      savePrefs();
      if (el.chkAutoNextEp.checked && state.pipelineAnchorEpId) {
        ensureTranslationScheduler();
      }
    });
  }
  el.chkJianying.addEventListener("change", savePrefs);
  el.chkSubAutoScroll.addEventListener("change", () => {
    savePrefs();
    if (el.chkSubAutoScroll.checked) {
      const activeItem = el.subRailList.querySelector(".sub-rail-item.active");
      if (activeItem) scrollSubRailItemToCenter(el.subRailList, activeItem, true);
    }
  });

  el.selLang.addEventListener("change", () => {
    savePrefs();
    const ep = getActiveEpisode();
    if (ep) {
      for (const c of ep.clips || []) {
        if (c.file) void deleteClipSubtitleCache(buildClipFileFingerprint(c.file));
        c._bypassDiskCache = true;
      }
      startEpisodePipeline(ep, { retranslateOnly: false, forceReset: true });
    }
  });
  el.selModel.addEventListener("change", async () => {
    if (el.selModel.value === "local-whisper-cpp") {
      const st = await probeLocalNativeAsr();
      if (!st.ready) {
        openNativeAsrModal();
      }
    }
    savePrefs();
    const ep = getActiveEpisode();
    if (ep) {
      for (const c of ep.clips || []) {
        if (c.file) void deleteClipSubtitleCache(buildClipFileFingerprint(c.file));
        c._bypassDiskCache = true;
      }
      startEpisodePipeline(ep, { retranslateOnly: false, forceReset: true });
    }
  });

  if (el.btnNativeAsrModal) {
    el.btnNativeAsrModal.addEventListener("click", openNativeAsrModal);
  }
  if (el.btnCheckNativeAsr) {
    el.btnCheckNativeAsr.addEventListener("click", () => probeLocalNativeAsr());
  }
  if (el.btnCloseNativeAsrModal) {
    el.btnCloseNativeAsrModal.addEventListener("click", () => {
      stopNativeAsrPolling();
      el.nativeAsrModal.classList.remove("show");
    });
  }
  if (el.nativeAsrModal) {
    el.nativeAsrModal.addEventListener("click", (e) => {
      if (e.target === el.nativeAsrModal) {
        stopNativeAsrPolling();
        el.nativeAsrModal.classList.remove("show");
      }
    });
  }
  if (el.btnEnableNativeAsr) {
    el.btnEnableNativeAsr.addEventListener("click", () => {
      el.selModel.value = "local-whisper-cpp";
      savePrefs();
      stopNativeAsrPolling();
      el.nativeAsrModal.classList.remove("show");
      showToast("⚡ 已切换为本地极速 whisper.cpp 识别！", 2600);
      const ep = getActiveEpisode();
      if (ep) startEpisodePipeline(ep, { retranslateOnly: false, forceReset: true });
    });
  }
  if (el.btnInstallNativeAsr) {
    el.btnInstallNativeAsr.addEventListener("click", async () => {
      el.btnInstallNativeAsr.disabled = true;
      try {
        await fetch("http://127.0.0.1:18768/api/install-native-asr", { method: "POST" });
        if (nativeAsrInstallTimer) clearInterval(nativeAsrInstallTimer);
        nativeAsrInstallTimer = setInterval(async () => {
          try {
            const r = await fetch("http://127.0.0.1:18768/api/install-native-asr-status");
            const d = await r.json();
            const st = d?.state || {};
            if (el.nativeAsrProgFill) el.nativeAsrProgFill.style.width = `${st.percent || 0}%`;
            if (el.nativeAsrProgText) el.nativeAsrProgText.textContent = st.message || "";
            if (st.status === "done") {
              clearInterval(nativeAsrInstallTimer);
              nativeAsrInstallTimer = null;
              el.btnInstallNativeAsr.disabled = false;
              await probeLocalNativeAsr();
            } else if (st.status === "error") {
              clearInterval(nativeAsrInstallTimer);
              nativeAsrInstallTimer = null;
              el.btnInstallNativeAsr.disabled = false;
            }
          } catch {
            // Keep retrying
          }
        }, 1000);
      } catch (err) {
        el.btnInstallNativeAsr.disabled = false;
        showToast(`启动下载失败：${err?.message || err}`, 3600);
      }
    });
  }
  el.selTargetLang.addEventListener("change", () => {
    savePrefs();
    updateExportButtonLabel();
    const ep = getActiveEpisode();
    if (ep) {
      const canRetranslateOnly = ep.clips.every(
        (c) => c.status === "done" && Array.isArray(c.cues)
      );
      startEpisodePipeline(ep, { retranslateOnly: canRetranslateOnly, forceReset: true });
    }
  });

  el.btnPreloadModel.addEventListener("click", preloadModel);

  const updateLlmButtonUi = () => {
    if (!el.btnLlmSettings) return;
    const cfg = getLlmConfig();
    const active = isLlmActive(cfg);
    if (active) {
      const shortM = cfg.model.split("/").pop();
      el.btnLlmSettings.textContent = `✨ AI精翻: ${shortM}`;
      el.btnLlmSettings.classList.add("btn-active");
    } else {
      el.btnLlmSettings.textContent = "✨ AI精翻: 关";
      el.btnLlmSettings.classList.remove("btn-active");
    }
  };

  const openLlmModal = () => {
    if (!el.llmModal) return;
    const cfg = getLlmConfig();
    el.chkLlmEnabled.checked = cfg.enabled;
    el.selLlmProvider.value = cfg.provider || "deepseek";
    el.inpLlmUrl.value = cfg.apiUrl || "";
    el.inpLlmModel.value = cfg.model || "";
    el.inpLlmKey.value = cfg.apiKey || "";
    el.inpLlmKey.type = "password";
    el.btnToggleLlmKeyVis.textContent = "显示";
    el.inpLlmGlossary.value = cfg.glossary || "";
    el.inpLlmStyle.value = cfg.styleHint || "";
    el.llmTestResult.style.display = "none";
    el.llmTestResult.textContent = "";
    el.llmTestResult.className = "llm-test-box";
    el.llmModal.classList.add("show");
  };

  if (el.btnLlmSettings) {
    el.btnLlmSettings.addEventListener("click", openLlmModal);
  }
  if (el.btnCloseLlmModal) {
    el.btnCloseLlmModal.addEventListener("click", () => el.llmModal.classList.remove("show"));
  }
  if (el.llmModal) {
    el.llmModal.addEventListener("click", (e) => {
      if (e.target === el.llmModal) el.llmModal.classList.remove("show");
    });
  }
  if (el.selLlmProvider) {
    el.selLlmProvider.addEventListener("change", () => {
      const preset = LLM_PRESETS[el.selLlmProvider.value];
      if (preset && el.selLlmProvider.value !== "custom") {
        el.inpLlmUrl.value = preset.apiUrl;
        el.inpLlmModel.value = preset.model;
      }
    });
  }
  if (el.btnToggleLlmKeyVis) {
    el.btnToggleLlmKeyVis.addEventListener("click", () => {
      const show = el.inpLlmKey.type === "password";
      el.inpLlmKey.type = show ? "text" : "password";
      el.btnToggleLlmKeyVis.textContent = show ? "隐藏" : "显示";
    });
  }
  if (el.btnClearLlmKey) {
    el.btnClearLlmKey.addEventListener("click", () => {
      el.inpLlmKey.value = "";
      el.chkLlmEnabled.checked = false;
      saveLlmConfig({ apiKey: "", enabled: false });
      updateLlmButtonUi();
      el.llmTestResult.style.display = "none";
      showToast("已清空本地 AI Key 并切回免费 Google 跨句合译");
    });
  }
  if (el.btnTestLlm) {
    el.btnTestLlm.addEventListener("click", async () => {
      el.btnTestLlm.disabled = true;
      el.btnTestLlm.textContent = "测试中...";
      el.llmTestResult.style.display = "block";
      el.llmTestResult.className = "llm-test-box";
      el.llmTestResult.textContent = "正在发送 2 句短剧测试台词到所选模型...";
      const res = await testLlmConnection({
        provider: el.selLlmProvider.value,
        apiUrl: el.inpLlmUrl.value,
        model: el.inpLlmModel.value,
        apiKey: el.inpLlmKey.value,
        glossary: el.inpLlmGlossary.value,
        styleHint: el.inpLlmStyle.value
      });
      el.btnTestLlm.disabled = false;
      el.btnTestLlm.textContent = "🔌 测试连通";
      if (res.ok) {
        el.llmTestResult.className = "llm-test-box is-ok";
        el.llmTestResult.innerHTML = `✅ 连通成功（耗时 ${res.latencyMs}ms）<br />• 西语测试：「${escapeHtml(
          res.samples[0]
        )}」<br />• 英语测试：「${escapeHtml(res.samples[1])}」`;
      } else {
        el.llmTestResult.className = "llm-test-box is-err";
        el.llmTestResult.textContent = `❌ 连通失败：${res.error}（请核对接口地址、模型名、API Key 或跨域支持）`;
      }
    });
  }
  if (el.btnSaveLlmModal) {
    el.btnSaveLlmModal.addEventListener("click", () => {
      const wantEnable = el.chkLlmEnabled.checked;
      const key = el.inpLlmKey.value.trim();
      if (wantEnable && !key) {
        el.llmTestResult.style.display = "block";
        el.llmTestResult.className = "llm-test-box is-err";
        el.llmTestResult.textContent = "⚠️ 启用 AI 精翻需要先填写 API Key；如暂不使用，请取消上方勾选再保存。";
        return;
      }
      const saved = saveLlmConfig({
        enabled: wantEnable,
        provider: el.selLlmProvider.value,
        apiUrl: el.inpLlmUrl.value,
        model: el.inpLlmModel.value,
        apiKey: key,
        glossary: el.inpLlmGlossary.value,
        styleHint: el.inpLlmStyle.value
      });
      updateLlmButtonUi();
      el.llmModal.classList.remove("show");
      showToast(
        isLlmActive(saved)
          ? `✨ AI 精翻已启用 (${saved.model})！新集自动生效，当前集点「重译当前段 / 重译本集」即可重译`
          : "已保存设置（当前使用免费 Google 跨句合译通道）",
        3800
      );
    });
  }
  el._updateLlmButtonUi = updateLlmButtonUi;

  if (el.btnScriptCompare) {
    el.btnScriptCompare.addEventListener("click", openScriptModal);
  }
  if (el.btnPickScriptFile) {
    el.btnPickScriptFile.addEventListener("click", () => {
      el.inputScriptFile.value = "";
      el.inputScriptFile.click();
    });
  }
  if (el.inputScriptFile) {
    el.inputScriptFile.addEventListener("change", async () => {
      const f = el.inputScriptFile.files && el.inputScriptFile.files[0];
      el.inputScriptFile.value = "";
      if (f) await importBilingualScriptFile(f);
    });
  }
  if (el.btnApplyScriptToEp) {
    el.btnApplyScriptToEp.addEventListener("click", () => {
      const ep = getActiveEpisode();
      if (!ep) {
        showToast("请先点击并载入一集视频");
        return;
      }
      el.scriptModal.classList.remove("show");
      const canRetranslateOnly = ep.clips.every((c) => c.status === "done" && Array.isArray(c.cues));
      showToast(
        canRetranslateOnly
          ? `📖 正在用双语剧本秒刷「${ep.name}」字幕...`
          : `📖 正在结合双语剧本识别并翻译「${ep.name}」...`,
        3200
      );
      queueEpisodeRetranslate(ep, { retranslateOnly: canRetranslateOnly, forceReset: true, setAnchor: true });
    });
  }
  if (el.selScriptEpOverride) {
    el.selScriptEpOverride.addEventListener("change", () => {
      const ep = getActiveEpisode();
      const sc = state.bilingualScript;
      if (!ep || !sc) return;
      const val = el.selScriptEpOverride.value;
      setScriptEpOverride(ep, val || "");
      renderScriptModal();
      renderSubRail();
      const chosen = val ? sc.episodes?.[val] : getScriptEpisodeObj(ep);
      if (chosen) {
        const hasDoneCues = ep.clips.some((c) => c.status === "done" && Array.isArray(c.cues) && c.cues.length > 0);
        const canRetranslateOnly = ep.clips.every((c) => c.status === "done" && Array.isArray(c.cues));
        if (hasDoneCues) {
          showToast(`📖 已将「${ep.name}」绑定到剧本「${chosen.title}」，正在秒刷本集字幕...`, 3600);
          queueEpisodeRetranslate(ep, { retranslateOnly: canRetranslateOnly, forceReset: true, setAnchor: true });
        } else {
          showToast(`📖 已将「${ep.name}」绑定到剧本「${chosen.title}」，翻译时将自动套用剧本原句`, 3600);
        }
      } else {
        showToast("已恢复自动识别分集");
      }
    });
  }
  if (el.btnAutoMapScriptSeq) {
    el.btnAutoMapScriptSeq.addEventListener("click", () => {
      const sc = state.bilingualScript;
      if (!sc || !sc.episodes || state.episodeFolders.length === 0) {
        showToast("请先载入剧集文件夹和双语剧本");
        return;
      }
      const epKeys = Object.keys(sc.episodes).sort((a, b) => Number(a) - Number(b));
      const count = Math.min(state.episodeFolders.length, epKeys.length);
      for (let i = 0; i < count; i++) {
        state.scriptEpOverrides[getEpOverrideKey(state.episodeFolders[i])] = epKeys[i];
      }
      saveScriptEpOverrides();
      renderScriptModal();
      renderSubRail();
      const ep = getActiveEpisode();
      const hasDoneCues =
        ep && ep.clips.some((c) => c.status === "done" && Array.isArray(c.cues) && c.cues.length > 0);
      const canRetranslateOnly = ep && ep.clips.every((c) => c.status === "done" && Array.isArray(c.cues));
      showToast(`🔢 已按顺序自动绑定 ${count} 集到剧本！`, 3800);
      if (ep && hasDoneCues && getScriptEpisodeObj(ep)) {
        queueEpisodeRetranslate(ep, { retranslateOnly: canRetranslateOnly, forceReset: true, setAnchor: true });
      }
    });
  }
  if (el.btnClearScript) {
    el.btnClearScript.addEventListener("click", () => {
      clearScriptForCurrentDrama();
      renderScriptModal();
      showToast("已清除当前剧的双语剧本对照");
    });
  }
  if (el.btnCloseScriptModal) {
    el.btnCloseScriptModal.addEventListener("click", () => el.scriptModal.classList.remove("show"));
  }
  if (el.scriptModal) {
    el.scriptModal.addEventListener("click", (e) => {
      if (e.target === el.scriptModal) el.scriptModal.classList.remove("show");
    });
  }

  el.btnRetranslateClip.addEventListener("click", () => {
    retranslateSingleClip(getActiveEpisode(), getActiveClip());
  });

  el.btnRetranslate.addEventListener("click", () => {
    const ep = getActiveEpisode();
    if (!ep) {
      showToast("请先载入并播放一集视频");
      return;
    }
    const targetLang = el.selTargetLang.value || "zh-CN";
    const allLines = ep.clips.flatMap((c) => (c.cues || []).map((cue) => cue.orig));
    clearCachedLines(allLines, targetLang);
    for (const c of ep.clips || []) {
      if (c.file) void deleteClipSubtitleCache(buildClipFileFingerprint(c.file));
      c._bypassDiskCache = true;
    }
    showToast(`⚡ 优先重译「${ep.name}」（已暂停其他集翻译，完成后自动顺延后续）...`, 3200);
    queueEpisodeRetranslate(ep, { retranslateOnly: false, forceReset: true, setAnchor: true });
  });

  if (el.btnBatchRetranslate) {
    el.btnBatchRetranslate.addEventListener("click", openBatchRetranslateModal);
  }
  if (el.btnCloseBrModal && el.batchRetranslateModal) {
    el.btnCloseBrModal.addEventListener("click", () => el.batchRetranslateModal.classList.remove("show"));
  }
  if (el.batchRetranslateModal) {
    el.batchRetranslateModal.addEventListener("click", (e) => {
      if (e.target === el.batchRetranslateModal) el.batchRetranslateModal.classList.remove("show");
    });
  }
  if (el.btnBrSelAll) {
    el.btnBrSelAll.addEventListener("click", () => {
      state.brSelectedEpIds = new Set((state.episodeFolders || []).map((ep) => ep.id));
      renderBatchRetranslateList();
    });
  }
  if (el.btnBrSelTranslated) {
    el.btnBrSelTranslated.addEventListener("click", () => {
      state.brSelectedEpIds = new Set(
        (state.episodeFolders || [])
          .filter((ep) => {
            const m = getBatchRetranslateEpisodeMeta(ep);
            return m.total > 0 && m.doneCnt === m.total;
          })
          .map((ep) => ep.id)
      );
      renderBatchRetranslateList();
    });
  }
  if (el.btnBrSelNeedsFix) {
    el.btnBrSelNeedsFix.addEventListener("click", () => {
      state.brSelectedEpIds = new Set(
        (state.episodeFolders || []).filter((ep) => ep.status === "needsfix").map((ep) => ep.id)
      );
      renderBatchRetranslateList();
    });
  }
  if (el.btnBrSelIncomplete) {
    el.btnBrSelIncomplete.addEventListener("click", () => {
      state.brSelectedEpIds = new Set(
        (state.episodeFolders || [])
          .filter((ep) => {
            const m = getBatchRetranslateEpisodeMeta(ep);
            return m.errCnt > 0 || m.doneCnt < m.total;
          })
          .map((ep) => ep.id)
      );
      renderBatchRetranslateList();
    });
  }
  if (el.btnBrSelNone) {
    el.btnBrSelNone.addEventListener("click", () => {
      state.brSelectedEpIds.clear();
      renderBatchRetranslateList();
    });
  }
  if (el.btnBrSelectRange) {
    el.btnBrSelectRange.addEventListener("click", () => {
      const eps = state.episodeFolders || [];
      if (eps.length === 0) return;
      const a = Math.max(1, Math.min(eps.length, parseInt(el.inpBrRangeStart?.value, 10) || 1));
      const b = Math.max(1, Math.min(eps.length, parseInt(el.inpBrRangeEnd?.value, 10) || eps.length));
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      for (let i = 0; i < eps.length; i++) {
        const epNum = extractEpisodeNumber(eps[i].name);
        const idx1 = i + 1;
        const match = epNum !== null ? epNum >= lo && epNum <= hi : idx1 >= lo && idx1 <= hi;
        if (match) state.brSelectedEpIds.add(eps[i].id);
      }
      renderBatchRetranslateList();
    });
  }
  if (el.btnStartBatchRetranslate) {
    el.btnStartBatchRetranslate.addEventListener("click", () => {
      const selectedEps = (state.episodeFolders || []).filter((ep) => state.brSelectedEpIds.has(ep.id));
      if (selectedEps.length === 0) {
        showToast("请先勾选至少 1 集");
        return;
      }
      const retranslateOnly = Boolean(el.chkBrRetranslateOnly?.checked);
      if (el.batchRetranslateModal) el.batchRetranslateModal.classList.remove("show");
      queueBatchEpisodeRetranslate(selectedEps, { retranslateOnly });
    });
  }

  if (el.btnEnginePopover && el.enginePopover) {
    el.btnEnginePopover.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = !el.enginePopover.classList.contains("open");
      el.enginePopover.classList.toggle("open", willOpen);
      el.btnEnginePopover.setAttribute("aria-expanded", String(willOpen));
    });
    document.addEventListener("click", (e) => {
      if (
        el.enginePopover.classList.contains("open") &&
        !el.enginePopover.contains(e.target) &&
        e.target !== el.btnEnginePopover
      ) {
        el.enginePopover.classList.remove("open");
        el.btnEnginePopover.setAttribute("aria-expanded", "false");
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && el.enginePopover.classList.contains("open")) {
        el.enginePopover.classList.remove("open");
        el.btnEnginePopover.setAttribute("aria-expanded", "false");
      }
    });
  }

  if (el.btnSubRailScriptMode) {
    el.btnSubRailScriptMode.addEventListener("click", () => {
      state.subRailScriptFollow = state.subRailScriptFollow === false;
      savePrefs();
      renderSubRail();
    });
  }

  el.btnToggleSubRail.addEventListener("click", () => {
    const hidden = el.subRail.classList.toggle("hidden");
    el.btnToggleSubRail.textContent = hidden ? "显示字幕栏" : "隐藏字幕栏";
    if (el.mainWorkspace) el.mainWorkspace.classList.toggle("hide-left", hidden);
  });

  el.btnSubRailScope.addEventListener("click", () => {
    state.subRailScope = state.subRailScope === "episode" ? "clip" : "episode";
    el.btnSubRailScope.textContent = state.subRailScope === "episode" ? "范围：本集全部" : "范围：仅当前段";
    savePrefs();
    renderSubRail();
  });

  el.btnToggleSidebar.addEventListener("click", () => {
    const hidden = el.sidebar.classList.toggle("hidden");
    el.btnToggleSidebar.textContent = hidden ? "显示侧边栏" : "隐藏侧边栏";
    if (el.mainWorkspace) el.mainWorkspace.classList.toggle("hide-right", hidden);
  });

  document.querySelectorAll(".speed-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rate = parseFloat(btn.dataset.rate) || 1;
      el.player.playbackRate = rate;
      document.querySelectorAll(".speed-btn").forEach((b) => b.classList.toggle("btn-active", b === btn));
    });
  });

  el.epFilterRow.querySelectorAll("[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.epFilter = btn.dataset.filter || "all";
      el.epFilterRow
        .querySelectorAll("[data-filter]")
        .forEach((b) => b.classList.toggle("btn-active", b === btn));
      renderEpisodeFolders();
    });
  });

  el.btnApproveEp.addEventListener("click", () => {
    const ep = getActiveEpisode();
    if (!ep) return;
    ep.status = "approved";

    let autoDoneCount = 0;
    state.redos.forEach((r) => {
      if (r.episodeName === ep.name && !r.done) {
        r.done = true;
        autoDoneCount++;
      }
    });

    renderRedos();
    renderClipStrip();
    renderEpisodeFolders();
    persistReview();
    const curIdx = state.episodeFolders.findIndex((x) => x.id === ep.id);
    renderDramaBar();
    if (curIdx >= 0 && curIdx + 1 < state.episodeFolders.length) {
      loadAndPlayEpisode(state.episodeFolders[curIdx + 1], 0);
      if (autoDoneCount > 0) {
        showToast(`✓ 「${ep.name}」已通过，已自动将该集 ${autoDoneCount} 条待重做转为「已重做」`, 3600);
      }
    } else {
      showToast(
        autoDoneCount > 0
          ? `✓ 「${ep.name}」已通过（已自动完成 ${autoDoneCount} 条待重做），全部剧集已到达最后一集`
          : `「${ep.name}」已标记通过！全部剧集已到达最后一集`,
        3600
      );
    }
  });

  el.btnNeedsFixEp.addEventListener("click", () => {
    const ep = getActiveEpisode();
    if (!ep) return;
    ep.status = "needsfix";
    renderEpisodeFolders();
    renderDramaBar();
    persistReview();
    showToast(`「${ep.name}」已标记需修改`);
  });

  el.btnResetEp.addEventListener("click", () => {
    const ep = getActiveEpisode();
    if (!ep) return;
    ep.status = "unreviewed";
    renderEpisodeFolders();
    renderDramaBar();
    persistReview();
  });

  el.tabModeNote.addEventListener("click", () => setReviewMode("note", true));
  el.tabModeRedo.addEventListener("click", () => setReviewMode("redo", true));
  el.btnQuickMark.addEventListener("click", enterQuickMark);
  el.btnQuickRedo.addEventListener("click", enterQuickRedo);

  el.btnNotesScope.addEventListener("click", () => {
    state.notesOnlyCurrent = !state.notesOnlyCurrent;
    el.btnNotesScope.textContent = `仅看本集: ${state.notesOnlyCurrent ? "开" : "关"}`;
    el.btnNotesScope.classList.toggle("btn-active", state.notesOnlyCurrent);
    renderNotes();
  });

  el.btnRedoScope.addEventListener("click", () => {
    state.redosOnlyCurrent = !state.redosOnlyCurrent;
    el.btnRedoScope.textContent = `仅看本集: ${state.redosOnlyCurrent ? "开" : "关"}`;
    el.btnRedoScope.classList.toggle("btn-active", state.redosOnlyCurrent);
    renderRedos();
  });

  if (el.btnCaptureNoteTime) {
    el.btnCaptureNoteTime.addEventListener("click", () => {
      captureCurrentNoteTime({ pauseVideo: false, announce: true });
    });
  }
  el.btnMinus1s.addEventListener("click", () => {
    const clip = getActiveClip();
    if (!state.capturedLocked) {
      state.capturedMs = el.player && el.player.src ? Math.floor((el.player.currentTime || 0) * 1000) : 0;
      state.capturedLocked = true;
    }
    state.capturedMs = Math.max(0, state.capturedMs - 1000);
    updateComposerTimeUi();
    if (clip && el.player && el.player.src && el.player.readyState >= 1) {
      el.player.currentTime = state.capturedMs / 1000;
      updateSubtitleOverlay();
    }
  });
  el.btnPlus1s.addEventListener("click", () => {
    const clip = getActiveClip();
    if (!state.capturedLocked) {
      state.capturedMs = el.player && el.player.src ? Math.floor((el.player.currentTime || 0) * 1000) : 0;
      state.capturedLocked = true;
    }
    const maxMs =
      (clip && clip.duration ? Math.round(clip.duration * 1000) : 0) ||
      (el.player && Number.isFinite(el.player.duration) && el.player.duration > 0
        ? Math.round(el.player.duration * 1000)
        : Infinity);
    state.capturedMs = Math.min(maxMs, state.capturedMs + 1000);
    updateComposerTimeUi();
    if (clip && el.player && el.player.src && el.player.readyState >= 1) {
      el.player.currentTime = state.capturedMs / 1000;
      updateSubtitleOverlay();
    }
  });
  el.noteInput.addEventListener("focus", () => {
    if (!state.capturedLocked && getActiveClip()) {
      captureCurrentNoteTime({ pauseVideo: false, announce: false });
    }
  });
  el.btnQuoteSub.addEventListener("click", () => {
    const subTxt = (el.subZh.textContent || el.subOrig.textContent || "").trim();
    if (!subTxt) {
      showToast("当前画面暂无字幕可引用");
      return;
    }
    const prefix = el.noteInput.value.trim();
    el.noteInput.value = prefix ? `${prefix}「${subTxt}」` : `字幕「${subTxt}」`;
    el.noteInput.focus();
  });

  el.btnSaveNote.addEventListener("click", saveCurrentNote);
  el.noteInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      saveCurrentNote();
    }
  });
  el.btnCopyReview.addEventListener("click", copyReviewSummary);

  el.chkRedoFullClip.addEventListener("change", () => {
    if (el.chkRedoFullClip.checked && el.chkRedoFullEpisode) {
      el.chkRedoFullEpisode.checked = false;
    }
    syncRedoScopeUi();
  });
  if (el.chkRedoFullEpisode) {
    el.chkRedoFullEpisode.addEventListener("change", () => {
      if (el.chkRedoFullEpisode.checked && el.chkRedoFullClip) {
        el.chkRedoFullClip.checked = false;
      }
      syncRedoScopeUi();
    });
  }
  el.btnSetRedoStart.addEventListener("click", () => {
    state.redoStartMs = Math.floor((el.player.currentTime || 0) * 1000);
    el.redoStartPill.textContent = formatMs(state.redoStartMs);
    captureDraftSnapshot("redo");
  });
  el.btnSetRedoEnd.addEventListener("click", () => {
    state.redoEndMs = Math.floor((el.player.currentTime || 0) * 1000);
    el.redoEndPill.textContent = formatMs(state.redoEndMs);
  });
  el.btnSaveRedo.addEventListener("click", saveCurrentRedo);
  el.redoInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      saveCurrentRedo();
    }
  });
  el.btnCopyRedos.addEventListener("click", copyRedoSummary);

  el.btnExportEpisodeSrt.addEventListener("click", exportCurrentEpisodeSrt);
  el.btnExportJianying.addEventListener("click", openJianyingModal);
  el.btnHeaderExportJianying?.addEventListener("click", openJianyingModal);
  el.btnCloseJyModal.addEventListener("click", () => {
    if (state.jyWaitAbort) state.jyWaitAbort.abort();
    el.jianyingModal.classList.remove("show");
  });
  el.btnCancelJyWait.addEventListener("click", () => {
    if (state.jyWaitAbort) state.jyWaitAbort.abort();
  });
  el.jianyingModal.addEventListener("click", (e) => {
    if (e.target === el.jianyingModal) {
      if (state.jyWaitAbort) state.jyWaitAbort.abort();
      el.jianyingModal.classList.remove("show");
    }
  });
  el.btnPickJyDir.addEventListener("click", pickJianyingDirectory);
  el.btnRefreshJyDrafts.addEventListener("click", refreshJianyingDrafts);
  el.selJyDrama.addEventListener("change", () => {
    state.jyTargetDramaId = el.selJyDrama.value;
    const d = getJyTargetDrama();
    const baseName = ((d ? d.name : state.rootName) || "短剧审片草稿").replace(/[\\/:*?"<>|]/g, "_");
    el.txtJyDraftName.value = `${baseName}_审片草稿`;
    const matched = state.jyExistingDrafts.find(
      (x) => x.name.toLowerCase() === el.txtJyDraftName.value.toLowerCase()
    );
    el.selJyExistingDraft.value = matched ? matched.name : "";
    applyJySelectionPreset("current", d);
    updateJyModeHint();
  });
  el.btnJySelAll.addEventListener("click", () => applyJySelectionPreset("all"));
  el.btnJySelCurrent.addEventListener("click", () => applyJySelectionPreset("current"));
  el.btnJySelApproved.addEventListener("click", () => applyJySelectionPreset("approved"));
  el.btnJySelUnimported.addEventListener("click", () => applyJySelectionPreset("unimported"));
  el.btnJySelNone.addEventListener("click", () => applyJySelectionPreset("none"));
  el.selJyExistingDraft.addEventListener("change", () => {
    if (el.selJyExistingDraft.value) {
      el.txtJyDraftName.value = el.selJyExistingDraft.value;
    }
    updateJyModeHint();
  });
  el.txtJyDraftName.addEventListener("input", () => {
    const val = (el.txtJyDraftName.value || "").trim().toLowerCase();
    const matched = state.jyExistingDrafts.find((d) => d.name.toLowerCase() === val);
    el.selJyExistingDraft.value = matched ? matched.name : "";
    updateJyModeHint();
  });
  el.txtJyDraftRoot.addEventListener("input", () => {
    try {
      localStorage.setItem(JY_ROOT_PATH_KEY, (el.txtJyDraftRoot.value || "").trim());
    } catch {
      // Ignore
    }
  });
  el.btnStartJyExport.addEventListener("click", startJianyingExport);
  if (el.btnDownloadJyZip) {
    el.btnDownloadJyZip.addEventListener("click", startJianyingZipDownload);
  }
  if (el.btnCopyJyJunctionCmd && el.jyJunctionCmd) {
    el.btnCopyJyJunctionCmd.addEventListener("click", () => {
      copyTextToClipboard(
        el.jyJunctionCmd.value,
        "已复制映射命令！打开 PowerShell 粘贴回车一次，之后网页授权 C:\\JianyingDrafts 即可"
      );
    });
  }
  if (el.btnSyncDramaFolder) {
    el.btnSyncDramaFolder.addEventListener("click", () => {
      syncDramaFromDirectoryHandle(getActiveDrama(), { silent: false, interactive: true });
    });
  }

  window.addEventListener("focus", () => {
    probeLocalNativeAsr();
    const d = getActiveDrama();
    if (d) syncDramaFromDirectoryHandle(d, { silent: true, interactive: false });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      const d = getActiveDrama();
      if (d) syncDramaFromDirectoryHandle(d, { silent: true, interactive: false });
    }
  });

  el.player.addEventListener("playing", updateSubtitleOverlay);
  el.player.addEventListener("timeupdate", () => {
    updateSubtitleOverlay();
    updateTimelineStrip();
  });
  el.player.addEventListener("seeked", () => {
    updateSubtitleOverlay();
    updateTimelineStrip();
  });
  el.player.addEventListener("ended", () => {
    if (!el.chkAutoChain.checked) return;
    const ep = getActiveEpisode();
    if (!ep) return;
    const nextIdx = state.activeClipIndex + 1;
    if (nextIdx < ep.clips.length) {
      playClipAtIndex(nextIdx, 0);
      if (ep.clips[nextIdx].status === "idle") {
        activateForwardTranslationFrom(ep);
      }
    } else {
      showToast(`「${ep.name}」全部 ${ep.clips.length} 个片段已播放完毕！`);
    }
  });

  if (el.clipStripBar) {
    el.clipStripBar.addEventListener(
      "wheel",
      (e) => {
        if (el.clipStrip.scrollWidth <= el.clipStrip.clientWidth) return;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta !== 0) {
          e.preventDefault();
          el.clipStrip.style.scrollBehavior = "auto";
          el.clipStrip.scrollLeft += delta * 1.15;
          el.clipStrip.style.scrollBehavior = "smooth";
          updateClipScrollButtons();
        }
      },
      { passive: false }
    );
  }
  if (el.dramaBar) {
    el.dramaBar.addEventListener(
      "wheel",
      (e) => {
        if (el.dramaBar.scrollWidth <= el.dramaBar.clientWidth) return;
        const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta !== 0) {
          e.preventDefault();
          el.dramaBar.scrollLeft += delta * 1.15;
        }
      },
      { passive: false }
    );
  }
  const bindHoldScrollBtn = (btn, dir) => {
    if (!btn) return;
    let holdTimer = null;
    let holdInterval = null;
    const stopHold = () => {
      clearTimeout(holdTimer);
      clearInterval(holdInterval);
      holdTimer = null;
      holdInterval = null;
    };
    btn.addEventListener("click", () => {
      const step = Math.max(240, Math.round(el.clipStrip.clientWidth * 0.6));
      el.clipStrip.scrollBy({ left: dir * step, behavior: "smooth" });
    });
    btn.addEventListener("pointerdown", () => {
      stopHold();
      holdTimer = setTimeout(() => {
        holdInterval = setInterval(() => {
          el.clipStrip.style.scrollBehavior = "auto";
          el.clipStrip.scrollLeft += dir * 18;
          el.clipStrip.style.scrollBehavior = "smooth";
          updateClipScrollButtons();
        }, 16);
      }, 260);
    });
    btn.addEventListener("pointerup", stopHold);
    btn.addEventListener("pointerleave", stopHold);
    btn.addEventListener("pointercancel", stopHold);
  };
  bindHoldScrollBtn(el.btnClipScrollLeft, -1);
  bindHoldScrollBtn(el.btnClipScrollRight, 1);
  el.clipStrip.addEventListener("scroll", updateClipScrollButtons);
  window.addEventListener("resize", updateClipScrollButtons);

  createTetrisModalController(
    {
      btnOpen: el.btnOpenTetris,
      modal: el.tetrisModal,
      btnClose: el.btnCloseTetris,
      canvas: el.tetrisCanvas,
      holdCanvas: el.tetrisHoldCanvas,
      btnHoldCard: el.btnTetrisHoldCard,
      nextCanvas: el.tetrisNextCanvas,
      overlay: el.tetrisOverlay,
      overlayTitle: el.tetrisOverlayTitle,
      overlayDesc: el.tetrisOverlayDesc,
      spaceHint: el.tetrisSpaceHint,
      btnStartPause: el.btnTetrisStartPause,
      btnRestart: el.btnTetrisRestart,
      chkSound: el.chkTetrisSound,
      elScore: el.tetrisScore,
      elLines: el.tetrisLines,
      elLevel: el.tetrisLevel,
      elCombo: el.tetrisCombo,
      elBestScore: el.tetrisBestScore,
      elBestLines: el.tetrisBestLines,
      elBestCombo: el.tetrisBestCombo,
      elBestTetris: el.tetrisBestTetris,
      elNewRecordBadge: el.tetrisNewRecordBadge
    },
    {
      onOpen: () => {
        if (el.player && !el.player.paused) {
          el.player.pause();
        }
      }
    }
  );

  createDeliveryShotController({
    elements: {
      btnOpen: el.btnDeliveryShot,
      modal: $("deliveryShotModal"),
      btnClose: $("btnCloseDeliveryShotModal"),
      statusBar: $("deliveryStatusBar"),
      statusText: $("deliveryStatusText"),
      downloadHelperLink: $("linkDownloadDeliveryHelper"),
      btnCheck: $("btnCheckDeliveryHelper"),
      inpOutDir: $("inpDeliveryOutDir"),
      btnPickDir: $("btnPickDeliveryDir"),
      btnOpenDir: $("btnOpenDeliveryDir"),
      chkMountain: $("chkDeliveryMountain"),
      inpMountainUrl: $("inpDeliveryMountainUrl"),
      inpMountainSubdir: $("inpDeliveryMountainSubdir"),
      inpStartEp: $("inpDeliveryStartEp"),
      inpEndEp: $("inpDeliveryEndEp"),
      inpSegmentNum: $("inpDeliverySegNum"),
      chkJianying: $("chkDeliveryJianying"),
      inpJianyingSubdir: $("inpDeliveryJianyingSubdir"),
      btnSwapSubdirs: $("btnSwapDeliverySubdirs"),
      progressWrap: $("deliveryProgressWrap"),
      mountainProgLabel: $("deliveryMountainProgLabel"),
      mountainProgFill: $("deliveryMountainProgFill"),
      jianyingProgLabel: $("deliveryJianyingProgLabel"),
      jianyingProgFill: $("deliveryJianyingProgFill"),
      logBox: $("deliveryLogBox"),
      btnStart: $("btnStartDeliveryShot"),
      btnStop: $("btnStopDeliveryShot")
    },
    showToast
  });

  if (el.btnFramePrev) el.btnFramePrev.addEventListener("click", () => stepVideoFrame(-1));
  if (el.btnFrameNext) el.btnFrameNext.addEventListener("click", () => stepVideoFrame(1));
  if (el.btnLoop3s) el.btnLoop3s.addEventListener("click", () => toggleLoop3s());

  // Draft snapshot controls
  if (el.btnNoteSnapRecap) el.btnNoteSnapRecap.addEventListener("click", () => captureDraftSnapshot("note"));
  if (el.btnNoteSnapClear) {
    el.btnNoteSnapClear.addEventListener("click", () => {
      state.draftNoteSnapDataUrl = "";
      renderDraftSnapshot("note");
    });
  }
  const openNoteDraftAnnot = () => {
    if (state.draftNoteSnapDataUrl && annotatorCtrl) {
      annotatorCtrl.open(state.draftNoteSnapDataUrl, (merged) => {
        state.draftNoteSnapDataUrl = merged;
        renderDraftSnapshot("note");
      });
    }
  };
  if (el.btnNoteSnapAnnotate) el.btnNoteSnapAnnotate.addEventListener("click", openNoteDraftAnnot);
  if (el.noteSnapThumb) el.noteSnapThumb.addEventListener("click", openNoteDraftAnnot);

  if (el.btnRedoSnapRecap) el.btnRedoSnapRecap.addEventListener("click", () => captureDraftSnapshot("redo"));
  if (el.btnRedoSnapClear) {
    el.btnRedoSnapClear.addEventListener("click", () => {
      state.draftRedoSnapDataUrl = "";
      renderDraftSnapshot("redo");
    });
  }
  const openRedoDraftAnnot = () => {
    if (state.draftRedoSnapDataUrl && annotatorCtrl) {
      annotatorCtrl.open(state.draftRedoSnapDataUrl, (merged) => {
        state.draftRedoSnapDataUrl = merged;
        renderDraftSnapshot("redo");
      });
    }
  };
  if (el.btnRedoSnapAnnotate) el.btnRedoSnapAnnotate.addEventListener("click", openRedoDraftAnnot);
  if (el.redoSnapThumb) el.redoSnapThumb.addEventListener("click", openRedoDraftAnnot);

  // Annotator controller
  annotatorCtrl = createAnnotatorController({
    modal: el.annotateModal,
    canvas: el.annotateCanvas,
    btnRect: el.btnAnnotToolRect,
    btnArrow: el.btnAnnotToolArrow,
    btnText: el.btnAnnotToolText,
    colorBtns: Array.from(document.querySelectorAll("#annotateModal .color-dot")),
    btnUndo: el.btnAnnotUndo,
    btnClear: el.btnAnnotClear,
    btnSave: el.btnAnnotSave,
    btnClose: el.btnAnnotClose
  });

  // Illustrated PDF export modal
  const openPdfModal = (defaultScope = "both") => {
    if (!el.pdfExportModal) return;
    try {
      const saved = JSON.parse(localStorage.getItem(PDF_PREFS_KEY) || "{}");
      if (el.inpPdfGenerator && saved.generator) el.inpPdfGenerator.value = saved.generator;
      if (el.inpPdfReviewer && saved.reviewer) el.inpPdfReviewer.value = saved.reviewer;
    } catch {}
    if (el.selPdfScope) el.selPdfScope.value = defaultScope;
    el.pdfExportModal.classList.add("show");
  };
  if (el.btnExportNotePdf) el.btnExportNotePdf.addEventListener("click", () => openPdfModal("notes"));
  if (el.btnExportRedoPdf) el.btnExportRedoPdf.addEventListener("click", () => openPdfModal("redos"));
  if (el.btnClosePdfModal) el.btnClosePdfModal.addEventListener("click", () => el.pdfExportModal.classList.remove("show"));
  if (el.pdfExportModal) {
    el.pdfExportModal.addEventListener("click", (e) => {
      if (e.target === el.pdfExportModal) el.pdfExportModal.classList.remove("show");
    });
  }
  if (el.btnConfirmPdfExport) {
    el.btnConfirmPdfExport.addEventListener("click", async () => {
      const scope = el.selPdfScope?.value || "both";
      const generator = (el.inpPdfGenerator?.value || "").trim();
      const reviewer = (el.inpPdfReviewer?.value || "").trim();
      try {
        localStorage.setItem(PDF_PREFS_KEY, JSON.stringify({ generator, reviewer }));
      } catch {}
      const epOrder = new Map(state.episodeFolders.map((e, i) => [e.name, i]));
      const items = [];
      if (scope === "both" || scope === "notes") {
        for (const n of state.notes) {
          const img = n.snapshotId ? await loadSnapshotDataUrl(n.snapshotId) : "";
          items.push({
            kind: "note",
            episodeName: n.episodeName,
            clipName: n.clipFileName,
            timeLabel: formatMsPrecise(n.timeMs),
            tags: n.tags,
            text: n.comment,
            imageDataUrl: img,
            order: epOrder.has(n.episodeName) ? epOrder.get(n.episodeName) : 99999,
            sortMs: n.timeMs || 0
          });
        }
      }
      if (scope === "both" || scope === "redos") {
        for (const r of state.redos.filter((x) => !x.done)) {
          const img = r.snapshotId ? await loadSnapshotDataUrl(r.snapshotId) : "";
          items.push({
            kind: "redo",
            episodeName: r.episodeName,
            clipName: r.clipFileName,
            timeLabel: r.fullEpisode ? "整集重做" : r.fullClip ? "整段重做" : `${formatMs(r.startMs)}~${formatMs(r.endMs)}`,
            tags: r.tags,
            text: r.reason,
            imageDataUrl: img,
            order: epOrder.has(r.episodeName) ? epOrder.get(r.episodeName) : 99999,
            sortMs: r.startMs || 0
          });
        }
      }
      items.sort((a, b) => a.order - b.order || a.sortMs - b.sortMs);
      if (items.length === 0) {
        showToast("当前所选范围内没有可导出的批注或待重做记录");
        return;
      }
      const modeLabel = scope === "notes" ? "修改批注单" : scope === "redos" ? "待重做返工单" : "修改批注与重做返工单";
      const out = openIllustratedPdfExport({
        dramaName: state.rootName || "未命名",
        reviewer,
        generator,
        modeLabel,
        items
      });
      if (!out.ok) showToast(out.error, 4000);
      else el.pdfExportModal.classList.remove("show");
    });
  }

  if (el.btnHealthCheck) {
    el.btnHealthCheck.addEventListener("click", () => {
      if (!el.healthCheckModal) return;
      renderHealthReport();
      setHealthTab(state.healthTab || "overview");
      el.healthCheckModal.classList.add("show");
    });
  }
  if (el.btnCloseHealthModal) el.btnCloseHealthModal.addEventListener("click", () => el.healthCheckModal.classList.remove("show"));
  if (el.healthCheckModal) {
    el.healthCheckModal.addEventListener("click", (e) => {
      if (e.target === el.healthCheckModal) el.healthCheckModal.classList.remove("show");
    });
  }
  if (el.btnHealthTabOverview) el.btnHealthTabOverview.addEventListener("click", () => setHealthTab("overview"));
  if (el.btnHealthTabCovers) el.btnHealthTabCovers.addEventListener("click", () => setHealthTab("covers"));
  if (el.btnStopHealthScan) {
    el.btnStopHealthScan.addEventListener("click", () => {
      if (state.healthAbortCtrl) state.healthAbortCtrl.abort();
    });
  }
  if (el.btnStartHealthScan) {
    el.btnStartHealthScan.addEventListener("click", startDramaHealthScan);
  }

  const shouldIgnorePlayerHotkey = (e) => {
    if (
      (el.tetrisModal && el.tetrisModal.classList.contains("show")) ||
      (el.annotateModal && el.annotateModal.classList.contains("show"))
    ) {
      return true;
    }
    const target = e.target;
    if (target && target.isContentEditable) return true;
    const tag = (target && target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    return false;
  };

  window.addEventListener(
    "keydown",
    (e) => {
      if (shouldIgnorePlayerHotkey(e)) return;
      const isSpace = e.code === "Space" || e.key === " ";
      if (isSpace) {
        if (el.player.src) {
          e.preventDefault();
          e.stopPropagation();
          if (e.repeat) return;
          if (el.player.paused) el.player.play().catch(() => {});
          else el.player.pause();
        }
      } else if (e.key === "ArrowLeft" && el.player.src) {
        e.preventDefault();
        e.stopPropagation();
        el.player.currentTime = Math.max(0, (el.player.currentTime || 0) - 3);
      } else if (e.key === "ArrowRight" && el.player.src) {
        e.preventDefault();
        e.stopPropagation();
        el.player.currentTime = Math.min(el.player.duration || 99999, (el.player.currentTime || 0) + 3);
      } else if (e.key === "," && el.player.src) {
        e.preventDefault();
        stepVideoFrame(-1);
      } else if (e.key === "." && el.player.src) {
        e.preventDefault();
        stepVideoFrame(1);
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        toggleLoop3s();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        if (el.selSubMode.value === "off") {
          el.selSubMode.value = state.prevSubMode || "zh";
        } else {
          state.prevSubMode = el.selSubMode.value || "zh";
          el.selSubMode.value = "off";
        }
        savePrefs();
        state.lastSubKey = "";
        updateSubtitleOverlay();
        showToast(el.selSubMode.value === "off" ? "已隐藏字幕（按 C 恢复）" : "已显示字幕", 1400);
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        enterQuickMark();
      } else if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        enterQuickRedo();
      } else if (e.key === "b" || e.key === "B") {
        e.preventDefault();
        setReviewMode(state.reviewMode === "note" ? "redo" : "note", true);
      }
    },
    true
  );

  window.addEventListener(
    "keyup",
    (e) => {
      if (shouldIgnorePlayerHotkey(e)) return;
      if ((e.code === "Space" || e.key === " ") && el.player.src) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );
}

/* ---------------- Full-Drama Health Check & Inline Card ---------------- */
function saveCurrentDramaHealthState() {
  if (!state.rootName) return;
  state.healthByDrama.set(state.rootName, {
    report: state.healthReport,
    ignoredEps: state.healthIgnoredEps
  });
}

function setHealthTab(tab) {
  state.healthTab = tab;
  if (el.btnHealthTabOverview) el.btnHealthTabOverview.classList.toggle("btn-active", tab === "overview");
  if (el.btnHealthTabCovers) el.btnHealthTabCovers.classList.toggle("btn-active", tab === "covers");
  if (el.healthOverviewPane) el.healthOverviewPane.style.display = tab === "overview" ? "block" : "none";
  if (el.healthCoverWallPane) el.healthCoverWallPane.style.display = tab === "covers" ? "grid" : "none";
}

function renderCurrentEpisodeHealthCard() {
  const card = el.epHealthCard;
  if (!card) return;
  const ep = getActiveEpisode();
  if (!ep) {
    card.style.display = "none";
    card.innerHTML = "";
    return;
  }

  if (state.healthScanning) {
    card.style.display = "flex";
    card.className = "ep-health-card";
    card.innerHTML = `
      <div class="ep-health-head">
        <span class="ep-health-title">🩺 ${escapeHtml(state.healthScanStatusText || "正在全集体检...")}</span>
        <button type="button" class="btn btn-xs btn-red" data-act="stop">⏹ 停止</button>
      </div>
    `;
    const stopBtn = card.querySelector('[data-act="stop"]');
    if (stopBtn) stopBtn.onclick = () => state.healthAbortCtrl?.abort();
    return;
  }

  const m = buildEpisodeHealthCardModel(state.healthReport, ep, state.healthIgnoredEps);
  if (!m.visible) {
    card.style.display = "none";
    card.innerHTML = "";
    return;
  }
  card.style.display = "flex";

  if (m.state === "unscanned") {
    card.className = "ep-health-card is-unscanned";
    card.innerHTML = `
      <div class="ep-health-head">
        <span class="ep-health-title">🩺 本集质检：尚未体检</span>
        <div class="ep-health-actions">
          <button type="button" class="btn btn-xs btn-primary" data-act="scan">🔍 一键全集体检</button>
          <button type="button" class="btn btn-xs" data-act="open">📊 总览</button>
        </div>
      </div>
    `;
  } else if (m.state === "missing_in_report") {
    card.className = "ep-health-card is-unscanned";
    card.innerHTML = `
      <div class="ep-health-head">
        <span class="ep-health-title">🩺 本集未包含在上次体检中</span>
        <div class="ep-health-actions">
          <button type="button" class="btn btn-xs btn-primary" data-act="scan">🔄 重检</button>
          <button type="button" class="btn btn-xs" data-act="open">📊 总览</button>
        </div>
      </div>
    `;
  } else {
    card.className = `ep-health-card ${
      m.state === "ok" ? "is-ok" : m.state === "ignored" ? "is-ignored" : "is-warn"
    }`;
    const titleText =
      m.state === "ok"
        ? "✅ 本集质检通过"
        : m.state === "ignored"
        ? `🔇 已忽略 (${m.issues.length}项)`
        : `⚠️ 本集质检异常 (${m.activeIssues.length}项)`;
    const tailTxt = m.tailBlackFrame ? `片尾黑幕(${m.tailLuma})` : "片尾正常";
    const metaTxt = `${m.durationSec}s · ${m.resolutionText} · ${tailTxt}`;
    const missTip =
      m.missingEps && m.missingEps.length > 0
        ? `<div class="ep-health-meta" style="color:var(--amber-text);">全剧漏集：第 ${m.missingEps.slice(0, 10).join("、")} 集</div>`
        : "";
    const pillsHtml =
      m.issues.length > 0
        ? `<div class="ep-health-issues">${m.issues
            .map((it) => {
              const clickable = it.code === "tail_blackout";
              return `<span class="health-issue-pill${clickable ? " is-clickable" : ""}" data-code="${escapeHtml(
                it.code
              )}" title="${clickable ? "点击跳到本集片尾检查黑幕" : ""}">${escapeHtml(it.label)}${
                clickable ? " ▸" : ""
              }</span>`;
            })
            .join("")}</div>`
        : "";
    card.innerHTML = `
      <div class="ep-health-head">
        <span class="ep-health-title">${escapeHtml(titleText)}</span>
        <span class="ep-health-meta">${escapeHtml(metaTxt)}</span>
      </div>
      ${pillsHtml}
      ${missTip}
      <div class="ep-health-actions">
        ${m.noteFillText ? `<button type="button" class="btn btn-xs btn-primary" data-act="fill">➕ 填入批注</button>` : ""}
        ${m.issues.length > 0 ? `<button type="button" class="btn btn-xs" data-act="ignore">${m.ignored ? "恢复提醒" : "✕ 忽略误报"}</button>` : ""}
        <button type="button" class="btn btn-xs" data-act="open">📊 总览</button>
        <button type="button" class="btn btn-xs" data-act="scan">🔄 重检</button>
      </div>
    `;
  }

  const scanBtn = card.querySelector('[data-act="scan"]');
  if (scanBtn) scanBtn.onclick = () => startDramaHealthScan();
  const openBtn = card.querySelector('[data-act="open"]');
  if (openBtn) {
    openBtn.onclick = () => {
      if (!el.healthCheckModal) return;
      renderHealthReport();
      setHealthTab(state.healthTab || "overview");
      el.healthCheckModal.classList.add("show");
    };
  }
  const ignoreBtn = card.querySelector('[data-act="ignore"]');
  if (ignoreBtn) {
    ignoreBtn.onclick = () => {
      if (state.healthIgnoredEps.has(ep.name)) state.healthIgnoredEps.delete(ep.name);
      else state.healthIgnoredEps.add(ep.name);
      saveCurrentDramaHealthState();
      renderCurrentEpisodeHealthCard();
      renderHealthReport();
      renderEpisodeFolders();
    };
  }
  const fillBtn = card.querySelector('[data-act="fill"]');
  if (fillBtn && m.noteFillText) {
    fillBtn.onclick = () => {
      const targetInput = state.reviewMode === "redo" ? el.redoInput : el.noteInput;
      if (!targetInput) return;
      const prev = targetInput.value.trim();
      targetInput.value = prev ? `${prev}；${m.noteFillText}` : m.noteFillText;
      targetInput.focus();
      showToast("已将质检异常填入输入框，按 Enter 保存", 2000);
    };
  }
  const tailPill = card.querySelector('[data-code="tail_blackout"]');
  if (tailPill) {
    tailPill.onclick = () => {
      const lastIdx = Math.max(0, (ep.clips?.length || 1) - 1);
      const lastDur = ep.clips?.[lastIdx]?.duration || 0;
      const seekSec = lastDur > 0.6 ? Math.max(0, lastDur - 0.5) : 0;
      seekToEpisodeClipTime(ep, lastIdx, seekSec, { autoPlay: false });
      showToast("已跳到本集片尾，可按 , / . 逐帧检查黑幕", 2200);
    };
  }
}

function renderHealthReport() {
  const rep = state.healthReport;
  if (!el.healthSummaryChips || !el.healthTableBody || !el.healthCoverWallPane) return;
  if (!rep) {
    el.healthSummaryChips.innerHTML = "";
    el.healthTableBody.innerHTML = "";
    el.healthCoverWallPane.innerHTML = "";
    return;
  }
  const chips = [];
  chips.push(`<span class="health-chip">共 ${rep.summary.totalEps} 集</span>`);
  if (rep.majorityRes) chips.push(`<span class="health-chip">主流分辨率：${escapeHtml(rep.majorityRes)}</span>`);
  chips.push(
    rep.missingEps.length > 0
      ? `<span class="health-chip is-err">漏集：第 ${rep.missingEps.slice(0, 12).join("、")} 集</span>`
      : `<span class="health-chip is-ok">✓ 无漏集</span>`
  );
  if (rep.duplicateEps.length > 0) {
    chips.push(`<span class="health-chip is-warn">重集：第 ${rep.duplicateEps.join("、")} 集</span>`);
  }
  const activeIssueEps = rep.episodes.filter(
    (e) => e.issues.length > 0 && !state.healthIgnoredEps.has(e.name)
  ).length;
  chips.push(
    activeIssueEps > 0
      ? `<span class="health-chip is-err">异常集：${activeIssueEps} 集</span>`
      : `<span class="health-chip is-ok">✓ 全部正常</span>`
  );
  el.healthSummaryChips.innerHTML = chips.join("");

  el.healthTableBody.innerHTML = "";
  el.healthCoverWallPane.innerHTML = "";
  for (const h of rep.episodes) {
    const ignored = state.healthIgnoredEps.has(h.name);
    const resTxt = Array.from(new Set(h.resolutions || [])).join(" / ") || "-";
    const tailTxt = h.tailBlackFrame ? `⚠️ 黑幕(亮度${h.tailLuma})` : "正常";
    const issueHtml =
      h.issues.length > 0
        ? h.issues.map((it) => `<span class="health-issue-pill">${escapeHtml(it.label)}</span>`).join("")
        : `<span style="color:var(--green-text); font-weight:600;">✓ 正常</span>`;
    const tr = document.createElement("tr");
    if (ignored) tr.className = "is-ignored";
    tr.innerHTML = `
      <td><b>${escapeHtml(h.name)}</b></td>
      <td>${h.clipCount}</td>
      <td>${Math.round(h.totalDurationSec || 0)}s</td>
      <td>${escapeHtml(resTxt)}</td>
      <td>${escapeHtml(tailTxt)}</td>
      <td>${issueHtml}</td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn btn-xs" data-act="jump">定位</button>
        ${h.issues.length > 0 ? `<button type="button" class="btn btn-xs" data-act="ignore">${ignored ? "恢复" : "✕ 忽略"}</button>` : ""}
      </td>
    `;
    tr.querySelector('[data-act="jump"]').onclick = () => {
      const ep = state.episodeFolders.find((x) => x.id === h.epId);
      if (ep) {
        el.healthCheckModal.classList.remove("show");
        loadAndPlayEpisode(ep, 0);
      }
    };
    const ignBtn = tr.querySelector('[data-act="ignore"]');
    if (ignBtn) {
      ignBtn.onclick = () => {
        if (state.healthIgnoredEps.has(h.name)) state.healthIgnoredEps.delete(h.name);
        else state.healthIgnoredEps.add(h.name);
        saveCurrentDramaHealthState();
        renderHealthReport();
        renderCurrentEpisodeHealthCard();
        renderEpisodeFolders();
      };
    }
    el.healthTableBody.appendChild(tr);

    const cw = document.createElement("div");
    cw.className = "cover-wall-card" + (h.issues.length > 0 && !ignored ? " has-issue" : "");
    cw.innerHTML = `
      ${h.coverDataUrl ? `<img src="${h.coverDataUrl}" alt="${escapeHtml(h.name)}" />` : `<div style="aspect-ratio:9/14; display:flex; align-items:center; justify-content:center; color:var(--muted); font-size:11px;">无画面</div>`}
      <div class="cover-wall-meta">
        <span title="${escapeHtml(h.name)}">${escapeHtml(h.name)}</span>
        <span>${h.issues.length > 0 && !ignored ? "⚠️" : "✓"}</span>
      </div>
    `;
    cw.onclick = () => {
      const ep = state.episodeFolders.find((x) => x.id === h.epId);
      if (ep) {
        el.healthCheckModal.classList.remove("show");
        loadAndPlayEpisode(ep, 0);
      }
    };
    el.healthCoverWallPane.appendChild(cw);
  }
}

async function startDramaHealthScan() {
  if (state.episodeFolders.length === 0) {
    showToast("请先导入剧集文件夹再运行全集质检");
    return;
  }
  if (state.healthScanning) return;
  const minDur = Math.max(5, Number(el.inpHealthMinDur?.value) || 55);
  const ctrl = new AbortController();
  state.healthAbortCtrl = ctrl;
  state.healthScanning = true;
  state.healthScanStatusText = "正在初始化体检...";
  if (el.btnStartHealthScan) el.btnStartHealthScan.disabled = true;
  if (el.btnStopHealthScan) el.btnStopHealthScan.style.display = "inline-flex";
  renderCurrentEpisodeHealthCard();
  try {
    const rep = await runDramaHealthScan(state.episodeFolders, {
      minDurationSec: minDur,
      signal: ctrl.signal,
      onProgress: (done, total, epName) => {
        const msg = `正在体检 (${done}/${total})：${epName}...`;
        state.healthScanStatusText = msg;
        if (el.healthProgText) el.healthProgText.textContent = msg;
        renderCurrentEpisodeHealthCard();
      }
    });
    state.healthReport = rep;
    saveCurrentDramaHealthState();
    renderHealthReport();
    renderEpisodeFolders();
    const doneMsg = ctrl.signal.aborted
      ? `体检已手动停止（已完成 ${rep.summary.totalEps} 集）`
      : `体检完成！共 ${rep.summary.totalEps} 集 · 异常 ${rep.summary.issueEpCount} 集 · 漏集 ${rep.summary.missingCount} 集`;
    if (el.healthProgText) el.healthProgText.textContent = doneMsg;
    showToast(doneMsg, 3200);
  } finally {
    state.healthAbortCtrl = null;
    state.healthScanning = false;
    state.healthScanStatusText = "";
    if (el.btnStartHealthScan) el.btnStartHealthScan.disabled = false;
    if (el.btnStopHealthScan) el.btnStopHealthScan.style.display = "none";
    renderCurrentEpisodeHealthCard();
  }
}

function tickLoop() {
  if (!el.player.paused && !el.player.ended) {
    if (state.loop3sActive && el.player.currentTime >= state.loop3sEnd) {
      el.player.currentTime = state.loop3sStart;
    }
    updateSubtitleOverlay();
    updateTimelineStrip();
  }
  requestAnimationFrame(tickLoop);
}

function init() {
  loadPrefs();
  applyTheme(state.theme, false);
  applyLayoutMode(state.layoutMode, false);
  setReviewMode(state.reviewMode, false);
  el.btnSubRailScope.textContent = state.subRailScope === "episode" ? "范围：本集全部" : "范围：仅当前段";
  applySubtitleVisualPrefs();
  renderSubOffsetUi();
  updateComposerTimeUi();
  updateExportButtonLabel();
  renderTagChips();
  renderRedoTagChips();
  renderEpisodeFolders();
  renderNotes();
  renderRedos();
  renderDramaBar();
  updateHistoryUI();
  bindDragAndDrop();
  bindEvents();
  if (typeof el._updateLlmButtonUi === "function") el._updateLlmButtonUi();
  try {
    localStorage.removeItem(`${SCRIPT_KEY_PREFIX}__default`);
  } catch {
    // Ignore storage cleanup issues
  }
  loadScriptEpOverrides();
  loadScriptForDrama(state.rootName || "");
  probeLocalNativeAsr();
  requestAnimationFrame(tickLoop);
}

init();
