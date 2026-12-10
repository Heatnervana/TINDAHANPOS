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

startServiceHost({
  post: (message) => parentPort.postMessage(message),
  onMessage: (listener) =>
    parentPort.on('message', (event) => listener(event.data, event.ports.map(wrap))),
});
