# VOICE_LIST — Wolf MFD modular custom voice pack spec (default-ON cues)

Audience: another AI / TTS pipeline. Generate one audio file per row. Total: 74 files (31 modular word clips = 8 state + 23 subject / modifier / unit, 13 unique phrase clips, 29 number fragments, 1 percent), covering the 36 default-ON voice cues only. Most alerts are composed at playback from modular word clips (subject + state, e.g. `shields.mp3` + `low.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3`), so far fewer recordings cover every cue. Numbers are composed at playback, so no file is needed for values like 32 or 76. Default-OFF cues — including the cues the game already announces or sounds itself (systems online, missile lock, landing gear, master mode, quantum ready/active) — are listed separately in `VOICE_LIST_OPTIONAL.md`, so the game and this app do not speak over each other unless the user enables those cues. `VOICE_LIST.csv` is the machine-readable mirror of the tables below (same rows, same order).

## Output rules

- File name: exactly as listed. Extension: `.mp3` or `.wav` (both accepted; `.ogg` also accepted). If the same name exists in multiple formats, the app prefers mp3 > wav > ogg.
- One file per row. Speak only the text in the `text` column, nothing else.
- Language: English (en-US). Numbers are spelled out in the `text` column; speak them as written.
- Format: mono, 44100 Hz or 48000 Hz, consistent loudness across all files (about -16 LUFS), no clipping.
- Trim leading/trailing silence to 0.05-0.10 s. Word/number fragments especially need short silence so stitching sounds natural.
- No reverb, no background music, no chime. The app adds its own chime and cockpit bandpass filter at playback.
- Same voice, same speed, same tone for all 74 files. Calm ship-announcement delivery.
- Record modular word clips with continuing, non-final intonation, as another word (or a number) follows immediately.
- **Modular Composition Pre-Synthesis Gate**: all cues must reuse modular word/number clips (`num_0..100`, `shields`, `quantum`, etc.) whenever possible; before synthesizing any new clip, audit `alertEngine.ts` + `wolfVoiceEngine.ts` first, and if any cue is not using modular composition, fix the engine and `VOICE_LIST.{md,csv}` BEFORE synthesizing.

## Playback / stitching logic (for reference)

Priority order in the app:

0. `qt_traveling` two-step ETA: `eta.mp3` plays first, then the live ETA duration is spoken with system TTS (the duration is only known at jump time, so it cannot be a prerecorded clip). This cue never falls back to a modular `quantum` + `traveling` composition; there is no `traveling.mp3` in this pack.
1. Clips attached to the alert (`alert.voiceClips`): the boarding report plays as planned segments (a segment plays only if all its label clips exist); every other attached composition (`shield_face_down`, `qt_t_minus`, `contract_timeout_low`, `engines_still_on` -> `engines.mp3`, `qt_spool_ready`) is a single modular utterance that plays only if every clip in it exists, otherwise the app falls back to system TTS for the whole line.
2. Modular word clips: if every clip in the composition exists, they play in order, followed by number fragments + `percent` when the alert carries a percent value.
3. Legacy single-file fallback: `<cue_key>.mp3` (e.g. `shields_low.mp3` from an older voice pack) still works if present, followed by number fragments + `percent`.
4. System TTS fallback when no custom audio matches.

Number composition: 0-19, round tens (20/30/.../90) and 100 are single fragments. Other values play tens then ones: 32 -> `num_30.mp3` + `num_2.mp3` + `percent.mp3` ("thirty two percent"). Example: shields at 76% -> `shields.mp3` + `low.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3`. `pull_up` never gets a number suffix. Missing number fragments are skipped silently.

Boarding status is compound: `hydrogen` / `quantum` / `hull` + `damaged` label clips, each followed by number fragments + `percent`, only for values that are known (hull only when below 99). Example: `hydrogen.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3`. If the label clips are missing, the app speaks the whole report with system TTS instead.

## Modular composition table

Default-ON cues only; default-OFF cue compositions are in `VOICE_LIST_OPTIONAL.md`.

| cue | clips |
|---|---|
| `shields_low` | `shields` + `low` |
| `shields_critical` | `shields` + `critical` |
| `shields_restored` | `shields` + `restored` |
| `hull_critical` | `hull` + `critical` |
| `fuel_low` | `hydrogen` + `low` |
| `quantum_fuel_low` | `quantum` + `low` |
| `oxygen_low` | `oxygen` + `low` |
| `oxygen_critical` | `oxygen` + `critical` |
| `hydration_low` | `hydration` + `low` |
| `nutrition_low` | `nutrition` + `low` |
| `health_low` | `health` + `low` |
| `countermeasures_low` | `countermeasures` + `low` |
| `braking_margin_low` | `braking_margin` + `low` |
| `radiation_warning` | `radiation` + `warning` |
| `intoxication_warning` | `blood_drug_level` + `critical` |
| `vtol_engaged` | `vtol` + `engaged` |
| `vtol_disengaged` | `vtol` + `disengaged` |
| `overheat_warning` | `overheat` + `warning` (CAUTION) / `overheat` + `critical` (CRITICAL) |
| `hypothermia_warning` | `hypothermia` + `warning` (CAUTION) / `hypothermia` + `critical` (CRITICAL) |
| `qt_traveling` | `eta` + live TTS duration (two-step, priority step 0) |
| `shield_face_down` | `front`/`rear`/`left`/`right` + `shields` + `down` (single-face bubble: `shields` + `down`; unknown-letter faces: no clips, TTS), attached to the alert |
| `qt_t_minus` | 30 s: `quantum` + `arrival` + `num_30` + `seconds`; 10 s: `num_10` + `seconds`; 5..1: `num_5`..`num_1`, attached to the alert |
| `qt_spool_ready` | `qt_spool_ready` phrase clip, attached to the alert |
| `engines_still_on` | `engines` phrase clip, attached to the alert |
| `contract_timeout_low` | `contract_timeout` + `num_5`/`num_2` + `minutes`, attached to the alert |
| `crimestat_gained` | `crimestat_gained` phrase clip |

