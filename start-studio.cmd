@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo   TWILIGHT DJ - START
echo ============================================
echo.

powershell.exe -NoProfile -Command "try { $r=Invoke-WebRequest 'http://127.0.0.1:8001/api/health' -UseBasicParsing -TimeoutSec 2; if($r.StatusCode -eq 200){exit 0} } catch {}; exit 1"
if errorlevel 1 (
  echo Starting backend...
  start "Twilight DJ Backend" "%~dp0start-backend.cmd"
  timeout /t 4 /nobreak >nul
) else (
  echo Backend already running.
)

powershell.exe -NoProfile -Command "try { $r=Invoke-WebRequest 'http://127.0.0.1:5173' -UseBasicParsing -TimeoutSec 2; if($r.StatusCode -eq 200){exit 0} } catch {}; exit 1"
if errorlevel 1 (
  echo Starting frontend...
  start "Twilight DJ Frontend" "%~dp0start-frontend.cmd"
  timeout /t 5 /nobreak >nul
) else (
  echo Frontend already running.
)

echo Opening http://127.0.0.1:5173
start "" "http://127.0.0.1:5173"
exit
