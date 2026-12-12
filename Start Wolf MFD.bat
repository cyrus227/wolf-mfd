@echo off
title Wolf MFD
cd /d "%~dp0"
where node >nul 2>nul || (echo [Wolf MFD] Node.js not found. Install Node.js LTS first. & pause & exit /b 1)
if not exist "node_modules\electron\dist\electron.exe" (echo [Wolf MFD] Dependencies missing. Run npm install once in this folder first. & pause & exit /b 1)
echo [Wolf MFD] Starting... close this window to stop.
call npm run dev
if errorlevel 1 (echo. & echo [Wolf MFD] Exited with error. Screenshot this window. & pause)
