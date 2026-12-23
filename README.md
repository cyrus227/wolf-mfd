# Wolf MFD — Star Citizen Telemetry 輔助

## Disclaimer / 免責聲明

**English**

- **Unofficial Fan Project & Trademarks**: Wolf MFD is an unofficial,
  community-made companion tool. It is not affiliated with or endorsed by
  Cloud Imperium Games (CIG) or Roberts Space Industries (RSI).
  Star Citizen®, Roberts Space Industries®, and Cloud Imperium® are
  registered trademarks of Cloud Imperium Rights LLC.
- **Official SDK, Player-Initiated Controls & AS-IS**: Wolf MFD uses the
  official `cig-oss/starcitizen-sdk` (`sc-5.0.0`) Telemetry gRPC proto
  under the Star Citizen Developer Terms & Licence (bundled unmodified
  under `resources/proto/cig-sc-5.0.0/`, with its own `LICENSE` and
  `NOTICE.md`). It performs no memory injection, no process scraping,
  and no automation or macros; any control is player-initiated only.
  Wolf MFD is provided "AS IS" under the MIT License (see `LICENSE`),
  without warranty of any kind.
- **Local-First Privacy**: All telemetry, logs, settings, and custom
  voice packs remain 100% local on the user's machine. Zero telemetry
  or analytics are sent externally.

**繁體中文**

- **非官方粉絲專案與商標**：Wolf MFD 為非官方的社群自製輔助工具，與
  Cloud Imperium Games（CIG）及 Roberts Space Industries（RSI）無關，
  亦未獲其背書。Star Citizen®、Roberts Space Industries® 與
  Cloud Imperium® 為 Cloud Imperium Rights LLC 的註冊商標。
- **官方 SDK、玩家主動控制與現狀提供**：Wolf MFD 依 Star Citizen
  Developer Terms & Licence 使用官方 `cig-oss/starcitizen-sdk`
  （`sc-5.0.0`）Telemetry gRPC proto（未修改內建於
  `resources/proto/cig-sc-5.0.0/`，附其 `LICENSE` 與 `NOTICE.md`）。
  本程式不注入記憶體、不 scraping 程序、不含自動化或巨集；任何控制
  皆僅限玩家主動觸發。本程式依 MIT License 以「現狀」（AS IS）提供，
  不附任何保證。
- **本機優先隱私**：所有遙測、紀錄、設定與自訂語音包皆 100% 只保留在
  使用者本機，不外送任何遙測或分析資料。

專為 Star Citizen 設計的桌面輔助程式，暗色全息（Dark Holo）風格。
第二螢幕 Ship MFD / Suit HUD、飛行與 aUEC 紀錄、離線語音警告、主螢幕關鍵警報疊加層。
介面以繁體中文為主，技術術語保留英文。開發／接手說明見根目錄 `AGENTS.md`。

## 安全與範圍

- **玩家主動控制**：控制功能僅經官方 Telemetry `TriggerGameAction`、在遊戲內 Telemetry Actions opt-in 與設定開關皆啟用時，由玩家逐次主動觸發（危險動作需長按確認）；不含自動化、巨集、序列或自動觸發，設定頁可隨時關閉回到唯讀顯示。
- 不注入遊戲記憶體、不 scraping、不讀取遊戲程序。
- **內建官方 SDK proto**：`resources/proto/cig-sc-5.0.0/` 為官方 `cig-oss/starcitizen-sdk`（`sc-5.0.0`）未修改的 Telemetry proto，附其 `LICENSE` 與 `NOTICE.md`；連不上或 service 不符時會明確顯示錯誤並降級為 Simulator，**不會假裝連線**。
- 不使用未授權的 TTS endpoint 產生語音（見下方語音說明）。
- Telemetry 欄位與啟用方式隨遊戲版本變動，可能隨時失效；缺欄位顯示 `--` / `N/A`，不編造資料。
- live 資料沒有 pitch/roll，本程式**不宣稱真實人工地平線**；盲降輔助使用航向帶、雷達高度、垂直速度、下降趨勢與 GPWS。Simulator 的姿態示意會標示 `SIM ONLY`。
- 護盾方向未確認，僅標示 A–D；電力僅顯示子系統開關，不假裝 pips。缺欄位顯示 `--` / `N/A`。

