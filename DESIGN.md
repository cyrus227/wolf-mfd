# Wolf MFD — Design System (`DESIGN.md`)

> Single source of truth for Wolf MFD's multi-theme visual architecture, semantic tokens, per-theme instrument meters, and extensibility rules. For CSS/panel test contracts and review guardrails, also see `CODING_STANDARDS.md`.

## 1. Visual Architecture

Wolf MFD uses a **single-source-of-truth, zero-branching multi-theme architecture**:

- **Registry**: `src/shared/themes.ts` (`MfdThemeId`, `DEFAULT_MFD_THEME`, `MFD_THEMES`, `normalizeMfdTheme`).
- **Root Binding**: `src/renderer/mfd/App.tsx` sets `data-theme={activeTheme}` on `.mfd-root` and syncs `document.documentElement.dataset.theme` (for portaled/fixed dropdowns).
- **Zero React `if (theme)` Branching**: Components render semantic DOM/SVG layers once; all visual styling, meter geometry, and colors are driven purely by `[data-theme="<id>"]` CSS (and `getComputedStyle()` for Canvas ECG).
- **Stylesheet Layout**: `src/renderer/styles/wolf.css` is a pure `@import` manifest (the entrypoint both renderers import) over modular files in strict cascade order: `base.css`, `components.css`, `layout.css`, then `themes/shared.css`, `themes/<id>.css` per theme, `themes/meters.css`, and `themes/preview.css` last. Add styles to the matching module, never inline rules in the manifest.
- **Overlay Independence**: `src/renderer/overlay/OverlayApp.tsx` (`overlay.html`, `body.overlay-body`) stays transparent, click-through, and independent of MFD themes.
- **Offline Fonts Only**: Bundled `Chakra Petch` (display/headers) and `JetBrains Mono` (tabular numerals/telemetry) from `src/renderer/assets/fonts/`. Never load external CDN fonts.

## 2. Theme Palette & Semantic Color Ladder

Every theme enforces a strict **3-tier semantic state ladder** (`Nominal` → `Warn` → `Crit`) plus distinct `OK / Connected` feedback so warning/critical states never collide with nominal meters.

| Theme ID | Name (ZH / EN) | Ground (`--bg-base`) | Panel (`--surface-panel`) | Nominal (`--cyan`) | OK (`--ok`) | Warn (`--warn`) | Crit (`--crit`) | Surface Character |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `instrument` *(Default)* | 德系精密儀器 / Instrument | `#111214` | `#181a1e` | `#e2e6ec` | `#30a46c` | `#f5a524` | `#e5484d` | Matte graphite chassis, tactile keycap buttons, single-point LED dots |
| `pitwall` | 賽車遙測儀表 / Motorsport Pitwall | `#050608` | `#0d0f13` | `#a3e635` | `#22c55e` | `#facc15` | `#ff2e4c` | Pure carbon black, high-density motorsport telemetry matrix |
| `tactical` | 工業儀表銘牌 / Tactical Field Manual | `#0e100e` | `#151815` | `#4ade80` | `#4ade80` | `#facc15` | `#ef4444` | Warm matte charcoal, inverted nameplate `h2` headers |
| `daylight` | 星艦白晝紙墨 / Daylight Aerospace | `#e5e8ee` | `#f4f6f9` | `#1d4ed8` | `#15803d` | `#b45309` | `#dc2626` | Anti-glare light paper ground, dark-ink numerals, crisp shadows |

### Extended Semantic Tokens

In addition to legacy tokens (`--cyan`, `--warn`, `--crit`, `--ok`), the theme layer defines:
- `--surface-panel`, `--surface-elevated`, `--surface-recessed`, `--hairline`, `--hairline-strong`
- `--text-primary`, `--text-secondary`, `--text-muted`
- `--radius-panel`, `--radius-ctrl`
- `--burn-arc`, `--meter-tip`, `--meter-tip-border`, `--qt-marker`, `--crit-soft`, `--crit-glow-shadow`

