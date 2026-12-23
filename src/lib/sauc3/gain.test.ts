import test from "node:test";
import assert from "node:assert/strict";
import { LevelHistory, measureChannels, recommendGain, matchGain, sanitizeGain } from "./gain.ts";
import { makeModule } from "./model.ts";
import { initialTracks } from "./presets.ts";
import { useSession } from "./store.ts";

const ready = (peakDb: number, rmsDb: number) => ({ ready: true, peakDb, rmsDb });
test("stereo opposite polarity and single-channel peaks do not cancel", () => {
  const reading = measureChannels([new Float32Array([0.5, -0.5]), new Float32Array([-0.5, 0.5])]);
  assert.ok(Math.abs(reading.peakDb + 6.0206) < 0.001);
  assert.ok(Math.abs(reading.rmsDb + 6.0206) < 0.001);
  assert.equal(measureChannels([new Float32Array(64)]).peakDb, -160);
  assert.equal(sanitizeGain(Infinity), 0);
  assert.equal(sanitizeGain(100), 24);
  assert.equal(sanitizeGain(-100), -36);
});
test("recommendations target RMS but preserve sampled peak headroom", () => {
  assert.equal(recommendGain(ready(-18, -24))?.db, 6);
  assert.equal(recommendGain(ready(-2, -24))?.db, -1);
  assert.equal(recommendGain(ready(-2, -24))?.limited, true);
  assert.equal(recommendGain(ready(4, -10))?.db, -8);
  assert.equal(recommendGain(ready(-100, -110)), null);
  assert.equal(recommendGain({ ...ready(-12, -20), ready: false }), null);
  assert.equal(recommendGain(ready(NaN, -20)), null);
  assert.equal(matchGain(ready(-10, -20), ready(-14, -24))?.db, -4);
  assert.equal(matchGain(ready(-1, -20), ready(-6, -16))?.db, -2);
});
test("observation window rejects startup, silence, gaps, stale readings and edits", () => {
  const history = new LevelHistory();
  for (let i = 0; i < 8; i++) history.push(i / 10, ready(-12, -20));
  assert.equal(history.value(0.7).ready, false);
  for (let i = 8; i < 20; i++) history.push(i / 10, ready(-12, -20));
  assert.equal(history.value(1.9).ready, true);
  assert.equal(history.value(2.5).ready, false);
  assert.equal(history.push(3, ready(-12, -20)).ready, false);
  history.reset();
  for (let i = 0; i < 20; i++) history.push(i / 10, ready(-160, -160));
  assert.equal(history.value(1.9).ready, false);
});
test("multiple gain instances are edited, bypassed, moved and removed independently", () => {
  useSession.setState({ tracks: initialTracks(), selectedId: "lead" });
  const state = useSession.getState;
  state().insertGain();
  const a = state().tracks[0]!.rack[0]!;
  state().insertGain(a.id);
  const b = state().tracks[0]!.rack[1]!;
  assert.notEqual(a.id, b.id);
  state().setParam(a.id, "gainDb", 6);
  state().setParam(b.id, "gainDb", -4);
  state().toggleModule(a.id);
  assert.equal(state().tracks[0]!.rack[0]!.enabled, false);
  assert.equal(state().tracks[0]!.rack[1]!.enabled, true);
  state().moveModule(1, 1);
  const rack = state().tracks[0]!.rack;
  assert.equal(rack[2]!.id, b.id);
  assert.equal(rack.find((m) => m.id === a.id)!.params.gainDb, 6);
  assert.equal(rack.find((m) => m.id === b.id)!.params.gainDb, -4);
  state().setParam(b.id, "gainDb", NaN);
  assert.equal(state().tracks[0]!.rack[2]!.params.gainDb, -4);
  state().removeGain(a.id);
  assert.ok(!state().tracks[0]!.rack.some((m) => m.id === a.id));
  assert.equal(state().tracks[1]!.rack.length, initialTracks()[1]!.rack.length);
});
test("saved treatments recall duplicate gains in order with unique IDs and legacy presets still load", () => {
  const state = useSession.getState;
  useSession.setState({ tracks: initialTracks(), selectedId: "lead", treatments: [] });
  state().insertGain();
  state().insertGain();
  const rack = state().tracks[0]!.rack;
  state().setParam(rack[0]!.id, "gainDb", -8);
  state().setParam(rack[1]!.id, "gainDb", 3);
  state().toggleModule(rack[1]!.id);
  state().saveTreatment();
  const saved = state().treatments[0]!;
  state().select("double");
  state().loadTreatment(saved.id);
  const recalled = state().tracks[1]!.rack;
  assert.deepEqual(
    recalled.map((m) => [m.kind, m.params, m.enabled]),
    saved.modules.map((m) => [m.kind, m.params, m.enabled]),
  );
  assert.equal(new Set(recalled.map((m) => m.id)).size, recalled.length);
  state().loadPreset("raw");
  assert.ok(state().tracks[1]!.rack.every((m) => m.kind !== "gain"));
  assert.notEqual(makeModule("lead", "gain").id, makeModule("lead", "gain").id);
});
