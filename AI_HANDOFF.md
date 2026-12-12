# AI_HANDOFF — Wolf MFD — Star Citizen

> 給接手此專案的其他 AI／開發者。先讀本檔與 `README.md`，再改程式。
> 每次交付新版時，必須同步更新本檔的「目前狀態」「已驗證」「未驗證／待辦」與「變更紀錄」。

最後更新：2026-12-13

## 專案目標

專為 Star Citizen 設計的 Windows 桌面輔助程式，暗色全息（Dark Holo）風格：

- 第二螢幕 Ship MFD／Suit HUD，AUTO 依 `inShip` 自動切換。
- 飛行與活動紀錄：航段、aUEC 淨收支與 `aUEC/hr`、Run Timer、事件時間軸、JSON／CSV 匯出、30 秒 auto-flush。
- 警報與語音：分級警報、GPWS、逐條語音開關、戰鬥專注模式、custom-audio 優先、系統語音 fallback。
- 主螢幕 overlay：平常透明，CRITICAL 時顯示 click-through 警示橫幅與邊緣光暈。
- Simulator 五情境，未開遊戲也能驗收。

介面與文件使用繁體中文（香港／台灣標準）；程式碼、識別符、CLI、路徑與技術術語保留英文。

## 目前狀態

- v0.1.36：視窗／系統列圖示改使用者 GitHub 頭像（`resources/icon.png` 460×460、`resources/tray.png` 64×64，`scripts/fetch-icon.mjs` 可重抓）；專案已推送 private repo `cyrus227/wolf-mfd`（snapshot 僅文字檔，binary icon 不入 repo，clone 後跑 fetch-icon）。

- 唯讀 MVP 已完成，版本標記 `v0.1.36`（`package.json` 與 `src/shared/version.ts` 同步，測試把關）。
- 技術棧：Electron 35、Vite、React 19、TypeScript、純 CSS（無 Tailwind）。
- 已在使用者 Windows 11 電腦啟動 GUI，Simulator Ship MFD 正常顯示（Cutlass Black SIM、護盾 A–D、GPWS CLEAR）。
- **實機 Telemetry 已連線（2026-12-13 01:17 HKT 截圖，19Hz）**：舊映射只對到 heart_rate／gravity／pressure，其餘生理欄位全 --；v0.1.23 依公開文件（7hills-link `docs/TELEMETRY.md`，2026-11 LIVE/PTU 實測）真實路徑重寫 `mapGrpcMessage`（actor.vitals {current,max}、vehicle.state.*、flight.instruments、power 子系統、annunciators、gear/vtol enum、FLT_MAX 哨兵、inShip 判斷），舊候選鍵名保留子樹 fallback，新增實機形狀 fixture 測試。**待實機複驗**：全部欄位是否對到、body_temperature 單位假設 °C（未驗證）、hunger/thirst 語意（假設 current/max 為飽足百分比）、護盾 faces 形狀、power 值形狀。
- 使用者本機專案位置：`C:\Users\<user>\.gemini\antigravity\scratch\wolf-telemetry-mfd`（舊 Downloads 路徑已不存在）。
- 使用者副螢幕為 **768×1336 直向**；Ship MFD／Suit HUD 必須一屏不捲動且填滿高度，飛行紀錄接受捲動、設定保留捲動。
- 使用者已安裝 Node.js；本機 `node_modules` 已完成安裝與 Electron 手動修復，**不要要求使用者刪除整個 `node_modules` 或覆蓋整個專案**，除非必要。交付修正時優先說明只需複製哪些檔案。

## 硬限制（不可違反）

1. **唯讀模式**：不啟用 `TriggerAction`／`TriggerGameAction` 雙向控制；Button Box 只顯示狀態。此為未文件化介面，有 ToS／帳號風險；啟用前必須先警告使用者並取得明確同意。
2. 不注入遊戲記憶體、不 scraping、不讀取遊戲程序、不做 client tampering。
3. **不要把 `sc_make_proto` 腳本或其產生的 `.proto` 打包進 Wolf MFD 散布**：腳本為 GPL-3.0（複製程式碼進專案會授權傳染），產生的 `.proto` 為從 `StarCitizen.exe` 擷取的 CIG schema（不散布）。使用者在本機自行執行腳本、`.proto` 只留在本機，於設定頁指定路徑、熱載入、能力偵測；缺 proto／連不上時明確降級 Simulator，不可假裝連線。已逐行檢查該腳本（371 行）：只找遊戲 exe 路徑並唯讀擷取內嵌 schema，無網路、無注入、無讀寫遊戲記憶體、免管理員權限；擷取行為理論上觸及逆向工程條款，CIG 未明文授權，帳號風險低但非零，啟用前已告知使用者。
4. 不使用未授權 TTS endpoint（例如未授權 Edge TTS endpoint）產生語音包。語音用 custom-audio（Piper／Windows SAPI 等合法離線合成）或系統 `speechSynthesis` fallback。
5. live Telemetry 無 pitch／roll，**不可宣稱真實人工地平線**。盲降輔助用航向帶、雷達高度、垂直速度、下降趨勢與 GPWS；Simulator 姿態必須標示 `SIM ONLY`。
6. 護盾方向未確認，只標 A–D，不可自行標前／後／左／右。電力只顯示子系統開關，不假裝 pips。缺欄位顯示 `--`／`N/A`，不可編造資料。
7. 涉及可能違反 ToS 或導致帳號處罰的動作，先停止、說明風險、提出合規替代方案。

## Telemetry 已知事實（未文件化 API，可能隨版本變動）

- 4.10 LIVE：環境變數 `GRPC_CLIENT_SERVER_ENABLED=true` 啟用，port `2942`；無 `TriggerGameAction`。
- 5.0 PTU：`USER.cfg` 加入 `server.game.telemetry.enabled = 1`；護盾、船體、Master Mode 屬 5.0 欄位；部分 PTU build 曾未啟動 Telemetry 服務。
- 已知欄位包含速度、油料、G 力、高度、雷達高度、垂直速度、航向；無 pitch／roll、無完整電力 pips。
- Overlay 需遊戲設為 Borderless。

## 架構與主要檔案

