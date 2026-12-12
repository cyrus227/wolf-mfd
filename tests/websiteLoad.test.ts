import { describe, expect, it } from 'vitest';
import { WebsiteLoadTracker, normalizeWebsiteBounds } from '../src/shared/websiteLoad';

describe('normalizeWebsiteBounds（CSS px -> DIP，zoom 校正）', () => {
  const content = { width: 768, height: 1336 };

  it('zoom=1 時原樣（DIP 已吸收 devicePixelRatio，不乘 DPR）', () => {
    expect(normalizeWebsiteBounds(
      { x: 10, y: 200, width: 700, height: 900, visible: true }, content, 1,
    )).toEqual({ x: 10, y: 200, width: 700, height: 900, visible: true });
  });

  it('zoom=1.25 時乘 zoomFactor 並夾限於 content 區', () => {
    expect(normalizeWebsiteBounds(
      { x: 100, y: 100, width: 700, height: 1200, visible: true }, content, 1.25,
    )).toEqual({ x: 125, y: 125, width: 643, height: 1211, visible: true });
  });

  it('負值/NaN/異常 zoom 安全降級', () => {
    expect(normalizeWebsiteBounds(
      { x: -5, y: Number.NaN, width: -1, height: 100, visible: false }, content, Number.NaN,
    )).toEqual({ x: 0, y: 0, width: 0, height: 100, visible: false });
  });
});

describe('WebsiteLoadTracker（失敗自動重試一次）', () => {
  it('首次失敗 -> retrying 並要求重試；第二次失敗 -> error 不再重試', () => {
    const t = new WebsiteLoadTracker();
    expect(t.beginLoad(false, 1).state).toBe('loading');
    const first = t.markFailed(-105, 'ERR_NAME_NOT_RESOLVED', true, 2);
    expect(first?.retry).toBe(true);
    expect(first?.status.state).toBe('retrying');
    expect(t.beginLoad(false, 3).state).toBe('retrying');
    const second = t.markFailed(-105, 'ERR_NAME_NOT_RESOLVED', true, 4);
    expect(second?.retry).toBe(false);
    expect(second?.status.state).toBe('error');
    expect(second?.status.message).toContain('ERR_NAME_NOT_RESOLVED');
  });

  it('手動重新載入重置次數；載入成功狀態 loaded', () => {
    const t = new WebsiteLoadTracker();
    t.beginLoad(false, 1);
    t.markFailed(-2, 'ERR_FAILED', true, 2);
    t.beginLoad(false, 3);
    t.markFailed(-2, 'ERR_FAILED', true, 4);
    expect(t.current.state).toBe('error');
    expect(t.beginLoad(true, 5)).toMatchObject({ state: 'loading', attempts: 1 });
    expect(t.markLoaded(6).state).toBe('loaded');
  });

  it('子 frame 失敗與 ERR_ABORTED 不算失敗', () => {
    const t = new WebsiteLoadTracker();
    t.beginLoad(false, 1);
    expect(t.markFailed(-105, 'ERR_NAME_NOT_RESOLVED', false, 2)).toBeNull();
    expect(t.markFailed(-3, 'ERR_ABORTED', true, 3)).toBeNull();
    expect(t.current.state).toBe('loading');
  });
});

describe('整窗覆蓋防護與逾時', () => {
  it('bounds 幾乎覆蓋整窗時強制隱藏', () => {
    const r = normalizeWebsiteBounds(
      { x: 0, y: 0, width: 768, height: 1336, visible: true }, { width: 768, height: 1336 }, 1);
    expect(r.visible).toBe(false);
  });
  it('markTimeout 停在 error', () => {
    const t = new WebsiteLoadTracker();
    t.beginLoad(false, 1);
    expect(t.markTimeout(2).state).toBe('error');
    expect(t.current.message).toContain('逾時');
  });
});
