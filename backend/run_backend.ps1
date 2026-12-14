$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$Python = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
    throw "Virtual environment not found. Run .\setup_backend.ps1 first."
}

$Rubberband = Join-Path $Root "tools\rubberband\rubberband-4.0.0-gpl-executable-windows"
if (Test-Path $Rubberband) {
    $env:PATH = "$Rubberband;$env:PATH"
}

$Port = if ($env:AI_DJ_PORT) { [int]$env:AI_DJ_PORT } else { 8001 }
$HostAddr = if ($env:AI_DJ_HOST) { $env:AI_DJ_HOST } else { "127.0.0.1" }

Write-Host "Twilight DJ backend → http://${HostAddr}:$Port" -ForegroundColor Magenta
& $Python -m uvicorn main:app --host $HostAddr --port $Port