```text
src/main/index.ts                  State Hub、IPC、simulator/gRPC/Game.log 整合
src/main/windows.ts                副螢幕 MFD、overlay、tray、global shortcuts
src/main/settingsStore.ts          設定持久化（userData JSON）
src/main/telemetry/grpcClient.ts   外部 .proto 熱載入、能力偵測、退避重連、Hz、防禦性映射
src/main/telemetry/connectionWizard.ts 合規版連線精靈：環境變數/TCP/.proto 格式/gRPC 狀態唯讀檢查（不產生 .proto、不讀遊戲程序）
src/main/telemetry/gameLogWatcher.ts 增量 offset watcher、保守 regex 解析（任務接取/完成/失敗/獎勵）
src/main/engine/alertEngine.ts     門檻、debounce、cooldown、combat focus、GPWS、callouts
src/main/engine/vitalsEstimator.ts 滑動視窗線性回歸估算剩餘安全時間
src/main/engine/shipEstimator.ts   第一期估算：燃料續航/護盾 ETA/受損速率/觸地倒數/煞車模型
src/main/shipDataStore.ts          艦船資料集：內建保底+快取+SCMDB patch 檢查+遠端 JSON 更新
src/main/bridge.ts                 網站橋接 API：loopback HTTP、CORS 限網站 origin、token、白名單淨化
src/main/websiteView.ts            網站分頁 WebContentsView：僅網站 origin、外連開系統瀏覽器、橋接注入
src/renderer/mfd/WebsiteView.tsx   網站分頁 UI：橋接狀態/網站回傳摘要小卡 + 嵌入佔位區
wolfsc-bridge.js                   網站端整合片段（需使用者加入網站 repo 才完成雙向）
src/shared/shipData.ts             資料集型別/schema 驗證/patch 解析/船名比對
src/shared/shipData.json           內建艦船減速資料集（198 艘，patch 4.10.3）
scripts/build-ship-data.mjs        離線重建資料集（FleetYards 公開 API + SCMDB 版本清單）
src/main/recorder/sessionStore.ts  session、aUEC、每小時結算、任務關聯/標籤、Run Timer、auto-flush、JSON/CSV export
src/preload/index.ts               安全 IPC（contextIsolation、nodeIntegration false、sandbox）
src/shared/types.ts                共用型別與預設設定
src/shared/simulator.ts            Simulator 五情境與模擬事件
src/renderer/mfd/App.tsx           頂欄、分頁、Simulator 切換
src/renderer/mfd/ShipMfdView.tsx   Ship MFD
src/renderer/mfd/SuitHudView.tsx   Suit HUD
src/renderer/mfd/RecorderView.tsx  飛行紀錄與 Run Timer
src/renderer/mfd/SettingsView.tsx  語音／門檻／連線／overlay 設定
src/renderer/mfd/components.tsx    HeadingTape、Bar、SimAttitude 等元件
src/renderer/overlay/OverlayApp.tsx CRITICAL overlay
src/renderer/audio/wolfVoiceEngine.ts 語音佇列、chime、bandpass filter
src/renderer/styles/wolf.css       Dark Holo 視覺系統
scripts/dev.mjs                    dev 啟動（build main/preload + Vite + Electron）
tests/*.test.ts                    Vitest（12 檔、133 tests）
README.md                          使用者安裝、驗收、實機連線說明
AI_HANDOFF.md                      本檔
```

視覺規格：背景 `#070B12`、主色 `#38E8FF`、冷白 `#EBF7FF`、暖橘 `#FF9F1C`、危急紅 `#FF3B30`、clip-path chamfer、tabular-nums、scanlines。

## 指令

```powershell
npm install
npm run dev
npm test
npm run typecheck
npm run build
npm run package   # electron-builder portable .exe，僅使用者明確要求時才執行
```

交付前至少跑 `npm test` 與 `npm run build`，並如實報告結果；未跑的驗證不可宣稱通過。

## Windows 已知問題與解法（使用者實機遇到）

1. 檔案總管地址列輸入 `powershell` 會開啟「文件\PowerShell」資料夾，不是程式。改在專案資料夾空白處右鍵「在終端機中開啟」。
2. npm 封鎖 install scripts（`allowScripts`）：

```powershell
npm install-scripts approve electron
npm install-scripts approve esbuild
npm install-scripts approve protobufjs
npm install-scripts approve electron-winstaller
npm rebuild electron esbuild protobufjs electron-winstaller
```

3. Electron 已下載但解壓不完整（`dist` 只剩 `locales\fa.pak`，`electron.exe` 不存在，install.js exit 0）。手動解壓快取：

```powershell
$zip = Get-ChildItem "$env:LOCALAPPDATA\electron\Cache" -Recurse -Filter 'electron-v*-win32-x64.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
Remove-Item -Recurse -Force .\node_modules\electron\dist -ErrorAction SilentlyContinue
Expand-Archive -LiteralPath $zip -DestinationPath .\node_modules\electron\dist -Force
Set-Content -LiteralPath .\node_modules\electron\path.txt -Value 'electron.exe' -NoNewline
Test-Path .\node_modules\electron\dist\electron.exe
```

4. 不要建議 `npm audit fix --force`。
5. 若本地 `typescript` 缺失，舊版 `scripts/dev.mjs` 用 `npx tsc` 會誤下載錯誤的 `tsc@2.0.4`。v0.1.4 起只用本地 `node_modules/typescript/bin/tsc` 與 `node_modules/vite/bin/vite.js`，缺失時明確報錯。修復缺失套件用 `npm install --ignore-scripts`（避免 Electron postinstall 再次解壓失敗），再確認 `electron.exe` 仍存在。

## 已驗證

- 實機 v0.1.23（2026-12-13 截圖）：AUTO 坐上駕駛座自動切 Ship MFD、gear DOWN、子系統 ON/OFF、Boost 100%、船名 RSI_Constellation_Taurus_GS 已驗證；正常降落煞車警告誤報，v0.1.24 修復待實機複驗。

