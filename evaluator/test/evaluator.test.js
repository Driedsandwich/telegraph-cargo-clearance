import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyMessage } from 'ethers';
import { prepareSubmission, sendSubmission } from '../evalpool.js';
import { generateRow, INTENT, validateRow } from '../weather.js';

const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
const sampleUrl = new URL('../examples/weather-truth.ndjson', import.meta.url);
const sample = await readFile(sampleUrl);
const sampleFile = fileURLToPath(sampleUrl);
const exampleKey = '0x' + '1'.padStart(64, '0'); // Public test scalar, never use for funds.
const exampleAddress = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';
const now = () => new Date('2026-11-19T20:15:00.000Z');
const noNetwork = 'data:text/javascript,globalThis.fetch=()=>{throw Error("network disabled by test")}';

function report(station, temp = 0, token = '00') {
  return {
    icaoId: station,
    obsTime: Date.parse('2026-11-19T20:00:00.000Z') / 1000,
    temp,
    rawOb: `METAR ${station} 192000Z AUTO 21013KT 9999 OVC008 ${token}/M02 Q1018`,
  };
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), { status });
}

function cliRun(args, key = exampleKey) {
  return spawnSync(process.execPath, ['--import', noNetwork, cli, ...args], {
    encoding: 'utf8',
    env: { ...process.env, CONTRIBUTOR_PRIVATE_KEY: key },
  });
}

function editRow(edit) {
  const row = JSON.parse(sample);
  edit(row);
  return Buffer.from(JSON.stringify(row) + '\n');
}

test('generation asks the official endpoint for each canonical city and verifies zero and negative values', async () => {
  const expected = new Map([
    ['EGLL', report('EGLL', -1, 'M01')],
    ['OPKC', report('OPKC', 8, '08')],
    ['RJTT', report('RJTT')],
  ]);
  const requested = [];
  const body = await generateRow({
    now,
    fetchImpl: async (href, options) => {
      const url = new URL(href);
      const station = url.searchParams.get('ids');
      assert.equal(url.origin + url.pathname, 'https://aviationweather.gov/api/data/metar');
      assert.equal(url.searchParams.get('format'), 'json');
      assert.equal(options.redirect, 'error');
      requested.push(station);
      return jsonResponse([expected.get(station)]);
    },
  });
  assert.deepEqual(requested, ['EGLL', 'OPKC', 'RJTT']);
  assert.deepEqual(validateRow(body, now().getTime()).map(({ temperatureC }) => temperatureC), [-1, 8, 0]);
  const row = JSON.parse(body);
  assert.equal(row.label_kind, 'truth_source');
  assert.deepEqual(row.source.intent_mapping[INTENT].output.temperature_c, { path: '0.temp', unit: 'Celsius' });
  assert.ok(['prompt', 'chosen', 'rejected'].every((field) => !(field in row)));
});

for (const [description, fetchImpl, reason] of [
  ['HTTP error', async () => jsonResponse({}, 503), /HTTP 503/],
  ['timeout', async () => { throw new Error('timeout'); }, /failed or timed out/],
  ['no observation', async () => new Response(null, { status: 204 }), /HTTP 204/],
  ['non-JSON body', async () => new Response('<html>maintenance</html>'), /not valid JSON/],
  ['oversize body', async () => new Response(' '.repeat(1024 * 1024 + 1)), /exceeds 1 MiB/],
  ['different station', async () => jsonResponse([report('RJTT')]), /requested station/],
  ['multiple observations', async () => jsonResponse([report('EGLL'), report('EGLL')]), /exactly one/],
  ['missing temperature', async () => jsonResponse([report('EGLL', null)]), /temperature is missing/],
  ['non-numeric temperature', async () => jsonResponse([report('EGLL', '0')]), /temperature is missing/],
  ['disagreement with raw Celsius', async () => jsonResponse([report('EGLL', 32)]), /raw METAR/],
  ['disagreement with raw time', async () => jsonResponse([{ ...report('EGLL'), obsTime: report('EGLL').obsTime + 60 }]), /raw METAR/],
  ['stale observation', async () => jsonResponse([{ ...report('EGLL'), obsTime: report('EGLL').obsTime - 7200 }]), /stale/],
  ['future observation', async () => jsonResponse([{ ...report('EGLL'), obsTime: report('EGLL').obsTime + 3600 }]), /timestamps/],
]) {
  test(`generation fails closed on ${description}`, async () => {
    await assert.rejects(generateRow({ fetchImpl, now }), reason);
  });
}

