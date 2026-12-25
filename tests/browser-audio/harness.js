import { RackEngine } from "../../src/lib/sauc3/engine.ts";
import { makeModule } from "../../src/lib/sauc3/model.ts";
import { initialTracks } from "../../src/lib/sauc3/presets.ts";
import { useSession, persistSession, readPersisted } from "../../src/lib/sauc3/store.ts";
import { calibration, stats, check, near, wavFile } from "./fixtures.js";

const gain = (db, enabled = true) => ({ ...makeModule("lead", "gain", { gainDb: db }), enabled });
const trackFor = (rack) => ({
  ...initialTracks()[0],
  rack,
  trimDb: 0,
  hpfHz: 18,
  volume: 1,
  mute: false,
  solo: false,
  polarity: false,
});
const snapshot = (track) => ({
  tracks: [track],
  selectedId: "lead",
  bpm: 120,
  loop: false,
  masterDb: 0,
});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Test-only access to TypeScript-private fields. No production exports/hooks or
// AudioContext/AudioNode/AudioParam replacements. OfflineAudioContext renders the
// production engine's actual nodes; extra taps observe the pre-master stereo bus.
async function render(rack, rate, options = {}, edit) {
  const ctx = new OfflineAudioContext(2, rate * 3, rate);
  const engine = new RackEngine();
  engine.ctx = ctx;
  engine.buildMaster();
  const track = trackFor(rack);
  engine.sync(snapshot(track));
  engine.masterGain.disconnect();
  const chain = engine.chains.get("lead");
  chain.fader.connect(ctx.destination);
  const source = ctx.createBufferSource();
  source.buffer = calibration(ctx, options);
  source.connect(chain.entry);
  source.start(0);
  let changed;
  if (edit)
    changed = ctx.suspend(1.5).then(async () => {
      edit(track, engine);
      engine.sync(snapshot(track));
      await ctx.resume();
    });
  const result = await ctx.startRendering();
  await changed;
  return result;
}

function levels(buffer, start = 1, end = 1.5) {
  return [0, 1].map((c) => stats(buffer.getChannelData(c), buffer.sampleRate, start, end));
}
function delta(output, input) {
  return output.map((v, c) => v.rmsDb - input[c].rmsDb);
}
function compareSamples(a, b, scale = 1, tolerance = 2e-6) {
  check(a.sampleRate === b.sampleRate && a.length === b.length, "Mismatched audio buffers");
  let error = 0;
  for (let c = 0; c < 2; c++)
    for (let i = a.sampleRate; i < a.sampleRate * 1.5; i++)
      error = Math.max(error, Math.abs(a.getChannelData(c)[i] - b.getChannelData(c)[i] * scale));
  check(error <= tolerance, `Stereo waveform error ${error} > ${tolerance}`);
  return error;
}

async function live(rack, options = {}) {
  const engine = new RackEngine();
  const errors = [];
  engine.onError = (error) => errors.push(error);
  const ctx = await engine.unlock();
  // Prevent automated diagnostics from reaching speakers. DSP remains live via
  // a zero-gain sink. The manual listening path below retains normal monitoring.
  engine.masterGain.disconnect();
  const silent = ctx.createGain();
  silent.gain.value = 0;
  engine.masterGain.connect(silent);
  silent.connect(ctx.destination);
  const track = trackFor(rack);
  const sync = () => engine.sync(snapshot(track));
  sync();
  await engine.ingestBuffer("lead", calibration(ctx, { seconds: 30, ...options }));
  await engine.play();
  check(ctx instanceof AudioContext && ctx.state === "running", "Native AudioContext must run");
  check(engine.isPlaying(), "Engine transport did not start");
  return {
    engine,
    ctx,
    track,
    sync,
    errors,
    close: async () => {
      engine.stop();
      await ctx.close();
      check(!errors.length, errors.join("; "));
    },
  };
}

async function observe(engine, seconds = 2.1) {
  const deadline = performance.now() + seconds * 1000;
  let frames = [];
  while (performance.now() < deadline) {
    frames = engine.stageMeters("lead");
    await delay(100);
  }
  return frames;
}

const cases = [];
function test(name, fn) {
  cases.push({ name, fn });
}

