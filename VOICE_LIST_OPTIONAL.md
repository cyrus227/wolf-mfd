# VOICE_LIST_OPTIONAL — Wolf MFD optional custom voice pack spec (default-OFF cues)

Audience: another AI / TTS pipeline. Generate one audio file per row. Total: 20 files (4 modular word clips = 3 state + 1 subject, 16 unique phrase clips), covering all 14 default-OFF voice cues. These cues are off by default in the app — the game already announces or sounds some of them itself, and the rest are opt-in — so this pack is only needed if the user enables those cues in settings. The default-ON pack is `VOICE_LIST.md`; no file appears in both lists. Modular optional cues reuse shared clips from `VOICE_LIST.md` (`quantum.mp3` and the `num_*.mp3` number fragments) and do not duplicate them here. `VOICE_LIST_OPTIONAL.csv` is the machine-readable mirror of the tables below (same rows, same order).

## Output rules

- File name: exactly as listed. Extension: `.mp3` or `.wav` (both accepted; `.ogg` also accepted). If the same name exists in multiple formats, the app prefers mp3 > wav > ogg.
- One file per row. Speak only the text in the `text` column, nothing else.
- Language: English (en-US).
- Format: mono, 44100 Hz or 48000 Hz, consistent loudness across all files (about -16 LUFS), no clipping.
- Trim leading/trailing silence to 0.05-0.10 s. Word fragments especially need short silence so stitching sounds natural.
- No reverb, no background music, no chime. The app adds its own chime and cockpit bandpass filter at playback.
- Same voice, same speed, same tone as the `VOICE_LIST.md` pack. Calm ship-announcement delivery.
- Record modular word clips with continuing, non-final intonation, as another word (or a number) follows immediately.

## Optional cue mapping

All 14 default-OFF cues and how they play. Clips marked (shared) come from `VOICE_LIST.md` and are not repeated in the tables below.

| cue | playback |
|---|---|
| `doors_open` | `doors_open` phrase clip |
| `high_g` | `high_g` + `warning` modular clips, followed by number fragments (shared) for the G value |
| `player_death` | one of `death_onfoot_1`..`death_onfoot_3` (on foot) or `death_onship_1`..`death_onship_3` (in ship), picked at random |
| `qt_aligning` | `quantum` (shared) + `aligning` modular clips |
| `qt_cooldown` | `quantum` (shared) + `cooldown` modular clips |
| `armistice_left` | `armistice_left` phrase clip |
| `systems_online` | `systems_online` phrase clip (game-duplicated) |
| `missile_lock` | `missile_lock` phrase clip (game-duplicated) |
| `landing_gear_deployed` | `landing_gear_deployed` phrase clip (game-duplicated) |
| `landing_gear_retracted` | `landing_gear_retracted` phrase clip (game-duplicated) |
| `mode_scm` | `mode_scm` phrase clip (game-duplicated) |
| `mode_nav` | `mode_nav` phrase clip (game-duplicated) |
| `quantum_ready` | `quantum_ready` phrase clip (game-duplicated) |
| `quantum_active` | `quantum_active` phrase clip (game-duplicated) |

## Modular word clips (4)

State words (3):

| file | text |
|---|---|
| `aligning.mp3` | aligning |
| `cooldown.mp3` | cooldown |
| `warning.mp3` | warning |

Subject words (1):

| file | text |
|---|---|
| `high_g.mp3` | High G |

## Unique phrase clips (16)

| file | text |
|---|---|
| `doors_open.mp3` | Warning. Ship doors are open. |
| `armistice_left.mp3` | Leaving armistice zone. |
| `death_onfoot_1.mp3` | Vital signs lost. Enjoy the hospital gown. |
| `death_onfoot_2.mp3` | Operator down. Back to the medbay. |
| `death_onfoot_3.mp3` | Snake? Snake? Snaaaaake! |
| `death_onship_1.mp3` | Vessel lost. Filing an insurance claim. |
| `death_onship_2.mp3` | Ship destroyed. Hope you had insurance. |
| `death_onship_3.mp3` | Catastrophic failure 404. Ship not found. |
| `systems_online.mp3` | Systems online. |
| `missile_lock.mp3` | Missile lock. |
| `landing_gear_deployed.mp3` | Landing gear deployed. |
| `landing_gear_retracted.mp3` | Landing gear retracted. |
| `mode_scm.mp3` | S C M mode. |
| `mode_nav.mp3` | Nav mode. |
| `quantum_ready.mp3` | Quantum ready. |
| `quantum_active.mp3` | Quantum jump active. |

The eight game-duplicated phrase clips (`systems_online`, `missile_lock`, `landing_gear_deployed`, `landing_gear_retracted`, `mode_scm`, `mode_nav`, `quantum_ready`, `quantum_active`) match cues the game already announces or sounds itself; they are default-off so the game and this app do not speak over each other, and their text matches each cue's `speechEn` in the app. The six `death_*` clips serve the default-off `player_death` cue: when enabled, one of the three on-foot or three on-ship lines is picked at random (never repeating the previous line); missing death clips fall back to system TTS. `doors_open` fires when the ship doors are open while moving or airborne, and `armistice_left` fires on leaving an armistice zone; both are default-off and can be enabled in settings.
