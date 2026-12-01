import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Ledger } from '../../../packages/core/src/ledger.js';
import { Telegraph } from '../../../packages/core/src/telegraph.js';
import { startPage } from '../../test-support/web.js';
import serverlessConfig from '../api/config.js';
import vercel from '../api/run.js';
import { createAppServer } from '../server.js';
import { mapAnswer } from '../src/mapping.js';
import { INTENT, run } from '../src/run.js';
import { dashboard, dayStore, getRun } from '../src/storage.js';
import { InputError, listTasks, resolveTask } from '../src/tasks.js';
import { VERIFIER_TIMEOUT_MS, verifyCandidate } from '../src/verifier.js';

const key = 'anj_VERIFIER_TEST_KEY';
const originalKey = process.env.TELEGRAPH_API_KEY;
const caps = { perCallUsd: 0.03, perRunUsd: 0.30, perDayUsd: 2 };
const warning = { taskId: 'warning-trace' };
const traces = ['--trace-warnings', '--trace-deprecation', '--no-warnings'];

before(() => { process.env.TELEGRAPH_API_KEY = key; });
after(() => {
  if (originalKey === undefined) delete process.env.TELEGRAPH_API_KEY;
  else process.env.TELEGRAPH_API_KEY = originalKey;
});

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'config-buyer-test-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const tempRoot = join(root, 'scratch');
  await mkdir(tempRoot);
  return { root, budgetCaps: caps, verifierOptions: { tempRoot } };
}

function fake(answers, { costs = [0.01, 0.01], statuses = ['ok', 'ok'] } = {}) {
  const calls = [];
  let index = 0;
  const fetchImpl = async (input, init) => {
    const url = new URL(input);
    const request = init.body ? JSON.parse(init.body) : null;
    calls.push({ url, request, method: init.method, authorization: init.headers.Authorization });
    if (url.pathname.endsWith('/miners')) return Response.json({ miners: [{ id: 'alpha' }, { id: 'beta' }] });
    if (url.pathname.includes('/signal/')) {
      const hash = url.pathname.split('/').at(-1);
      return Response.json({ hash, receipt_hash: hash.replace('signal', 'receipt') });
    }
    const i = index++;
    const minerId = url.pathname.split('/').at(-1);
    if (answers[i] === 402) return Response.json({ message: key }, { status: 402 });
    return Response.json({
      miner_id: minerId, intent: INTENT, cost_usd: costs[i],
      result: { answer: answers[i], sources: ['Node.js documentation'], brief: 'Evidence summary' },
      field_status: { answer: statuses[i], sources: 'ok', brief: 'ok' },
      signal_hash: `signal-${minerId}`,
      fulfillment: { payments: [{ receipt_hash: `receipt-${minerId}` }] },
    });
  };
  return { fetchImpl, calls };
}

test('mapping uses exact canonical tokens, strict boundaries and a single candidate', () => {
  assert.equal(mapAnswer(' --trace-warnings\n', traces), traces[0]);
  assert.equal(mapAnswer('Use `--trace-warnings`. This prints a stack.', traces), traces[0]);
  assert.equal(mapAnswer('Try --trace-warnings or --no-warnings.', traces), null);
  assert.equal(mapAnswer('prefix--trace-warnings', traces), null);
  assert.equal(mapAnswer('--trace-warnings.extra', traces), null);
  assert.equal(mapAnswer('--trace-warnings=true', traces), null);
  assert.equal(mapAnswer('--trace-warnings; touch /tmp/config-buyer-test', traces), null);
  assert.equal(mapAnswer({ answer: traces[0] }, traces), null);
});

test('a purchased shell string is unusable or maps only to the safe flag', async (t) => {
  const options = await workspace(t);
  const marker = join(options.root, 'should-not-exist');
  const raw = fake([`${traces[0]}; touch "${marker}"`, traces[0]]);
  const held = await run(warning, { ...options, ...raw });
  assert.equal(held.decision, 'HOLD');
  assert.equal(held.verdict, 'UNKNOWN');
  assert.equal(held.purchases[0].candidate, null);
  assert.equal(held.issues[0].code, 'unusable_answer');
  assert.equal(held.issues[0].minerId, 'alpha');
  assert.equal(held.totalCostUsd, 0.02);
  assert.deepEqual(held.checks, []);

  const prose = fake([`Use \`${traces[0]}\`. Then touch "${marker}"`, traces[0]]);
  const verified = await run(warning, { ...options, ...prose });
  assert.equal(verified.decision, 'VERIFIED');
  assert.equal(verified.purchases[0].candidate, traces[0]);
  assert.match(verified.checks[0].stderr, /at emitFixtureWarning/);
  await assert.rejects(readFile(marker), { code: 'ENOENT' });
});

