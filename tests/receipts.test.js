import test from 'node:test';
import assert from 'node:assert/strict';
import { receiptTitle, findReceiptTask } from '../backend/src/receipts.js';

test('finds the task name in each kind of receipt', () => {
  assert.equal(receiptTitle('Підтвердження подання завдання - №7 – міст – 4 бали'), '№7 – міст – 4 бали');
  assert.equal(receiptTitle('You have submitted your assignment submission for Bridge report'), 'Bridge report');
  assert.equal(receiptTitle('Submission confirmation: Quiz 3'), 'Quiz 3');
});

test('other Moodle emails are not receipts', () => {
  for (const subject of ['Прострочено: міст', '[Moodle-Reminder] (C1) Строк міст спливає', '', undefined]) {
    assert.equal(receiptTitle(subject), null);
  }
});

const open = (id, title) => ({ id, title, status: 'not_started' });

test('matches the exact name, ignoring case and spacing', () => {
  const tasks = [open('a', '№7 – міст – 4 бали'), open('b', '№7 – міст – 4 бали (копія)')];
  assert.equal(findReceiptTask(tasks, ' №7 –  Міст – 4 бали').id, 'a');
  assert.equal(findReceiptTask(tasks, '№7'), null);
});

test('two open tasks with the same name match nothing', () => {
  assert.equal(findReceiptTask([open('a', 'Quiz'), open('b', 'Quiz')], 'Quiz'), null);
});

test('finished tasks do not get in the way', () => {
  const tasks = [{ ...open('a', 'Quiz'), status: 'done' }, open('b', 'Quiz')];
  assert.equal(findReceiptTask(tasks, 'Quiz').id, 'b');
});

test('a renamed task is still found by its Moodle name', () => {
  const task = { ...open('a', 'My bridge'), seen: { title: 'Bridge' } };
  assert.equal(findReceiptTask([task], 'Bridge').id, 'a');
});