for (const rate of [44100, 48000]) {
  test(`stereo gain accuracy/range/unity at ${rate} Hz`, async () => {
    const dry = await render([], rate, { amplitude: 0.02 });
    const evidence = [];
    for (const db of [-36, -12, 0, 6, 24]) {
      const wet = await render([gain(db)], rate, { amplitude: 0.02 });
      const measured = delta(levels(wet), levels(dry));
      measured.forEach((v, c) => near(v, db, 0.015, `channel ${c} gain`));
      compareSamples(wet, dry, 10 ** (db / 20));
      evidence.push({ requestedDb: db, measuredDb: measured });
    }
    const opposing = await render([gain(12), gain(-12)], rate, { amplitude: 0.02 });
    evidence.push({ opposingNullMaxError: compareSamples(opposing, dry) });
    return evidence;
  });

  test(`bypass, removal and repeated sync at ${rate} Hz`, async () => {
    const dry = await render([], rate);
    const bypass = await render([gain(18, false)], rate);
    compareSamples(bypass, dry);
    const a = gain(6),
      b = gain(-6);
    const edited = await render([a, b], rate, {}, (track, engine) => {
      track.rack = [a];
      a.enabled = false;
      for (let i = 0; i < 6; i++) engine.sync(snapshot(track));
    });
    for (const v of delta(levels(edited, 2.3, 2.8), levels(dry)))
      near(v, 0, 0.015, "bypass after removal");
    const emptied = await render([gain(9)], rate, {}, (track) => {
      track.rack = [];
    });
    for (const v of delta(levels(emptied, 2.3, 2.8), levels(dry)))
      near(v, 0, 0.015, "empty-rack reconnect");
    return { bypassNullMaxError: compareSamples(bypass, dry), editedDb: levels(edited, 2.3, 2.8) };
  });

  test(`reorder across compressor changes audio at ${rate} Hz`, async () => {
    const a = gain(12),
      b = gain(-12);
    const comp = makeModule("lead", "comp", {
      threshold: -32,
      ratio: 6,
      attack: 2,
      release: 70,
      makeup: 0,
    });
    const result = await render([a, comp, b], rate, { amplitude: 0.08 }, (track) => {
      track.rack = [comp, a, b];
    });
    const before = levels(result),
      after = levels(result, 2.3, 2.8);
    const change = delta(after, before);
    change.forEach((v, c) =>
      check(v > 5, `Channel ${c}: reorder had insufficient effect (${v} dB)`),
    );
    // Match a separately built reference graph, detecting stale/doubled edges.
    const reference = await render([comp, a, b], rate, { amplitude: 0.08 });
    delta(after, levels(reference)).forEach((v) => near(v, 0, 0.08, "reordered reference"));
    return { changeDb: change };
  });
}

for (const mode of ["stereo", "opposed", "left", "right"]) {
  test(`native live stereo meters: ${mode}`, async () => {
    const module = gain(6);
    const run = await live([module], { mode, amplitude: 0.05 });
    try {
      const frames = await observe(run.engine, 0.65);
      const frame = frames.find((v) => v.id === module.id);
      check(frame, "Missing stage meter");
      const expectedPeak = 20 * Math.log10(mode === "right" ? 0.025 : 0.05);
      near(frame.input.peakDb, expectedPeak, 0.08, "input peak");
      near(frame.input.rmsDb, expectedPeak - 3.0103, 0.2, "louder-channel RMS");
      near(frame.output.peakDb - frame.input.peakDb, 6, 0.02, "stage peak delta");
      near(frame.output.rmsDb - frame.input.rmsDb, 6, 0.04, "stage RMS delta");
      module.enabled = false;
      run.sync();
      check(
        run.engine.gainAdvice("lead", module.id, "stage") === null,
        "Bypass advice must be disabled",
      );
      const bypassed = (await observe(run.engine, 0.5))[0];
      near(bypassed.output.rmsDb - bypassed.input.rmsDb, 0, 0.02, "live bypass delta");
      return { sampleRate: run.ctx.sampleRate, frame, bypassed };
    } finally {
      await run.close();
    }
  });
}