test('each catalogue verifier has one passing candidate and checks real output', async (t) => {
  const { verifierOptions } = await workspace(t);
  const expected = {
    'type-strip': '--experimental-strip-types',
    'module-mode': 'module',
    'test-only': '--test-only',
    'heap-limit': '--max-old-space-size=128',
    'warning-trace': '--trace-warnings',
  };
  for (const task of listTasks()) {
    const checks = [];
    for (const candidate of task.candidates) checks.push(await verifyCandidate(task, candidate, verifierOptions));
    assert.deepEqual(checks.filter(({ passed }) => passed).map(({ candidate }) => candidate), [expected[task.id]], task.id);
    assert.ok(checks.every((check) => !check.timedOut));
  }
  assert.deepEqual(await readdir(verifierOptions.tempRoot), []);
});

test('failed file application is rolled back and the paid receipts remain in the ledger', async (t) => {
  const options = await workspace(t);
  const source = new URL('../fixtures/module-mode/package.json', import.meta.url);
  const original = await readFile(source, 'utf8');
  const response = await run({ taskId: 'module-mode' }, { ...options, ...fake(['commonjs', 'commonjs']) });
  assert.equal(response.decision, 'HOLD');
  assert.equal(response.verdict, 'AGREE');
  assert.equal(response.checks.length, 1);
  assert.equal(response.checks[0].passed, false);
  assert.notEqual(response.checks[0].exitCode, 0);
  assert.match(response.checks[0].stderr, /Unexpected token|Failed to load/);
  assert.deepEqual(await readdir(options.verifierOptions.tempRoot), []);
  assert.equal(await readFile(source, 'utf8'), original);
  const records = await readFile(join(options.root, 'runs', `${response.runId}.jsonl`), 'utf8');
  assert.match(records, /receipt-alpha/);
  assert.match(records, /receipt-beta/);
  assert.equal(response.totalCostUsd, 0.02);
  const readback = await new Ledger(options.root).verifyRun(response.runId, new Telegraph(fake([])));
  assert.deepEqual(readback.map(({ status }) => status), ['verified', 'verified']);
});

test('split candidates run in catalogue order and HOLD with both charges if both fail', async (t) => {
  const options = await workspace(t);
  const result = await run(warning, { ...options, ...fake([traces[2], traces[1]]) });
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.verdict, 'DISAGREE');
  assert.equal(result.totalCostUsd, 0.02);
  assert.deepEqual(result.checks.map(({ candidate, passed }) => [candidate, passed]),
    [[traces[1], false], [traces[2], false]]);
  assert.ok(result.issues.some(({ code }) => code === 'miner_disagreement'));
});

test('split answers can produce a proof and stop at the first pass while the decision is HOLD', async (t) => {
  const options = await workspace(t);
  const result = await run(warning, { ...options, ...fake([traces[2], traces[0]]) });
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.verifiedCandidate, traces[0]);
  assert.deepEqual(result.checks.map(({ passed }) => passed), [true]);
  assert.equal(result.leaderboard.verifiedCount, 1);
});

test('cost per verified includes HOLD and interrupted purchases across saved runs', async (t) => {
  const options = await workspace(t);
  const one = await run(warning, { ...options, ...fake([traces[0], traces[0]], { costs: [0.006, 0.008] }) });
  const two = await run(warning, { ...options, ...fake([traces[1], traces[1]]) });
  const third = await run({ taskId: 'heap-limit' }, {
    ...options, ...fake(['--max-old-space-size=128', '--max-old-space-size=128'], { costs: [0.009, 0.01] }),
  });
  const interrupted = new Ledger(options.root);
  interrupted.start('a0a0a0a0-a0a0-a0a0-a0a0-a0a0a0a0a0a0', { task: resolveTask(warning), intent: INTENT });
  interrupted.add({ step: 'minerAsk', intent: INTENT, ok: true, minerId: 'alpha', costUsd: 0.007 });
  const current = dashboard(options.root);
  assert.equal(one.leaderboard.costPerVerifiedUsd, 0.014);
  assert.equal(two.leaderboard.costPerVerifiedUsd, 0.034);
  assert.equal(third.leaderboard.costPerVerifiedUsd, 0.0265);
  assert.deepEqual(current.leaderboard, {
    totalCostUsd: 0.06, verifiedCount: 2, runCount: 4, costPerVerifiedUsd: 0.03,
    byTask: [
      { taskId: 'heap-limit', title: 'Set V8 old space to 128 MiB', totalCostUsd: 0.019,
        verifiedCount: 1, runCount: 1, costPerVerifiedUsd: 0.019 },
      { taskId: 'warning-trace', title: 'Print a warning stack trace', totalCostUsd: 0.041,
        verifiedCount: 1, runCount: 3, costPerVerifiedUsd: 0.041 },
    ],
  });
  assert.equal(getRun(options.root, one.runId).leaderboard.costPerVerifiedUsd, 0.03);
});

