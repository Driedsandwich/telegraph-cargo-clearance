import { readFile } from 'node:fs/promises';
import { Ledger } from '../../packages/core/src/ledger.js';
import { Telegraph } from '../../packages/core/src/telegraph.js';
import { runCargo } from './src/run.js';

const [argument, runId, ...extra] = process.argv.slice(2);
try {
  let result;
  if (argument === '--verify' && runId && !extra.length) {
    const ledger = new Ledger(process.env.CARGO_LEDGER_DIR || '.');
    result = await ledger.verifyRun(runId, new Telegraph());
    if (result.some(({ status }) => status !== 'verified')) process.exitCode = 1;
  } else if (argument && !runId) {
    result = await runCargo(JSON.parse(await readFile(argument, 'utf8')));
    if (result.decision === 'REFUSED') process.exitCode = 2;
  } else {
    console.error('Usage: node apps/cargo-clearance/cli.js <ticket.json> | --verify <run-id>');
    process.exitCode = 2;
  }
  if (result) console.log(JSON.stringify(result, null, 2));
} catch {
  console.error('Could not read the ticket or complete the run. Check local input and ledger settings.');
  process.exitCode = 1;
}
