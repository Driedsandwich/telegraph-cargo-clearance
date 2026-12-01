const byId = (id) => document.getElementById(id);
const scenario = byId('scenario');
const input = byId('run-input');
const button = byId('run-button');
const status = byId('status');
const formatNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const formatTestAmount = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
const testUsdc = (value) => `${formatTestAmount.format(value)} test USDC`;
const editInput = byId('edit-input');
let runCap;
let runMode = 'fixture';
const valueWithUnit = (value, unit) => value === null ? 'Unavailable' : `${formatNumber.format(value)} ${unit}`;
const names = { balanced: 'Balanced shift', 'tight-budget': 'Tight budget', guardrails: 'Guardrails' };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function setStatus(message = '', error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

function metric(id, amount, context) {
  byId(id).replaceChildren(document.createTextNode(`${amount} `), element('span', context, 'metric-context'));
}

function detail(list, name, value, description, className) {
  const row = element('div');
  const content = element('dd', undefined, className);
  content.append(value);
  if (description) content.append(element('small', description));
  row.append(element('dt', name), content);
  list.append(row);
}

function lane(machine, receipts, fixture) {
  const card = element('article', undefined, 'lane');
  const header = element('header', undefined, 'lane-header');
  const color = { AGREE: 'good', DISAGREE: 'hold', UNKNOWN: 'neutral' }[machine.verdict];
  header.append(element('h3', machine.label), element('span', machine.verdict, `badge ${color}`));
  const data = element('dl');
  const query = Object.values(machine.request.params).join(machine.id === 'rover' ? ' → ' : ' · ');
  detail(data, 'Request', machine.request.intent, [machine.request.decision, query].filter(Boolean).join(' '));
  const { status, code, reason, boughtCount } = machine.router;
  const routerLabel = status === 'failed' && code === 'charge_unknown' ? 'Charge outcome unknown'
    : { bought: fixture ? 'Would buy (fixture)' : 'Bought', refused: 'Refused', failed: 'Failed' }[status];
  const progress = status !== 'bought' && boughtCount ? ` · ${boughtCount} ${fixture ? 'simulated' : 'paid'} before stopping` : '';
  detail(data, 'Router', element('strong', routerLabel + progress), reason);
  const median = machine.value !== null && machine.verdict !== 'AGREE' ? ' median' : '';
  detail(data, 'Value', `${valueWithUnit(machine.value, machine.unit)}${median}`);
  detail(data, 'Cost / quota', `${testUsdc(machine.costUsd)} / ${testUsdc(machine.quotaUsd)}`, null, 'lane-cost');
  const hashes = receipts.filter((row) => row.step === `${machine.id}.minerAsk`).flatMap((row) => row.receiptHashes);
  const identifiers = element('span');
  identifiers.append(...hashes.map((hash) => element('code', hash, 'hash')));
  detail(data, fixture ? 'Fixture receipts' : 'Receipts', hashes.length ? identifiers : 'Unavailable');
  card.append(header, element('p', machine.action, 'action'), element('p', machine.explanation, 'explanation'), data);
  return card;
}

function receipt(row, fixture) {
  const tr = element('tr');
  const cells = [
    ['Step', row.step], ['Intent', row.intent], ['Miner', row.minerId],
    ['Value', valueWithUnit(row.value, row.unit)], ['Field status', row.fieldStatus],
    ['Test USDC', testUsdc(row.costUsd)],
  ];
  let signal = 'Unavailable';
  if (row.signalHash) {
    signal = element(fixture ? 'span' : 'a', row.signalHash, 'hash');
    if (!fixture) signal.href = `https://devnode.telegraphprotocol.com/engine/v1/signal/${encodeURIComponent(row.signalHash)}`;
  }
  cells.push(['Signal hash', signal], ['Receipt hashes', ...(
    row.receiptHashes.length ? row.receiptHashes.map((hash) => element('span', hash, 'hash')) : ['Unavailable']
  )]);
  for (const [label, ...items] of cells) {
    const td = element('td');
    td.dataset.label = label;
    const content = element('div');
    content.append(...items);
    td.append(content);
    tr.append(td);
  }
  return tr;
}

function render(run) {
  const { budget, pendingCharges, usefulOutcomes, costPerUsefulOutcomeUsd, receipts } = run;
  const overcharge = receipts.find(({ fieldStatus }) => fieldStatus === 'charge_exceeded');
  const fixture = run.mode === 'fixture';
  const label = byId('run-label');
  const link = element('a', 'Run JSON');
  link.href = `/api/runs/${encodeURIComponent(run.runId)}`;
  label.replaceChildren(`${names[run.scenario]} · `, link);
  label.hidden = false;

  const result = byId('run-result');
  const receiptCount = receipts.reduce((count, row) => count + row.receiptHashes.length, 0);
  if (fixture) {
    result.dataset.state = 'fixture';
    result.textContent = 'OFFLINE FIXTURE · nothing was bought';
  } else if (pendingCharges) {
    result.dataset.state = 'charge-unknown';
    result.textContent = `Charge outcome unknown · ${testUsdc(pendingCharges.reservedUsd)} reserved · purchases stopped`;
  } else if (overcharge) {
    result.dataset.state = 'charge-exceeded';
    result.textContent = `Reported charge of ${testUsdc(overcharge.costUsd)} exceeded a limit · purchases stopped`;
  } else if (run.mode === 'testnet' && receipts.length) {
    result.dataset.state = 'live';
    const time = run.completedAt.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
    result.textContent = `Live testnet run · ${receiptCount} receipts · ${time}`;
  } else {
    result.dataset.state = 'no-purchase';
    result.textContent = 'No purchase completed';
  }

  byId('budget-empty').hidden = true;
  for (const card of document.querySelectorAll('.budget-main, .budget-stat')) card.hidden = false;
  metric('budget-amount', formatTestAmount.format(budget.spentUsd), `test USDC / ${testUsdc(budget.limitUsd)}`);
  metric('useful', String(usefulOutcomes), `/ ${run.machines.length} machines`);
  metric('cost-per-outcome', costPerUsefulOutcomeUsd === null ? '—' : formatTestAmount.format(costPerUsefulOutcomeUsd),
    costPerUsefulOutcomeUsd === null ? 'No useful outcomes' : 'test USDC');
  const progress = byId('budget-progress');
  progress.max = budget.limitUsd || 1;
  progress.value = Math.min(budget.spentUsd, budget.limitUsd);
  const reserved = pendingCharges ? ` · ${testUsdc(pendingCharges.reservedUsd)} reserved` : '';
  byId('budget-detail').textContent = `${testUsdc(budget.remainingUsd)} remaining${reserved}`;

  byId('lanes-empty').hidden = true;
  byId('lanes').replaceChildren(...run.machines.map((machine) => lane(machine, receipts, fixture)));
  byId('receipts-title').textContent = fixture ? 'Fixture receipts' : 'Purchase receipts';
  byId('receipt-count').textContent = receipts.length ? `${receiptCount} ${fixture ? 'fixture ' : ''}receipts` : '';
  byId('receipt-table').hidden = !receipts.length;
  const empty = byId('receipts-empty');
  empty.hidden = receipts.length > 0;
  empty.textContent = fixture ? 'No simulated receipts for this run.'
    : pendingCharges ? 'No confirmed receipts for this run.' : 'No paid answers or receipts for this run.';
  byId('receipt-rows').replaceChildren(...receipts.map((row) => receipt(row, fixture)));
}

function setEditor(open) {
  byId('input-panel').hidden = !open;
  editInput.setAttribute('aria-expanded', String(open));
}

function updateCap() {
  if (runCap === undefined) return;
  let cap = runCap;
  try {
    const budget = JSON.parse(input.value)?.budgetUsd;
    if (Number.isFinite(budget) && budget >= 0) cap = Math.min(cap, budget);
  } catch {
    // The configured ceiling is still available while the input is being edited.
  }
  const amount = Number(cap.toFixed(2)) === cap ? cap.toFixed(2) : String(cap);
  byId('spend-notice').textContent = runMode === 'fixture'
    ? 'Offline fixture: nothing is bought and no test USDC is spent. Set TELEGRAPH_API_KEY on the server for a live testnet run.'
    : `Spends test USDC on Telegraph testnet (no real money). Bid budget per run is ${amount} test USDC. A reported charge can exceed the bid.`;
}

async function loadConfig() {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error();
  const { mode, perRunCapTestUsdc } = await response.json();
  if (!['fixture', 'testnet'].includes(mode) || !Number.isFinite(perRunCapTestUsdc)) throw new Error();
  runCap = perRunCapTestUsdc;
  runMode = mode;
  byId('run-mode').textContent = mode === 'fixture' ? 'Offline fixture' : 'Live testnet';
}

async function loadScenario() {
  button.disabled = true;
  scenario.disabled = true;
  input.disabled = true;
  setStatus();
  try {
    const response = await fetch(`/examples/${scenario.value}.json`);
    if (!response.ok) throw new Error();
    input.value = JSON.stringify(await response.json(), null, 2);
  } catch {
    input.value = '';
    setEditor(true);
    setStatus('The scenario could not be loaded. Paste a run input to continue.', true);
  } finally {
    updateCap();
    button.disabled = runCap === undefined;
    scenario.disabled = false;
    input.disabled = false;
  }
}

byId('run-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  let data;
  try {
    data = JSON.parse(input.value);
  } catch {
    setEditor(true);
    input.focus();
    setStatus('Run input must be valid JSON.', true);
    return;
  }
  button.disabled = true;
  scenario.disabled = true;
  input.disabled = true;
  setStatus('Running the fleet…');
  try {
    const response = await fetch('/api/run', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) {
      setEditor(true);
      setStatus(result.error || 'The fleet run failed.', true);
      return;
    }
    render(result);
    setEditor(false);
    setStatus();
  } catch {
    setStatus('The console could not read the run response.', true);
  } finally {
    button.disabled = false;
    scenario.disabled = false;
    input.disabled = false;
  }
});

editInput.addEventListener('click', () => setEditor(byId('input-panel').hidden));
input.addEventListener('input', updateCap);
scenario.addEventListener('change', loadScenario);

loadConfig().catch(() => {
  byId('run-mode').textContent = 'Mode unavailable';
  byId('spend-notice').textContent = 'Run settings could not be loaded. Reload to try again.';
}).then(loadScenario);
