/*
 * wolfsc-bridge.js — WolfSCTool 網站端整合片段
 *
 * 用途：讓 https://cyrus227.github.io/WolfSCTool/ 與本機 Wolf MFD 雙向共享資料。
 * 安裝：把本檔複製進網站 repo，在 index.html 以 <script src="wolfsc-bridge.js"></script>
 *       載入（在網站主程式之前或之後皆可）。之後網站程式可呼叫：
 *
 *   const state = await window.WolfScBridge.getState();      // shard/region、session、hourly、aUEC、合約事件、飛行摘要
 *   const sessions = await window.WolfScBridge.getSessions(); // 全部 session（淨化後）
 *   await window.WolfScBridge.pushSummary({                   // 回傳藍圖/追蹤物品摘要給 MFD 顯示
 *     blueprintsObtained, blueprintsTotal, trackedItems,
 *     contractsAccepted, contractsCompleted, contractsFailed,
 *     estimatedIncomeAuec, playtimeHours,
 *     blueprintNames: [...], trackedItemNames: [...],
 *   });
 *
 * 設定來源（優先序）：
 *   1. Wolf MFD「網站」分頁嵌入時自動注入 window.__WOLF_MFD_BRIDGE__（apiBase + token）。
 *   2. 手動：window.WolfScBridge.configure({ apiBase, token })，只存 sessionStorage
 *      （關閉分頁即消失；localStorage 以 origin 共享，同 origin 其他 Pages 專案
 *      也讀得到 token，故不用）。apiBase/token 在 Wolf MFD 設定頁查看/複製。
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
  function applyInjected(cfg) {
    if (cfg && cfg.apiBase && cfg.token) {
      var next = { apiBase: String(cfg.apiBase).replace(/\/+$/, ''), token: String(cfg.token) };
      var changed = !config || config.apiBase !== next.apiBase || config.token !== next.token;
      config = next;
      if (changed) {
        window.dispatchEvent(new CustomEvent('wolfsc-bridge-ready', { detail: { apiBase: config.apiBase } }));
      }
    } else if (cfg === null) {
      // MFD 橋接關閉/token 重生：清除舊 config，面板停輪詢。
      if (config) clearConfig();
    }
  }

  loadStored();
  if (window.__WOLF_MFD_BRIDGE__) applyInjected(window.__WOLF_MFD_BRIDGE__);
  window.addEventListener('wolf-mfd-bridge', function (e) { applyInjected(e.detail); });

  function requireConfig() {
    if (!config || !config.apiBase || !config.token) {
      throw new Error('WolfScBridge 未設定：請在 Wolf MFD 設定頁開啟橋接，並 configure({ apiBase, token })，或由 MFD 網站分頁開啟本頁。');
    }
    return config;
  }

  function apiFetch(path, options) {
    var cfg = requireConfig();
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
      return config.apiBase;
    },
    isConfigured: function () { return !!(config && config.apiBase && config.token); },
    health: function () { return apiFetch('/api/health'); },
    getState: function () { return apiFetch('/api/state').then(function (d) { return d.state; }); },
    getSessions: function () { return apiFetch('/api/sessions').then(function (d) { return d.sessions; }); },
    pushSummary: function (summary) {
      // 不做 postMessage fallback：目標 origin 無法驗證時摘要可能送給任意 parent。
      return apiFetch('/api/import', { method: 'POST', body: JSON.stringify(summary || {}) });
    },
    clear: function () { clearConfig(); },
  };
})();
