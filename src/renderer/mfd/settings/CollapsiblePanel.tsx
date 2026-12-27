import React from 'react';
import { ChevronDown } from 'lucide-react';

// 可摺疊設定面板：section 維持 exact className="panel"（settingsView 測試計數），
// 標題列為全寬 button（aria-expanded），內容僅展開時渲染。
export interface PanelControl {
  open: boolean;
  onToggle: () => void;
  /** TASK-021B (F7): compact status badge in the panel header. */
  summary?: string;
  summaryTone?: 'ok' | 'warn' | 'muted';
}

export function CollapsiblePanel({ title, open, onToggle, summary, summaryTone, dataTour, children }: PanelControl & {
  title: string;
  /** TASK-010S3: onboarding highlight target. */
  dataTour?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="panel" data-tour={dataTour}>
      <button type="button" className="panel-toggle" aria-expanded={open} onClick={onToggle}>
        <h2>{title}</h2>
        {summary && <span className={`panel-summary${summaryTone ? ` tone-${summaryTone}` : ''}`}>{summary}</span>}
        <ChevronDown size={16} aria-hidden="true"
          className={`panel-chevron${open ? ' open' : ''}`} />
      </button>
      {open && children}
    </section>
  );
}
