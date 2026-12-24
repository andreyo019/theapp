import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTask, applyAnswer, runCheckin, removeTask, restoreTask, isOpen, isExpired,
} from '../backend/src/rules.js';
import { clockAt } from './helpers.js';

const MON = '2026-10-05', TUE = '2026-10-06', WED = '2026-10-07', THU = '2026-10-08';

function taskFrom(day, extra = {}) {
  const clock = clockAt(`${day}T10:00`);
  return Object.assign(
    createTask({ id: 'a', title: 'Essay', source: 'manual' }, clock, { alerted: true }), extra);
}
const kinds = (questions) => questions.map((q) => q.kind);

test('a new task starts as not started and is not asked about the same day', () => {
  const task = taskFrom(MON);
  assert.equal(task.status, 'not_started');
  assert.deepEqual(runCheckin([task], MON), []);
});

test('the day after, it asks whether the task was started', () => {
  const task = taskFrom(MON);
  assert.deepEqual(kinds(runCheckin([task], TUE)), ['started']);
  assert.deepEqual(task.ask, { kind: 'started', day: TUE });
});

test('a task whose alert has not gone out yet is not asked about', () => {
  const task = createTask({ id: 'a', title: 'Essay' }, clockAt(`${MON}T23:30`), { alerted: false });
  assert.deepEqual(runCheckin([task], TUE), []);
});

test('yes to started moves it to in progress and the next day asks for progress', () => {
  const task = taskFrom(MON);
  runCheckin([task], TUE);
  applyAnswer(task, 'yes', clockAt(`${TUE}T18:05`), TUE);
  assert.equal(task.status, 'in_progress');
  assert.equal(task.ask, null);
  assert.deepEqual(kinds(runCheckin([task], WED)), ['progress']);
});

test('no to started asks the same thing every day', () => {
  const task = taskFrom(MON);
  for (const day of [TUE, WED, THU]) {
    assert.deepEqual(kinds(runCheckin([task], day)), ['started']);
    applyAnswer(task, 'no', clockAt(`${day}T18:05`), day);
    assert.equal(task.status, 'not_started');
  }
});

test('yes to progress keeps asking for progress', () => {
  const task = taskFrom(MON, { status: 'in_progress' });
  for (const day of [TUE, WED, THU]) {
    assert.deepEqual(kinds(runCheckin([task], day)), ['progress']);
    applyAnswer(task, 'yes', clockAt(`${day}T18:05`), day);
    assert.equal(task.status, 'in_progress');
  }
});

test('no progress puts it back to not started', () => {
  const task = taskFrom(MON, { status: 'in_progress' });
  runCheckin([task], TUE);
  applyAnswer(task, 'no', clockAt(`${TUE}T18:05`), TUE);
  assert.equal(task.status, 'not_started');
  assert.deepEqual(kinds(runCheckin([task], WED)), ['started']);
});

test('silence counts as no', () => {
  const task = taskFrom(MON, { status: 'in_progress' });
  runCheckin([task], TUE);
  assert.deepEqual(kinds(runCheckin([task], WED)), ['started']);
  assert.equal(task.status, 'not_started');
});

test('done ends the questions', () => {
  const task = taskFrom(MON);
  runCheckin([task], TUE);
  applyAnswer(task, 'done', clockAt(`${TUE}T18:05`), TUE);
  assert.equal(task.status, 'done');
  assert.equal(task.doneBy, 'user');
  assert.equal(isOpen(task), false);
  assert.deepEqual(runCheckin([task], WED), []);
});

test('answering the next morning counts for the day it was asked', () => {
  const task = taskFrom(MON);
  runCheckin([task], TUE);
  applyAnswer(task, 'yes', clockAt(`${WED}T08:00`));
  assert.equal(task.answeredDay, TUE);
  assert.deepEqual(kinds(runCheckin([task], WED)), ['progress']);
});

test('changing the status before the check-in counts as today\'s answer', () => {
  const task = taskFrom(MON);
  applyAnswer(task, 'yes', clockAt(`${TUE}T12:00`));
  assert.deepEqual(runCheckin([task], TUE), []);
  assert.deepEqual(kinds(runCheckin([task], WED)), ['progress']);
});

test('an offline answer that arrives after the next check-in keeps the newer question', () => {
  const task = taskFrom(MON);
  runCheckin([task], TUE);
  runCheckin([task], WED);
  applyAnswer(task, 'yes', clockAt(`${WED}T20:00`), TUE);
  assert.equal(task.status, 'in_progress');
  assert.deepEqual(task.ask, { kind: 'progress', day: WED });
});

test('a late answer from a notification does not reopen a finished or removed task', () => {
  for (const status of ['done', 'removed']) {
    const task = taskFrom(MON, { status });
    applyAnswer(task, 'yes', clockAt(`${TUE}T20:00`), MON);
    assert.equal(task.status, status);
  }
});

test('the user can reopen a finished task in the app', () => {
  const task = taskFrom(MON);
  applyAnswer(task, 'done', clockAt(`${MON}T12:00`));
  applyAnswer(task, 'yes', clockAt(`${TUE}T12:00`));
  assert.equal(task.status, 'in_progress');
  assert.equal(task.doneBy, null);
  assert.equal(task.closedAt, null);
});

test('overdue tasks are still asked about', () => {
  const task = taskFrom(MON, { due: Date.parse(`${MON}T12:00Z`) });
  assert.deepEqual(kinds(runCheckin([task], THU)), ['started']);
});

test('a second check-in on the same day asks nothing new', () => {
  const task = taskFrom(MON);
  runCheckin([task], TUE);
  assert.deepEqual(runCheckin([task], TUE), []);
  assert.equal(task.status, 'not_started');
});

test('removing can be undone', () => {
  const task = taskFrom(MON, { status: 'in_progress' });
  removeTask(task, clockAt(`${TUE}T12:00`));
  assert.equal(task.status, 'removed');
  assert.deepEqual(runCheckin([task], WED), []);
  restoreTask(task);
  assert.equal(task.status, 'in_progress');
});

test('an unknown answer is refused', () => {
  assert.throws(() => applyAnswer(taskFrom(MON), 'maybe', clockAt(`${TUE}T12:00`)), /answer/i);
});

test('closed tasks expire after 90 days, but not while the deadline is ahead', () => {
  const day = 86400000, now = Date.parse('2027-03-01T00:00Z');
  const closed = (fields) => taskFrom(MON, { status: 'done', ...fields });
  assert.equal(isExpired(closed({ closedAt: now - 91 * day }), now), true);
  assert.equal(isExpired(closed({ closedAt: now - 89 * day }), now), false);
  assert.equal(isExpired(closed({ closedAt: now - 91 * day, due: now + day }), now), false);
  assert.equal(isExpired(taskFrom(MON, { closedAt: null }), now), false);
});
