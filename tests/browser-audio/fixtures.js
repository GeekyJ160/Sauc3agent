// Diagnostic calibration signals only: no demo generator, random noise, music,
// external media or third-party recording. The two channels are distinguishable.
export function calibration(
  ctx,
  { seconds = 3, amplitude = 0.05, mode = "stereo", frequency = 1000 } = {},
) {
  const buffer = ctx.createBuffer(2, Math.round(ctx.sampleRate * seconds), ctx.sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (let i = 0; i < buffer.length; i++) {
    const phase = (2 * Math.PI * frequency * i) / ctx.sampleRate;
    left[i] = mode === "right" || mode === "silence" ? 0 : amplitude * Math.sin(phase);
    right[i] =
      mode === "silence" || mode === "left"
        ? 0
        : mode === "opposed"
          ? -left[i]
          : mode === "pitched"
            ? amplitude * Math.sin(phase)
            : amplitude * 0.5 * Math.sin(phase * 1.5 + 0.37);
  }
  return buffer;
}

export function stats(samples, rate, start = 1, end = 1.5) {
  let sum = 0,
    peak = 0,
    count = 0;
  for (
    let i = Math.round(start * rate);
    i < Math.min(samples.length, Math.round(end * rate));
    i++
  ) {
    const v = samples[i];
    if (!Number.isFinite(v)) throw new Error(`Non-finite sample at ${i}`);
    sum += v * v;
    peak = Math.max(peak, Math.abs(v));
    count++;
  }
  if (!count) throw new Error("Empty measurement window");
  return {
    rms: Math.sqrt(sum / count),
    peak,
    rmsDb: 10 * Math.log10(Math.max(sum / count, 1e-16)),
    peakDb: 20 * Math.log10(Math.max(peak, 1e-8)),
  };
}

export function check(ok, message) {
  if (!ok) throw new Error(message);
}
export function near(actual, expected, tolerance, label) {
  check(
    Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, got ${actual}`,
  );
}

// Browser decodeAudioData is exercised with uncompressed stereo PCM WAV bytes.
export function wavFile(buffer, name = "calibration.wav") {
  const bytes = new ArrayBuffer(44 + buffer.length * 4);
  const view = new DataView(bytes);
  const str = (offset, text) =>
    [...text].forEach((v, i) => view.setUint8(offset + i, v.charCodeAt(0)));
  str(0, "RIFF");
  view.setUint32(4, bytes.byteLength - 8, true);
  str(8, "WAVE");
  str(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  str(36, "data");
  view.setUint32(40, buffer.length * 4, true);
  for (let i = 0; i < buffer.length; i++)
    for (let c = 0; c < 2; c++)
      view.setInt16(
        44 + i * 4 + c * 2,
        Math.round(Math.max(-1, Math.min(1, buffer.getChannelData(c)[i])) * 32767),
        true,
      );
  return new File([bytes], name, { type: "audio/wav" });
}