- v0.1.21 自主 QA：Simulator 五情境以程式驅動估算+警報引擎全驗證（巡航無危急、GPWS 煞車兩段依序觸發、戰鬥護盾警報+受損速率、徒步巡邏無危急、徒步危害氧氣/輻射警報），見 `tests/qaSimulator.test.ts`；靜態檢查無個人資訊、無舊品牌字樣（艦船資料集除外）、無 `.proto` 打包；768×1336 版面由使用者 v0.1.20 截圖確認一屏填滿。仍需使用者實機：Windows 語音實聽（雙聲、新 cue）、實機 Telemetry 連線、Game.log 命中率。

- `npm run typecheck` 通過。
- `npm test`：40/40 通過（vitalsEstimator、alertEngine、gameLog parser、session/aUEC+CSV/JSON、gRPC 映射、語音數字轉英文/英文 voice 選擇）。
- `npm run build` 通過（main/preload tsc + Vite 雙入口 mfd/overlay）。
- Linux 無頭 Electron smoke：可啟動，無 app JS 錯誤（未做 GUI 視覺驗收）。
- Windows GUI：已啟動，Simulator Ship MFD 顯示正常（使用者截圖確認）。
- Heading tape 修正已在 Windows 確認：數值 `144°`，中央刻度位於 `135°` 與 `150°` 之間，一致。
- Ship MFD 下半部已在 Windows 確認顯示：護盾 A–D、船體/H2/QT/Boost、子系統、座艙狀態（GEAR UP、VTOL OFF、SCM）、駕駛員生理與 aUEC 餘額。
- 窄視窗並排版面已在 Windows 確認：護盾與座艙面板並排，QT `NOT READY`、飛彈 `CLEAR` 正確顯示；整頁仍略需捲動。
- Simulator「GPWS 近地危險」已在 Windows 確認全部正常：PULL UP 語音、主螢幕 overlay 橫幅、click-through。
- v0.1.6 一屏版面已在 Windows 截圖確認不捲動，但使用者回報過度壓縮（Ship 只佔上方約 85%、Suit 約 45%，下方大量空白）；副螢幕確認為 768×1336 直向。
- v0.1.8 版面以 Electron 無頭量測 768×1336 與 768×900：Ship／Suit 內容填滿至距視窗底 12px／7px、整頁不捲動（content scrollHeight = clientHeight）、各面板 scrollHeight ≤ clientHeight、無內容溢出（SVG clip 內部圖形除外）。
- v0.1.9 完整版已在 Windows 啟動（專案位於 `C:\Users\<user>\.gemini\antigravity\scratch\wolf-telemetry-mfd`，舊 Downloads 專案已刪；新路徑需重跑 `npm install --ignore-scripts --include=dev` 並手動解壓 Electron 快取）。Ship MFD 與 Suit HUD 截圖確認填滿 768×1336 高度、不捲動、底部完整、字體易讀。
- overlay 白色橫條已在 Windows 確認消失（v0.1.7 修正有效）。使用者尚無自訂語音檔，v0.1.9 無語音（無英文 voice 時只播 chime），v0.1.10 改多層 fallback，之後放入自訂檔自動優先。
- v0.1.10 語音已在 Windows 確認出聲且全英文（含數字）。
- 使用者回報 v0.1.10 偶爾兩個不同聲音同時唸同一句（非每次）。判斷根因：utterance 已開始後 onerror/逾時仍 fallback SAPI 重唸、逾時只 resolve 不 cancel 留殘聲、試聽未經佇列與警報重疊。v0.1.11 已修正（見變更紀錄），待 Windows 確認不再雙聲。

- v0.1.19：`npm test` 111/111（新增 11）、`npm run typecheck`、`npm run build` 通過。新 cue 觸發邏輯（護盾曾低後回復近滿、燃料續航跨門檻邊緣觸發與遲滯重新武裝、首次觀測已低不播）與 custom-audio 副檔名解析（mp3/wav/ogg、優先序、key 路徑穿越拒絕）皆有單元測試。Windows 實聽新 cue 待使用者確認。
- v0.1.18：`npm test` 100/100（新增 9）、`npm run typecheck`、`npm run build` 通過。每小時結算以加速時間單元測試驗證（未滿 1 小時 null、整點結算、進行中維持上一完整小時值、多小時一次結算）；任務通知解析以公開格式範例測試（接取含/不含標題、完成、失敗、Awarded 獎勵、missionId 結束行）；任務關聯（完成後入帳、入帳先於通知回頭標記、手動標籤不覆寫）有測試。Windows 768×1336 移除 PILOT 後版面與 logo「W」待使用者確認。
- v0.1.17：`npm test` 91/91、`npm run typecheck`、`npm run build` 通過；資料集由公開 API 實際抓取（FleetYards 2 個請求 + SCMDB 版本清單），198 艘 flight-ready 艦船全有 retro 加速度，含 Cutlass Black（12.06 m/s²）、Corsair（24.35）、Ironclad（64.16）、RAFT（22.03）；Simulator GPWS 時序以模型計算確認煞車餘裕由 15.6s 降至負值，兩段警告皆會觸發。

## 煞車模型假設（v0.1.17）

- 資料來源：FleetYards 公開 API `https://api.fleetyards.net/v1/models`（mass、main/retro acceleration，thruster thrust ÷ mass）；patch 版號以 SCMDB `https://scmdb.net/data/versions.json` 最新 LIVE 為準（忽略 build 號；Game.log 版號不可靠、禁用）。抓取日期與來源寫入 `src/shared/shipData.json`。
- 涵蓋率：198/198 艘 flight-ready 艦船有 retro 加速度；**vertical（up）加速度來源未提供，`verticalAccelMps2` 全為 null（缺失標記，不編造）**。SPViewer 有 up/down 值但資料停在舊 patch，未採用。
- 有效減速度 = 資料集加速度 × 70% 安全係數（涵蓋貨物質量、資料誤差、反應延遲）。
- 無 vertical 資料時以 retro 加速度保守估算垂直減速（多數船 up 加速度高於 retro），且不再扣重力，避免雙重保守常駐誤報；MFD 標示「垂直減速以 retro 保守估算」。未來資料集若提供 vertical 值，模型自動改扣環境重力（gravityG × 9.80665）。
- 煞車餘裕秒數 =（雷達高度 − 全力煞車所需高度）÷ 目前下降率；所需高度 = 下降率² ÷（2 × 有效減速度）。僅下降率 < −5 m/s 且雷達高度 < 1500 m 時警告：≤15s CAUTION、≤5s CRITICAL。
- 船型未知/資料缺失：保守預設減速度 10 m/s²，MFD 標示。水平煞車距離以 retro 減速計算，顯示於觸地格副標。
- 資料自我更新：啟動/手動檢查 SCMDB 最新 LIVE patch；新於資料集且設定了遠端 JSON URL 時下載、驗證 schema、快取至 `userData/ship-data.json`；未設定 URL 只提示；失敗沿用舊版。

