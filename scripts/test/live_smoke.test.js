import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

async function smoke(t, { holdConfig = false, missingPurchases = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'live-smoke-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const scripts = join(root, 'scripts');
  mkdirSync(scripts);
  const script = join(scripts, 'live_smoke.sh');
  copyFileSync(new URL('../live_smoke.sh', import.meta.url), script);
  copyFileSync(new URL('../check_smoke_result.mjs', import.meta.url), join(scripts, 'check_smoke_result.mjs'));
  chmodSync(script, 0o700);
  const fakeNode = join(scripts, 'node');
  const receipt = { signalHash: 'signal', receiptHashes: ['receipt'] };
  const check = (verdict, count) => ({ verdict, evidence: Array(count).fill({ ...receipt, purchased: true }) });
  const cargo = { decision: 'HOLD', checks: missingPurchases ? [check('UNKNOWN', 0), check('UNKNOWN', 0)]
    : [check('DISAGREE', 3), check('AGREE', 2)] };
  const fleet = { mode: 'testnet', machines: [
    { id: 'rover', router: { status: 'bought' }, verdict: 'AGREE', minerCount: 2 },
    { id: 'station', router: { status: 'bought' }, verdict: 'DISAGREE', minerCount: 3 },
    { id: 'drone', router: { code: 'value' }, verdict: 'UNKNOWN' },
  ], receipts: missingPurchases ? [] : ['rover', 'rover', 'station', 'station', 'station']
    .map((id) => ({ ...receipt, step: `${id}.minerAsk` })) };
  const config = { decision: holdConfig ? 'HOLD' : 'VERIFIED', purchases: [receipt, receipt] };
  writeFileSync(fakeNode, `#!/bin/bash
if [[ "$1" == scripts/check_smoke_result.mjs ]]; then
  exec "$SMOKE_NODE" "$@"
fi
printf 'mock %s\\n' "$2" >&2
case "$2" in
  *zero-tons.json)
    printf '%s\\n' '{"decision":"REFUSED","checks":[],"economics":{"totalCostTestUsdc":0}}'
    exit 2 ;;
  *open-corridor.json) printf '%s\\n' '${JSON.stringify(cargo)}' ;;
  *guardrails.json)
    [[ "${'$'}{FLEET_MODE:-}" == testnet ]] || exit 1
    printf '%s\\n' '${JSON.stringify(fleet)}' ;;
  *warning-trace.json)
    printf '%s\\n' '${JSON.stringify(config)}'
    exit ${holdConfig ? 2 : 0} ;;
esac
`, { mode: 0o700 });
  const child = spawn(script, {
    stdio: 'ignore',
    env: { ...process.env, PATH: `${scripts}:${process.env.PATH}`, TELEGRAPH_API_KEY: 'smoke-key1',
      SMOKE_NODE: process.execPath },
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
  const { status, output } = await smoke(t);
  assert.equal(status, 0);
  assert.match(output, /Summary: 4 passed, 0 failed/);
});

test('smoke reports Config HOLD as an unexpected CLI exit even when tee succeeds', async (t) => {
  const { status, output } = await smoke(t, { holdConfig: true });
  assert.equal(status, 1);
  assert.match(output, /exit=2 expected=0 tee_exit=0 FAIL/);
  assert.match(output, /Summary: 3 passed, 1 failed/);
});

test('smoke rejects a zero exit from Cargo or Fleet without purchase evidence', async (t) => {
  const { status, output } = await smoke(t, { missingPurchases: true });
  assert.equal(status, 1);
  assert.equal([...output.matchAll(/evidence=missing\nexit=0 expected=0 tee_exit=0 FAIL/g)].length, 2);
  assert.match(output, /Summary: 2 passed, 2 failed/);
});
