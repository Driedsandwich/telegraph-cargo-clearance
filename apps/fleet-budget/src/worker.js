import { MACHINES, chooseAction, makeRequest } from './machines.js';

/** @type {import('./machines.js').MachineId} */
const id = process.argv[2];
if (!process.send || !Object.hasOwn(MACHINES, id)) process.exit(1);

process.on('message', ({ type, input, evidence }) => {
  if (type === 'start') {
    process.send({ type: 'request', request: makeRequest(id, input) });
  } else if (type === 'evidence') {
    process.send({ type: 'outcome', outcome: chooseAction(id, evidence) });
  }
});
