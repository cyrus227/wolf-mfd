import React, { useEffect, useMemo, useRef, useState } from 'react';
import { APP_TITLE, APP_VERSION } from '../../shared/version';
import { parseShardDisplay, shardChipLabel } from '../../shared/shard';
import { Bookmark, Globe, History, Lock, MapPin, Minus, Rocket, Settings as SettingsIcon, SlidersHorizontal, Square, Unlock, User, Volume2, VolumeX, X } from 'lucide-react';
import {
  AppSettings, AppState, EMPTY_ACTIONS_STATE,
  defaultSettings, emptySnapshot, isServerDegraded, isTelemetryGated,
  normalizeMfdTheme, telemetryStandbyLabel,
} from '../../shared/types';
import { Simulator } from '../../shared/simulator';
import { UiLanguage, t, uiLangFromState } from '../../shared/i18n';
import { defaultUpdateStatus } from '../../shared/updater';
import { voiceEngine } from '../audio/wolfVoiceEngine';
import { ShipMfdView } from './ShipMfdView';
import { SuitHudView, formatCompactAuec } from './SuitHudView';
import { shortenLocationName } from '../../shared/location';
import { MfdTooltipLayer } from './MfdTooltip';
import {
  RECORDER_GRID_LABELS, RecorderView, recorderGridLabels,
} from './RecorderView';
import { SettingsView } from './SettingsView';
import { OnboardingGuide } from './OnboardingGuide';
import { useConfirmGuard } from './useConfirmGuard';
import { UpdaterPopupContent } from './settings/UpdaterDebugSection';
import {
  WEBSITE_GRID_LABELS, WebsiteView, websiteGridLabels,
} from './WebsiteView';
import { CONTROLS_GRID_LABELS, ControlsView } from './ControlsView';
import {
  LayoutPageId, OrientationKey, getGridSpec, resetLayoutPages,
  resolvePageLayout, restoreGridItem, withLayoutPage,
} from '../../shared/gridLayout';
import wolfIcon from '../assets/wolf-icon.png';

type Tab = 'auto' | 'ship' | 'suit' | 'controls' | 'recorder' | 'website' | 'settings';

/** AUTO tab icon (TASK-010L): letter A with two curved cycle arrows. */
export function AutoTabIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d="M20.5 12a8.5 8.5 0 0 1-14.2 6.3" />
      <path d="M3.5 12a8.5 8.5 0 0 1 14.2-6.3" />
      <path d="M18.6 2.8v3.4h-3.4" />
      <path d="M5.4 21.2v-3.4h3.4" />
      <path d="M9.2 15.2 12 8.8l2.8 6.4" />
      <path d="M10.1 13.2h3.8" />
    </svg>
  );
}

/** Combat Focus gun icon (TASK-010L): pistol silhouette, currentColor. */
export function GunIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
      strokeLinejoin="round" aria-hidden="true">
      <path d="M3 7h13l1 4h-6l-1.2 6.2a1.6 1.6 0 0 1-1.6 1.3H6.4a1.6 1.6 0 0 1-1.6-2L6 11H3z" />
      <path d="M17 7l3.5 1.2L19.6 11H17" />
      <path d="M10.5 11c.2 1.6 1 2.6 2.4 3" />
    </svg>
  );
}

// TASK-010H3: clickable title-bar version badge; amber + arrow when an
// update is available / awaiting dependency confirmation. Opens the
// updater popup (formerly a Settings panel).
export function VersionBadge({ hasUpdate, open, onToggle, lang }: {
  hasUpdate: boolean;
  open: boolean;
  onToggle: () => void;
  lang?: UiLanguage;
}) {
  return (
    <button type="button"
      className={`app-version-btn${hasUpdate ? ' has-update' : ''}`}
      aria-haspopup="dialog" aria-expanded={open}
      title={hasUpdate ? t(lang, 'app.versionUpdateAvailable') : t(lang, 'app.versionCheckUpdate')}
      onClick={onToggle}>
      v{APP_VERSION}{hasUpdate ? ' ↑' : ''}
    </button>
  );
}

