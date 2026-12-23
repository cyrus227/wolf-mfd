自訂語音包說明

執行期實際讀取位置為 Electron userData/custom-audio/（設定頁可一鍵開啟），
不是這個資料夾。此處僅放說明。

命名方式：<cue>.mp3 或 <cue>.wav（.ogg 亦可；同名多格式優先序 mp3 > wav > ogg），例如 shields_critical.mp3、oxygen_low.wav、
shields_critical.mp3、landing_gear_deployed.mp3。完整 cue 清單見設定頁。

可用合法離線 TTS（如 Piper、Windows SAPI）自行合成英文台詞。
本專案不產生、不下載語音檔，也不使用未授權的 TTS endpoint。
