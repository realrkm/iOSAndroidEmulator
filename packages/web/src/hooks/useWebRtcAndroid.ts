import { useCallback, useEffect, useRef, useState } from 'react';
import type { AndroidInputEvent, WebRtcSignalMessage } from '@kmp-emu/shared';

export interface StreamState {
  status: 'idle' | 'connecting' | 'streaming' | 'error' | 'offline';
  mode: string;
  width: number;
  height: number;
  message?: string;
}

export function useWebRtcAndroid(activeSerial: string | null) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);

  const [streamState, setStreamState] = useState<StreamState>({
    status: 'offline',
    mode: 'none',
    width: 720,
    height: 1600,
  });

  const cleanup = useCallback(() => {
    dcRef.current?.close();
    dcRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    wsRef.current?.close();
    wsRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const connect = useCallback(() => {
    cleanup();
    if (!activeSerial) {
      setStreamState({ status: 'offline', mode: 'none', width: 720, height: 1600, message: 'No Android device online' });
      return;
    }

    setStreamState((prev) => ({ ...prev, status: 'connecting', message: undefined }));

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/webrtc`);
    wsRef.current = ws;

    const pc = new RTCPeerConnection({
      iceServers: [],
    });
    pcRef.current = pc;

    pc.ontrack = (evt) => {
      const stream = evt.streams?.[0] || new MediaStream([evt.track]);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
    };

    pc.ondatachannel = (evt) => {
      if (evt.channel.label === 'input') {
        dcRef.current = evt.channel;
      }
    };

    pc.onicecandidate = (evt) => {
      if (evt.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ice-candidate', candidate: evt.candidate.toJSON() } satisfies WebRtcSignalMessage));
      }
    };

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'start', serial: activeSerial } satisfies WebRtcSignalMessage));
    };

    ws.onmessage = async (e) => {
      const msg = JSON.parse(e.data) as WebRtcSignalMessage;
      if (msg.type === 'offer') {
        await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        ws.send(JSON.stringify({ type: 'answer', sdp: answer.sdp || '' } satisfies WebRtcSignalMessage));
      } else if (msg.type === 'ice-candidate' && msg.candidate) {
        await pc.addIceCandidate(msg.candidate as RTCIceCandidateInit).catch(() => {});
      } else if (msg.type === 'stream-status') {
        setStreamState({
          status: msg.status,
          mode: msg.mode,
          width: msg.width ?? 720,
          height: msg.height ?? 1600,
          message: msg.message,
        });
      } else if (msg.type === 'error') {
        setStreamState((prev) => ({ ...prev, status: 'error', message: msg.message }));
      }
    };

    ws.onerror = () => {
      setStreamState((prev) => ({ ...prev, status: 'error', message: 'WebRTC signaling socket error' }));
    };
  }, [activeSerial, cleanup]);

  useEffect(() => {
    connect();
    return cleanup;
  }, [connect, cleanup]);

  const sendInput = useCallback((event: AndroidInputEvent) => {
    const dc = dcRef.current;
    if (dc && dc.readyState === 'open') {
      dc.send(JSON.stringify(event));
      return true;
    }
    return false;
  }, []);

  return {
    videoRef,
    streamState,
    reconnect: connect,
    sendInput,
  };
}