## 未驗證／待辦

- [ ] v0.1.11 雙聲修正 在 Windows 確認：同一句不再兩個聲音重疊（戰鬥/徒步情境連續警告、試聽與警報同時觸發）。
- [ ] Simulator「飛船戰鬥」「徒步巡邏」「徒步環境危害」與 AUTO 切換、氧氣剩餘估算。
- [ ] 飛行紀錄：aUEC 事件、Run Timer、JSON/CSV 匯出實際檔案。
- [ ] v0.1.22 連線精靈實機：遊戲啟用 Telemetry 後步驟 2 埠偵測通過、真實 `.proto` 步驟 3 通過並成功連線（步驟 1 僅代表 Wolf MFD 啟動環境）。
- [ ] Star Citizen 實機：自備 `.proto` 欄位／串流方法、Hz、上下船 AUTO 切換、Borderless overlay、Game.log regex 命中率。
- [ ] 護盾面 A–D 實際方向對應（需實機證據，不可猜）。
- [ ] 設定頁螢幕手動指定（目前啟動自動選副螢幕）。
- [ ] 使用者自行錄製自訂語音 52 檔（22 cue + 29 組合式數字片段 + `percent`，見根目錄 `VOICE_LIST.md`；`.mp3`／`.wav` 皆可，`.ogg` 亦可，同名優先序 mp3 > wav > ogg）放入 `userData/custom-audio/` 後，確認十位+個位拼接（如 thirty two percent）順序與自然度。
- [ ] `npm run package` portable .exe（設定已保留，未執行）。
- [ ] v0.1.17 在 Windows 確認：768×1336 估算列一屏不捲動、Simulator GPWS 兩段煞車警告語音/overlay、設定頁船型覆寫與資料集狀態。
- [ ] 實機驗證煞車模型：retro proxy 垂直估算是否過度保守（誤報頻率）、船型自動偵測（Telemetry shipName/Game.log）命中率。
- [ ] v0.1.18 在 Windows 確認：logo「W」、Ship MFD 無 PILOT 面板且 768×1336 一屏填滿、Recorder 收支標籤編輯與持久化。
- [ ] 實機驗證 Game.log 任務行命中率：完成/失敗通知確切措辭未在公開來源逐字確認（接取通知與 Awarded 獎勵有公開依據，見 `gameLogWatcher.ts` 檔頭註解與來源：https://gameglass.gg/games/star-citizen/data 、https://schm.naas.games/faq 、https://www.starstats.app/docs/log-coverage ）。若實機行格式不同，請使用者提供去識別化範例行再調整 regex。
- [ ] 第二期收益效率（每小時結算與任務關聯已先行落地）、第三期黑盒子回放（agreed spec，細節屆時再訪談）。

## 交付規則（使用者要求）

- 每次交付新版，**同時附上更新後的 `AI_HANDOFF.md`**（放在專案根目錄並隨 zip 交付，也可另附單檔），讓其他 AI 能接手。
- zip 排除 `node_modules`、`dist`、`.git`；保留 `package-lock.json`。
- **增量修正只交付 patch zip**：只含本次變更檔案（保留專案相對路徑）與更新後的 `AI_HANDOFF.md`，使用者直接解壓到專案根目錄覆寫即可；不要只給完整 zip 再要求使用者手動挑檔案。完整 zip 僅在首次交付或使用者要求時提供。
- 說明本次改了哪些檔案、跑過哪些驗證、哪些未驗證。
- 回覆繁體中文、極致精簡、直奔主題；客觀事實先查證並附來源，未知就說不知道。

## 變更紀錄

