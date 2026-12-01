import { spawn } from 'node:child_process';
import { cp, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERIFIER_TIMEOUT_MS = 15_000;
const fixtures = fileURLToPath(new URL('../fixtures/', import.meta.url));
const outputLimit = 32 * 1024;

/** @param {import('node:fs/promises').FileHandle} file */
async function readOutput(file) {
  const buffer = Buffer.alloc(outputLimit + 1);
  const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
  const text = buffer.toString('utf8', 0, Math.min(bytesRead, outputLimit));
  return bytesRead > outputLimit ? text + '\n[output truncated]' : text;
}

/** @param {string} dir @param {string[]} args */
async function runNode(dir, args) {
  const out = await open(join(dir, '.stdout'), 'wx+');
  let err;
  try {
    err = await open(join(dir, '.stderr'), 'wx+');
    const { exitCode, timedOut } = await new Promise((resolve) => {
      const child = spawn(process.execPath, ['--permission', `--allow-fs-read=${dir}`, ...args], {
        cwd: dir,
        env: {},
        shell: false,
        stdio: ['ignore', out.fd, err.fd],
      });
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = child.kill('SIGKILL'); }, VERIFIER_TIMEOUT_MS);
      child.once('error', () => {
        clearTimeout(timer);
        resolve({ exitCode: null, timedOut });
      });
      child.once('close', (exitCode) => {
        clearTimeout(timer);
        resolve({ exitCode, timedOut });
      });
    });
    const [stdout, stderr] = await Promise.all([readOutput(out), readOutput(err)]);
    return { exitCode, timedOut, stdout, stderr };
  } finally {
    await Promise.all([out.close(), err?.close()]);
  }
}

/**
 * Run an approved verifier once. Fixtures and fixed commands use no network.
 * @param {import('./tasks.js').Task} task A resolved task with a trusted verifier.
 * @param {string} candidate
 * @param {{ fixtureRoot?: string, tempRoot?: string }} [options] Local test seams.
 */
export async function verifyCandidate(task, candidate, { fixtureRoot = fixtures, tempRoot = tmpdir() } = {}) {
  if (!task.candidates.includes(candidate)) throw new TypeError('Candidate is not allowlisted.');
  // realpath: on macOS tmpdir() is a symlink (/var -> /private/var) and --allow-fs-read needs the real path
  const dir = await realpath(await mkdtemp(join(tempRoot, 'config-buyer-')));
  try {
    await cp(join(fixtureRoot, task.fixture), dir, { recursive: true });
    if (task.apply.kind === 'json-field') {
      const file = join(dir, task.apply.file);
      const data = JSON.parse(await readFile(file, 'utf8'));
      data[task.apply.field] = candidate;
      await writeFile(file, JSON.stringify(data) + '\n');
    }

    const { command, exitCode: expected, stdoutIncludes = [], stderrIncludes = [],
      stdoutExcludes = [] } = task.verify;
    const args = command.slice(1).map((arg) => arg === '$candidate' ? candidate : arg);
    const result = await runNode(dir, args);
    const { exitCode, timedOut, stdout, stderr } = result;
    const outputMatches = stdoutIncludes.every((text) => stdout.includes(text)) &&
      stderrIncludes.every((text) => stderr.includes(text)) &&
      stdoutExcludes.every((text) => !stdout.includes(text));
    const passed = !timedOut && exitCode === expected && outputMatches;
    const reason = passed ? null : timedOut ? 'timeout' : exitCode === null ? 'verifier_error' :
      exitCode !== expected ? 'exit_code' : 'output_mismatch';
    return { candidate, passed, ...result, reason };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