const fallbackState = (): AppState => ({
  snapshot: emptySnapshot(),
  settings: defaultSettings(),
  connection: {
    grpcState: 'auth-required', grpcMessage: '瀏覽器預覽模式（無 Electron IPC），使用本機 Simulator',
    gameLogState: 'not-found', gameLogPath: '', gameLogMessage: '瀏覽器預覽模式',
    customAudioDir: '(Electron userData)/custom-audio', userDataDir: '(Electron userData)',
  },
  shipData: {
    patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
    shipNames: [], latestPatch: null, updateState: 'idle', message: '瀏覽器預覽模式',
  },
  recentAlerts: [], newAlerts: [], currentSession: null, sessions: [], activeRun: null,
  bridge: {
    enabled: false, running: false, port: 2943, apiBase: 'http://127.0.0.1:2943',
    lastRequestAt: null, lastImportAt: null, message: '瀏覽器預覽模式',
  },
  websiteImport: null,
  localization: {
    state: 'not-found', lang: null, mappedContracts: 0, message: '瀏覽器預覽模式',
  },
  topContract: null,
  topPlaystyle: null,
  blackboxSummary: { count: 0, latest: null, capturing: false },
  blueprintReminder: null,
  updater: defaultUpdateStatus(APP_VERSION),
  actionsState: EMPTY_ACTIONS_STATE,
});

/** 直式/橫式版面 profile：視窗高>寬為直式；SSR 安全預設直式。 */
export function useOrientationProfile(): OrientationKey {
  const [orientation, setOrientation] = useState<OrientationKey>(() => (
    typeof window === 'undefined' ? 'portrait'
      : window.innerHeight > window.innerWidth ? 'portrait' : 'landscape'
  ));
  useEffect(() => {
    const updateOrientation = () => {
      setOrientation(
        window.innerHeight > window.innerWidth ? 'portrait' : 'landscape',
      );
    };
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    const media = window.matchMedia?.('(orientation: portrait)');
    media?.addEventListener?.('change', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      media?.removeEventListener?.('change', updateOrientation);
    };
  }, []);
  return orientation;
}

/**
 * Standby gating (TASK-010J2A): edit mode pauses the standby overlay so
 * layouts can be arranged from the main menu / loading screen; leaving
 * edit mode immediately restores gating.
 */
export function resolveMfdStandby(
  standbyLabel: string | null, effectiveTab: string, editMode: boolean,
): boolean {
  return standbyLabel !== null && !editMode
    && (effectiveTab === 'ship' || effectiveTab === 'suit');
}

export interface GridEditTopbarControlsProps {
  hidden: { id: string; label: string; canRestore: boolean }[];
  onRestore: (id: string) => void;
  onReset: () => void;
  /** TASK-021B (F21): explicit exit from grid edit mode. */
  onDone?: () => void;
  /** TASK-021B (F21): lets App's Escape handler yield to the guard. */
  onConfirmPendingChange?: (pending: boolean) => void;
  lang?: UiLanguage;
}

/**
 * TASK-021B (F8): finishing onboarding while disconnected lands on
 * Settings -> CONNECTION so the wizard is the next step; connected
 * and simulator finishes return to AUTO.
 */
export function resolveOnboardingFinishTarget(
  connected: boolean, source: string,
): 'connection' | 'auto' {
  return !connected && source !== 'simulator' ? 'connection' : 'auto';
}

/**
 * Zero-shift edit controls (TASK-010J2A): compact inline Reset +
 * hidden outer-widget restore chips inside .topbar, replacing the old
 * banner bar above the grid canvas (toggling edit mode never shifts
 * canvas height).
 */
export function GridEditTopbarControls({
  hidden, onRestore, onReset, onDone, onConfirmPendingChange, lang,
}: GridEditTopbarControlsProps) {
  const guard = useConfirmGuard<'reset'>({ timeoutMs: 4000, attrName: 'data-reset-confirm' });
  const confirming = guard.isPending('reset');
  useEffect(() => {
    onConfirmPendingChange?.(confirming);
  }, [confirming, onConfirmPendingChange]);
  const arming = guard.isArming('reset');
  return (
    <span className="grid-edit-controls">
      {hidden.map((h) => (
        <button key={h.id} type="button" className="grid-restore-chip"
          disabled={!h.canRestore}
          title={h.canRestore ? t(lang, 'app.restore') : t(lang, 'app.noSpace')}
          onClick={() => onRestore(h.id)}>
          + {h.label}
        </button>
      ))}
      <button type="button"
        data-reset-confirm={confirming ? 'reset' : undefined}
        aria-disabled={arming || undefined}
        className={`btn grid-reset-btn${confirming ? ' danger grid-reset-confirm' : ''}${arming ? ' is-arming' : ''}`}
        title={arming
          ? t(lang, 'app.confirmArmingTitle')
          : confirming
            ? t(lang, 'app.resetConfirmTitle')
            : t(lang, 'app.resetLayoutTitle')}
        onClick={() => guard.handleClick('reset', onReset)}>
        {confirming ? t(lang, 'app.resetConfirm') : t(lang, 'app.reset')}
      </button>
      {onDone && (
        <button type="button" className="btn grid-done-btn" onClick={onDone}>
          {t(lang, 'app.done')}
        </button>
      )}
    </span>
  );
}