test('budget refusals and HTTP 402 are attempts, leave no purchase row, and skip execution', async (t) => {
  const options = await workspace(t);
  const rejected = fake([traces[0], 402]);
  const first = await run(warning, { ...options, ...rejected });
  assert.equal(first.totalCostUsd, 0.01);
  assert.equal(first.purchases.length, 1);
  assert.equal(first.verdict, 'UNKNOWN');
  assert.equal(first.issues[0].code, 'payment_required');
  assert.equal(first.issues[0].minerId, 'beta');
  assert.deepEqual(first.checks, []);
  assert.doesNotMatch(JSON.stringify(first), new RegExp(key));
  const refused = fake([traces[0], traces[0]]);
  const second = await run(warning, { ...options, ...refused, budgetCaps: { ...caps, perDayUsd: 0.01 } });
  assert.equal(second.totalCostUsd, 0);
  assert.equal(second.purchases.length, 0);
  assert.equal(second.issues[0].code, 'budget_refused');
  assert.match(second.issues[0].message, /per_day/);
  assert.equal(refused.calls.filter(({ method }) => method === 'POST').length, 0);
});

test('Config holds without purchasing or running a verifier when miner discovery fails', async (t) => {
  const options = await workspace(t);
  const calls = [];
  const result = await run(warning, { ...options, async fetchImpl(url, { method }) {
    calls.push({ url, method });
    return Response.json({ error: 'Discovery unavailable' }, { status: 503 });
  } });
  assert.deepEqual(calls, [
    { url: 'https://devnode.telegraphprotocol.com/engine/v1/intents/' + INTENT + '/miners', method: 'GET' },
  ]);
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.verdict, 'UNKNOWN');
  assert.equal(result.issues[0].code, 'miner_lookup_failed');
  assert.equal(result.totalCostUsd, 0);
  assert.deepEqual(result.purchases, []);
  assert.deepEqual(result.checks, []);
  assert.equal(getRun(options.root, result.runId).decision, 'HOLD');
});

test('Config restores unknown-charge reservations from its existing ledger', async (t) => {
  const options = await workspace(t);
  const first = fake([traces[0], traces[0]], { costs: [null, 0.01] });
  const held = await run(warning, { ...options, ...first });
  assert.equal(held.decision, 'HOLD');
  assert.equal(held.totalCostUsd, 0);
  assert.equal(first.calls.filter(({ method }) => method === 'POST').length, 1);
  const journal = await readFile(join(options.root, 'runs', `${held.runId}.jsonl`), 'utf8');
  assert.match(journal, /"kind":"charge_unknown".*"reservedUsd":0.01/);
  const lookup = fake([]);
  const audit = await new Ledger(options.root).verifyRun(held.runId, new Telegraph(lookup));
  assert.deepEqual(audit, [{ line: 3, signalHash: 'signal-alpha',
    status: 'pending_verification', evidenceStatus: 'verified' }]);
  assert.equal(lookup.calls.length, 1);
  assert.ok(lookup.calls[0].url.pathname.endsWith('/signal/signal-alpha'));
  const restored = join(options.root, 'restored');
  await mkdir(join(restored, 'runs'), { recursive: true });
  await writeFile(join(restored, 'runs', `${held.runId}.jsonl`), journal);
  const second = fake([traces[0], traces[0]]);
  const refused = await run(warning, { ...options, ...second, root: restored,
    budgetCaps: { ...caps, perDayUsd: 0.01 } });
  assert.equal(second.calls.filter(({ method }) => method === 'POST').length, 0);
  assert.match(refused.issues[0].message, /per_day/);
});

test('Config recovers a reservation after the process is killed during the paid POST', async (t) => {
  const { root } = await workspace(t);
  const env = { ...process.env, TELEGRAPH_API_KEY: key, CONFIG_BUYER_DATA_DIR: root };
  const outputPath = join(root, 'output');
  async function child(args) {
    const output = await open(outputPath, 'w');
    try {
      const processUnderTest = spawn(process.execPath, args, { env, stdio: ['ignore', output.fd, 'inherit'] });
      return await once(processUnderTest, 'close');
    } finally {
      await output.close();
    }
  }
  const script = `
    import { run } from ${JSON.stringify(new URL('../src/run.js', import.meta.url).href)};
    import { writeFileSync } from 'node:fs';
    const result = await run({ taskId: 'warning-trace' }, {
      budgetCaps: { perCallUsd: 0.03, perRunUsd: 0.30, perDayUsd: 0.01 },
      async fetchImpl(url, { method, body }) {
        if (method === 'GET') return Response.json({ miners: [{ id: 'alpha' }, { id: 'beta' }] });
        writeFileSync(process.env.CONFIG_BUYER_DATA_DIR + '/post-' + process.argv[1], body);
        process.kill(process.pid, 'SIGKILL');
      },
    });
    console.log(JSON.stringify(result));`;
  const runProcess = (phase) => child(['--input-type=module', '--eval', script, phase]);
  assert.deepEqual(await runProcess('first'), [null, 'SIGKILL']);
  const sent = JSON.parse(await readFile(join(root, 'post-first'), 'utf8'));
  assert.equal(sent.maxSpendUsd, 0.01);
  const [file] = await readdir(join(root, 'runs'));
  const records = (await readFile(join(root, 'runs', file), 'utf8')).trimEnd().split('\n').map(JSON.parse);
  assert.equal(records.length, 2);
  const [start, attempt] = records;
  assert.equal(attempt.step, 'minerAskStarted');
  assert.match(attempt.attemptId, /^[a-f0-9-]{36}$/);
  assert.equal(attempt.reservedUsd, 0.01);
  assert.equal(attempt.budgetDay, start.at.slice(0, 10));

  assert.deepEqual(await runProcess('restart'), [0, null]);
  const { issues } = JSON.parse(await readFile(outputPath, 'utf8'));
  assert.equal(issues.length, 2);
  assert.ok(issues.every(({ message }) => message.includes('per_day')));
  await assert.rejects(readFile(join(root, 'post-restart')), { code: 'ENOENT' });

  const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
  const offline = 'data:text/javascript,globalThis.fetch=()=>{throw Error("Unexpected request")}';
  assert.deepEqual(await child(['--import', offline, cli, '--verify-ledger', start.runId]), [1, null]);
  assert.deepEqual(JSON.parse(await readFile(outputPath, 'utf8')),
    [{ line: 2, signalHash: null, status: 'pending_verification' }]);
});

