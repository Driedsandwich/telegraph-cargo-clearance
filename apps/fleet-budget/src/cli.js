import { readFile } from 'node:fs/promises';
import { InputError } from './input.js';
import { runFleet } from './run.js';

const [file] = process.argv.slice(2);
if (!file || process.argv.length !== 3) {
  console.error('Usage: node apps/fleet-budget/src/cli.js <run-input.json>');
  process.exitCode = 1;
} else {
  try {
    const input = JSON.parse(await readFile(file, 'utf8'));
    const result = await runFleet(input);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof InputError ? error.message : 'Could not read the input JSON or complete the fleet run.');
    process.exitCode = 1;
  }
}
