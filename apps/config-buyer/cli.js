import { readFile } from 'node:fs/promises';
import { Ledger } from '../../packages/core/src/ledger.js';
import { Telegraph } from '../../packages/core/src/telegraph.js';
import { run } from './src/run.js';
import { dataDir } from './src/storage.js';
import { InputError } from './src/tasks.js';

const [command, runId] = process.argv.slice(2);
try {
  if (command === '--verify-ledger' && runId) {
    const ledger = new Ledger(dataDir());
    const result = await ledger.verifyRun(runId, new Telegraph());
    console.log(JSON.stringify(result, null, 2));
    if (result.some(({ status }) => status !== 'verified')) process.exitCode = 1;
  } else if (command && !command.startsWith('--') && !runId) {
    const result = await run(JSON.parse(await readFile(command, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    if (result.decision === 'HOLD') process.exitCode = 2;
  } else {
    console.error('Usage: node cli.js <request.json> or node cli.js --verify-ledger <runId>');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof InputError ? error.message : 'Could not read the request, run data, or budget configuration.');
  process.exitCode = 1;
}
