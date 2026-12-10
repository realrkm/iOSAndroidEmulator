import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type { AndroidInputEvent, AndroidInstallResult, LogLevel } from '@kmp-emu/shared';
import { logHub } from '../utils/logger.js';
import { findAapt2Path, findAdbPath } from './environment.js';

const execFileAsync = promisify(execFile);
const APK_INSTALL_TIMEOUT_MS = 180_000;
const ANDROID_BOOT_TIMEOUT_MS = 180_000;
const APK_BOOT_RETRY_WINDOW_MS = 30_000;
const BOOT_CHECK_INTERVAL_MS = 2_000;

type ExecFileFailure = NodeJS.ErrnoException & {
  stderr?: string;
  stdout?: string;
  killed?: boolean;
};

function getFailureOutput(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const failure = err as ExecFileFailure;
  return [failure.message, failure.stderr, failure.stdout].filter(Boolean).join('\n');
}

export class AdbService {
  private logcatProc: ChildProcess | null = null;
  private logcatSerial: string | null = null;

  async getAdb(): Promise<string> {
    const adb = await findAdbPath();
    if (!adb) {
      throw new Error('ADB not found. Please install Android SDK Platform-Tools or add adb.exe to PATH.');
    }
    return adb;
  }

  async exec(args: string[], serial?: string, timeoutMs = 15000): Promise<string> {
    const adb = await this.getAdb();
    const fullArgs = serial ? ['-s', serial, ...args] : args;
    const { stdout } = await execFileAsync(adb, fullArgs, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
    return stdout;
  }

  async connect(hostPort = '127.0.0.1:5555'): Promise<string> {
    const out = await this.exec(['connect', hostPort], undefined, 6000);
    logHub.push('android', 'info', 'ADB', out.trim());
    return out.trim();
  }

  async getScreenSize(serial: string): Promise<{ width: number; height: number }> {
    try {
      const out = await this.exec(['shell', 'wm', 'size'], serial, 3000);
      const match = out.match(/Override size:\s*(\d+)x(\d+)/) || out.match(/Physical size:\s*(\d+)x(\d+)/);
      if (match) {
        return { width: Number(match[1]), height: Number(match[2]) };
      }
    } catch {
      // fallback below
    }
    return { width: 720, height: 1600 };
  }

  async resolvePackageFromApk(apkPath: string): Promise<{ packageName?: string; activityName?: string }> {
    const aapt2 = await findAapt2Path();
    if (!aapt2) return {};
    try {
      const { stdout } = await execFileAsync(aapt2, ['dump', 'badging', apkPath], {
        timeout: 10000,
        windowsHide: true,
      });
      const pkgMatch = stdout.match(/package:\s+name='([^']+)'/);
      const actMatch = stdout.match(/launchable-activity:\s+name='([^']+)'/);
      return {
        packageName: pkgMatch?.[1],
        activityName: actMatch?.[1],
      };
    } catch {
      return {};
    }
  }

  private async waitForBoot(serial: string): Promise<void> {
    const deadline = Date.now() + ANDROID_BOOT_TIMEOUT_MS;
    let lastStatus = 'no response';
    logHub.push('android', 'info', 'APK', `Waiting for Android and Package Manager to finish booting on ${serial}...`);

    while (Date.now() < deadline) {
      try {
        const bootStatus = (await this.exec(['shell', 'getprop', 'sys.boot_completed'], serial, 5000)).trim();
        lastStatus = bootStatus || 'sys.boot_completed is empty';
        if (bootStatus === '1') {
          const packageManagerStatus = (
            await this.exec(['shell', 'pm', 'list', 'packages'], serial, 5000)
          ).trim();
          if (/(^|\r?\n)package:/.test(packageManagerStatus)) {
            logHub.push('android', 'info', 'APK', `Android is ready for APK installation on ${serial}.`);
            return;
          }
          lastStatus = `Package Manager is not ready: ${packageManagerStatus || 'no packages returned'}`;
        }
      } catch (err) {
        lastStatus = err instanceof Error ? err.message : String(err);
      }

      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(BOOT_CHECK_INTERVAL_MS, Math.max(0, deadline - Date.now())))
      );
    }

    throw new Error(
      `Android on ${serial} did not finish booting within ${ANDROID_BOOT_TIMEOUT_MS / 1000} seconds. Last check: ${lastStatus}`
    );
  }

  private async installApk(apkPath: string, serial: string): Promise<string> {
    const retryDeadline = Date.now() + APK_BOOT_RETRY_WINDOW_MS;
    while (true) {
      try {
        return await this.exec(['install', '-r', '-d', apkPath], serial, APK_INSTALL_TIMEOUT_MS);
      } catch (err) {
        if (!/device is still booting/i.test(getFailureOutput(err)) || Date.now() >= retryDeadline) {
          throw err;
        }
        logHub.push('android', 'warn', 'APK', 'Android still reports booting; retrying APK installation shortly.');
        await new Promise((resolve) => setTimeout(resolve, BOOT_CHECK_INTERVAL_MS));
      }
    }
  }

  async installAndLaunchApk(apkPath: string, serial: string): Promise<AndroidInstallResult> {
    try {
      await this.waitForBoot(serial);
      logHub.push('android', 'info', 'APK', `Installing ${apkPath} on ${serial}...`);
      const beforePkgs = await this.listThirdPartyPackages(serial).catch(() => new Set<string>());
      const aaptInfo = await this.resolvePackageFromApk(apkPath);
      const rawOutput = await this.installApk(apkPath, serial);
      logHub.push('android', 'info', 'APK', `Install output: ${rawOutput.trim()}`);

      let packageName = aaptInfo.packageName;
      if (!packageName) {
        const afterPkgs = await this.listThirdPartyPackages(serial).catch(() => new Set<string>());
        for (const p of afterPkgs) {
          if (!beforePkgs.has(p)) {
            packageName = p;
            break;
          }
        }
      }

      if (!packageName) {
        return {
          ok: true,
          launched: false,
          message: 'APK installed, but package name could not be auto-resolved for launch.',
          rawOutput: rawOutput.trim(),
        };
      }

      // Resolve launcher activity via cmd package or monkey
      let activityName = aaptInfo.activityName;
      let launched = false;
      try {
        if (activityName) {
          const component = activityName.includes('/') ? activityName : `${packageName}/${activityName}`;
          await this.exec(['shell', 'am', 'start', '-n', component], serial, 8000);
          launched = true;
        } else {
          const resolved = await this.exec(
            ['shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', packageName],
            serial,
            6000
          );
          const lines = resolved.trim().split(/\r?\n/);
          const comp = lines[lines.length - 1]?.trim();
          if (comp && comp.includes('/')) {
            activityName = comp;
            await this.exec(['shell', 'am', 'start', '-n', comp], serial, 8000);
            launched = true;
          } else {
            await this.exec(
              ['shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'],
              serial,
              8000
            );
            launched = true;
          }
        }
      } catch (launchErr) {
        logHub.push('android', 'warn', 'APK', `Installed ${packageName}, launch fallback failed: ${String(launchErr)}`);
      }

      return {
        ok: true,
        packageName,
        activityName,
        launched,
        message: launched
          ? `Installed and launched ${packageName}`
          : `Installed ${packageName} (open from app drawer)`,
        rawOutput: rawOutput.trim(),
      };
    } catch (err) {
      const failure = err instanceof Error ? (err as ExecFileFailure) : null;
      const output = [failure?.stderr, failure?.stdout].filter((value) => value?.trim()).join('\n').trim();
      const timedOut = failure?.code === 'ETIMEDOUT' || failure?.killed === true;
      const message = timedOut
        ? `ADB install timed out after ${APK_INSTALL_TIMEOUT_MS / 1000} seconds.`
        : failure?.message || String(err);
      const msg = output ? `${message}\n${output}` : message;
      logHub.push('android', 'error', 'APK', `Install failed: ${msg}`);
      return {
        ok: false,
        launched: false,
        message: `APK installation failed: ${msg}`,
      };
    }
  }

  private async listThirdPartyPackages(serial: string): Promise<Set<string>> {
    const out = await this.exec(['shell', 'pm', 'list', 'packages', '-3'], serial, 5000);
    const set = new Set<string>();
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('package:')) {
        set.add(trimmed.replace('package:', '').trim());
      }
    }
    return set;
  }

  async openDeepLink(uri: string, serial: string): Promise<void> {
    await this.exec(['shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', uri], serial, 6000);
    logHub.push('android', 'info', 'DeepLink', `Opened URI: ${uri}`);
  }

  async setRotation(landscape: boolean, serial: string): Promise<void> {
    await this.exec(['shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0'], serial, 4000);
    await this.exec(['shell', 'settings', 'put', 'system', 'user_rotation', landscape ? '1' : '0'], serial, 4000);
  }

  async takeScreenshot(serial: string): Promise<Buffer> {
    const adb = await this.getAdb();
    return new Promise((resolve, reject) => {
      const proc = spawn(adb, ['-s', serial, 'exec-out', 'screencap', '-p'], { windowsHide: true });
      const chunks: Buffer[] = [];
      let errText = '';
      proc.stdout.on('data', (d: Buffer) => chunks.push(d));
      proc.stderr.on('data', (d: Buffer) => (errText += d.toString()));
      proc.on('close', (code) => {
        if (code === 0 && chunks.length > 0) {
          resolve(Buffer.concat(chunks));
        } else {
          reject(new Error(errText || `screencap exited with code ${code}`));
        }
      });
      proc.on('error', reject);
    });
  }

  private touchDownPoint: { x: number; y: number; downAt: number } | null = null;

  async handleInput(event: AndroidInputEvent, serial: string, screen: { width: number; height: number }): Promise<void> {
    if (event.type === 'nav') {
      const map: Record<typeof event.action, string> = {
        home: 'KEYCODE_HOME',
        back: 'KEYCODE_BACK',
        recents: 'KEYCODE_APP_SWITCH',
        volume_up: 'KEYCODE_VOLUME_UP',
        volume_down: 'KEYCODE_VOLUME_DOWN',
        power: 'KEYCODE_POWER',
      };
      await this.exec(['shell', 'input', 'keyevent', map[event.action]], serial, 3000);
      return;
    }

    if (event.type === 'key') {
      await this.exec(['shell', 'input', 'keyevent', String(event.keycode)], serial, 3000);
      return;
    }

    if (event.type === 'text') {
      const escaped = event.value.replace(/(["\\$`'\s&|;<>()])/g, '\\$1');
      await this.exec(['shell', 'input', 'text', escaped], serial, 3000);
      return;
    }

    const px = Math.max(0, Math.min(screen.width - 1, Math.round(event.x * screen.width)));
    const py = Math.max(0, Math.min(screen.height - 1, Math.round(event.y * screen.height)));

    if (event.type === 'scroll') {
      const targetX = Math.max(0, Math.min(screen.width - 1, px - Math.round(event.dx * 1.5)));
      const targetY = Math.max(0, Math.min(screen.height - 1, py - Math.round(event.dy * 1.5)));
      await this.exec(['shell', 'input', 'swipe', String(px), String(py), String(targetX), String(targetY), '150'], serial, 3000);
      return;
    }

    if (event.type === 'touch') {
      if (event.action === 'down') {
        this.touchDownPoint = { x: px, y: py, downAt: Date.now() };
      } else if (event.action === 'up' && this.touchDownPoint) {
        const start = this.touchDownPoint;
        this.touchDownPoint = null;
        const dist = Math.hypot(px - start.x, py - start.y);
        const dur = Math.max(60, Math.min(1200, Date.now() - start.downAt));
        if (dist < 12) {
          await this.exec(['shell', 'input', 'tap', String(px), String(py)], serial, 3000);
        } else {
          await this.exec(
            ['shell', 'input', 'swipe', String(start.x), String(start.y), String(px), String(py), String(dur)],
            serial,
            3000
          );
        }
      }
    }
  }

  async startLogcat(serial: string): Promise<void> {
    if (this.logcatProc && this.logcatSerial === serial) return;
    this.stopLogcat();

    const adb = await this.getAdb();
    this.logcatSerial = serial;
    const proc = spawn(adb, ['-s', serial, 'logcat', '-v', 'brief', '-T', '40'], {
      windowsHide: true,
    });
    this.logcatProc = proc;

    let buffer = '';
    proc.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('---')) continue;
        const m = trimmed.match(/^([VDIWEF])\/([^(]+)\(\s*\d+\):\s*(.*)$/);
        const levelMap: Record<string, LogLevel> = {
          V: 'verbose',
          D: 'debug',
          I: 'info',
          W: 'warn',
          E: 'error',
          F: 'error',
        };
        if (m) {
          logHub.push('android', levelMap[m[1]] || 'info', m[2].trim(), m[3]);
        } else {
          logHub.push('android', 'debug', 'logcat', trimmed);
        }
      }
    });

    proc.on('close', () => {
      if (this.logcatProc === proc) {
        this.logcatProc = null;
        this.logcatSerial = null;
      }
    });
  }

  stopLogcat(): void {
    if (this.logcatProc) {
      this.logcatProc.kill();
      this.logcatProc = null;
      this.logcatSerial = null;
    }
  }
}

export const adbService = new AdbService();
