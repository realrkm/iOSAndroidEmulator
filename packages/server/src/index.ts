import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import { createWriteStream, existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import type {
  GradleBuildRequest,
  RedroidConfig,
  WebRtcSignalMessage,
  WsServerEvent,
} from '@kmp-emu/shared';
import { adbService } from './services/adb.js';
import { checkEnvironment } from './services/environment.js';
import { gradleService } from './services/gradle.js';
import { iosRegistryService } from './services/iosRegistry.js';
import { redroidService } from './services/redroid.js';
import { webrtcBridgeService } from './services/webrtcBridge.js';
import { logHub } from './utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// packages/server/src or dist -> repo root
const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');
const UPLOADS_DIR = path.join(ROOT_DIR, 'data', 'uploads');

if (!existsSync(UPLOADS_DIR)) {
  mkdirSync(UPLOADS_DIR, { recursive: true });
}

iosRegistryService.init(ROOT_DIR);

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
};

const app = Fastify({ logger: false });
await app.register(cors, { origin: true });
await app.register(multipart, {
  limits: {
    fileSize: 512 * 1024 * 1024,
    files: 500,
  },
});
await app.register(websocket);

let activeAndroidSerial: string | null = null;
const eventClients = new Set<{ send: (data: string) => void; readyState: number }>();

function broadcastEvent(evt: WsServerEvent): void {
  const payload = JSON.stringify(evt);
  for (const client of eventClients) {
    if (client.readyState === 1) {
      client.send(payload);
    }
  }
}

logHub.on('log', (entry) => {
  broadcastEvent({ event: 'log', data: entry });
});

async function refreshAndBroadcastEnv() {
  const env = await checkEnvironment(redroidService.getConfig(), activeAndroidSerial);
  activeAndroidSerial = env.activeAndroidSerial;
  if (activeAndroidSerial) {
    adbService.startLogcat(activeAndroidSerial).catch(() => {});
  }
  broadcastEvent({ event: 'env', data: env });
  return env;
}

// --- Health & Environment ---
app.get('/api/health', async () => ({ ok: true }));

app.get('/api/env', async () => {
  const env = await checkEnvironment(redroidService.getConfig(), activeAndroidSerial);
  activeAndroidSerial = env.activeAndroidSerial;
  if (activeAndroidSerial) {
    adbService.startLogcat(activeAndroidSerial).catch(() => {});
  }
  return env;
});

app.post<{ Body: Partial<RedroidConfig> }>('/api/env/redroid/config', async (req, reply) => {
  try {
    const updated = redroidService.updateConfig(req.body || {});
    return { ok: true, config: updated };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return reply.code(400).send({ ok: false, message });
  }
});

app.post<{ Body: Partial<RedroidConfig> }>('/api/env/redroid/reconfigure', async (req, reply) => {
  let config: RedroidConfig;
  try {
    config = redroidService.updateConfig(req.body || {});
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return reply.code(400).send({ ok: false, message });
  }

  const result = await redroidService.restart();
  const env = await refreshAndBroadcastEnv();
  return { ...result, config, env };
});

app.post('/api/env/redroid/start', async () => {
  const result = await redroidService.start();
  const env = await refreshAndBroadcastEnv();
  return { ...result, env };
});

app.post('/api/env/redroid/stop', async () => {
  const result = await redroidService.stop();
  const env = await refreshAndBroadcastEnv();
  return { ...result, env };
});

// --- Android ADB Controls & APK Install ---
app.post<{ Body: { hostPort?: string } }>('/api/android/connect', async (req) => {
  const hostPort = req.body?.hostPort || `127.0.0.1:${redroidService.getConfig().port}`;
  const out = await adbService.connect(hostPort);
  const env = await refreshAndBroadcastEnv();
  return { ok: true, message: out, env };
});

app.post<{ Body: { serial: string } }>('/api/android/select', async (req) => {
  activeAndroidSerial = req.body.serial;
  const env = await refreshAndBroadcastEnv();
  return { ok: true, env };
});

app.post('/api/android/install', async (req, reply) => {
  const env = await checkEnvironment(redroidService.getConfig(), activeAndroidSerial);
  const serial = env.activeAndroidSerial;
  if (!serial) {
    return reply.code(400).send({
      ok: false,
      launched: false,
      message: 'No active Android device connected. Start Redroid 16 or connect an ADB device first.',
    });
  }

  const data = await req.file();
  if (!data) {
    return reply.code(400).send({ ok: false, launched: false, message: 'No APK file uploaded.' });
  }

  const lower = data.filename.toLowerCase();
  if (lower.endsWith('.ipa') || lower.endsWith('.app')) {
    return reply.code(400).send({
      ok: false,
      launched: false,
      message: `Cannot install iOS binary (${data.filename}) on Android. Drop an .apk file here.`,
    });
  }
  if (!lower.endsWith('.apk')) {
    return reply.code(400).send({
      ok: false,
      launched: false,
      message: `Unsupported file "${data.filename}". Drop an Android .apk file.`,
    });
  }

  const tmpPath = path.join(UPLOADS_DIR, `${Date.now()}-${path.basename(data.filename)}`);
  await pipeline(data.file, createWriteStream(tmpPath));
  try {
    const result = await adbService.installAndLaunchApk(tmpPath, serial);
    return result;
  } finally {
    if (existsSync(tmpPath)) unlinkSync(tmpPath);
  }
});

