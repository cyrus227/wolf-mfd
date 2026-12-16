import React, { useEffect, useState } from 'react';
import { AlertEvent, AppState } from '../../shared/types';

// 主螢幕遊戲內關鍵警告疊加層：平常全透明，CRITICAL 時上方中央 Wolf MFD 橫幅 + 邊緣光暈。
// 視窗本身 click-through / focusable false（main/windows.ts），不搶焦點、不注入遊戲。

export function OverlayApp() {
  const [alert, setAlert] = useState<AlertEvent | null>(null);
  const [visible, setVisible] = useState(false);
  const [vignette, setVignette] = useState(true);
  const [enabled, setEnabled] = useState(true);
  const [touchdownSec, setTouchdownSec] = useState<number | null>(null);

  useEffect(() => {
    document.body.classList.add('overlay-body');
    if (!window.mfdApi) return;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const off = window.mfdApi.onState((state: AppState) => {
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
    };
  }, []);

  const show = visible && enabled && alert !== null;
  const showTouchdown = !show && enabled && touchdownSec !== null;
  return (
    <div className="overlay-root">
      <div className={`overlay-vignette ${show && vignette ? 'show' : ''}`} />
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