## 功能

- **Ship MFD**：航向帶（heading tape）、雷達高度、垂直速度、GPWS（PULL UP / TERRAIN / SINK RATE）、護盾面 A–D、船體、H2/QT/Boost、子系統狀態、座艙狀態（起落架/VTOL/Master Mode/QT）、aUEC 餘額。（駕駛員生理只在 Suit HUD 顯示，v0.1.18 起 Ship MFD 不再顯示。）
- **即時估算列（v0.1.17）**：燃料續航（H2 消耗率回歸）、護盾回復 ETA（最弱面）、受損速率（船體 %/min）、觸地倒數 + 煞車餘裕。煞車模型以全艦船減速資料集（FleetYards 公開 API，patch 以 SCMDB 版本清單為準）計算，70% 安全係數；餘裕 ≤15 秒 CAUTION「Braking margin low」、≤5 秒 CRITICAL「Brake now」。船型自動偵測（Telemetry/Game.log）+ 設定頁手動覆寫；資料集可自我更新（設定頁填遠端 JSON URL，留空只提示新 patch）。估算非保證，貨物質量會影響實際減速。
- **Suit HUD**：血量、心率、體溫、氧氣、水分、食物；滑動視窗線性回歸估算剩餘安全時間（補給回升自動重置）；環境重力/大氣壓/氣溫/輻射。
- **AUTO 分頁**：依 `inShip` 自動切換 Ship MFD / Suit HUD。
- **飛行與活動紀錄器**：航段時長、極速、最大 G、警告次數、aUEC 起訖餘額/淨收支、每小時收益（自 session 開始每滿 1 小時結算一次，未滿顯示 `--`，不即時跳動；Recorder 有每小時結算歷史）、單筆收支明細（標籤可編輯；Game.log 任務完成/獎勵通知自動關聯任務名，解析不到標「未分類」）、Run Timer（單趟計時/淨收支，時薪結束結算）、Game.log 事件（任務接取/完成/失敗/獎勵、擊殺/軟死/區域/載具進出，保守 regex）、每 30 秒 auto-flush（atomic write）、啟動恢復未結束 session、JSON/CSV 匯出（含標籤/任務/每小時結算）。
- **語音警告**：逐條 cue 開關 + 試聽、主音量、chime 提示音、Web Audio 帶通駕駛艙濾波、優先級佇列（CRITICAL 中斷一般播報）、戰鬥專注模式過濾。優先播放使用者自訂音檔，否則可選系統 `speechSynthesis` fallback（可關）。執行期離線、零 AI API 費用。
- **主螢幕疊加層**：平常全透明；CRITICAL 警報時上方中央 Wolf MFD 警示橫幅 + 微弱邊緣光暈，點擊穿透、不搶焦點、自動淡出。
- **系統列與快捷鍵**：系統列常駐（顯示/隱藏 MFD、戰鬥專注、靜音、結束）、關閉縮至系統列、Telemetry 連線自動喚醒、`Ctrl+Shift+M` 靜音、`Ctrl+Shift+F` 戰鬥專注、`Ctrl+Shift+T` 測試疊加層。
- **Simulator 模式**：5 種情境（飛船巡航 / GPWS 近地危險 / 飛船戰鬥 / 徒步巡邏 / 徒步環境危害）+ 模擬 aUEC/擊殺/軟死事件，未開遊戲也能完整驗收。
- **玩法時薪（v0.1.45）**：合約依名稱關鍵字自動分類為貨運/打撈/採礦/賞金/調查/其他，彙總完成次數、收入（含未標記平攤）與實測時薪（無接取→完成耗時依據時顯示 `--`，不編造）；橋接提供全部/近 30 天/近 7 天三窗明細供 web 排行、改分類與排除重算，MFD 網站分頁只顯示最高玩法時薪一行。
- **收入卡（v0.1.48）**：網站分頁頂部顯示預估收入、最高實測時薪與最高玩法時薪（無資料顯示 `--`）。預估收入依序以最近完整小時結算 × 1 小時、網站回傳預估、最高玩法/實測時薪 × 1 小時（上限參考）推估，並標示依據，不編造。橋接連線成功（最近成功請求/網站回傳）後橋接面板自動摺疊、保留「展開設定」入口；未連線時展開；手動展開後不會被網站輪詢立即收起，連線狀態變化時才再自動摺疊。
- **Updater**：啟動檢查主 repo GitHub Releases 的 `manifest.json` 新版，頂欄與設定頁顯示。原始碼版下載完整 zip、SHA-256 校驗、路徑穿越防護、備份上一版至 `userData/update-backup`、覆寫專案（保留 `node_modules`、設定與紀錄）、刪 manifest 列明舊檔並重啟；設定頁可手動檢查與回復上一版。**遊戲未執行時自動更新**（`autoUpdateWhenIdle`，預設開，可於更新彈窗關閉）：檢查到新版且 Star Citizen 未執行、相依未變更時自動下載、套用並重啟；遊戲執行中只提示。相依變更時須先勾選確認，才執行 `npm install`（含 install scripts）；未確認不下載不覆寫。打包版（portable `.exe`）不支援原始碼更新，請至 GitHub Releases 下載新版 portable `.exe`。重啟 helper 等舊程序樹完全退出後才重開，診斷 log 寫入 `userData/update-restart.log`（遮個人路徑）；自動重啟失敗時不關閉、設定頁明示手動重開。
- **黑盒子（v0.1.45）**：實機 Telemetry 樣本以 4Hz 環形緩衝保留最近 5 分鐘；死亡、載具摧毀或 CRITICAL 警報觸發後續收 60 秒，寫入 `userData/blackbox/<id>.json`（原子寫入、上限 50 筆刪最舊、同類 CRITICAL 冷卻 120 秒防連發洗版）。模擬資料絕不入黑盒子；MFD 網站分頁顯示最新一筆，完整回放明細由 web 經橋接讀取。

