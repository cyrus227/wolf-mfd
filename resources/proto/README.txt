本資料夾內含官方 Star Citizen SDK（cig-oss/starcitizen-sdk，tag sc-5.0.0）
未修改的 Telemetry .proto 與 LICENSE，位於 cig-sc-5.0.0/（來源與授權見
cig-sc-5.0.0/NOTICE.md 與 cig-sc-5.0.0/LICENSE）。

程式會自動載入內建的官方 .proto，不需使用者指定任何路徑。
連線需要遊戲內 Game Telemetry passphrase（Options > Comms, FOIP, VR &
Head Tracking > Game Telemetry），於程式「設定」頁貼上；passphrase
只保存在本機設定，不會寫入 log 或經橋接傳出。

本專案不打包 sc_make_proto 腳本，也不打包從 StarCitizen.exe 擷取的
.proto。未填 passphrase 或連線失敗時，程式會明確顯示狀態並降級為
Simulator，不假裝連線。
