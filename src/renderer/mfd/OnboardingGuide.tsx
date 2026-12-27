import React, { useEffect, useRef, useState } from 'react';
import { I18nKey, UiLanguage, t } from '../../shared/i18n';

// TASK-010Q/S3: skippable 5-step first-launch guide into Settings. The card is a compact
// dark-holo overlay; the active step's target element gets a glowing
// cyan outline (.onboarding-highlight) that is always cleaned up on
// step change, close, and unmount. Skip is prominent on every step.

export interface OnboardingStep {
  id: string;
  titleZh: string;
  descriptionZh: string;
  /** CSS selector of the element to highlight for this step. */
  target: string;
  /** TASK-010S3: tab the guide navigates to for this step. */
  tab: 'settings' | 'auto';
  /** Settings panel to expand for this step (settings tab only). */
  panel?: 'connection' | 'voice' | 'window';
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'connection',
    titleZh: 'Telemetry 連線',
    descriptionZh: '在「連線與日誌」完成 SC 5.0 Telemetry 連線精靈，'
      + '再看頂欄狀態燈確認已連線。',
    target: '[data-tour="panel-connection"]',
    tab: 'settings',
    panel: 'connection',
  },
  {
    id: 'voice',
    titleZh: '語音警報與自訂語音包',
    descriptionZh: '在「語音警告」開關各項提醒、試播語音，'
      + '並把自訂音檔放入 custom-audio 資料夾覆寫預設語音。',
    target: '[data-tour="panel-voice"]',
    tab: 'settings',
    panel: 'voice',
  },
  {
    id: 'window',
    titleZh: '視窗與疊加層',
    descriptionZh: '在「視窗 / 疊加層 / 系統列」設定主螢幕關鍵警告疊加層、'
      + '系統列與快捷鍵。',
    target: '[data-tour="panel-window"]',
    tab: 'settings',
    panel: 'window',
  },
  {
    id: 'focus-mute',
    titleZh: '戰鬥專注與靜音',
    descriptionZh: '頂欄槍械圖示開啟戰鬥專注，只保留關鍵戰鬥警報；'
      + '喇叭圖示可一鍵靜音（Ctrl+Shift+M）。',
    target: '[data-tour="focus-mute"]',
    tab: 'auto',
  },
  {
    id: 'edit',
    titleZh: '編輯版面',
    descriptionZh: '點擊頂欄鎖頭圖示解鎖後，可拖曳、縮放、隱藏還原'
      + '與重設各分頁卡片與按鈕。',
    target: '[data-tour="edit-lock"]',
    tab: 'auto',
  },
];

const STEP_I18N_KEYS: Record<string, { title: I18nKey; desc: I18nKey }> = {
  connection: {
    title: 'onboarding.connectionTitle', desc: 'onboarding.connectionDesc',
  },
  voice: { title: 'onboarding.voiceTitle', desc: 'onboarding.voiceDesc' },
  window: { title: 'onboarding.windowTitle', desc: 'onboarding.windowDesc' },
  'focus-mute': {
    title: 'onboarding.focusMuteTitle', desc: 'onboarding.focusMuteDesc',
  },
  edit: { title: 'onboarding.editTitle', desc: 'onboarding.editDesc' },
};

export function OnboardingGuide({
  onClose, onFinish, onStepChange, initialStep = 0, lang = 'zh-TW',
}: {
  /** Called on Skip, Escape, and backdrop alike; caller persists onboardingDone. */
  onClose: () => void;
  /** TASK-021B (F8): final-step Done only; defaults to onClose. */
  onFinish?: () => void;
  /** UI language; defaults to zh-TW legacy copy. */
  lang?: UiLanguage;
  /** TASK-010S3: caller navigates tab/panel per step. */
  onStepChange?: (step: OnboardingStep) => void;
  initialStep?: number;
}) {
  const [step, setStep] = useState(() => Math.max(
    0, Math.min(ONBOARDING_STEPS.length - 1, initialStep),
  ));
  const current = ONBOARDING_STEPS[step];
  const isLast = step === ONBOARDING_STEPS.length - 1;

  // Highlight the active target; cleanup removes it on step change,
  // close, and unmount so no stale outline can survive the guide.
  const onStepChangeRef = useRef(onStepChange);
  onStepChangeRef.current = onStepChange;
  useEffect(() => {
    onStepChangeRef.current?.(current);
    // Target may mount after the tab/panel switch; retry next frame.
    let el = document.querySelector(current.target);
    let raf = 0;
    if (!el) {
      raf = requestAnimationFrame(() => {
        el = document.querySelector(current.target);
        el?.classList.add('onboarding-highlight');
        el?.scrollIntoView?.({ block: 'nearest' });
      });
    } else {
      el.classList.add('onboarding-highlight');
      el.scrollIntoView?.({ block: 'nearest' });
    }
    return () => {
      cancelAnimationFrame(raf);
      el?.classList.remove('onboarding-highlight');
    };
  }, [current]);

  // Latest onClose via ref: the keydown listener registers once and
  // never re-binds on telemetry-tick re-renders. Also trap Tab focus
  // inside the modal card and restore focus on close.
  const cardRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const prevFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    const focusables = () => Array.from(
      cardRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ) ?? [],
    );
    const initial = cardRef.current?.querySelector<HTMLElement>('.btn.primary')
      ?? focusables()[0];
    initial?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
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
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      prevFocused?.focus();
    };
  }, []);

  // TASK-010S4: the card is a sibling of the backdrop, not a child.
  // Inside the overlay (z-index:1000 stacking context) no card
  // z-index could escape the highlight (z-index:1001), so expanded
  // Settings panels covered the guide. As a sibling the card's
  // z-index:1002 genuinely renders above the highlight, while the
  // backdrop still dims/blocks the page below both.
  return (
    <>
      <div className="onboarding-overlay" aria-hidden="true" />
      <section ref={cardRef} className="onboarding-card" role="dialog" aria-modal="true"
        aria-label={t(lang, 'onboarding.ariaLabel')}>
        <div className="onboarding-head">
          <span className="onboarding-progress">
            {step + 1} / {ONBOARDING_STEPS.length}
          </span>
          <button type="button" className="btn onboarding-skip"
            onClick={onClose}>
            {t(lang, 'onboarding.skip')}
          </button>
        </div>
        <div className="onboarding-dots" aria-hidden="true">
          {ONBOARDING_STEPS.map((s, i) => (
            <span key={s.id}
              className={`onboarding-dot${i === step ? ' active' : ''}`} />
          ))}
        </div>
        <h2 className="onboarding-title">
          {t(lang, STEP_I18N_KEYS[current.id].title)}
        </h2>
        <p className="onboarding-desc">
          {t(lang, STEP_I18N_KEYS[current.id].desc)}
        </p>
        <div className="onboarding-actions">
          {step > 0 && (
            <button type="button" className="btn"
              onClick={() => setStep((v) => Math.max(0, v - 1))}>
              {t(lang, 'onboarding.back')}
            </button>
          )}
          <span className="onboarding-actions-spacer" />
          {isLast ? (
            <button type="button" className="btn primary"
              onClick={() => (onFinish ?? onClose)()}>
              {t(lang, 'onboarding.done')}
            </button>
          ) : (
            <button type="button" className="btn primary"
              onClick={() => setStep(
                (v) => Math.min(ONBOARDING_STEPS.length - 1, v + 1),
              )}>
              {t(lang, 'onboarding.next')}
            </button>
          )}
        </div>
      </section>
    </>
  );
}
