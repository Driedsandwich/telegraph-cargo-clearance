const byId = (id) => document.getElementById(id);
const scenario = byId('scenario');
const input = byId('run-input');
const button = byId('run-button');
const status = byId('status');
const formatNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 });
const formatMoney = new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 6,
});
const money = (value) => formatMoney.format(value);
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

function lane(machine) {
  const card = element('article', undefined, 'lane');
  const header = element('header', undefined, 'lane-header');
  const color = { AGREE: 'good', DISAGREE: 'hold', UNKNOWN: 'neutral' }[machine.verdict];
  header.append(element('h3', machine.label), element('span', machine.verdict, `badge ${color}`));
  const data = element('dl');
  const query = Object.values(machine.request.params).join(machine.id === 'rover' ? ' → ' : ' · ');
  detail(data, 'Request', machine.request.intent, `${machine.request.decision} ${query}`);
  const routerLabel = { bought: 'Bought', refused: 'Refused', failed: 'Failed' }[machine.router.status];
  detail(data, 'Router', element('strong', routerLabel), machine.router.reason);
  const median = machine.value !== null && machine.verdict !== 'AGREE' ? ' median' : '';
  detail(data, 'Value', `${valueWithUnit(machine.value, machine.unit)}${median}`);
  detail(data, 'Cost / quota', `${money(machine.costUsd)} / ${money(machine.quotaUsd)}`, null, 'lane-cost');
  card.append(header, element('p', machine.action, 'action'), element('p', machine.explanation, 'explanation'), data);
  return card;
}

function receipt(row) {
  const tr = element('tr');
  for (const value of [row.step, row.intent, row.minerId, valueWithUnit(row.value, row.unit), row.fieldStatus, money(row.costUsd)]) {
    tr.append(element('td', value));
  }
  const signal = element('td');
  if (row.signalHash) {
    const link = element('a', row.signalHash, 'hash');
    link.href = `https://devnode.telegraphprotocol.com/engine/v1/signal/${encodeURIComponent(row.signalHash)}`;
    signal.append(link);
  } else {
    signal.textContent = 'Unavailable';
  }
  const hashes = element('td', row.receiptHashes.length ? undefined : 'Unavailable');
  hashes.append(...row.receiptHashes.map((hash) => element('span', hash, 'hash')));
  tr.append(signal, hashes);
  return tr;
}

function render(run) {
  const { budget, usefulOutcomes, costPerUsefulOutcomeUsd } = run;
  const link = element('a', 'Run JSON');
  link.href = `/api/runs/${encodeURIComponent(run.runId)}`;
  const mode = run.mode === 'fixture' ? 'Offline fixture' : 'Testnet';
  byId('run-label').replaceChildren(`${names[run.scenario]} · ${mode} · `, link);
  metric('budget-amount', money(budget.spentUsd), `/ ${money(budget.limitUsd)} test USDC`);
  metric('useful', String(usefulOutcomes), `/ ${run.machines.length} machines`);
  metric('cost-per-outcome', costPerUsefulOutcomeUsd === null ? '—' : money(costPerUsefulOutcomeUsd),
    costPerUsefulOutcomeUsd === null ? 'No useful outcomes' : 'test USDC');
  const progress = byId('budget-progress');
  progress.max = budget.limitUsd || 1;
  progress.value = Math.min(budget.spentUsd, budget.limitUsd);
  byId('budget-detail').textContent = `${money(budget.remainingUsd)} remaining`;
  byId('lanes').replaceChildren(...run.machines.map(lane));
  byId('receipt-count').textContent = `${run.receipts.length} ${run.receipts.length === 1 ? 'purchase' : 'purchases'}`;
  const empty = element('td', 'No purchases in this run.');
  empty.colSpan = 8;
  const emptyRow = element('tr');
  emptyRow.append(empty);
  byId('receipt-rows').replaceChildren(...(run.receipts.length ? run.receipts.map(receipt) : [emptyRow]));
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
    input.closest('details').open = true;
    setStatus('The scenario could not be loaded. Paste a run input to continue.', true);
  } finally {
    button.disabled = false;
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
    input.closest('details').open = true;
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
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    const result = await response.json();
    if (!response.ok) {
      input.closest('details').open = true;
      setStatus(result.error || 'The fleet run failed.', true);
      return;
    }
    render(result);
    setStatus('Run complete.');
  } catch {
    setStatus('The console could not read the run response.', true);
  } finally {
    button.disabled = false;
    scenario.disabled = false;
    input.disabled = false;
  }
});

scenario.addEventListener('change', loadScenario);
loadScenario();
