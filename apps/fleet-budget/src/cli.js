import { readFile } from 'node:fs/promises';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { InputError } from './input.js';
import { ledgerDirectory, runFleet } from './run.js';

const [command, runId, ...extra] = process.argv.slice(2);
try {
  if (command === '--verify-ledger' && runId && !extra.length) {
    const result = await new Ledger(ledgerDirectory()).verifyRun(runId, new Telegraph());
    console.log(JSON.stringify(result, null, 2));
    if (result.some(({ status }) => status !== 'verified')) process.exitCode = 1;
  } else if (command && !command.startsWith('--') && !runId) {
    const result = await runFleet(JSON.parse(await readFile(command, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.error('Usage: node apps/fleet-budget/src/cli.js <run-input.json> | --verify-ledger <run-id>');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof InputError ? error.message : 'Could not read the input JSON or fleet ledger, or complete the fleet run.');
  process.exitCode = 1;
}