- 2026-12-12 v0.1.0：唯讀 MVP 完成（Simulator、Ship/Suit、警報/語音、紀錄器、Game.log、overlay、tray/快捷鍵、gRPC 外部 proto 骨架）。
- 2026-12-12 v0.1.1：修正 HeadingTape 置中錯誤（`translateX(calc(50% + ...))` 的百分比以 ticks 元素自身寬度計算，改為 CSS `left: 50%` + px 位移；改 `src/renderer/mfd/components.tsx`、`src/renderer/styles/wolf.css`）；README 補 Windows install-scripts 核准與 Electron 手動解壓步驟。
- 2026-12-12 v0.1.2：新增本 `AI_HANDOFF.md` 並隨 zip 交付；後續交付一律同步更新。
- 2026-12-12 v0.1.3：窄視窗（≤1100px）Ship MFD 改為飛行面板全寬、護盾與座艙面板並排並壓縮間距，減少捲動；QT 未就緒顯示 `NOT READY`、飛彈未鎖定顯示 `CLEAR`（改 `src/renderer/styles/wolf.css`、`src/renderer/mfd/ShipMfdView.tsx`）。待使用者 Windows 確認版面。
- 2026-12-12 v0.1.4：`scripts/dev.mjs` 不再用 `npx tsc`／`npx vite`，改用本地 TypeScript／Vite binary，缺失時提示 `npm install --ignore-scripts`，避免誤下載 `tsc@2.0.4`。
- 2026-12-12 v0.1.5：窄視窗再壓縮 topbar／panel／GPWS／SIM 姿態圖高度，減少捲動（只改 `src/renderer/styles/wolf.css`）。以 patch zip 交付。
- 2026-12-12 v0.1.6：Ship MFD（AUTO 飛船）與 Suit HUD（AUTO 徒步）改為一屏模式（頁面專屬 `content-fit`／`fit-mode`、viewport-height grid、compact density）；飛行紀錄 Recorder 使用者接受捲動、未改版面，Settings 未大改且保留捲動。GPWS 語音／overlay／click-through 已確認正常並移出待辦。以 patch zip 交付。
- 2026-12-12 v0.1.7：修正 overlay 無警報時可能顯示白色橫條（非設計、非 dev mode 專屬）：overlay 視窗 `backgroundColor: '#00000000'`、`show: false` + `ready-to-show` 後 `showInactive()`、`overlay.html` 內嵌透明背景、banner/vignette 非顯示時 `visibility: hidden`。以 patch zip 交付，待 Windows 確認。
- 2026-12-12 v0.1.8：版面改版（副螢幕 768×1336 直向）：Ship 飛行面板全寬約 53%、護盾/座艙並排約 47%，Suit 改單欄上下（生理約 60%、環境約 40%），grid rows 填滿高度、vh/clamp 放大字體與間距、面板內 space-between 分布；矮視窗（≤950px）壓縮斷點仍不溢出。Recorder/Settings 未改、保留捲動。語音修正：等 `voiceschanged` 載入後只選英文 voice（en-US/en-GB 女聲優先，可在設定頁下拉指定並試聽，存 `speechVoiceName`，舊設定相容），無英文 voice 時只播 chime 不用中文 voice 硬唸；數字一律轉英文單詞（76 → seventy-six percent，含負數/小數，新增單元測試）；pitch 0.85、rate 0.95。限制：系統 TTS 無法完全複製 Wolf MFD 艦船原聲，且 TTS 輸出無法經 Web Audio bandpass（濾波僅 chime/custom-audio）；最接近原聲需自訂錄音/custom-audio 或選系統英文女聲。以 patch zip 交付。
- 2026-12-12 v0.1.9：自訂語音數字拼接：custom cue 播完後，若 `alert.value !== null` 且非 `pull_up`，依序播放 `num_<clamp(round(value),0,100)>` 與 `percent` 片段（`percentFragmentKeys`，含單元測試）；片段缺失略過、不以 TTS 補數字；CRITICAL 中斷以 generation 防止舊播報續播片段。新增根目錄 `VOICE_LIST.md`：130 檔完整錄音清單（28 cue + 101 數字 + percent），使用者自行錄音。以 patch zip 交付。
- 2026-12-12 v0.1.10：語音多層 fallback，沒自訂檔也能出聲：自訂檔（cue+數字拼接）> speechSynthesis 英文 voice > 任一系統 voice（台詞全英文單詞）> main process Windows SAPI（`src/main/systemTts.ts`，PowerShell System.Speech，台詞經環境變數傳遞+淨化限長，CRITICAL 可中斷）。設定頁顯示目前語音來源。新增 fallback 選擇與台詞淨化單元測試。overlay 白條已確認消失並移出待辦。以 patch zip 交付。
- 2026-12-12 v0.1.11：修正語音偶爾雙聲重疊唸同一句。`speakText` 改全域 single-flight 序列化（`SerialQueue`，試聽與警報不重疊）；utterance 結果分類（`UtteranceOutcome`/`shouldFallbackToSapi`）：已 `onstart` 後 onerror/逾時絕不 SAPI 重唸，只有從未開始且明確失敗、cancel 後確認無 speaking/pending 才 fallback；逾時主動 cancel 不留殘聲（逾時依台詞長度估算）；CRITICAL 中斷後舊句不補唸（generation + watchdog 釋放佇列）；相同台詞 2 秒去重（`SpeechTextDeduper`，`pull_up`/試聽 bypass，不同台詞不誤殺）。新增 8 個單元測試，總計 62/62。以 patch zip 交付。
- 2026-12-12 v0.1.12：自訂語音數字改組合式拼接，減少語音包體積：只需 29 個數字片段（`num_0`–`num_19`、整十 `num_20`/`30`/.../`90`、`num_100`）+ `percent`，總計 58 檔（原 130 檔）。`percentFragmentKeys`：21–99 非整十播放十位+個位（如 32 → `num_30`+`num_2`+`percent`），其餘單一片段；舊完整數字包仍相容。`VOICE_LIST.md` 同步改為 58 檔規格，並要求整十片段以非句尾語調錄製、緊剪靜音。順修 `ensureVoices` 既有 typecheck 型別錯誤。測試 67/67、typecheck、build 通過。以 patch zip 交付。
- 2026-12-12 v0.1.13：依使用者要求，`VOICE_LIST.md` 移除兩行（聲音克隆限制說明與安裝位置說明）。只改文件，無程式變更。以 patch zip 交付。
- 2026-12-12 v0.1.14：移除與遊戲重複的語音 cue。查無 CIG 官方完整播報清單，依遊戲內已有明確音效／播報分類：`systems_online`、`missile_lock`、起落架收放、VTOL 開關、SCM/NAV 模式、量子就緒/啟動共 10 項（`GAME_DUPLICATED_CUES`）預設關閉，舊設定以 `cueDefaultsVersion` 遷移強制關閉一次，設定頁標示「遊戲已有音效，預設關」且可手動重開；`VOICE_LIST.md` 同步移除該 10 檔，總計 48 檔。保留護盾/船體/燃料（遊戲只有泛用警示音，本程式補唸百分比）、GPWS 與徒步生存（遊戲無此類語音 callout）。警報事件與 overlay 不受影響，只是不出聲。測試 70/70、typecheck、build 通過。以 patch zip 交付，待使用者實機確認分類（尤其護盾/燃料是否也想關）。
- 2026-12-12 v0.1.15：專案全面改名 **Wolf MFD**，移除所有舊品牌字樣（UI 標題、overlay 橫幅、tray、package productName、README、VOICE_LIST、Simulator 範例船名改 Cutlass Black）；語音引擎檔改名 `wolfVoiceEngine.ts`（`WolfVoiceEngine`）、樣式檔改名 `wolf.css`、SAPI 環境變數改 `WOLF_TTS_*`。套用 patch 後需手動刪除舊語音引擎與舊樣式檔（見交付訊息指令）。Telemetry 連線問候：`telemetry_connected` 台詞改「Welcome back. Telemetry connected.」，連線轉換時觸發（既有邏輯），戰鬥專注模式不抑制此問候；`VOICE_LIST.md` 同步。grep 舊品牌字樣 0 筆；測試 70/70、typecheck、build 通過。
- 2026-12-12 v0.1.16：移除個人資訊。連線問候改「Welcome back. Telemetry connected.」（不含使用者姓名），`VOICE_LIST.md` 同步；本檔本機路徑改 `<user>` 佔位。軟體與文件不應再含使用者姓名或本機帳號名。
- 2026-12-12 v0.1.17：第一期即時估算與煞車警告。Ship MFD 估算列四格（燃料續航/護盾回復 ETA/受損速率/觸地倒數+煞車餘裕）取代 SIM 姿態圖、移除 G 力顯示列；新增 cue `braking_margin_low`/`brake_now`（逐條開關，VOICE_LIST 48→50 檔）；全艦船減速資料集 198 艘（FleetYards 公開 API，patch 4.10.3 以 SCMDB 版本清單為準，vertical 值缺失標記 null、以 retro 保守估算）；船型自動偵測+手動覆寫、未知用保守預設 10 m/s² 並標示；資料集自我更新（SCMDB patch 觸發、遠端 JSON URL、schema 驗證、userData 快取、失敗沿用舊版）；Simulator 巡航護盾回復/GPWS 燃料消耗讓估算列有值，GPWS 情境觸發兩段煞車警告。新增測試 21 個，總計 91/91，typecheck、build 通過。以 patch zip 交付。
- 2026-12-12 v0.1.18：四項修正。(1) 每小時收益改整點結算：自 session 開始每滿 1 小時結算該小時淨收支（`computeHourlyEarnings`，依收支事件推算邊界餘額），未滿 1 小時顯示 `--`，進行中維持上一完整小時值不跳動；Recorder 新增每小時結算歷史，CSV 新增 hourly 段落；Run 時薪改結束結算、進行中不估算。(2) Game.log 任務關聯：保守多模式解析接取/完成/失敗/獎勵通知（`SHUDEvent_OnNotification` + `MissionId:`、`Awarded N aUEC`、`missionId [` 結束行），正收入自動標記最近完成任務（完成後 10 分鐘內入帳；入帳先於通知時回頭標記緊鄰/金額相符者），解析不到標「未分類」不編造；Recorder 收支明細標籤 inline 可編輯（IPC `recorder:updateEventLabel`，current/history 皆持久化，手動標籤不被自動關聯覆寫），JSON/CSV 匯出含 label/mission_name/mission_id/reward_auec。Simulator 新增「模擬任務完成」按鈕。(3) 左上角 logo「C」改「W」。(4) Ship MFD 移除駕駛員 PILOT 面板（血量/心率/氧氣/水分食物），座艙按鈕格填滿剩餘高度，aUEC 餘額保留；Suit HUD 與生理警報不受影響。測試 100/100、typecheck、build 通過。以 patch zip 交付。
- 2026-12-12 v0.1.19：(1) 硬限制明文寫入：不要把 `sc_make_proto` 腳本或其產生的 `.proto` 打包進 Wolf MFD 散布（GPL-3.0 授權傳染＋CIG schema），使用者本機自行執行、`.proto` 只在本機、設定頁指定路徑；README 同步。(2) 新增語音 cue `shields_restored`「Shields restored.」（最弱護盾面曾低於警戒門檻後回復至 ≥95% 持續 2 秒播一次，INFO，60 秒 cooldown，需再次跌破警戒才再播）與 `fuel_endurance_low`「Fuel endurance low.」（燃料續航估算跨入低門檻、持續 3 秒確認後播一次，CAUTION；門檻 `fuelEnduranceLowMinutes` 預設 15 分鐘、設定頁可調，回升至門檻+5 分鐘才重新武裝；首次觀測已低不播）；兩者逐條可開關、預設開，`VOICE_LIST.md` 50→52 檔（22 cue）。(3) 自訂語音副檔名解析抽至 `src/main/customAudio.ts`：`.mp3` 與 `.wav` 皆接受（`.ogg` 亦可），同名多格式優先序 mp3 > wav > ogg，key 路徑穿越拒絕；設定頁與 VOICE_LIST 措辭明確。新增測試 11 個，總計 111/111，typecheck、build 通過。以 patch zip 交付。
- 2026-12-12 v0.1.20：Ship MFD 版面調整：子系統 SUBSYSTEMS 由護盾/船體/燃料面板移入座艙狀態面板（座艙按鈕格＋子系統 ON/OFF 同區，aUEC 餘額保留其下）；護盾面板釋出空間後列高/條高放寬，字體不縮小；768×1336 一屏填滿不捲動維持。以 patch zip 交付，待 Windows 確認版面。
- 2026-12-12 v0.1.21：自主 QA 版。修受損速率微小正值顯示 0.0 %/min 卻亮警告色（<0.05 視為 0）；煞車餘裕 >60s 顯示 >60 避免與觸地倒數雷同；`package.json`/`package-lock.json` 版號同步 0.1.21；新增五情境 QA 測試。
- 2026-12-13 v0.1.22：合規版 Telemetry 連線精靈（設定頁連線區塊）。四步唯讀檢查：(1) `GRPC_CLIENT_SERVER_ENABLED` 環境變數（main process `process.env`，UI 明確標示只代表 Wolf MFD 啟動環境並給設定指引）；(2) TCP 偵測 host:port（預設 127.0.0.1:2942，2 秒 timeout）；(3) 外部 `.proto` 存在+副檔名+`syntax`/`package`/`service` 基本格式驗證（只讀前 256KB，不複製內容進專案）；(4) 一鍵重新連線並顯示 gRPC 狀態/錯誤。新增 IPC `telemetry:wizardCheck`（preload `wizardCheck()`）、純邏輯 `src/main/telemetry/connectionWizard.ts` 與 `tests/connectionWizard.test.ts`（17 tests，總計 133/133），typecheck、build 通過。不內建/不打包 `sc_make_proto` 或 `.proto`、不擷取 exe schema、唯讀。以 patch zip 交付；實機連線（遊戲開埠、真實 .proto 載入）未驗證。

