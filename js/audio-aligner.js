/**
 * Waveform voice-onset subtitle aligner for Whisper segments.
 * Trims leading silence / low-frequency BGM rumble before speech begins
 * and trims excessive trailing silence so subtitles appear in sync with voice.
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
  for (let idx = 0; idx < cues.length; idx++) {
    const cue = cues[idx];
    const start = Math.max(0, Number(cue.start) || 0);
    const origDur = Math.max(0.2, (Number(cue.end) || start + 0.2) - start);
    const end = start + origDur;

    const fStart = Math.max(0, Math.min(numFrames - 1, Math.floor(start / frameSec)));
    const fEnd = Math.max(fStart, Math.min(numFrames - 1, Math.ceil(end / frameSec)));

    let cuePeak = 0;
    for (let f = fStart; f <= fEnd; f++) {
      if (smooth[f] > cuePeak) cuePeak = smooth[f];
    }

    const minCueDur = Math.min(0.45, origDur);
    let newStart = start;
    let newEnd = end;

    if (cuePeak > p15 * 1.15) {
      const thresh = Math.max(p15 * 1.45, p15 + (cuePeak - p15) * 0.2, 0.004);

      let onsetFrame = -1;
      for (let f = fStart; f <= fEnd; f++) {
        const hasThree =
          f + 2 <= fEnd &&
          smooth[f] >= thresh &&
          smooth[f + 1] >= thresh &&
          smooth[f + 2] >= thresh;
        const hasTwoStrong =
          f + 1 <= fEnd &&
          smooth[f] >= thresh * 1.5 &&
          smooth[f + 1] >= thresh * 1.5;
        if (hasThree || hasTwoStrong) {
          onsetFrame = f;
          break;
        }
      }

      if (onsetFrame >= 0) {
        const onsetSec = onsetFrame * frameSec;
        const maxTrim = start <= 0.05 || idx === 0 ? origDur * 0.65 : origDur * 0.55;
        if (onsetSec - start >= 0.08) {
          const candidateStart = Math.min(onsetSec - 0.04, start + maxTrim, end - minCueDur);
          if (candidateStart > newStart) {
            newStart = candidateStart;
          }
        }
      }

      const fMinEndScan = Math.max(fStart + 1, Math.floor(newStart / frameSec) + 1);
      const endThresh = thresh * 0.85;
      let lastVoiceFrame = -1;
      for (let f = fEnd; f >= fMinEndScan; f--) {
        if (smooth[f] >= endThresh && smooth[f - 1] >= endThresh) {
          lastVoiceFrame = f;
          break;
        }
      }

      if (lastVoiceFrame >= 0) {
        const voiceEndSec = (lastVoiceFrame + 1) * frameSec + 0.16;
        if (voiceEndSec < end - 0.25) {
          newEnd = Math.max(newStart + minCueDur, Math.min(end, voiceEndSec));
        }
      }
    }

    // Conservative floor for Whisper + AAC decoder priming early onset bias
    if (newStart - start < 0.12 && origDur >= 0.75) {
      const floorStart = Math.min(start + 0.12, newEnd - minCueDur);
      if (floorStart > newStart) {
        newStart = floorStart;
      }
    }

    out.push({
      ...cue,
      start: newStart,
      end: Math.max(newStart + minCueDur, newEnd)
    });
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
