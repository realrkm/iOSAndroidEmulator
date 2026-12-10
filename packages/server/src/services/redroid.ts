import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { RedroidConfig } from '@kmp-emu/shared';
import { logHub } from '../utils/logger.js';
import { adbService } from './adb.js';
import { DEFAULT_REDROID_CONFIG, findDockerPath } from './environment.js';

const execFileAsync = promisify(execFile);
const REDROID_DATA_VOLUME = 'kmp-redroid-data';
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
  private readonly containerName = 'kmp-redroid-android13';
  private startPromise: Promise<{ ok: boolean; message: string }> | null = null;

  getConfig(): RedroidConfig {
    return { ...this.config };
  }

  updateConfig(partial: Partial<RedroidConfig>): RedroidConfig {
    this.config = { ...this.config, ...partial };
    return this.getConfig();
  }

  async start(): Promise<{ ok: boolean; message: string }> {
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

      if (state === 'running' && loadedModules.length > 0) {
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
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        try {
          const boot = await adbService.exec(['shell', 'getprop', 'sys.boot_completed'], serial, 3000);
          const bootStatus = boot.trim();
          lastBootStatus = bootStatus || 'empty response';
          if (bootStatus === '1') {
            logHub.push('android', 'info', 'Redroid', 'Android 13 boot completed.');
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
      }

      if (!bootCompleted) {
        return {
          ok: false,
          message: `Redroid container is running, but Android has not completed boot on ${serial}. Last ADB boot check: ${lastBootStatus}. Check ADB status and the Docker/WSL kernel.`,
        };
      }

      return { ok: true, message: `Redroid 13 started and connected on ${serial}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logHub.push('system', 'error', 'Redroid', `Failed to start Redroid: ${msg}`);
      return { ok: false, message: msg };
    }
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
      return { ok: true, message: 'Redroid 13 stopped.' };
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
      return { ok: true, message: 'Redroid 13 container removed.' };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }
}

export const redroidService = new RedroidService();