- 啟動器：專案根目錄 `Start Wolf MFD.bat` 雙擊啟動（檢查 Node 與 electron.exe，錯誤 pause 不閃退）。

- 2026-12-13 v0.1.23：實機欄位映射修復。依公開文件真實路徑重寫 mapGrpcMessage（actor.vitals {current,max}、vehicle.state.*、flight.instruments、power 子系統、annunciators、gear/vtol enum、FLT_MAX 哨兵、inShip 判斷），舊候選鍵名保留 fallback；實機 AUTO/gear/子系統已驗證。
- 2026-12-13 v0.1.24：(1) 煞車警告誤報修復：改降落剖面門檻，允許下降率 = 5 + ra/40 m/s（ra 0→5、200→10、1000→30），vs 超過允許值且 margin ≤15/5 才觸發；最終進場（gear down、speed<40、ra<150）允許值 x1.5。正常降落（ra100 vs-6、ra20 vs-8）不警告、俯衝（ra800 vs-60）兩段警告皆有測試；估算列 margin 顯示不變。待實機複驗誤報率。(2) 船型偵測：去製造商底線前綴/尾綴 _GS/_PU、忽略 Mk 代號、token 子集比對（平手回 null 防誤配），RSI_Constellation_Taurus_GS → Constellation Mk IV Taurus 有測試。(3) 版面：子系統九列改兩欄緊湊排列，768×1336 一屏完整、aUEC 可見不捲動（待 Windows 截圖確認）。(4) 護盾/船體/Master Mode/VTOL/QT 在 gRPC live 缺值時加註「LIVE 無此欄位（5.0）」。測試 140/140、typecheck、build 通過。以 patch zip 交付。


