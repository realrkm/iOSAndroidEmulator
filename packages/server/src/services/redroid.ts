import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { RedroidConfig } from '@kmp-emu/shared';
import { logHub } from '../utils/logger.js';
import { adbService } from './adb.js';
import { DEFAULT_REDROID_CONFIG, findDockerPath } from './environment.js';

const execFileAsync = promisify(execFile);
const REDROID_DATA_VOLUME = 'kmp-redroid-data';
const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../data');
const CONFIG_FILE = path.join(DATA_DIR, 'redroid-config.json');
const ASHMEM_MODULE_FILE = path.join(DATA_DIR, 'ashmem', 'ashmem_linux.ko');
const ASHMEM_LOADER_IMAGE = 'busybox:latest';
const REDROID_NETFILTER_MODULES = [
  'iptable_filter',
  'ip6table_filter',
  'iptable_raw',
  'ip6table_raw',
  'iptable_nat',
  'ip6table_nat',
  'iptable_mangle',
  'ip6table_mangle',
  'xt_mark',
  'xt_bpf',
];

export class RedroidService {
  private config: RedroidConfig = { ...DEFAULT_REDROID_CONFIG };
  private readonly containerName = 'kmp-redroid-android16';
  private startPromise: Promise<{ ok: boolean; message: string }> | null = null;
  private restartPromise: Promise<{ ok: boolean; message: string }> | null = null;

  constructor() {
    if (existsSync(CONFIG_FILE)) {
      const savedConfig = JSON.parse(readFileSync(CONFIG_FILE, 'utf8')) as Partial<RedroidConfig>;
      this.config = this.validateConfig({ ...this.config, ...savedConfig });
    }
  }

  getConfig(): RedroidConfig {
    return { ...this.config };
  }

  updateConfig(partial: Partial<RedroidConfig>): RedroidConfig {
    const updated = this.validateConfig({ ...this.config, ...partial });
    mkdirSync(DATA_DIR, { recursive: true });
    const temporaryFile = `${CONFIG_FILE}.${process.pid}.tmp`;
    writeFileSync(temporaryFile, `${JSON.stringify(updated, null, 2)}\n`, 'utf8');
    renameSync(temporaryFile, CONFIG_FILE);
    this.config = updated;
    return this.getConfig();
  }

  private validateConfig(config: RedroidConfig): RedroidConfig {
    if (typeof config.image !== 'string' || !config.image.trim()) {
      throw new Error('Redroid image must be a non-empty string.');
    }
    if (!Number.isSafeInteger(config.port) || config.port < 1 || config.port > 65535) {
      throw new Error('ADB port must be an integer between 1 and 65535.');
    }
    if (!Number.isSafeInteger(config.width) || config.width < 1 || config.width > 8192) {
      throw new Error('Display width must be an integer between 1 and 8192.');
    }
    if (!Number.isSafeInteger(config.height) || config.height < 1 || config.height > 8192) {
      throw new Error('Display height must be an integer between 1 and 8192.');
    }
    if (!Number.isSafeInteger(config.dpi) || config.dpi < 1 || config.dpi > 2000) {
      throw new Error('Display DPI must be an integer between 1 and 2000.');
    }
    if (typeof config.armTranslation !== 'boolean') {
      throw new Error('ARM translation must be enabled or disabled.');
    }
    if (!['guest', 'host', 'auto'].includes(config.gpuMode)) {
      throw new Error('GPU mode must be guest, host, or auto.');
    }
    return {
      image: config.image,
      port: config.port,
      width: config.width,
      height: config.height,
      dpi: config.dpi,
      armTranslation: config.armTranslation,
      gpuMode: config.gpuMode,
    };
  }

  async start(): Promise<{ ok: boolean; message: string }> {
    if (this.restartPromise) return this.restartPromise;
    if (this.startPromise) return this.startPromise;

    const starting = this.startInternal();
    this.startPromise = starting;
    try {
      return await starting;
    } finally {
      if (this.startPromise === starting) this.startPromise = null;
    }
  }

