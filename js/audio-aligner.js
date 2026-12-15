const DOT_HOLD = "\uE000";

function isCjkDominant(text) {
  const cjk = (String(text || "").match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  return cjk >= Math.max(2, String(text || "").length * 0.25);
}

function splitOverlongClause(chunk, maxChars, isCjk) {
  const clean = String(chunk || "").trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const out = [];
  let rest = clean;
  while (rest.length > maxChars) {
    const mid = Math.floor(rest.length / 2);
    const minIdx = Math.max(2, Math.floor(rest.length * 0.3));
    const maxIdx = Math.min(rest.length - 2, Math.floor(rest.length * 0.72));

    let bestIdx = -1;
    let bestDist = Infinity;
    for (let i = minIdx; i <= maxIdx; i++) {
      const ch = rest[i];
      if (isCjk ? /[,;:\uFF0C\uFF1B\uFF1A—–、\s]/.test(ch) : /[,;:\uFF0C\uFF1B\uFF1A—–]/.test(ch)) {
        const d = Math.abs(i - mid);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i + 1;
        }
      }
    }

    if (bestIdx <= 0 && rest.length > maxChars + 18) {
      for (let i = minIdx; i <= maxIdx; i++) {
        if (rest[i] === " ") {
          const d = Math.abs(i - mid);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = i + 1;
          }
        }
      }
    }

    if (bestIdx <= 0 || bestIdx >= rest.length - 1) break;
    const head = rest.slice(0, bestIdx).trim();
    const tail = rest.slice(bestIdx).trim();
    if (!head || !tail) break;
    out.push(head);
    rest = tail;
  }
  if (rest) out.push(rest);
  return out;
}

function joinSmartPieces(a, b) {
  const left = String(a || "").trim();
  const right = String(b || "").trim();
  if (!left) return right;
  if (!right) return left;
  if (isCjkDominant(left) && isCjkDominant(right)) return left + right;
  return `${left} ${right}`;
}

/**
 * Split jammed multi-sentence or overlong run-on Whisper cue text into readable
 * subtitle chunks while protecting abbreviations and decimals.
 *
 * @param {string} text
 * @param {{ maxLatinChars?: number, maxCjkChars?: number, maxPieces?: number }} [opts]
 * @returns {string[]}
 */
export function splitCueTextSmart(
  text,
  { maxLatinChars = 68, maxCjkChars = 26, maxPieces = 8 } = {}
) {
  const clean = String(text || "")
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return [];
  if (maxPieces <= 1) return [clean];

  const protectedStr = clean
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Srta|St|vs|etc)\./gi, (_, abbr) => `${abbr}${DOT_HOLD}`)
    .replace(/(\d)\.(\d)/g, (_, a, b) => `${a}${DOT_HOLD}${b}`);

  const sentenceChunks = [];
  const sentEndRe = /([.!?。！？]+|…+)(?=\s+|[¿¡\u4e00-\u9fff]|$)/g;
  let lastIdx = 0;
  for (const m of protectedStr.matchAll(sentEndRe)) {
    const endIdx = m.index + m[0].length;
    const seg = protectedStr.slice(lastIdx, endIdx).trim();
    if (seg) sentenceChunks.push(seg);
    lastIdx = endIdx;
  }
  if (lastIdx < protectedStr.length) {
    const rem = protectedStr.slice(lastIdx).trim();
    if (rem) sentenceChunks.push(rem);
  }
  if (sentenceChunks.length === 0) sentenceChunks.push(protectedStr);

  let pieces = [];
  for (const rawSeg of sentenceChunks) {
    const restored = rawSeg.replaceAll(DOT_HOLD, ".").trim();
    if (!restored) continue;
    const cjk = isCjkDominant(restored);
    const limit = cjk ? maxCjkChars : maxLatinChars;
    pieces.push(...splitOverlongClause(restored, limit, cjk));
  }

  for (let i = 0; i < pieces.length; ) {
    if (pieces[i].length < 3 && pieces.length > 1) {
      if (i > 0) {
        pieces[i - 1] = joinSmartPieces(pieces[i - 1], pieces[i]);
        pieces.splice(i, 1);
      } else {
        pieces[1] = joinSmartPieces(pieces[0], pieces[1]);
        pieces.splice(0, 1);
      }
    } else {
      i++;
    }
  }

  while (pieces.length > maxPieces && pieces.length > 1) {
    let bestIdx = 0;
    let bestLen = Infinity;
    for (let i = 0; i < pieces.length - 1; i++) {
      const len = pieces[i].length + pieces[i + 1].length;
      if (len < bestLen) {
        bestLen = len;
        bestIdx = i;
      }
    }
    pieces.splice(bestIdx, 2, joinSmartPieces(pieces[bestIdx], pieces[bestIdx + 1]));
  }

  return pieces;
}

