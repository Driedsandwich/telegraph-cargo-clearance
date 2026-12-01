const element = (id) => document.getElementById(id);
const nodes = Object.fromEntries([
  'decision', 'decision-detail', 'spend', 'ratio', 'ratio-detail', 'task', 'run', 'question',
  'custom', 'task-json', 'template', 'feedback', 'run-form', 'purchase-summary', 'purchases',
  'purchases-empty', 'check-meta', 'issues', 'checks', 'lifetime', 'leaderboard', 'recent',
].map((id) => [id, element(id)]));

const localeUsd = new Intl.NumberFormat('en', { maximumFractionDigits: 6, minimumFractionDigits: 3 });
const money = (value) => value === null ? '—' : localeUsd.format(value);
const countLabel = (verified, total) => `${verified} verified / ${total} ${total === 1 ? 'run' : 'runs'}`;
const taskMap = new Map();
let busy = false;

function node(tag, text, className) {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  if (className) value.className = className;
  return value;
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message ?? 'The request failed.');
  return data;
}

function updateQuestion() {
  nodes.question.textContent = taskMap.get(nodes.task.value)?.question ?? '';
}

function cell(label, ...children) {
  const td = node('td');
  td.dataset.label = label;
  td.append(...children);
  return td;
}

function purchaseRow(purchase) {
  const { step, intent, minerId, candidate, value, fieldStatus, costUsd, signalHash, receiptHashes } = purchase;
  const research = cell('Value and candidate', node('strong', candidate ?? 'Unusable', candidate ? '' : 'hold'),
    node('small', value.answer ?? 'No answer text'));
  if (value.brief !== null || value.sources !== null) {
    const details = node('details');
    details.append(node('summary', 'Sources and brief'));
    if (value.brief !== null) details.append(node('small', value.brief));
    if (value.sources !== null) {
      details.append(node('pre', typeof value.sources === 'string' ? value.sources : JSON.stringify(value.sources, null, 2)));
    }
    research.append(details);
  }

  const audit = cell('Signal and receipts');
  if (signalHash) {
    const link = node('a', signalHash, 'hash');
    link.href = 'https://devnode.telegraphprotocol.com/engine/v1/signal/' + encodeURIComponent(signalHash);
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    audit.append(link);
  } else {
    audit.append(node('small', 'Signal unavailable'));
  }
  audit.append(...receiptHashes.map((hash) => node('small', hash, 'hash')));
  if (!receiptHashes.length) audit.append(node('small', 'Receipts unavailable'));

  const row = node('tr');
  row.append(cell('Step and intent', node('span', step), node('small', intent)),
    cell('Miner', node('span', minerId)), research,
    cell('Field status', ...Object.entries(fieldStatus).map(([field, status]) => node('small', `${field} · ${status}`))),
    cell('Test USDC', node('span', money(costUsd))), audit);
  return row;
}

function localCheck(check) {
  const article = node('article', undefined, 'check');
  const headline = node('div', undefined, 'section-head');
  const exit = check.timedOut ? '15 s timeout' : check.exitCode === null ? 'no exit code' : `exit ${check.exitCode}`;
  headline.append(node('strong', check.candidate),
    node('span', `${check.passed ? 'PASS' : 'FAIL'} · ${exit}`, check.passed ? 'positive' : 'hold'));
  article.append(headline);
  for (const stream of ['stdout', 'stderr']) {
    if (check[stream]) article.append(node('p', stream, 'stream-label'), node('pre', check[stream]));
  }
  if (!check.stdout && !check.stderr) article.append(node('p', 'No verifier output.', 'empty'));
  return article;
}

