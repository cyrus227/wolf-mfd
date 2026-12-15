# Wolf MFD — Design System (`MASTER.md`)

Single source of truth for Wolf MFD's **Upgraded Dark Holo** visual system across all views (Topbar, Ship MFD, Suit HUD, Recorder, Website, Settings, and Click-Through Overlay).

---

## 1. Aesthetic Direction

- **Tone**: Utilitarian aviation / spacecraft MFD — **Upgraded Dark Holo**. High-contrast dark surfaces, precision 1px neutral hairlines, cyan reserved for focal points and signature corner reticles, and zero generic SaaS card fluff.
- **Signature Details**:
  1. **L-Bracket Corner Reticles**: Primary `.panel` containers use crisp `1px solid var(--hairline)` borders (`border-radius: 2px`) with `10px × 10px` `2px` cyan L-brackets on top-left (`::before`) and bottom-right (`::after`) instead of `clip-path` chamfers that break border corners.
  2. **Calibrated Subtle Scanline**: `repeating-linear-gradient(0deg, rgba(235, 247, 255, 0.014) 0 1px, transparent 1px 4px)` — quiet enough to keep monospace telemetry razor sharp.
  3. **Brand Emblem**: Circular Wolf MFD icon (`src/renderer/assets/wolf-icon.png`) in the top-left `.brand-mark` (`border-radius: 50%`, no square box).
  4. **Ghosted 4.10.3 LIVE Slots**: Telemetry fields unavailable in 4.10.3 LIVE render as calm, low-noise ghosted slots (`border: 1px dashed var(--hairline)`, `opacity: 0.55`, subtle `4.10.3 不支援` tag) — never loud amber blocks or fake zeros.

---

## 2. Offline Typography (`@font-face`)

All fonts are bundled locally in `src/renderer/assets/fonts/` (SIL OFL 1.1). **Never load external CDN fonts.**

| Token | Font Stack | Weights Bundled | Usage |
| --- | --- | --- | --- |
| `--font-display` | `"Chakra Petch", "Segoe UI", "Microsoft JhengHei", "Noto Sans TC", sans-serif` | `chakra-petch-{500,600,700}.woff2` | Brand title, panel `h2`, GPWS/alert banners, section headers, tab labels |
| `--font-mono` | `"JetBrains Mono", "Cascadia Mono", "Consolas", ui-monospace, monospace` | `jetbrains-mono-{400,500,700}.woff2` | All telemetry numbers, altitudes, speeds, percentages, BPM, timestamps, shard/status pills (`font-variant-numeric: tabular-nums`) |
| `--font-ui` | `"Segoe UI", "Microsoft JhengHei", "Noto Sans TC", system-ui, sans-serif` | System | Traditional Chinese prose, notes, settings descriptions, buttons |

---

## 3. Color & Surface Tokens

All colors must come from CSS custom properties on `:root`:

```css
:root {
  /* 3-layer dark surfaces */
  --surface-base: #05090f;
  --surface-panel: #0b131f;
  --surface-recessed: #070d16;
  --surface-elevated: #111d2e;

  /* Focal cyan (reserve for focal points, active tabs, corner reticles) */
  --cyan: #38e8ff;
  --cyan-soft: rgba(56, 232, 255, 0.14);
  --cyan-line: rgba(56, 232, 255, 0.45);

  /* Neutral cool hairlines (default borders) */
  --hairline: rgba(148, 200, 228, 0.15);
  --hairline-strong: rgba(148, 200, 228, 0.28);

  /* Text hierarchy (WCAG AA on #0b131f) */
  --text-primary: #eef7fc;
  --text-secondary: #98b9d0;
  --text-dim: #5e7e96;

  /* Semantic status */
  --ok: #3ddc84;
  --warn: #ffb020;
  --crit: #ff4242;
  --cold: #7dd3fc;
  --cold-crit: #4f9cff;

  /* Legacy aliases (keep backwards-compatible for existing inline styles) */
  --bg: var(--surface-base);
  --panel: var(--surface-panel);
  --panel-2: var(--surface-elevated);
  --white: var(--text-primary);
  --muted: var(--text-secondary);
  --line: var(--hairline-strong);
  --amber: var(--warn);
  --red: var(--crit);
}
```

