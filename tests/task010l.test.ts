import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import {
  GRID_LAYOUT_SPECS, defaultGridLayout, getGridSpec, isValidGridLayout,
  resizeGridItem, sanitizeGridLayout,
} from '../src/shared/gridLayout';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  planAlertVoiceClips, previewClipsForCue,
} from '../src/renderer/audio/wolfVoiceEngine';
import { ShipMfdView, operatorModeLabel } from '../src/renderer/mfd/ShipMfdView';
import { SuitHudView, formatCompactAuec } from '../src/renderer/mfd/SuitHudView';
import { ActionButton } from '../src/renderer/mfd/ActionButton';
import { I18N_DICT } from '../src/shared/i18n';
import {
  AppState, TelemetrySnapshot, VOICE_CUES, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-010L UI/voice polish (7 real-machine feedback items).

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function makeState(mutate?: (state: AppState) => void): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.source = 'grpc';
  snapshot.connected = true;
  snapshot.inShip = true;
  const state = {
    settings: defaultSettings(),
    snapshot,
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
    actionsState: {
      available: true, actions: [], discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

describe('item 1: finer inner grids 8x8 / 8x6', () => {
  it('shipDeck 8x8 + suitEmotes 8x6, min 1x1, valid full-coverage defaults', () => {
    for (const orientation of ['portrait', 'landscape'] as const) {
      const deck = GRID_LAYOUT_SPECS[orientation].shipDeck;
      expect([deck.cols, deck.rows, deck.fixedRows]).toEqual([8, 8, 8]);
      expect(deck.defaults).toHaveLength(16);
      deck.defaults.forEach((d) => {
        expect([d.minW, d.minH], d.id).toEqual([1, 1]);
      });
      expect(deck.defaults.reduce((s, d) => s + d.w * d.h, 0)).toBe(64);
      expect(isValidGridLayout(defaultGridLayout(deck), deck)).toBe(true);
      const emotes = GRID_LAYOUT_SPECS[orientation].suitEmotes;
      expect([emotes.cols, emotes.rows, emotes.fixedRows]).toEqual([8, 6, 6]);
      expect(emotes.defaults).toHaveLength(12);
      emotes.defaults.forEach((d, i) => {
        expect([d.x, d.y, d.w, d.h, d.minW, d.minH], d.id)
          .toEqual([(i % 4) * 2, Math.floor(i / 4) * 2, 2, 2, 1, 1]);
      });
      expect(isValidGridLayout(defaultGridLayout(emotes), emotes)).toBe(true);
    }
  });

  it('resize deck/emote button to 1x1 succeeds', () => {
    const deck = getGridSpec('portrait', 'shipDeck');
    const deckResult = resizeGridItem(defaultGridLayout(deck), 'gear', 1, 1, deck);
    expect(deckResult.ok).toBe(true);
    expect(deckResult.items.find((i) => i.id === 'gear'))
      .toMatchObject({ w: 1, h: 1 });
    const emotes = getGridSpec('portrait', 'suitEmotes');
    const emoteResult = resizeGridItem(
      defaultGridLayout(emotes), 'slot-5', 1, 1, emotes,
    );
    expect(emoteResult.ok).toBe(true);
  });

  it('legacy 4-wide persisted profile migrates x2 on sanitize', () => {
    const deck = getGridSpec('portrait', 'shipDeck');
    const legacy = deck.defaults.map((d, i) => ({
      id: d.id, x: i % 4, y: Math.floor(i / 4), w: 1, h: 1,
    }));
    const migrated = sanitizeGridLayout(legacy, deck);
    expect(migrated).toEqual(deck.defaults.map((d, i) => ({
      id: d.id, x: (i % 4) * 2, y: Math.floor(i / 4) * 2, w: 2, h: 2,
    })));
    expect(isValidGridLayout(migrated, deck)).toBe(true);
  });
});

describe('item 2: compact aUEC in SuitHudView', () => {
  it('formatCompactAuec truncation table', () => {
    expect(formatCompactAuec(7_219_181)).toBe('7.21M');
    expect(formatCompactAuec(1_234)).toBe('1.23K');
    expect(formatCompactAuec(950)).toBe('950');
    expect(formatCompactAuec(0)).toBe('0');
    expect(formatCompactAuec(null)).toBe('--');
    expect(formatCompactAuec(Number.NaN)).toBe('--');
    expect(formatCompactAuec(1_999_999)).toBe('1.99M');
    expect(formatCompactAuec(2_345_678_901)).toBe('2.34B');
    expect(formatCompactAuec(-1_234)).toBe('-1.23K');
  });

  // TASK-010M2B: compact aUEC moved from Suit vitals header to the
  // topbar tab row far right (full amount in title).
  it('Ship/Suit views have no aUEC; App tab row shows compact + title', () => {
    const ship = render(React.createElement(ShipMfdView, {
      state: makeState((s) => { s.snapshot.walletAuec = 7_219_181; }),
    }));
    expect(ship).not.toContain('aUEC');
    const suit = render(React.createElement(SuitHudView, {
      state: makeState((s) => { s.snapshot.walletAuec = 7_219_181; }),
    }));
    expect(suit).toContain('SUIT VITALS');
    expect(suit).not.toContain('vitals-auec');
    expect(suit).not.toContain('aUEC');
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain('className="topbar-auec"');
    expect(app).toContain('aUEC {formatCompactAuec(snap.walletAuec)}');
    expect(formatCompactAuec(7_219_181)).toBe('7.21M');
  });
});

describe('item 3: icon-only topbar tabs + combat gun', () => {
  const app = read('src/renderer/mfd/App.tsx');

  it('all 7 tabs icon-only with title/aria-label, no visible label text', () => {
    expect(app).toContain('title={tabDef.label} aria-label={tabDef.label}');
    expect(app).not.toContain('{tabDef.icon} {tabDef.label}');
    for (const label of ['AUTO', 'SHIP MFD', 'SUIT HUD']) {
      expect(app).toContain(`label: '${label}'`);
    }
    // TASK-019A: localized tab labels resolve through i18n; the
    // zh-TW dictionary preserves the exact legacy copy.
    for (const key of [
      'app.tabControls', 'app.tabRecorder', 'app.tabWebsite', 'app.tabSettings',
    ] as const) {
      expect(app).toContain(`label: t(lang, '${key}')`);
    }
    expect(I18N_DICT['zh-TW']['app.tabControls']).toBe('控制');
    expect(I18N_DICT['zh-TW']['app.tabRecorder']).toBe('飛行紀錄');
    expect(I18N_DICT['zh-TW']['app.tabWebsite']).toBe('網站');
    expect(I18N_DICT['zh-TW']['app.tabSettings']).toBe('設定');
    expect(app).toContain('<AutoTabIcon />');
    expect(app).toContain('<Rocket size={16} />');
    expect(app).toContain('<User size={16} />');
    expect(app).toContain('<SlidersHorizontal size={16} />');
    expect(app).toContain('<History size={16} />');
    expect(app).toContain('<Globe size={16} />');
    expect(app).toContain('<SettingsIcon size={16} />');
  });

  // TASK-010M2B order: shard -> combat gun -> mute -> right cluster
  // (edit controls / lock / icon-only mark) -> window controls.
  it('combat focus gun before mute, mark icon-only in right cluster', () => {
    const gun = app.indexOf('<GunIcon />');
    const mute = app.indexOf("t(lang, 'app.muteTitle')");
    const mark = app.indexOf('mark-btn');
    expect(gun).toBeGreaterThan(-1);
    expect(gun).toBeLessThan(mute);
    expect(mark).toBeGreaterThan(mute);
    expect(app).toContain("aria-label={t(lang, 'app.mark')}");
    expect(I18N_DICT['zh-TW']['app.mark']).toBe('標記');
    expect(app).not.toContain(": '標記')}");
    expect(app).toContain(
      "title={t(lang, 'app.combatFocus')} aria-label={t(lang, 'app.combatFocus')}",
    );
    expect(I18N_DICT['zh-TW']['app.combatFocus']).toBe('戰鬥專注');
    expect(app).toContain('aria-pressed={state.settings.combatFocus}');
    expect(app).toContain('viewBox="0 0 24 24"');
  });
});

describe('item 4: VTOL 500 ms suppression', () => {
  const shipSnap = (
    mutate: (s: TelemetrySnapshot) => void, now: number,
  ): TelemetrySnapshot => {
    const s = emptySnapshot(now);
    s.source = 'simulator';
    s.connected = true;
    s.inShip = true;
    s.shipName = 'Cutlass Black';
    s.ship.shields = [100, 100, 100, 100];
    s.ship.hullPercent = 100;
    s.character.oxygenPercent = 90;
    mutate(s);
    return s;
  };
  const vtolKeys = (alerts: { key: string }[]) =>
    alerts.filter((a) => a.key.startsWith('vtol_')).map((a) => a.key);

  it('notifyPowerAction(1000): toggle at 1400 suppressed, 1501 announces', () => {
    const suppressed = new AlertEngine();
    suppressed.evaluate(
      shipSnap((s) => { s.ship.vtol = false; }, 500), defaultSettings(), 500,
    );
    suppressed.notifyPowerAction(1000);
    expect(vtolKeys(suppressed.evaluate(
      shipSnap((s) => { s.ship.vtol = true; }, 1400), defaultSettings(), 1400,
    ))).toEqual([]);

    const announced = new AlertEngine();
    announced.evaluate(
      shipSnap((s) => { s.ship.vtol = false; }, 500), defaultSettings(), 500,
    );
    announced.notifyPowerAction(1000);
    expect(vtolKeys(announced.evaluate(
      shipSnap((s) => { s.ship.vtol = true; }, 1501), defaultSettings(), 1501,
    ))).toEqual(['vtol_engaged']);
  });

  it('telemetry thruster toggle at 2000 suppresses VTOL at 2300', () => {
    const engine = new AlertEngine();
    const subs = (thrusterOn: boolean) => [
      { name: 'Thrusters', on: thrusterOn },
      { name: 'Shields', on: true },
    ];
    engine.evaluate(shipSnap((s) => {
      s.ship.vtol = false;
      s.ship.subsystems = subs(true);
    }, 1000), defaultSettings(), 1000);
    engine.evaluate(shipSnap((s) => {
      s.ship.vtol = false;
      s.ship.subsystems = subs(false);
    }, 2000), defaultSettings(), 2000);
    expect(vtolKeys(engine.evaluate(shipSnap((s) => {
      s.ship.vtol = true;
      s.ship.subsystems = subs(false);
    }, 2300), defaultSettings(), 2300))).toEqual([]);
  });

  it('runtime wires PWR/THR/flight-ready action results', () => {
    const runtime = read('src/main/runtime.ts');
    expect(runtime).toContain("result.actionName === 'v_power_toggle'");
    expect(runtime).toContain("result.actionName === 'v_power_toggle_thrusters'");
    expect(runtime).toContain("result.actionName === 'v_flightready'");
    expect(runtime).toContain('this.alertEngine.notifyPowerAction(Date.now())');
  });
});

describe('item 5: bottom-strip LED', () => {
  it('LED renders below label; classes preserved', () => {
    const html = render(React.createElement(ActionButton, {
      actionName: 'v_test', label: 'TEST', isActive: true,
      onTrigger: () => undefined,
    }));
    expect(html).toContain('action-led led-on');
    expect(html.indexOf('action-btn-label'))
      .toBeLessThan(html.indexOf('action-led'));
  });

  it('CSS strip geometry: 22px x 3px, column layout, ok glow', () => {
    const css = readWolfCss().replace(/\r\n/g, '\n');
    const block = css.slice(css.indexOf('TASK-010L UI polish'));
    expect(block).toContain('flex-direction: column');
    expect(block).toContain('width: 22px; height: 3px; border-radius: 2px;');
    expect(block).toContain('.action-led.led-on');
    expect(block).toContain('background: var(--ok)');
  });
});

describe('item 6: M.<state> MODE label', () => {
  it('operatorModeLabel table', () => {
    expect(operatorModeLabel('combat')).toBe('M.GUN');
    expect(operatorModeLabel('missile')).toBe('M.MSL');
    expect(operatorModeLabel('scanning')).toBe('M.SCN');
    expect(operatorModeLabel('mining')).toBe('M.MIN');
    expect(operatorModeLabel('salvage')).toBe('M.SLV');
    expect(operatorModeLabel('quantum_navigation')).toBe('M.QTM');
    expect(operatorModeLabel('turret')).toBe('M.TUR');
    expect(operatorModeLabel('flight')).toBe('M.FLT');
    expect(operatorModeLabel('refuel')).toBe('M.RFL');
    expect(operatorModeLabel('inactive')).toBe('MODE');
    expect(operatorModeLabel(null)).toBe('MODE');
    expect(operatorModeLabel(undefined)).toBe('MODE');
  });

  // TASK-010S1: deck Operator Mode button shows short M.<state> label.
  it('ShipMfdView renders M.GUN in combat, MODE when null', () => {
    const combat = render(React.createElement(ShipMfdView, {
      state: makeState((s) => { s.snapshot.character.operatorMode = 'combat'; }),
    }));
    expect(combat).toContain('>M.GUN<');
    const idle = render(React.createElement(ShipMfdView, { state: makeState() }));
    expect(idle).toContain('>MODE<');
    expect(idle).not.toContain('>M.GUN<');
  });
});

describe('item 7: voice preview .mp3 coverage', () => {
  const csvClips = new Set(
    ['VOICE_LIST.csv', 'VOICE_LIST_OPTIONAL.csv'].flatMap((file) =>
      read(file).split('\n').slice(1)
        .map((line) => line.split(',')[0].trim())
        .filter((name) => name.endsWith('.mp3'))
        .map((name) => name.slice(0, -4))),
  );

  it('every VOICE_CUES cue previews non-empty real clips only', () => {
    expect(VOICE_CUES.length).toBeGreaterThan(40);
    for (const cue of VOICE_CUES) {
      const clips = previewClipsForCue(cue.key);
      expect(clips, cue.key).not.toBeNull();
      expect(clips!.length, cue.key).toBeGreaterThan(0);
      for (const clip of clips!) {
        expect(csvClips.has(clip), `${cue.key} -> ${clip}`).toBe(true);
      }
      const plan = planAlertVoiceClips(cue.key, clips!, csvClips);
      expect(plan.length, cue.key).toBeGreaterThan(0);
      for (const clip of plan) expect(csvClips.has(clip)).toBe(true);
    }
  });

  it('aliased cues resolve to their real compositions', () => {
    expect(previewClipsForCue('engines_still_on')).toEqual(['engines']);
    expect(previewClipsForCue('qt_spool_ready')).toEqual(['ready']);
    expect(previewClipsForCue('player_death')).toEqual(['death_onfoot_1']);
    expect(previewClipsForCue('contract_timeout_low'))
      .toEqual(['contract_timeout_in', 'num_5', 'minutes']);
    expect(previewClipsForCue('shield_face_down'))
      .toEqual(['front', 'shields_critical']);
    expect(previewClipsForCue('qt_t_minus'))
      .toEqual(['quantum', 'arrival', 'num_30', 'seconds']);
    expect(previewClipsForCue('qt_traveling')).toEqual(['estimated_arrival']);
    expect(previewClipsForCue('ship_boarding_status')!.length)
      .toBeGreaterThan(0);
  });

  it('preview() populates voiceClips on the synthetic alert', () => {
    const src = read('src/renderer/audio/wolfVoiceEngine.ts');
    expect(src).toContain('voiceClips: previewClipsForCue(key) ?? undefined');
  });
});

describe('CSS hygiene (CRLF-normalized)', () => {
  const raw = readWolfCss();
  const css = raw.replace(/\r\n/g, '\n');

  it('tabs nowrap preserved; final <640 block untouched; no clip-path/URLs', () => {
    expect(css).toContain('.tabs { flex-wrap: nowrap;');
    const compact = css.slice(css.lastIndexOf('@media (max-width: 639px)'));
    expect(compact).toContain('grid-template-columns: 1fr !important');
    expect(css).not.toContain('clip-path');
    expect(css).not.toMatch(/url\(\s*['"]?https?:\/\//);
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
  });
});
