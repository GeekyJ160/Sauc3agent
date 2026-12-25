import test from "node:test";
import assert from "node:assert/strict";
import { RackEngine } from "../../src/lib/sauc3/engine.ts";
import { makeModule } from "../../src/lib/sauc3/model.ts";
import { initialTracks, PRESETS, rackFromPreset } from "../../src/lib/sauc3/presets.ts";
import { analyzeTake, makeDemo } from "../../src/lib/sauc3/analyze.ts";

class Param {
  value = 0;
  setTargetAtTime(value) {
    this.value = value;
  }
}
class Node {
  connections = [];
  gain = new Param();
  frequency = new Param();
  Q = new Param();
  threshold = new Param();
  ratio = new Param();
  attack = new Param();
  release = new Param();
  knee = new Param();
  delayTime = new Param();
  connect(target, output = 0, input = 0) {
    if (
      !this.connections.some(
        (edge) => edge.target === target && edge.output === output && edge.input === input,
      )
    )
      this.connections.push({ target, output, input });
    return target;
  }
  disconnect() {
    this.connections = [];
  }
  getFloatTimeDomainData(samples) {
    samples.fill(0.1);
  }
}
class Context {
  currentTime = 0;
  sampleRate = 8000;
  state = "running";
  destination = new Node();
  createGain() {
    const node = new Node();
    node.gain.value = 1;
    return node;
  }
  createBiquadFilter() {
    return new Node();
  }
  createAnalyser() {
    return new Node();
  }
  createChannelSplitter() {
    return new Node();
  }
  createChannelMerger() {
    return new Node();
  }
  createDynamicsCompressor() {
    return new Node();
  }
  createWaveShaper() {
    return new Node();
  }
  createDelay() {
    return new Node();
  }
  createConvolver() {
    return new Node();
  }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return {
      getChannelData: (i) => data[i],
      copyToChannel: (a, i) => data[i].set(a),
      length,
      numberOfChannels: channels,
      sampleRate,
      duration: length / sampleRate,
    };
  }
}
const linked = (a, b) => a.connections.some((edge) => edge.target === b);
async function setup(rack) {
  globalThis.window = { AudioContext: Context, clearTimeout, setTimeout };
  const engine = new RackEngine();
  const ctx = await engine.unlock();
  const track = { ...initialTracks()[0], rack };
  const sync = () =>
    engine.sync({ tracks: [track], selectedId: "lead", bpm: 140, loop: false, masterDb: 0 });
  sync();
  return { engine, ctx, track, sync, chain: engine.chains.get("lead") };
}

test("Web Audio graph routes independent gains in order, keeps processors on edits, bypasses and disposes", async () => {
  const a = makeModule("lead", "gain", { gainDb: 6 });
  const comp = makeModule("lead", "comp");
  const b = makeModule("lead", "gain", { gainDb: -6 });
  const { engine, track, sync, chain } = await setup([a, comp, b]);
  const first = chain.modules.get(a.id),
    second = chain.modules.get(b.id),
    compressor = chain.modules.get(comp.id);
  assert.ok(linked(chain.hpf, first.input));
  assert.ok(linked(first.output, compressor.input));
  assert.ok(linked(compressor.output, second.input));
  assert.ok(linked(second.output, chain.fader));
  assert.ok(linked(first.input, first.before.input));
  assert.ok(linked(first.output, first.after.input));
  assert.ok(
    Math.abs(first.processor.input.gain.value * second.processor.input.gain.value - 1) < 1e-10,
  );
  a.params.gainDb = 3;
  sync();
  assert.equal(chain.modules.get(a.id), first);
  assert.ok(Math.abs(first.processor.input.gain.value - 10 ** (3 / 20)) < 1e-10);
  a.enabled = false;
  sync();
  assert.ok(linked(first.input, first.output));
  assert.ok(!linked(first.input, first.processor.input));
  assert.ok(!linked(first.processor.output, first.output));
  track.rack = [b, comp, a];
  sync();
  assert.ok(linked(chain.hpf, second.input));
  assert.ok(linked(second.output, compressor.input));
  track.rack = [comp, b];
  sync();
  assert.equal(chain.modules.has(a.id), false);
  assert.equal(first.input.connections.length, 0);
  assert.equal(first.output.connections.length, 0);
  for (let i = 0; i < 5; i++) sync();
  assert.equal(second.output.connections.filter((edge) => edge.target === chain.fader).length, 1);
  assert.equal(engine.gainAdvice("lead", b.id, "stage"), null);
});

