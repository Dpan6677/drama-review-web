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
 * Optionally applies a vocal-clarity filter chain (highpass BGM rumble cut,
 * lowpass hiss cut, presence boost, and gentle dynamic compression).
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
    presence.gain.value = 3.5;

    const compressor = offlineCtx.createDynamicsCompressor();
    compressor.threshold.value = -24;
    compressor.knee.value = 12;
    compressor.ratio.value = 3;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.12;

    src.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(presence);
    presence.connect(compressor);
    compressor.connect(offlineCtx.destination);
  } else {
    src.connect(offlineCtx.destination);
  }

  src.start(0);

  const rendered = await offlineCtx.startRendering();
  const mono = rendered.getChannelData(0);
  // Return a clean copy so the underlying buffer can be transferred cleanly to the Worker
  const samples = new Float32Array(mono);
  if (vocalEnhance) {
    normalizeVocalPcm(samples);
  }
  return {
    samples,
    durationSec: decoded.duration
  };
}
