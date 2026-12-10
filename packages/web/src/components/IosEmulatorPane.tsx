import React, { useEffect, useRef, useState } from 'react';
import {
  BatteryCharging,
  Check,
  FolderUp,
  Home,
  Loader2,
  Moon,
  RefreshCw,
  RotateCw,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  Wifi,
  X,
} from 'lucide-react';
import type { DevicePreset, IosAppMetadata } from '@kmp-emu/shared';
import { IOS_PRESETS } from '../constants/presets';
import { classifyDropEvent, type DroppedFileEntry } from '../utils/dropHelper';

interface Props {
  apps: IosAppMetadata[];
  landscape: boolean;
  largeView: boolean;
  onToggleLandscape: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void;
  onDetectedGradleProject: (folderName: string) => void;
  onIosConsoleLog: (level: 'info' | 'warn' | 'error' | 'debug', message: string) => void;
}

export const IosEmulatorPane: React.FC<Props> = ({
  apps,
  landscape,
  largeView,
  onToggleLandscape,
  onNotify,
  onDetectedGradleProject,
  onIosConsoleLog,
}) => {
  const [preset, setPreset] = useState<DevicePreset>(IOS_PRESETS[0]);
  const [activeAppId, setActiveAppId] = useState<string | null>(null);
  const [darkTheme, setDarkTheme] = useState(true);
  const [editMode, setEditMode] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [ipaAlertName, setIpaAlertName] = useState<string | null>(null);
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  );
  const [reloadTick, setReloadTick] = useState(0);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const activeApp = apps.find((a) => a.id === activeAppId) ?? null;

  useEffect(() => {
    const timer = window.setInterval(() => {
      setClockText(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const payload = e.data as { __kmpIosLog?: boolean; level?: string; message?: string };
      if (payload?.__kmpIosLog && typeof payload.message === 'string') {
        const lvl =
          payload.level === 'error' || payload.level === 'warn' || payload.level === 'debug'
            ? payload.level
            : 'info';
        onIosConsoleLog(lvl, payload.message);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onIosConsoleLog]);

  const installZip = async (file: File) => {
    setInstalling(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/ios/install-zip', { method: 'POST', body: form });
      const data = (await res.json()) as { ok: boolean; app?: IosAppMetadata; message?: string };
      if (data.ok && data.app) {
        onNotify('success', `Installed "${data.app.name}" on iOS Springboard`);
        setActiveAppId(data.app.id);
        setReloadTick((t) => t + 1);
        setEditMode(false);
      } else {
        onNotify('error', data.message || 'Failed to install bundle');
      }
    } catch (err) {
      onNotify('error', `Install failed: ${String(err)}`);
    } finally {
      setInstalling(false);
    }
  };

  const installFolder = async (folderName: string, files: DroppedFileEntry[]) => {
    setInstalling(true);
    try {
      const form = new FormData();
      form.append('appName', folderName);
      for (const entry of files) {
        form.append('files', entry.file, entry.relativePath);
      }
      const res = await fetch('/api/ios/install-files', { method: 'POST', body: form });
      const data = (await res.json()) as { ok: boolean; app?: IosAppMetadata; message?: string };
      if (data.ok && data.app) {
        onNotify('success', `Installed "${data.app.name}" from folder`);
        setActiveAppId(data.app.id);
        setReloadTick((t) => t + 1);
        setEditMode(false);
      } else {
        onNotify('error', data.message || 'Failed to install folder');
      }
    } catch (err) {
      onNotify('error', `Folder install failed: ${String(err)}`);
    } finally {
      setInstalling(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const classified = await classifyDropEvent(e.dataTransfer);
    if (classified.kind === 'zip') {
      await installZip(classified.file);
    } else if (classified.kind === 'wasm-folder') {
      await installFolder(classified.folderName, classified.files);
    } else if (classified.kind === 'gradle-folder') {
      onDetectedGradleProject(classified.folderName);
    } else if (classified.kind === 'ipa') {
      setIpaAlertName(classified.fileName);
    } else if (classified.kind === 'apk') {
      onNotify('error', 'That is an Android .apk file. Drop it onto the Android pane instead.');
    } else {
      onNotify('error', classified.message);
    }
  };

  const handleUninstall = async (e: React.MouseEvent, appId: string) => {
    e.stopPropagation();
    await fetch(`/api/ios/apps/${encodeURIComponent(appId)}`, { method: 'DELETE' });
    if (activeAppId === appId) setActiveAppId(null);
    onNotify('info', `Removed ${appId}`);
  };

  const displayW = landscape ? preset.height : preset.width;
  const displayH = landscape ? preset.width : preset.height;
  const deviceScale = Math.min((preset.diagonalInches ?? 6.3) / 6.3, 1.65);
  const baseHeightVh = largeView ? (landscape ? 72 : 82) : landscape ? 48 : 64;
  const baseHeightPx = largeView ? 900 : landscape ? 420 : 660;
  const frameHeight = `min(${baseHeightVh * deviceScale}vh, ${baseHeightPx * deviceScale}px)`;
  const safeTop = landscape ? 18 : preset.safeAreaTop;
  const safeBottom = landscape ? 18 : preset.safeAreaBottom;

  const iframeSrc = activeApp
    ? `${activeApp.entryUrl}?sat=${safeTop}&sab=${safeBottom}&theme=${darkTheme ? 'dark' : 'light'}&v=${reloadTick}`
    : '';

  return (
    <section
      className="relative flex flex-col h-full min-w-0 bg-slate-900/30"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
      }}
      onDrop={handleDrop}
    >
      {/* Pane Header */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-800/80 bg-slate-900/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-100">iOS Wasm Shell</span>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                {activeApp ? activeApp.framework : 'Springboard'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {activeApp ? `${activeApp.name} (${activeApp.bundleId})` : `${apps.length} installed KMP Wasm apps`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={preset.id}
            title="Approximate device preview proportions"
            onChange={(e) => {
              const found = IOS_PRESETS.find((p) => p.id === e.target.value);
              if (found) setPreset(found);
            }}
            className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-indigo-500"
          >
            {!IOS_PRESETS.some((item) => item.id === preset.id) && (
              <option value={preset.id}>{preset.name}</option>
            )}
            {IOS_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <input
            ref={zipInputRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) installZip(f);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => zipInputRef.current?.click()}
            disabled={installing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium transition cursor-pointer"
            title="Install Wasm/JS .zip bundle"
          >
            {installing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Install Wasm
          </button>
        </div>
      </div>

      {/* Device Stage */}
      <div className="flex-1 flex items-center justify-center p-4 overflow-hidden relative">
        <div className="flex items-center gap-3 max-h-full">
          {/* iPhone / iPad Bezel */}
          <div
            className="relative bg-black border-[7px] border-slate-800 shadow-2xl shadow-black/70 overflow-hidden flex flex-col transition-all duration-200"
            style={{
              aspectRatio: `${displayW} / ${displayH}`,
              height: frameHeight,
              maxHeight: '100%',
              maxWidth: '100%',
              borderRadius: `${preset.cornerRadius}px`,
            }}
          >
            {/* Dynamic Island */}
            {preset.notch === 'dynamic-island' && !landscape && (
              <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-30 w-[96px] h-[24px] rounded-full bg-black border border-slate-800/90 flex items-center justify-end pr-2.5 pointer-events-none shadow-md">
                <span className="w-2.5 h-2.5 rounded-full bg-indigo-950 border border-indigo-700/40" />
              </div>
            )}

            {/* Live iOS Status Bar */}
            <div
              className={`absolute top-0 inset-x-0 z-20 px-5 pt-2.5 pb-1 flex items-center justify-between text-[11px] font-semibold pointer-events-none select-none ${
                darkTheme || !activeApp ? 'text-white' : 'text-slate-900'
              }`}
            >
              <span>{clockText}</span>
              <div className="flex items-center gap-1.5">
                <Wifi className="w-3 h-3" />
                <BatteryCharging className="w-3.5 h-3.5" />
              </div>
            </div>

            {/* Screen Content: Active App Iframe OR Springboard */}
            {activeApp ? (
              <iframe
                key={`${activeApp.id}-${reloadTick}`}
                src={iframeSrc}
                title={activeApp.name}
                className="w-full h-full border-0 bg-slate-950"
                sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups"
              />
            ) : (
              <div
                className="w-full h-full flex flex-col justify-between p-5 pt-14 pb-8 select-none overflow-y-auto"
                style={{
                  background:
                    'radial-gradient(circle at 20% 15%, rgba(99, 102, 241, 0.42), transparent 55%), radial-gradient(circle at 85% 75%, rgba(236, 72, 153, 0.32), transparent 55%), linear-gradient(170deg, #0b1120 0%, #111827 100%)',
                }}
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300/80">
                      Springboard
                    </span>
                    <button
                      onClick={() => setEditMode((v) => !v)}
                      className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                    >
                      {editMode ? (
                        <span className="inline-flex items-center gap-1">
                          <Check className="w-3 h-3" /> Done
                        </span>
                      ) : (
                        'Edit'
                      )}
                    </button>
                  </div>

                  {/* App Grid */}
                  <div className="grid grid-cols-4 gap-3.5">
                    {apps.map((app) => (
                      <div key={app.id} className="relative flex flex-col items-center gap-1.5 group">
                        {editMode && app.sourceType !== 'builtin' && (
                          <button
                            onClick={(e) => handleUninstall(e, app.id)}
                            className="absolute -top-1.5 -left-1 z-10 w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center shadow-md cursor-pointer"
                            title="Uninstall"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                        <button
                          onClick={() => {
                            if (!editMode) setActiveAppId(app.id);
                          }}
                          className="w-13 h-13 rounded-[14px] shadow-lg flex items-center justify-center text-white font-bold text-base transition-transform active:scale-90 group-hover:scale-105 cursor-pointer border border-white/15"
                          style={{ backgroundColor: app.iconColor }}
                        >
                          {app.iconText}
                        </button>
                        <span className="text-[10px] font-medium text-slate-100 text-center leading-tight line-clamp-1 w-full">
                          {app.name}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Drop Hint Dock */}
                <div className="mt-4 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 p-3 text-center">
                  <div className="flex items-center justify-center gap-1.5 text-xs font-medium text-white">
                    <FolderUp className="w-4 h-4 text-indigo-300" />
                    Drop Wasm .zip or build folder here
                  </div>
                  <p className="text-[10px] text-slate-300 mt-1">
                    Installs Compose Multiplatform web/wasm builds onto this iPhone shell
                  </p>
                </div>
              </div>
            )}

            {/* Home Indicator Bar (click to go Home) */}
            <button
              onClick={() => {
                setEditMode(false);
                setActiveAppId(null);
              }}
              className="absolute bottom-1.5 left-1/2 -translate-x-1/2 z-30 w-28 h-4 flex items-end justify-center pb-1 group cursor-pointer"
              title="Tap Home Indicator to return to Springboard"
            >
              <span className="w-24 h-1 rounded-full bg-white/60 group-hover:bg-white transition-all" />
            </button>
          </div>

          {/* Side iOS Controls */}
          <div className="flex flex-col gap-1.5 bg-slate-900/90 border border-slate-800 rounded-xl p-1.5 shadow-lg">
            <button
              onClick={() => setActiveAppId(null)}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              title="Home / Springboard"
            >
              <Home className="w-4 h-4" />
            </button>
            <button
              onClick={() => setDarkTheme((d) => !d)}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              title={darkTheme ? 'Switch to Light Appearance' : 'Switch to Dark Appearance'}
            >
              {darkTheme ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              onClick={onToggleLandscape}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              title="Rotate Portrait / Landscape"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              onClick={() => setReloadTick((t) => t + 1)}
              disabled={!activeApp}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Reload Active App"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            {activeApp && activeApp.sourceType !== 'builtin' && (
              <button
                onClick={(e) => handleUninstall(e, activeApp.id)}
                className="p-2 rounded-lg hover:bg-rose-950/70 text-rose-400 cursor-pointer"
                title="Uninstall Active App"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div className="absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-indigo-400 bg-indigo-950/80 backdrop-blur-sm flex flex-col items-center justify-center text-center p-6 pointer-events-none">
          <Upload className="w-10 h-10 text-indigo-300 mb-3" />
          <p className="text-base font-semibold text-indigo-100">Drop KMP Wasm Bundle or Project</p>
          <p className="text-xs text-indigo-300/80 mt-1">
            Accepts wasmJsBrowserDistribution .zip, build folder, or KMP Gradle project
          </p>
        </div>
      )}

      {/* Native .ipa Explanation Modal */}
      {ipaAlertName && (
        <div className="absolute inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-5">
          <div className="max-w-sm w-full bg-slate-900 border border-slate-700 rounded-2xl p-5 shadow-2xl space-y-3">
            <h3 className="text-sm font-semibold text-white">Native .ipa Cannot Run Directly on Windows 11</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              You dropped <code className="text-indigo-300">{ipaAlertName}</code>. Native iOS Mach-O binaries require
              Apple&apos;s macOS/Xcode frameworks.
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              To test your Kotlin Multiplatform UI here on Windows, drop your{' '}
              <code className="text-indigo-300">wasmJsBrowserDistribution</code> <strong>.zip / folder</strong> or open
              the <strong>KMP Gradle Runner</strong> tab below to build &amp; deploy automatically.
            </p>
            <div className="flex justify-end pt-1">
              <button
                onClick={() => setIpaAlertName(null)}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