- v0.1.25：降落意圖抑制（gear down 時 braking/sink_rate 不觸發，pull_up/terrain 僅 vs<-25 且 ra<300 極端下墜保留；gear up 維持 v0.1.24 剖面門檻）；標題顯示版號（視窗 title/tray/UI 頂部，`src/shared/version.ts` 單一來源）；問候改每次冷啟動連上播一次、同一啟動斷線重連不重播（`src/main/greeting.ts` GreetingGate）。實機 v0.1.24 已驗證：船型對到 Constellation Mk IV Taurus、子系統兩欄版面完整、aUEC 可見、AUTO 切換正常；降落仍煞車警告為本版修復對象，待實機複驗降落不再警告與問候重播。GPWS Simulator 情境 gearDown=false，未受抑制影響。
- v0.1.26：實機已落地 ra=3m spd=0 仍 BRAKE NOW，煞車警告再收緊：braking cues 僅 spd>50 且 ra>50 且 vs<-10 且超過降落剖面且非 gearDown 才觸發；sink_rate 加 (spd>30 或 ra>30)。Overlay 全螢幕：主螢幕 display.bounds（DIP 非 workArea），ready/show 與 display-metrics-changed/added/removed 重設 setBounds + setAlwaysOnTop screen-saver；CSS overlay-root 100vw/100vh、vignette 100%。版號改明顯徽章、視窗/document title 同步 v0.1.26。待實機複驗：落地不警告、vignette 覆蓋全螢幕、版號可見。
- v0.1.26 補充：4.10.3 不支援欄位（護盾面/船體/Master Mode/VTOL/量子QT/QT燃料/護盾ETA/受損速率）gRPC live 缺值顯示醒目「4.10.3 不支援」徽章+灰斜紋降飽和；QT 燃料恆 0 映射為未知 null 顯示 N/A，無資料不語音（quantum_fuel_low/shields/hull/vtol/master/qt 相關未知不觸發，Simulator 真 0 照常）。測試 152/152、typecheck、build 通過。待實機複驗徽章可見、QT 不再語音、落地不警告、overlay 滿版。

- v0.1.27：引擎關閉 fuel 0% 語音誤報修復——gRPC live H2/boost 恰為 0 且引擎/電力 OFF 或前幀 >5% 瞬間歸零（FuelZeroGuard 鎖定至非 0）視為未知 null，不觸發 fuel_low/fuel_endurance_low、不顯示 0%；真低油漸進歸零照常。Ship MFD 移除航向 tape/HEADING（遊戲 HUD 已有），雷達高度與估算列放大；heading 映射保留。待實機複驗。

- v0.1.28：修啟動問候競態——問候延遲至連上滿 2 秒且 renderer 回報就緒（IPC renderer:ready）才送出，未就緒保留補送，同一啟動只播一次；cue 預設開、combatFocus 不抑制已確認。待實機冷啟動複驗。

- v0.1.29：問候實機已驗證修復。心率 ECG 改 canvas 捲動 P-QRS-T 波形、相位依 bpm 同步（60bpm=1拍/秒）、無資料平線；MFD frameless 頂欄自訂最小化/最大化/關閉（拖曳頂欄），頂欄 X 結束程式、dev.mjs 隨 electron 結束殺 vite 以 0 退出，.bat 黑窗隨之關閉（minimizeToTray 預設改關，開啟時僅系統關閉縮至系統列、頂欄 X 仍結束）。待實機：ECG 波形、frameless 拖曳/按鈕、關閉後黑窗消失。

- v0.1.29 追加：high_g 語音改唸 G 值（seven G），percent 僅限百分比 cue 白名單，其他帶值警報不唸值。

- v0.1.30：pending 三項。(1) high_g 語音預設關閉（`DEFAULT_OFF_CUES` = 遊戲已播報 cue + high_g；`cueDefaultsVersion` 升至 2，舊設定遷移強制關一次，之後設定頁手動開啟會保留；警報事件本身不變，只是不出聲）。(2) 版號徽章修復：根因是徽章為 `<small>`，被 fit-mode／窄視窗 `.brand small{display:none}` 隱藏；改 `<span className="app-version">` 並加 `.brand h1 .app-version{display:inline-block}`。(3) 視窗按鈕固定最右上角：`.window-controls` 改 absolute top:6px right:8px，topbar position:relative 並 padding-right:126px 預留空間，不隨換行移位。測試 165/165、typecheck、build 通過。以 patch zip 交付；待實機確認版號徽章可見、按鈕在最右上角、high G 不再語音。

