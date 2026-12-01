import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { containsPrivateText } from '../../../packages/core/src/private_text.js';

const directory = new URL('../tasks/', import.meta.url);

/**
 * @typedef {{ command: string[], exitCode: number, stdoutIncludes?: string[],
 *   stderrIncludes?: string[], stdoutExcludes?: string[] }} Verifier
 * @typedef {{ kind: 'flag' } | { kind: 'json-field', file: string, field: string }} Application
 * @typedef {{ id: string, title: string, question: string, fixture: string,
 *   candidates: string[], apply: Application, verify: Verifier }} Task
 */

/** @type {Map<string, Task>} */
const catalogue = new Map(readdirSync(directory).filter((name) => name.endsWith('.json')).sort()
  .map((name) => {
    const task = JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
    return [task.id, task];
  }));

export class InputError extends Error {}

/** @param {unknown} value */
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @returns {Task[]} */
export function listTasks() {
  return structuredClone([...catalogue.values()]);
}

/** @param {unknown} input @returns {Task} */
export function resolveTask(input) {
  if (!record(input) || Object.keys(input).length !== 1) {
    throw new InputError('Send exactly one of taskId or task.');
  }
  if (Object.hasOwn(input, 'taskId')) {
    const task = catalogue.get(input.taskId);
    if (!task) throw new InputError('Unknown taskId. Choose one from /api/tasks.');
    return structuredClone(task);
  }

  const task = input.task;
  if (!record(task) || Object.keys(task).length !== 7 || !Object.hasOwn(input, 'task')) {
    throw new InputError('A custom task needs id, title, question, fixture, candidates, apply, and verify.');
  }
  const { id, title, question, fixture, candidates, apply, verify } = task;
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) {
    throw new InputError('Task id must use 1–64 lowercase letters, digits, or hyphens and start with a letter or digit.');
  }
  for (const [label, value, limit] of [['title', title, 100], ['question', question, 1200]]) {
    if (typeof value !== 'string' || !value.trim() || value.length > limit || /[\u0000-\u001F\u007F]/.test(value)) {
      throw new InputError(`Enter a single-line ${label} of at most ${limit} characters.`);
    }
  }
  if ([id, title, question].some(containsPrivateText)) {
    throw new InputError('The task ID, title, and question must omit email addresses, phone numbers, and credentials.');
  }
  const profile = catalogue.get(fixture);
  if (!profile) throw new InputError('Choose a bundled fixture from /api/tasks.');
  if (!Array.isArray(candidates) || !candidates.length || new Set(candidates).size !== candidates.length ||
      !candidates.every((candidate) => profile.candidates.includes(candidate))) {
    throw new InputError('Candidates must be a nonempty, unique subset of the fixture allowlist.');
  }
  if (!isDeepStrictEqual(apply, profile.apply) || !isDeepStrictEqual(verify, profile.verify)) {
    throw new InputError('The apply and verify objects must match the bundled fixture.');
  }
  // Carry forward the approved structures, regardless of how the input was formed.
  return { id, title, question, fixture, candidates: [...candidates],
    apply: structuredClone(profile.apply), verify: structuredClone(profile.verify) };
}