  private async startInternal(): Promise<{ ok: boolean; message: string }> {
    const docker = await findDockerPath();
    if (!docker) {
      return {
        ok: false,
        message: 'Docker Desktop not found. Install Docker Desktop (WSL2 backend) first.',
      };
    }

    try {
      logHub.push('system', 'info', 'Redroid', `Starting ${this.containerName} (${this.config.image})...`);

      const ashmemModuleLoaded = await this.loadAshmemModule(docker);
      if (ashmemModuleLoaded) {
        logHub.push('system', 'info', 'Redroid', 'Loaded the ashmem module into the Docker Desktop WSL kernel.');
      }

      const loadedModules = await this.loadNetfilterModules();
      if (loadedModules.length > 0) {
        logHub.push(
          'system',
          'info',
          'Redroid',
          `Loaded Docker Desktop WSL kernel modules: ${loadedModules.join(', ')}`
        );
      }

      let state = await this.getContainerState(docker);
      if (state) {
        const dataMount = await this.getContainerDataMount(docker);
        if (dataMount?.type === 'bind') {
          logHub.push(
            'system',
            'warn',
            'Redroid',
            `Recreating ${this.containerName} with Docker volume ${REDROID_DATA_VOLUME}; the existing data/redroid directory will remain as a backup.`
          );
          await execFileAsync(docker, ['rm', '-f', this.containerName], {
            timeout: 30000,
            windowsHide: true,
          });
          state = null;
        } else if (dataMount?.type !== 'volume' || dataMount.name !== REDROID_DATA_VOLUME) {
          return {
            ok: false,
            message: `Existing Redroid container has an unexpected /data mount (${dataMount?.type ?? 'missing'}). It was left unchanged.`,
          };
        }
      }

      const needsHomeScreen = state !== 'running' || ashmemModuleLoaded || loadedModules.length > 0;
      if (state === 'running' && (ashmemModuleLoaded || loadedModules.length > 0)) {
        await execFileAsync(docker, ['restart', '--timeout', '20', this.containerName], {
          timeout: 30000,
          windowsHide: true,
        });
      } else if (state && state !== 'running') {
        await execFileAsync(docker, ['start', this.containerName], {
          timeout: 15000,
          windowsHide: true,
        });
      } else if (!state) {
        const args = [
          'run',
          '-d',
          '--name',
          this.containerName,
          '--privileged',
          '-p',
          `${this.config.port}:5555`,
          '-v',
          `${REDROID_DATA_VOLUME}:/data`,
          this.config.image,
          `androidboot.redroid_width=${this.config.width}`,
          `androidboot.redroid_height=${this.config.height}`,
          `androidboot.redroid_dpi=${this.config.dpi}`,
          `androidboot.redroid_gpu_mode=${this.config.gpuMode}`,
        ];
        if (this.config.armTranslation) {
          args.push('ro.product.cpu.abilist=x86_64,arm64-v8a,armeabi-v7a,armeabi');
          args.push('ro.product.cpu.abilist64=x86_64,arm64-v8a');
          args.push('ro.product.cpu.abilist32=armeabi-v7a,armeabi');
        }
        try {
          await execFileAsync(docker, args, {
            timeout: 180000,
            windowsHide: true,
          });
        } catch (err) {
          const stderr = (err as NodeJS.ErrnoException & { stderr?: string }).stderr || '';
          if (!/container name .* is already in use/i.test(stderr)) throw err;

          const stateAfterConflict = await this.getContainerState(docker);
          if (!stateAfterConflict) throw err;
          if (stateAfterConflict !== 'running') {
            await execFileAsync(docker, ['start', this.containerName], {
              timeout: 15000,
              windowsHide: true,
            });
          }
        }
      }

      const serial = `127.0.0.1:${this.config.port}`;
      await adbService.connect(serial);

      let bootCompleted = false;
      let adbRecoveryAttempted = false;
      let lastBootStatus = 'no response';
      const bootDeadline = Date.now() + 180_000;
      while (!bootCompleted && Date.now() < bootDeadline) {
        try {
          const boot = await adbService.exec(['shell', 'getprop', 'sys.boot_completed'], serial, 3000);
          const bootStatus = boot.trim();
          lastBootStatus = bootStatus || 'empty response';
          if (bootStatus === '1') {
            logHub.push('android', 'info', 'Redroid', 'Android 16 boot completed.');
            bootCompleted = true;
            break;
          }
          if (!bootStatus && !adbRecoveryAttempted) {
            adbRecoveryAttempted = true;
            await this.reconnectAdb(serial);
          }
        } catch (err) {
          lastBootStatus = err instanceof Error ? err.message : String(err);
          if (!adbRecoveryAttempted) {
            adbRecoveryAttempted = true;
            try {
              await this.reconnectAdb(serial);
            } catch (reconnectError) {
              const reconnectMessage =
                reconnectError instanceof Error ? reconnectError.message : String(reconnectError);
              lastBootStatus += `; ADB reconnect failed: ${reconnectMessage}`;
            }
          }
        }

        if (!bootCompleted) {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }

      if (!bootCompleted) {
        return {
          ok: false,
          message: `Redroid container is running, but Android has not completed boot on ${serial}. Last ADB boot check: ${lastBootStatus}. Check ADB status and the Docker/WSL kernel.`,
        };
      }

      if (needsHomeScreen) {
        await this.openHomeScreen(serial);
      }

      return { ok: true, message: `Redroid 16 started and connected on ${serial}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logHub.push('system', 'error', 'Redroid', `Failed to start Redroid: ${msg}`);
      return { ok: false, message: msg };
    }
  }

  private async openHomeScreen(serial: string): Promise<void> {
    try {
      await adbService.exec(['shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], serial, 3000);
      await adbService.exec(['shell', 'input', 'keyevent', 'KEYCODE_HOME'], serial, 3000);
      logHub.push('android', 'info', 'Redroid', 'Opened the Android home screen after boot.');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logHub.push('android', 'warn', 'Redroid', `Android booted, but the home screen could not be opened automatically: ${message}`);
    }
  }

  private async loadAshmemModule(docker: string): Promise<boolean> {
    if (process.platform !== 'win32' || !/:16(?:[.-]|$)/.test(this.config.image)) return false;

    const ashmemStatus = await execFileAsync(
      'wsl.exe',
      [
        '-d',
        'docker-desktop',
        '-u',
        'root',
        '-e',
        'sh',
        '-c',
        'if test -c /dev/ashmem; then echo present; else echo missing; fi',
      ],
      { timeout: 10000, windowsHide: true }
    );
    if (ashmemStatus.stdout.trim() === 'present') return false;

    if (!existsSync(ASHMEM_MODULE_FILE)) {
      logHub.push(
        'system',
        'warn',
        'Redroid',
        'No local ashmem module found at data/ashmem/ashmem_linux.ko. Android 16 needs /dev/ashmem in the Docker Desktop WSL kernel.'
      );
      return false;
    }

    const result = await execFileAsync(
      docker,
      [
        'run',
        '--rm',
        '--privileged',
        '-v',
        `${ASHMEM_MODULE_FILE}:/tmp/ashmem_linux.ko:ro`,
        '--entrypoint',
        'sh',
        ASHMEM_LOADER_IMAGE,
        '-c',
        'if grep -q "^ashmem_linux " /proc/modules; then echo present; else insmod /tmp/ashmem_linux.ko && echo loaded; fi',
      ],
      { timeout: 60000, windowsHide: true }
    );
    await execFileAsync(
      'wsl.exe',
      ['-d', 'docker-desktop', '-u', 'root', '-e', 'sh', '-c', 'test -c /dev/ashmem'],
      { timeout: 10000, windowsHide: true }
    );
    return result.stdout.trim() === 'loaded';
  }

  private async loadNetfilterModules(): Promise<string[]> {
    if (process.platform !== 'win32') return [];

    const moduleList = REDROID_NETFILTER_MODULES.join(' ');
    const script = [
      'loaded=""',
      `for module in ${moduleList}; do`,
      '  if grep -q "^$module " /proc/modules; then continue; fi',
      '  /sbin/modprobe "$module"',
      '  if grep -q "^$module " /proc/modules; then loaded="$loaded $module"; fi',
      'done',
      'printf "%s" "$loaded"',
    ].join('\n');
    const result = await execFileAsync(
      'wsl.exe',
      ['-d', 'docker-desktop', '-u', 'root', '-e', 'sh', '-c', script],
      { timeout: 15000, windowsHide: true }
    );
    return result.stdout.trim().split(/\s+/).filter(Boolean);
  }

  private async reconnectAdb(serial: string): Promise<void> {
    await adbService.exec(['disconnect', serial], undefined, 6000);
    await adbService.connect(serial);
  }

  async restart(): Promise<{ ok: boolean; message: string }> {
    if (this.startPromise) {
      return { ok: false, message: 'Redroid is already starting. Wait for startup to finish before applying settings.' };
    }

    if (this.restartPromise) return this.restartPromise;

    const restarting = this.restartInternal();
    this.restartPromise = restarting;
    try {
      return await restarting;
    } finally {
      if (this.restartPromise === restarting) this.restartPromise = null;
    }
  }

  private async restartInternal(): Promise<{ ok: boolean; message: string }> {
    const docker = await findDockerPath();
    if (!docker) return { ok: false, message: 'Docker Desktop not found.' };

    try {
      const state = await this.getContainerState(docker);
      if (state) {
        const dataMount = await this.getContainerDataMount(docker);
        if (dataMount?.type !== 'volume' || dataMount.name !== REDROID_DATA_VOLUME) {
          return {
            ok: false,
            message: `Existing Redroid container has an unexpected /data mount (${dataMount?.type ?? 'missing'}). It was left unchanged.`,
          };
        }
        const serial = `127.0.0.1:${this.config.port}`;
        try {
          await adbService.exec(['disconnect', serial], undefined, 6000);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          logHub.push('system', 'warn', 'Redroid', `Could not disconnect ADB before restart: ${message}`);
        }
        await execFileAsync(docker, ['rm', '-f', this.containerName], {
          timeout: 30000,
          windowsHide: true,
        });
      }

      logHub.push('system', 'info', 'Redroid', 'Recreating Redroid with the updated display and GPU settings.');
      const starting = this.startInternal();
      this.startPromise = starting;
      try {
        return await starting;
      } finally {
        if (this.startPromise === starting) this.startPromise = null;
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logHub.push('system', 'error', 'Redroid', `Failed to apply Redroid settings: ${message}`);
      return { ok: false, message };
    }
  }

  private async getContainerState(docker: string): Promise<string | null> {
    try {
      const inspect = await execFileAsync(
        docker,
        ['inspect', '--format', '{{.State.Status}}', this.containerName],
        { timeout: 5000, windowsHide: true }
      );
      return inspect.stdout.trim() || null;
    } catch (err) {
      const stderr = (err as NodeJS.ErrnoException & { stderr?: string }).stderr || '';
      if (new RegExp(`No such object:\\s*${this.containerName}`, 'i').test(stderr)) return null;
      throw err;
    }
  }

  private async getContainerDataMount(
    docker: string
  ): Promise<{ type: string; name: string } | null> {
    const inspect = await execFileAsync(
      docker,
      [
        'inspect',
        '--format',
        '{{range .Mounts}}{{.Destination}}|{{.Type}}|{{.Name}};{{end}}',
        this.containerName,
      ],
      { timeout: 5000, windowsHide: true }
    );
    const entry = inspect.stdout
      .trim()
      .split(';')
      .map((mount) => mount.split('|'))
      .find(([destination]) => destination === '/data');
    if (!entry) return null;
    return { type: entry[1] || '', name: entry[2] || '' };
  }

  async stop(): Promise<{ ok: boolean; message: string }> {
    const docker = await findDockerPath();
    if (!docker) return { ok: false, message: 'Docker not found.' };
    try {
      await execFileAsync(docker, ['stop', this.containerName], { timeout: 15000, windowsHide: true });
      logHub.push('system', 'info', 'Redroid', `Stopped ${this.containerName}`);
      return { ok: true, message: 'Redroid 16 stopped.' };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  async remove(): Promise<{ ok: boolean; message: string }> {
    const docker = await findDockerPath();
    if (!docker) return { ok: false, message: 'Docker not found.' };
    try {
      await execFileAsync(docker, ['rm', '-f', this.containerName], { timeout: 15000, windowsHide: true });
      logHub.push('system', 'info', 'Redroid', `Removed ${this.containerName}`);
      return { ok: true, message: 'Redroid 16 container removed.' };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }
}

export const redroidService = new RedroidService();