function computeVocalEnvelope(audio, sampleRate = 16000) {
  if (!audio || audio.length < sampleRate * 0.2) return null;
  const frameSec = 0.02;
  const frameSamples = Math.max(1, Math.round(sampleRate * frameSec));
  const numFrames = Math.floor(audio.length / frameSamples);
  if (numFrames < 5) return null;

  const rms = new Float32Array(numFrames);
  let prevSample = audio[0] || 0;
  for (let f = 0; f < numFrames; f++) {
    const base = f * frameSamples;
    let sumSq = 0;
    for (let i = 0; i < frameSamples; i++) {
      const s = audio[base + i];
      const hp = s - 0.94 * prevSample;
      prevSample = s;
      sumSq += hp * hp;
    }
    rms[f] = Math.sqrt(sumSq / frameSamples);
  }

  const smooth = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    let sum = rms[f];
    let count = 1;
    if (f > 0) {
      sum += rms[f - 1];
      count++;
    }
    if (f + 1 < numFrames) {
      sum += rms[f + 1];
      count++;
    }
    smooth[f] = sum / count;
  }

  const sorted = Float32Array.from(smooth).sort();
  const p15 = sorted[Math.floor((numFrames - 1) * 0.15)];
  const p90 = sorted[Math.floor((numFrames - 1) * 0.9)];
  if (p90 < 0.002) return null;

  return { smooth, numFrames, frameSec, p15, p90 };
}

function getCueThresholdStats(env, fStart, fEnd) {
  const { smooth, p15 } = env;
  const segLen = fEnd - fStart + 1;
  const segSorted = new Float32Array(segLen);
  let cuePeak = 0;
  for (let k = 0; k < segLen; k++) {
    const v = smooth[fStart + k];
    segSorted[k] = v;
    if (v > cuePeak) cuePeak = v;
  }
  segSorted.sort();
  const cueRef = segSorted[Math.floor((segLen - 1) * 0.6)];

  const openLen = Math.min(5, segLen);
  const openSlice = [];
  for (let k = 0; k < openLen; k++) {
    openSlice.push(smooth[fStart + k]);
  }
  openSlice.sort((a, b) => a - b);
  const localStartFloor = openSlice[Math.floor((openSlice.length - 1) * 0.5)] || 0;

  const active = cueRef > p15 * 1.15 || cuePeak > p15 * 1.35 || localStartFloor < cueRef * 0.55;
  const baseThresh = Math.max(
    p15 * 1.45,
    Math.min(p15 + (cueRef - p15) * 0.14, p15 * 2.2 + 0.007),
    0.004
  );
  const onsetThresh =
    localStartFloor < cueRef * 0.55 ? Math.max(baseThresh, localStartFloor * 1.42) : baseThresh;

  return { active, onsetThresh, cueRef, cuePeak };
}

function startsBelowOnset(smooth, fStart, fEnd, onsetThresh) {
  if (smooth[fStart] < onsetThresh) return true;
  if (fStart + 1 <= fEnd && smooth[fStart + 1] < onsetThresh) return true;
  if (fStart <= 1 && fStart + 2 <= fEnd && smooth[fStart + 2] < onsetThresh) return true;
  return false;
}

function getOnsetScanStart(smooth, fStart, fEnd, onsetThresh) {
  if (fStart === 0 && smooth[0] >= onsetThresh) {
    if (fStart + 2 <= fEnd && smooth[1] >= onsetThresh && smooth[2] < onsetThresh) {
      return 2;
    }
    if (fStart + 1 <= fEnd && smooth[1] < onsetThresh) {
      return 1;
    }
  }
  return fStart;
}

function ensureMonotonicCues(cues, durationSec = 0) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const hasDur = typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0;
  const maxStart = hasDur ? Math.max(0, durationSec - 0.05) : Infinity;

  const out = [];
  for (const raw of cues) {
    let start = Math.max(0, Number(raw.start) || 0);
    if (hasDur && start >= maxStart) continue;
    let end = Math.max(start + 0.15, Number(raw.end) || start + 0.3);
    if (hasDur) end = Math.min(durationSec, end);
    if (end <= start) end = hasDur ? Math.min(durationSec, start + 0.15) : start + 0.3;

    if (out.length > 0) {
      const prev = out[out.length - 1];
      if (start < prev.end) {
        prev.end = Math.max(prev.start + 0.25, start);
        if (hasDur) prev.end = Math.min(durationSec, prev.end);
        if (start < prev.end) {
          start = prev.end;
        }
        if (hasDur && start >= Math.max(0, durationSec - 0.12)) {
          continue;
        }
        if (end < start + 0.2) {
          end = hasDur ? Math.min(durationSec, start + 0.3) : start + 0.3;
        }
      }
    }

    if (end <= start) continue;
    out.push({
      ...raw,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3))
    });
  }
  return out;
}

