import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('模擬器 UI 位置與顯示條件', () => {
  it('選擇框不在頂欄，移入設定頁', () => {
    const app = read('src/renderer/mfd/App.tsx');
    const settings = read('src/renderer/mfd/SettingsView.tsx');
    expect(app).not.toContain('SIMULATOR_SCENARIOS');
    expect(app).not.toContain('setSimulator');
    expect(settings).toContain('settings.simulator.title');
    expect(settings).toContain('SIMULATOR_SCENARIOS');
    expect(settings).toContain('setSimulator');
  });

  it('模擬事件按鈕僅模擬啟用時顯示', () => {
    const recorder = read('src/renderer/mfd/RecorderView.tsx');
    const guard = recorder.indexOf('state.settings.simulatorScenario !== null');
    const firstButton = recorder.indexOf("simulatorEvent('mission-complete')");
    expect(guard).toBeGreaterThan(-1);
    expect(firstButton).toBeGreaterThan(guard);
  });
});
