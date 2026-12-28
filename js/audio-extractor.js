function readFourCC(view, offset) {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

function iterMp4Boxes(view, start, limit, visitor) {
  let offset = start;
  while (offset + 8 <= limit) {
    const size32 = view.getUint32(offset, false);
    const type = readFourCC(view, offset + 4);
    let headerSize = 8;
    let boxSize = size32;

    if (size32 === 1) {
      if (offset + 16 > limit) break;
      const hi = view.getUint32(offset + 8, false);
      const lo = view.getUint32(offset + 12, false);
      boxSize = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size32 === 0) {
      boxSize = limit - offset;
    }

    if (boxSize < headerSize) break;
    const boxEnd = Math.min(limit, offset + boxSize);
    if (boxEnd <= offset + headerSize) {
      if (boxEnd <= offset) break;
      offset = boxEnd;
      continue;
    }

    const stop = visitor({ type, dataStart: offset + headerSize, boxEnd });
    if (stop === true) return true;
    offset = boxEnd;
  }
  return false;
}

/**
 * Parse MP4 Edit List (`moov > trak(soun) > edts > elst`) empty-edit start delay.
 * When AudioContext.decodeAudioData decodes raw AAC samples from sample 0, `<video>`
 * shifts playback by this edit-list delay; prepending matching silence keeps ASR aligned.
 *
 * @param {ArrayBuffer | Uint8Array} arrayBuffer
 * @returns {number} delay in seconds (0 if not applicable or outside 0.01..5.0s)
 */
export function parseMp4AudioStartDelaySec(arrayBuffer) {
  try {
    if (!arrayBuffer) return 0;
    const view =
      arrayBuffer instanceof Uint8Array
        ? new DataView(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength)
        : new DataView(arrayBuffer);
    if (view.byteLength < 16) return 0;

    let moovRange = null;
    iterMp4Boxes(view, 0, view.byteLength, (box) => {
      if (box.type === "moov") {
        moovRange = box;
        return true;
      }
      return false;
    });
    if (!moovRange) return 0;

    let movieTimescale = 0;
    const traks = [];
    iterMp4Boxes(view, moovRange.dataStart, moovRange.boxEnd, (box) => {
      if (box.type === "mvhd" && box.dataStart + 16 <= box.boxEnd) {
        const version = view.getUint8(box.dataStart);
        const tsOff = version === 1 ? box.dataStart + 20 : box.dataStart + 12;
        if (tsOff + 4 <= box.boxEnd) {
          movieTimescale = view.getUint32(tsOff, false);
        }
      } else if (box.type === "trak") {
        traks.push(box);
      }
      return false;
    });

    if (!movieTimescale || traks.length === 0) return 0;

    for (const trak of traks) {
      let mdiaRange = null;
      let edtsRange = null;
      iterMp4Boxes(view, trak.dataStart, trak.boxEnd, (box) => {
        if (box.type === "mdia") mdiaRange = box;
        else if (box.type === "edts") edtsRange = box;
        return false;
      });
      if (!mdiaRange || !edtsRange) continue;

      let isAudioTrack = false;
      iterMp4Boxes(view, mdiaRange.dataStart, mdiaRange.boxEnd, (box) => {
        if (box.type === "hdlr" && box.dataStart + 12 <= box.boxEnd) {
          if (readFourCC(view, box.dataStart + 8) === "soun") {
            isAudioTrack = true;
          }
          return true;
        }
        return false;
      });
      if (!isAudioTrack) continue;

      let elstRange = null;
      iterMp4Boxes(view, edtsRange.dataStart, edtsRange.boxEnd, (box) => {
        if (box.type === "elst") {
          elstRange = box;
          return true;
        }
        return false;
      });
      if (!elstRange || elstRange.dataStart + 8 > elstRange.boxEnd) continue;

      const version = view.getUint8(elstRange.dataStart);
      const entryCount = view.getUint32(elstRange.dataStart + 4, false);
      if (entryCount < 1) continue;

      const p = elstRange.dataStart + 8;
      let segmentDuration = 0;
      let isEmptyEdit = false;

      if (version === 1) {
        if (p + 16 > elstRange.boxEnd) continue;
        const dHi = view.getUint32(p, false);
        const dLo = view.getUint32(p + 4, false);
        segmentDuration = dHi * 4294967296 + dLo;
        const mHi = view.getInt32(p + 8, false);
        const mLo = view.getUint32(p + 12, false);
        isEmptyEdit = mHi === -1 && mLo === 0xffffffff;
      } else {
        if (p + 8 > elstRange.boxEnd) continue;
        segmentDuration = view.getUint32(p, false);
        const mediaTime = view.getInt32(p + 4, false);
        isEmptyEdit = mediaTime === -1;
      }

      if (isEmptyEdit && segmentDuration > 0) {
        const delaySec = segmentDuration / movieTimescale;
        if (delaySec >= 0.01 && delaySec <= 5.0) {
          return delaySec;
        }
      }
    }
  } catch {
    return 0;
  }
  return 0;
}

/**
 * Peak-safe RMS normalization for vocal speech clarity prior to Whisper ASR.
 *
 * @param {Float32Array} samples
 * @returns {Float32Array}
 */
export function normalizeVocalPcm(samples) {
  if (!samples || samples.length === 0) return samples;

  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (!Number.isFinite(v)) continue;
    const abs = v < 0 ? -v : v;
    if (abs > peak) peak = abs;
    sumSq += v * v;
  }

  const rms = Math.sqrt(sumSq / samples.length);
  if (peak > 0.001 && rms > 0.0002) {
    let gain = Math.max(0.5, Math.min(4.0, 0.09 / rms));
    gain = Math.min(gain, 0.95 / peak);
    if (Math.abs(gain - 1) > 0.02) {
      for (let i = 0; i < samples.length; i++) {
        samples[i] *= gain;
      }
    }
  }
  return samples;
}

