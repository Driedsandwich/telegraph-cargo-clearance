import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

async function smoke(t, holdConfig) {
  const root = mkdtempSync(join(tmpdir(), 'live-smoke-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'scripts');
  mkdirSync(scripts);
  const script = join(scripts, 'live_smoke.sh');
  copyFileSync(new URL('../live_smoke.sh', import.meta.url), script);
  chmodSync(script, 0o700);
  const fakeNode = join(scripts, 'node');
  writeFileSync(fakeNode, `#!/bin/bash
printf 'mock %s\\n' "$2"
case "$2" in
  *zero-tons.json) exit 2 ;;
  *guardrails.json) [[ "${'$'}{FLEET_MODE:-}" == testnet ]] ;;
  *warning-trace.json) exit ${holdConfig ? 2 : 0} ;;
esac
`, { mode: 0o700 });
  const child = spawn(script, {
    stdio: 'ignore',
    env: { ...process.env, PATH: `${scripts}:${process.env.PATH}`, TELEGRAPH_API_KEY: 'smoke-fixture-key' },
  });
  const [status] = await once(child, 'close');
  const runs = join(root, 'runs');
  const [log] = readdirSync(runs);
  const output = readFileSync(join(runs, log), 'utf8');
  assert.equal([...output.matchAll(/^mock /gm)].length, 4);
  assert.match(output, /exit=2 expected=2 tee_exit=0 PASS/);
  return { status, output };
}

test('smoke expects the Cargo refusal and reports four matches', async (t) => {
  const { status, output } = await smoke(t, false);
  assert.equal(status, 0);
  assert.match(output, /Summary: 4 passed, 0 failed/);
});

test('smoke reports Config HOLD as an unexpected CLI exit even when tee succeeds', async (t) => {
  const { status, output } = await smoke(t, true);
  assert.equal(status, 1);
  assert.match(output, /exit=2 expected=0 tee_exit=0 FAIL/);
  assert.match(output, /Summary: 3 passed, 1 failed/);
});
