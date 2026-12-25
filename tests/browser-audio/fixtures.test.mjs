import test from "node:test";
import assert from "node:assert/strict";
import { calibration, stats, wavFile } from "./fixtures.js";
import { detectKey } from "../../src/lib/sauc3/analyze.ts";

// This allocator supplies typed arrays for fixture validation ONLY; it performs
// no DSP and is never used by the browser suite. These are not browser results.
const allocator = (sampleRate) => ({
  sampleRate,
  createBuffer: (channels, length, rate) => {
    const samples = Array.from({ length: channels }, () => new Float32Array(length));
    return { length, sampleRate: rate, getChannelData: (c) => samples[c] };
  },
});

for (const rate of [44100, 48000]) {
  test(`calibration channel identity, silence and WAV encoding at ${rate} Hz`, async () => {
    const ctx = allocator(rate);
    const source = calibration(ctx, { amplitude: 0.05 });
    const left = stats(source.getChannelData(0), rate);
    const right = stats(source.getChannelData(1), rate);
    assert.ok(Math.abs(left.rmsDb - right.rmsDb - 6.0206) < 0.001);
    const opposed = calibration(ctx, { mode: "opposed" });
    assert.ok(opposed.getChannelData(0).every((v, i) => v + opposed.getChannelData(1)[i] === 0));
    for (const mode of ["silence", "left", "right"]) {
      const value = calibration(ctx, { mode });
      const channel = mode === "right" ? 0 : 1;
      assert.ok(value.getChannelData(channel).every((v) => v === 0));
    }
    const data = new DataView(await wavFile(source).arrayBuffer());
    assert.equal(data.getUint16(22, true), 2);
    assert.equal(data.getUint32(24, true), rate);
    assert.equal(data.getUint32(40, true), source.length * 4);
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < source.length; i++) {
        const reconstructed = data.getInt16(44 + 4 * i + 2 * c, true) / 32768;
        assert.ok(Math.abs(reconstructed - source.getChannelData(c)[i]) < 1 / 32768);
      }
  });
  for (const root of [0, 6, 9])
    test(`dry key-analysis calibration root ${root} at ${rate} Hz (Node only)`, async () => {
      const frequency = 440 * 2 ** ((60 + root - 69) / 12);
      const source = calibration(allocator(rate), { mode: "pitched", frequency, amplitude: 0.1 });
      const encoded = new DataView(await wavFile(source).arrayBuffer());
      const decoded = Float32Array.from(
        { length: source.length },
        (_, i) => encoded.getInt16(44 + i * 4, true) / 32768,
      );
      const before = decoded.slice();
      const key = detectKey(decoded, rate).key;
      assert.equal(key.root, root);
      assert.notEqual(key.mode, "unknown");
      assert.deepEqual(decoded, before);
      assert.equal(detectKey(new Float32Array(rate * 3), rate).key.mode, "unknown");
    });
}
