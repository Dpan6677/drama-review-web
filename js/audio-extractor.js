/**
 * Extract mono 16 kHz Float32Array PCM samples directly from a local video File
 * using Web Audio API (entirely in browser memory; nothing is uploaded).
 *
 * @param {File} file
 * @returns {Promise<{ samples: Float32Array | null, durationSec: number }>}
 */
export async function extractAudio16kMono(file) {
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
  src.connect(offlineCtx.destination);
  src.start(0);

  const rendered = await offlineCtx.startRendering();
  const mono = rendered.getChannelData(0);
  // Return a clean copy so the underlying buffer can be transferred cleanly to the Worker
  return {
    samples: new Float32Array(mono),
    durationSec: decoded.duration
  };
}