test("live RMS target, compressor matching, no auto apply, edit/stale/transport guards", async () => {
  const comp = makeModule("lead", "comp", {
    threshold: -30,
    ratio: 5,
    attack: 2,
    release: 70,
    makeup: 0,
  });
  const module = gain(0);
  const run = await live([comp, module], { amplitude: 0.12 });
  try {
    check(
      run.engine.gainAdvice("lead", module.id, "match") === null,
      "Startup advice must be unavailable",
    );
    await observe(run.engine, 2.3);
    const advice = run.engine.gainAdvice("lead", module.id, "match");
    check(
      advice && !advice.limited && advice.db > 1,
      "Expected positive unconstrained compressor compensation",
    );
    check(module.params.gainDb === 0, "Advice changed audio automatically");
    module.params.gainDb = advice.db;
    run.sync();
    check(
      run.engine.gainAdvice("lead", module.id, "match") === null,
      "Edit must reset advice history",
    );
    const frames = await observe(run.engine, 2.3);
    near(frames[1].output.rmsDb, frames[0].input.rmsDb, 0.25, "compressor level match");
    const target = run.engine.gainAdvice("lead", module.id, "stage");
    check(target && !target.limited, "Expected unconstrained RMS target advice");
    module.params.gainDb = target.db;
    run.sync();
    const targeted = await observe(run.engine, 2.3);
    near(targeted[1].output.rmsDb, -18, 0.25, "RMS target");
    await delay(400);
    check(run.engine.gainAdvice("lead", module.id, "stage") === null, "Stale advice must expire");
    run.engine.stop();
    check(
      run.engine.gainAdvice("lead", module.id, "stage") === null,
      "Stopped transport must reject advice",
    );
    return { matchAdvice: advice, matched: frames, targetAdvice: target, targeted };
  } finally {
    await run.close();
  }
});

test("live silence and sampled-headroom guards", async () => {
  const module = gain(0);
  const silent = await live([module], { mode: "silence" });
  try {
    await observe(silent.engine);
    check(
      silent.engine.gainAdvice("lead", module.id, "stage") === null,
      "Silence must have no advice",
    );
  } finally {
    await silent.close();
  }
  // A sparse periodic calibration pulse has high crest factor: target RMS would
  // breach headroom. It is a diagnostic waveform, not musical content.
  const run = await live([module]);
  try {
    run.engine.stop();
    const pulse = run.ctx.createBuffer(2, run.ctx.sampleRate * 10, run.ctx.sampleRate);
    for (let c = 0; c < 2; c++)
      for (let i = 0; i < pulse.length; i++)
        pulse.getChannelData(c)[i] = i % 512 < 4 ? (c ? -0.9 : 0.9) : 0;
    await run.engine.ingestBuffer("lead", pulse);
    await run.engine.play();
    const frames = await observe(run.engine, 2.3);
    const advice = run.engine.gainAdvice("lead", module.id, "stage");
    check(
      advice && advice.limited && advice.db < 0,
      "Peak ceiling must constrain high crest factor",
    );
    check(frames[0].input.peakDb + advice.db <= -2.99, "Recommendation exceeds sampled ceiling");
    return { advice, input: frames[0].input };
  } finally {
    await run.close();
  }
});

