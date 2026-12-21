# VOICE_LIST — Wolf MFD modular custom voice pack spec

Audience: another AI / TTS pipeline. Generate one audio file per row. Total: 89 files (26 modular word clips + 33 unique phrase clips + 29 number fragments + 1 percent). Most alerts are composed at playback from modular word clips (subject + state, e.g. `shields.mp3` + `low.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3`), so far fewer recordings cover every cue. Cues the game already announces or sounds itself (systems online, missile lock, landing gear, master mode, quantum ready/active) are excluded and default to off in the app, so the game and this app do not speak over each other. Numbers are composed at playback, so no file is needed for values like 32 or 76.

## Output rules

- File name: exactly as listed. Extension: `.mp3` or `.wav` (both accepted; `.ogg` also accepted). If the same name exists in multiple formats, the app prefers mp3 > wav > ogg.
- One file per row. Speak only the text in the `text` column, nothing else.
- Language: English (en-US). Numbers are spelled out in the `text` column; speak them as written.
- Format: mono, 44100 Hz or 48000 Hz, consistent loudness across all files (about -16 LUFS), no clipping.
- Trim leading/trailing silence to 0.05-0.10 s. Word/number fragments especially need short silence so stitching sounds natural.
- No reverb, no background music, no chime. The app adds its own chime and cockpit bandpass filter at playback.
- Same voice, same speed, same tone for all 89 files. Calm ship-announcement delivery.
- Record modular word clips with continuing, non-final intonation, as another word (or a number) follows immediately.

## Playback / stitching logic (for reference)

Priority order in the app:

1. Compound clips attached to the alert (boarding report, death lines): played as planned segments; a segment plays only if all its label clips exist.
2. Modular word clips: if every clip in the composition exists, they play in order, followed by number fragments + `percent` when the alert carries a percent value.
3. Legacy single-file fallback: `<cue_key>.mp3` (e.g. `shields_low.mp3` from an older voice pack) still works if present, followed by number fragments + `percent`.
4. System TTS fallback when no custom audio matches.

Number composition: 0-19, round tens (20/30/.../90) and 100 are single fragments. Other values play tens then ones: 32 -> `num_30.mp3` + `num_2.mp3` + `percent.mp3` ("thirty two percent"). Example: shields at 76% -> `shields.mp3` + `low.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3`. `pull_up` never gets a number suffix. Missing number fragments are skipped silently.

Boarding status is compound: `hydrogen` / `quantum` / `hull` + `damaged` label clips, each followed by number fragments + `percent`, only for values that are known (hull only when below 99). Example: `hydrogen.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3`. If the label clips are missing, the app speaks the whole report with system TTS instead.

## Modular composition table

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
| `high_g` | `high_g` + `warning` |
| `intoxication_warning` | `blood_drug_level` + `critical` |
| `vtol_engaged` | `vtol` + `engaged` |
| `vtol_disengaged` | `vtol` + `disengaged` |
| `overheat_warning` | `overheat` + `warning` (CAUTION) / `overheat` + `critical` (CRITICAL) |
| `hypothermia_warning` | `hypothermia` + `warning` (CAUTION) / `hypothermia` + `critical` (CRITICAL) |
| `qt_aligning` | `quantum` + `aligning` |
| `qt_traveling` | `quantum` + `traveling` |
| `qt_cooldown` | `quantum` + `cooldown` |
| `shield_face_down` | directional phrase clip (see below), attached to the alert |
| `qt_t_minus` | `qt_t_minus_30` / `qt_t_minus_10` / `countdown_5`..`countdown_1` phrase clip, attached to the alert |
| `qt_spool_ready` | `qt_spool_ready` phrase clip, attached to the alert |
| `armistice_left` | `armistice_left` phrase clip (default-off) |
| `contract_timeout_low` | `contract_timeout_5m` / `contract_timeout_2m` phrase clip, attached to the alert |
| `crimestat_gained` | `crimestat_gained` phrase clip |

## Modular word clips (26)

State words (10):

| file | text |
|---|---|
| `low.mp3` | low |
| `critical.mp3` | critical |
| `warning.mp3` | warning |
| `restored.mp3` | restored |
| `damaged.mp3` | damaged |
| `engaged.mp3` | engaged |
| `disengaged.mp3` | disengaged |
| `aligning.mp3` | aligning |
| `traveling.mp3` | traveling |
| `cooldown.mp3` | cooldown |

Subject words (16):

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
| `high_g.mp3` | High G |
| `overheat.mp3` | Overheat |
| `hypothermia.mp3` | Hypothermia |
| `blood_drug_level.mp3` | Blood drug level |
| `vtol.mp3` | Vee-tol |

Pronunciation note: `vtol.mp3` is pronounced "Vee-tol" (/ˈviː.tɒl/), not spelled out letter by letter.

## Unique phrase clips (33)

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
| `doors_open.mp3` | Warning. Ship doors are open. |
| `proximity_warning.mp3` | Collision alert. |
| `shield_front_down.mp3` | Front shield down. |
| `shield_rear_down.mp3` | Rear shield down. |
| `shield_left_down.mp3` | Left shield down. |
| `shield_right_down.mp3` | Right shield down. |
| `shields_down.mp3` | Shields down. |
| `qt_t_minus_30.mp3` | Quantum arrival thirty seconds. |
| `qt_t_minus_10.mp3` | Ten seconds. |
| `countdown_5.mp3` | Five |
| `countdown_4.mp3` | Four |
| `countdown_3.mp3` | Three |
| `countdown_2.mp3` | Two |
| `countdown_1.mp3` | One |
| `qt_spool_ready.mp3` | Quantum spool ready. |
| `death_onfoot_1.mp3` | Vital signs lost. Enjoy the hospital gown. |
| `death_onfoot_2.mp3` | Operator down. Back to the medbay. |
| `death_onfoot_3.mp3` | Snake? Snake? Snaaaaake! |
| `death_onship_1.mp3` | Vessel lost. Filing an insurance claim. |
| `death_onship_2.mp3` | Ship destroyed. Hope you had insurance. |
| `death_onship_3.mp3` | Catastrophic failure 404. Ship not found. |
| `armistice_left.mp3` | Leaving armistice zone. |
| `contract_timeout_5m.mp3` | Contract timeout in five minutes. |
| `contract_timeout_2m.mp3` | Contract timeout in two minutes. |
| `crimestat_gained.mp3` | Crime stat increased. |

The `shield_*_down` clips fire on a shield face dropping to 0% (5.0 directional faces: front/rear/left/right; `shields_down` for single-face bubble shields). The `qt_t_minus_*` / `countdown_*` clips fire once each at 30 s, 10 s, and 5/4/3/2/1 s before quantum arrival (missing clips fall back to system TTS). The `qt_spool_ready` clip fires once when quantum and spool both become ready (default-on). Both cues are default-on; the `qt_aligning` / `qt_traveling` / `qt_cooldown` modular cues are default-off. The `contract_timeout_5m` / `contract_timeout_2m` clips fire once each at 5 minutes and 2 minutes before a tracked contract times out (default-on), `crimestat_gained` fires when CrimeStat increases (default-on), and `armistice_left` fires on leaving an armistice zone (default-off). There is no server-degraded voice cue.

The six `death_*` clips are optional: the `player_death` cue is default-off in the app; when enabled, one of the three on-foot or three on-ship lines is picked at random (never repeating the previous line). Missing death clips fall back to system TTS.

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
