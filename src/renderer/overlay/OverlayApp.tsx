import React, { useEffect, useRef, useState } from 'react';
import { AlertEvent, AppState } from '../../shared/types';
import { formatQtEta, shouldShowOverlay } from '../../shared/qtFormat';
import {
  clampOverlayQtSettings, computeOverlayQtScale, isOverlayAlertVisible,
  pointerToOverlayQtPct,
} from '../../shared/overlayQt';
import { shortenLocationName } from '../../shared/location';
import { t, uiLangFromState } from '../../shared/i18n';

// 主螢幕遊戲內關鍵警告疊加層：平常全透明，CRITICAL 時上方中央 Wolf MFD 橫幅 + 邊緣光暈。
// 視窗本身 click-through / focusable false（main/windows.ts），不搶焦點、不注入遊戲。
// TASK-010R: live overlay only while StarCitizen.exe is foreground
// (Simulator / Ctrl+Shift+T test bypass). TASK-010S1: QT ETA above
// the destination name (2x) while traveling; the destination
// lingers 5 s after travel ends. TASK-010S5: ETA (boxed) and the
// destination (borderless outlined text, 5 s fade) share one
// draggable percentage anchor; session-only edit mode shows
// a draggable sample preview.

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
  const [viewportHeight, setViewportHeight] = useState(
    () => (typeof window !== 'undefined' ? window.innerHeight : 1080),
  );
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const testTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lingerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasTravelingRef = useRef(false);
  const lastDestRef = useRef<string | null>(null);
  const dragRef = useRef<{
    pointerId: number; grabOffsetX: number; grabOffsetY: number;
  } | null>(null);

  // Resolution scaling follows the overlay viewport (SSR-safe).
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setViewportHeight(window.innerHeight);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const editMode = appState?.overlayEditMode === true
    && (appState?.settings.overlayEnabled ?? enabled);
  // Leaving edit mode drops any uncommitted local drag position.
  useEffect(() => {
    if (!editMode) {
      dragRef.current = null;
      setDragging(false);
      setDragPos(null);
    }
  }, [editMode]);

  // Once persisted settings echo the dragged position, hand control
  // back to settings (so Settings sliders move the preview again).
  const settingsQtX = appState?.settings.overlayQtX;
  const settingsQtY = appState?.settings.overlayQtY;
  useEffect(() => {
    if (dragPos && !dragging
      && settingsQtX !== undefined && settingsQtY !== undefined
      && Math.abs(settingsQtX - dragPos.x) < 0.05
      && Math.abs(settingsQtY - dragPos.y) < 0.05) {
      setDragPos(null);
    }
  }, [dragPos, dragging, settingsQtX, settingsQtY]);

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
      // Overlay banner + vignette share this CRITICAL selection;
      // synthetic test-* alerts stay visible.
      const critical = [...state.newAlerts].reverse()
        .find((a) => isOverlayAlertVisible(a));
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
      dragRef.current = null;
    };
  }, []);

  const lang = uiLangFromState(appState ?? undefined);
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
    overlayEditMode: editMode,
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
  const showQt = enabledNow && (editMode || traveling || destName !== null);
  const lingering = !traveling && lingerDest !== null && !editMode;
  const qtSettings = clampOverlayQtSettings(appState?.settings);
  // Local drag position wins until the persisted settings echo back.
  const pos = dragPos ?? { x: qtSettings.overlayQtX, y: qtSettings.overlayQtY };
  const qtStyle = {
    left: `${pos.x}%`,
    top: `${pos.y}%`,
    '--overlay-qt-scale': computeOverlayQtScale(
      viewportHeight, qtSettings.overlayQtScale,
    ),
    '--overlay-qt-eta-opacity': qtSettings.overlayQtEtaOpacity,
  } as React.CSSProperties;
  const etaText = traveling ? formatQtEta(qt?.etaSeconds ?? null) : '01:23';
  const shownDest = destName ?? (editMode && !traveling ? 'Crusader' : null);

  const onQtPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editMode || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      // Anchor is the block top-center (translateX(-50%), origin top).
      grabOffsetX: e.clientX - (rect.left + rect.width / 2),
      grabOffsetY: e.clientY - rect.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    e.preventDefault();
  };
  const dragTo = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return null;
    return pointerToOverlayQtPct(
      e.clientX, e.clientY, window.innerWidth, window.innerHeight,
      drag.grabOffsetX, drag.grabOffsetY,
    );
  };
  const onQtPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const next = dragTo(e);
    if (next) setDragPos(next);
  };
  const onQtPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const next = dragTo(e);
    dragRef.current = null;
    setDragging(false);
    if (!next) return;
    setDragPos(next);
    void window.mfdApi?.updateSettings({
      overlayQtX: next.x, overlayQtY: next.y,
    });
  };
  const onQtPointerCancel = () => {
    dragRef.current = null;
    setDragging(false);
    setDragPos(null);
  };

  return (
    <div className="overlay-root">
      <div className={`overlay-vignette ${show && vignetteNow ? 'show' : ''}`} />
      {showQt && (
        <div
          className={`overlay-qt${editMode ? ' overlay-qt-editing' : ''}`
            + `${dragging ? ' overlay-qt-dragging' : ''}`}
          role="status" aria-label="Quantum travel" style={qtStyle}
          onPointerDown={onQtPointerDown}
          onPointerMove={onQtPointerMove}
          onPointerUp={onQtPointerUp}
          onPointerCancel={onQtPointerCancel}
        >
          <div className="overlay-qt-eta-slot">
            {(traveling || editMode) && (
              <span className="overlay-qt-item overlay-qt-eta">
                <span className="overlay-qt-label">ETA</span>
                <b>{etaText}</b>
              </span>
            )}
          </div>
          {shownDest !== null && (
            <div className={`overlay-qt-dest${lingering ? ' overlay-qt-dest-lingering' : ''}`}>
              {shownDest}
            </div>
          )}
          {editMode && (
            <button type="button" className="overlay-qt-done"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => void window.mfdApi?.setOverlayEditMode(false)}>
              {t(lang, 'overlay.done')}
            </button>
          )}
        </div>
      )}
      {showTouchdown && (
        <div className="overlay-touchdown" role="alert" aria-live="assertive">TOUCHDOWN {Math.ceil(touchdownSec)}s</div>
      )}
      <div className={`overlay-banner ${show ? 'show' : ''}`} role="alert" aria-live="assertive">
        <div className="banner-brand">WOLF MFD</div>
        <div className="banner-title crit-glow">{alert?.titleEn ?? ''}</div>
        <div className="banner-detail">
          {alert?.titleZh}{alert?.detail ? ` · ${alert.detail}` : ''}
        </div>
      </div>
    </div>
  );
}
