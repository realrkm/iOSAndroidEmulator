import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Hammer,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Square,
  Terminal,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  EnvironmentStatus,
  GradleBuildResult,
  LogEntry,
  LogSource,
  Platform,
  RedroidConfig,
} from '@kmp-emu/shared';
import type { GradleLine } from '../hooks/useWorkbenchEvents';
import {
  findRedroidDisplayPreset,
  getRedroidProfileDimensions,
  REDROID_DISPLAY_PROFILES,
  REDROID_RESOLUTION_PRESETS,
} from '../constants/presets';

export type DrawerTab = 'logs' | 'gradle' | 'diagnostics';

interface Props {
  open: boolean;
  activeTab: DrawerTab;
  onChangeOpen: (open: boolean) => void;
  onChangeTab: (tab: DrawerTab) => void;
  env: EnvironmentStatus | null;
  logs: LogEntry[];
  gradleLines: GradleLine[];
  lastGradleResult: GradleBuildResult | null;
  suggestedProjectName: string | null;
  onClearLogs: () => void;
  onClearGradleLines: () => void;
  onRefreshEnv: () => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', message: string) => void;
}

export const WorkbenchDrawer: React.FC<Props> = ({
  open,
  activeTab,
  onChangeOpen,
  onChangeTab,
  env,
  logs,
  gradleLines,
  lastGradleResult,
  suggestedProjectName,
  onClearLogs,
  onClearGradleLines,
  onRefreshEnv,
  onNotify,
}) => {
  const [sourceFilter, setSourceFilter] = useState<'all' | LogSource>('all');
  const [search, setSearch] = useState('');
  const [projectPath, setProjectPath] = useState(() => localStorage.getItem('kmp_last_project_path') || '');
  const [targets, setTargets] = useState<Platform[]>(['android', 'ios']);
  const [androidTask, setAndroidTask] = useState('');
  const [iosTask, setIosTask] = useState('');
  const [building, setBuilding] = useState(false);
  const [redroidBusy, setRedroidBusy] = useState(false);
  const [redroidSettings, setRedroidSettings] = useState({
    width: '720',
    height: '1600',
    dpi: '320',
    gpuMode: 'guest' as RedroidConfig['gpuMode'],
  });
  const [displayProfile, setDisplayProfile] = useState('custom');
  const [resolutionPreset, setResolutionPreset] = useState('custom');

  const logsEndRef = useRef<HTMLDivElement | null>(null);
  const gradleEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!env) return;
    setRedroidSettings({
      width: String(env.redroidConfig.width),
      height: String(env.redroidConfig.height),
      dpi: String(env.redroidConfig.dpi),
      gpuMode: env.redroidConfig.gpuMode,
    });
    const displayPreset = findRedroidDisplayPreset(
      env.redroidConfig.width,
      env.redroidConfig.height,
      env.redroidConfig.dpi
    );
    setDisplayProfile(displayPreset?.profileId ?? 'custom');
    setResolutionPreset(displayPreset?.resolutionId ?? 'custom');
  }, [
    env?.redroidConfig.width,
    env?.redroidConfig.height,
    env?.redroidConfig.dpi,
    env?.redroidConfig.gpuMode,
  ]);

  const selectDisplayProfile = (profileId: string) => {
    setDisplayProfile(profileId);
    if (profileId === 'custom') {
      setResolutionPreset('custom');
      return;
    }

    const profile = REDROID_DISPLAY_PROFILES.find((item) => item.id === profileId);
    if (!profile) return;
    const resolution = REDROID_RESOLUTION_PRESETS.find((item) => item.id === resolutionPreset) ??
      REDROID_RESOLUTION_PRESETS.find((item) => item.id === 'hd');
    if (!resolution) return;

    setResolutionPreset(resolution.id);
    const dimensions = getRedroidProfileDimensions(profile, resolution.longEdge);
    setRedroidSettings((current) => ({
      ...current,
      width: String(dimensions.width),
      height: String(dimensions.height),
      dpi: String(dimensions.dpi),
    }));
  };

  const selectResolutionPreset = (resolutionId: string) => {
    setResolutionPreset(resolutionId);
    if (resolutionId === 'custom') return;

    const resolution = REDROID_RESOLUTION_PRESETS.find((item) => item.id === resolutionId);
    const profile =
      REDROID_DISPLAY_PROFILES.find((item) => item.id === displayProfile) ??
      REDROID_DISPLAY_PROFILES.find((item) => item.id === 'standard');
    if (!resolution || !profile) return;

    setDisplayProfile(profile.id);
    const dimensions = getRedroidProfileDimensions(profile, resolution.longEdge);
    setRedroidSettings((current) => ({
      ...current,
      width: String(dimensions.width),
      height: String(dimensions.height),
      dpi: String(dimensions.dpi),
    }));
  };

  useEffect(() => {
    if (open && activeTab === 'logs') {
      logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs.length, open, activeTab]);

  useEffect(() => {
    if (open && activeTab === 'gradle') {
      gradleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [gradleLines.length, open, activeTab]);

  const filteredLogs = logs.filter((entry) => {
    if (sourceFilter !== 'all' && entry.source !== sourceFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.tag.toLowerCase().includes(q) ||
        entry.source.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const toggleTarget = (t: Platform) => {
    setTargets((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]));
  };

  const runGradleBuild = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectPath.trim()) {
      onNotify('error', 'Enter the local Windows path to your KMP Gradle project.');
      return;
    }
    if (targets.length === 0) {
      onNotify('error', 'Select at least one target (Android or iOS Wasm).');
      return;
    }
    localStorage.setItem('kmp_last_project_path', projectPath.trim());
    onClearGradleLines();
    setBuilding(true);
    try {
      const res = await fetch('/api/gradle/build', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectPath: projectPath.trim(),
          targets,
          androidTask: androidTask.trim() || undefined,
          iosTask: iosTask.trim() || undefined,
        }),
      });
      const data = (await res.json()) as GradleBuildResult & { message?: string };
      if (res.ok && data.ok) {
        onNotify('success', `Gradle build succeeded in ${(data.durationMs / 1000).toFixed(1)}s`);
      } else {
        onNotify('error', data.error || data.message || 'Gradle build failed');
      }
    } catch (err) {
      onNotify('error', String(err));
    } finally {
      setBuilding(false);
    }
  };

  const controlRedroid = async (action: 'start' | 'stop') => {
    setRedroidBusy(true);
    try {
      const res = await fetch(`/api/env/redroid/${action}`, { method: 'POST' });
      const data = (await res.json()) as { ok: boolean; message: string };
      onNotify(data.ok ? 'success' : 'error', data.message);
      await onRefreshEnv();
    } catch (err) {
      onNotify('error', String(err));
    } finally {
      setRedroidBusy(false);
    }
  };

  const applyRedroidSettings = async (event: React.FormEvent) => {
    event.preventDefault();
    setRedroidBusy(true);
    try {
      const res = await fetch('/api/env/redroid/reconfigure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          width: Number(redroidSettings.width),
          height: Number(redroidSettings.height),
          dpi: Number(redroidSettings.dpi),
          gpuMode: redroidSettings.gpuMode,
        }),
      });
      const data = (await res.json()) as { ok: boolean; message: string };
      onNotify(data.ok ? 'success' : 'error', data.message);
      await onRefreshEnv();
    } catch (err) {
      onNotify('error', String(err));
    } finally {
      setRedroidBusy(false);
    }
  };

  const toggleArmTranslation = async () => {
    if (!env) return;
    await fetch('/api/env/redroid/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ armTranslation: !env.redroidConfig.armTranslation }),
    });
    await onRefreshEnv();
  };

  const copyCommand = async (cmd: string) => {
    await navigator.clipboard.writeText(cmd);
    onNotify('info', 'Copied command to clipboard');
  };

  return (
    <div className="border-t border-slate-800 bg-slate-950 flex flex-col shrink-0">
      {/* Drawer Header / Tabs */}
      <div className="flex items-center justify-between px-4 h-10 bg-slate-900/90 border-b border-slate-800/80">
        <div className="flex items-center gap-1">
          <button
            onClick={() => {
              onChangeTab('logs');
              onChangeOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
              open && activeTab === 'logs'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            Unified Logs
            <span className="ml-1 px-1.5 py-0.2 rounded-full bg-slate-800 text-[10px] text-slate-300">
              {logs.length}
            </span>
          </button>

          <button
            onClick={() => {
              onChangeTab('gradle');
              onChangeOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
              open && activeTab === 'gradle'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Hammer className="w-3.5 h-3.5" />
            KMP Gradle Runner
            {building && <Loader2 className="w-3 h-3 animate-spin text-indigo-400" />}
          </button>

          <button
            onClick={() => {
              onChangeTab('diagnostics');
              onChangeOpen(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium cursor-pointer transition ${
              open && activeTab === 'diagnostics'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            Setup &amp; Diagnostics
            {env && !env.checks.redroid.ok && (
              <span className="w-2 h-2 rounded-full bg-amber-400" />
            )}
          </button>
        </div>

        <button
          onClick={() => onChangeOpen(!open)}
          className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200 cursor-pointer"
          title={open ? 'Collapse Drawer' : 'Expand Drawer'}
        >
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </button>
      </div>

      {/* Drawer Content */}
      {open && (
        <div className="h-64 overflow-hidden flex flex-col">
          {activeTab === 'logs' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-slate-800/70 bg-slate-900/40">
                <div className="flex items-center gap-1">
                  {(['all', 'android', 'ios', 'gradle', 'system'] as const).map((src) => (
                    <button
                      key={src}
                      onClick={() => setSourceFilter(src)}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium capitalize cursor-pointer ${
                        sourceFilter === src
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-800/70 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2">
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter logs..."
                    className="w-48 bg-slate-900 border border-slate-700 rounded-md px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    onClick={onClearLogs}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    Clear
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-2 font-mono text-[11px] space-y-1">
                {filteredLogs.length === 0 ? (
                  <div className="text-slate-500 py-8 text-center">
                    No log entries yet. Android logcat and iOS Wasm console logs appear here automatically.
                  </div>
                ) : (
                  filteredLogs.map((log) => (
                    <div key={log.id} className="flex items-start gap-2 leading-relaxed">
                      <span className="text-slate-600 shrink-0">
                        {new Date(log.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        className={`px-1.5 rounded text-[10px] uppercase font-semibold shrink-0 ${
                          log.source === 'android'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : log.source === 'ios'
                              ? 'bg-indigo-500/15 text-indigo-300'
                              : log.source === 'gradle'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {log.source}
                      </span>
                      <span className="text-slate-400 shrink-0">[{log.tag}]</span>
                      <span
                        className={
                          log.level === 'error'
                            ? 'text-rose-400 break-all'
                            : log.level === 'warn'
                              ? 'text-amber-300 break-all'
                              : 'text-slate-200 break-all'
                        }
                      >
                        {log.message}
                      </span>
                    </div>
                  ))
                )}
                <div ref={logsEndRef} />
              </div>
            </div>
          )}

          {activeTab === 'gradle' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <form
                onSubmit={runGradleBuild}
                className="flex flex-wrap items-center gap-2 px-4 py-2.5 border-b border-slate-800/70 bg-slate-900/40"
              >
                <input
                  value={projectPath}
                  onChange={(e) => setProjectPath(e.target.value)}
                  placeholder={
                    suggestedProjectName
                      ? `Paste full path to "${suggestedProjectName}" (e.g. D:\\Projects\\MyKmpApp)`
                      : 'Local KMP Project Path (e.g. D:\\Projects\\MyKmpApp)'
                  }
                  className="flex-1 min-w-[260px] bg-slate-900 border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                />

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer px-2">
                  <input
                    type="checkbox"
                    checked={targets.includes('android')}
                    onChange={() => toggleTarget('android')}
                    className="accent-emerald-500"
                  />
                  Android (.apk)
                </label>

                <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer px-2">
                  <input
                    type="checkbox"
                    checked={targets.includes('ios')}
                    onChange={() => toggleTarget('ios')}
                    className="accent-indigo-500"
                  />
                  iOS Wasm
                </label>

                <input
                  value={androidTask}
                  onChange={(e) => setAndroidTask(e.target.value)}
                  placeholder=":composeApp:assembleDebug"
                  className="w-44 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-300"
                  title="Optional custom Android Gradle task"
                />

                <input
                  value={iosTask}
                  onChange={(e) => setIosTask(e.target.value)}
                  placeholder=":composeApp:wasmJsBrowserDistribution"
                  className="w-52 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-slate-300"
                  title="Optional custom Wasm Gradle task"
                />

                <button
                  type="submit"
                  disabled={building}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {building ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                  Build &amp; Deploy
                </button>
              </form>

              <div className="flex-1 overflow-y-auto px-4 py-2 font-mono text-[11px] space-y-0.5 bg-black/40">
                {suggestedProjectName && !projectPath && (
                  <div className="text-indigo-300 mb-2">
                    Detected dropped KMP folder &quot;{suggestedProjectName}&quot;. Browser security hides full disk
                    paths—paste the folder path above and click Build &amp; Deploy.
                  </div>
                )}
                {gradleLines.length === 0 ? (
                  <div className="text-slate-500 py-8 text-center">
                    Enter your Kotlin Multiplatform project directory above to compile and auto-deploy to both panes.
                  </div>
                ) : (
                  gradleLines.map((gl, idx) => (
                    <div
                      key={idx}
                      className={gl.stream === 'stderr' ? 'text-amber-300' : 'text-slate-300'}
                    >
                      {gl.line}
                    </div>
                  ))
                )}
                {lastGradleResult && (
                  <div
                    className={`mt-2 pt-2 border-t border-slate-800 ${
                      lastGradleResult.ok ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {lastGradleResult.ok
                      ? `Build finished in ${(lastGradleResult.durationMs / 1000).toFixed(1)}s.`
                      : `Build failed: ${lastGradleResult.error}`}
                  </div>
                )}
                <div ref={gradleEndRef} />
              </div>
            </div>
          )}

          {activeTab === 'diagnostics' && (
            <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Windows 11 Preflight Checks
                  </h4>
                  <button
                    onClick={onRefreshEnv}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" /> Re-check
                  </button>
                </div>

                {env &&
                  Object.values(env.checks).map((chk) => (
                    <div
                      key={chk.label}
                      className="flex items-start gap-2.5 p-2.5 rounded-xl bg-slate-900 border border-slate-800"
                    >
                      {chk.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-slate-100">{chk.label}</div>
                        <div className="text-[11px] text-slate-400 break-words">{chk.detail}</div>
                        {chk.fixHint && (
                          <div className="text-[11px] text-amber-300/90 mt-1">{chk.fixHint}</div>
                        )}
                      </div>
                    </div>
                  ))}
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Redroid 16 Docker Controls
                </h4>
                <div className="p-3.5 rounded-xl bg-slate-900 border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-300">Image: {env?.redroidConfig.image}</span>
                    <span className="text-slate-400">
                      {env?.redroidConfig.width}x{env?.redroidConfig.height} ({env?.redroidConfig.gpuMode})
                    </span>
                  </div>

                  <form onSubmit={applyRedroidSettings} className="space-y-2.5">
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                      <label className="space-y-1 text-[11px] text-slate-400">
                        <span className="block">Phone / device size</span>
                        <select
                          value={displayProfile}
                          onChange={(event) => selectDisplayProfile(event.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-[7px] text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        >
                          <option value="custom">Custom dimensions</option>
                          {REDROID_DISPLAY_PROFILES.map((profile) => (
                            <option key={profile.id} value={profile.id}>
                              {profile.name} ({profile.diagonal})
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1 text-[11px] text-slate-400">
                        <span className="block">Resolution</span>
                        <select
                          value={resolutionPreset}
                          onChange={(event) => selectResolutionPreset(event.target.value)}
                          className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-[7px] text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        >
                          <option value="custom">Custom</option>
                          {REDROID_RESOLUTION_PRESETS.map((resolution) => (
                            <option key={resolution.id} value={resolution.id}>
                              {resolution.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="space-y-1 text-[11px] text-slate-400">
                        <span className="block">Width</span>
                        <input
                          type="number"
                          min="1"
                          max="8192"
                          step="1"
                          required
                          value={redroidSettings.width}
                          onChange={(event) => {
                            setDisplayProfile('custom');
                            setResolutionPreset('custom');
                            setRedroidSettings((current) => ({ ...current, width: event.target.value }));
                          }}
                          className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        />
                      </label>
                      <label className="space-y-1 text-[11px] text-slate-400">
                        <span className="block">Height</span>
                        <input
                          type="number"
                          min="1"
                          max="8192"
                          step="1"
                          required
                          value={redroidSettings.height}
                          onChange={(event) => {
                            setDisplayProfile('custom');
                            setResolutionPreset('custom');
                            setRedroidSettings((current) => ({ ...current, height: event.target.value }));
                          }}
                          className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        />
                      </label>
                      <label className="space-y-1 text-[11px] text-slate-400">
                        <span className="block">DPI</span>
                        <input
                          type="number"
                          min="1"
                          max="2000"
                          step="1"
                          required
                          value={redroidSettings.dpi}
                          onChange={(event) => {
                            setDisplayProfile('custom');
                            setRedroidSettings((current) => ({ ...current, dpi: event.target.value }));
                          }}
                          className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        />
                      </label>
                      <label className="space-y-1 text-[11px] text-slate-400">
                        <span className="block">GPU mode</span>
                        <select
                          value={redroidSettings.gpuMode}
                          onChange={(event) => {
                            const gpuMode = event.target.value;
                            if (gpuMode === 'guest' || gpuMode === 'host' || gpuMode === 'auto') {
                              setRedroidSettings((current) => ({ ...current, gpuMode }));
                            }
                          }}
                          className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-[7px] text-xs text-slate-100 focus:outline-none focus:border-indigo-500"
                        >
                          <option value="guest">guest</option>
                          <option value="host">host</option>
                          <option value="auto">auto</option>
                        </select>
                      </label>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Resolution presets preserve the selected device shape. 8K uses a 7680 px long edge and
                      approximates the selected physical size using DPI; it needs substantially more memory
                      and graphics performance.
                    </p>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-slate-500">
                        Applying settings restarts Android. Installed apps and data are preserved.
                      </p>
                      <button
                        type="submit"
                        disabled={redroidBusy}
                        className="inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-xs font-medium cursor-pointer"
                      >
                        {redroidBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        Apply &amp; Restart
                      </button>
                    </div>
                  </form>

                  <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
                    <span>Enable ARM ABI properties (for ARM translation images)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(env?.redroidConfig.armTranslation)}
                      onChange={toggleArmTranslation}
                      className="accent-emerald-500"
                    />
                  </label>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => controlRedroid('start')}
                      disabled={redroidBusy || !env?.checks.docker.ok}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-medium cursor-pointer"
                    >
                      {redroidBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                      Start Redroid 16
                    </button>
                    <button
                      onClick={() => controlRedroid('stop')}
                      disabled={redroidBusy || env?.redroidState !== 'running'}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-slate-200 text-xs font-medium cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Stop
                    </button>
                  </div>

                  <div className="pt-2 border-t border-slate-800 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Activity className="w-3 h-3" /> WSL2 Redroid Binder Bootstrap
                      </span>
                      <button
                        onClick={() => copyCommand('.\\scripts\\setup-redroid-wsl.ps1')}
                        className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" /> Copy script
                      </button>
                    </div>
                    <code className="block bg-black/50 border border-slate-800 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-300">
                      .\scripts\setup-redroid-wsl.ps1
                    </code>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