export function App() {
  useEffect(() => { document.title = APP_TITLE; }, []);
  const [state, setState] = useState<AppState>(fallbackState);
  const [tab, setTab] = useState<Tab>('auto');
  const [updaterOpen, setUpdaterOpen] = useState(false);
  // TASK-010J：版面編輯模式預設鎖定，永不持久化為解鎖。
  const [editMode, setEditMode] = useState(false);
  const [resetConfirmPending, setResetConfirmPending] = useState(false);
  // TASK-010Q onboarding: auto-open once when onboardingDone is false;
  // manual reopen from Settings is never auto-closed by the effect.
  const [guideOpen, setGuideOpen] = useState(false);
  const [tourPanel, setTourPanel] = useState<'connection' | 'voice' | 'window' | null>(null);
  const [focusPanel, setFocusPanel] = useState<'connection' | 'debug' | 'voice' | 'window' | null>(null);
  // Returning users must not see a guide flash from fallback settings
  // before the first IPC state hydrates; browser preview is hydrated.
  const [settingsHydrated, setSettingsHydrated] = useState(
    () => typeof window === 'undefined' || !window.mfdApi,
  );
  const guideAutoShownRef = useRef(false);
  const guideManualRef = useRef(false);
  const updaterPopupRef = useRef<HTMLDivElement | null>(null);
  const orientation = useOrientationProfile();
  useEffect(() => {
    if (!updaterOpen) return;
    const prevFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    const focusables = () => Array.from(
      updaterPopupRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    );
    (updaterPopupRef.current?.querySelector<HTMLElement>('.updater-popup-close')
      ?? focusables()[0])?.focus();
    const onPointerDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (!el?.closest?.('.updater-popup, .app-version-btn')) setUpdaterOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUpdaterOpen(false);
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (list.length === 0) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      prevFocused?.focus();
    };
  }, [updaterOpen]);
  const lang = uiLangFromState(state);
  const [markFeedback, setMarkFeedback] = useState('');
  const markTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const doMarkMoment = async () => {
    const result = await window.mfdApi?.markMoment();
    setMarkFeedback(result
      ? (result.ok ? t(lang, 'app.marked')
        : result.status === 'simulator' ? t(lang, 'app.markSimNotRecorded')
          : t(lang, 'app.markCooldown'))
      : t(lang, 'app.marked'));
    if (markTimer.current) clearTimeout(markTimer.current);
    markTimer.current = setTimeout(() => setMarkFeedback(''), 2500);
  };
  const settingsRef = useRef(state.settings);
  settingsRef.current = state.settings;
  // 即時 QT etaSeconds：兩段式 ETA 語音在播完 "ETA" 後讀取最新值。
  const qtEtaRef = useRef<number | null>(null);
  useEffect(() => {
    voiceEngine.setQtEtaProvider(() => qtEtaRef.current);
  }, []);

  useEffect(() => {
    if (window.mfdApi) {
      const off = window.mfdApi.onState((next) => {
        qtEtaRef.current = next.snapshot.ship.quantumTravel?.etaSeconds ?? null;
        setSettingsHydrated(true);
        setState(next);
        // TASK-010S2: player_death voice is delivered even when the
        // death frame lands in LOADING/gated state; other alerts
        // keep the gated suppression.
        const voiceAlerts = isTelemetryGated(next.snapshot)
          ? next.newAlerts.filter((a) => a.key === 'player_death')
          : next.newAlerts;
        if (voiceAlerts.length) voiceEngine.enqueueAlerts(voiceAlerts, next.settings);
      });
      void window.mfdApi.notifyReady(); // 語音引擎已訂閱，main 可補送連線問候
      return off;
    }
    // 非 Electron（vite 預覽）fallback：本機 Simulator，方便驗收 UI。
    const sim = new Simulator();
    const id = setInterval(() => {
      const snapshot = sim.tick();
      qtEtaRef.current = snapshot.ship.quantumTravel?.etaSeconds ?? null;
      setState((prev) => ({
        ...prev,
        snapshot,
        settings: { ...prev.settings, simulatorScenario: sim.scenario },
      }));
    }, 250);
    return () => clearInterval(id);
  }, []);

  const update = (partial: Partial<AppSettings>) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...partial } }));
    void window.mfdApi?.updateSettings(partial);
  };

  useEffect(() => {
    if (!settingsHydrated) return;
    if (state.settings.onboardingDone === true) {
      if (!guideManualRef.current) setGuideOpen(false);
      return;
    }
    if (!guideAutoShownRef.current) {
      guideAutoShownRef.current = true;
      setGuideOpen(true);
    }
  }, [settingsHydrated, state.settings.onboardingDone]);
  const closeGuide = () => {
    guideManualRef.current = false;
    guideAutoShownRef.current = true;
    setGuideOpen(false);
    const stayInSettings = tab === 'settings'
      && !state.snapshot.connected
      && state.snapshot.source !== 'simulator';
    if (stayInSettings) {
      setFocusPanel(tourPanel ?? 'connection');
      setTourPanel(null);
    } else {
      setFocusPanel(null);
      setTourPanel(null);
      setTab('auto');
    }
    update({ onboardingDone: true });
  };
  // TASK-021B (F8): Done (not Skip) redirects disconnected users to
  // Settings -> CONNECTION; connected/simulator return to AUTO.
  const finishGuide = () => {
    guideManualRef.current = false;
    guideAutoShownRef.current = true;
    setGuideOpen(false);
    setTourPanel(null);
    if (resolveOnboardingFinishTarget(
      state.snapshot.connected, state.snapshot.source,
    ) === 'connection') {
      setFocusPanel('connection');
      setTab('settings');
    } else {
      setFocusPanel(null);
      setTab('auto');
    }
    update({ onboardingDone: true });
  };
  const startGuide = () => {
    guideManualRef.current = true;
    setGuideOpen(true);
  };

  const snap = state.snapshot;
  const effectiveTab = tab === 'auto' ? (snap.inShip ? 'ship' : 'suit') : tab;
  // TASK-010K: every tab except Settings is grid-editable.
  const layoutEditable = effectiveTab === 'ship' || effectiveTab === 'suit'
    || effectiveTab === 'controls' || effectiveTab === 'recorder'
    || effectiveTab === 'website';
  useEffect(() => {
    if (!layoutEditable) setEditMode(false);
  }, [layoutEditable]);
  // TASK-021B (F21): Escape exits grid edit mode, except while a
  // higher-priority overlay is open or the Reset confirmation guard
  // is armed (the guard's own Escape listener disarms it first; a
  // second Escape then exits).
  useEffect(() => {
    if (!editMode || !layoutEditable) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || updaterOpen || guideOpen
        || resetConfirmPending) return;
      setEditMode(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editMode, layoutEditable, updaterOpen, guideOpen, resetConfirmPending]);
  const standbyLabel = telemetryStandbyLabel(snap, lang);
  const mfdStandby = resolveMfdStandby(standbyLabel, effectiveTab, editMode);
  // Topbar edit controls target the active editable page (outer + inner).
  const editOuterPage: LayoutPageId = effectiveTab === 'suit' ? 'suit'
    : effectiveTab === 'controls' ? 'controls'
    : effectiveTab === 'recorder' ? 'recorder'
    : effectiveTab === 'website' ? 'website' : 'ship';
  const editInnerPage: LayoutPageId | null = effectiveTab === 'suit'
    ? 'suitEmotes' : effectiveTab === 'ship' ? 'shipDeck' : null;
  const editLabels: Record<string, string> = effectiveTab === 'suit'
    ? { vitals: t(lang, 'suit.panelVitals'), env: t(lang, 'suit.panelEnv') }
    : effectiveTab === 'controls' ? CONTROLS_GRID_LABELS
    : effectiveTab === 'recorder'
      ? (lang === 'zh-TW' ? RECORDER_GRID_LABELS : recorderGridLabels(lang))
      : effectiveTab === 'website'
        ? (lang === 'zh-TW' ? WEBSITE_GRID_LABELS : websiteGridLabels(lang))
    : {
      flight: t(lang, 'ship.panelFlight'),
      shield: t(lang, 'ship.panelShield'),
      cockpit: t(lang, 'ship.panelCockpit'),
    };
  const editItems = resolvePageLayout(
    state.settings.layoutProfiles, orientation, editOuterPage,
  );
  // Tab row (TASK-010M2B): left auto/ship/suit/recorder, right
  // controls/website/settings + compact aUEC on the far right.
  const tabs = useMemo<{ id: Tab; label: string; shortLabel: string; icon: React.ReactNode }[]>(() => [
    { id: 'auto', label: 'AUTO', shortLabel: 'AUTO', icon: <AutoTabIcon /> },
    { id: 'ship', label: 'SHIP MFD', shortLabel: 'SHIP', icon: <Rocket size={16} /> },
    { id: 'suit', label: 'SUIT HUD', shortLabel: 'SUIT', icon: <User size={16} /> },
    { id: 'recorder', label: t(lang, 'app.tabRecorder'), shortLabel: 'REC', icon: <History size={16} /> },
    { id: 'controls', label: t(lang, 'app.tabControls'), shortLabel: 'CTRL', icon: <SlidersHorizontal size={16} /> },
    { id: 'website', label: t(lang, 'app.tabWebsite'), shortLabel: 'WEB', icon: <Globe size={16} /> },
    { id: 'settings', label: t(lang, 'app.tabSettings'), shortLabel: 'SET', icon: <SettingsIcon size={16} /> },
  ], [lang]);
  const tabButton = (tabDef: (typeof tabs)[number]) => (
    <button key={tabDef.id} type="button"
      className={`tab-btn tab ${tab === tabDef.id ? 'active' : ''}`}
      title={tabDef.label} aria-label={tabDef.label}
      aria-current={tab === tabDef.id ? 'page' : undefined}
      data-tour={tabDef.id === 'settings' ? 'tab-settings' : undefined}
      onClick={() => switchTab(tabDef.id)}>
      <span className="tab-icon" aria-hidden="true">{tabDef.icon}</span>
      <span className="tab-label">{tabDef.shortLabel}</span>
      {tabDef.id === 'auto' && (
        <span className="auto-mode-badge">{effectiveTab === 'ship' ? 'SHIP' : 'SUIT'}</span>
      )}
    </button>
  );

  const switchTab = (id: Tab) => {
    if (id !== 'settings') {
      setTourPanel(null);
      setFocusPanel(null);
    }
    setTab(id);
  };
  const hasUpdate = state.updater.state === 'available'
    || state.updater.state === 'needs-dependency-confirm';
  const fitPage = effectiveTab === 'ship' || effectiveTab === 'suit';
  const activeTheme = normalizeMfdTheme(state.settings.theme);
  useEffect(() => {
    document.documentElement.dataset.theme = activeTheme;
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-Hant';
  }, [activeTheme, lang]);
  return (
    <div className={`mfd-root${fitPage ? ' fit-mode' : ''}${guideOpen ? ' onboarding-active' : ''}`}
      data-theme={activeTheme}>
      <MfdTooltipLayer />
      <header className="topbar">
        <div className="brand">
          <img className="brand-mark" src={wolfIcon} alt="Wolf MFD" />
          <div className="brand-text">
            <h1>WOLF MFD</h1>
            <VersionBadge hasUpdate={hasUpdate} open={updaterOpen} lang={lang}
              onToggle={() => setUpdaterOpen((v) => !v)} />
          </div>
        </div>
        {updaterOpen && (
          <div ref={updaterPopupRef} className="updater-popup" role="dialog" aria-modal="true" aria-label={t(lang, 'app.updaterTitle')}>
            <div className="updater-popup-head">
              <h2>{t(lang, 'app.updaterTitle')}</h2>
              <button type="button" className="updater-popup-close" aria-label={t(lang, 'app.close')}
                onClick={() => setUpdaterOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <UpdaterPopupContent updater={state.updater} lang={lang}
              autoUpdateWhenIdle={state.settings.autoUpdateWhenIdle}
              onToggleAutoUpdateWhenIdle={(v) => update({ autoUpdateWhenIdle: v })} />
          </div>
        )}
        {(() => {
          const connState = snap.source === 'grpc' && snap.connected
            ? t(lang, 'app.connected')
            : snap.source === 'simulator' ? t(lang, 'app.simulatorMode')
              : t(lang, 'app.offline');
          const sourceLabel = snap.source === 'grpc' ? 'gRPC'
            : snap.source === 'simulator' ? 'Simulator' : 'Offline';
          const connTitle = [
            t(lang, 'app.statusLine', { value: connState }),
            t(lang, 'app.sourceLine', { value: sourceLabel }),
            ...(state.connection.grpcMessage
              ? [state.connection.grpcMessage] : []),
            t(lang, 'app.rateLine', { value: snap.hz.toFixed(0) }),
            ...(snap.gameState ? [t(lang, 'app.gameStateLine', { value: snap.gameState })] : []),
          ].join('\n');
          return snap.source === 'grpc' && snap.connected ? (
            <span className="status-tag-wrap" title={connTitle}>
              <span className="status-tag">SDK</span>
              <span className="conn-dot ok" role="img" aria-label="gRPC connected" />
            </span>
          ) : snap.source === 'simulator' ? (
            <span className="status-chip warn conn-sim" title={connTitle}>
              <span className="status-tag">SDK</span><b>SIM</b>
            </span>
          ) : (
            <span className="status-chip warn conn-offline" title={connTitle}>
              <span className="status-tag">SDK</span>
              <span className="conn-dot warn" /> <b>{t(lang, 'app.offline')}</b>
            </span>
          );
        })()}
        {(() => {
          const zone = snap.zoneStatus;
          const zoneCls = zone.armistice === true ? ' zone-armistice'
            : zone.monitored === true ? ' zone-monitored' : '';
          const zoneText = zone.armistice === true ? t(lang, 'app.zoneArmistice')
            : zone.monitored === true ? t(lang, 'app.zoneMonitored')
              : zone.armistice === false || zone.monitored === false
                ? t(lang, 'app.zoneNeither') : t(lang, 'app.zoneUnknown');
          const info = snap.locationInfo;
          const hierarchyText = info && info.hierarchy.length
            ? info.hierarchy.join(' › ') : null;
          const jurisdictionText = t(lang, 'app.jurisdictionLine', {
            value: info?.jurisdiction ?? '--',
          });
          const locTitle = [
            snap.location ? t(lang, 'app.currentLocationLine', { value: snap.location }) : t(lang, 'app.noLocation'),
            ...(hierarchyText ? [t(lang, 'app.hierarchyLine', { value: hierarchyText })] : []),
            jurisdictionText,
            zoneText,
          ].join('\n');
          return (
            <span className={`status-chip location-chip${zoneCls}`}
              title={locTitle}>
              <MapPin size={12} /> <b>{shortenLocationName(snap.location)}</b>
            </span>
          );
        })()}
        {(() => {
          // Always-visible server status light (TASK-010N): dim/off
          // when no debug metrics, green nominal, amber degraded,
          // red severe. Legacy .server-degraded-dot kept when degraded.
          const d = snap.debugInfo;
          const hasMetrics = d !== null
            && (d.serverFps !== null || d.networkPacketLossPercent !== null);
          const severe = hasMetrics && ((d.serverFps !== null && d.serverFps < 2.5)
            || (d.networkPacketLossPercent !== null
              && d.networkPacketLossPercent >= 10));
          const degraded = hasMetrics && isServerDegraded(d);
          const state = !hasMetrics ? 'off'
            : severe ? 'severe' : degraded ? 'warn' : 'ok';
          const statusText = state === 'off' ? t(lang, 'app.serverNoData')
            : state === 'severe' ? t(lang, 'app.serverSevere')
              : state === 'warn' ? t(lang, 'app.serverDegraded')
                : t(lang, 'app.serverOk');
          const title = hasMetrics
            ? [
              statusText,
              t(lang, 'app.serverFpsLine', { value: d.serverFps !== null ? d.serverFps.toFixed(1) : '--' }),
              t(lang, 'app.packetLossLine', { value: d.networkPacketLossPercent !== null ? `${d.networkPacketLossPercent.toFixed(1)}%` : '--' }),
            ].join('\n')
            : t(lang, 'app.serverNoDataHint');
          return (
            <span className="status-tag-wrap" title={title}>
              <span className="status-tag">SRV</span>
              <span className={`server-status-dot ${state}${degraded ? ' server-degraded-dot' : ''}`}
                role="img" aria-label={t(lang, 'app.serverStatus')} />
            </span>
          );
        })()}
        {!(editMode && layoutEditable) && (() => {
          const shard = parseShardDisplay(snap.shardName, snap.shardId);
          const hasShard = Boolean(snap.shardName || snap.shardId);
          const debug = snap.debugInfo;
          const shardTitle = hasShard
            ? [
              t(lang, 'app.regionLine', { value: shard.regionLabel ?? '--' }),
              ...(snap.shardName ? [t(lang, 'app.shardLine', { value: snap.shardName })] : []),
              ...(snap.shardId ? [t(lang, 'app.shardIdLine', { value: snap.shardId })] : []),
              ...(debug ? [
                t(lang, 'app.serverFpsLine', { value: debug.serverFps !== null ? debug.serverFps.toFixed(1) : '--' }),
                t(lang, 'app.packetLossZhLine', { value: debug.networkPacketLossPercent !== null ? `${debug.networkPacketLossPercent.toFixed(1)}%` : '--' }),
              ] : []),
            ].join('\n')
            : t(lang, 'app.noShardHint');
          return (
            <span className={`status-chip shard-chip${shard.regionLabel ? ' region-chip' : ''}`} title={shardTitle}>
              <b>{shardChipLabel(snap.shardName, snap.shardId)}</b>
            </span>
          );
        })()}
        <span className="topbar-focus-mute" data-tour="focus-mute">
          <button type="button" className={`btn combat-focus-btn${state.settings.combatFocus ? ' active' : ''}`}
            title={t(lang, 'app.combatFocus')} aria-label={t(lang, 'app.combatFocus')}
            aria-pressed={state.settings.combatFocus}
            onClick={() => update({ combatFocus: !state.settings.combatFocus })}>
            <GunIcon />
          </button>
          <button type="button" className={`btn mute-btn${!state.settings.voiceEnabled ? ' is-muted' : ''}`}
            title={t(lang, 'app.muteTitle')}
            aria-label={t(lang, 'app.mute')}
            aria-pressed={!state.settings.voiceEnabled}
            onClick={() => update({ voiceEnabled: !state.settings.voiceEnabled })}>
            {state.settings.voiceEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
        </span>
        <span className="topbar-right-cluster">
          {editMode && layoutEditable && (
            <GridEditTopbarControls lang={lang}
              onDone={() => setEditMode(false)}
              onConfirmPendingChange={setResetConfirmPending}
              hidden={editItems.filter((i) => i.hidden).map((i) => ({
                id: i.id, label: editLabels[i.id] ?? i.id,
                canRestore: restoreGridItem(
                  editItems, i.id, getGridSpec(orientation, editOuterPage),
                ).ok,
              }))}
              onRestore={(id) => {
                const result = restoreGridItem(
                  editItems, id, getGridSpec(orientation, editOuterPage),
                );
                if (result.ok) {
                  update({
                    layoutProfiles: withLayoutPage(
                      state.settings.layoutProfiles, orientation,
                      editOuterPage, result.items,
                    ),
                  });
                }
              }}
              onReset={() => update({
                layoutProfiles: resetLayoutPages(
                  state.settings.layoutProfiles, orientation,
                  editInnerPage ? [editOuterPage, editInnerPage] : [editOuterPage],
                ),
              })} />
          )}
          {layoutEditable && (
            <button type="button" data-tour="edit-lock"
              className={`btn grid-lock-btn${editMode ? ' active' : ''}`}
              aria-pressed={editMode}
              aria-label={editMode ? t(lang, 'app.lockLayout') : t(lang, 'app.editLayout')}
              title={editMode ? t(lang, 'app.lockLayout') : t(lang, 'app.editLayoutTitle')}
              onClick={() => setEditMode((v) => !v)}>
              {editMode ? <Unlock size={14} /> : <Lock size={14} />}
            </button>
          )}
          <button type="button"
            className={`btn mark-btn${state.blackboxSummary.capturing ? ' capturing' : ''}`}
            aria-label={t(lang, 'app.mark')}
            title={markFeedback
              ? t(lang, 'app.markFeedbackLine', { value: markFeedback })
              : state.blackboxSummary.capturing
                ? t(lang, 'app.markCapturing')
                : t(lang, 'app.markTitle')}
            onClick={() => void doMarkMoment()}>
            <Bookmark size={14} />
          </button>
          {markFeedback && (
            <span className="mark-feedback-toast" role="status" aria-live="polite">{markFeedback}</span>
          )}
          <span className="window-controls">
            <button type="button" className="win-btn" title={t(lang, 'app.minimize')} aria-label={t(lang, 'app.minimize')} onClick={(e) => { e.currentTarget.blur(); void window.mfdApi?.windowMinimize(); }}><Minus size={14} aria-hidden="true" /></button>
            <button type="button" className="win-btn" title={t(lang, 'app.maximizeRestore')} aria-label={t(lang, 'app.maximizeRestore')} onClick={(e) => { e.currentTarget.blur(); void window.mfdApi?.windowMaximizeToggle(); }}><Square size={12} aria-hidden="true" /></button>
            <button type="button" className="win-btn win-close" title={t(lang, 'app.closeApp')} aria-label={t(lang, 'app.closeApp')} onClick={(e) => { e.currentTarget.blur(); void window.mfdApi?.windowClose(); }}><X size={14} aria-hidden="true" /></button>
          </span>
        </span>
        <nav className="tabs" aria-label={lang === 'en' ? 'Primary navigation' : '主導覽列'}>
          <span className="tabs-left">{tabs.slice(0, 4).map(tabButton)}</span>
          <span className="tabs-right">
            {snap.crimeStat !== null && snap.crimeStat > 0 && (
              <span className="status-chip crimestat-chip"
                title={`CrimeStat ${snap.crimeStat}${snap.locationInfo?.jurisdiction ? t(lang, 'app.jurisdictionSuffix', { value: snap.locationInfo.jurisdiction }) : ''}`}>
                <b>CS {snap.crimeStat}</b>
              </span>
            )}
            <span className="topbar-auec"
              title={snap.walletAuec === null
                ? 'aUEC --'
                : `aUEC ${Math.round(snap.walletAuec).toLocaleString('en-US')}`}>
              aUEC {formatCompactAuec(snap.walletAuec)}
            </span>
            {tabs.slice(4).map(tabButton)}
          </span>
        </nav>
      </header>

      {snap.trackedContract && !isTelemetryGated(snap) && (() => {
        const c = snap.trackedContract;
        const remainingSec = c.endsAtUnixMs !== null
          ? Math.max(0, Math.round((c.endsAtUnixMs - snap.timestamp) / 1000)) : null;
        const timeoutCls = remainingSec !== null && remainingSec <= 120 ? ' crit'
          : remainingSec !== null && remainingSec <= 300 ? ' warn' : '';
        const barPct = remainingSec !== null
          ? Math.max(0, Math.min(100, (remainingSec / 1800) * 100)) : 0;
        const remainText = remainingSec !== null
          ? `${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}` : '--';
        const objective = c.currentObjective ?? '';
        return (
          <div className="contract-strip" title={objective || c.title}>
            <span className="contract-strip-title">{c.title || '--'}</span>
            <span className="contract-strip-count">{c.objectivesCompleted}/{c.objectivesTotal}</span>
            <span className="contract-strip-objective">{objective}</span>
            <span className={`contract-timeout${timeoutCls}`} aria-hidden="true">
              <span style={{ width: `${barPct}%` }} />
            </span>
            <span className={`contract-strip-remain${timeoutCls}`}>{remainText}</span>
          </div>
        );
      })()}

      <main className={`content${fitPage ? ' content-fit' : ''}${mfdStandby ? ' mfd-standby' : ''}`}>
        {mfdStandby && (
          <div className="standby-banner" role="status" aria-live="polite">
            <span className="standby-title">{standbyLabel}</span>
            <small>{t(lang, 'app.standbyHint')}</small>
            {!snap.connected && snap.source !== 'simulator' && (
              <div className="standby-actions">
                <button type="button" className="btn primary"
                  onClick={() => { setFocusPanel('connection'); setTab('settings'); }}>
                  {t(lang, 'settings.connection.wizardTitle')}
                </button>
                <button type="button" className="btn"
                  onClick={() => { setFocusPanel('debug'); setTab('settings'); }}>
                  {t(lang, 'settings.simulator.title')}
                </button>
              </div>
            )}
          </div>
        )}
        {effectiveTab === 'ship' && (
          <ShipMfdView state={state} editMode={editMode} orientation={orientation}
            onUpdateSettings={update} onExitEdit={() => setEditMode(false)} />
        )}
        {effectiveTab === 'suit' && (
          <SuitHudView state={state} editMode={editMode} orientation={orientation}
            onUpdateSettings={update} onExitEdit={() => setEditMode(false)} />
        )}
        {effectiveTab === 'controls' && (
          <ControlsView state={state} editMode={editMode}
            orientation={orientation} onUpdateSettings={update} />
        )}
        {effectiveTab === 'recorder' && (
          <RecorderView state={state} editMode={editMode}
            orientation={orientation} onUpdateSettings={update} />
        )}
        {effectiveTab === 'website' && (
          <WebsiteView state={state} update={update} editMode={editMode}
            orientation={orientation} />
        )}
        {effectiveTab === 'settings' && (
          <SettingsView state={state} update={update} onStartGuide={startGuide}
            tourPanel={guideOpen ? tourPanel : null} focusPanel={focusPanel} />
        )}
      </main>
      {guideOpen && (
        <OnboardingGuide lang={lang} onClose={closeGuide} onFinish={finishGuide}
          onStepChange={(step) => {
            setTab(step.tab);
            setTourPanel(step.panel ?? null);
          }} />
      )}
    </div>
  );
}
