import { EventEmitter } from 'node:events';
import type { LogEntry, LogLevel, LogSource } from '@kmp-emu/shared';

class LogHub extends EventEmitter {
  private buffer: LogEntry[] = [];
  private readonly maxEntries = 1000;
  private seq = 0;

  push(source: LogSource, level: LogLevel, tag: string, message: string): LogEntry {
    const entry: LogEntry = {
      id: `${Date.now()}-${++this.seq}`,
      timestamp: new Date().toISOString(),
      source,
      level,
      tag,
      message,
    };
    this.buffer.push(entry);
    if (this.buffer.length > this.maxEntries) {
      this.buffer.shift();
    }
    this.emit('log', entry);
    return entry;
  }

  getHistory(): LogEntry[] {
    return [...this.buffer];
  }

  clear(): void {
    this.buffer = [];
  }
}

export const logHub = new LogHub();
