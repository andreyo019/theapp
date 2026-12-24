import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeItems } from '../backend/src/sync.js';
import { clockAt } from './helpers.js';

const clock = clockAt('2026-10-05T10:00');
const FRIDAY = Date.parse('2026-10-09T20:59Z');
const item = (fields) => ({ uids: ['1@m'], title: 'Bridge', course: 'C1', due: FRIDAY, link: '', ...fields });

test('adds new items as tasks that still need an alert', () => {
  const tasks = [];
  const { added } = mergeItems(tasks, [item()], clock, 'moodle');
  assert.equal(added.length, 1);
  assert.equal(tasks[0], added[0]);
  assert.equal(added[0].source, 'moodle');
  assert.equal(added[0].alertedDay, null);
});

test('does not add the same item twice', () => {
  const tasks = [];
  mergeItems(tasks, [item()], clock, 'moodle');
  const second = mergeItems(tasks, [item()], clock, 'moodle');
  assert.deepEqual([tasks.length, second.added.length, second.updated.length], [1, 0, 0]);
});

test('skips items whose deadline has passed', () => {
  assert.equal(mergeItems([], [item({ due: clock.now - 1 })], clock, 'moodle').added.length, 0);
});

test('follows a changed deadline or name', () => {
  const tasks = [];
  mergeItems(tasks, [item()], clock, 'moodle');
  const { updated } = mergeItems(tasks, [item({ due: FRIDAY + 1000, title: 'Bridge v2' })], clock, 'moodle');
  assert.equal(updated.length, 1);
  assert.equal(tasks[0].due, FRIDAY + 1000);
  assert.equal(tasks[0].title, 'Bridge v2');
});

test('a removed task is not added again', () => {
  const tasks = [];
  mergeItems(tasks, [item()], clock, 'moodle');
  tasks[0].status = 'removed';
  assert.equal(mergeItems(tasks, [item()], clock, 'moodle').added.length, 0);
});

test('two notices that used to be one do not become a second task', () => {
  const tasks = [];
  mergeItems(tasks, [item({ uids: ['1@m', '2@m'] })], clock, 'moodle');
  const later = FRIDAY + 86400000;
  mergeItems(tasks, [item({ uids: ['1@m'] }), item({ uids: ['2@m'], due: later })], clock, 'moodle');
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].due, FRIDAY);
});

test('what the user edited stays until Moodle itself changes that field', () => {
  const tasks = [];
  mergeItems(tasks, [item()], clock, 'moodle');
  Object.assign(tasks[0], { title: 'My bridge', due: FRIDAY - 5000 });
  mergeItems(tasks, [item()], clock, 'moodle');
  assert.deepEqual([tasks[0].title, tasks[0].due], ['My bridge', FRIDAY - 5000]);
  mergeItems(tasks, [item({ due: FRIDAY + 1000 })], clock, 'moodle');
  assert.deepEqual([tasks[0].title, tasks[0].due], ['My bridge', FRIDAY + 1000]);
});

test('very long names are cut and do not count as a change every time', () => {
  const tasks = [];
  const long = item({ title: 'x'.repeat(1000) });
  mergeItems(tasks, [long], clock, 'calendar');
  assert.equal(mergeItems(tasks, [long], clock, 'calendar').updated.length, 0);
  mergeItems(tasks, [{ ...long, due: FRIDAY + 1000 }], clock, 'calendar');
  assert.equal(tasks[0].title.length, 300);
});
