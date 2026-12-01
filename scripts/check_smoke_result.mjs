import { readFileSync } from 'node:fs';

function hasReceipt(row) {
  return typeof row.signalHash === 'string' && row.signalHash.length > 0
    && Array.isArray(row.receiptHashes) && row.receiptHashes.length > 0
    && row.receiptHashes.every((hash) => typeof hash === 'string' && hash.length > 0);
}

function checkResult(testCase, result) {
  switch (testCase) {
    case 'cargo-refusal':
      return result.decision === 'REFUSED' && result.checks.length === 0
        && result.economics.totalCostTestUsdc === 0;
    case 'cargo-purchases':
      return ['CLEAR', 'HOLD', 'REJECT'].includes(result.decision) && result.checks.length >= 2
        && result.checks.every((check) => ['AGREE', 'DISAGREE'].includes(check.verdict)
          && check.evidence.length >= 2 && check.evidence.every((row) => row.purchased && hasReceipt(row)));
    case 'fleet-purchases':
      return result.mode === 'testnet' && result.machines.find(({ id }) => id === 'drone')?.router.code === 'value'
        && ['rover', 'station'].every((id) => {
          const machine = result.machines.find((machine) => machine.id === id);
          const receipts = result.receipts.filter((row) => row.step === `${id}.minerAsk`);
          return machine?.router.status === 'bought' && ['AGREE', 'DISAGREE'].includes(machine.verdict)
            && receipts.length === machine.minerCount && receipts.every(hasReceipt);
        });
    case 'config-purchases':
      return result.decision === 'VERIFIED' && result.purchases.length === 2 && result.purchases.every(hasReceipt);
    default:
      return false;
  }
}

const [testCase, file] = process.argv.slice(2);
let passed = false;
try {
  passed = Boolean(checkResult(testCase, JSON.parse(readFileSync(file, 'utf8'))));
} catch {
  // Missing or invalid CLI JSON cannot establish purchase evidence.
}
if (!passed) process.exitCode = 1;