test('Config restores settled and unpaid attempts exactly once', async (t) => {
  const options = await workspace(t);
  const result = await run(warning, { ...options, ...fake([traces[0], 402], { costs: [0.007] }) });
  const file = `${result.runId}.jsonl`;
  const journal = await readFile(join(options.root, 'runs', file), 'utf8');
  const records = journal.trimEnd().split('\n').map(JSON.parse);
  const attempts = records.filter(({ step }) => step === 'minerAskStarted');
  const outcomes = records.filter(({ step }) => step === 'minerAsk');
  assert.equal(attempts.length, 2);
  assert.deepEqual(outcomes.map(({ attemptId }) => attemptId), attempts.map(({ attemptId }) => attemptId));
  const restored = join(options.root, 'restored');
  await mkdir(join(restored, 'runs'), { recursive: true });
  await writeFile(join(restored, 'runs', file), journal);
  assert.equal(dayStore(restored).get(attempts[0].budgetDay), 7_000n);
});

test('Config restores each purchase against the UTC day on which it was reserved', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-11-27T23:59:59Z') });
  const options = await workspace(t);
  const mock = fake(traces, { costs: [0.007, 0.01] });
  const result = await run(warning, { ...options, async fetchImpl(url, init) {
    if (init.method === 'POST') t.mock.timers.setTime(Date.parse('2026-11-28T00:00:01Z'));
    return mock.fetchImpl(url, init);
  } });
  assert.equal(result.totalCostUsd, 0.017);
  const name = `${result.runId}.jsonl`;
  const journal = await readFile(join(options.root, 'runs', name), 'utf8');
  const restored = join(options.root, 'restored');
  await mkdir(join(restored, 'runs'), { recursive: true });
  await writeFile(join(restored, 'runs', name), journal);
  assert.equal(dayStore(restored).get('2026-11-27'), 7_000n);
  assert.equal(dayStore(restored).get('2026-11-28'), 10_000n);
});

test('Config does not run a candidate when one paid answer is pending verification', async (t) => {
  const options = await workspace(t);
  const mock = fake([traces[0], traces[0]]);
  const result = await run(warning, { ...options, async fetchImpl(url, init) {
    const response = await mock.fetchImpl(url, init);
    if (!url.endsWith('/alpha')) return response;
    return Response.json({ ...await response.json(), signal_hash: null, fulfillment: null });
  } });
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.totalCostUsd, 0.02);
  assert.deepEqual(result.checks, []);
  assert.equal(result.purchases[0].candidate, null);
  assert.equal(result.purchases[0].fieldStatus.answer, 'pending_verification');
  assert.equal(result.issues[0].code, 'pending_verification');
});

test('Config cannot turn a repeated provider response into two votes', async (t) => {
  const options = await workspace(t);
  const mock = fake([traces[0], traces[0]]);
  const result = await run(warning, { ...options, async fetchImpl(url, init) {
    return mock.fetchImpl(init.method === 'POST' ? url.replace(/\/beta$/, '/alpha') : url, init);
  } });
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.verdict, 'UNKNOWN');
  assert.equal(result.totalCostUsd, 0.02);
  assert.deepEqual(result.checks, []);
  assert.equal(result.purchases[1].minerId, 'beta');
  assert.equal(result.issues[0].code, 'provider_mismatch');
});