### Critical Neon Glow (Required Across All Views)
```css
.crit-glow {
  color: var(--crit);
  text-shadow: 0 0 8px rgba(255, 66, 66, 0.85), 0 0 18px rgba(255, 66, 66, 0.45);
}
.crit-cold-glow {
  color: var(--cold-crit);
  text-shadow: 0 0 8px rgba(79, 156, 255, 0.85), 0 0 18px rgba(79, 156, 255, 0.45);
}
```
- Apply `.crit-glow` to every critical numeric readout: Overheat critical (`>= bodyTempCriticalHighC`), Heart Rate `>= 160`, Radiation `> radiationHigh`, VitalBar below critical threshold, V/S `< gpwsSinkRateMps`, Touchdown margin `<= 5s`, Shield face `< shieldCriticalPercent`, Hull `< hullCriticalPercent`, H2/QT `< 8%` (excluding 4.10.3 LIVE fake-0 QT), Missile Lock `LOCK`, and Intoxication `>= 80%`.
- Apply `.crit-cold-glow` to Hypothermia critical (`<= bodyTempCriticalLowC`).
- `BODY TEMP` 5-tier scale: `<= bodyTempCriticalLowC` `.crit-cold-glow` → `<= bodyTempLowC` `var(--cold)` → normal `var(--text-primary)` → `>= bodyTempHighC` `var(--warn)` → `>= bodyTempCriticalHighC` `.crit-glow`.

---

## 4. Multi-Screen Responsive Layout

Wolf MFD must fit **portrait secondary monitors (768×1336)**, **standard 16:9 / 16:10 landscape monitors**, **ultrawide monitors**, and **compact resized windows** without clipping or horizontal overflow.

- **One-Screen Fit Mode (`fit-mode` on Ship MFD & Suit HUD)**:
  - Active ONLY when `@media (min-width: 1024px) and (min-height: 700px)` (landscape) **OR** `@media (min-width: 640px) and (min-height: 900px)` (portrait).
  - Below those viewport sizes, `.fit-mode .content-fit` automatically falls back to `overflow-y: auto` with natural content height so panels never crush or clip.
- **3-Tier Width Breakpoints**:
  - **Wide (`>= 1160px`)**:
    - `.content` constrained to `max-width: 1920px; width: 100%; margin: 0 auto;` (clean centering on ultrawide).
    - Ship MFD: 3-column grid (`minmax(0, 1.25fr) minmax(0, 1fr) minmax(0, 1fr)`) — Flight | Shield/Hull/Fuel | Cockpit & Systems.
    - Suit HUD: 2-column grid (`minmax(0, 1.25fr) minmax(0, 1fr)`) — Vitals | Environment & Status.
  - **Medium / Portrait (`640px – 1159px`, including 768×1336)**:
    - Ship MFD: 2-column grid where `.flight-panel` spans `1 / -1` on top (~50% height) and `.shield-panel` + `.cockpit-panel` sit side by side below (~50% height).
    - Suit HUD: stacked 2-row grid in portrait (`height > width`), or 2-column side-by-side in landscape.
  - **Compact (`< 640px`)**:
    - Single-column stacked grid (`grid-template-columns: 1fr`), vertical scrolling enabled.
- **Electron Window Bounds (`src/main/windows.ts`)**:
  - Persist `{ x, y, width, height, maximized }` to `userData/window-bounds.json` (debounced on move/resize).
  - On launch, validate saved bounds intersect at least one connected display's `workArea`; if off-screen (unplugged monitor), fall back to smart sizing (`min(workArea.width, 1280)` × `min(workArea.height, 900)` for landscape, or full portrait `workArea` up to `768×1336` — no hardcoded 920px height cap).
  - Minimum window size: `minWidth: 480`, `minHeight: 540`.

---

## 5. New 4.10.3 Telemetry UI Specifications

