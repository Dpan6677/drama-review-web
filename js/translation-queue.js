function pickIdleClipInEpisode(ep, activeEpisodeId, activeClipIndex) {
  if (!ep || !Array.isArray(ep.clips) || ep.clips.length === 0) return null;
  if (
    ep.id === activeEpisodeId &&
    activeClipIndex >= 0 &&
    activeClipIndex < ep.clips.length &&
    ep.clips[activeClipIndex].status === "idle"
  ) {
    return ep.clips[activeClipIndex];
  }
  return ep.clips.find((c) => c.status === "idle") || null;
}

/**
 * Pure translation queue scheduler:
 * 1. Always drains `priorityQueue` first (e.g., user-triggered clip or episode retranslate).
 *    If a target clip/episode still has an in-flight `working` task with `needsRequeue`, returns
 *    `waitForWorking: true` so the scheduler waits before continuing background work.
 * 2. Otherwise translates strictly from `anchorEpId` forward (`anchorIdx .. episodes.length - 1`),
 *    NEVER starting automatically from Episode 1 when `anchorEpId` is empty.
 *
 * @param {object} ctx
 * @returns {object | null}
 */
export function pickNextTranslationTask({
  episodes = [],
  activeDramaId = "",
  activeEpisodeId = "",
  activeClipIndex = -1,
  anchorEpId = "",
  autoTranslateNextEp = true,
  priorityQueue = []
} = {}) {
  // 1. Drain priority queue first
  while (Array.isArray(priorityQueue) && priorityQueue.length > 0) {
    const item = priorityQueue[0];
    if (!item || (activeDramaId && item.dramaId && item.dramaId !== activeDramaId)) {
      priorityQueue.shift();
      continue;
    }

    const ep = episodes.find((e) => e.id === item.epId);
    if (!ep) {
      priorityQueue.shift();
      continue;
    }

    if (item.type === "clip") {
      const clip = (ep.clips || []).find((c) => c.id === item.clipId);
      if (!clip) {
        priorityQueue.shift();
        continue;
      }
      if (clip.status === "working" && clip.needsRequeue) {
        return {
          waitForWorking: true,
          ep,
          clip,
          isPriority: true
        };
      }
      if (clip.status !== "idle") {
        priorityQueue.shift();
        continue;
      }
      return {
        ep,
        clip,
        isPriority: true,
        priorityType: "clip",
        priorityItem: item,
        retranslateOnly: Boolean(item.retranslateOnly),
        isBackgroundEp: ep.id !== activeEpisodeId
      };
    }

    if (item.type === "episode") {
      const nextClip = pickIdleClipInEpisode(ep, activeEpisodeId, activeClipIndex);
      if (nextClip) {
        return {
          ep,
          clip: nextClip,
          isPriority: true,
          priorityType: "episode",
          priorityItem: item,
          retranslateOnly: Boolean(item.retranslateOnly),
          isBackgroundEp: ep.id !== activeEpisodeId
        };
      }
      const stillWorking = (ep.clips || []).find((c) => c.status === "working");
      if (stillWorking) {
        return {
          waitForWorking: true,
          ep,
          clip: stillWorking,
          isPriority: true
        };
      }
      priorityQueue.shift();
      continue;
    }

    priorityQueue.shift();
  }

  // 2. Forward-only auto-chaining from anchorEpId (never auto-start from Episode 1)
  if (!anchorEpId) return null;
  const anchorIdx = episodes.findIndex((e) => e.id === anchorEpId);
  if (anchorIdx < 0) return null;

  for (let ei = anchorIdx; ei < episodes.length; ei++) {
    if (ei > anchorIdx && !autoTranslateNextEp) break;
    const ep = episodes[ei];
    const nextClip = pickIdleClipInEpisode(ep, activeEpisodeId, activeClipIndex);
    if (nextClip) {
      return {
        ep,
        clip: nextClip,
        isPriority: false,
        priorityType: null,
        priorityItem: null,
        retranslateOnly: false,
        isBackgroundEp: ep.id !== activeEpisodeId
      };
    }
  }

  return null;
}

/**
 * Prepends an ordered batch of priority episode entries to `priorityQueue`,
 * deduplicating any existing episode entry with the same `dramaId` + `epId`.
 *
 * @param {Array<object>} priorityQueue
 * @param {Array<object>} entries
 * @returns {Array<object>}
 */
export function enqueuePriorityEpisodes(priorityQueue = [], entries = []) {
  const valid = (Array.isArray(entries) ? entries : []).filter((it) => it && it.epId);
  if (valid.length === 0) return Array.isArray(priorityQueue) ? [...priorityQueue] : [];

  const keys = new Set(valid.map((it) => `${it.dramaId || ""}::${it.epId}`));
  const rest = (Array.isArray(priorityQueue) ? priorityQueue : []).filter(
    (item) => !(item && item.type === "episode" && keys.has(`${item.dramaId || ""}::${item.epId}`))
  );
  return [...valid.map((it) => ({ ...it, type: "episode" })), ...rest];
}
