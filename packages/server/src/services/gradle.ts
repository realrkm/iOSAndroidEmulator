import { spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { GradleBuildRequest, GradleBuildResult } from '@kmp-emu/shared';
import { logHub } from '../utils/logger.js';
import { adbService } from './adb.js';
import { iosRegistryService } from './iosRegistry.js';

export class GradleService {
  private running = false;

  isRunning(): boolean {
    return this.running;
  }

  private findFilesRecursive(dir: string, predicate: (name: string, fullPath: string) => boolean, maxDepth = 6): string[] {
    if (maxDepth < 0 || !existsSync(dir)) return [];
    const results: string[] = [];
    for (const entry of readdirSync(dir)) {
      if (entry === '.git' || entry === '.gradle' || entry === 'node_modules') continue;
      const full = path.join(dir, entry);
      try {
        const st = statSync(full);
        if (st.isDirectory()) {
          results.push(...this.findFilesRecursive(full, predicate, maxDepth - 1));
        } else if (predicate(entry, full)) {
          results.push(full);
        }
      } catch {
        // ignore unreadable entries
      }
    }
    return results;
  }

  private detectKmpModule(projectPath: string): string {
    for (const candidate of ['composeApp', 'shared', 'app']) {
      if (existsSync(path.join(projectPath, candidate, 'build.gradle.kts')) ||
          existsSync(path.join(projectPath, candidate, 'build.gradle'))) {
        return candidate;
      }
    }
    return 'composeApp';
  }

  private findLatestApk(projectPath: string): string | null {
    const apks = this.findFilesRecursive(
      projectPath,
      (name, full) => name.endsWith('.apk') && full.includes(`${path.sep}outputs${path.sep}apk${path.sep}`),
      7
    );
    if (apks.length === 0) return null;
    apks.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    return apks[0];
  }

  private findWasmDistDir(projectPath: string): string | null {
    const htmls = this.findFilesRecursive(
      projectPath,
      (name, full) =>
        name === 'index.html' &&
        (full.includes('wasmJs') || full.includes('js')) &&
        full.includes('productionExecutable'),
      7
    );
    if (htmls.length > 0) {
      htmls.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      return path.dirname(htmls[0]);
    }
    return null;
  }

  async runBuild(
    req: GradleBuildRequest,
    activeAndroidSerial: string | null,
    onLine: (line: string, stream: 'stdout' | 'stderr') => void
  ): Promise<GradleBuildResult> {
    if (this.running) {
      throw new Error('A Gradle build is already running.');
    }

    const projectPath = path.resolve(req.projectPath);
    if (!existsSync(projectPath)) {
      throw new Error(`Project directory does not exist: ${projectPath}`);
    }

    const gradlew =
      process.platform === 'win32'
        ? path.join(projectPath, 'gradlew.bat')
        : path.join(projectPath, 'gradlew');

    if (!existsSync(gradlew)) {
      throw new Error(`Gradle wrapper not found in ${projectPath} (expected gradlew.bat / gradlew).`);
    }

    const moduleName = this.detectKmpModule(projectPath);
    const tasks: string[] = [];
    if (req.targets.includes('android')) {
      tasks.push(req.androidTask || `:${moduleName}:assembleDebug`);
    }
    if (req.targets.includes('ios')) {
      tasks.push(req.iosTask || `:${moduleName}:wasmJsBrowserDistribution`);
    }
    if (tasks.length === 0) {
      throw new Error('Select at least one target (android or ios).');
    }

    this.running = true;
    const startedAt = Date.now();
    logHub.push('gradle', 'info', 'Gradle', `Running ${tasks.join(' ')} in ${projectPath}`);

    try {
      const exitCode = await new Promise<number>((resolve, reject) => {
        const proc = spawn(gradlew, [...tasks, '--console=plain'], {
          cwd: projectPath,
          shell: process.platform === 'win32',
          windowsHide: true,
        });

        const forward = (stream: 'stdout' | 'stderr') => (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          for (const line of text.split(/\r?\n/)) {
            if (!line.trim()) continue;
            onLine(line, stream);
            logHub.push('gradle', stream === 'stderr' ? 'warn' : 'info', 'Gradle', line);
          }
        };

        proc.stdout.on('data', forward('stdout'));
        proc.stderr.on('data', forward('stderr'));
        proc.on('error', reject);
        proc.on('close', (code) => resolve(code ?? 1));
      });

      const durationMs = Date.now() - startedAt;
      if (exitCode !== 0) {
        return {
          ok: false,
          projectPath,
          exitCode,
          durationMs,
          error: `Gradle exited with code ${exitCode}`,
        };
      }

      let androidApkPath: string | undefined;
      let androidInstall;
      if (req.targets.includes('android')) {
        const foundApk = this.findLatestApk(projectPath);
        if (foundApk) {
          androidApkPath = foundApk;
          if (activeAndroidSerial) {
            androidInstall = await adbService.installAndLaunchApk(foundApk, activeAndroidSerial);
          }
        }
      }

      let iosApp;
      if (req.targets.includes('ios')) {
        const distDir = this.findWasmDistDir(projectPath);
        if (distDir) {
          const folderName = path.basename(projectPath);
          iosApp = iosRegistryService.installFromDirectory(distDir, folderName, 'gradle');
        }
      }

      return {
        ok: true,
        projectPath,
        androidApkPath,
        androidInstall,
        iosApp,
        exitCode: 0,
        durationMs,
      };
    } finally {
      this.running = false;
    }
  }
}

export const gradleService = new GradleService();
