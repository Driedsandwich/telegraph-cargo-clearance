import { createECDH, createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { Wallet, verifyMessage } from 'ethers';
import { EvaluatorError, INTENT, MAX_LINE_BYTES, validateRow } from './weather.js';

export const CHAIN_ID = 11155111;
export const NODE_URL = 'https://devnode.telegraphprotocol.com';
const KNOWN_ERROR_CODES = new Set([
  'missing_intent_id', 'missing_submitter', 'bad_nonce', 'signature_required',
  'bad_signature', 'signer_mismatch', 'nonce_reused', 'body_too_large',
]);

export async function writeNewFile(path, body, mode) {
  const file = await open(path, 'wx', mode);
  try {
    if (mode === 0o600) await file.chmod(mode);
    await file.writeFile(body);
  } catch (error) {
    await unlink(path).catch(() => {});
    throw error;
  } finally {
    await file.close();
  }
}

export async function generateKey(path) {
  const key = createECDH('secp256k1');
  key.generateKeys();
  await writeNewFile(path, '0x' + key.getPrivateKey('hex').padStart(64, '0') + '\n', 0o600);
}

export async function readRowFile(path) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new EvaluatorError('The row input must be a regular file.');
    const buffer = Buffer.alloc(MAX_LINE_BYTES + 3);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    return buffer.subarray(0, length);
  } finally {
    await file.close();
  }
}

export function prepareSubmission(body) {
  validateRow(body);

  const privateKey = process.env.CONTRIBUTOR_PRIVATE_KEY;
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey ?? '')) {
    throw new EvaluatorError('Set CONTRIBUTOR_PRIVATE_KEY to a 0x-prefixed Ethereum private key.');
  }
  let wallet;
  try {
    wallet = new Wallet(privateKey);
  } catch {
    throw new EvaluatorError('CONTRIBUTOR_PRIVATE_KEY is not a valid secp256k1 private key.');
  }

  const nonce = randomBytes(16).toString('hex');
  const bodySha256 = createHash('sha256').update(body).digest('hex');
  const message = [
    'Telegraph eval-pool submission v1',
    `intent_id: ${INTENT}`,
    `body_sha256: ${bodySha256}`,
    `nonce: ${nonce}`,
    `chain_id: ${CHAIN_ID}`,
  ].join('\n');
  let signature;
  try {
    signature = wallet.signMessageSync(message);
    if (!/^0x[0-9a-f]{130}$/i.test(signature) ||
        verifyMessage(message, signature) !== wallet.address) throw new Error();
  } catch {
    throw new EvaluatorError('EIP-191 signing or local signer recovery failed.');
  }
  const url = new URL('/api/evalpool/submissions', NODE_URL);
  url.searchParams.set('intent_id', INTENT);
  url.searchParams.set('submitter', wallet.address);
  return {
    url,
    body,
    summary: { intentId: INTENT, chainId: CHAIN_ID, rows: 1, submitter: wallet.address, bodySha256 },
    headers: {
      'Content-Type': 'application/x-ndjson',
      'X-Evalpool-Signature': signature,
      'X-Evalpool-Nonce': nonce,
    },
  };
}

export async function sendSubmission(prepared, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(prepared.url, {
      method: 'POST',
      headers: prepared.headers,
      body: prepared.body,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new EvaluatorError('Submission request failed or timed out. Check row status before retrying.');
  }

  const result = await response.json().catch(() => null);
  if (response.status !== 200) {
    const code = KNOWN_ERROR_CODES.has(result?.code) ? ` (${result.code})` : '';
    throw new EvaluatorError(`Evalpool returned HTTP ${response.status}${code}.`);
  }

  const counts = {
    received: result?.received,
    accepted: result?.accepted,
    duplicate: result?.duplicate,
    rejected: result?.rejected,
  };
  if (result?.signed !== true || result.intent_id !== INTENT ||
      typeof result.submitter !== 'string' ||
      result.submitter.toLowerCase() !== prepared.summary.submitter.toLowerCase() ||
      Object.values(counts).some((n) => !Number.isSafeInteger(n) || n < 0) ||
      counts.received !== prepared.summary.rows ||
      counts.accepted + counts.duplicate + counts.rejected !== counts.received) {
    throw new EvaluatorError('Evalpool returned an unexpected receipt. Check row status before retrying.');
  }
  return counts;
}
