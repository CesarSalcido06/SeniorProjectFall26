# Installs the project on Windows. Run it from PowerShell in the repo folder:
#
#   powershell -ExecutionPolicy Bypass -File install\windows.ps1
#       backend in mock mode (placeholder models, no GPU needed)
#   powershell -ExecutionPolicy Bypass -File install\windows.ps1 -Generator
#       backend + the local GPU generator, built inside WSL2 (needs an NVIDIA GPU and Ubuntu in WSL)
#   powershell -ExecutionPolicy Bypass -File install\windows.ps1 -GeneratorUrl http://IP:8100
#       backend that sends work to another computer running the generator
#
# Safe to run again: it reuses backend\.venv and never overwrites backend\.env.
param(
    [switch]$Generator,
    [string]$GeneratorUrl = ""
)
# Native programs (python, pip, wsl) report failure through $LASTEXITCODE, which is checked by hand below.
# "Stop" would turn their ordinary stderr output into errors on Windows PowerShell 5.1.
$ErrorActionPreference = "Continue"
$Repo = Split-Path -Parent $PSScriptRoot

function Say($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

# --- Python 3.10 or newer. Try the "py" launcher first, then plain python. ---
$pyExe = $null
$pyArgs = @()
foreach ($c in @("py -3.12", "py -3.11", "py -3.10", "py -3", "python")) {
    $parts = $c.Split(" ")
    if (-not (Get-Command $parts[0] -ErrorAction SilentlyContinue)) { continue }
    $rest = @($parts | Select-Object -Skip 1)
    & $parts[0] @rest -c "import sys; sys.exit(sys.version_info < (3, 10))" 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $pyExe = $parts[0]; $pyArgs = $rest; break }
}
if (-not $pyExe) {
    Write-Host "Python 3.10 or newer is needed. Get it from https://www.python.org/downloads/windows/"
    Write-Host "(tick 'Add python.exe to PATH' in the installer), or run: winget install Python.Python.3.12"
    exit 1
}
Say "Using $(& $pyExe @pyArgs --version)"

# --- Backend ---
Say "Setting up the backend (backend\.venv)"
Set-Location "$Repo\backend"
$venvPython = "$Repo\backend\.venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) { & $pyExe @pyArgs -m venv .venv }
if (-not (Test-Path $venvPython)) { Write-Host "Couldn't make the virtual environment (see above)."; exit 1 }
& $venvPython -m pip install --quiet --upgrade pip
& $venvPython -m pip install --quiet -r requirements.txt
if ($LASTEXITCODE -ne 0) { Write-Host "Installing the backend's packages failed (see above)."; exit 1 }

# --- Local GPU generator, inside WSL2 ---
if ($Generator) {
    Say "Setting up the local generator inside WSL2 (this takes a while)"
    if (-not (Get-Command wsl -ErrorAction SilentlyContinue)) {
        Write-Host "WSL isn't installed. Run 'wsl --install' in an admin PowerShell, restart, then run this again."
        exit 1
    }
    Write-Host "Inside WSL you need the CUDA 12.4 toolkit for WSL (https://developer.nvidia.com/cuda-12-4-0-download-archive,"
    Write-Host "pick Linux > x86_64 > WSL-Ubuntu). The normal Windows NVIDIA driver already gives WSL the GPU."
    # wsl --cd takes a Windows path and opens the shell in the matching /mnt/... folder
    wsl --cd "$Repo" bash -c "command -v uv >/dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh; export PATH=`$HOME/.local/bin:`$PATH; bash generator/setup.sh"
    if ($LASTEXITCODE -ne 0) { Write-Host "The generator setup inside WSL failed (see above)."; exit 1 }
}

# --- backend\.env: only made the first time ---
if (-not (Test-Path ".env")) {
    $lines = Get-Content ".env.example"
    if ($Generator) {
        $mode = "local"
    } elseif ($GeneratorUrl) {
        $mode = "local"
        $lines = $lines -replace "^# GENERATOR_URL=.*", "GENERATOR_URL=$GeneratorUrl"
    } else {
        $mode = "mock"
    }
    $lines = $lines -replace "^GENERATOR=local$", "GENERATOR=$mode"
    # Write without a byte-order mark so the backend reads the first line correctly
    [System.IO.File]::WriteAllLines("$Repo\backend\.env", $lines)
    Say "Wrote backend\.env with GENERATOR=$mode (edit it to change settings)"
} else {
    Say "Kept the existing backend\.env"
}

Say "Checking the backend with its tests"
& $venvPython -m pytest -q 2>&1 | Select-Object -Last 1

Write-Host ""
Write-Host "Done. To run it:"
Write-Host ""
Write-Host "  cd `"$Repo\backend`""
Write-Host "  .venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000"
Write-Host ""
Write-Host "Then open http://127.0.0.1:8000 on this computer, or http://<this PC's IP>:8000 on a phone on the same Wi-Fi."
Write-Host "Windows may ask to let Python through the firewall the first time; allow it on private networks."
if ($Generator) {
    Write-Host ""
    Write-Host "Start the generator first, in a second window:"
    Write-Host ""
    Write-Host "  wsl --cd `"$Repo\generator`" .venv/bin/uvicorn server:app --host 127.0.0.1 --port 8100"
}