test("stage advice expires on parameter, topology and transport changes; matching is absolute", async () => {
  const eq = makeModule("lead", "eq");
  const gain = makeModule("lead", "gain", { gainDb: 6 });
  const { engine, ctx, sync, chain } = await setup([eq, gain]);
  engine.playing = true;
  function observe() {
    for (let i = 0; i < 20; i++) {
      ctx.currentTime += 0.1;
      engine.stageMeters("lead");
    }
  }
  observe();
  assert.ok(Math.abs(engine.gainAdvice("lead", gain.id, "stage").db - 2) <= 0.11);
  assert.equal(engine.gainAdvice("lead", gain.id, "match").db, 0);
  gain.params.gainDb = -3;
  sync();
  assert.equal(engine.gainAdvice("lead", gain.id, "stage"), null);
  observe();
  assert.ok(engine.gainAdvice("lead", gain.id, "stage"));
  ctx.currentTime += 1;
  assert.equal(engine.gainAdvice("lead", gain.id, "stage"), null);
  gain.enabled = false;
  sync();
  assert.equal(engine.gainAdvice("lead", gain.id, "match"), null);
  assert.equal(chain.stageSnaps.length, 0);
});

test("all existing presets still build every original effect and reuse it on gain insertion", async () => {
  for (const preset of PRESETS) {
    const rack = rackFromPreset("lead", preset);
    const { track, sync, chain } = await setup(rack);
    const previous = new Map(chain.modules);
    track.rack = [makeModule("lead", "gain"), ...rack];
    sync();
    assert.equal(chain.modules.size, rack.length + 1);
    for (const module of rack) assert.equal(chain.modules.get(module.id), previous.get(module.id));
  }
});

test("raw audio description retains sample data and key detection is unchanged by insert gain", async () => {
  const { engine, track, sync } = await setup([]);
  const demo = makeDemo();
  const before = analyzeTake(demo.vocal, demo.sampleRate, "vocal");
  const copy = demo.vocal.slice();
  await engine.ingestMono("lead", demo.vocal, demo.sampleRate);
  track.rack = [makeModule("lead", "gain", { gainDb: 12 })];
  sync();
  const after = engine.describe(
    "test",
    demo.vocal,
    demo.sampleRate,
    demo.vocal.length / demo.sampleRate,
    "lead",
  );
  assert.deepEqual(after.analysis.key, before.key);
  assert.deepEqual(demo.vocal, copy);
  assert.equal(after.analysis.stage.rmsDb, before.stage.rmsDb);
});

test("recording lifecycle keeps the dry capture stream separate from insert effects", async () => {
  const { engine, ctx, chain } = await setup([makeModule("lead", "gain", { gainDb: -12 })]);
  let stopped = false;
  const stream = {
    getTracks: () => [
      {
        stop: () => {
          stopped = true;
        },
      },
    ],
  };
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => stream },
  });
  let recorderInput;
  globalThis.MediaRecorder = class {
    static isTypeSupported() {
      return true;
    }
    state = "inactive";
    mimeType = "audio/webm";
    listeners = [];
    constructor(input) {
      recorderInput = input;
    }
    start() {
      this.state = "recording";
    }
    addEventListener(_, handler) {
      this.listeners.push(handler);
    }
    stop() {
      this.ondataavailable({ data: new Blob(["fake-encoded-dry-capture"]) });
      this.state = "inactive";
      this.listeners.forEach((handler) => handler());
    }
  };
  let mic;
  ctx.createMediaStreamSource = () => (mic = new Node());
  const dry = ctx.createBuffer(1, 8000, 8000);
  ctx.decodeAudioData = async () => dry;
  let recorded;
  engine.onRecorded = (value) => {
    recorded = value;
  };
  await engine.toggleRecord("lead");
  assert.equal(engine.isRecording(), true);
  assert.equal(recorderInput, stream);
  assert.ok(linked(mic, chain.entry));
  await engine.toggleRecord("lead");
  assert.equal(engine.isRecording(), false);
  assert.equal(stopped, true);
  assert.equal(recorded.trackId, "lead");
  assert.equal(engine.buffers.get("lead"), dry);
});

test('removing the final gain reconnects an empty rack to the fader', async () => {
  const gain = makeModule('lead', 'gain');
  const {track, chain, sync} = await setup([gain]);
  track.rack = [];
  sync();
  assert.ok(linked(chain.hpf, chain.fader));
  assert.equal(chain.modules.size, 0);
  sync();
  assert.equal(chain.hpf.connections.filter((edge) => edge.target === chain.fader).length, 1);
});