function dashboard({ leaderboard, recentRuns }) {
  nodes.ratio.textContent = money(leaderboard.costPerVerifiedUsd);
  nodes['ratio-detail'].textContent = `test USDC · ${countLabel(leaderboard.verifiedCount, leaderboard.runCount)}`;
  nodes.lifetime.textContent = `${money(leaderboard.totalCostUsd)} test USDC total`;
  const ranked = leaderboard.byTask.map((task) => {
    const row = node('li');
    const label = node('span', task.title);
    label.append(node('small', countLabel(task.verifiedCount, task.runCount)));
    const ratio = task.costPerVerifiedUsd === null ? '—' : `${money(task.costPerVerifiedUsd)} test USDC`;
    row.append(label, node('strong', ratio));
    return row;
  });
  nodes.leaderboard.replaceChildren(...(ranked.length ? ranked : [node('li', 'No recorded runs.', 'empty')]));

  const saved = recentRuns.map(({ runId, at, title, decision, totalCostUsd }) => {
    const row = node('li');
    const label = node('span');
    const link = node('a', title);
    link.href = '?run=' + encodeURIComponent(runId);
    label.append(link, node('small', new Date(at).toLocaleString()));
    row.append(label, node('strong', `${decision} · ${money(totalCostUsd)} test USDC`));
    return row;
  });
  nodes.recent.replaceChildren(...(saved.length ? saved : [node('li', 'No saved runs.', 'empty')]));
}

function showRun(run) {
  const { decision, purchases, verdict, checks, issues, verifiedCandidate, task, nodeVersion } = run;
  nodes.decision.textContent = decision;
  nodes.decision.className = decision === 'VERIFIED' ? 'positive' : 'hold';
  nodes['decision-detail'].textContent = decision === 'HOLD' && verifiedCandidate
    ? `Local proof · ${verifiedCandidate}` : verifiedCandidate ?? task.title;
  nodes.spend.textContent = money(run.totalCostUsd);
  nodes['purchase-summary'].textContent = `${purchases.length} paid · ${verdict}`;
  nodes.purchases.replaceChildren(...purchases.map(purchaseRow));
  nodes['purchases-empty'].hidden = purchases.length !== 0;
  nodes['check-meta'].textContent = `${task.title} · Node ${nodeVersion}${checks.length ? '' : ' · No candidate executed'}`;
  nodes.issues.hidden = issues.length === 0;
  nodes.issues.replaceChildren(...issues.map(({ input, minerId, message }) =>
    node('li', `${input}${minerId === null ? '' : ` · miner ${minerId}`}. ${message}`)));
  nodes.checks.replaceChildren(...checks.map(localCheck));
  dashboard(run);
}

nodes.task.addEventListener('change', updateQuestion);
nodes.template.addEventListener('click', () => {
  nodes['task-json'].value = JSON.stringify(taskMap.get(nodes.task.value), null, 2);
  nodes['task-json'].focus();
});
nodes['run-form'].addEventListener('submit', async (event) => {
  event.preventDefault();
  if (busy) return;
  const custom = nodes['task-json'].value.trim();
  let input;
  try {
    input = nodes.custom.open && custom ? { task: JSON.parse(custom) } : { taskId: nodes.task.value };
  } catch {
    nodes.feedback.textContent = 'The custom task must be valid JSON.';
    nodes['task-json'].focus();
    return;
  }
  busy = true;
  nodes.run.disabled = true;
  nodes.feedback.textContent = 'Buying answers and checking eligible candidates…';
  try {
    const result = await request('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    showRun(result);
    const url = new URL(location.href);
    url.searchParams.set('run', result.runId);
    history.replaceState(null, '', url);
    nodes.feedback.textContent = result.decision === 'VERIFIED'
      ? 'Run complete. Miners agreed and the local check passed.'
      : 'Run held. See the local verification section for the reasons.';
  } catch (error) {
    nodes.feedback.textContent = error.message;
  } finally {
    busy = false;
    nodes.run.disabled = false;
  }
});

async function init() {
  const { tasks } = await request('/api/tasks');
  for (const task of tasks) taskMap.set(task.id, task);
  nodes.task.replaceChildren(...tasks.map(({ title, id }) => {
    const option = node('option', title);
    option.value = id;
    return option;
  }));
  for (const id of ['task', 'run', 'template']) nodes[id].disabled = false;
  updateQuestion();
  nodes.feedback.textContent = '';
  const selected = new URLSearchParams(location.search).get('run');
  if (selected) showRun(await request('/api/runs/' + encodeURIComponent(selected)));
  else dashboard(await request('/api/runs'));
}

init().catch((error) => { nodes.feedback.textContent = error.message; });
