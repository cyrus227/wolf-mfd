import { describe, expect, it } from 'vitest';
import pkg from '../package.json';
import { APP_TITLE, APP_VERSION } from '../src/shared/version';

describe('版號單一來源', () => {
  it('APP_VERSION 與 package.json 一致，標題含版號', () => {
    expect(APP_VERSION).toBe(pkg.version);
    expect(APP_TITLE).toContain(`v${pkg.version}`);
  });
});
