@echo off
setlocal
cd /d "%~dp0backend"
echo Starting Twilight DJ backend on http://127.0.0.1:8001 ...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0backend\run_backend.ps1"
echo.
echo Backend stopped. Press any key to close this window.
pause >nul
