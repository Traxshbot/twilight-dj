@echo off
setlocal
cd /d "%~dp0"
set "NODE_HOME=C:\Users\admin\AppData\Local\Temp\opencode\node\node-v22.20.0-win-x64"
if exist "%NODE_HOME%\npm.cmd" set "PATH=%NODE_HOME%;%PATH%"

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js / npm was not found.
  echo Install Node.js 20+ or restore the portable Node folder.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing frontend dependencies...
  call npm install
)

echo Starting Twilight DJ frontend on http://127.0.0.1:5173 ...
call npm run dev
echo.
echo Frontend stopped. Press any key to close this window.
pause >nul
