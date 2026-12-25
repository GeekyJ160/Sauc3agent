# SAUC3 browser audio verification

These checks target PR #1, inspected at `b2b80668d6bd8dcaf6467aa02c20c29ffa02d275`.
No production engine, effects, presets, recording code, or analysis algorithms are
changed. Playwright and Vite are already in package.json. No paid dependency,
API, external audio, workflow, deployment, or GitHub write is needed.

## Run automated checks

Use the repository's supported Node version (the existing test loader requires
Node's `registerHooks`; this checkout was checked with Node 24.24.0). Install the
existing dependencies with `npm ci` when working from a fresh checkout.

```sh
npx playwright install chromium
npm run test:audio:fixtures
npm run test:audio:browser
```

On Windows, an already installed Edge or Chrome can be used without downloading
another browser:

```powershell
npm run test:audio:windows
npm run test:audio:browser -- --channel=chrome
npm run test:audio:windows -- --headed
```

An explicitly selected local browser executable is also supported:
`npm run test:audio:browser -- --executable=/absolute/path/to/chromium`.
No browser is silently substituted. A missing browser, launch error, build error,
or timeout exits nonzero and writes `.audio-verification/results.json`. Asserted
DSP failures also exit nonzero. The report includes every case's measurements,
browser version, OS, timestamp, console errors, and explicit hardware checks marked
**NOT RUN**. Preserve each run separately before rerunning; results.json is replaced.

The standalone test bundle is built from the actual engine, StageMeter, store,
presets and analysis source. It is served only on loopback with a minimal server;
there is no app-server/database startup and no production diagnostic endpoint.
The harness never calls the application's random demo-audio generator.

## Automated coverage and tolerances

| Check                | Evidence / acceptance                                                                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gain accuracy        | Real OfflineAudioContext renders at 44,100 and 48,000 Hz. Both independent channels: −36, −12, 0, +6, +24 dB within 0.015 dB; scaled waveform error ≤2e−6.                                                                       |
| Multiple gains       | +12/−12 dB pair nulls to unity within 2e−6 after parameter smoothing.                                                                                                                                                            |
| Bypass/removal       | Bypassed gain nulls to dry; suspended native render resumes after bypass/removal/repeated sync; empty rack reconnects within 0.015 dB.                                                                                           |
| Reordering           | Move a gain across a compressor in the same native graph: >5 dB measured change per channel and within 0.08 dB of separately built reordered reference. Two gains alone commute, so cannot establish ordering by level.          |
| Stereo stage meters  | Live native AudioContext, independent stereo, opposite polarity, left only and right only. Input peak ±0.08 dB, louder-channel RMS ±0.20 dB, gain peak delta ±0.02 dB and RMS delta ±0.04 dB; bypass ±0.02 dB.                   |
| RMS level matching   | Live compressor input compared to compensated output ±0.25 dB after fresh observation; −18 dBFS RMS targeting ±0.25 dB. Advice must not apply itself. Startup/edit/stale/stop guards exercised.                                  |
| Silence/headroom     | Silence produces no advice; high crest factor calibration pulses force a constrained recommendation under the −3 dBFS sampled ceiling.                                                                                           |
| Treatment recall     | Real browser localStorage serialization/hydration; multiple independent gains preserve order, bypass and params. Recalled active total −3 dB ±0.015 dB; saved data resists edit mutation; raw legacy preset clears custom gains. |
| Import/key detection | Native stereo WAV decode, 6.0206 dB channel separation ±0.02 dB, independent sustained C/F♯/A pitch calibrations, unchanged dry key result/samples across rack edits, silence → No key.                                          |

There are **14 browser cases**: six sample-rate-specific render cases, four live
stereo meter cases, matching, silence/headroom, persistence, and import/key analysis.
Fixture validation is a separate **8-test Node suite**. Node results establish
fixture bytes and dry analysis only, never browser DSP.

The analysis fixtures are isolated diagnostic pitches. A single pitch cannot
establish major/minor musical key, so these checks assert pitch-class root and
analysis invariance, not confidence or general song-key accuracy. Key inference
on real singing and polyphonic audio remains a listening/device check.