## Windows 安裝與啟動

前置：安裝 Node.js LTS（含 npm）。可用 Windows 內建 winget：

```powershell
winget install OpenJS.NodeJS.LTS
```

解壓縮本專案後，在專案資料夾執行：

```powershell
npm install
啟動：雙擊專案根目錄 `Start Wolf MFD.bat`（免 PowerShell；缺 Node／相依套件會停住顯示錯誤）。
npm run dev
```

若 npm 顯示 `install-scripts ... not yet covered by allowScripts`，先逐一核准並重建：

```powershell
npm install-scripts approve electron
npm install-scripts approve esbuild
npm install-scripts approve protobufjs
npm install-scripts approve electron-winstaller
npm rebuild electron esbuild protobufjs electron-winstaller
```

若 `Test-Path .\node_modules\electron\dist\electron.exe` 仍為 `False`（Electron 已下載但解壓不完整），手動解壓快取：

```powershell
$zip = Get-ChildItem "$env:LOCALAPPDATA\electron\Cache" -Recurse -Filter 'electron-v*-win32-x64.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
Remove-Item -Recurse -Force .\node_modules\electron\dist -ErrorAction SilentlyContinue
Expand-Archive -LiteralPath $zip -DestinationPath .\node_modules\electron\dist -Force
Set-Content -LiteralPath .\node_modules\electron\path.txt -Value 'electron.exe' -NoNewline
Test-Path .\node_modules\electron\dist\electron.exe
```

`npm run dev` 會建置 main/preload、啟動 Vite dev server 並開啟 Electron，不需先打包 `.exe`。
副螢幕 MFD 會自動定位到非主螢幕（單螢幕則開在主螢幕）。

