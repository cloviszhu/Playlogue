import { ApiError } from './repository.ts';
// MPEG Layer III frame sample-count bound; rejects free-format, truncation and mixed rates.
// Frame arithmetic independently cross-checked against FFmpeg mpegaudiodecheader.c.
export function validateMp3(bytes: ArrayBuffer, maxSeconds = 30) {
  const b = new Uint8Array(bytes);
  if (b.length < 4 || b.length > 8 * 1024 * 1024) throw new ApiError(422, 'AUDIO_LIMIT');
  let p = 0;
  if (b[0] === 73 && b[1] === 68 && b[2] === 51) {
    if (b.length < 10 || b.slice(6, 10).some((x) => x > 127))
      throw new ApiError(422, 'UNVERIFIABLE_AUDIO');
    p = 10 + ((b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9]);
    if (b[5] & 16) p += 10;
  }
  let seconds = 0,
    frames = 0,
    rate = 0;
  while (p < b.length) {
    if (b.length - p === 128 && b[p] === 84 && b[p + 1] === 65 && b[p + 2] === 71) {
      p += 128;
      break;
    }
    if (p + 4 > b.length || b[p] !== 255 || (b[p + 1] & 224) !== 224)
      throw new ApiError(422, 'UNVERIFIABLE_AUDIO');
    const version = (b[p + 1] >> 3) & 3,
      layer = (b[p + 1] >> 1) & 3,
      bitrate = (b[p + 2] >> 4) & 15,
      sr = (b[p + 2] >> 2) & 3,
      pad = (b[p + 2] >> 1) & 1;
    if (version === 1 || layer !== 1 || !bitrate || bitrate === 15 || sr === 3)
      throw new ApiError(422, 'UNVERIFIABLE_AUDIO');
    const sampleRate = [44100, 48000, 32000][sr] / (version === 3 ? 1 : version === 2 ? 2 : 4),
      table =
        version === 3
          ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
          : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
      length = Math.floor(((version === 3 ? 144000 : 72000) * table[bitrate]) / sampleRate) + pad;
    if (length < 4 || p + length > b.length || (rate && rate !== sampleRate))
      throw new ApiError(422, 'UNVERIFIABLE_AUDIO');
    rate = sampleRate;
    seconds += (version === 3 ? 1152 : 576) / sampleRate;
    frames++;
    p += length;
  }
  if (!frames || p !== b.length || seconds > maxSeconds) throw new ApiError(422, 'AUDIO_LIMIT');
  return { duration_upper_seconds: seconds, frames, sample_rate: rate, byte_length: b.length };
}
