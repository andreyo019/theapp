import { createTask, MAX_TITLE } from './rules.js';

const FOLLOWED = ['title', 'course', 'due', 'link'];

// Adds what is new and follows what changed. `seen` remembers what the source
// said last, so the user's own edits survive until the source changes.
export function mergeItems(tasks, items, clock, source) {
  const added = [];
  const updated = [];
  const matched = new Set();
  for (const item of items) {
    const task = tasks.find((t) => t.uids.some((uid) => item.uids.includes(uid)));
    if (task) {
      if (matched.has(task)) continue;
      matched.add(task);
      const seen = task.seen || {};
      const changed = FOLLOWED.filter((field) => item[field] !== seen[field]);
      for (const field of changed) task[field] = item[field];
      task.title = task.title.slice(0, MAX_TITLE);
      if (changed.length) {
        task.seen = pick(item);
        updated.push(task);
      }
      continue;
    }
    if (item.due && item.due < clock.now) continue;
    const created = createTask({ ...item, id: `${source[0]}${item.uids[0]}`, source }, clock, { alerted: false });
    created.seen = pick(item);
    tasks.push(created);
    added.push(created);
    matched.add(created);
  }
  return { added, updated };
}

function pick(item) {
  const seen = {};
  for (const field of FOLLOWED) seen[field] = item[field];
  return seen;
}