test('Config keeps an incomplete pair of payments in the ledger and skips verification', async (t) => {
  const options = await workspace(t);
  const mock = fake([traces[0], traces[0]]);
  const result = await run(warning, { ...options, async fetchImpl(url, init) {
    const response = await mock.fetchImpl(url, init);
    if (!url.endsWith('/alpha')) return response;
    return Response.json({ ...await response.json(), fulfillment: { payments: [
      { amount_uusdc: 5000, receipt_hash: 'receipt-alpha' }, { amount_uusdc: 5000 },
    ] } });
  } });
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.verdict, 'UNKNOWN');
  assert.deepEqual(result.checks, []);
  assert.equal(result.totalCostUsd, 0.02);
  const journal = await readFile(join(options.root, 'runs', `${result.runId}.jsonl`), 'utf8');
  const record = journal.trimEnd().split('\n').map(JSON.parse).find(({ step }) => step === 'minerAsk');
  assert.equal(record.costUsd, 0.01);
  assert.equal(record.kind, 'pending_verification');
  assert.deepEqual(record.receiptHashes, ['receipt-alpha']);
  assert.equal(record.paymentCount, 2);
  assert.equal(record.missingReceiptCount, 1);
});

test('Config keeps and verifies hashes longer than 300 characters', async (t) => {
  const options = await workspace(t);
  const mock = fake([traces[0], traces[0]]);
  const signal = 's'.repeat(301);
  const receipt = 'r'.repeat(301);
  const result = await run(warning, { ...options, async fetchImpl(url, init) {
    const response = await mock.fetchImpl(url, init);
    return url.endsWith('/alpha') ? Response.json({ ...await response.json(), signal_hash: signal,
      fulfillment: { payments: [{ receipt_hash: receipt }] } }) : response;
  } });
  assert.equal(result.decision, 'VERIFIED');
  assert.equal(result.purchases[0].signalHash, signal);
  assert.deepEqual(result.purchases[0].receiptHashes, [receipt]);
  const rows = await new Ledger(options.root).verifyRun(result.runId, {
    getSignal: async (hash) => ({ hash, receipt_hash: hash === signal ? receipt : 'receipt-beta' }),
  });
  assert.deepEqual(rows.map(({ status }) => status), ['verified', 'verified']);
});

test('only the public question is sent, with two distinct paid miners and receipts', async (t) => {
  const options = await workspace(t);
  const telegraph = fake([traces[0], traces[0]]);
  const response = await run(warning, { ...options, ...telegraph });
  assert.equal(response.decision, 'VERIFIED');
  assert.deepEqual(telegraph.calls.map(({ url }) => url.origin), [
    'https://devnode.telegraphprotocol.com',
    'https://backend.telegraphprotocol.com',
    'https://backend.telegraphprotocol.com',
  ]);
  assert.equal(telegraph.calls[0].authorization, undefined);
  for (const { request, authorization } of telegraph.calls.slice(1)) {
    assert.deepEqual(request, { intent: INTENT, params: { question: response.task.question }, maxSpendUsd: 0.01 });
    assert.equal(authorization, `Bearer ${key}`);
  }
  assert.deepEqual(response.purchases.map(({ minerId, signalHash, receiptHashes }) => [minerId, signalHash, receiptHashes]), [
    ['alpha', 'signal-alpha', ['receipt-alpha']],
    ['beta', 'signal-beta', ['receipt-beta']],
  ]);
});

test('custom task requests cannot add a flag, path, command or credential', async (t) => {
  const options = await workspace(t);
  const task = resolveTask(warning);
  const telegraph = fake([]);
  for (const input of [
    { ...task, candidates: ['--eval=1'] },
    { ...task, fixture: '../private' },
    { ...task, verify: { ...task.verify, command: ['sh', '-c', 'exit 0'] } },
    { ...task, question: `Use ${key}?` },
  ]) {
    await assert.rejects(run({ task: input }, { ...options, ...telegraph }), InputError);
  }
  assert.equal(telegraph.calls.length, 0);
  await assert.rejects(readdir(join(options.root, 'runs')), { code: 'ENOENT' });
});

test('Config refuses private text in custom questions and titles before discovery or ledger writes', async (t) => {
  const options = await workspace(t);
  const task = resolveTask(warning);
  const mock = fake([]);
  const cases = [];
  for (const field of ['title', 'question']) {
    for (const sensitive of ['config@example.test', '090-1234-5678', 'A1b2C3d4E5f6G7h8I9j0']) {
      cases.push({ field, sensitive });
    }
  }
  cases.push({ field: 'id', sensitive: 'a1b2c3d4e5f6g7h8i9j0' });
  for (const { field, sensitive } of cases) {
    await assert.rejects(run({ task: { ...task, [field]: sensitive } }, { ...options, ...mock }), (error) => {
      assert.ok(error instanceof InputError);
      assert.match(error.message, /must omit email addresses, phone numbers, and credentials/);
      assert.equal(error.message.includes(sensitive), false);
      return true;
    });
  }
  assert.deepEqual(mock.calls, []);
  await assert.rejects(readdir(join(options.root, 'runs')), { code: 'ENOENT' });
});

