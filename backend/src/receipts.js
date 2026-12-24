// Moodle emails a receipt for every submission, with the task's name in the
// subject. That name is all the app looks at.

import { decodeEntities } from './moodle.js';
import { isOpen } from './rules.js';

const RECEIPTS = [
  /^Підтвердження подання завдання\s*[-–:]\s*(.+)$/i,
  /^You have submitted your assignment submission for (.+)$/i,
  /^Submission confirmation:\s*(.+)$/i,
];

export const RECEIPT_SEARCH =
  'subject:("Підтвердження подання завдання" OR "You have submitted your assignment submission" OR "Submission confirmation")';

export function receiptTitle(subject) {
  const text = decodeEntities(String(subject || '')).replace(/\s+/g, ' ').trim();
  for (const pattern of RECEIPTS) {
    const m = pattern.exec(text);
    if (m) return m[1].trim();
  }
  return null;
}

const comparable = (title) => title.replace(/\s+/g, ' ').trim().toLowerCase();

// Marking the wrong task as done would silence it, so anything less than one
// exact match is ignored.
export function findReceiptTask(tasks, title) {
  const wanted = comparable(title);
  const matches = tasks.filter((task) => isOpen(task)
    && comparable((task.seen && task.seen.title) || task.title) === wanted);
  return matches.length === 1 ? matches[0] : null;
}
