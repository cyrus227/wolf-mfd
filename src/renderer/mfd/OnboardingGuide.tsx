import React, { useEffect, useRef, useState } from 'react';

// TASK-010Q: skippable 4-step first-launch guide. The card is a compact
// dark-holo overlay; the active step's target element gets a glowing
// cyan outline (.onboarding-highlight) that is always cleaned up on
// step change, close, and unmount. Skip is prominent on every step.

export interface OnboardingStep {
  id: string;
  titleZh: string;
  descriptionZh: string;
  /** CSS selector of the element to highlight for this step. */
  target: string;
}

export const ONBOARDING_STEPS: OnboardingStep[] = [
  {
    id: 'telemetry',
    titleZh: 'Telemetry 連線',
    descriptionZh: '前往「設定 → 連線與日誌」完成 SC 5.0 Telemetry 連線精靈，'
      + '再看頂欄狀態燈確認已連線。',
    target: '[data-tour="tab-settings"]',
  },
  {
    id: 'voice',
    titleZh: '語音警報與自訂語音包',
    descriptionZh: '在「設定 → 語音警告」開關各項提醒、試播語音，'
      + '並把自訂音檔放入 custom-audio 資料夾覆寫預設語音。',
    target: '[data-tour="tab-settings"]',
  },
  {
    id: 'focus-mute',
    titleZh: '戰鬥專注與靜音',
    descriptionZh: '頂欄槍械圖示開啟戰鬥專注，只保留關鍵戰鬥警報；'
      + '喇叭圖示可一鍵靜音（Ctrl+Shift+M）。',
    target: '[data-tour="focus-mute"]',
  },
  {
    id: 'edit',
    titleZh: '編輯版面',
    descriptionZh: '點擊頂欄鎖頭圖示解鎖後，可拖曳、縮放、隱藏還原'
      + '與重設各分頁卡片與按鈕。',
    target: '[data-tour="edit-lock"]',
  },
];

export function OnboardingGuide({ onClose, initialStep = 0 }: {
  /** Called on Skip, Escape, and Done alike; caller persists onboardingDone. */
  onClose: () => void;
  initialStep?: number;
}) {
  const [step, setStep] = useState(() => Math.max(
    0, Math.min(ONBOARDING_STEPS.length - 1, initialStep),
  ));
  const current = ONBOARDING_STEPS[step];
  const isLast = step === ONBOARDING_STEPS.length - 1;

  // Highlight the active target; cleanup removes it on step change,
  // close, and unmount so no stale outline can survive the guide.
  useEffect(() => {
    const el = document.querySelector(current.target);
    el?.classList.add('onboarding-highlight');
    return () => { el?.classList.remove('onboarding-highlight'); };
  }, [current.target]);

  // Latest onClose via ref: the keydown listener registers once and
  // never re-binds on telemetry-tick re-renders.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="onboarding-overlay">
      <section className="onboarding-card" role="dialog" aria-modal="true"
        aria-label="使用引導">
        <div className="onboarding-head">
          <span className="onboarding-progress">
            {step + 1} / {ONBOARDING_STEPS.length}
          </span>
          <button type="button" className="btn onboarding-skip"
            onClick={onClose}>
            略過
          </button>
        </div>
        <div className="onboarding-dots" aria-hidden="true">
          {ONBOARDING_STEPS.map((s, i) => (
            <span key={s.id}
              className={`onboarding-dot${i === step ? ' active' : ''}`} />
          ))}
        </div>
        <h2 className="onboarding-title">{current.titleZh}</h2>
        <p className="onboarding-desc">{current.descriptionZh}</p>
        <div className="onboarding-actions">
          {step > 0 && (
            <button type="button" className="btn"
              onClick={() => setStep((v) => Math.max(0, v - 1))}>
              上一步
            </button>
          )}
          <span className="onboarding-actions-spacer" />
          {isLast ? (
            <button type="button" className="btn primary" onClick={onClose}>
              完成
            </button>
          ) : (
            <button type="button" className="btn primary"
              onClick={() => setStep(
                (v) => Math.min(ONBOARDING_STEPS.length - 1, v + 1),
              )}>
              下一步
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
