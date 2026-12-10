import { RtpHeader, RtpPacket } from 'werift';

const MAX_RTP_PAYLOAD = 1150;

/**
 * Splits an incoming Annex-B H.264 byte stream into individual NAL units
 * and packetizes them into RFC 6184 RTP packets (Single NAL + FU-A).
 */
export class H264AnnexBParser {
  private buffer: Buffer = Buffer.alloc(0);
  public lastSps: Buffer | null = null;
  public lastPps: Buffer | null = null;

  push(chunk: Buffer): Buffer[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const nals: Buffer[] = [];

    let start = this.findStartCode(this.buffer, 0);
    if (start === -1) {
      if (this.buffer.length > 2 * 1024 * 1024) {
        this.buffer = Buffer.alloc(0);
      }
      return nals;
    }

    while (start !== -1) {
      const scLen = this.startCodeLength(this.buffer, start);
      const nalStart = start + scLen;
      const next = this.findStartCode(this.buffer, nalStart);
      if (next === -1) {
        // Keep trailing incomplete NAL in buffer
        this.buffer = this.buffer.subarray(start);
        return nals;
      }
      const nal = this.buffer.subarray(nalStart, next);
      if (nal.length > 0) {
        const nalType = nal[0] & 0x1f;
        if (nalType === 7) this.lastSps = Buffer.from(nal);
        if (nalType === 8) this.lastPps = Buffer.from(nal);
        nals.push(Buffer.from(nal));
      }
      start = next;
    }

    return nals;
  }

  reset(): void {
    this.buffer = Buffer.alloc(0);
  }

  private startCodeLength(buf: Buffer, idx: number): number {
    if (idx + 3 < buf.length && buf[idx] === 0 && buf[idx + 1] === 0 && buf[idx + 2] === 0 && buf[idx + 3] === 1) {
      return 4;
    }
    return 3;
  }

  private findStartCode(buf: Buffer, offset: number): number {
    for (let i = offset; i <= buf.length - 3; i++) {
      if (buf[i] === 0 && buf[i + 1] === 0) {
        if (buf[i + 2] === 1) return i;
        if (i + 3 < buf.length && buf[i + 2] === 0 && buf[i + 3] === 1) return i;
      }
    }
    return -1;
  }
}

export class H264RtpPacketizer {
  private seq = Math.floor(Math.random() * 0xffff);
  private timestamp = Math.floor(Math.random() * 0xffffffff);

  /**
   * Advances the 90kHz RTP clock (e.g. +3000 per 30fps frame, or elapsed ms * 90).
   */
  advanceClock(elapsedMs: number): void {
    const delta = Math.max(90, Math.round(elapsedMs * 90));
    this.timestamp = (this.timestamp + delta) >>> 0;
  }

  packetizeNal(nal: Buffer, markerOnLastPacket: boolean): RtpPacket[] {
    if (nal.length === 0) return [];
    const packets: RtpPacket[] = [];

    if (nal.length <= MAX_RTP_PAYLOAD) {
      const header = new RtpHeader({
        payloadType: 96,
        sequenceNumber: this.nextSeq(),
        timestamp: this.timestamp,
        marker: markerOnLastPacket,
      });
      packets.push(new RtpPacket(header, nal));
      return packets;
    }

    // RFC 6184 FU-A fragmentation
    const nri = nal[0] & 0x60;
    const nalType = nal[0] & 0x1f;
    const fuIndicator = nri | 28; // Type 28 = FU-A

    let offset = 1;
    let isFirst = true;

    while (offset < nal.length) {
      const chunkLen = Math.min(MAX_RTP_PAYLOAD - 2, nal.length - offset);
      const isLast = offset + chunkLen >= nal.length;

      const fuHeader = (isFirst ? 0x80 : 0) | (isLast ? 0x40 : 0) | nalType;
      const payload = Buffer.allocUnsafe(2 + chunkLen);
      payload[0] = fuIndicator;
      payload[1] = fuHeader;
      nal.copy(payload, 2, offset, offset + chunkLen);

      const header = new RtpHeader({
        payloadType: 96,
        sequenceNumber: this.nextSeq(),
        timestamp: this.timestamp,
        marker: isLast && markerOnLastPacket,
      });
      packets.push(new RtpPacket(header, payload));

      offset += chunkLen;
      isFirst = false;
    }

    return packets;
  }

  private nextSeq(): number {
    const cur = this.seq;
    this.seq = (this.seq + 1) & 0xffff;
    return cur;
  }
}
