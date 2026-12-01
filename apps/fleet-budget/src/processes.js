import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const worker = fileURLToPath(new URL('./worker.js', import.meta.url));
const ipcTimeoutMs = 5000;

/** @param {import('./machines.js').MachineId} id @param {typeof fork} [forkImpl] */
export function openMachine(id, forkImpl = fork) {
  const child = forkImpl(worker, [id], {
    env: {}, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  child.on('error', () => { /* Active exchanges handle IPC errors. */ });

  return {
    pid: child.pid ?? null,
    exchange(message, expected) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(failed, ipcTimeoutMs);

        function finish(callback, value) {
          clearTimeout(timer);
          child.off('message', receive);
          child.off('exit', failed);
          child.off('disconnect', failed);
          child.off('error', failed);
          callback(value);
        }

        function failed() {
          finish(reject, new Error('Machine IPC did not complete.'));
        }

        function receive(reply) {
          if (reply?.type === expected) finish(resolve, reply);
          else failed();
        }

        child.once('message', receive);
        child.once('exit', failed);
        child.once('disconnect', failed);
        child.once('error', failed);
        if (!child.connected) failed();
        else child.send(message, (error) => { if (error) failed(); });
      });
    },
    async close() {
      if (child.exitCode === null && child.signalCode === null && child.pid) child.kill('SIGKILL');
      await closed;
    },
  };
}
