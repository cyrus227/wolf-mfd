import React, { useEffect, useRef, useState } from 'react';
import { AlertEvent, AppState } from '../../shared/types';
import { formatQtEta, shouldShowOverlay } from '../../shared/qtFormat';
import { shortenLocationName } from '../../shared/location';

// 主螢幕遊戲內關鍵警告疊加層：平常全透明，CRITICAL 時上方中央 Wolf MFD 橫幅 + 邊緣光暈。
// 視窗本身 click-through / focusable false（main/windows.ts），不搶焦點、不注入遊戲。
// TASK-010R: live overlay only while StarCitizen.exe is foreground
// (Simulator / Ctrl+Shift+T test bypass). TASK-010S1: QT ETA above
// the destination name (2x, no distance label) while traveling; the
// destination lingers 5 s after travel ends.

export interface OverlayAppProps {
  /** Test/SSR seed; live state arrives via IPC onState. */
  initialState?: AppState | null;
}

export function OverlayApp(props: OverlayAppProps) {
  const { initialState = null } = props;
  const [appState, setAppState] = useState<AppState | null>(initialState);
  const [alert, setAlert] = useState<AlertEvent | null>(null);
  const [visible, setVisible] = useState(false);
  const [vignette, setVignette] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [touchdownSec, setTouchdownSec] = useState<number | null>(null);
  const [testActiveUntil, setTestActiveUntil] = useState(0);
  const [lingerDest, setLingerDest] = useState<string | null>(null);
  const testTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lingerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasTravelingRef = useRef(false);
  const lastDestRef = useRef<string | null>(null);

  useEffect(() => {
    document.body.classList.add('overlay-body');
    if (!window.mfdApi) return;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const off = window.mfdApi.onState((state: AppState) => {
      setAppState(state);
      setVignette(state.settings.overlayVignette);
      setEnabled(state.settings.overlayEnabled);
      const td = state.snapshot.estimates.touchdownSec;
      setTouchdownSec(
        state.settings.overlayEnabled
          && state.snapshot.inShip === true
          && state.snapshot.ship.gearDown !== true
          && td !== null && td > 0 && td < 20
          ? td : null,
      );
      // Ctrl+Shift+T test alert: hold the gate open for the banner
      // duration even when Star Citizen is not focused.
      if (state.newAlerts.some((a) => a.id.startsWith('test-'))) {
        const durationMs = Math.max(2, state.settings.overlaySeconds) * 1000;
        setTestActiveUntil(Date.now() + durationMs);
        if (testTimerRef.current) clearTimeout(testTimerRef.current);
        testTimerRef.current = setTimeout(() => setTestActiveUntil(0), durationMs);
      }
      // QT destination linger: remember last non-empty destination
      // while traveling; on leaving traveling keep only the
      // destination name for 5000 ms (ETA hides immediately).
      const qt = state.snapshot.ship.quantumTravel;
      if (qt?.state === 'traveling') {
        if (lingerTimerRef.current) clearTimeout(lingerTimerRef.current);
        lingerTimerRef.current = null;
        setLingerDest(null);
        if (qt.destinationName?.trim()) {
          lastDestRef.current = qt.destinationName.trim();
        }
        wasTravelingRef.current = true;
      } else if (wasTravelingRef.current) {
        wasTravelingRef.current = false;
        if (lastDestRef.current !== null) {
          setLingerDest(lastDestRef.current);
          if (lingerTimerRef.current) clearTimeout(lingerTimerRef.current);
          lingerTimerRef.current = setTimeout(() => {
            lingerTimerRef.current = null;
            setLingerDest(null);
          }, 5000);
        }
        lastDestRef.current = null;
      }
      const critical = [...state.newAlerts].reverse().find((a) => a.level === 'CRITICAL');
      if (critical && state.settings.overlayEnabled) {
        setAlert(critical);
        setVisible(true);
        if (hideTimer) clearTimeout(hideTimer);
        hideTimer = setTimeout(
          () => setVisible(false),
          Math.max(2, state.settings.overlaySeconds) * 1000,
        );
      }
    });
    return () => {
      off();
      if (hideTimer) clearTimeout(hideTimer);
      if (testTimerRef.current) clearTimeout(testTimerRef.current);
      if (lingerTimerRef.current) clearTimeout(lingerTimerRef.current);
    };
  }, []);

  const snap = appState?.snapshot;
  const qt = snap?.ship.quantumTravel;
  const traveling = qt?.state === 'traveling';
  const isSimulator = snap?.source === 'simulator'
    || appState?.settings.simulatorScenario != null;
  const hasTestAlert = testActiveUntil > Date.now()
    || (appState?.newAlerts.some((a) => a.id.startsWith('test-')) ?? false);
  const gateOpen = shouldShowOverlay({
    isSimulator,
    hasTestAlert,
    gameForeground: appState?.gameForeground,
  });

  if (!gateOpen) {
    // Alt-Tabbed out of the live game: nothing visible, never disturb focus.
    return <div className="overlay-root" />;
  }

  const enabledNow = appState?.settings.overlayEnabled ?? enabled;
  const vignetteNow = appState?.settings.overlayVignette ?? vignette;
  const show = visible && enabledNow && alert !== null;
  const showTouchdown = !show && enabledNow && touchdownSec !== null;
  const destRaw = traveling ? qt?.destinationName : lingerDest;
  const destName = destRaw?.trim() ? shortenLocationName(destRaw) : null;
  const showQt = enabledNow && (traveling || destName !== null);
  return (
    <div className="overlay-root">
      <div className={`overlay-vignette ${show && vignetteNow ? 'show' : ''}`} />
      {showQt && (
        <div className="overlay-qt" role="status" aria-label="Quantum travel">
          {traveling && (
            <span className="overlay-qt-item overlay-qt-eta">
              <span className="overlay-qt-label">ETA</span>
              <b>{formatQtEta(qt?.etaSeconds ?? null)}</b>
            </span>
          )}
          {destName !== null && (
            <div className="overlay-qt-dest">{destName}</div>
          )}
        </div>
      )}
      {showTouchdown && (
        <div className="overlay-touchdown">TOUCHDOWN {Math.ceil(touchdownSec)}s</div>
      )}
      <div className={`overlay-banner ${show ? 'show' : ''}`}>
        <div className="banner-brand">WOLF MFD</div>
        <div className="banner-title crit-glow">{alert?.titleEn ?? ''}</div>
        <div className="banner-detail">
          {alert?.titleZh}{alert?.detail ? ` · ${alert.detail}` : ''}
        </div>
      </div>
    </div>
  );
}
