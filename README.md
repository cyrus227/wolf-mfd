# Wolf MFD

Star Citizen 5.0 桌面副螢幕輔助程式（4 套可切換精密儀表主題）：Ship MFD、Suit HUD、座艙控制、主螢幕疊加層、離線語音與飛行紀錄。

## Disclaimer / 免責聲明

**English**
- **Unofficial Fan Project**: Not affiliated with or endorsed by Cloud Imperium Games (CIG) or Roberts Space Industries (RSI). Star Citizen®, Roberts Space Industries®, and Cloud Imperium® are registered trademarks of Cloud Imperium Rights LLC.
- **Official SDK & AS-IS**: Uses the unmodified official `cig-oss/starcitizen-sdk` (`sc-5.0.0`) Telemetry gRPC proto (`resources/proto/cig-sc-5.0.0/`). No memory injection, no process scraping, no automation/macros; controls are player-initiated only. Provided "AS IS" under the MIT License (`LICENSE`).
- **Privacy**: 100% local. Zero telemetry or analytics sent externally.

**繁體中文**
- **非官方粉絲專案**：與 CIG / RSI 無關。Star Citizen®、Roberts Space Industries®、Cloud Imperium® 為 Cloud Imperium Rights LLC 註冊商標。
- **官方 SDK 與現狀提供**：使用未修改之官方 `cig-oss/starcitizen-sdk`（`sc-5.0.0`）proto。無記憶體注入、無程序讀取、無自動化／巨集；控制僅限玩家主動觸發。依 MIT License 以「現狀」（AS IS）提供。
- **隱私**：所有資料 100% 保留於本機，不外送任何遙測或分析資料。

## 功能

- **Ship MFD / Suit HUD（AUTO 自動切換）**：雷達高度、垂直速度、方向護盾、船體、H2/QT/Boost、燃料續航與煞車餘裕、生理指標與環境狀態。支援自訂拖曳／縮放格線佈局。
- **官方座艙控制**：經 Telemetry `TriggerGameAction` 由玩家主動觸發（危險動作需長按確認），設定頁可隨時關閉回到唯讀。
- **主螢幕疊加層**：平常全透明點擊穿透；CRITICAL 警報顯示橫幅與邊緣光暈，QT 期間顯示 ETA 與目的地（可自訂位置、透明度與縮放）。
- **離線語音警告**：模組化語音與逐條開關、戰鬥專注過濾；優先播放自訂音檔，無音檔時可選系統語音 fallback。
- **紀錄器與黑盒子**：場次計時、aUEC 收支明細（可編輯標籤與 1 分鐘合併）、每小時收益、Run Timer、JSON/CSV 匯出；死亡／CRITICAL 自動保存前後遙測黑盒子。
- **網站橋接**：本機 `127.0.0.1:2943`（Bearer token）與 [WolfSCTool](https://cyrus227.github.io/WolfSCTool/) 雙向同步合約時薪、玩法時薪、藍圖掉落提醒與黑盒子回放。

## 安裝與啟動（Windows）

- **Windows 安裝版（推薦）**：至 [GitHub Releases](../../releases/latest) 下載 `Wolf.MFD.Setup.<版本>.exe`，一鍵安裝免系統管理員權限，內建自動更新。
- **原始碼版**：安裝 Node.js LTS 後，於專案根目錄執行 `npm install`，之後雙擊 `Start Wolf MFD.bat`（或執行 `npm run dev`）。

```powershell
npm test          # 單元測試
npm run typecheck # 型別檢查
npm run build     # 建置 dist/
```

## 連線 Star Citizen 5.0

1. 遊戲顯示模式設為 **Borderless（無邊框視窗）**。
2. 於遊戲 `USER.cfg` 加入（或於設定頁「連線精靈」一鍵寫入）：
   ```ini
   server.game.telemetry.enabled = 1
   server.game.telemetry.debug.displayinfo = 1
   ```
3. 如需使用座艙控制，於遊戲內開啟 Telemetry Actions opt-in。
4. 啟動遊戲後於設定頁確認連線狀態（`127.0.0.1:2942`）；未連線時不會假裝連線。

## 快捷鍵

- `Ctrl+Shift+M`：靜音切換
- `Ctrl+Shift+F`：戰鬥專注模式
- `Ctrl+Shift+T`：測試主螢幕疊加層

## 自訂語音包

將 `.mp3` / `.wav` / `.ogg` 放入設定頁「開啟語音資料夾」（`userData/custom-audio/`），檔名依 `VOICE_LIST.md`（預設開啟）與 `VOICE_LIST_OPTIONAL.md`（選配）。

## 自動更新

- **原始碼版**：自動檢查 GitHub Releases；`autoUpdateWhenIdle` 預設開啟（遊戲未執行且相依未變更時自動更新並重啟，遊戲執行中僅提示，可於更新彈窗關閉或回復上一版）。
- **Windows 安裝版**：經 `electron-updater` 自動下載新版安裝檔（`Wolf.MFD.Setup.<版本>.exe`）並安裝重啟；`autoUpdateWhenIdle` 預設開啟，遊戲執行中僅提示、不自動安裝。無法自動更新時，仍可至 GitHub Releases 手動下載新版安裝檔。