app.post<{ Body: { action: 'home' | 'back' | 'recents' | 'volume_up' | 'volume_down' | 'power' } }>(
  '/api/android/nav',
  async (req, reply) => {
    if (!activeAndroidSerial) return reply.code(400).send({ ok: false, message: 'No active Android device' });
    const screen = await adbService.getScreenSize(activeAndroidSerial);
    await adbService.handleInput({ type: 'nav', action: req.body.action }, activeAndroidSerial, screen);
    return { ok: true };
  }
);

app.post<{ Body: { landscape: boolean } }>('/api/android/rotate', async (req, reply) => {
  if (!activeAndroidSerial) return reply.code(400).send({ ok: false, message: 'No active Android device' });
  await adbService.setRotation(Boolean(req.body.landscape), activeAndroidSerial);
  return { ok: true };
});

app.post<{ Body: { uri: string } }>('/api/android/deeplink', async (req, reply) => {
  if (!activeAndroidSerial) return reply.code(400).send({ ok: false, message: 'No active Android device' });
  await adbService.openDeepLink(req.body.uri, activeAndroidSerial);
  return { ok: true };
});

app.get('/api/android/screenshot', async (_req, reply) => {
  if (!activeAndroidSerial) return reply.code(400).send({ ok: false, message: 'No active Android device' });
  const png = await adbService.takeScreenshot(activeAndroidSerial);
  return reply.type('image/png').send(png);
});

// --- iOS Wasm App Registry & Sandbox Host ---
app.get('/api/ios/apps', async () => iosRegistryService.listApps());

app.post('/api/ios/install-zip', async (req, reply) => {
  const data = await req.file();
  if (!data) {
    return reply.code(400).send({ ok: false, message: 'No file uploaded.' });
  }
  const lower = data.filename.toLowerCase();
  if (lower.endsWith('.ipa') || lower.endsWith('.app')) {
    return reply.code(400).send({
      ok: false,
      message:
        'Native .ipa/.app binaries require macOS/Xcode and cannot execute natively on Windows 11. Please drop a Compose Multiplatform Wasm/JS .zip bundle (wasmJsBrowserDistribution) or a KMP Gradle project folder.',
    });
  }
  if (!lower.endsWith('.zip')) {
    return reply.code(400).send({
      ok: false,
      message: `Unsupported file "${data.filename}". Upload a .zip bundle or drag a build folder containing index.html.`,
    });
  }

  const tmpPath = path.join(UPLOADS_DIR, `${Date.now()}-${path.basename(data.filename)}`);
  await pipeline(data.file, createWriteStream(tmpPath));
  try {
    const appMeta = iosRegistryService.installFromZip(tmpPath, data.filename, 'zip');
    broadcastEvent({ event: 'ios-apps', data: iosRegistryService.listApps() });
    return { ok: true, app: appMeta };
  } catch (err) {
    return reply.code(400).send({ ok: false, message: err instanceof Error ? err.message : String(err) });
  } finally {
    if (existsSync(tmpPath)) unlinkSync(tmpPath);
  }
});

app.post('/api/ios/install-files', async (req, reply) => {
  const files: Array<{ relativePath: string; buffer: Buffer }> = [];
  let appName = 'kmp-ios-app';

  for await (const part of req.parts()) {
    if (part.type === 'field') {
      if (part.fieldname === 'appName' && typeof part.value === 'string' && part.value.trim()) {
        appName = part.value.trim();
      }
    } else if (part.type === 'file') {
      const buf = await part.toBuffer();
      const rel = part.filename || part.fieldname;
      files.push({ relativePath: rel, buffer: buf });
    }
  }

  if (files.length === 0) {
    return reply.code(400).send({ ok: false, message: 'No files found in dropped folder.' });
  }

  try {
    const appMeta = iosRegistryService.installFromUploadedFiles(files, appName);
    broadcastEvent({ event: 'ios-apps', data: iosRegistryService.listApps() });
    return { ok: true, app: appMeta };
  } catch (err) {
    return reply.code(400).send({ ok: false, message: err instanceof Error ? err.message : String(err) });
  }
});

app.delete<{ Params: { appId: string } }>('/api/ios/apps/:appId', async (req) => {
  const removed = iosRegistryService.removeApp(req.params.appId);
  broadcastEvent({ event: 'ios-apps', data: iosRegistryService.listApps() });
  return { ok: removed };
});