- v0.1.31：頂欄顯示 server region + shard。來源1 Telemetry game.debug.shardId/shardName（需 USER.cfg server.game.telemetry.debug.displayinfo = 1，精靈/README/設定指南已加指引），映射防禦搜尋 shard_id/shardId/shard_name/shardName；來源2 Game.log 保守 regex（shard id/name、joined/transition，local_shard 排除，啟動掃尾段、transition 更新）。Region 由 shardName 已知前綴（EU/AU/US/APAC 等）解析，解析不到只顯示 shard 名，無資料 Shard -- + tooltip。連線精靈加「一鍵寫入 USER.cfg」按鈕：Game.log 路徑推導頻道資料夾＋常見 LIVE/PTU/EPTU，備份 USER.cfg.bak 後 upsert displayinfo（不重複、不動其他行），顯示結果與重開遊戲提示；僅按鈕授權寫入。待實機確認 displayinfo 欄位形狀與 Game.log 命中。
- v0.1.31 追加：寫入 USER.cfg 前偵測 StarCitizen.exe（tasklist 唯讀），執行中按鈕停用顯示「請先關閉遊戲」，main 寫入前再驗防競態。
- v0.1.32：shard 顯示格式修正（實機 shardName `pub_ape1a_13165946_090`）。解析 `pub_<region>_<build 長數字>_<shard 號>`：移除 pub 與 build 長數字、最右為 shard 號；頂欄改兩個 block——左 region 短標籤（只顯示 US/EU/AUS/ASIA：ape/apne→ASIA、apse/aps→AUS、use/usw→US、euw/euc→EU，不顯示 APE1A 細代碼，tooltip 保留原始 shardName）、右 `Shard 090`。舊形式 EU-410→[EU][Shard 410]；未知 region 代碼原樣大寫、未知格式原樣顯示不編造。`parseShardDisplay`（src/shared/shard.ts）+ 多區樣本測試。

- v0.1.33：pending 三項。(1) shardId 解析：實機 `pub_ape1a_13165946_100` 字串在 shardId 而非 shardName，`parseShardDisplay` 對兩者套同格式解析（shardName 優先、取可解析者、皆不可解析才原樣顯示）→ [ASIA][Shard 100]。(2) 氧氣警告門檻改不足（CAUTION）95%、危急（CRITICAL）50%：`DEFAULT_THRESHOLDS` 更新，`thresholdsDefaultsVersion` 遷移——舊預設 25/10 自動更新、自訂值保留、遷移後改回亦保留，設定頁可調，語音 cue oxygen_low/oxygen_critical 對應不變。(3) 設定頁 shard 診斷小行：shardName/shardId 原始值與來源（Telemetry/Game.log/無），快照新增 `shardSource`（grpc 映射標 telemetry、Game.log fallback 標 gamelog）。測試 193/193、typecheck、build 通過。以 patch zip 交付；待實機確認頂欄 [ASIA][Shard 100] 與診斷行。

- v0.1.34：與使用者網站 https://cyrus227.github.io/WolfSCTool/ 雙向溝通共享資料。(1) MFD 新增「網站」分頁：WebContentsView 嵌入（`src/main/websiteView.ts`，無 preload、sandbox、僅允許 `https://cyrus227.github.io` origin 導航、外連開系統瀏覽器），renderer 佔位區 bounds 經 IPC 同步，上方小卡顯示橋接狀態與網站回傳摘要（藍圖/追蹤物品/合約完成/預估收入）。(2) 本機橋接 API（`src/main/bridge.ts`）：**預設關**，設定頁開啟才監聽 `127.0.0.1:2943`（僅 loopback，埠可調），CORS 只允許網站 origin，所有端點需 token（Bearer 或 X-Wolf-Token，timingSafeEqual）；`GET /api/state`（shard/region、telemetry、session、hourly、aUEC、合約事件、飛行摘要、網站回傳摘要）、`GET /api/sessions`、`POST /api/import`（藍圖/追蹤物品摘要白名單淨化後存 `userData/website-import.json`）。回應不含 .proto 路徑、檔案路徑、個人資訊、token；不上傳外部。(3) 網站端片段 `wolfsc-bridge.js`（專案根目錄）：`WolfScBridge.getState/getSessions/pushSummary/configure`，MFD 網站分頁自動注入 apiBase/token（`window.__WOLF_MFD_BRIDGE__` + `wolf-mfd-bridge` 事件，橋接關閉不注入），postMessage fallback（renderer 只接受網站 origin）。**使用者需把 `wolfsc-bridge.js` 加入網站 repo 並於 index.html 載入，雙向才完成**；未加入前 MFD 端 API 與分頁可用。(4) 設定頁「網站橋接」面板：開關、API 位址複製、埠、token 複製/重生、連線狀態（最近請求/回傳）。新增 `tests/bridge.test.ts`（CORS/token/端點/淨化/資料形狀/不含秘密）。待實機：網站分頁嵌入與 bounds、橋接開啟後網站 fetch、片段加入網站後雙向回傳。
- 2026-12-13 v0.1.35：橋接 bug 全修（bug hunt 3 中 4 低）。MFD 端：(1) preflight 回 `Access-Control-Allow-Private-Network: true`（Chrome PNA，一般瀏覽器開網站 fetch 127.0.0.1 才放行，僅白名單 origin）；(2) `/api/sessions` 上限 100、每 session events 500/runs 200/hourly 168，`numOrNull` 夾限 1e12 整數化（playtimeHours 保留小數夾 1e6）；(3) `websiteView` openExternal 只允許 http/https（`src/main/externalUrl.ts`）；(4) 橋接關閉/token 重生注入 null 清除網站舊 config，注入 dedupe 防 setBounds 連發重複派發，listen 成功後重新注入。網站端（branch `wolf-mfd-bridge`，PR #1，未 merge）：面板 poll in-flight guard＋單一 timer、收到 `wolfsc-bridge-cleared` 停輪詢；`wolfsc-bridge.js` configure 改 sessionStorage（清除舊 localStorage token）、移除 postMessage `*` fallback、applyInjected(null) 清除 config 並派發 cleared 事件、相同 config 不重派 ready。MFD 專案根目錄 `wolfsc-bridge.js` 與網站版同步。測試 209/209、typecheck、build 通過。待實機：merge 後一般瀏覽器 PNA、MFD 分頁雙向、關橋接停輪詢。
- v0.1.36（2026-12-13）：GitHub 頭像圖示＋推送 private repo cyrus227/wolf-mfd。