/**
 * Extract mono 16 kHz Float32Array PCM samples directly from a local video File
 * using Web Audio API (entirely in browser memory; nothing is uploaded).
 * Compensates for MP4 `elst` audio start delays and optionally applies a clean
 * vocal-clarity EQ filter chain (without compressor pumping).
 *
 * @param {File} file
 * @param {{ vocalEnhance?: boolean }} [options]
 * @returns {Promise<{ samples: Float32Array | null, durationSec: number }>}
 */
export async function extractAudio16kMono(file, { vocalEnhance = true } = {}) {
  const TARGET_RATE = 16000;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("当前浏览器不支持 Web Audio API");
  }

  let arrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch (err) {
    throw new Error(`无法读取本地视频文件: ${err?.message || err}`);
  }

  // Parse MP4 Edit List audio start offset BEFORE decodeAudioData (which may detach arrayBuffer)
  const audioDelaySec = parseMp4AudioStartDelaySec(arrayBuffer);

  const audioCtx = new AudioCtx();
  let decoded = null;
  try {
    decoded = await audioCtx.decodeAudioData(arrayBuffer);
  } catch {
    // Silent or unsupported/missing audio track — allow playback to continue smoothly.
    return { samples: null, durationSec: 0 };
  } finally {
    try {
      await audioCtx.close();
    } catch {
      // Ignore close failure
    }
  }

  if (!decoded || !decoded.duration || decoded.duration <= 0.05) {
    return { samples: null, durationSec: decoded?.duration || 0 };
  }

  const targetLength = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const offlineCtx = new OfflineAudioContext(1, targetLength, TARGET_RATE);
  const src = offlineCtx.createBufferSource();
  src.buffer = decoded;

  if (vocalEnhance) {
    const highpass = offlineCtx.createBiquadFilter();
    highpass.type = "highpass";
    highpass.frequency.value = 120;
    highpass.Q.value = 0.707;

    const lowpass = offlineCtx.createBiquadFilter();
    lowpass.type = "lowpass";
    lowpass.frequency.value = 6500;
    lowpass.Q.value = 0.707;

    const presence = offlineCtx.createBiquadFilter();
    presence.type = "peaking";
    presence.frequency.value = 2200;
    presence.Q.value = 1.0;
    presence.gain.value = 3.0;

    src.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(presence);
    presence.connect(offlineCtx.destination);
  } else {
    src.connect(offlineCtx.destination);
  }

  src.start(0);

  const rendered = await offlineCtx.startRendering();
  const mono = rendered.getChannelData(0);
  // Return a clean copy so the underlying buffer can be transferred cleanly to the Worker
  let samples = new Float32Array(mono);
  if (vocalEnhance) {
    const fadeLen = Math.min(160, samples.length);
    for (let i = 0; i < fadeLen; i++) {
      samples[i] *= i / fadeLen;
    }
    normalizeVocalPcm(samples);
  }
  if (audioDelaySec > 0) {
    const delaySamples = Math.round(audioDelaySec * TARGET_RATE);
    const padded = new Float32Array(delaySamples + samples.length);
    padded.set(samples, delaySamples);
    samples = padded;
  }
  return {
    samples,
    durationSec: decoded.duration + audioDelaySec
  };
}

/**
 * Encode mono Float32Array PCM samples (-1..1) into a standard 16-bit PCM WAV byte buffer.
 * Used when routing audio to the local native whisper.cpp helper (/api/asr).
 *
 * @param {Float32Array} float32Samples
 * @param {number} [sampleRate=16000]
 * @returns {Uint8Array}
 */
export function encodePcm16Wav(float32Samples, sampleRate = 16000) {
  const len = float32Samples ? float32Samples.length : 0;
  const dataSize = len * 2;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);

  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(off + i, str.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // linear PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let off = 44;
  for (let i = 0; i < len; i++) {
    let s = float32Samples[i];
    if (!Number.isFinite(s)) s = 0;
    else if (s > 1) s = 1;
    else if (s < -1) s = -1;
    view.setInt16(off, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
    off += 2;
  }
  return new Uint8Array(buf);
}
