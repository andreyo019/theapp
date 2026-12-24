import test from 'node:test';
import assert from 'node:assert/strict';
import { countdown, dueLine, groupTasks, connectLink, readConnectLink, scriptUrls } from '../site/format.js';

const at = (text) => new Date(text).getTime(); // Local time, like the browser.
const NOW = at('2026-10-05T10:00');

test('counts days by the calendar and hours on the last day', () => {
  const cases = [
    ['2026-10-09T23:59', '4', 'days', false],
    ['2026-10-06T00:30', '1', 'day', false],
    ['2026-10-05T16:30', '6', 'hours', false],
    ['2026-10-05T11:00', '1', 'hour', false],
    ['2026-10-05T10:20', '20', 'min', false],
    ['2026-10-05T09:50', '10', 'min late', true],
    ['2026-10-05T07:00', '3', 'hours late', true],
    ['2026-10-04T23:59', '1', 'day late', true],
    ['2026-10-02T09:00', '3', 'days late', true],
  ];
  for (const [due, value, unit, late] of cases) {
    assert.deepEqual(countdown(at(due), NOW), { value, unit, late }, due);
  }
  assert.deepEqual(countdown(null, NOW), { value: '–', unit: 'no date', late: false });
});

test('names near days and dates far ones', () => {
  assert.equal(dueLine(at('2026-10-05T23:59'), NOW), 'today, 23:59');
  assert.equal(dueLine(at('2026-10-06T10:00'), NOW), 'tomorrow, 10:00');
  assert.equal(dueLine(at('2026-10-04T10:00'), NOW), 'yesterday, 10:00');
  assert.equal(dueLine(at('2026-10-09T23:59'), NOW), 'Fri 9 Oct, 23:59');
  assert.equal(dueLine(at('2027-01-15T09:00'), NOW), 'Fri 15 Jan 2027, 09:00');
  assert.equal(dueLine(null, NOW), 'no deadline');
});

test('sorts by deadline, tasks without one last, newest finished first', () => {
  const task = (id, status, due, closedAt = null) => ({ id, status, due, closedAt, createdAt: 0 });
  const groups = groupTasks([
    task('none', 'not_started', null), task('late', 'not_started', 20), task('soon', 'not_started', 10),
    task('going', 'in_progress', 5), task('old', 'done', 1, 1), task('new', 'done', 1, 2),
  ]);
  const ids = (list) => list.map((t) => t.id);
  assert.deepEqual(ids(groups.not_started), ['soon', 'late', 'none']);
  assert.deepEqual(ids(groups.in_progress), ['going']);
  assert.deepEqual(ids(groups.done), ['new', 'old']);
});

test('a phone link carries the connection after the #', () => {
  const connection = { url: 'https://script.google.com/macros/s/AbC-1_2/exec', key: 'k-_9' };
  const link = connectLink('https://example.org/app/', connection);
  assert.ok(link.startsWith('https://example.org/app/#connect='));
  assert.deepEqual(readConnectLink(new URL(link).hash), connection);
  for (const bad of ['', '#', '#connect=', '#connect=%%%', '#connect=e30']) assert.equal(readConnectLink(bad), null);
});

test('accepts script addresses, including the longer university form', () => {
  const plain = 'https://script.google.com/macros/s/AbC/exec';
  const domain = 'https://script.google.com/a/macros/uni.example.edu/s/AbC/exec';
  assert.deepEqual(scriptUrls(` ${plain} `), [plain]);
  assert.deepEqual(scriptUrls(`${plain}?x=1`), [plain]);
  // A university account gets a longer address. The short one is tried first.
  assert.deepEqual(scriptUrls(domain), [plain, domain]);
  assert.throws(() => scriptUrls('https://script.google.com/macros/s/AbC/dev'), /\/exec/);
  assert.throws(() => scriptUrls('https://script.google.com/home/projects/AbC/edit'), /web app/i);
  assert.throws(() => scriptUrls('https://evil.example.com/macros/s/AbC/exec'), /web app/i);
});
