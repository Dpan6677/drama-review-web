/**
 * Bidirectional waveform voice-onset subtitle aligner for Whisper segments.
 * Fixes BOTH early cues (trims leading silence/BGM rumble) AND late cues
 * (pulls start back to true voice onset after a preceding silence gap),
 * without over-trimming soft speech or adding artificial delays.
 *
 * @param {Array<{start: number, end: number, text: string}>} cues
 * @param {Float32Array} audio
 * @param {number} [sampleRate=16000]
 * @returns {Array<{start: number, end: number, text: string}>}
 */
export function alignCuesToAudioOnset(cues, audio, sampleRate = 16000) {
  if (!Array.isArray(cues) || cues.length === 0 || !audio || audio.length < sampleRate * 0.2) {
    return cues;
  }

  const frameSec = 0.02;
  const frameSamples = Math.max(1, Math.round(sampleRate * frameSec));
  const numFrames = Math.floor(audio.length / frameSamples);
  if (numFrames < 5) {
    return cues;
  }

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
  if (p90 < 0.002) {
    return cues;
  }

  const out = [];
  let prevEndSec = 0;

  for (let idx = 0; idx < cues.length; idx++) {
    const cue = cues[idx];
    const start = Math.max(0, Number(cue.start) || 0);
    const origDur = Math.max(0.2, (Number(cue.end) || start + 0.2) - start);
    const end = start + origDur;

    const fStart = Math.max(0, Math.min(numFrames - 1, Math.floor(start / frameSec)));
    const fEnd = Math.max(fStart, Math.min(numFrames - 1, Math.ceil(end / frameSec)));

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

    const minCueDur = Math.min(0.45, origDur);
    let newStart = start;
    let newEnd = end;

    if (cueRef > p15 * 1.15 || cuePeak > p15 * 1.35) {
      // Soft-speech-safe adaptive onset threshold: never scaled up by a single shout
      const onsetThresh = Math.max(
        p15 * 1.45,
        Math.min(p15 + (cueRef - p15) * 0.14, p15 * 2.2 + 0.007),
        0.004
      );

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

  // Ensure monotonic non-overlapping cues and round to 3 decimals
  if (out.length > 0) {
    out[0].start = Math.max(0, out[0].start);
  }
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
