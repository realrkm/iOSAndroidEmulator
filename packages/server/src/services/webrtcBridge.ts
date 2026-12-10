import { spawn, type ChildProcess } from 'node:child_process';
import { MediaStreamTrack, RTCPeerConnection, useH264 } from 'werift';
import type { AndroidInputEvent, WebRtcSignalMessage } from '@kmp-emu/shared';
import { logHub } from '../utils/logger.js';
import { adbService } from './adb.js';
import { findAdbPath } from './environment.js';
import { H264AnnexBParser, H264RtpPacketizer } from './h264Packetizer.js';

interface PeerSession {
  id: string;
  pc: RTCPeerConnection;
  track: MediaStreamTrack;
  serial: string;
  screen: { width: number; height: number };
  sendSignal: (msg: WebRtcSignalMessage) => void;
  captureProc: ChildProcess | null;
  stopped: boolean;
}

export class WebRtcBridgeService {
  private sessions = new Map<string, PeerSession>();

  async createSession(
    sessionId: string,
    serial: string,
    sendSignal: (msg: WebRtcSignalMessage) => void
  ): Promise<void> {
    await this.closeSession(sessionId);

    const screen = await adbService.getScreenSize(serial);
    const pc = new RTCPeerConnection({
      codecs: {
        video: [
          useH264({
            payloadType: 96,
            parameters: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
          }),
        ],
      },
    });

    const track = new MediaStreamTrack({ kind: 'video', label: `android-${serial}` });
    pc.addTransceiver(track, { direction: 'sendonly' });

    const dataChannel = pc.createDataChannel('input', { ordered: true });
    dataChannel.onMessage.subscribe((raw) => {
      try {
        const text = typeof raw === 'string' ? raw : raw.toString('utf8');
        const evt = JSON.parse(text) as AndroidInputEvent;
        adbService.handleInput(evt, serial, session.screen).catch((err) => {
          logHub.push('android', 'warn', 'Input', `Input dispatch error: ${String(err)}`);
        });
      } catch {
        // ignore malformed control payload
      }
    });

    const session: PeerSession = {
      id: sessionId,
      pc,
      track,
      serial,
      screen,
      sendSignal,
      captureProc: null,
      stopped: false,
    };
    this.sessions.set(sessionId, session);

    pc.onIceCandidate.subscribe((candidate) => {
      if (candidate) {
        sendSignal({ type: 'ice-candidate', candidate: candidate.toJSON() });
      }
    });

    pc.connectionStateChange.subscribe((state) => {
      logHub.push('android', 'debug', 'WebRTC', `Peer ${sessionId} state: ${state}`);
      if (state === 'connected') {
        sendSignal({
          type: 'stream-status',
          status: 'streaming',
          mode: 'screenrecord-webrtc',
          width: session.screen.width,
          height: session.screen.height,
        });
        this.startCaptureLoop(session);
      } else if (state === 'failed' || state === 'closed') {
        sendSignal({
          type: 'stream-status',
          status: 'offline',
          mode: 'none',
          message: `WebRTC connection ${state}`,
        });
        this.closeSession(sessionId).catch(() => {});
      }
    });

    sendSignal({
      type: 'stream-status',
      status: 'connecting',
      mode: 'screenrecord-webrtc',
      width: screen.width,
      height: screen.height,
    });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSignal({ type: 'offer', sdp: pc.localDescription?.sdp || offer.sdp });
  }

  async handleAnswer(sessionId: string, sdp: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    await session.pc.setRemoteDescription({ type: 'answer', sdp });
  }

  async handleIceCandidate(sessionId: string, candidate: unknown): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session || !candidate) return;
    await session.pc.addIceCandidate(candidate as Parameters<RTCPeerConnection['addIceCandidate']>[0]);
  }

  async closeSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.sessions.delete(sessionId);
    session.stopped = true;
    if (session.captureProc) {
      session.captureProc.kill();
      session.captureProc = null;
    }
    await session.pc.close().catch(() => {});
  }

  private async startCaptureLoop(session: PeerSession): Promise<void> {
    const adb = await findAdbPath();
    if (!adb) {
      session.sendSignal({ type: 'error', message: 'ADB not found on host.' });
      return;
    }

    const parser = new H264AnnexBParser();
    const packetizer = new H264RtpPacketizer();
    let lastFrameAt = Date.now();

    const spawnStream = () => {
      if (session.stopped) return;
      parser.reset();

      const scaleW = Math.min(720, session.screen.width);
      const scaleH = Math.round((scaleW / session.screen.width) * session.screen.height);
      const evenW = scaleW % 2 === 0 ? scaleW : scaleW - 1;
      const evenH = scaleH % 2 === 0 ? scaleH : scaleH - 1;

      const proc = spawn(
        adb,
        [
          '-s',
          session.serial,
          'exec-out',
          'screenrecord',
          '--output-format=h264',
          '--bit-rate=4000000',
          '--time-limit=175',
          `--size=${evenW}x${evenH}`,
          '-',
        ],
        { windowsHide: true }
      );
      session.captureProc = proc;

      proc.stdout.on('data', (chunk: Buffer) => {
        if (session.stopped) return;
        const nals = parser.push(chunk);
        if (nals.length === 0) return;

        const now = Date.now();
        const elapsed = Math.min(200, Math.max(16, now - lastFrameAt));
        lastFrameAt = now;
        packetizer.advanceClock(elapsed);

        for (let i = 0; i < nals.length; i++) {
          const nal = nals[i];
          const nalType = nal[0] & 0x1f;
          // Before IDR keyframe (type 5), re-inject SPS/PPS if cached for clean browser decoder sync
          if (nalType === 5 && parser.lastSps && parser.lastPps) {
            for (const pkt of packetizer.packetizeNal(parser.lastSps, false)) {
              session.track.writeRtp(pkt);
            }
            for (const pkt of packetizer.packetizeNal(parser.lastPps, false)) {
              session.track.writeRtp(pkt);
            }
          }
          const isVcl = nalType >= 1 && nalType <= 5;
          const isLast = i === nals.length - 1;
          for (const pkt of packetizer.packetizeNal(nal, isVcl && isLast)) {
            session.track.writeRtp(pkt);
          }
        }
      });

      proc.stderr.on('data', (err: Buffer) => {
        const msg = err.toString('utf8').trim();
        if (msg) {
          logHub.push('android', 'warn', 'Stream', msg);
        }
      });

      proc.on('close', () => {
        if (!session.stopped) {
          setTimeout(spawnStream, 150);
        }
      });
    };

    spawnStream();
  }
}

export const webrtcBridgeService = new WebRtcBridgeService();
