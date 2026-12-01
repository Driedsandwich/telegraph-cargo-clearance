const get = (id) => document.getElementById(id);
const form = get('ticket-form');
const example = get('example');
const defaults = Object.fromEntries(new FormData(form));
const examples = {
  open: {},
  sanctions: {
    commodity: 'Crude oil',
    tons: 30000,
    counterparty: 'Petróleos de Venezuela, S.A. (PDVSA)',
    loadPort: 'José Terminal',
    dischargePort: 'Rotterdam',
    buyPriceUsd: 435,
    sellPriceUsd: 462,
  },
  zero: { tons: 0 },
  unresolved: { laycanDate: '2032-04-18' },
};
const labels = { counterparty: 'Counterparty', vessel: 'Vessel', corridor: 'Corridor' };
const metrics = {
  'total-cost': ['totalCostTestUsdc', 6],
  'cost-per-ton': ['costPerTonTestUsdc', 6],
  'desk-margin': ['deskMarginUsdPerTon', 2],
  'net-margin': ['marginAfterIntelligencePerTon', 6],
  'cost-per-outcome': ['costPerUsefulOutcomeTestUsdc', 6],
};
const evidence = get('evidence');
const checkList = get('checks');
const button = get('run-button');

/** @param {number | null | undefined} value @param {number} digits */
function fixed(value, digits) {
  return Number.isFinite(value) ? value.toFixed(digits) : '—';
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function cell(row, label, content, className) {
  const td = element('td', undefined, className);
  td.dataset.label = label;
  const body = element('div');
  body.append(...content);
  td.append(body);
  row.append(td);
}

function evidenceRow(item) {
  const row = element('tr');
  cell(row, 'Step / intent', [element('strong', labels[item.step]), element('small', item.intent)]);
  cell(row, 'Miner', [String(item.minerId)]);
  const answer = [String(item.value ?? '—'), element('small', item.fieldStatus)];
  if (!item.purchased) answer.push(element('small', item.budgetReason ?? 'No purchase'));
  if (item.matches !== null) answer.push(element('small', item.matches, 'matches'));
  cell(row, 'Answer / status', answer);
  cell(row, 'Test USDC', [`${fixed(item.costTestUsdc, 6)} test USDC`], 'number');

  const hashes = [];
  if (item.signalUrl) {
    const signal = element('a');
    signal.href = item.signalUrl;
    signal.append(element('code', item.signalHash));
    hashes.push(signal);
  } else {
    hashes.push('—');
  }
  for (const hash of item.receiptHashes) {
    const receipt = element('small');
    receipt.append(element('code', hash));
    hashes.push(receipt);
  }
  cell(row, 'Signal / receipts', hashes);
  return row;
}

function checkSummary(check) {
  const item = element('li');
  const line = element('div', undefined, 'check-top');
  const name = element('strong', check.target ? `${labels[check.step]} · ${check.target}` : labels[check.step]);
  const state = element('span', `${check.verdict} · ${check.disposition}`, 'check-state');
  state.dataset.state = check.disposition;
  line.append(name, state);
  item.append(line, element('p', check.reason));
  return item;
}

function render(result) {
  const decision = get('decision');
  decision.textContent = result.decision;
  decision.dataset.state = result.decision;
  decision.classList.toggle('is-empty', !result.runId);
  get('reason').textContent = result.reason;

  for (const [id, [name, digits]] of Object.entries(metrics)) {
    get(id).textContent = fixed(result.economics?.[name], digits);
  }
  get('useful-count').textContent = result.checks?.length
    ? ` Useful outcomes: ${result.economics.usefulOutcomes} of ${result.checks.length} checks.`
    : '';

  const checks = result.checks ?? [];
  const rows = checks.flatMap((check) => check.evidence);
  const pending = result.pendingCharges;
  const overcharge = rows.find(({ failure }) => failure === 'charge_exceeded');
  const bought = rows.filter((row) => row.purchased).length;
  const skipped = rows.length - bought - (pending?.count ?? 0);
  const status = get('run-status');
  const receiptCount = rows.reduce((count, row) => count + row.receiptHashes.length, 0);
  get('result-meta').hidden = !result.runId;
  get('run-reference').textContent = result.runId ? `Run ${result.runId}` : '';
  if (pending) {
    status.dataset.state = 'charge-unknown';
    status.textContent = `Charge outcome unknown · ${pending.reservedUsd} test USDC reserved · purchases stopped`;
  } else if (overcharge) {
    status.dataset.state = 'charge-exceeded';
    status.textContent = `Reported charge of ${overcharge.costTestUsdc} test USDC exceeded a limit · purchases stopped`;
  } else {
    status.dataset.state = bought ? 'live' : 'no-purchase';
    status.textContent = !result.runId ? '' : bought
      ? `Live testnet run · ${receiptCount} receipts · ${result.completedAt.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')}`
      : 'No purchase completed';
  }
  get('evidence-note').textContent = checks.length
    ? `${bought} ${bought === 1 ? 'purchase' : 'purchases'}${skipped ? ` · ${skipped} attempts without purchase` : ''}`
    : 'No miner evidence for this ticket.';
  checkList.replaceChildren(...checks.map(checkSummary));
  checkList.hidden = !checks.length;
  evidence.tBodies[0].replaceChildren(...rows.map(evidenceRow));
  evidence.hidden = !rows.length;
}

example.addEventListener('change', () => {
  for (const [key, value] of Object.entries({ ...defaults, ...examples[example.value] })) {
    form.elements.namedItem(key).value = value;
  }
});
form.addEventListener('input', (event) => {
  if (event.target !== example) example.value = 'custom';
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  const ticket = Object.fromEntries(new FormData(form));
  for (const field of ['tons', 'buyPriceUsd', 'sellPriceUsd']) {
    ticket[field] = Number(ticket[field]);
  }
  button.disabled = true;
  button.textContent = 'Running checks…';
  render({ decision: 'RUNNING', reason: 'Checking miners and recording purchases.' });
  try {
    const response = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(ticket),
    });
    const result = await response.json();
    if (response.ok || (response.status === 422 && result.decision === 'REFUSED')) {
      render(result);
    } else {
      render({ decision: 'ERROR', reason: result.message ?? 'The request could not be completed.' });
    }
  } catch {
    render({ decision: 'ERROR', reason: 'The run could not be confirmed. Check the ledger before retrying.' });
  } finally {
    button.disabled = false;
    button.textContent = 'Run checks';
  }
});

async function loadConfig() {
  const notice = get('spend-notice');
  try {
    const response = await fetch('/api/config');
    if (!response.ok) throw new Error();
    const { perRunCapTestUsdc } = await response.json();
    if (!Number.isFinite(perRunCapTestUsdc)) throw new Error();
    const cap = Number(perRunCapTestUsdc.toFixed(2)) === perRunCapTestUsdc
      ? perRunCapTestUsdc.toFixed(2) : String(perRunCapTestUsdc);
    notice.textContent = `Spends test USDC on Telegraph testnet (no real money). Bid budget per run is ${cap} test USDC. A reported charge can exceed the bid.`;
    button.disabled = false;
  } catch {
    notice.textContent = 'The testnet spending cap could not be loaded. Reload to try again.';
  }
}

loadConfig();