### Ship MFD
1. **10-Lamp Annunciator Strip** (`PWR`, `WPN`, `THR`, `SHLD`, `COOL`, `QDRV`, `RADR`, `PROX`, `HIT`, `MISL`):
   - Compact 10-column grid (`grid-template-columns: repeat(5, 1fr)` on narrow/portrait, `repeat(10, 1fr)` when wide enough).
   - States: `null`/`off` dim recessed (`var(--text-dim)`), `nominal` subtle teal border/text, `minor_on` amber, `minor_flashing` amber pulse, `major_on` red, `major_flashing` red neon pulse.
2. **Countermeasures & Weapons Strip**:
   - `DECOY` / `NOISE` counts in `--font-mono` (amber when `decoy <= 3` or `noise <= 1`; `--` when null).
   - Weapons summary: preset name, gimbal lock badge (`GIMBAL LOCK`), `readyCount/count` (hide or show `--` when null).
3. **Cockpit Systems / IFCS & Doors Strip**:
   - Compact status badges for `DOORS` (`OPEN` amber / `CLOSED` dim + `LOCKED` icon/tag), `LIGHTS` (`ON`/`OFF`), and IFCS flags (`CPLD`, `ESP`, `G-SAFE`, `CRUISE`, `LIM`, `PROX-A`, `NVG`) — active flags highlighted subtly in cyan/ok, inactive dim, null omitted/dim.

### Suit HUD
1. **Real-Life Hospital ECG Monitor (Same-Row Compact Layout)**:
   - Flex row: `<EcgCanvas />` on the left (`flex: 1; min-width: 0; height: 64px–78px`), large `BPM` readout on the right (`flex-shrink: 0; text-align: right`).
   - **Peak-Preserving Sampling**: Never sample at coarse `w / 2` steps (which skips narrow `0.008`-width R-waves at high BPM). Compute per-pixel peak-preserving envelope (oversample >= 4 sub-steps per pixel or keep max absolute deviation from baseline per pixel column) so R-wave amplitude stays 100% consistent from 40 BPM to 220 BPM.
   - **Hospital Phosphor Sweep**:
     - Faint medical monitor grid (`rgba(56, 232, 255, 0.06)` minor lines).
     - Left-to-right sweep cursor (`sweepX` advances smoothly across canvas width over `~4.0s`).
     - Bright glowing leading dot at `(sweepX, y)`.
     - Dark erase gap (~10–12% of width) immediately ahead of the cursor.
     - Smooth phosphor decay fade behind the cursor (brightest near cursor, fading to ~28% opacity on the oldest trace).
   - **Dynamic BPM Color (Waveform + BPM Readout, NO voice alert)**:
     - `< 90` BPM (or null): `#38e8ff` (cyan)
     - `>= 90` and `< 160` BPM: `#ffb020` (amber/yellow)
     - `>= 160` BPM: `#ff4242` (red) + `.crit-glow` on the BPM number
2. **Suit Status Strip (Environment / Vitals)**:
   - Locomotion badge: `ON FOOT` / `EVA` (highlighted cyan) / `SEATED` / `--`.
   - Breathable Air badge: `BREATHABLE` (`var(--ok)`) / `NON-BREATHABLE` (`var(--warn)`) / `--`.
   - Intoxication (`BDL`): `--` if null; `>= 80%` `.crit-glow`; `>= 40%` `var(--warn)`.

---

## 6. Motion, Interaction & Accessibility

- **States**: Every button, tab, input, and select must define `:hover`, `:active`, `:focus-visible` (`outline: 2px solid var(--cyan); outline-offset: 2px`), and `:disabled`.
- **Transitions**: Fast, restrained (`120ms–160ms ease`) for color/border/background transitions only.
- **Reduced Motion**: Wrap all keyframe animations (annunciator flashing, overlay pulse) in `@media (prefers-reduced-motion: reduce) { animation: none; transition: none; }`.

---

## 7. Anti-Patterns (Reject on Review)

- Do NOT add external `<link>` / `@import` URLs for fonts or icons.
- Do NOT use `clip-path` chamfers on bordered panels or buttons.
- Do NOT invent missing telemetry values (missing = `--` or ghosted `4.10.3 不支援`).
- Do NOT use generic SaaS light cards, purple gradients, or heavy blur drop-shadows.
- Do NOT let any viewport `< 1024×700` clip content without a scrollbar.
