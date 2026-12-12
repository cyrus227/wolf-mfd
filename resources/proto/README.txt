本資料夾刻意不放任何 .proto 檔案。

本專案不內建、不打包從 StarCitizen.exe 擷取的 CIG .proto，
也不打包 sc_make_proto 腳本（GPL-3.0）；如需 .proto 請在本機自行產生、只留在本機。
若要連線 live Telemetry，請自備合法取得的外部 .proto，
並在程式「設定」頁指定其路徑（支援熱載入與能力偵測）。
未指定或 service 不符時，程式會明確顯示錯誤並降級為 Simulator。
