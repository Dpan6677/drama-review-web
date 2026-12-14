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

  // Protect abbreviations and decimal numbers before sentence-end splitting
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

  // Restore protected dots and split overlong run-on clauses
  let pieces = [];
  for (const rawSeg of sentenceChunks) {
    const restored = rawSeg.replaceAll(DOT_HOLD, ".").trim();
    if (!restored) continue;
    const cjk = isCjkDominant(restored);
    const limit = cjk ? maxCjkChars : maxLatinChars;
    pieces.push(...splitOverlongClause(restored, limit, cjk));
  }

  // Merge tiny stray fragments (< 3 chars) into neighbor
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

  // Enforce maxPieces cap by merging shortest adjacent pair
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

  // Compute 20ms frame RMS after 1st-order pre-emphasis high-pass filter (y = x[n] - 0.94 * x[n-1])
  // to suppress low-frequency BGM rumble while preserving speech formants and consonants.
  const rms = new Float32Array(numFrames);
  let prevSample = 0;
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

  // 3-frame moving average smoothing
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
  const active = cueRef > p15 * 1.15 || cuePeak > p15 * 1.35;
  const onsetThresh = Math.max(
    p15 * 1.45,
    Math.min(p15 + (cueRef - p15) * 0.14, p15 * 2.2 + 0.007),
    0.004
  );
  return { active, onsetThresh, cueRef, cuePeak };
}

function ensureMonotonicCues(cues) {
  if (!Array.isArray(cues) || cues.length === 0) return [];
  const out = cues.map((c) => ({ ...c }));
  out[0].start = Math.max(0, Number(out[0].start) || 0);
  for (let i = 1; i < out.length; i++) {
    if (out[i].start < out[i - 1].end) {
      out[i - 1].end = Math.max(out[i - 1].start + 0.3, out[i].start);
      if (out[i].start < out[i - 1].end) {
        out[i].start = out[i - 1].end;
      }
      if (out[i].end < out[i].start + 0.3) {
        out[i].end = out[i].start + 0.3;
      }
    }
  }
  for (let i = 0; i < out.length; i++) {
    out[i].start = Number(out[i].start.toFixed(3));
    out[i].end = Number(Math.max(out[i].start + 0.3, out[i].end).toFixed(3));
  }
  return out;
}

/**
 * Bidirectional waveform voice-onset subtitle aligner for Whisper segments.
 * Fixes BOTH early cues (trims leading silence/BGM rumble) AND late cues
 * (pulls start back to true voice onset after a preceding silence gap),
 * without over-trimming soft speech or adding artificial delays.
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
  let prevEndSec = 0;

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
      if (smooth[fStart] < onsetThresh) {
        // Case A: Cue started in silence/BGM -> scan forward to voice onset (fixes EARLY subtitle)
        let onsetFrame = -1;
        for (let f = fStart; f <= fEnd; f++) {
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
            const candidateStart = Math.min(onsetSec - 0.06, start + maxTrim, end - minCueDur);
            if (candidateStart > newStart) {
              newStart = candidateStart;
            }
          }
        }
      } else {
        // Case B: Already mid-speech at fStart -> check backward up to 0.46s for true onset after silence (fixes LATE subtitle)
        const prevEndFrame = Math.min(fStart, Math.ceil(prevEndSec / frameSec));
        const minLookback = Math.max(prevEndFrame, fStart - 23);
        if (fStart > prevEndFrame + 2) {
          let silenceFrame = -1;
          for (let f = fStart - 1; f >= minLookback + 1; f--) {
            if (smooth[f] < onsetThresh && smooth[f - 1] < onsetThresh) {
              silenceFrame = f;
              break;
            }
          }
          if (silenceFrame >= 0) {
            const snappedStart = Math.max(prevEndSec, (silenceFrame + 1) * frameSec - 0.04);
            if (snappedStart < newStart - 0.04) {
              newStart = snappedStart;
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

    const finalEnd = Math.max(newStart + minCueDur, newEnd);
    out.push({
      ...cue,
      start: newStart,
      end: finalEnd
    });
    prevEndSec = finalEnd;
  }

  return ensureMonotonicCues(out);
}

/**
 * Split jammed multi-sentence Whisper segments into crisp sentence cues snapped to real
 * audio pause valleys, then run bidirectional voice-onset alignment on every cue.
 *
 * @param {Array<{start: number, end: number, text: string}>} cues
 * @param {Float32Array | null} audio
 * @param {number} [sampleRate=16000]
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export function splitAndAlignCues(cues, audio, sampleRate = 16000) {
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
        if (smooth[fStart] < onsetThresh) {
          for (let f = fStart; f <= fEnd; f++) {
            const hasOnset =
              (f + 2 <= fEnd &&
                smooth[f] >= onsetThresh &&
                smooth[f + 1] >= onsetThresh &&
                smooth[f + 2] >= onsetThresh) ||
              (f + 1 <= fEnd && smooth[f] >= onsetThresh * 1.5 && smooth[f + 1] >= onsetThresh * 1.5);
            if (hasOnset) {
              const cand = Math.min(f * frameSec - 0.05, end - minSpan);
              if (cand - start > 0.1) spanStart = cand;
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
    const boundaries = [spanStart];
    let prevBoundary = spanStart;
    let accumW = 0;
    const avgPieceDur = (spanEnd - spanStart) / pieces.length;

    for (let k = 0; k < pieces.length - 1; k++) {
      accumW += weights[k];
      const rawEst = spanStart + (spanEnd - spanStart) * (accumW / totalW);
      const minAllowed = prevBoundary + 0.55;
      const maxAllowed = Math.max(minAllowed, spanEnd - 0.55 * (pieces.length - 1 - k));
      const estSec = Math.max(minAllowed, Math.min(maxAllowed, rawEst));
      let chosen = estSec;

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
          const snapped = bestFrame * frameSec;
          if (snapped >= minAllowed && snapped <= maxAllowed) {
            chosen = snapped;
          }
        }
      }

      boundaries.push(chosen);
      prevBoundary = chosen;
    }
    boundaries.push(Math.max(prevBoundary + 0.3, spanEnd));

    for (let k = 0; k < pieces.length; k++) {
      expanded.push({
        ...cue,
        start: boundaries[k],
        end: boundaries[k + 1],
        text: pieces[k]
      });
    }
  }

  return env ? alignCuesToAudioOnset(expanded, audio, sampleRate, env) : ensureMonotonicCues(expanded);
}