其他指令：

```powershell
npm test          # Vitest 單元測試
npm run typecheck # TypeScript 型別檢查
npm run build     # 建置 main/preload/renderer（dist/）
npm run package   # electron-builder 可攜版 .exe（僅手動執行時打包，不會自動執行）
```

## Simulator 驗收步驟

1. `npm run dev` 啟動，確認副螢幕視窗為 Dark Holo 風格，頂部顯示「SIMULATOR」。
2. 頂部模擬器選單切換「GPWS 近地危險」：下降中先聽到 Braking margin low、再 Brake now 與 PULL UP 語音（或 chime）、主螢幕上方出現警示橫幅與邊緣光暈，且滑鼠可穿透點擊背景視窗；估算列觸地倒數與煞車餘裕同步變化。
3. 切換「飛船戰鬥」：護盾下降觸發護盾警報、飛彈鎖定 CRITICAL。
4. 切換「徒步巡邏」/「徒步環境危害」：AUTO 分頁自動切到 Suit HUD，氧氣剩餘分鐘估算隨消耗出現；危害情境觸發低氧/輻射/低溫警報。
5. 「飛行紀錄」分頁：先按「模擬任務完成」再按「任務獎金 +45,000」，確認收支明細自動標記任務名且標籤可改；每小時收益未滿 1 小時顯示 `--`（整點結算邏輯由單元測試以加速時間驗證）；開始 Run Timer 後再觸發獎金，結束計時確認單趟淨收支/時薪；匯出 JSON/CSV 確認檔案產出於 userData/exports。
6. 「設定」分頁：逐條語音開關與試聽、戰鬥專注、門檻調整、疊加層測試按鈕。

## 實機連線 Star Citizen

Telemetry 啟用方式依版本不同（可能變動）：

- **5.0**：在 `USER.cfg` 加入 `server.game.telemetry.enabled = 1`，並依遊戲內設定完成 Telemetry Actions opt-in（控制功能另需設定頁開關啟用）。
- **4.10 LIVE**：設定環境變數 `GRPC_CLIENT_SERVER_ENABLED=true` 後啟動遊戲，預設 port `2942`。
- **Region / Shard 顯示**：在 `USER.cfg` 另加 `server.game.telemetry.debug.displayinfo = 1` 後重啟遊戲，頂欄顯示 region 與 shard 名；無此 cvar 時改由 Game.log 解析，解析不到顯示 `Shard --`。

步驟（可用設定頁「Telemetry 連線精靈」逐步檢查）：

1. 依版本啟用 Telemetry；遊戲顯示模式設為 **Borderless（無邊框視窗）**，疊加層才能浮在遊戲畫面之上。精靈步驟 1 檢查環境變數，但只代表 Wolf MFD 的啟動環境，不等於遊戲程序的環境；請在啟動 RSI Launcher 前設定，或寫入 Windows 使用者環境變數後重開 Launcher 與遊戲。
2. 啟動遊戲到主選單，精靈步驟 2 偵測 gRPC host/port（預設 `127.0.0.1:2942`）是否可連通。
3. 本專案內建官方 SDK proto（`resources/proto/cig-sc-5.0.0/`），精靈步驟 3 驗證其存在與基本格式；不讀取遊戲程序。
4. 按精靈「重新連線並檢查」，步驟 4 顯示目前 gRPC 狀態/錯誤。設定 Game.log 路徑（留空會自動偵測常見 LIVE/PTU/EPTU 安裝路徑）。
5. 進遊戲登船/下船，觀察頂部來源是否顯示 gRPC 與 Hz、AUTO 是否自動切換、警報與疊加層是否正常。
6. 若連不上或欄位對不到：頂部與設定頁會顯示明確錯誤並降級 Simulator；缺欄位顯示 `--`，不會編造資料。

## 網站橋接（WolfSCTool 雙向共享）

