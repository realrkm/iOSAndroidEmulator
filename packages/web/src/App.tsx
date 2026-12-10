import React, { useCallback, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Download,
  Hammer,
  Layers,
  RotateCw,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { AndroidEmulatorPane } from './components/AndroidEmulatorPane';
import { IosEmulatorPane } from './components/IosEmulatorPane';
import { WorkbenchDrawer, type DrawerTab } from './components/WorkbenchDrawer';
import { useWorkbenchEvents } from './hooks/useWorkbenchEvents';

interface Toast {
  id: number;
  kind: 'success' | 'error' | 'info';
  message: string;
}

export const App: React.FC = () => {
  const {
    env,
    iosApps,
    logs,
    gradleLines,
    lastGradleResult,
    wsConnected,
    refreshEnv,
    clearLogs,
    clearGradleLines,
  } = useWorkbenchEvents();

  const [landscape, setLandscape] = useState(false);
  const [emulatorView, setEmulatorView] = useState<'split' | 'android' | 'ios'>('split');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('logs');
  const [suggestedProjectName, setSuggestedProjectName] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [screenshot, setScreenshot] = useState<{ url: string; label: string } | null>(null);

  const notify = useCallback((kind: Toast['kind'], message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, kind, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const handleDetectedGradleProject = useCallback(
    (folderName: string) => {
      setSuggestedProjectName(folderName);
      setDrawerTab('gradle');
      setDrawerOpen(true);
      notify('info', `Detected KMP Gradle project "${folderName}". Confirm path in Gradle Runner to build & deploy.`);
    },
    [notify]
  );

  const handleIosConsoleLog = useCallback(
    (level: 'info' | 'warn' | 'error' | 'debug', message: string) => {
      fetch('/api/logs/ios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level, tag: 'iOS-Wasm', message }),
      }).catch(() => {});
    },
    []
  );

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      {/* Top Workbench Toolbar */}
      <header className="h-12 shrink-0 px-4 border-b border-slate-800 bg-slate-950/95 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 via-indigo-500 to-violet-600 flex items-center justify-center shadow-md shadow-indigo-950/50">
            <Layers className="w-4 h-4 text-white" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-white">iOSAndroidEmulator</h1>
            <p className="text-[11px] text-slate-400">
              Android 16 (Redroid WebRTC) &amp; iOS (Compose Wasm Shell)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            aria-pressed={emulatorView === 'android'}
            title={emulatorView === 'android' ? 'Show both emulators' : 'Show Android only'}
            onClick={() => setEmulatorView((view) => (view === 'android' ? 'split' : 'android'))}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
              emulatorView === 'android'
                ? 'bg-emerald-600/20 border-emerald-500/40 text-emerald-200'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
            }`}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Android
          </button>
          <button
            aria-pressed={emulatorView === 'ios'}
            title={emulatorView === 'ios' ? 'Show both emulators' : 'Show iPhone only'}
            onClick={() => setEmulatorView((view) => (view === 'ios' ? 'split' : 'ios'))}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
              emulatorView === 'ios'
                ? 'bg-indigo-600/20 border-indigo-500/40 text-indigo-200'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-200'
            }`}
          >
            iPhone
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setLandscape((v) => !v)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RotateCw className="w-3.5 h-3.5" />
            {landscape ? 'Landscape' : 'Portrait'}
          </button>

          <button
            onClick={() => {
              setDrawerTab('gradle');
              setDrawerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-xs font-medium text-indigo-300 cursor-pointer"
          >
            <Hammer className="w-3.5 h-3.5" />
            Build KMP Project
          </button>

          <button
            onClick={() => {
              setDrawerTab('logs');
              setDrawerOpen((o) => (drawerTab === 'logs' ? !o : true));
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <Terminal className="w-3.5 h-3.5" />
            Logs
          </button>

          <button
            onClick={() => {
              setDrawerTab('diagnostics');
              setDrawerOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <Wrench className="w-3.5 h-3.5" />
            Setup
            <span
              className={`w-2 h-2 rounded-full ${
                wsConnected
                  ? env?.checks.redroid.ok
                    ? 'bg-emerald-400'
                    : 'bg-amber-400'
                  : 'bg-rose-500'
              }`}
            />
          </button>
        </div>
      </header>

      {/* Main Split Emulator Stage */}
      <main
        className={`flex-1 min-h-0 grid ${
          emulatorView === 'split' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
        } overflow-hidden`}
      >
        <div className={`min-w-0 min-h-0 ${emulatorView === 'ios' ? 'hidden' : ''}`}>
          <AndroidEmulatorPane
            env={env}
            landscape={landscape}
            largeView={emulatorView === 'android'}
            onToggleLandscape={() => setLandscape((v) => !v)}
            onNotify={notify}
            onRefreshEnv={refreshEnv}
            onOpenDiagnostics={() => {
              setDrawerTab('diagnostics');
              setDrawerOpen(true);
            }}
            onDetectedGradleProject={handleDetectedGradleProject}
            onShowScreenshot={(url, label) => setScreenshot({ url, label })}
          />
        </div>

        <div className={`min-w-0 min-h-0 ${emulatorView === 'android' ? 'hidden' : ''}`}>
          <IosEmulatorPane
            apps={iosApps}
            landscape={landscape}
            largeView={emulatorView === 'ios'}
            onToggleLandscape={() => setLandscape((v) => !v)}
            onNotify={notify}
            onDetectedGradleProject={handleDetectedGradleProject}
            onIosConsoleLog={handleIosConsoleLog}
          />
        </div>
      </main>

      {/* Bottom Collapsible Drawer */}
      <WorkbenchDrawer
        open={drawerOpen}
        activeTab={drawerTab}
        onChangeOpen={setDrawerOpen}
        onChangeTab={setDrawerTab}
        env={env}
        logs={logs}
        gradleLines={gradleLines}
        lastGradleResult={lastGradleResult}
        suggestedProjectName={suggestedProjectName}
        onClearLogs={clearLogs}
        onClearGradleLines={clearGradleLines}
        onRefreshEnv={refreshEnv}
        onNotify={notify}
      />

      {/* Toast Stack */}
      <div className="fixed top-14 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-xl backdrop-blur-md text-xs ${
              t.kind === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-100'
                : t.kind === 'error'
                  ? 'bg-rose-950/90 border-rose-500/40 text-rose-100'
                  : 'bg-slate-900/95 border-slate-700 text-slate-100'
            }`}
          >
            {t.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : t.kind === 'error' ? (
              <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            ) : (
              <Terminal className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-relaxed">{t.message}</span>
          </div>
        ))}
      </div>

      {/* Screenshot Preview Modal */}
      {screenshot && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl p-4 max-w-md w-full flex flex-col gap-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">{screenshot.label} Screenshot</span>
              <button
                onClick={() => {
                  URL.revokeObjectURL(screenshot.url);
                  setScreenshot(null);
                }}
                className="p-1 rounded-lg hover:bg-slate-800 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={screenshot.url}
              alt="Emulator screenshot"
              className="max-h-[65vh] object-contain rounded-xl bg-black border border-slate-800"
            />
            <div className="flex justify-end">
              <a
                href={screenshot.url}
                download={`screenshot-${Date.now()}.png`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                Save PNG
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
