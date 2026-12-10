// Supervises the core service utilityProcess and brokers one MessagePort per window (research R-1).
// Main never sees command payloads: the renderer talks to the service on its port.
import {
  MessageChannelMain,
  utilityProcess,
  type UtilityProcess,
  type WebContents,
} from 'electron';
import type { FromHost, HostConfig } from '@tindahanpos/service';

const RESTART_DELAYS_MS = [250, 1000, 3000];
const MAX_CRASHES = 5;
const CRASH_WINDOW_MS = 60_000;

export interface SupervisorEvents {
  /** The service refused to start (another instance) or keeps crashing. */
  onFatal: (reason: { code: string; holder?: unknown }) => void;
}

export class ServiceSupervisor {
  private readonly entry: string;
  private readonly config: HostConfig;
  private readonly events: SupervisorEvents;
  private child: UtilityProcess | null = null;
  private ready = false;
  private stopping = false;
  private crashes: number[] = [];
  private readonly clients = new Set<WebContents>();

  constructor(entry: string, config: HostConfig, events: SupervisorEvents) {
    this.entry = entry;
    this.config = config;
    this.events = events;
  }

  start(): void {
    this.ready = false;
    const child = utilityProcess.fork(this.entry, [], {
      serviceName: 'TindahanPOS Service',
      stdio: 'ignore',
    });
    this.child = child;
    child.on('message', (message: FromHost) => {
      if (message.kind === 'ready') {
        this.ready = true;
        for (const wc of this.clients) this.sendPort(wc);
      } else if (message.kind === 'fatal') {
        this.stopping = true;
        this.events.onFatal(
          message.holder === undefined
            ? { code: message.code }
            : { code: message.code, holder: message.holder },
        );
      }
    });
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      this.ready = false;
      for (const wc of this.clients) if (!wc.isDestroyed()) wc.send('pos:service-down');
      if (this.stopping) return;
      const now = Date.now();
      this.crashes = [...this.crashes.filter((t) => now - t < CRASH_WINDOW_MS), now];
      if (this.crashes.length > MAX_CRASHES) {
        this.events.onFatal({ code: 'SERVICE_CRASHING' });
        return;
      }
      const delay =
        RESTART_DELAYS_MS[Math.min(this.crashes.length - 1, RESTART_DELAYS_MS.length - 1)] ?? 1000;
      setTimeout(() => {
        if (!this.stopping) this.start();
      }, delay);
    });
    child.postMessage({ kind: 'init', config: this.config });
  }

  /** Registers a trusted window and gives it a port now (or as soon as the service is ready). */
  connect(wc: WebContents): void {
    if (!this.clients.has(wc)) {
      this.clients.add(wc);
      wc.once('destroyed', () => this.clients.delete(wc));
    }
    if (this.ready) this.sendPort(wc);
  }

  stop(): void {
    this.stopping = true;
    this.child?.postMessage({ kind: 'shutdown' });
    this.child?.kill();
  }

  private sendPort(wc: WebContents): void {
    if (!this.child || wc.isDestroyed()) return;
    const { port1, port2 } = new MessageChannelMain();
    this.child.postMessage({ kind: 'connect', webContentsId: wc.id }, [port1]);
    wc.postMessage('pos:port', null, [port2]);
  }
}