test('Config masks private research previews and saves task metadata, verdicts and receipt proof', async (t) => {
  const options = await workspace(t);
  const task = { ...resolveTask(warning), title: 'Custom warning test',
    question: 'Which flag adds stack frames to process warnings?' };
  const mock = fake([traces[0], traces[0]]);
  const result = await run({ task }, { ...options, async fetchImpl(url, init) {
    const response = await mock.fetchImpl(url, init);
    if (init.method !== 'POST') return response;
    const purchase = await response.json();
    return Response.json({ ...purchase, result: {
      answer: purchase.result.answer, sources: { contact: 'config@example.test' },
      brief: 'An upstream note with 415.555.0123 and A1b2C3d4E5f6G7h8I9j0.',
    } });
  } });
  assert.equal(result.decision, 'VERIFIED');
  assert.equal(mock.calls[1].request.params.question, task.question);
  assert.equal(result.purchases[0].value.sources, '{"contact":"[REDACTED]"}');
  assert.equal(result.purchases[0].value.brief, 'An upstream note with [REDACTED] and [REDACTED].');
  assert.match(result.checks[0].stderr, /emitFixtureWarning/);
  const saved = getRun(options.root, result.runId);
  assert.deepEqual(saved.task, { id: task.id, title: task.title, fixture: task.fixture });
  assert.equal(saved.decision, 'VERIFIED');
  assert.deepEqual(saved.purchases[0].receiptHashes, result.purchases[0].receiptHashes);
  assert.deepEqual(saved.purchases[0].value, { answer: null, sources: null, brief: null });
  assert.equal(saved.checks[0].stderr, '');
  const journal = await readFile(join(options.root, 'runs', result.runId + '.jsonl'), 'utf8');
  assert.equal(journal.includes(task.question), false);
  assert.doesNotMatch(journal, /config@example\.test|415\.555\.0123|A1b2C3d4E5f6G7h8I9j0|An upstream note|emitFixtureWarning|resultExcerpt/);
});

async function customFixture(options, source) {
  const fixtureRoot = join(options.root, 'fixtures');
  const fixture = join(fixtureRoot, 'warning-trace');
  await mkdir(fixture, { recursive: true });
  await writeFile(join(fixture, 'sample.cjs'), source);
  return { ...options.verifierOptions, fixtureRoot };
}

test('verifier environment has no API key and echoes are scrubbed from output and ledger', async (t) => {
  const options = await workspace(t);
  const verifierOptions = await customFixture(options, `
    if ('TELEGRAPH_API_KEY' in process.env) process.exit(9);
    console.log('API key absent');
    function emitFixtureWarning() { process.emitWarning('fixture warning'); }
    emitFixtureWarning();
  `);
  const result = await run(warning, { ...options, verifierOptions, ...fake([`Use \`${traces[0]}\`. ${key}`, traces[0]]) });
  assert.equal(result.decision, 'VERIFIED');
  assert.equal(result.checks[0].stdout.trim(), 'API key absent');
  assert.doesNotMatch(JSON.stringify(result), new RegExp(key));
  const ledger = await readFile(join(options.root, 'runs', `${result.runId}.jsonl`), 'utf8');
  assert.doesNotMatch(ledger, new RegExp(key));
});

test('the 15-second deadline kills a stuck verifier, retains output and removes its copy', { timeout: 22_000 }, async (t) => {
  const options = await workspace(t);
  const verifierOptions = await customFixture(options, "console.log('started'); setInterval(() => {}, 1000);");
  assert.equal(VERIFIER_TIMEOUT_MS, 15_000);
  const started = performance.now();
  const result = await run(warning, { ...options, verifierOptions, ...fake([traces[0], traces[0]]) });
  assert.ok(performance.now() - started >= 14_900);
  assert.equal(result.decision, 'HOLD');
  assert.equal(result.totalCostUsd, 0.02);
  assert.deepEqual(result.checks[0], { candidate: traces[0], passed: false, timedOut: true, exitCode: null,
    stdout: 'started\n', stderr: '', reason: 'timeout' });
  assert.deepEqual(await readdir(verifierOptions.tempRoot), []);
});

function callEndpoint(listener, method, url, input, serverless = false, headers) {
  const req = Object.assign(Readable.from(input === undefined ? [] : [JSON.stringify(input)]), {
    method, url, headers: { 'content-type': 'application/json', ...headers },
  });
  if (serverless) req.body = input;
  return new Promise((resolve) => {
    const res = {
      setHeader() {},
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) {
        const text = String(body);
        const json = this.headers['Content-Type'].startsWith('application/json');
        resolve({ status: this.status, body: json ? JSON.parse(text) : text });
      },
    };
    listener(req, res);
  });
}

