import AdmZip from 'adm-zip';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { IosAppMetadata, IosFramework } from '@kmp-emu/shared';
import { logHub } from '../utils/logger.js';

const APP_COLORS = [
  '#6366f1',
  '#ec4899',
  '#10b981',
  '#f59e0b',
  '#3b82f6',
  '#8b5cf6',
  '#06b6d4',
  '#ef4444',
];

function pickColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return APP_COLORS[hash % APP_COLORS.length];
}

function makeIconText(name: string): string {
  const words = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return 'KM';
}

function sanitizeId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || `app-${Date.now()}`;
}

const BUILTIN_DEMO_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
  <title>KMP Showcase</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
      background: linear-gradient(165deg, #0f172a 0%, #1e1b4b 55%, #090d16 100%);
      color: #f8fafc;
      min-height: 100vh;
      padding: calc(var(--safe-area-inset-top, 48px) + 12px) 18px calc(var(--safe-area-inset-bottom, 34px) + 18px);
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      align-self: flex-start;
      padding: 5px 10px;
      border-radius: 999px;
      background: rgba(99, 102, 241, 0.2);
      border: 1px solid rgba(129, 140, 248, 0.35);
      color: #c7d2fe;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.03em;
    }
    h1 { margin: 0; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; }
    p { margin: 0; font-size: 13px; color: #94a3b8; line-height: 1.45; }
    .card {
      background: rgba(15, 23, 42, 0.65);
      border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 18px;
      padding: 16px;
      backdrop-filter: blur(16px);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .counter-val {
      font-size: 40px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      color: #a5b4fc;
    }
    .row { display: flex; gap: 10px; }
    button {
      flex: 1;
      border: none;
      border-radius: 12px;
      padding: 12px 14px;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: transform 0.08s ease, opacity 0.15s ease;
    }
    button:active { transform: scale(0.96); }
    .btn-primary { background: #6366f1; color: white; }
    .btn-secondary { background: rgba(148, 163, 184, 0.18); color: #e2e8f0; }
    .hint {
      margin-top: auto;
      font-size: 11px;
      color: #64748b;
      text-align: center;
    }
  </style>
</head>
<body>
  <span class="badge">Compose Multiplatform • iOS Wasm Shell</span>
  <h1>KMP Sample App</h1>
  <p>Drag &amp; drop a <strong>wasmJsBrowserDistribution</strong> .zip, build folder, or KMP Gradle project onto this iPhone frame to install your own app.</p>

  <div class="card">
    <div style="font-size: 12px; color: #94a3b8; font-weight: 600;">SHARED STATE COUNTER</div>
    <div class="counter-val" id="count">0</div>
    <div class="row">
      <button class="btn-secondary" onclick="update(-1)">-1</button>
      <button class="btn-primary" onclick="update(1)">Tap +1</button>
    </div>
  </div>

  <div class="card">
    <div style="font-size: 12px; color: #94a3b8; font-weight: 600;">SAFE-AREA &amp; CONSOLE BRIDGE</div>
    <div id="metrics" style="font-size: 12px; color: #cbd5e1; font-family: ui-monospace, monospace;"></div>
    <button class="btn-secondary" onclick="emitTestLog()">Emit Console Log</button>
  </div>

  <div class="hint">Tap or drag the Home Indicator bar below to return to Springboard</div>

  <script>
    let count = Number(localStorage.getItem('kmp_demo_count') || 0);
    const el = document.getElementById('count');
    const metrics = document.getElementById('metrics');
    el.textContent = String(count);

    function renderMetrics() {
      const style = getComputedStyle(document.documentElement);
      const sat = style.getPropertyValue('--safe-area-inset-top') || '0px';
      const sab = style.getPropertyValue('--safe-area-inset-bottom') || '0px';
      metrics.textContent = 'Viewport: ' + window.innerWidth + 'x' + window.innerHeight + ' | Insets: ' + sat.trim() + ' / ' + sab.trim();
    }
    renderMetrics();
    window.addEventListener('resize', renderMetrics);

    function update(delta) {
      count += delta;
      localStorage.setItem('kmp_demo_count', String(count));
      el.textContent = String(count);
      console.log('[KmpShowcase] counter updated ->', count);
    }

    function emitTestLog() {
      console.info('[KmpShowcase] Platform: iOS Wasm Shell | Time:', new Date().toLocaleTimeString());
    }
  </script>
</body>
</html>`;

export class IosRegistryService {
  private appsDir = '';
  private registryFile = '';
  private apps: IosAppMetadata[] = [];

  init(rootDir: string): void {
    this.appsDir = path.join(rootDir, 'data', 'ios-apps');
    this.registryFile = path.join(this.appsDir, 'registry.json');
    if (!existsSync(this.appsDir)) {
      mkdirSync(this.appsDir, { recursive: true });
    }
    if (existsSync(this.registryFile)) {
      try {
        this.apps = JSON.parse(readFileSync(this.registryFile, 'utf8')) as IosAppMetadata[];
      } catch {
        this.apps = [];
      }
    }
    this.ensureBuiltinApp();
  }

  private ensureBuiltinApp(): void {
    const builtinId = 'kmp-showcase';
    const existing = this.apps.find((a) => a.id === builtinId);
    const appDir = path.join(this.appsDir, builtinId);
    if (!existsSync(appDir)) {
      mkdirSync(appDir, { recursive: true });
    }
    const indexPath = path.join(appDir, 'index.html');
    if (!existsSync(indexPath)) {
      writeFileSync(indexPath, BUILTIN_DEMO_HTML, 'utf8');
    }
    if (!existing) {
      this.apps.unshift({
        id: builtinId,
        name: 'KMP Demo',
        bundleId: 'com.kmp.demo.showcase',
        framework: 'compose-wasm',
        entryUrl: `/ios-apps/${builtinId}/index.html`,
        iconText: 'KM',
        iconColor: '#6366f1',
        installedAt: new Date().toISOString(),
        sizeBytes: Buffer.byteLength(BUILTIN_DEMO_HTML, 'utf8'),
        sourceType: 'builtin',
      });
      this.save();
    }
  }

  private save(): void {
    writeFileSync(this.registryFile, JSON.stringify(this.apps, null, 2), 'utf8');
  }

  listApps(): IosAppMetadata[] {
    return [...this.apps];
  }

  getAppDir(appId: string): string {
    return path.join(this.appsDir, sanitizeId(appId));
  }

  removeApp(appId: string): boolean {
    const idx = this.apps.findIndex((a) => a.id === appId);
    if (idx === -1) return false;
    this.apps.splice(idx, 1);
    const dir = this.getAppDir(appId);
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
    this.save();
    logHub.push('ios', 'info', 'Springboard', `Uninstalled iOS app "${appId}"`);
    return true;
  }

  installFromZip(
    zipPath: string,
    originalName: string,
    sourceType: 'zip' | 'gradle' = 'zip',
    preferredName?: string
  ): IosAppMetadata {
    const zip = new AdmZip(zipPath);
    const baseName = preferredName || originalName.replace(/\.zip$/i, '');
    const appId = sanitizeId(baseName);
    const targetDir = this.getAppDir(appId);

    if (existsSync(targetDir)) {
      rmSync(targetDir, { recursive: true, force: true });
    }
    mkdirSync(targetDir, { recursive: true });

    let totalBytes = 0;
    for (const entry of zip.getEntries()) {
      const normalized = entry.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!normalized || normalized.includes('..')) continue;
      const destPath = path.resolve(targetDir, normalized);
      if (!destPath.startsWith(path.resolve(targetDir))) continue;

      if (entry.isDirectory) {
        mkdirSync(destPath, { recursive: true });
      } else {
        mkdirSync(path.dirname(destPath), { recursive: true });
        const data = entry.getData();
        totalBytes += data.length;
        writeFileSync(destPath, data);
      }
    }

    return this.finalizeInstall(appId, baseName, targetDir, totalBytes, sourceType);
  }

  installFromDirectory(
    sourceDir: string,
    appName: string,
    sourceType: 'folder' | 'gradle' = 'folder'
  ): IosAppMetadata {
    const appId = sanitizeId(appName);
    const targetDir = this.getAppDir(appId);
    if (existsSync(targetDir)) {
      rmSync(targetDir, { recursive: true, force: true });
    }
    mkdirSync(targetDir, { recursive: true });

    const totalBytes = this.copyRecursive(sourceDir, targetDir);
    return this.finalizeInstall(appId, appName, targetDir, totalBytes, sourceType);
  }

  installFromUploadedFiles(
    files: Array<{ relativePath: string; buffer: Buffer }>,
    appName: string
  ): IosAppMetadata {
    const appId = sanitizeId(appName);
    const targetDir = this.getAppDir(appId);
    if (existsSync(targetDir)) {
      rmSync(targetDir, { recursive: true, force: true });
    }
    mkdirSync(targetDir, { recursive: true });

    let totalBytes = 0;
    for (const f of files) {
      const rel = f.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || rel.includes('..')) continue;
      const dest = path.resolve(targetDir, rel);
      if (!dest.startsWith(path.resolve(targetDir))) continue;
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, f.buffer);
      totalBytes += f.buffer.length;
    }

    return this.finalizeInstall(appId, appName, targetDir, totalBytes, 'folder');
  }

  private copyRecursive(src: string, dest: string): number {
    let bytes = 0;
    for (const entry of readdirSync(src)) {
      const s = path.join(src, entry);
      const d = path.join(dest, entry);
      const st = statSync(s);
      if (st.isDirectory()) {
        mkdirSync(d, { recursive: true });
        bytes += this.copyRecursive(s, d);
      } else {
        const data = readFileSync(s);
        bytes += data.length;
        writeFileSync(d, data);
      }
    }
    return bytes;
  }

  private finalizeInstall(
    appId: string,
    fallbackName: string,
    targetDir: string,
    sizeBytes: number,
    sourceType: IosAppMetadata['sourceType']
  ): IosAppMetadata {
    const entryRelative = this.findEntryHtml(targetDir);
    if (!entryRelative) {
      rmSync(targetDir, { recursive: true, force: true });
      throw new Error(
        'No index.html found in uploaded bundle. For iOS on Windows, upload a Compose Multiplatform Wasm/JS build folder or .zip containing index.html.'
      );
    }

    const htmlContent = readFileSync(path.join(targetDir, entryRelative), 'utf8');
    const titleMatch = htmlContent.match(/<title>([^<]+)<\/title>/i);
    const displayName = (titleMatch?.[1]?.trim() || fallbackName || appId).slice(0, 32);
    const framework = this.detectFramework(targetDir, htmlContent);

    const metadata: IosAppMetadata = {
      id: appId,
      name: displayName,
      bundleId: `com.kmp.wasm.${appId.replace(/[^a-z0-9]/g, '')}`,
      framework,
      entryUrl: `/ios-apps/${appId}/${entryRelative.replace(/\\/g, '/')}`,
      iconText: makeIconText(displayName),
      iconColor: pickColor(appId),
      installedAt: new Date().toISOString(),
      sizeBytes,
      sourceType,
    };

    const existingIdx = this.apps.findIndex((a) => a.id === appId);
    if (existingIdx >= 0) {
      this.apps[existingIdx] = metadata;
    } else {
      this.apps.unshift(metadata);
    }
    this.save();

    logHub.push(
      'ios',
      'info',
      'Installer',
      `Installed "${metadata.name}" (${metadata.framework}, ${(sizeBytes / 1024).toFixed(1)} KB)`
    );
    return metadata;
  }

  private findEntryHtml(dir: string, prefix = ''): string | null {
    const direct = path.join(dir, 'index.html');
    if (existsSync(direct)) {
      return prefix ? `${prefix}/index.html` : 'index.html';
    }
    // Check nested directories up to depth 3 (common when zipping a folder like productionExecutable/)
    if (prefix.split('/').filter(Boolean).length >= 3) return null;
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        const found = this.findEntryHtml(full, prefix ? `${prefix}/${entry}` : entry);
        if (found) return found;
      }
    }
    return null;
  }

  private detectFramework(dir: string, html: string): IosFramework {
    const files = this.listAllFiles(dir);
    if (files.some((f) => f.endsWith('.wasm')) || html.includes('skiko') || html.includes('wasm')) {
      return 'compose-wasm';
    }
    if (files.some((f) => f.includes('composeApp') || f.endsWith('.mjs') || f.endsWith('.js'))) {
      return 'compose-js';
    }
    return 'web';
  }

  private listAllFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        out.push(...this.listAllFiles(full));
      } else {
        out.push(entry.toLowerCase());
      }
    }
    return out;
  }

  buildInjectedHtml(rawHtml: string, safeTop: number, safeBottom: number, theme: 'dark' | 'light'): string {
    const bridgeScript = `
<script data-kmp-ios-bridge="true">
(function() {
  var root = document.documentElement;
  root.style.setProperty('--safe-area-inset-top', '${safeTop}px');
  root.style.setProperty('--safe-area-inset-bottom', '${safeBottom}px');
  root.style.setProperty('color-scheme', '${theme}');

  function sendLog(level, args) {
    try {
      var text = Array.prototype.slice.call(args).map(function(a) {
        if (typeof a === 'string') return a;
        try { return JSON.stringify(a); } catch (e) { return String(a); }
      }).join(' ');
      window.parent.postMessage({ __kmpIosLog: true, level: level, message: text }, '*');
    } catch (e) {}
  }

  ['log', 'info', 'warn', 'error', 'debug'].forEach(function(fn) {
    var orig = console[fn];
    console[fn] = function() {
      sendLog(fn === 'log' ? 'info' : fn, arguments);
      if (orig) return orig.apply(console, arguments);
    };
  });

  window.addEventListener('error', function(e) {
    sendLog('error', [e.message + ' (' + (e.filename || '') + ':' + (e.lineno || 0) + ')']);
  });
  window.addEventListener('unhandledrejection', function(e) {
    sendLog('error', ['UnhandledPromiseRejection:', e.reason]);
  });
})();
</script>`;

    if (rawHtml.includes('</head>')) {
      return rawHtml.replace('</head>', `${bridgeScript}\n</head>`);
    }
    return `${bridgeScript}\n${rawHtml}`;
  }
}

export const iosRegistryService = new IosRegistryService();
