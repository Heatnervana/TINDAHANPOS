// utilityProcess entry for the core service (task T021; research R-1). Adapts Electron's parentPort
// and MessagePortMain to the plain shapes that packages/service expects.
import { startServiceHost, type HostPort } from '@tindahanpos/service';
import type { MessagePortMain } from 'electron';

function wrap(port: MessagePortMain): HostPort {
  return {
    post: (message) => port.postMessage(message),
    onMessage: (listener) => port.on('message', (event) => listener(event.data)),
    onClose: (listener) => port.on('close', listener),
    start: () => port.start(),
    close: () => port.close(),
  };
}

const parentPort = process.parentPort;

const host = startServiceHost({
  post: (message) => parentPort.postMessage(message),
  onMessage: (listener) =>
    parentPort.on('message', (event) => listener(event.data, event.ports.map(wrap))),
});

// Record why the service died before it exits; main restarts it. Failures before this point (for
// example, the native module not loading) reach main through stderr (main/service.ts).
const die = (error: unknown) => {
  host.logFatal(error);
  process.exit(70);
};
process.on('uncaughtException', die);
process.on('unhandledRejection', die);