## Modular word clips (31)

State words (8):

| file | text |
|---|---|
| `low.mp3` | low |
| `critical.mp3` | critical |
| `warning.mp3` | warning |
| `restored.mp3` | restored |
| `damaged.mp3` | damaged |
| `engaged.mp3` | engaged |
| `disengaged.mp3` | disengaged |
| `down.mp3` | down |

Subject / modifier / unit words (23):

| file | text |
|---|---|
| `shields.mp3` | Shields |
| `hull.mp3` | Hull |
| `hydrogen.mp3` | Hydrogen |
| `quantum.mp3` | Quantum |
| `oxygen.mp3` | Oxygen |
| `hydration.mp3` | Hydration |
| `nutrition.mp3` | Nutrition |
| `health.mp3` | Health |
| `countermeasures.mp3` | Countermeasures |
| `braking_margin.mp3` | Braking margin |
| `radiation.mp3` | Radiation |
| `overheat.mp3` | Overheat |
| `hypothermia.mp3` | Hypothermia |
| `blood_drug_level.mp3` | Blood drug level |
| `vtol.mp3` | Vee-tol |
| `front.mp3` | Front |
| `rear.mp3` | Rear |
| `left.mp3` | Left |
| `right.mp3` | Right |
| `arrival.mp3` | arrival |
| `seconds.mp3` | seconds |
| `contract_timeout.mp3` | Contract timeout in |
| `minutes.mp3` | minutes |

Pronunciation note: `vtol.mp3` is pronounced "Vee-tol" (/ˈviː.tɒl/), not spelled out letter by letter.

## Unique phrase clips (13)

| file | text |
|---|---|
| `telemetry_connected.mp3` | Welcome back. Telemetry connected. |
| `telemetry_lost.mp3` | Telemetry lost. |
| `pull_up.mp3` | Pull up. Pull up. |
| `terrain.mp3` | Terrain. Terrain. |
| `sink_rate.mp3` | Sink rate. |
| `brake_now.mp3` | Brake now. |
| `blueprint_drop_reminder.mp3` | Blueprint drop reminder. This contract can drop a blueprint you do not have. |
| `deploy_landing_gear.mp3` | Deploy landing gear. |
| `proximity_warning.mp3` | Collision alert. |
| `qt_spool_ready.mp3` | Quantum systems ready. |
| `eta.mp3` | Estimated arrival |
| `engines.mp3` | Engines. |
| `crimestat_gained.mp3` | Crime stat increased. |

The `shield_face_down` cue composes direction + `shields` + `down` when a shield face drops to 0% (5.0 directional faces: front/rear/left/right; single-face bubble shields compose `shields` + `down`; unknown-letter faces carry no clips and are spoken by system TTS). The `qt_t_minus` cue composes modular clips once each at 30 s, 10 s, and 5/4/3/2/1 s before quantum arrival (any missing clip falls back to system TTS for the whole line). The `qt_spool_ready` clip fires once when quantum and spool both become ready, with the text "Quantum systems ready.". The `eta` clip is step one of the `qt_traveling` two-step ETA announcement; the live duration follows via system TTS. The `engines` clip fires for `engines_still_on` when leaving a landed ship whose engines are still running. The `contract_timeout_low` cue composes `contract_timeout` + `num_5`/`num_2` + `minutes` once each at 5 minutes and 2 minutes before a tracked contract times out, and `crimestat_gained` fires when CrimeStat increases. All cues in this file are default-on. There is no server-degraded voice cue.

## Number fragments (29) + percent (1)

| file | text |
|---|---|
| `num_0.mp3` | zero |
| `num_1.mp3` | one |
| `num_2.mp3` | two |
| `num_3.mp3` | three |
| `num_4.mp3` | four |
| `num_5.mp3` | five |
| `num_6.mp3` | six |
| `num_7.mp3` | seven |
| `num_8.mp3` | eight |
| `num_9.mp3` | nine |
| `num_10.mp3` | ten |
| `num_11.mp3` | eleven |
| `num_12.mp3` | twelve |
| `num_13.mp3` | thirteen |
| `num_14.mp3` | fourteen |
| `num_15.mp3` | fifteen |
| `num_16.mp3` | sixteen |
| `num_17.mp3` | seventeen |
| `num_18.mp3` | eighteen |
| `num_19.mp3` | nineteen |
| `num_20.mp3` | twenty |
| `num_30.mp3` | thirty |
| `num_40.mp3` | forty |
| `num_50.mp3` | fifty |
| `num_60.mp3` | sixty |
| `num_70.mp3` | seventy |
| `num_80.mp3` | eighty |
| `num_90.mp3` | ninety |
| `num_100.mp3` | one hundred |
| `percent.mp3` | percent |