test("browser persistence recalls duplicate gains, bypass/order and audible parameters", async () => {
  const state = useSession.getState;
  localStorage.clear();
  useSession.setState({
    tracks: [trackFor([]), ...initialTracks().slice(1)],
    selectedId: "lead",
    treatments: [],
  });
  state().insertGain();
  state().insertGain();
  state().insertGain();
  const ids = state().tracks[0].rack.map((m) => m.id);
  state().setParam(ids[0], "gainDb", 6);
  state().setParam(ids[1], "gainDb", -9);
  state().setParam(ids[2], "gainDb", 18);
  state().toggleModule(ids[2]);
  state().moveModule(2, -1);
  state().saveTreatment();
  persistSession();
  const saved = readPersisted();
  check(saved?.treatments.length === 1, "Treatment not persisted");
  const expected = JSON.stringify(saved.treatments[0].modules);
  useSession.setState({ treatments: [], tracks: initialTracks() });
  state().hydrate(JSON.parse(JSON.stringify(saved)));
  state().loadTreatment(saved.treatments[0].id);
  const rack = state().tracks[0].rack;
  check(new Set(rack.map((m) => m.id)).size === 3, "Recalled gain IDs collide");
  check(
    JSON.stringify(rack.map(({ kind, enabled, params }) => ({ kind, enabled, params }))) ===
      expected,
    "Recalled parameters/order/bypass changed",
  );
  const out = await render(rack, 48000),
    dry = await render([], 48000);
  delta(levels(out), levels(dry)).forEach((v) => near(v, -3, 0.015, "recalled audible sum"));
  state().setParam(rack[0].id, "gainDb", -15);
  check(JSON.stringify(state().treatments[0].modules) === expected, "Edit mutated saved treatment");
  state().loadPreset("raw");
  check(
    state().tracks[0].rack.every((m) => m.kind !== "gain"),
    "Legacy preset retained custom gains",
  );
  localStorage.clear();
  return { recalled: rack, audibleDb: delta(levels(out), levels(dry)) };
});

test("native WAV stereo import and dry key analysis survive rack edits", async () => {
  const engine = new RackEngine();
  const ctx = await engine.unlock();
  engine.masterGain.disconnect();
  try {
    const evidence = [];
    // Independent sustained pitch calibrations, each tested in its own file.
    // These guard key-analysis integration, not general musical-key accuracy.
    for (const root of [0, 6, 9]) {
      const frequency = 440 * 2 ** ((60 + root - 69) / 12);
      const buffer = calibration(ctx, { mode: "pitched", frequency, seconds: 3, amplitude: 0.1 });
      const file = wavFile(buffer, `pitch-${root}.wav`);
      const before = await engine.ingestFile("lead", file);
      check(
        before.analysis.key.root === root && before.analysis.key.mode !== "unknown",
        `Pitch ${root}: ${before.analysis.key.label}`,
      );
      const decoded = engine.buffers.get("lead");
      check(decoded.numberOfChannels === 2, "Stereo import lost a channel");
      const copy = [decoded.getChannelData(0).slice(), decoded.getChannelData(1).slice()];
      const rack = [gain(12), gain(-6, false)];
      const track = trackFor(rack);
      engine.sync(snapshot(track));
      track.rack.reverse();
      engine.sync(snapshot(track));
      const after = await engine.ingestFile("lead", file);
      check(
        JSON.stringify(after.analysis.key) === JSON.stringify(before.analysis.key),
        "Rack edit changed dry key analysis",
      );
      for (let c = 0; c < 2; c++)
        check(
          copy[c].every((v, i) => v === decoded.getChannelData(c)[i]),
          "Rack mutated dry samples",
        );
      evidence.push({
        root,
        key: before.analysis.key.label,
        confidence: before.analysis.key.confidence,
        channels: decoded.numberOfChannels,
      });
    }
    const stereo = calibration(ctx);
    await engine.ingestFile("lead", wavFile(stereo));
    const decoded = engine.buffers.get("lead");
    const imported = levels(decoded);
    near(imported[0].rmsDb - imported[1].rmsDb, 6.0206, 0.02, "WAV stereo level separation");
    const silence = await engine.ingestFile("lead", wavFile(calibration(ctx, { mode: "silence" })));
    check(silence.analysis.key.mode === "unknown", "Silence should report No key");
    return { pitches: evidence, imported };
  } finally {
    await ctx.close();
  }
});

export async function runAll(onResult = () => {}) {
  const results = [];
  for (const { name, fn } of cases) {
    const started = performance.now();
    let result;
    try {
      result = { name, status: "passed", measurements: await fn() };
    } catch (error) {
      result = { name, status: "failed", error: error.stack || String(error) };
    }
    result.durationMs = Math.round(performance.now() - started);
    results.push(result);
    onResult(result);
  }
  return {
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    results,
    passed: results.filter((r) => r.status === "passed").length,
    failed: results.filter((r) => r.status === "failed").length,
    hardware: { microphone: "NOT RUN", listening: "NOT RUN", windowsDevices: "NOT RUN" },
  };
}

window.audioVerification = { runAll };
