/*
 * wolfsc-bridge.js — WolfSCTool 網站端整合片段
 *
 * 用途：讓 https://cyrus227.github.io/WolfSCTool/ 與本機 Wolf MFD 雙向共享資料。
 * 安裝：把本檔複製進網站 repo，在 index.html 以 <script src="wolfsc-bridge.js"></script>
 *       載入（在網站主程式之前或之後皆可）。之後網站程式可呼叫：
 *
 *   const state = await window.WolfScBridge.getState();      // shard/region、session、hourly、aUEC、合約事件、飛行摘要、玩法時薪、黑盒子摘要
 *   const sessions = await window.WolfScBridge.getSessions(); // 全部 session（淨化後）
 *   const blackbox = await window.WolfScBridge.getBlackBox();          // 黑盒子事件清單
 *   const record = await window.WolfScBridge.getBlackBoxRecord(id);    // 單筆黑盒子紀錄（samples + events）
 *   await window.WolfScBridge.pushSummary({                   // 回傳藍圖/追蹤物品摘要給 MFD 顯示
 *     blueprintsObtained, blueprintsTotal, trackedItems,
 *     contractsAccepted, contractsCompleted, contractsFailed,
 *     estimatedIncomeAuec, playtimeHours,
 *     blueprintNames: [...], trackedItemNames: [...],
 *   });
 *
 * 設定來源：
 *   本網站不嵌入 Wolf MFD，以一般瀏覽器開啟。使用者在 Wolf MFD 網站分頁開啟橋接後，
 *   於本頁呼叫一次 window.WolfScBridge.configure({ apiBase, token }) 完成設定
 *   （apiBase/token 在 Wolf MFD 網站分頁查看/複製）；configure 會發出
 *   wolfsc-bridge-ready 事件讓面板立即開始輪詢。設定只存 sessionStorage
 *   （關閉分頁即消失；localStorage 以 origin 共享，同 origin 其他 Pages 專案
 *   也讀得到 token，故不用）。
 *
 * 安全：API 只在本機 127.0.0.1、CORS 只允許本網站 origin、需 token。
 *       本片段不把資料送到任何外部伺服器。
 */
(function () {
  'use strict';
  var STORAGE_KEY = 'wolfMfdBridge';
  var config = null;

  function loadStored() {
    try {
      // 清除舊版 localStorage 殘留 token（同 origin 共享，不安全）。
      window.localStorage.removeItem(STORAGE_KEY);
      var raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (raw) config = JSON.parse(raw);
    } catch (e) { /* storage 不可用時忽略 */ }
  }
  function clearConfig() {
    config = null;
    try { window.sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* 忽略 */ }
    window.dispatchEvent(new CustomEvent('wolfsc-bridge-cleared'));
  }
  loadStored();

  function requireConfig() {
    if (!config || !config.apiBase || !config.token) {
      throw new Error('WolfScBridge 未設定：請在 Wolf MFD 網站分頁開啟橋接，並於本頁 configure({ apiBase, token }) 一次。');
    }
    return config;
  }

  function apiFetch(path, options) {
    var cfg;
    try { cfg = requireConfig(); } catch (e) { return Promise.reject(e); }
    var opts = options || {};
    opts.headers = Object.assign(
      { Authorization: 'Bearer ' + cfg.token },
      opts.body ? { 'Content-Type': 'application/json' } : {},
      opts.headers || {}
    );
    return fetch(cfg.apiBase + path, opts).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'bad json' }; })
        .then(function (data) {
          if (!res.ok || data.ok === false) {
            throw new Error('Wolf MFD bridge ' + res.status + ': ' + (data.error || 'request failed'));
          }
          return data;
        });
    });
  }

  window.WolfScBridge = {
    configure: function (cfg) {
      if (!cfg || !cfg.apiBase || !cfg.token) throw new Error('configure 需要 { apiBase, token }');
      config = { apiBase: String(cfg.apiBase).replace(/\/+$/, ''), token: String(cfg.token) };
      try { window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(config)); } catch (e) { /* 忽略 */ }
      window.dispatchEvent(new CustomEvent('wolfsc-bridge-ready', { detail: { apiBase: config.apiBase } }));
      return config.apiBase;
    },
    isConfigured: function () { return !!(config && config.apiBase && config.token); },
    health: function () { return apiFetch('/api/health'); },
    getState: function () { return apiFetch('/api/state').then(function (d) { return d.state; }); },
    getSessions: function () { return apiFetch('/api/sessions').then(function (d) { return d.sessions; }); },
    getBlackBox: function () { return apiFetch('/api/blackbox').then(function (d) { return d.blackbox; }); },
    getBlackBoxRecord: function (id) {
      return apiFetch('/api/blackbox/' + encodeURIComponent(String(id))).then(function (d) { return d.record; });
    },
    pushSummary: function (summary) {
      // 不做 postMessage fallback：目標 origin 無法驗證時摘要可能送給任意 parent。
      return apiFetch('/api/import', { method: 'POST', body: JSON.stringify(summary || {}) });
    },
    clear: function () { clearConfig(); },
  };
})();