Offline tests use test-only access to TypeScript-private engine fields to supply
a **native** OfflineAudioContext and tap the pre-master stereo bus. They do not
replace AudioContext, nodes, analyser data or AudioParam methods. The pre-master
tap isolates rack gain from the master limiter. Live tests use engine.unlock,
ingestBuffer, play, sync, stageMeters, and gainAdvice normally. Automated live
monitoring is silenced with an additional zero-gain sink to avoid diagnostic
tones at speakers; PCM measurements still run. This does not test speakers,
DACs, audio interfaces, subjective sound quality, or master-limiter transparency.

## Windows microphone and listening protocol — physical hardware required

```powershell
npm run test:audio:manual
```

Open the printed loopback address **on that Windows computer** in Edge or Chrome.
The server has no remote upload route. Do not run automated DSP and microphone
listening checks simultaneously. Click Export local results JSON when finished;
manual PASS/FAIL remains operator-entered, separate from captured measurements.

1. **Record the setup.** Enter Windows/browser versions, microphone/interface,
   output device, wired/Bluetooth connection, OS/interface sample rates, and any
   driver enhancements. Repeat with 44.1 and 48 kHz if the device supports both.
   Keep Windows audio enhancement settings consistent; the app requests echo
   cancellation, noise suppression and automatic gain control off, but hardware
   or drivers may still process sound. Use headphones and low output volume.
2. **Permissions.** Permit the microphone for the local page and verify Windows
   allows the browser to use it. Record a clear failure if access is denied,
   revoked, or the device is disconnected; do not label a permission failure a
   DSP failure. Repeat deny → retry/allow without reloading. No fake-device flags
   are used by either automated or manual commands.
3. **Real capture.** With unity gain, record 5–10 seconds of your own speech
   including quiet/loud words; Stop before ten seconds or let the safety timer
   stop it. Require nonempty decoded samples, plausible duration/sample rate,
   non-silent RMS, and released microphone capture (browser capture indicator
   clears). Play the take and confirm intelligible dry speech with no dropout,
   crackle, doubled monitoring or feedback. Repeat at −12 dB monitoring gain.
   Separate live takes naturally differ; equal dry RMS is not required.
4. **Dry-capture separation.** On the same captured take, alternate unity and
   −12 dB and use bypass. The monitored/replayed level must change, with unchanged
   recording duration and dry analysis in exported evidence. Capture stores the
   raw microphone stream, before insert gain. Listening alone cannot prove exact
   gain; use automated measurements for that claim.
5. **Stereo listening in SAUC3.** Import a local stereo file you own with distinct
   left/right content. In the app, insert +6/−6 dB gains, bypass each, reset to
   unity, reorder around COMP, and remove one/all gains. Require correct channel
   identity, expected level changes, no summed doubling, stuck sound, dropouts,
   or sustained clicks after settling. Report brief transition clicks separately;
   the automated steady-state tests do not certify click-free edits.
6. **Level matching in SAUC3.** Put COMP then GAIN on the same speech take. Play
   until meters stabilize, choose Match previous input, and compare stage RMS
   (target ±0.5 dB on a repeatable region). Disable/enable compression while
   listening at matched level. Require no automatic adjustment before clicking.
   Silence/stopped playback must not offer stale advice.
7. **Recall and analysis in SAUC3.** Save a treatment with multiple gains and one
   bypassed gain, edit the rack, reload/recall, and compare order, bypass, params
   and sound. Re-import the same owned pitched take before/after rack edits;
   dry key result must agree. For a live sustained note, verify a plausible pitch
   class without demanding a reliable major/minor key from one note.
8. **Record the decision.** Enter microphone and listening PASS/FAIL separately,
   observations, and any failed step in the harness; export JSON. A blank or
   unperformed step stays NOT RUN. Repeat in each supported Windows browser and
   on at least one actual microphone/output pair before claiming device support.

The manual harness provides the gain/bypass/capture/import controls. Reordering,
the full rack UI, and app-level treatment persistence must also be exercised in
the app as described. Automated source-store recall is not proof of the UI.

## Current evidence

See `browser-audio-results-2026-12-24.md` for this environment's actual run results
and blockers. Keep PR #1 a draft until the unrun browser/device checks have real
evidence. No GitHub changes are authorized by running these local commands.