app.get<{
  Params: { appId: string; '*': string };
  Querystring: { sat?: string; sab?: string; theme?: string };
}>('/ios-apps/:appId/*', async (req, reply) => {
  const appDir = iosRegistryService.getAppDir(req.params.appId);
  const rel = (req.params['*'] || 'index.html').replace(/\.\./g, '');
  const fullPath = path.resolve(appDir, rel);

  if (!fullPath.startsWith(path.resolve(appDir)) || !existsSync(fullPath)) {
    return reply.code(404).send('Not found');
  }

  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  if (ext === '.html') {
    const raw = readFileSync(fullPath, 'utf8');
    const sat = Number(req.query.sat ?? 48);
    const sab = Number(req.query.sab ?? 34);
    const theme = req.query.theme === 'light' ? 'light' : 'dark';
    const injected = iosRegistryService.buildInjectedHtml(raw, sat, sab, theme);
    return reply.type(mime).send(injected);
  }

  return reply.type(mime).send(readFileSync(fullPath));
});

// --- Logs & Gradle KMP Runner ---
app.get('/api/logs', async () => logHub.getHistory());
app.delete('/api/logs', async () => {
  logHub.clear();
  return { ok: true };
});

app.post<{ Body: { level?: 'info' | 'warn' | 'error' | 'debug'; tag?: string; message: string } }>(
  '/api/logs/ios',
  async (req) => {
    const { level = 'info', tag = 'iOS', message } = req.body;
    logHub.push('ios', level, tag, message);
    return { ok: true };
  }
);

app.post<{ Body: GradleBuildRequest }>('/api/gradle/build', async (req, reply) => {
  if (gradleService.isRunning()) {
    return reply.code(409).send({ ok: false, message: 'A Gradle build is already running.' });
  }

  try {
    const result = await gradleService.runBuild(
      req.body,
      activeAndroidSerial,
      (line, stream) => broadcastEvent({ event: 'gradle-line', data: { line, stream } })
    );
    broadcastEvent({ event: 'gradle-done', data: result });
    if (result.iosApp) {
      broadcastEvent({ event: 'ios-apps', data: iosRegistryService.listApps() });
    }
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logHub.push('gradle', 'error', 'Gradle', msg);
    return reply.code(400).send({ ok: false, message: msg });
  }
});

// --- WebSockets ---
app.get('/ws/events', { websocket: true }, (socket) => {
  eventClients.add(socket);
  socket.send(JSON.stringify({ event: 'ios-apps', data: iosRegistryService.listApps() } satisfies WsServerEvent));
  for (const entry of logHub.getHistory().slice(-100)) {
    socket.send(JSON.stringify({ event: 'log', data: entry } satisfies WsServerEvent));
  }
  checkEnvironment(redroidService.getConfig(), activeAndroidSerial).then((env) => {
    if (socket.readyState === 1) {
      socket.send(JSON.stringify({ event: 'env', data: env } satisfies WsServerEvent));
    }
  });

  socket.on('close', () => {
    eventClients.delete(socket);
  });
});

let rtcSeq = 0;
app.get('/ws/webrtc', { websocket: true }, (socket) => {
  const sessionId = `rtc-${Date.now()}-${++rtcSeq}`;
  const sendSignal = (msg: WebRtcSignalMessage) => {
    if (socket.readyState === 1) {
      socket.send(JSON.stringify(msg));
    }
  };

  socket.on('message', async (raw: Buffer | ArrayBuffer | Buffer[]) => {
    try {
      const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
      const msg = JSON.parse(text) as WebRtcSignalMessage;
      if (msg.type === 'start') {
        const env = await checkEnvironment(redroidService.getConfig(), activeAndroidSerial);
        const serial = msg.serial || env.activeAndroidSerial;
        if (!serial) {
          sendSignal({
            type: 'stream-status',
            status: 'offline',
            mode: 'none',
            message: 'No Android device online',
          });
          return;
        }
        await webrtcBridgeService.createSession(sessionId, serial, sendSignal);
      } else if (msg.type === 'answer') {
        await webrtcBridgeService.handleAnswer(sessionId, msg.sdp);
      } else if (msg.type === 'ice-candidate') {
        await webrtcBridgeService.handleIceCandidate(sessionId, msg.candidate);
      }
    } catch (err) {
      sendSignal({ type: 'error', message: err instanceof Error ? err.message : String(err) });
    }
  });

  socket.on('close', () => {
    webrtcBridgeService.closeSession(sessionId).catch(() => {});
  });
});

// --- Production Web UI Static Hosting ---
const webDistDir = path.join(ROOT_DIR, 'packages', 'web', 'dist');
if (existsSync(webDistDir)) {
  await app.register(fastifyStatic, {
    root: webDistDir,
    prefix: '/',
    wildcard: false,
  });
  app.setNotFoundHandler((_req, reply) => {
    const indexFile = path.join(webDistDir, 'index.html');
    if (existsSync(indexFile)) {
      return reply.type('text/html; charset=utf-8').send(readFileSync(indexFile, 'utf8'));
    }
    return reply.code(404).send('Not found');
  });
}

const PORT = Number(process.env.PORT || 4100);
await app.listen({ port: PORT, host: '127.0.0.1' });
logHub.push('system', 'info', 'Server', `iOSAndroidEmulator API listening on http://127.0.0.1:${PORT}`);