## 3. Per-Theme Instrument Meter Design

`CircleDial`, `LinearBar`, `Bar` (`src/renderer/mfd/components.tsx`) and the 4-face Shield ring (`src/renderer/mfd/ShipMfdView.tsx`) emit semantic SVG calibration layers:
- `.meter-outer-ring`, `.meter-inner-ring`
- `.meter-tick-major`, `.meter-tick-minor` (radial calibration ticks)
- `.meter-seg-mask` (segment cutout mask)
- `.shield-bezel-outer`, `.shield-reticle-inner`

Each theme styles these layers purely in CSS:
- **`instrument`**: Precision mechanical watch-face (hairline outer ring, dashed inner ring, crisp major/minor ticks, slim `6px` pill bar with 25/50/75% graduation notches).
- **`pitwall`**: F1/GT3 telemetry (24-segment LED arc via `.meter-seg-mask`, square `butt` caps, 10-step RPM segmented bars).
- **`tactical`**: Field manual stencil (16-block segmented arc, dashed outer bezel, `10px / 3px` block-segmented bars, inverted nameplate headers).
- **`daylight`**: Swiss aerospace drafting gauge (dark-ink calibration ticks, dark `#0f172a` meter tips with white outline for high daylight contrast, flat no-glow critical numerals).

## 4. Key UI Patterns

- **Topbar (`App.tsx` + `wolf.css`)**:
  - `crimestat-chip` (`CS N`) sits inside `.tabs-right` immediately left of `.topbar-auec` to keep Row 1 uncluttered.
  - At narrow widths (`<= 560px`, e.g., `480×540`), Row 1 clears `.window-controls` while Row 2 (`標記`) and Row 3 (`.tabs`) align flush-right across the full window width.
- **Theme Picker & Live Mini MFD Preview (`SettingsView.tsx`)**:
  - Dedicated collapsible panel (`panelId: 'theme'`) positioned between `DEBUG / SIMULATOR` and `VOICE`.
  - Clicking a theme card updates local `previewTheme` inside `<div className="mfd-root theme-preview-stage" data-theme={previewTheme}>` without mutating the live app.
  - User confirms via `套用主題 Apply` (or reverts via `還原`). Active theme card displays a `使用中` badge.
  - Nested preview isolation rules at `(0,3,0)` specificity (`.mfd-root .theme-preview-stage[data-theme="..."]`) prevent the outer active theme's descendant selectors from bleeding into the inner preview.
- **Suit HUD ECG (`SuitHudView.tsx`)**:
  - `EcgCanvas` reads theme colors dynamically via `getComputedStyle(canvas)`.
  - Phosphor trail uses a continuous normalized decay (`Math.pow(1 - age, 1.8)`) from the leading beat to `0` across the sweep width, eliminating hard tail cutoffs.

## 5. Adding a New Theme (2-Step Guide)

1. **`src/shared/themes.ts`**: Add the new ID to `MfdThemeId` and append a metadata entry (`id`, `labelZh`, `labelEn`, `descZh`, `descEn`, `isLight`, `swatches`) to `MFD_THEMES`. `normalizeMfdTheme` and `SettingsView` pick it up automatically.
2. **`src/renderer/styles/themes/`** (`wolf.css` itself is only the `@import` manifest):
   - Create `themes/<id>.css` with the `.mfd-root[data-theme="<id>"]` (and `:root[data-theme="<id>"]`) token block, add its `@import` to `wolf.css` after the existing theme files and before `themes/meters.css`, and put per-theme meter geometry in `themes/meters.css`.
   - Add the matching `.mfd-root .theme-preview-stage[data-theme="<id>"]` overrides in `themes/preview.css` (Mini MFD preview isolation) so previewing works cleanly regardless of the outer active theme.
3. Run `npm run typecheck`, `npm test`, and `npm run build`.