function cueNormKey(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/^[-–—•\s]+/, "")
    .replace(/[.,!?¡¿。！？…:;'"«»()\[\]]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function collapseIntraCueRepeats(text) {
  let out = String(text || "").trim();
  if (!out) return "";
  // Collapse any short 1-5 token phrase repeated >= 4 consecutive times inside one cue
  const phraseLoopRe = /((?:[-–—]\s*)?[A-Za-zÀ-ÖØ-öø-ÿ0-9¡¿\u4e00-\u9fff']+(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ0-9¡¿\u4e00-\u9fff']+){0,4}[.,!?¡¿。！？…]*)(?:\s+\1){3,}/gi;
  out = out.replace(phraseLoopRe, "$1");
  return out.replace(/\s+/g, " ").trim();
}

/**
 * Collapse Whisper hallucination repetition loops (consecutive identical streaks,
 * period-2 A/B loops, and intra-cue phrase loops) and enforce strict clip duration bounds.
 *
 * @param {Array<{start: number, end: number, text: string}>} cues
 * @param {number} [durationSec=0]
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export function sanitizeRepetitiveCues(cues, durationSec = 0) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const hasDur = typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0;

  // Pass 1: clean intra-cue loops & drop out-of-bounds cues
  const cleaned = [];
  for (const c of cues) {
    const start = Math.max(0, Number(c.start) || 0);
    if (hasDur && start >= durationSec - 0.05) continue;
    const text = collapseIntraCueRepeats(c.text);
    if (!text) continue;
    let end = Math.max(start + 0.15, Number(c.end) || start + 0.3);
    if (hasDur) end = Math.min(durationSec, end);
    cleaned.push({ ...c, start, end, text });
  }
  if (cleaned.length === 0) return [];

  // Pass 2: collapse consecutive identical streaks
  const deduped = [];
  let i = 0;
  while (i < cleaned.length) {
    const key = cueNormKey(cleaned[i].text);
    if (!key) {
      deduped.push(cleaned[i]);
      i++;
      continue;
    }
    let j = i + 1;
    while (j < cleaned.length && cueNormKey(cleaned[j].text) === key) {
      j++;
    }
    const streakLen = j - i;
    if (streakLen >= 3) {
      const first = cleaned[i];
      deduped.push({
        ...first,
        end: Math.min(first.end, first.start + 1.5)
      });
    } else if (streakLen === 2) {
      const first = cleaned[i];
      const second = cleaned[i + 1];
      deduped.push(first);
      if (second.start - first.end >= 0.25) {
        deduped.push(second);
      }
    } else {
      deduped.push(cleaned[i]);
    }
    i = j;
  }

  // Pass 3: collapse period-2 alternating loops (A, B, A, B, A, B)
  const noAltLoop = [];
  let k = 0;
  while (k < deduped.length) {
    if (k + 5 < deduped.length) {
      const kA = cueNormKey(deduped[k].text);
      const kB = cueNormKey(deduped[k + 1].text);
      if (kA && kB && kA !== kB) {
        let pairs = 1;
        while (
          k + pairs * 2 + 1 < deduped.length &&
          cueNormKey(deduped[k + pairs * 2].text) === kA &&
          cueNormKey(deduped[k + pairs * 2 + 1].text) === kB
        ) {
          pairs++;
        }
        if (pairs >= 3) {
          noAltLoop.push(deduped[k], deduped[k + 1]);
          k += pairs * 2;
          continue;
        }
      }
    }
    noAltLoop.push(deduped[k]);
    k++;
  }

  return ensureMonotonicCues(noAltLoop, durationSec);
}

/**
 * Forward voice-onset subtitle aligner for Whisper segments.
 * Trims leading silence and BGM intros cleanly without shifting cues early.
 *
 * @param {Array<{start: number, end: number, text: string}>} cues
 * @param {Float32Array} audio
 * @param {number} [sampleRate=16000]
 * @param {ReturnType<typeof computeVocalEnvelope> | null} [precomputedEnv=null]
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export function alignCuesToAudioOnset(cues, audio, sampleRate = 16000, precomputedEnv = null) {
  if (!Array.isArray(cues) || cues.length === 0) return cues;
  const env = precomputedEnv || computeVocalEnvelope(audio, sampleRate);
  if (!env) return ensureMonotonicCues(cues);

  const { smooth, numFrames, frameSec } = env;
  const out = [];

  for (let idx = 0; idx < cues.length; idx++) {
    const cue = cues[idx];
    const start = Math.max(0, Number(cue.start) || 0);
    const origDur = Math.max(0.2, (Number(cue.end) || start + 0.2) - start);
    const end = start + origDur;

    const fStart = Math.max(0, Math.min(numFrames - 1, Math.floor(start / frameSec)));
    const fEnd = Math.max(fStart, Math.min(numFrames - 1, Math.ceil(end / frameSec)));
    const { active, onsetThresh } = getCueThresholdStats(env, fStart, fEnd);

    const minCueDur = Math.min(0.45, origDur);
    let newStart = start;
    let newEnd = end;

    if (active) {
      if (startsBelowOnset(smooth, fStart, fEnd, onsetThresh)) {
        const scanStart = getOnsetScanStart(smooth, fStart, fEnd, onsetThresh);
        let onsetFrame = -1;
        for (let f = scanStart; f <= fEnd; f++) {
          const hasThree =
            f + 2 <= fEnd &&
            smooth[f] >= onsetThresh &&
            smooth[f + 1] >= onsetThresh &&
            smooth[f + 2] >= onsetThresh;
          const hasTwoStrong =
            f + 1 <= fEnd &&
            smooth[f] >= onsetThresh * 1.5 &&
            smooth[f + 1] >= onsetThresh * 1.5;
          if (hasThree || hasTwoStrong) {
            onsetFrame = f;
            break;
          }
        }

        if (onsetFrame >= 0) {
          const onsetSec = onsetFrame * frameSec;
          const maxTrim = start <= 0.05 || idx === 0 ? origDur * 0.65 : origDur * 0.5;
          if (onsetSec - start >= 0.08) {
            const candidateStart = Math.min(onsetSec, start + maxTrim, end - minCueDur);
            if (candidateStart > newStart) {
              newStart = candidateStart;
            }
          }
        }
      }

      const fMinEndScan = Math.max(fStart + 1, Math.floor(newStart / frameSec) + 1);
      const endThresh = onsetThresh * 0.85;
      let lastVoiceFrame = -1;
      for (let f = fEnd; f >= fMinEndScan; f--) {
        if (smooth[f] >= endThresh && smooth[f - 1] >= endThresh) {
          lastVoiceFrame = f;
          break;
        }
      }

      if (lastVoiceFrame >= 0) {
        const voiceEndSec = (lastVoiceFrame + 1) * frameSec + 0.18;
        if (voiceEndSec < end - 0.25) {
          newEnd = Math.max(newStart + minCueDur, Math.min(end, voiceEndSec));
        }
      }
    }

    out.push({
      ...cue,
      start: newStart,
      end: Math.max(newStart + minCueDur, newEnd)
    });
  }

  return ensureMonotonicCues(out);
}

/**
 * Split jammed multi-sentence Whisper segments into crisp sentence cues snapped to
 * real pause-end voice onsets (ending cue[k] at pause start and starting cue[k+1]
 * at pause end), then run onset/trailing alignment on every cue.
 *
 * @param {Array<{start: number, end: number, text: string}>} cues
 * @param {Float32Array | null} audio
 * @param {number} [sampleRate=16000]
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export function splitAndAlignCues(cues, audio, sampleRate = 16000, durationSec = 0) {
  if (!Array.isArray(cues) || cues.length === 0) return cues;
  const env = computeVocalEnvelope(audio, sampleRate);
  const expanded = [];

  for (let idx = 0; idx < cues.length; idx++) {
    const cue = cues[idx];
    const start = Math.max(0, Number(cue.start) || 0);
    const origDur = Math.max(0.2, (Number(cue.end) || start + 0.2) - start);
    const end = start + origDur;
    const maxPieces = Math.max(1, Math.floor(origDur / 0.7));
    const pieces = splitCueTextSmart(cue.text, { maxPieces });

    if (pieces.length <= 1) {
      expanded.push({ ...cue, start, end });
      continue;
    }

    let spanStart = start;
    let spanEnd = end;
    const minSpan = pieces.length * 0.55;

    if (env) {
      const { smooth, numFrames, frameSec } = env;
      const fStart = Math.max(0, Math.min(numFrames - 1, Math.floor(start / frameSec)));
      const fEnd = Math.max(fStart, Math.min(numFrames - 1, Math.ceil(end / frameSec)));
      const { active, onsetThresh } = getCueThresholdStats(env, fStart, fEnd);

      if (active) {
        if (startsBelowOnset(smooth, fStart, fEnd, onsetThresh)) {
          const scanStart = getOnsetScanStart(smooth, fStart, fEnd, onsetThresh);
          for (let f = scanStart; f <= fEnd; f++) {
            const hasOnset =
              (f + 2 <= fEnd &&
                smooth[f] >= onsetThresh &&
                smooth[f + 1] >= onsetThresh &&
                smooth[f + 2] >= onsetThresh) ||
              (f + 1 <= fEnd && smooth[f] >= onsetThresh * 1.5 && smooth[f + 1] >= onsetThresh * 1.5);
            if (hasOnset) {
              const cand = Math.min(f * frameSec, end - minSpan);
              if (cand - start > 0.08) spanStart = cand;
              break;
            }
          }
        }
        const fMinEnd = Math.max(fStart + 1, Math.floor(spanStart / frameSec) + 1);
        const endThresh = onsetThresh * 0.85;
        for (let f = fEnd; f >= fMinEnd; f--) {
          if (smooth[f] >= endThresh && smooth[f - 1] >= endThresh) {
            const voiceEndSec = (f + 1) * frameSec + 0.18;
            if (voiceEndSec < spanEnd - 0.25 && voiceEndSec >= spanStart + minSpan) {
              spanEnd = voiceEndSec;
            }
            break;
          }
        }
      }
    }

    const weights = pieces.map((p) => Math.max(2, p.length));
    const totalW = weights.reduce((a, b) => a + b, 0) || 1;
    const avgPieceDur = (spanEnd - spanStart) / pieces.length;

    const subStarts = [spanStart];
    const subEnds = [];
    let prevStart = spanStart;
    let accumW = 0;

    for (let k = 0; k < pieces.length - 1; k++) {
      accumW += weights[k];
      const rawEst = spanStart + (spanEnd - spanStart) * (accumW / totalW);
      const minAllowed = prevStart + 0.55;
      const maxAllowed = Math.max(minAllowed, spanEnd - 0.55 * (pieces.length - 1 - k));
      const estSec = Math.max(minAllowed, Math.min(maxAllowed, rawEst));

      let prevCueEnd = estSec;
      let nextCueStart = estSec;

      if (env && maxAllowed > minAllowed + 0.06) {
        const { smooth, numFrames, frameSec } = env;
        const searchWin = Math.min(1.1, avgPieceDur * 0.38);
        const winStartSec = Math.max(minAllowed, estSec - searchWin);
        const winEndSec = Math.min(maxAllowed, estSec + searchWin);
        const wStartF = Math.max(1, Math.min(numFrames - 2, Math.floor(winStartSec / frameSec)));
        const wEndF = Math.max(wStartF, Math.min(numFrames - 2, Math.ceil(winEndSec / frameSec)));

        const winVals = [];
        for (let f = wStartF; f <= wEndF; f++) winVals.push(smooth[f]);
        winVals.sort((a, b) => a - b);
        const localSpeechRef = winVals[Math.floor((winVals.length - 1) * 0.7)] || 0;

        let bestFrame = -1;
        let bestValleyVal = Infinity;
        let bestScore = Infinity;
        for (let f = wStartF; f <= wEndF; f++) {
          const avg3 = (smooth[f - 1] + smooth[f] + smooth[f + 1]) / 3;
          const distNorm = Math.abs(f * frameSec - estSec) / Math.max(0.2, searchWin);
          const score = avg3 * (1 + 0.15 * distNorm);
          if (score < bestScore) {
            bestScore = score;
            bestValleyVal = avg3;
            bestFrame = f;
          }
        }

        if (bestFrame >= 0 && localSpeechRef > 0 && bestValleyVal < localSpeechRef * 0.65) {
          const pauseThresh = Math.max(bestValleyVal * 1.5, localSpeechRef * 0.45);
          const minAllowedFrame = Math.max(1, Math.min(numFrames - 2, Math.ceil(minAllowed / frameSec)));
          const maxAllowedFrame = Math.max(
            minAllowedFrame,
            Math.min(numFrames - 2, Math.floor(maxAllowed / frameSec))
          );

          let pauseStartFrame = bestFrame;
          while (pauseStartFrame > minAllowedFrame && smooth[pauseStartFrame - 1] <= pauseThresh) {
            pauseStartFrame--;
          }

          let pauseEndFrame = bestFrame;
          while (pauseEndFrame < maxAllowedFrame && smooth[pauseEndFrame + 1] <= pauseThresh) {
            pauseEndFrame++;
          }

          prevCueEnd = Math.max(
            minAllowed,
            Math.min(bestFrame * frameSec, pauseStartFrame * frameSec + 0.12)
          );
          nextCueStart = Math.max(prevCueEnd, Math.min(maxAllowed, pauseEndFrame * frameSec));
        }
      }

      subEnds.push(prevCueEnd);
      subStarts.push(nextCueStart);
      prevStart = nextCueStart;
    }
    subEnds.push(Math.max(prevStart + 0.3, spanEnd));

    for (let k = 0; k < pieces.length; k++) {
      expanded.push({
        ...cue,
        start: subStarts[k],
        end: subEnds[k],
        text: pieces[k]
      });
    }
  }

  const effectiveDur = durationSec > 0 ? durationSec : audio ? audio.length / sampleRate : 0;
  const aligned = env ? alignCuesToAudioOnset(expanded, audio, sampleRate, env) : ensureMonotonicCues(expanded, effectiveDur);
  return sanitizeRepetitiveCues(aligned, effectiveDur);
}

const TRAILING_PUNCT_ONLY_RE = /^[,.;:!?。，！？…\u2014\u2013)\]"'»]+$/;
const OPENING_PUNCT_ONLY_RE = /^[¿¡(\["'«]+$/;
const WORD_HALLUCINATION_RE = /^(\[[^\]]{1,28}\]|\([^)]{1,28}\)|♪+|…+|\.+|-+|_+)$/i;
const ABBR_END_RE = /\b(Mr|Mrs|Ms|Dr|Prof|Sr|Sra|Srta|St|vs|etc)\.$/i;

function getWordCharLen(text) {
  const stripped = String(text || "").replace(/[\s,.;:!?。，！？…\u2014\u2013¿¡()\[\]"'«»]/g, "");
  return Math.max(1, stripped.length);
}

function estNormalWordDur(text) {
  const len = getWordCharLen(text);
  if (isCjkDominant(text)) {
    return Math.min(0.85, Math.max(0.24, len * 0.22 + 0.12));
  }
  return Math.min(0.75, Math.max(0.26, len * 0.085 + 0.16));
}

function maxPlausibleWordDur(text) {
  const len = getWordCharLen(text);
  if (isCjkDominant(text)) {
    return Math.max(0.9, len * 0.30 + 0.30);
  }
  return Math.max(0.85, len * 0.13 + 0.28);
}

function isSentenceEndWord(text) {
  const t = String(text || "").trim();
  if (!/[.!?。！？…]$/.test(t)) return false;
  if (ABBR_END_RE.test(t)) return false;
  return true;
}

function findQuietOnsetInRange(env, rangeStart, rangeEnd) {
  if (!env || rangeEnd <= rangeStart + 0.12) return -1;
  const { smooth, numFrames, frameSec } = env;
  const fStart = Math.max(0, Math.min(numFrames - 1, Math.floor(rangeStart / frameSec)));
  const fEnd = Math.max(fStart, Math.min(numFrames - 1, Math.ceil(rangeEnd / frameSec)));
  if (fEnd <= fStart + 1) return -1;

  const { active, onsetThresh } = getCueThresholdStats(env, fStart, fEnd);
  if (!active) return -1;
  if (!startsBelowOnset(smooth, fStart, fEnd, onsetThresh)) return -1;

  const scanStart = getOnsetScanStart(smooth, fStart, fEnd, onsetThresh);

  for (let f = scanStart; f <= fEnd; f++) {
    const hasThree =
      f + 2 <= fEnd &&
      smooth[f] >= onsetThresh &&
      smooth[f + 1] >= onsetThresh &&
      smooth[f + 2] >= onsetThresh;
    const hasTwoStrong =
      f + 1 <= fEnd &&
      smooth[f] >= onsetThresh * 1.5 &&
      smooth[f + 1] >= onsetThresh * 1.5;
    if (hasThree || hasTwoStrong) {
      const onsetSec = f * frameSec;
      if (onsetSec >= rangeStart + 0.10) {
        return onsetSec;
      }
      return -1;
    }
  }
  return -1;
}

function findLoudestWindow(env, rangeStart, rangeEnd, windowDur) {
  const { smooth, numFrames, frameSec } = env;
  const fStart = Math.max(0, Math.min(numFrames - 1, Math.floor(rangeStart / frameSec)));
  const fEnd = Math.max(fStart, Math.min(numFrames - 1, Math.ceil(rangeEnd / frameSec)));
  const winFrames = Math.max(1, Math.round(windowDur / frameSec));
  if (fEnd - fStart + 1 <= winFrames) return null;

  let curSum = 0;
  for (let i = 0; i < winFrames; i++) {
    curSum += smooth[fStart + i];
  }
  let bestSum = curSum;
  let bestStartF = fStart;

  for (let f = fStart + 1; f + winFrames - 1 <= fEnd; f++) {
    curSum += smooth[f + winFrames - 1] - smooth[f - 1];
    if (curSum > bestSum) {
      bestSum = curSum;
      bestStartF = f;
    }
  }

  const candStart = Math.max(rangeStart, bestStartF * frameSec);
  const candEnd = Math.min(rangeEnd, candStart + windowDur);
  return [candStart, Math.max(candStart + 0.18, candEnd)];
}

/**
 * Group Whisper word-level cross-attention timestamp chunks into crisp sentence
 * subtitle cues, de-stretching any leading/trailing DTW over-extensions caused
 * by intro BGM or mid-clip silences.
 *
 * @param {Array<{text?: string, timestamp?: [number|null, number|null]}>} wordChunks
 * @param {Float32Array | null} audio
 * @param {number} [sampleRate=16000]
 * @param {number} [durationSec=0]
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export function groupWordChunksIntoCues(wordChunks, audio, sampleRate = 16000, durationSec = 0) {
  if (!Array.isArray(wordChunks) || wordChunks.length === 0) return [];

  // Step A: Normalize & merge punctuation (guard against beyond-duration pileups)
  const words = [];
  let pendingPrefix = "";
  let pendingPrefixStart = null;
  let lastRawStart = null;
  let lastNormWord = "";
  let sameTsRepeat = 0;

  for (let i = 0; i < wordChunks.length; i++) {
    const raw = wordChunks[i];
    const clean = String(raw?.text || "")
      .replace(/<\|[^|>]+\|>/g, " ")
      .replace(/\uFFFD/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean) continue;

    const ts = Array.isArray(raw?.timestamp) ? raw.timestamp : [null, null];
    const rawStart = typeof ts[0] === "number" && Number.isFinite(ts[0]) ? Math.max(0, ts[0]) : null;
    const rawEnd = typeof ts[1] === "number" && Number.isFinite(ts[1]) ? Math.max(0, ts[1]) : null;

    if (durationSec > 0 && rawStart !== null && rawStart >= durationSec - 0.05 && words.length > 0) {
      break;
    }

    if (TRAILING_PUNCT_ONLY_RE.test(clean)) {
      if (words.length > 0) {
        const prev = words[words.length - 1];
        prev.text = `${prev.text}${clean}`;
        if (rawEnd !== null && rawEnd > prev.end) {
          prev.end = durationSec > 0 ? Math.min(durationSec, rawEnd) : rawEnd;
        }
      }
      continue;
    }

    if (OPENING_PUNCT_ONLY_RE.test(clean)) {
      pendingPrefix += clean;
      if (pendingPrefixStart === null && rawStart !== null) {
        pendingPrefixStart = rawStart;
      }
      continue;
    }

    if (WORD_HALLUCINATION_RE.test(clean)) {
      pendingPrefix = "";
      pendingPrefixStart = null;
      continue;
    }

    const normTok = cueNormKey(clean);
    if (
      rawStart !== null &&
      lastRawStart !== null &&
      Math.abs(rawStart - lastRawStart) <= 0.02 &&
      normTok &&
      normTok === lastNormWord
    ) {
      sameTsRepeat++;
      if (sameTsRepeat >= 2) {
        pendingPrefix = "";
        pendingPrefixStart = null;
        continue;
      }
    } else {
      lastRawStart = rawStart;
      lastNormWord = normTok;
      sameTsRepeat = 0;
    }

    const prevEnd = words.length > 0 ? words[words.length - 1].end : 0;
    let wStart = rawStart !== null ? rawStart : prevEnd;
    if (pendingPrefixStart !== null && pendingPrefixStart < wStart) {
      wStart = pendingPrefixStart;
    }
    if (wStart < prevEnd) wStart = prevEnd;
    if (durationSec > 0 && wStart >= durationSec - 0.05 && words.length > 0) {
      break;
    }

    let wEnd = rawEnd;
    if (wEnd === null) {
      let nextValidStart = null;
      for (let j = i + 1; j < wordChunks.length; j++) {
        const nts = wordChunks[j]?.timestamp;
        if (Array.isArray(nts) && typeof nts[0] === "number" && Number.isFinite(nts[0]) && nts[0] > wStart) {
          nextValidStart = nts[0];
          break;
        }
      }
      wEnd =
        nextValidStart !== null
          ? nextValidStart
          : Math.min(durationSec > 0 ? durationSec : wStart + 0.5, wStart + 0.5);
    }

    if (durationSec > 0) {
      wEnd = Math.min(durationSec, wEnd);
    }
    if (wEnd <= wStart) {
      wEnd = durationSec > 0 ? Math.min(durationSec, wStart + 0.12) : wStart + 0.12;
    }
    if (wEnd <= wStart) {
      break;
    }

    const finalText = pendingPrefix ? `${pendingPrefix}${clean}` : clean;
    pendingPrefix = "";
    pendingPrefixStart = null;

    words.push({
      text: finalText,
      start: wStart,
      end: wEnd
    });
  }

  if (words.length === 0) return [];

  // Step B: De-stretch Whisper DTW stretched words
  const env = computeVocalEnvelope(audio, sampleRate);

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const dur = w.end - w.start;
    const maxDur = maxPlausibleWordDur(w.text);
    const targetDur = estNormalWordDur(w.text);

    if (dur > maxDur) {
      if (words.length === 1) {
        if (env) {
          const burst = findLoudestWindow(env, w.start, w.end, targetDur);
          if (burst) {
            w.start = burst[0];
            w.end = burst[1];
          }
        } else if (w.start <= 0.05) {
          w.start = Math.max(w.start, w.end - targetDur);
        }
      } else if (
        i === 0 ||
        isSentenceEndWord(words[i - 1].text) ||
        (w.start <= 0.05 && words[i + 1] && words[i + 1].start - w.end <= 0.2)
      ) {
        const onset = env ? findQuietOnsetInRange(env, w.start, Math.max(w.start, w.end - 0.15)) : -1;
        if (onset >= 0 && w.end - onset >= 0.18 && w.end - onset <= maxDur * 1.15) {
          w.start = onset;
        } else {
          w.start = Math.max(w.start, w.end - targetDur);
        }
      } else if (i === words.length - 1 || isSentenceEndWord(w.text)) {
        w.end = Math.min(w.end, w.start + Math.max(targetDur, 0.45));
      } else {
        if (words[i + 1] && words[i + 1].start - w.end <= 0.15) {
          w.start = Math.max(w.start, w.end - targetDur);
        } else {
          w.end = Math.min(w.end, w.start + Math.max(targetDur, 0.45));
        }
      }
    } else if (i === 0 && w.start <= 0.05 && env) {
      const onset = findQuietOnsetInRange(env, w.start, Math.max(w.start, w.end - 0.15));
      if (onset >= 0.12 && w.end - onset >= 0.18) {
        w.start = onset;
      }
    }

    // Keep monotonic invariant with previous word if adjusted
    if (i > 0 && w.start < words[i - 1].end) {
      w.start = Math.min(w.end - 0.12, words[i - 1].end);
      if (w.start < 0) w.start = 0;
    }
  }

  // Step C: Group words into crisp sentence cues
  const rawCues = [];
  let buf = [];
  let bufText = "";

  const flushBuf = () => {
    if (buf.length === 0) return;
    rawCues.push({
      start: buf[0].start,
      end: buf[buf.length - 1].end,
      text: bufText.trim()
    });
    buf = [];
    bufText = "";
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (buf.length > 0) {
      const prev = buf[buf.length - 1];
      const gap = w.start - prev.end;
      const hasClausePunct = /[,;:\uFF0C\uFF1B\uFF1A—–]$/.test(prev.text);
      const maxLen = isCjkDominant(bufText) ? 26 : 66;
      const span = prev.end - buf[0].start;

      const shouldFlush =
        gap >= 0.45 ||
        (gap >= 0.28 && (hasClausePunct || buf.length >= 4 || bufText.length >= 28)) ||
        (buf.length >= 2 && bufText.length + 1 + w.text.length > maxLen) ||
        buf.length >= 13 ||
        (span >= 5.2 && (hasClausePunct || gap >= 0.12 || buf.length >= 6));

      if (shouldFlush) {
        flushBuf();
      }
    }

    buf.push(w);
    bufText = buf.length === 1 ? w.text : joinSmartPieces(bufText, w.text);

    if (isSentenceEndWord(w.text)) {
      flushBuf();
    }
  }
  flushBuf();

  if (rawCues.length === 0) return [];

  // Step D: Finalize readable non-early timestamps
  const finalCues = [];
  for (let i = 0; i < rawCues.length; i++) {
    const cur = rawCues[i];
    const nextStart = i + 1 < rawCues.length ? rawCues[i + 1].start : Infinity;
    const maxByDur = durationSec > 0 ? durationSec : Infinity;
    const maxByNext = Number.isFinite(nextStart) ? Math.max(cur.start + 0.1, nextStart - 0.02) : Infinity;

    let end = Math.min(cur.end + 0.15, maxByNext, maxByDur);
    const minEnd = Math.min(cur.start + 0.35, Number.isFinite(nextStart) ? nextStart : Infinity, maxByDur);
    if (end < minEnd) {
      end = minEnd;
    }
    if (end <= cur.start) {
      end = durationSec > 0 ? Math.min(durationSec, cur.start + 0.2) : cur.start + 0.3;
    }

    finalCues.push({
      start: cur.start,
      end,
      text: cur.text
    });
  }

  return sanitizeRepetitiveCues(finalCues, durationSec);
}
