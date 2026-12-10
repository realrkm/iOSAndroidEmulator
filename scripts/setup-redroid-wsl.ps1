$ErrorActionPreference = "Stop"

Write-Host "=== KMP Browser Emulator: Windows 11 Redroid / WSL2 Preflight ===" -ForegroundColor Cyan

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

# 4. Check WSL2 binder support
Write-Host "`n[4/4] Checking WSL2 binderfs / binder_linux support..." -ForegroundColor Yellow
if ($wslList -match "docker-desktop") {
    $binderSource = "Docker Desktop WSL2 kernel"
    $binderCheck = (wsl.exe -d docker-desktop -e sh -c 'grep -E "binder" /proc/filesystems 2>/dev/null; ls /dev/binder* 2>/dev/null' 2>&1 | Out-String) -replace "`0", ""
} else {
    $binderSource = "default WSL2 distro (Docker Desktop distro not found)"
    $binderCheck = (wsl.exe -e sh -c 'grep -E "binder" /proc/filesystems 2>/dev/null; ls /dev/binder* 2>/dev/null' 2>&1 | Out-String) -replace "`0", ""
}
if ($binderCheck.Trim()) {
    Write-Host "Binder IPC detected in $binderSource :" -ForegroundColor Green
    Write-Host $binderCheck.Trim()
} else {
    Write-Host "binder / binderfs was NOT detected in the $binderSource." -ForegroundColor Yellow
    Write-Host "Redroid requires CONFIG_ANDROID_BINDER_IPC=y and CONFIG_ANDROID_BINDERFS=y in the WSL2 kernel." -ForegroundColor Gray
    Write-Host "Once Docker Desktop + Ubuntu WSL2 are installed, point %USERPROFILE%\.wslconfig [wsl2] kernel= to a binder-enabled WSL2 kernel image." -ForegroundColor Gray
}
