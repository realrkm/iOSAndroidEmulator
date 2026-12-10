$ErrorActionPreference = "Stop"

Write-Host "=== iOSAndroidEmulator: Windows 11 Redroid / WSL2 Preflight ===" -ForegroundColor Cyan

# 1. Check WSL2
Write-Host "`n[1/4] Checking WSL2..." -ForegroundColor Yellow
wsl.exe --status
$wslList = (wsl.exe -l -v 2>&1 | Out-String) -replace "`0", ""
if ($wslList -match "has no installed distributions") {
    Write-Host "No WSL2 distro installed yet." -ForegroundColor Red
    Write-Host "Run: wsl --install -d Ubuntu" -ForegroundColor Gray
} else {
    Write-Host $wslList
}

# 2. Check Docker Desktop
Write-Host "`n[2/4] Checking Docker Desktop..." -ForegroundColor Yellow
$dockerExe = Get-Command docker -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $dockerExe -and (Test-Path "C:\Program Files\Docker\Docker\resources\bin\docker.exe")) {
    $dockerExe = "C:\Program Files\Docker\Docker\resources\bin\docker.exe"
}
if ($dockerExe) {
    Write-Host "Found Docker: $dockerExe" -ForegroundColor Green
    & $dockerExe info --format "Docker Engine: {{.ServerVersion}}"
} else {
    Write-Host "Docker Desktop not found. Install Docker Desktop for Windows (WSL2 backend) first:" -ForegroundColor Red
    Write-Host "https://www.docker.com/products/docker-desktop/" -ForegroundColor Gray
}

# 3. Check ADB
Write-Host "`n[3/4] Checking ADB..." -ForegroundColor Yellow
$adbExe = Get-Command adb -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $adbExe -and (Test-Path "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe")) {
    $adbExe = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
}
if ($adbExe) {
    Write-Host "Found ADB: $adbExe" -ForegroundColor Green
    & $adbExe version | Select-Object -First 1
} else {
    Write-Host "ADB not found. Install Android SDK Platform-Tools." -ForegroundColor Red
}

# 4. Check WSL2 Binder and ashmem support
Write-Host "`n[4/4] Checking WSL2 Binder and ashmem support..." -ForegroundColor Yellow
if ($wslList -match "docker-desktop") {
    $binderSource = "Docker Desktop WSL2 kernel"
    $kernelArgs = @("-d", "docker-desktop")
} else {
    $binderSource = "default WSL2 distro (Docker Desktop distro not found)"
    $kernelArgs = @()
}
$null = & wsl.exe @kernelArgs -e sh -c 'grep -q binder /proc/filesystems' 2>&1
$binderAvailable = $LASTEXITCODE -eq 0
$null = & wsl.exe @kernelArgs -e sh -c 'test -c /dev/ashmem' 2>&1
$ashmemAvailable = $LASTEXITCODE -eq 0
if ($binderAvailable -and $ashmemAvailable) {
    Write-Host "Binder IPC and /dev/ashmem are available in $binderSource." -ForegroundColor Green
} else {
    Write-Host "Required Binder or ashmem support was NOT detected in the $binderSource." -ForegroundColor Yellow
    if ($binderAvailable) {
        Write-Host "Binder: available" -ForegroundColor Green
    } else {
        Write-Host "Binder: missing" -ForegroundColor Yellow
    }
    if ($ashmemAvailable) {
        Write-Host "Ashmem: available" -ForegroundColor Green
    } else {
        Write-Host "Ashmem: missing" -ForegroundColor Yellow
    }
    Write-Host "Redroid requires Binder support. Android 16 also needs /dev/ashmem; provide an ashmem_linux.ko built for the exact kernel at data\ashmem\ashmem_linux.ko, or use a kernel with ashmem built in." -ForegroundColor Gray
    Write-Host "For a custom kernel, verify CONFIG_ANDROID_BINDER_IPC=y and CONFIG_ANDROID_BINDERFS=y, then restart WSL and Docker Desktop." -ForegroundColor Gray
}
