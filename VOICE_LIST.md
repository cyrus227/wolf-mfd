# VOICE_LIST — Wolf MFD custom voice pack spec

Audience: another AI / TTS pipeline. Generate one audio file per row. Total: 68 files (38 cue/label clips + 29 number fragments + 1 percent). Cues the game already announces or sounds itself (systems online, missile lock, landing gear, master mode, quantum ready/active) are excluded and default to off in the app, so the game and this app do not speak over each other. Numbers are composed at playback, so no file is needed for values like 32 or 76.

## Output rules

- File name: exactly as listed. Extension: `.mp3` or `.wav` (both accepted; `.ogg` also accepted). If the same name exists in multiple formats, the app prefers mp3 > wav > ogg.
- One file per row. Speak only the text in the `text` column, nothing else.
- Language: English (en-US). Numbers are spelled out in the `text` column; speak them as written.
- Format: mono, 44100 Hz or 48000 Hz, consistent loudness across all files (about -16 LUFS), no clipping.
- Trim leading/trailing silence to 0.05-0.10 s. Number fragments especially need short silence so stitching sounds natural.
- No reverb, no background music, no chime. The app adds its own chime and cockpit bandpass filter at playback.
- Same voice, same speed, same tone for all 68 files. Calm ship-announcement delivery.

## Playback / stitching logic (for reference)

- The app plays the cue file first. If the alert carries a percent value, it then plays number fragments followed by `percent`, where n = round(value) clamped to 0-100.
- Composition: 0-19, round tens (20/30/.../90) and 100 are single fragments. Other values play tens then ones: 32 -> `num_30.mp3` + `num_2.mp3` + `percent.mp3` ("thirty two percent").
- Example: shields at 76% -> `shields_low.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3`.
- Record tens fragments (`num_20` to `num_90`) with continuing, non-final intonation, as if another word follows immediately. Trim silence tightly so tens + ones sounds like one number, not two separate announcements.
- `pull_up` never gets a number suffix. Missing fragments are skipped silently.
- Boarding status is compound: the app plays `boarding_h2` / `boarding_qt` / `boarding_hull_damaged` label clips, each followed by number fragments + `percent`, only for values that are known (hull only when below 99). Example: `boarding_h2.mp3` + `num_70.mp3` + `num_6.mp3` + `percent.mp3` ("Welcome aboard. Hydrogen fuel at seventy six percent"). If the label clips are missing, the app speaks the whole report with system TTS instead. Record the three boarding label clips with continuing, non-final intonation, as a number follows immediately.

## Cue files (38)

| file | text |
|---|---|
| `telemetry_connected.mp3` | Welcome back. Telemetry connected. |
| `telemetry_lost.mp3` | Telemetry lost. |
| `shields_low.mp3` | Shields low. |
| `shields_critical.mp3` | Shields critical. |
| `shields_restored.mp3` | Shields restored. |
| `hull_critical.mp3` | Hull critical. |
| `fuel_low.mp3` | Fuel low. |
| `quantum_fuel_low.mp3` | Quantum fuel low. |
| `high_g.mp3` | High G warning. |
| `pull_up.mp3` | Pull up. Pull up. |
| `terrain.mp3` | Terrain. Terrain. |
| `sink_rate.mp3` | Sink rate. |
| `braking_margin_low.mp3` | Braking margin low. |
| `brake_now.mp3` | Brake now. |
| `oxygen_low.mp3` | Oxygen low. |
| `oxygen_critical.mp3` | Oxygen critical. |
| `hydration_low.mp3` | Hydration low. |
| `nutrition_low.mp3` | Nutrition low. |
| `radiation_warning.mp3` | Radiation warning. |
| `extreme_temperature.mp3` | Extreme temperature. |
| `health_low.mp3` | Health low. |
| `blueprint_drop_reminder.mp3` | Blueprint drop reminder. This contract can drop a blueprint you do not have. |
| `boarding_h2.mp3` | Welcome aboard. Hydrogen fuel at |
| `boarding_qt.mp3` | Quantum fuel at |
| `boarding_hull_damaged.mp3` | Warning. Hull damaged, at |
| `deploy_landing_gear.mp3` | Deploy landing gear. |
| `countermeasures_low.mp3` | Countermeasures low. |
| `doors_open.mp3` | Warning. Ship doors are open. |
| `proximity_warning.mp3` | Collision alert. |
| `intoxication_warning.mp3` | Intoxication level critical. |
| `vtol_engaged.mp3` | VTOL engaged. |
| `vtol_disengaged.mp3` | VTOL disengaged. |
| `death_onfoot_1.mp3` | Vital signs lost. Enjoy the hospital gown. |
| `death_onfoot_2.mp3` | Operator down. Back to the medbay. |
| `death_onfoot_3.mp3` | Snake? Snake? Snaaaaake! |
| `death_onship_1.mp3` | Vessel lost. Filing an insurance claim. |
| `death_onship_2.mp3` | Ship destroyed. Hope you had insurance. |
| `death_onship_3.mp3` | Catastrophic failure 404. Ship not found. |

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
