import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  Circle,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  RotateCw,
  Smartphone,
  Square,
  Upload,
  Volume1,
  Volume2,
  Wifi,
} from 'lucide-react';
import type { AndroidInstallResult, DevicePreset, EnvironmentStatus } from '@kmp-emu/shared';
import { ANDROID_PRESETS, findRedroidDisplayPreset } from '../constants/presets';
import { useWebRtcAndroid } from '../hooks/useWebRtcAndroid';
import { classifyDropEvent } from '../utils/dropHelper';

const REDROID_PREVIEW_PRESET_IDS: Record<string, string> = {
  compact: 'pixel-compact',
  standard: 'pixel-8',
  large: 'pixel-11-pro-xl',
  tablet: 'pixel-tablet',
};

interface Props {
  env: EnvironmentStatus | null;
  landscape: boolean;
  largeView: boolean;
  onToggleLandscape: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void;
  onRefreshEnv: () => Promise<void>;
  onOpenDiagnostics: () => void;
  onDetectedGradleProject: (folderName: string) => void;
  onShowScreenshot: (url: string, label: string) => void;
}

interface Ripple {
  id: number;
  xPct: number;
  yPct: number;
}

export const AndroidEmulatorPane: React.FC<Props> = ({
  env,
  landscape,
  largeView,
  onToggleLandscape,
  onNotify,
  onRefreshEnv,
  onOpenDiagnostics,
  onDetectedGradleProject,
  onShowScreenshot,
}) => {
  const [preset, setPreset] = useState<DevicePreset>(ANDROID_PRESETS[0]);
  const [dragOver, setDragOver] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [bootingRedroid, setBootingRedroid] = useState(false);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [deepLinkOpen, setDeepLinkOpen] = useState(false);
  const [deepLinkUri, setDeepLinkUri] = useState('https://');
  const [adbHostPort, setAdbHostPort] = useState('127.0.0.1:5555');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const pointerDownRef = useRef(false);
  const rippleSeq = useRef(0);

  const activeSerial = env?.activeAndroidSerial ?? null;
  const { videoRef, streamState, reconnect, sendInput } = useWebRtcAndroid(activeSerial);

  useEffect(() => {
    const config = env?.redroidConfig;
    if (!config) return;

    const displayPreset = findRedroidDisplayPreset(config.width, config.height, config.dpi);
    const presetId = displayPreset
      ? (REDROID_PREVIEW_PRESET_IDS[displayPreset.profileId] ?? displayPreset.profileId)
      : null;
    const matchingPreset = presetId ? ANDROID_PRESETS.find((item) => item.id === presetId) : undefined;
    if (matchingPreset) {
      setPreset(matchingPreset);
      return;
    }

    setPreset({
      id: 'redroid-custom-display',
      platform: 'android',
      name: `Custom Redroid display (${config.width}×${config.height})`,
      width: config.width,
      height: config.height,
      diagonalInches: Math.hypot(config.width, config.height) / config.dpi,
      notch: 'none',
      cornerRadius: 24,
      safeAreaTop: 20,
      safeAreaBottom: 16,
    });
  }, [env?.redroidConfig.width, env?.redroidConfig.height, env?.redroidConfig.dpi]);

  const previousDisplayConfig = useRef<string | null>(null);
  useEffect(() => {
    const config = env?.redroidConfig;
    if (!config) return;
    const displayConfig = `${config.width}x${config.height}@${config.dpi}`;
    const changed = previousDisplayConfig.current !== null && previousDisplayConfig.current !== displayConfig;
    previousDisplayConfig.current = displayConfig;
    if (!changed || env.redroidState !== 'running' || !activeSerial) return;

    const timer = window.setTimeout(reconnect, 1000);
    return () => window.clearTimeout(timer);
  }, [
    activeSerial,
    env?.redroidConfig.width,
    env?.redroidConfig.height,
    env?.redroidConfig.dpi,
    env?.redroidState,
    reconnect,
  ]);

  const displayW = landscape ? preset.height : preset.width;
  const displayH = landscape ? preset.width : preset.height;
  const deviceScale = Math.min((preset.diagonalInches ?? 6.3) / 6.3, 1.65);
  const baseHeightVh = largeView ? (landscape ? 72 : 82) : landscape ? 48 : 64;
  const baseHeightPx = largeView ? 900 : landscape ? 420 : 660;
  const frameHeight = `min(${baseHeightVh * deviceScale}vh, ${baseHeightPx * deviceScale}px)`;

  const uploadApk = async (file: File) => {
    setInstalling(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/android/install', { method: 'POST', body: form });
      const data = (await res.json()) as AndroidInstallResult;
      if (data.ok) {
        onNotify('success', data.message);
      } else {
        onNotify('error', data.message);
      }
    } catch (err) {
      onNotify('error', `APK upload failed: ${String(err)}`);
    } finally {
      setInstalling(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const classified = await classifyDropEvent(e.dataTransfer);
    if (classified.kind === 'apk') {
      await uploadApk(classified.file);
    } else if (classified.kind === 'ipa') {
      onNotify('error', `Cannot install iOS binary (${classified.fileName}) on Android. Drop an .apk file.`);
    } else if (classified.kind === 'gradle-folder') {
      onDetectedGradleProject(classified.folderName);
    } else if (classified.kind === 'zip' || classified.kind === 'wasm-folder') {
      onNotify('error', 'That looks like a Web/Wasm bundle for the iOS pane. Drop an .apk file onto Android.');
    } else {
      onNotify('error', classified.message);
    }
  };

  const normalizedPos = (clientX: number, clientY: number) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const addRipple = (x: number, y: number) => {
    const id = ++rippleSeq.current;
    setRipples((prev) => [...prev.slice(-4), { id, xPct: x * 100, yPct: y * 100 }]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((r) => r.id !== id));
    }, 400);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!activeSerial) return;
    overlayRef.current?.focus();
    overlayRef.current?.setPointerCapture(e.pointerId);
    pointerDownRef.current = true;
    const { x, y } = normalizedPos(e.clientX, e.clientY);
    addRipple(x, y);
    sendInput({ type: 'touch', action: 'down', x, y });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!pointerDownRef.current || !activeSerial) return;
    const { x, y } = normalizedPos(e.clientX, e.clientY);
    sendInput({ type: 'touch', action: 'move', x, y });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!pointerDownRef.current || !activeSerial) return;
    pointerDownRef.current = false;
    const { x, y } = normalizedPos(e.clientX, e.clientY);
    sendInput({ type: 'touch', action: 'up', x, y });
  };

  const handleWheel = (e: React.WheelEvent) => {
    if (!activeSerial) return;
    const { x, y } = normalizedPos(e.clientX, e.clientY);
    sendInput({ type: 'scroll', x, y, dx: e.deltaX, dy: e.deltaY });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!activeSerial) return;
    if (e.key === 'Backspace') {
      e.preventDefault();
      sendInput({ type: 'key', keycode: 67 });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      sendInput({ type: 'key', keycode: 66 });
    } else if (e.key === 'Escape') {
      e.preventDefault();
      sendInput({ type: 'nav', action: 'back' });
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      sendInput({ type: 'text', value: e.key });
    }
  };

  const triggerNav = async (action: 'home' | 'back' | 'recents' | 'volume_up' | 'volume_down') => {
    if (!sendInput({ type: 'nav', action })) {
      await fetch('/api/android/nav', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
    }
  };

  const handleRotate = async () => {
    const nextLandscape = !landscape;
    onToggleLandscape();
    if (activeSerial) {
      await fetch('/api/android/rotate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ landscape: nextLandscape }),
      });
    }
  };

  const handleScreenshot = async () => {
    if (!activeSerial) return;
    try {
      const res = await fetch('/api/android/screenshot');
      if (!res.ok) throw new Error('Screenshot failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      onShowScreenshot(url, `Android (${activeSerial})`);
    } catch (err) {
      onNotify('error', `Screenshot failed: ${String(err)}`);
    }
  };

  const handleStartRedroid = async () => {
    setBootingRedroid(true);
    try {
      const res = await fetch('/api/env/redroid/start', { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; message: string };
      if (data.ok) {
        onNotify('success', data.message);
        reconnect();
      } else {
        onNotify('error', data.message);
      }
      await onRefreshEnv();
    } catch (err) {
      onNotify('error', String(err));
    } finally {
      setBootingRedroid(false);
    }
  };

  const handleConnectAdb = async () => {
    try {
      const res = await fetch('/api/android/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hostPort: adbHostPort }),
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      onNotify(data.ok ? 'info' : 'error', data.message || 'ADB connect attempted');
      reconnect();
    } catch (err) {
      onNotify('error', String(err));
    }
  };

  const handleSendDeepLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deepLinkUri.trim()) return;
    const res = await fetch('/api/android/deeplink', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uri: deepLinkUri.trim() }),
    });
    if (res.ok) {
      onNotify('success', `Launched deep link: ${deepLinkUri.trim()}`);
      setDeepLinkOpen(false);
    } else {
      onNotify('error', 'Failed to launch deep link');
    }
  };

  return (
    <section
      className="relative flex flex-col h-full min-w-0 bg-slate-900/50 border-r border-slate-800/80"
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
          <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-100">Android 16</span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                  streamState.status === 'streaming'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : streamState.status === 'connecting'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    streamState.status === 'streaming'
                      ? 'bg-emerald-400 animate-pulse'
                      : streamState.status === 'connecting'
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-slate-500'
                  }`}
                />
                {streamState.status === 'streaming'
                  ? 'WebRTC Live'
                  : streamState.status === 'connecting'
                    ? 'Connecting'
                    : 'Offline'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {activeSerial ? `ADB: ${activeSerial}` : 'Redroid Docker / WSL2'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={preset.id}
            title="Approximate device preview proportions"
            onChange={(e) => {
              const found = ANDROID_PRESETS.find((p) => p.id === e.target.value);
              if (found) setPreset(found);
            }}
            className="bg-slate-800 border border-slate-700 text-slate-200 text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-emerald-500"
          >
            {!ANDROID_PRESETS.some((item) => item.id === preset.id) && (
              <option value={preset.id}>{preset.name}</option>
            )}
            {ANDROID_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".apk"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) uploadApk(f);
              e.target.value = '';
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={installing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium transition cursor-pointer"
            title="Install .apk"
          >
            {installing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Install APK
          </button>
        </div>
      </div>

      {/* Device Stage */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 overflow-hidden relative">
        <div className="flex items-center gap-3 max-h-full">
          {/* Device Frame */}
          <div
            className="relative bg-slate-950 border-[6px] border-slate-800 shadow-2xl shadow-black/70 overflow-hidden flex flex-col transition-all duration-200"
            style={{
              aspectRatio: `${displayW} / ${displayH}`,
              height: frameHeight,
              maxHeight: '100%',
              maxWidth: '100%',
              borderRadius: `${preset.cornerRadius}px`,
            }}
          >
            {/* Punch-hole camera */}
            {preset.notch === 'punch-hole' && !landscape && (
              <div className="absolute top-2.5 left-1/2 -translate-x-1/2 z-20 w-3 h-3 rounded-full bg-slate-900 border border-slate-700/70 pointer-events-none" />
            )}

            {/* Video + Touch Overlay */}
            <div
              ref={overlayRef}
              tabIndex={0}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onWheel={handleWheel}
              onKeyDown={handleKeyDown}
              className="relative flex-1 w-full h-full bg-black select-none outline-none cursor-crosshair overflow-hidden"
            >
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-contain pointer-events-none"
              />

              {/* Touch ripples */}
              {ripples.map((r) => (
                <span
                  key={r.id}
                  className="touch-ripple absolute w-6 h-6 rounded-full border-2 border-emerald-400 bg-emerald-400/25 pointer-events-none"
                  style={{ left: `${r.xPct}%`, top: `${r.yPct}%` }}
                />
              ))}

              {/* Offline / Setup Screen */}
              {!activeSerial && (
                <div className="absolute inset-0 bg-gradient-to-b from-slate-900 via-slate-950 to-black p-5 flex flex-col items-center justify-center text-center gap-3 z-10">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-400">
                    <AlertTriangle className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-100">Android Runtime Offline</h3>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                      Start Redroid 16 (Docker/WSL2) or connect an ADB device to stream &amp; drop APKs.
                    </p>
                  </div>

                  {env && (
                    <div className="w-full max-w-[240px] bg-slate-900/90 border border-slate-800 rounded-xl p-2.5 text-left space-y-1.5 text-[11px]">
                      {[env.checks.docker, env.checks.wslBinder, env.checks.adb, env.checks.redroid].map((chk) => (
                        <div key={chk.label} className="flex items-center justify-between gap-2">
                          <span className="text-slate-300 truncate">{chk.label}</span>
                          <span className={chk.ok ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                            {chk.ok ? 'Ready' : 'Action needed'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-col w-full max-w-[240px] gap-2 mt-1">
                    <button
                      onClick={handleStartRedroid}
                      disabled={bootingRedroid || !env?.checks.docker.ok}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold transition cursor-pointer"
                    >
                      {bootingRedroid ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      {bootingRedroid ? 'Booting Redroid 16...' : 'Start Redroid 16'}
                    </button>

                    <div className="flex gap-1.5">
                      <input
                        value={adbHostPort}
                        onChange={(e) => setAdbHostPort(e.target.value)}
                        placeholder="127.0.0.1:5555"
                        className="flex-1 min-w-0 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200"
                      />
                      <button
                        onClick={handleConnectAdb}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                        title="adb connect"
                      >
                        <Wifi className="w-3 h-3" />
                        ADB
                      </button>
                    </div>

                    <button
                      onClick={onOpenDiagnostics}
                      className="text-[11px] text-indigo-400 hover:text-indigo-300 underline underline-offset-2 cursor-pointer"
                    >
                      Open Windows 11 Setup &amp; Diagnostics
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Side Hardware Buttons */}
          <div className="flex flex-col gap-1.5 bg-slate-900/90 border border-slate-800 rounded-xl p-1.5 shadow-lg">
            <button
              onClick={() => triggerNav('back')}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Back"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => triggerNav('home')}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Home"
            >
              <Circle className="w-4 h-4" />
            </button>
            <button
              onClick={() => triggerNav('recents')}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Recents"
            >
              <Square className="w-4 h-4" />
            </button>
            <div className="h-px bg-slate-800 my-0.5" />
            <button
              onClick={() => triggerNav('volume_up')}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Volume Up"
            >
              <Volume2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => triggerNav('volume_down')}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Volume Down"
            >
              <Volume1 className="w-4 h-4" />
            </button>
            <div className="h-px bg-slate-800 my-0.5" />
            <button
              onClick={handleRotate}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 cursor-pointer"
              title="Rotate Portrait / Landscape"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              onClick={handleScreenshot}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Take Screenshot"
            >
              <Camera className="w-4 h-4" />
            </button>
            <button
              onClick={() => setDeepLinkOpen((v) => !v)}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Open Deep Link"
            >
              <Link2 className="w-4 h-4" />
            </button>
            <button
              onClick={reconnect}
              disabled={!activeSerial}
              className="p-2 rounded-lg hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
              title="Reconnect WebRTC Stream"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Deep link popover */}
        {deepLinkOpen && (
          <form
            onSubmit={handleSendDeepLink}
            className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 shadow-xl"
          >
            <input
              value={deepLinkUri}
              onChange={(e) => setDeepLinkUri(e.target.value)}
              placeholder="myapp://screen/1"
              className="w-56 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
            >
              Launch
            </button>
          </form>
        )}
      </div>

      {/* Drag & Drop Overlay */}
      {dragOver && (
        <div className="absolute inset-3 z-40 rounded-2xl border-2 border-dashed border-emerald-400 bg-emerald-950/80 backdrop-blur-sm flex flex-col items-center justify-center text-center p-6 pointer-events-none">
          <Upload className="w-10 h-10 text-emerald-300 mb-3" />
          <p className="text-base font-semibold text-emerald-100">Drop APK or KMP Project</p>
          <p className="text-xs text-emerald-300/80 mt-1">
            Installs &amp; launches .apk on Android 16 via ADB
          </p>
        </div>
      )}
    </section>
  );
};