test('a failure in the second city aborts generation of the entire source', async () => {
  const visited = [];
  await assert.rejects(generateRow({
    now,
    fetchImpl: async (url) => {
      const station = new URL(url).searchParams.get('ids');
      visited.push(station);
      return station === 'EGLL' ? jsonResponse([report(station)]) : new Response(null, { status: 204 });
    },
  }), /OPKC:.*204/);
  assert.deepEqual(visited, ['EGLL', 'OPKC']);
});

test('the shipped example has one proof per city and exact official source URLs', () => {
  const evidence = validateRow(sample);
  assert.deepEqual(evidence.map(({ city }) => city), ['London', 'Karachi', 'Tokyo']);
  for (const { station, sourceUrl, fetchedAt, observedAt, temperatureC } of evidence) {
    assert.equal(new URL(sourceUrl).searchParams.get('ids'), station);
    assert.ok(fetchedAt >= observedAt);
    assert.equal(typeof temperatureC, 'number');
  }
});

test('corrupt NDJSON and document changes are rejected before signing', () => {
  const badBodies = [
    Buffer.alloc(0),
    Buffer.alloc(65_540, 0x20),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), sample]),
    Buffer.concat([sample, sample]),
    Buffer.concat([Buffer.from([0xe2, 0x80]), sample]),
    Buffer.concat([sample, Buffer.from([0])]),
    editRow((row) => { row.intent_id = 'FX_NOW_CAD'; }),
    editRow((row) => { row.prompt = 'Unexpected question field'; }),
    editRow((row) => { row.source.base_url = 'https://localhost'; }),
    editRow((row) => { row.source.auth.env_var = 'API_KEY'; }),
    editRow((row) => { row.source.intent_mapping[INTENT].output.temperature_c.path = '0.dewp'; }),
    editRow((row) => { row.source.description = row.source.description.replace('EGLL', 'RJAA'); }),
  ];
  for (const body of badBodies) assert.throws(() => validateRow(body));
});

test('dry-run is offline by default and when explicit, and hashes precisely the file bytes', () => {
  for (const flags of [[], ['--dry-run']]) {
    const output = cliRun(['submit', '--file', sampleFile, ...flags]);
    assert.equal(output.status, 0);
    assert.equal(output.stderr, '');
    assert.deepEqual(JSON.parse(output.stdout), {
      mode: 'dry-run',
      intentId: INTENT,
      chainId: 11155111,
      rows: 1,
      submitter: exampleAddress,
      bodySha256: createHash('sha256').update(sample).digest('hex'),
      signatureVerified: true,
    });
  }
});

test('the CLI rejects conflicting flags, unavailable keys and invalid scalars without printing supplied input', () => {
  const invalidScalar = '0x' + 'f'.repeat(64);
  const submit = ['submit', '--file', sampleFile];
  for (const result of [
    cliRun([...submit, '--send', '--dry-run']),
    cliRun([...submit, '--private-key', exampleKey]),
    cliRun([...submit, '--file', sampleFile]),
    cliRun(submit, ''),
    cliRun(submit, invalidScalar),
  ]) {
    assert.equal(result.status, 1);
    assert.ok(!result.stdout && result.stderr.length > 0);
    assert.ok(!result.stderr.includes(exampleKey) && !result.stderr.includes(invalidScalar));
  }
});

