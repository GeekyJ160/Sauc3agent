import { runAll } from "./harness.js";
import { RackEngine } from "../../src/lib/sauc3/engine.ts";
import { makeModule } from "../../src/lib/sauc3/model.ts";
import { initialTracks } from "../../src/lib/sauc3/presets.ts";

const el = (id) => document.getElementById(id);
let engine,
  track,
  stopTimer,
  meterTimer,
  recordingAt,
  recordingSettings,
  startGainDb,
  deviceEvidence = [];
const sync = () =>
  engine.sync({ tracks: [track], selectedId: "lead", bpm: 120, loop: false, masterDb: -6 });
function status(text) {
  el("micstatus").textContent = text;
}
async function ready() {
  if (!engine) {
    engine = new RackEngine();
    engine.onError = status;
    engine.onRecorded = (take) => {
      const clip = engine.describe(take.name, take.samples, take.sampleRate, take.duration, "lead");
      deviceEvidence.push({
        kind: "real-microphone-capture",
        startedAt: recordingAt,
        duration: take.duration,
        sampleRate: take.sampleRate,
        frames: take.samples.length,
        analysis: clip.analysis,
        startGainDb,
        inputSettings: recordingSettings,
        endedTracks: engine.recStream === null,
        recordedAt: new Date().toISOString(),
      });
      status(
        `Take decoded: ${take.duration.toFixed(2)} s / ${take.sampleRate} Hz / ${clip.analysis.key.label}. Listen and enter your result.`,
      );
      el("replay").disabled = false;
    };
    engine.onRecordState = (value) => {
      el("record").disabled = value;
      el("stop").disabled = !value;
      if (!value) clearTimeout(stopTimer);
    };
    track = {
      ...initialTracks()[0],
      rack: [makeModule("lead", "gain")],
      trimDb: 0,
      hpfHz: 18,
      volume: 1,
      mute: false,
      solo: false,
    };
    meterTimer = setInterval(() => {
      el("meters").textContent = JSON.stringify(engine.stageMeters("lead"), null, 2);
    }, 120);
  }
  await engine.unlock();
  track.rack[0].params.gainDb = Number(el("gain").value);
  track.rack[0].enabled = !el("bypass").checked;
  sync();
}
el("run").onclick = async () => {
  el("run").disabled = true;
  el("status").textContent = "Running native browser DSP checks…";
  el("results").textContent = "";
  try {
    window.audioVerificationResult = await runAll((result) => {
      el("results").textContent +=
        `${result.status.toUpperCase()} ${result.name}${result.error ? `\n${result.error}` : ""}\n`;
    });
    el("status").textContent =
      `${window.audioVerificationResult.passed} passed, ${window.audioVerificationResult.failed} failed. Hardware checks require separate results below.`;
  } catch (error) {
    el("status").textContent = String(error);
  } finally {
    el("run").disabled = false;
  }
};
function action(id, fn) {
  el(id).onclick = async () => {
    try {
      await fn();
    } catch (e) {
      status(String(e));
    }
  };
}
action("record", async () => {
  await ready();
  engine.stop();
  recordingAt = new Date().toISOString();
  startGainDb = Number(el("gain").value);
  await engine.toggleRecord("lead");
  if (engine.isRecording()) {
    recordingSettings = engine.recStream.getAudioTracks().map((audioTrack) => {
      const {
        sampleRate,
        channelCount,
        echoCancellation,
        noiseSuppression,
        autoGainControl,
        latency,
      } = audioTrack.getSettings();
      return {
        sampleRate,
        channelCount,
        echoCancellation,
        noiseSuppression,
        autoGainControl,
        latency,
      };
    });
    status("Recording dry microphone, monitoring through the selected gain. Headphones only.");
    stopTimer = setTimeout(() => {
      if (engine.isRecording()) void engine.toggleRecord("lead");
    }, 10_000);
  }
});
action("stop", async () => {
  if (engine?.isRecording()) await engine.toggleRecord("lead");
});
action("replay", async () => {
  await ready();
  await engine.play();
  el("pause").disabled = false;
});
action("pause", () => engine?.stop());
el("gain").onchange = el("bypass").onchange = async () => {
  try {
    await ready();
  } catch (e) {
    status(String(e));
  }
};
el("file").onchange = async () => {
  try {
    const file = el("file").files[0];
    if (!file) return;
    await ready();
    engine.stop();
    const clip = await engine.ingestFile("lead", file);
    status(`Loaded ${clip.name}: ${clip.analysis.key.label}. Ready to listen.`);
    deviceEvidence.push({
      kind: "local-file-import",
      duration: clip.duration,
      sampleRate: clip.sampleRate,
      key: clip.analysis.key,
    });
    el("replay").disabled = false;
  } catch (e) {
    status(String(e));
  }
};
el("export").onclick = () => {
  const report = {
    exportedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    automated: window.audioVerificationResult || "NOT RUN",
    manual: {
      notes: el("notes").value,
      microphone: el("micresult").value,
      listening: el("listenresult").value,
      observations: el("observations").value,
      evidence: deviceEvidence,
    },
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = "sauc3-device-results.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
window.addEventListener("pagehide", () => {
  clearTimeout(stopTimer);
  clearInterval(meterTimer);
  engine?.stop();
  engine?.ctx?.close();
});
