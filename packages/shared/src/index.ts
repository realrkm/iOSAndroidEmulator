export type Platform = 'android' | 'ios';

export interface CheckStatus {
  ok: boolean;
  label: string;
  detail: string;
  fixHint?: string;
}

export interface AndroidDevice {
  serial: string;
  state: 'device' | 'offline' | 'unauthorized' | string;
  model: string;
  isRedroid: boolean;
  width: number;
  height: number;
}

export interface RedroidConfig {
  image: string;
  port: number;
  width: number;
  height: number;
  dpi: number;
  armTranslation: boolean;
  gpuMode: 'guest' | 'host' | 'auto';
}

export interface EnvironmentStatus {
  os: string;
  checks: {
    docker: CheckStatus;
    wsl: CheckStatus;
    wslBinder: CheckStatus;
    adb: CheckStatus;
    redroid: CheckStatus;
  };
  adbPath: string | null;
  dockerPath: string | null;
  scrcpyPath: string | null;
  redroidState: 'running' | 'stopped' | 'missing' | 'unavailable';
  redroidConfig: RedroidConfig;
  androidDevices: AndroidDevice[];
  activeAndroidSerial: string | null;
}

export interface AndroidInstallResult {
  ok: boolean;
  packageName?: string;
  activityName?: string;
  launched: boolean;
  message: string;
  rawOutput?: string;
}

export type IosFramework = 'compose-wasm' | 'compose-js' | 'web';

export interface IosAppMetadata {
  id: string;
  name: string;
  bundleId: string;
  framework: IosFramework;
  entryUrl: string;
  iconText: string;
  iconColor: string;
  iconDataUrl?: string;
  installedAt: string;
  sizeBytes: number;
  sourceType: 'zip' | 'folder' | 'gradle' | 'builtin';
}

export interface DevicePreset {
  id: string;
  platform: Platform;
  name: string;
  width: number;
  height: number;
  diagonalInches?: number;
  notch: 'dynamic-island' | 'notch' | 'punch-hole' | 'none';
  cornerRadius: number;
  safeAreaTop: number;
  safeAreaBottom: number;
}

export type LogSource = 'android' | 'ios' | 'gradle' | 'system';
export type LogLevel = 'verbose' | 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  timestamp: string;
  source: LogSource;
  level: LogLevel;
  tag: string;
  message: string;
}

export type AndroidInputEvent =
  | {
      type: 'touch';
      action: 'down' | 'move' | 'up';
      x: number; // normalized 0..1
      y: number; // normalized 0..1
      pointerId?: number;
    }
  | {
      type: 'key';
      keycode: number;
    }
  | {
      type: 'text';
      value: string;
    }
  | {
      type: 'scroll';
      x: number;
      y: number;
      dx: number;
      dy: number;
    }
  | {
      type: 'nav';
      action: 'home' | 'back' | 'recents' | 'volume_up' | 'volume_down' | 'power';
    };

export type WebRtcSignalMessage =
  | { type: 'start'; serial?: string }
  | { type: 'offer'; sdp: string }
  | { type: 'answer'; sdp: string }
  | { type: 'ice-candidate'; candidate: unknown }
  | {
      type: 'stream-status';
      status: 'idle' | 'connecting' | 'streaming' | 'error' | 'offline';
      mode: 'scrcpy-webrtc' | 'screenrecord-webrtc' | 'screencap-fallback' | 'none';
      width?: number;
      height?: number;
      message?: string;
    }
  | { type: 'error'; message: string };

export interface GradleBuildRequest {
  projectPath: string;
  targets: Platform[];
  androidTask?: string;
  iosTask?: string;
}

export interface GradleBuildResult {
  ok: boolean;
  projectPath: string;
  androidApkPath?: string;
  androidInstall?: AndroidInstallResult;
  iosApp?: IosAppMetadata;
  exitCode: number;
  durationMs: number;
  error?: string;
}

export type WsServerEvent =
  | { event: 'log'; data: LogEntry }
  | { event: 'env'; data: EnvironmentStatus }
  | { event: 'gradle-line'; data: { line: string; stream: 'stdout' | 'stderr' } }
  | { event: 'gradle-done'; data: GradleBuildResult }
  | { event: 'ios-apps'; data: IosAppMetadata[] };