test('keygen creates an exclusive 0600 key file and refuses to follow an existing symlink', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'telegraph-evaluator-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const keyFile = join(directory, 'contributor.key');
  const created = cliRun(['keygen', '--out', keyFile], '');
  assert.equal(created.status, 0);
  const key = (await readFile(keyFile, 'utf8')).trim();
  assert.ok(/^0x[0-9a-f]{64}$/.test(key));
  assert.equal((await stat(keyFile)).mode & 0o777, 0o600);
  assert.ok(!(created.stdout + created.stderr).includes(key));
  assert.equal(cliRun(['submit', '--file', sampleFile], key).status, 0);
  assert.equal(cliRun(['keygen', '--out', keyFile], '').status, 1);
  const symlinkPath = join(directory, 'existing.key');
  await symlink(keyFile, symlinkPath);
  assert.equal(cliRun(['keygen', '--out', symlinkPath], '').status, 1);
  assert.equal((await readFile(keyFile, 'utf8')).trim() === key, true);
});

test('the mocked submit receives an EIP-191 signature over the exact five-line message and raw CRLF bytes', async (t) => {
  const previousKey = process.env.CONTRIBUTOR_PRIVATE_KEY;
  t.after(() => {
    if (previousKey === undefined) delete process.env.CONTRIBUTOR_PRIVATE_KEY;
    else process.env.CONTRIBUTOR_PRIVATE_KEY = previousKey;
  });
  process.env.CONTRIBUTOR_PRIVATE_KEY = exampleKey;
  const body = Buffer.from(sample.toString('utf8').replace(/\n$/, '\r\n'));
  const prepared = prepareSubmission(body);
  const result = await sendSubmission(prepared, async (url, request) => {
    assert.equal(url.origin + url.pathname, 'https://devnode.telegraphprotocol.com/api/evalpool/submissions');
    assert.equal(url.searchParams.get('intent_id'), INTENT);
    assert.equal(url.searchParams.get('submitter'), exampleAddress);
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers['Content-Type'], 'application/x-ndjson');
    assert.deepEqual(request.body, body);
    const nonce = request.headers['X-Evalpool-Nonce'];
    const signature = request.headers['X-Evalpool-Signature'];
    assert.match(nonce, /^[a-f0-9]{32}$/);
    assert.notEqual(nonce, prepareSubmission(body).headers['X-Evalpool-Nonce']);
    assert.match(signature, /^0x[0-9a-f]{130}$/);
    const digest = createHash('sha256').update(body).digest('hex');
    const message = `Telegraph eval-pool submission v1\nintent_id: ${INTENT}\nbody_sha256: ${digest}\nnonce: ${nonce}\nchain_id: 11155111`;
    assert.equal(verifyMessage(message, signature), exampleAddress);
    const digestWithoutCR = createHash('sha256').update(sample).digest('hex');
    assert.notEqual(verifyMessage(message.replace(digest, digestWithoutCR), signature), exampleAddress);
    assert.notEqual(verifyMessage(message + '\n', signature), exampleAddress);
    return jsonResponse({
      intent_id: INTENT, submitter: exampleAddress.toLowerCase(), signed: true,
      received: 1, accepted: 1, duplicate: 0, rejected: 0,
    });
  });
  assert.deepEqual(result, { received: 1, accepted: 1, duplicate: 0, rejected: 0 });
});

test('known evalpool failure codes are surfaced and arbitrary remote error text is suppressed', async () => {
  let calls = 0;
  const mockedFetch = async () => {
    calls++;
    return jsonResponse({ code: 'nonce_reused', error: 'arbitrary remote text' }, 409);
  };
  await assert.rejects(sendSubmission({}, mockedFetch), { message: 'Evalpool returned HTTP 409 (nonce_reused).' });
  assert.equal(calls, 1);
  await assert.rejects(
    sendSubmission({}, async () => jsonResponse({ code: 'arbitrary remote text' }, 418)),
    { message: 'Evalpool returned HTTP 418.' },
  );
});
