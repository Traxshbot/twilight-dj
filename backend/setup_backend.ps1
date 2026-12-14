$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

Write-Host "Twilight DJ backend setup" -ForegroundColor Magenta
Write-Host "Project: $Root"

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "Creating virtual environment .venv ..."
    python -m venv .venv
}

$Python = Join-Path $Root ".venv\Scripts\python.exe"
Write-Host "Using $Python"

& $Python -m pip install --upgrade pip wheel setuptools

Write-Host "Installing requirements (this can take several minutes) ..."
& $Python -m pip install "torch==2.15.0" --index-url https://download.pytorch.org/whl/cpu
& $Python -m pip install -r requirements.txt

# basic-pitch 0.4.0 pins TensorFlow < 2.15.1, which has no Python 3.12 wheel.
# Its ONNX backend is fully supported by the package, so install it without
# resolving that obsolete TensorFlow dependency and supply onnxruntime instead.
Write-Host "Installing basic-pitch (ONNX backend) ..."
& $Python -m pip install "basic-pitch==0.4.0" --no-deps

$RbRoot = Join-Path $Root "tools\rubberband"
$RbZip = Join-Path $Root "tools\rubberband.zip"
if (-not (Test-Path (Join-Path $RbRoot "rubberband-4.0.0-gpl-executable-windows\rubberband.exe"))) {
    Write-Host "Downloading Rubber Band 4.0.0 CLI ..."
    New-Item -ItemType Directory -Force (Join-Path $Root "tools") | Out-Null
    Invoke-WebRequest -Uri "https://breakfastquay.com/files/releases/rubberband-4.0.0-gpl-executable-windows.zip" -OutFile $RbZip
    Expand-Archive -Path $RbZip -DestinationPath $RbRoot -Force
    Remove-Item $RbZip -Force
}

$Rubberband = Join-Path $Root "tools\rubberband\rubberband-4.0.0-gpl-executable-windows\rubberband.exe"
if (Test-Path $Rubberband) {
    Write-Host "Rubber Band: $Rubberband"
} else {
    Write-Warning "Rubber Band CLI was not found. The backend will fall back to librosa time stretching."
}

Write-Host "Warming analysis caches ..."
& $Python -c "import runtime_setup; runtime_setup.configure_runtime(); import numpy as np, librosa; sr=22050; y=np.zeros(sr*2,dtype=np.float32); y[::2205]=0.9; librosa.beat.beat_track(y=y,sr=sr,units='frames',trim=False); print('analysis cache warmed')"

Write-Host ""
Write-Host "Backend is ready." -ForegroundColor Green
Write-Host "Start it with:"
Write-Host "  .\run_backend.ps1"
Write-Host ""
Write-Host "API:     http://127.0.0.1:8001"
Write-Host "Swagger: http://127.0.0.1:8001/docs"
Write-Host ""
Write-Host "Demo models are downloaded lazily on the first mix:"
Write-Host "  Demucs htdemucs (~80 MB), Basic Pitch ONNX (~200 KB, bundled)."
