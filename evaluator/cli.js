#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { generateKey, prepareSubmission, readRowFile, sendSubmission, writeNewFile } from './evalpool.js';
import { EvaluatorError, generateRow } from './weather.js';

const HELP = `Usage:
  node cli.js generate --out items.ndjson
  node cli.js keygen --out contributor.key
  node cli.js submit --file items.ndjson [--dry-run | --send]

submit reads CONTRIBUTOR_PRIVATE_KEY from the environment.
The default is an offline dry-run. --send posts to the Telegraph Sepolia node.`;

function parseCommand(command, args) {
  const options = command === 'submit'
    ? { file: { type: 'string' }, 'dry-run': { type: 'boolean' }, send: { type: 'boolean' } }
    : { out: { type: 'string' } };
  let parsed;
  try {
    parsed = parseArgs({ args, options, tokens: true });
  } catch {
    throw new EvaluatorError('Invalid command options. Use --help for usage.');
  }
  if (new Set(parsed.tokens.map((token) => token.name)).size !== parsed.tokens.length ||
      (command === 'submit' && (!parsed.values.file || (parsed.values.send && parsed.values['dry-run']))) ||
      (command !== 'submit' && !parsed.values.out)) {
    throw new EvaluatorError('Invalid or conflicting command options. Use --help for usage.');
  }
  return parsed.values;
}

async function run([command, ...args]) {
  if ((!command || command === '--help') && args.length === 0) {
    console.log(HELP);
    return;
  }
  if (!['generate', 'keygen', 'submit'].includes(command)) {
    throw new EvaluatorError('Unknown command. Use --help for usage.');
  }
  const options = parseCommand(command, args);
  if (command === 'generate') {
    const body = await generateRow();
    await writeNewFile(options.out, body, 0o644);
    console.log('Generated one verified truth-source row.');
    return;
  }
  if (command === 'keygen') {
    await generateKey(options.out);
    console.log('Created a contributor key file (0600).');
    return;
  }

  const prepared = prepareSubmission(await readRowFile(options.file));
  if (!options.send) {
    console.log(JSON.stringify({ mode: 'dry-run', ...prepared.summary, signatureVerified: true }));
    return;
  }
  const counts = await sendSubmission(prepared);
  console.log(JSON.stringify({ mode: 'send', ...prepared.summary, ...counts }));
  if (counts.rejected > 0) process.exitCode = 1;
}

try {
  await run(process.argv.slice(2));
} catch (error) {
  const messages = {
    EEXIST: 'The output path already exists.',
    ENOENT: 'The input file or output directory does not exist.',
    EACCES: 'The file could not be accessed.',
  };
  console.error(error instanceof EvaluatorError ? error.message : messages[error?.code] ?? 'Evaluator operation failed.');
  process.exitCode = 1;
}
