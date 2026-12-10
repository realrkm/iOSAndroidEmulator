$ErrorActionPreference = "Continue"

$RootDir = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $RootDir

Write-Host "==============================================" -ForegroundColor Cyan
Write-Host "  KMP Browser Emulator - Windows 11 Launcher  " -ForegroundColor Cyan
Write-Host "==============================================" -ForegroundColor Cyan

# Check Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] Node.js is required. Install Node.js 20+ and retry." -ForegroundColor Red
    exit 1
}

# Install workspace packages if needed
if (-not (Test-Path (Join-Path $RootDir "node_modules"))) {
    Write-Host "[Setup] Installing npm workspace dependencies..." -ForegroundColor Yellow
    npm install
}

# Locate Docker & boot Redroid 13 if Docker daemon is running
$dockerExe = Get-Command docker -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $dockerExe -and (Test-Path "C:\Program Files\Docker\Docker\resources\bin\docker.exe")) {
    $dockerExe = "C:\Program Files\Docker\Docker\resources\bin\docker.exe"
}

if ($dockerExe) {
    & $dockerExe info *> $null
    if ($LASTEXITCODE -eq 0) {
        Write-Host "[Android] Starting Redroid 13 container via Docker Compose..." -ForegroundColor Green
        & $dockerExe compose up -d
        $adbExe = Get-Command adb -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
        if (-not $adbExe -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe")) {
            $adbExe = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
        }
        if ($adbExe) {
            Start-Sleep -Seconds 2
            & $adbExe connect 127.0.0.1:5555 | Out-Null
        }
    } else {
        Write-Host "[Warn] Docker Desktop is installed but not running. Android Redroid can be started later from the UI Setup tab." -ForegroundColor Yellow
    }
} else {
    Write-Host "[Warn] Docker Desktop not detected. Launching workbench with iOS Wasm Shell & Diagnostics UI..." -ForegroundColor Yellow
}

# Build shared package before starting dev servers
Write-Host "[Build] Building @kmp-emu/shared types..." -ForegroundColor Cyan
npm --workspace=@kmp-emu/shared run build

# Open browser asynchronously once Vite is listening
Start-Job -ScriptBlock {
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 600
        try {
            $resp = Invoke-WebRequest -Uri "http://127.0.0.1:5173" -UseBasicParsing -TimeoutSec 1
            if ($resp.StatusCode -eq 200) {
                Start-Process "http://127.0.0.1:5173"
                break
            }
        } catch {}
    }
} | Out-Null

Write-Host "[Server] Starting API (127.0.0.1:4100) and Web Workbench (127.0.0.1:5173)..." -ForegroundColor Green
npm run dev
