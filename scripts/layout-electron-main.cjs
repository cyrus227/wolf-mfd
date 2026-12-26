// Offscreen Electron main for the layout regression harness.
// Launched by scripts/layout-regression.mjs (npm run test:layout).
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');
const { Simulator } = require('../dist/shared/simulator.js');
const { defaultSettings } = require('../dist/shared/types.js');

const ROOT = path.resolve(__dirname, '..');
const HARD_TIMEOUT_MS = 60_000;
const CASE_SETTLE_TIMEOUT_MS = 5_000;

app.disableHardwareAcceleration();

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function innerSize(win) {
  return win.webContents.executeJavaScript(
    '({ width: window.innerWidth, height: window.innerHeight })',
  );
}

async function sizeViewport(win, viewport) {
  win.webContents.disableDeviceEmulation();
  win.setContentSize(viewport.width, viewport.height);
  await sleep(80);
  let size = await innerSize(win);
  if (size.width !== viewport.width || size.height !== viewport.height) {
    // OS clamped the window (small CI screen): emulate exact size.
    win.webContents.enableDeviceEmulation({
      screenPosition: 'desktop',
      screenSize: { width: viewport.width, height: viewport.height },
      viewSize: { width: viewport.width, height: viewport.height },
      scale: 1,
    });
    await sleep(80);
    size = await innerSize(win);
  }
  return size;
}

async function waitSettled(win, language, scenario) {
  const expectedLang = language === 'en' ? 'en' : 'zh-Hant';
  const expectedView = scenario.startsWith('ship_') ? '.ship-fit' : '.suit-fit';
  const deadline = Date.now() + CASE_SETTLE_TIMEOUT_MS;
  for (;;) {
    const probe = await win.webContents.executeJavaScript(`({
      lang: document.documentElement.lang,
      view: Boolean(document.querySelector(${JSON.stringify(expectedView)})),
    })`);
    if (probe.lang === expectedLang && probe.view) break;
    if (Date.now() > deadline) {
      throw new Error(
        `settle timeout: lang=${probe.lang} view=${expectedView} mounted=${probe.view}`,
      );
    }
    await sleep(50);
  }
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
  await sleep(150);
}

async function run() {
  const {
    buildLayoutMatrix,
    buildLayoutTestState,
    COLLECT_LAYOUT_METRICS_JS,
    evaluateLayoutMetrics,
  } = await import('./layout-metrics.mjs');

  const win = new BrowserWindow({
    show: false,
    width: 768,
    height: 1336,
    useContentSize: true,
    enableLargerThanScreen: true,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, 'layout-preload.cjs'),
    },
  });

  const ready = new Promise((resolve) => { ipcMain.once('layout:ready', resolve); });
  await win.loadFile(path.join(ROOT, 'dist', 'renderer', 'mfd.html'));
  await Promise.race([
    ready,
    sleep(CASE_SETTLE_TIMEOUT_MS).then(() => {
      throw new Error('renderer never called notifyReady()');
    }),
  ]);

  const cases = buildLayoutMatrix();
  let passed = 0;
  for (const { viewport, language, scenario } of cases) {
    const label = `${viewport.id} ${viewport.width}x${viewport.height} ${language} ${scenario}`;
    try {
      await sizeViewport(win, viewport);
      const state = buildLayoutTestState({
        Simulator, defaultSettings, scenario, language,
      });
      win.webContents.send('layout:state', state);
      await waitSettled(win, language, scenario);
      const metrics = await win.webContents.executeJavaScript(COLLECT_LAYOUT_METRICS_JS);
      const { ok, failures } = evaluateLayoutMetrics({
        viewport, scenario, language, metrics,
      });
      if (ok) {
        passed += 1;
        console.log(`PASS ${label}`);
      } else {
        console.log(`FAIL ${label}`);
        for (const failure of failures) console.log(`  - ${failure}`);
      }
    } catch (err) {
      console.log(`FAIL ${label}`);
      console.log(`  - ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`${passed}/${cases.length} passed`);
  return passed === cases.length ? 0 : 1;
}

const hardTimeout = setTimeout(() => {
  console.error(`layout regression hard timeout after ${HARD_TIMEOUT_MS}ms`);
  app.exit(1);
}, HARD_TIMEOUT_MS);

app.whenReady()
  .then(run)
  .then((code) => {
    clearTimeout(hardTimeout);
    app.exit(code);
  })
  .catch((err) => {
    clearTimeout(hardTimeout);
    console.error(err instanceof Error ? err.stack : String(err));
    app.exit(1);
  });