test('Config checks the run token before contacting Telegraph on either HTTP entry', async (t) => {
  const options = await workspace(t);
  const previous = process.env;
  const token = 'config-rt1';
  process.env = { ...previous, RUN_TOKEN: token, CONFIG_BUYER_DATA_DIR: options.root };
  t.after(() => { process.env = previous; });
  const transport = fake([traces[0], traces[0]]);
  const local = createAppServer({ ...options, ...transport }).listeners('request')[0];
  const globalFetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('No live request may run'));
  for (const [handler, serverless] of [[local, false], [vercel, true]]) {
    for (const provided of [undefined, 'wrong']) {
      const response = await callEndpoint(handler, 'POST', '/api/run', warning, serverless, { 'x-run-token': provided });
      assert.equal(response.status, 401);
      assert.equal(JSON.stringify(response).includes(token), false);
    }
  }
  assert.deepEqual(transport.calls, []);
  assert.equal(globalFetch.mock.callCount(), 0);
  const accepted = await callEndpoint(local, 'POST', '/api/run', warning, false, { 'x-run-token': token });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.decision, 'VERIFIED');
  const invalid = await callEndpoint(vercel, 'POST', '/api/run', {}, true, { 'x-run-token': token });
  assert.equal(invalid.status, 400);
  assert.equal((await callEndpoint(local, 'GET', '/api/config')).status, 200);
});

test('Config returns the same keyed run after a purchase response is lost', async (t) => {
  const options = await workspace(t);
  const previous = process.env;
  process.env = { ...previous, CONFIG_BUYER_DATA_DIR: options.root };
  t.after(() => { process.env = previous; });
  const mock = fake([]);
  let posts = 0;
  const fetchImpl = (url, init) => {
    if (init.method === 'GET') return mock.fetchImpl(url, init);
    posts++;
    throw new Error('Lost response');
  };
  t.mock.method(globalThis, 'fetch', fetchImpl);
  const local = createAppServer({ ...options, fetchImpl }).listeners('request')[0];
  const headers = { 'idempotency-key': 'config-retry1' };
  const first = await callEndpoint(local, 'POST', '/api/run', warning, false, headers);
  const retry = await callEndpoint(vercel, 'POST', '/api/run', warning, true, headers);
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  assert.equal(retry.body.runId, first.body.runId);
  assert.deepEqual(retry.body.pendingCharges, first.body.pendingCharges);
  assert.equal(posts, 1);
});

test('local HTTP routes serve the app, catalogue and persisted runs', async (t) => {
  const options = await workspace(t);
  const server = createAppServer({ ...options, ...fake([traces[0], traces[0]]) });
  const listener = server.listeners('request')[0];
  const page = await callEndpoint(listener, 'GET', '/');
  assert.equal(page.status, 200);
  assert.match(page.body, /Telegraph testnet/);
  assert.match(page.body, /Not run yet/);
  assert.match(page.body, /Results appear after a run\./);
  const catalogue = await callEndpoint(listener, 'GET', '/api/tasks');
  assert.equal(catalogue.body.tasks.length, 5);
  const post = await callEndpoint(listener, 'POST', '/api/run', warning);
  assert.equal(post.status, 200);
  assert.equal(post.body.decision, 'VERIFIED');
  assert.equal(new Date(post.body.completedAt).toISOString(), post.body.completedAt);
  const lookup = await callEndpoint(listener, 'GET', `/api/runs/${post.body.runId}`);
  assert.equal(lookup.status, 200);
  assert.equal(lookup.body.runId, post.body.runId);
  assert.equal(lookup.body.decision, post.body.decision);
  assert.equal(lookup.body.verifiedCandidate, post.body.verifiedCandidate);
  assert.deepEqual(lookup.body.purchases[0].receiptHashes, post.body.purchases[0].receiptHashes);
  assert.equal(lookup.body.task.title, post.body.task.title);
  assert.equal(Object.hasOwn(lookup.body.task, 'question'), false);
  assert.equal(lookup.body.checks[0].stderr, '');
  const history = await callEndpoint(listener, 'GET', '/api/runs');
  assert.equal(history.body.leaderboard.verifiedCount, 1);
  assert.equal((await callEndpoint(listener, 'GET', '/api/runs/bad')).status, 404);
  assert.equal((await callEndpoint(listener, 'POST', '/api/run', { taskId: 'bad' })).status, 400);
});