MFD「網站」分頁只放連結按鈕（系統瀏覽器開啟 https://cyrus227.github.io/WolfSCTool/，不嵌入）＋橋接狀態/摘要小卡。

雙向共享資料需兩步：

1. Wolf MFD 「網站」分頁「網站橋接」開啟橋接（預設關）。開啟後僅在本機 `127.0.0.1:2943` 監聽，CORS 只允許該網站 origin，所有請求需 token（網站分頁可複製 API 位址/token、重生 token、換埠）。
2. 把專案根目錄 `wolfsc-bridge.js` 複製進網站 repo，於 `index.html` 以 `<script src="wolfsc-bridge.js"></script>` 載入。網站程式即可呼叫 `WolfScBridge.getState()` / `getSessions()` 讀取 shard/region、session、每小時收益、aUEC、合約事件/統計、玩法時薪三窗（`state.playstyleStats.windows.all/d30/d7`，含每窗合約明細 `category` 與 totals，供改分類/排除重算）、黑盒子摘要與飛行摘要，`WolfScBridge.getBlackBox()` / `getBlackBoxRecord(id)` 讀黑盒子清單與完整回放紀錄，並以 `WolfScBridge.pushSummary({...})` 回傳藍圖/追蹤物品摘要，MFD 網站分頁上方小卡即顯示。瀏覽器開啟網站後需先 `WolfScBridge.configure({ apiBase, token })` 一次（存 sessionStorage）。

端點：`GET /api/state`、`GET /api/sessions`、`GET /api/blackbox`、`GET /api/blackbox/<id>`、`POST /api/import`（皆需 `Authorization: Bearer <token>`）。模擬中玩法統計與黑盒子一律回空，不外送模擬資料。
回應不含 .proto 路徑、檔案路徑或個人資訊；不上傳任何資料到外部。網站未加入片段前，連結照常開啟、MFD 端 API 已就緒。

## 自訂語音包

把音檔放進設定頁顯示的自訂語音資料夾（`userData/custom-audio/`），命名為 `<cue>.mp3` 或 `<cue>.wav`（`.ogg` 亦可；同名多格式優先序 mp3 > wav > ogg，例 `pull_up.mp3`、`oxygen_low.wav`），即優先於系統語音播報。
可用合法離線 TTS（如 Piper、Windows SAPI）自行合成英文台詞；cue 清單見設定頁語音細項與根目錄 `VOICE_LIST.md`。

## 已知未驗證事項

- 官方 SDK proto 欄位在各遊戲版本的實際命中率（本程式以能力偵測 + 防禦性欄位映射處理，對不到的欄位顯示 `--`）。
- 護盾面方向對應（目前只標 A–D）。
- 5.0 欄位隨版本變動的差異。
- 疊加層在 Borderless 模式下的實際表現（不同顯示驅動/多螢幕配置可能不同）。
- Game.log 事件 regex 為保守比對，格式隨版本變動可能漏報。
- 玩法自動分類關鍵字命中率（真實合約名）與黑盒子實機觸發（死亡/摧毀/CRITICAL）、web 回放顯示尚未實機驗證。
- 本 MVP 已在 Windows 啟動 GUI 並顯示 Simulator Ship MFD；尚未在 Star Citizen 實機驗證。

## 專案結構

```
src/main/       Electron 主程序：視窗/系統列/快捷鍵、gRPC client、Game.log watcher、
                警報引擎、生理估算、紀錄器、設定持久化
src/preload/    安全 IPC 橋接（contextIsolation、nodeIntegration: false）
src/renderer/   React 雙入口：mfd（副螢幕）與 overlay（主螢幕疊加層）、語音引擎、Wolf MFD 樣式
src/shared/     共用型別、預設設定、Simulator
tests/          Vitest：vitalsEstimator / alertEngine / gameLog parser / session aUEC / gRPC 映射
resources/      系統列圖示、官方 SDK proto（附 LICENSE/NOTICE）與 custom-audio 說明（不含語音檔）
```
