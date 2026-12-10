import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { CheckStatus, EnvironmentStatus, RedroidConfig } from '@kmp-emu/shared';

const execFileAsync = promisify(execFile);

export const DEFAULT_REDROID_CONFIG: RedroidConfig = {
  image: process.env.REDROID_IMAGE || 'redroid/redroid:16.0.0-latest',
  port: Number(process.env.REDROID_ADB_PORT || 5555),
  width: Number(process.env.REDROID_WIDTH || 720),
  height: Number(process.env.REDROID_HEIGHT || 1600),
  dpi: Number(process.env.REDROID_DPI || 320),
  armTranslation: process.env.REDROID_ARM_TRANSLATION === 'true',
  gpuMode: (process.env.REDROID_GPU_MODE as 'guest' | 'host' | 'auto') || 'guest',
};

async function runCmd(
  bin: string,
  args: string[],
  timeoutMs = 5000
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: timeoutMs,
      windowsHide: true,
    });
    return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      stdout: (e.stdout || '').trim(),
      stderr: (e.stderr || e.message || '').trim(),
    };
  }
}

async function resolveExecutable(name: string, extraPaths: string[]): Promise<string | null> {
  const whereCmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const res = await runCmd(whereCmd, [name], 3000);
  if (res.ok && res.stdout) {
    const first = res.stdout.split(/\r?\n/)[0]?.trim();
    if (first && existsSync(first)) return first;
  }
  for (const candidate of extraPaths) {
    if (candidate && existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function findAdbPath(): Promise<string | null> {
  const localAppData = process.env.LOCALAPPDATA || '';
  return resolveExecutable('adb', [
    path.join(localAppData, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    'C:\\Android\\Sdk\\platform-tools\\adb.exe',
  ]);
}

export async function findAapt2Path(): Promise<string | null> {
  const localAppData = process.env.LOCALAPPDATA || '';
  const fromPath = await resolveExecutable('aapt2', []);
  if (fromPath) return fromPath;

  const buildToolsDir = path.join(localAppData, 'Android', 'Sdk', 'build-tools');
  if (!existsSync(buildToolsDir)) return null;
  try {
    const { readdirSync } = await import('node:fs');
    const versions = readdirSync(buildToolsDir).sort().reverse();
    for (const ver of versions) {
      const candidate = path.join(buildToolsDir, ver, 'aapt2.exe');
      if (existsSync(candidate)) return candidate;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function findDockerPath(): Promise<string | null> {
  return resolveExecutable('docker', [
    'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
  ]);
}

export async function findScrcpyPath(): Promise<string | null> {
  const localAppData = process.env.LOCALAPPDATA || '';
  return resolveExecutable('scrcpy', [
    path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'scrcpy.exe'),
    'C:\\ProgramData\\chocolatey\\bin\\scrcpy.exe',
    'C:\\scrcpy\\scrcpy.exe',
  ]);
}

export async function checkEnvironment(
  config: RedroidConfig = DEFAULT_REDROID_CONFIG,
  activeAndroidSerial: string | null = null
): Promise<EnvironmentStatus> {
  const [adbPath, dockerPath, scrcpyPath] = await Promise.all([
    findAdbPath(),
    findDockerPath(),
    findScrcpyPath(),
  ]);

  // 1. Docker check
  let dockerCheck: CheckStatus = {
    ok: false,
    label: 'Docker Desktop',
    detail: 'Docker CLI not found.',
    fixHint: 'Install Docker Desktop for Windows (with WSL2 backend) from https://www.docker.com/products/docker-desktop/',
  };
  let redroidState: EnvironmentStatus['redroidState'] = 'unavailable';
  let redroidCheck: CheckStatus = {
    ok: false,
    label: 'Redroid 16 Container',
    detail: 'Docker is required to run Redroid 16.',
    fixHint: 'Install and start Docker Desktop first.',
  };

  if (dockerPath) {
    const info = await runCmd(dockerPath, ['info', '--format', '{{.ServerVersion}}'], 5000);
    if (info.ok) {
      dockerCheck = {
        ok: true,
        label: 'Docker Desktop',
        detail: `Docker engine running (v${info.stdout})`,
      };
      const ps = await runCmd(
        dockerPath,
        ['ps', '-a', '--filter', 'name=^/kmp-redroid-android16$', '--format', '{{.State}}|{{.Status}}'],
        4000
      );
      if (ps.ok && ps.stdout) {
        const [state, statusText] = ps.stdout.split('|');
        if (state === 'running') {
          redroidState = 'running';
          redroidCheck = {
            ok: true,
            label: 'Redroid 16 Container',
            detail: `Running (${statusText})`,
          };
        } else {
          redroidState = 'stopped';
          redroidCheck = {
            ok: false,
            label: 'Redroid 16 Container',
            detail: `Stopped (${statusText})`,
            fixHint: 'Click "Start Redroid 16" in the workbench or run docker compose up -d.',
          };
        }
      } else {
        redroidState = 'missing';
        redroidCheck = {
          ok: false,
          label: 'Redroid 16 Container',
          detail: 'Container not created yet.',
          fixHint: 'Click "Start Redroid 16" to pull and start redroid/redroid:16.0.0-latest.',
        };
      }
    } else {
      dockerCheck = {
        ok: false,
        label: 'Docker Desktop',
        detail: 'Docker CLI found, but daemon is not running.',
        fixHint: 'Launch Docker Desktop and wait for the engine to start.',
      };
    }
  }

  // 2. WSL2 Binder and ashmem check (Windows only)
  let wslCheck: CheckStatus = {
    ok: true,
    label: 'WSL2 Subsystem',
    detail: 'Non-Windows host',
  };
  let wslBinderCheck: CheckStatus = {
    ok: true,
    label: 'WSL2 Binder / Ashmem',
    detail: 'Host kernel check skipped on non-Windows.',
  };

  if (process.platform === 'win32') {
    const wslList = await runCmd('wsl.exe', ['-l', '-v'], 4000);
    const cleaned = wslList.stdout.replace(/\0/g, '');
    if (wslList.ok && cleaned && !cleaned.includes('has no installed distributions')) {
      wslCheck = {
        ok: true,
        label: 'WSL2 Subsystem',
        detail: 'WSL2 distributions available.',
      };
      // Redroid shares the Docker Desktop WSL kernel, which may differ from the default distro.
      const binderCmd = await runCmd(
        'wsl.exe',
        [
          '-d',
          'docker-desktop',
          '-e',
          'sh',
          '-c',
          'binder=$(grep -E "binder" /proc/filesystems || ls /dev/binder* 2>/dev/null); ashmem=$(ls -l /dev/ashmem 2>/dev/null); [ -n "$binder" ] && [ -n "$ashmem" ] && printf "Binder: %s\\nAshmem: %s" "$binder" "$ashmem"',
        ],
        4000
      );
      const binderOut = binderCmd.stdout.replace(/\0/g, '').trim();
      if (binderCmd.ok && binderOut) {
        wslBinderCheck = {
          ok: true,
          label: 'WSL2 Binder / Ashmem',
          detail: `Binder and ashmem available in Docker Desktop WSL2 (${binderOut.replace(/\r?\n/g, '; ')})`,
        };
      } else {
        wslBinderCheck = {
          ok: false,
          label: 'WSL2 Binder / Ashmem',
          detail: binderCmd.ok
            ? 'Binder support or /dev/ashmem was not detected in the Docker Desktop WSL2 kernel.'
            : 'Could not inspect the Docker Desktop WSL2 kernel for Binder and ashmem support.',
          fixHint:
            'Use a Docker Desktop WSL2 kernel with Binder support. Android 16 also needs ashmem; provide an exact-kernel module at data/ashmem/ashmem_linux.ko or use a kernel with ashmem built in.',
        };
      }
    } else {
      wslCheck = {
        ok: false,
        label: 'WSL2 Subsystem',
        detail: 'No WSL2 Linux distribution installed yet.',
        fixHint: 'Run "wsl --install -d Ubuntu" (or install Docker Desktop with WSL2 backend).',
      };
      wslBinderCheck = {
        ok: false,
        label: 'WSL2 Binder / Ashmem',
        detail: 'Requires a WSL2 distro / Docker Desktop WSL2 engine first.',
        fixHint: 'Install Docker Desktop / WSL2 and run scripts/setup-redroid-wsl.ps1.',
      };
    }
  }

  // 3. ADB check & devices
  let adbCheck: CheckStatus = {
    ok: false,
    label: 'ADB Platform Tools',
    detail: 'adb executable not found.',
    fixHint: 'Install Android SDK Platform-Tools or add adb.exe to PATH.',
  };
  let androidDevices: EnvironmentStatus['androidDevices'] = [];

  if (adbPath) {
    const ver = await runCmd(adbPath, ['version'], 3000);
    adbCheck = {
      ok: true,
      label: 'ADB Platform Tools',
      detail: ver.stdout.split(/\r?\n/)[0] || adbPath,
    };
    const devRes = await runCmd(adbPath, ['devices', '-l'], 4000);
    if (devRes.ok) {
      const lines = devRes.stdout.split(/\r?\n/).slice(1).filter(Boolean);
      for (const line of lines) {
        const parts = line.trim().split(/\s+/);
        const serial = parts[0];
        const state = parts[1] || 'unknown';
        if (!serial) continue;
        const modelToken = parts.find((p) => p.startsWith('model:'));
        const model = modelToken ? modelToken.replace('model:', '') : serial;
        let width = config.width;
        let height = config.height;
        if (state === 'device') {
          const sizeRes = await runCmd(adbPath, ['-s', serial, 'shell', 'wm', 'size'], 3000);
          const m = sizeRes.stdout.match(/(\d+)x(\d+)/);
          if (m) {
            width = Number(m[1]);
            height = Number(m[2]);
          }
        }
        androidDevices.push({
          serial,
          state,
          model,
          isRedroid: serial.includes('5555') || model.toLowerCase().includes('redroid'),
          width,
          height,
        });
      }
    }
  }

  const resolvedActive =
    (activeAndroidSerial && androidDevices.some((d) => d.serial === activeAndroidSerial && d.state === 'device')
      ? activeAndroidSerial
      : null) ??
    // Avoid silently sending APK installs to a connected physical phone.
    androidDevices.find((d) => d.isRedroid && d.state === 'device')?.serial ??
    null;

  const redroidDevice = androidDevices.find((device) => device.isRedroid);
  if (redroidState === 'running' && redroidDevice?.state !== 'device') {
    redroidCheck = {
      ...redroidCheck,
      ok: false,
      detail: redroidDevice
        ? `Container is running, but its ADB device is ${redroidDevice.state}.`
        : 'Container is running, but its ADB device was not detected.',
      fixHint: 'Start Redroid and wait for its ADB device to show as "device", not "offline". Check Android boot and Docker/WSL kernel logs.',
    };
  }

  return {
    os: `${process.platform} (${process.arch})`,
    checks: {
      docker: dockerCheck,
      wsl: wslCheck,
      wslBinder: wslBinderCheck,
      adb: adbCheck,
      redroid: redroidCheck,
    },
    adbPath,
    dockerPath,
    scrcpyPath,
    redroidState,
    redroidConfig: config,
    androidDevices,
    activeAndroidSerial: resolvedActive,
  };
}