test('config reports the cap without credentials and the mockup labels its example values', async (t) => {
  const route = createAppServer({ budgetCaps: { perRunUsd: 0 } }).listeners('request')[0];
  const config = await callEndpoint(route, 'GET', '/api/config');
  assert.deepEqual(config, { status: 200, body: { perRunCapTestUsdc: 0 } });

  t.mock.method(globalThis, 'fetch', () => assert.fail('Config must not call Telegraph.'));
  const previous = process.env.BUDGET_PER_RUN_USD;
  process.env.BUDGET_PER_RUN_USD = '0.1234';
  t.after(() => {
    if (previous === undefined) delete process.env.BUDGET_PER_RUN_USD;
    else process.env.BUDGET_PER_RUN_USD = previous;
  });
  assert.deepEqual(await callEndpoint(serverlessConfig, 'GET', '/api/config'),
    { status: 200, body: { perRunCapTestUsdc: 0.1234 } });
  assert.equal((await callEndpoint(serverlessConfig, 'POST', '/api/config')).status, 405);

  const mockup = await callEndpoint(route, 'GET', '/mockup.html');
  assert.match(mockup.body, /STATIC MOCKUP · example values · nothing was bought/);
  assert.match(mockup.body, /0x…example/);
  assert.doesNotMatch(mockup.body, /0x[\da-f]/i);
});

test('a saved run created before the timestamp field uses its ledger close time', async (t) => {
  const { root } = await workspace(t);
  const runId = '12345678-1234-1234-1234-123456789012';
  const ledger = new Ledger(root);
  ledger.start(runId, { task: resolveTask(warning) });
  ledger.close({ runId, decision: 'HOLD', purchases: [] });
  const lines = (await readFile(join(root, 'runs', `${runId}.jsonl`), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(getRun(root, runId).completedAt, lines.at(-1).at);
});

test('Vercel uses the same POST JSON contract with a parsed request body', async (t) => {
  const { root } = await workspace(t);
  const previous = process.env.CONFIG_BUYER_DATA_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.CONFIG_BUYER_DATA_DIR;
    else process.env.CONFIG_BUYER_DATA_DIR = previous;
  });
  process.env.CONFIG_BUYER_DATA_DIR = root;
  t.mock.method(globalThis, 'fetch', fake([traces[0], traces[0]]).fetchImpl);
  const response = await callEndpoint(vercel, 'POST', '/api/run', warning, true);
  assert.equal(response.status, 200);
  assert.equal(response.body.verifiedCandidate, traces[0]);
  assert.equal((await callEndpoint(vercel, 'GET', '/api/run', undefined, true)).status, 405);
});

test('verify page renders flags intact and distinguishes live, recorded and unsuccessful runs', async (t) => {
  const options = await workspace(t);
  let result = await run(warning, { ...options, ...fake([traces[0], traces[0]]) });
  const script = new URL('../web/app.js', import.meta.url);
  const routes = {
    '/api/config': { perRunCapTestUsdc: 0.30 },
    '/api/tasks': { tasks: listTasks() },
    '/api/runs': dashboard(options.root),
    '/api/run': () => result,
    '/api/runs/saved': result,
  };
  const { get, event } = await startPage(script, routes, (get) => { get('task').value = 'heap-limit'; });
  assert.match(get('spend-notice').textContent, /Bid budget per run is 0\.30 test USDC/);
  assert.ok(get('question').children.some((child) =>
    child.tagName === 'code' && child.textContent === '--max-old-space-size=128'));
  await event('run-form', 'submit');
  assert.match(get('purchase-summary').textContent, /^Live testnet run · 2 receipts · .* UTC/);

  const saved = await startPage(script, routes, (get, location) => { location.search = '?run=saved'; });
  assert.match(saved.get('purchase-summary').textContent, /^Recorded run · .* UTC/);

  result = await run(warning, { ...options, ...fake([traces[0]], { costs: [0.04] }) });
  await event('run-form', 'submit');
  assert.match(get('purchase-summary').textContent, /^Reported charge of 0\.04 test USDC exceeded a limit · purchases stopped/);

  result = { ...result, purchases: [] };
  await event('run-form', 'submit');
  assert.equal(get('purchase-summary').textContent, 'No purchase completed');
  assert.equal(get('purchase-table').hidden, true);
});

test('Config shows the reserved amount on a new or recorded run with an unknown charge', async (t) => {
  const options = await workspace(t);
  const mock = fake([]);
  const result = await run(warning, { ...options, fetchImpl: (url, init) => {
    if (init.method === 'POST') throw new Error('Lost response');
    return mock.fetchImpl(url, init);
  } });
  assert.deepEqual(result.pendingCharges, { count: 1, reservedUsd: 0.01, reason: 'charge_unknown' });
  const routes = {
    '/api/config': { perRunCapTestUsdc: 0.30 }, '/api/tasks': { tasks: listTasks() },
    '/api/run': result, '/api/runs': dashboard(options.root),
    '/api/runs/saved': getRun(options.root, result.runId),
  };
  const script = new URL('../web/app.js', import.meta.url);
  const page = await startPage(script, routes);
  await page.event('run-form', 'submit');
  const saved = await startPage(script, routes, (get, location) => { location.search = '?run=saved'; });
  for (const { get } of [page, saved]) {
    assert.match(get('purchase-summary').textContent, /^Charge outcome unknown · 0\.01 test USDC reserved · purchases stopped$/);
    assert.equal(get('purchases-empty').textContent, 'No confirmed receipts for this run.');
  }
});
