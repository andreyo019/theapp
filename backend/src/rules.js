// The daily loop. Nothing here knows about Google, the network or the clock on
// the wall: everything it needs is passed in.

const DAY_MS = 86400000;
const KEEP_CLOSED_DAYS = 90;
export const MAX_TITLE = 300;

const STATUS_AFTER = { yes: 'in_progress', no: 'not_started', done: 'done' };

export function isOpen(task) {
  return task.status === 'not_started' || task.status === 'in_progress';
}

function questionFor(task) {
  return task.status === 'in_progress' ? 'progress' : 'started';
}

export function createTask(fields, clock, { alerted }) {
  return {
    id: fields.id,
    title: String(fields.title).slice(0, MAX_TITLE),
    course: String(fields.course || '').slice(0, MAX_TITLE),
    due: fields.due ?? null,
    source: fields.source,
    link: fields.link || '',
    uids: fields.uids || [],
    status: 'not_started',
    was: null,
    // The day the user was told about the task. Questions start the day after.
    alertedDay: alerted ? clock.today : null,
    ask: null,
    answeredDay: null,
    doneBy: null,
    closedAt: null,
    createdAt: clock.now,
  };
}

export function closeTask(task, doneBy, clock) {
  task.status = 'done';
  task.doneBy = doneBy;
  task.closedAt = clock.now;
  task.ask = null;
}

// askDay is the day on the notification that was tapped. Without it, the answer
// came from the app itself and belongs to the question on screen, or to today.
export function applyAnswer(task, reply, clock, askDay) {
  const status = STATUS_AFTER[reply];
  if (!status) throw new Error(`Unknown answer: ${reply}`);
  if (askDay && !isOpen(task)) return;

  const newerQuestion = task.ask && askDay && askDay < task.ask.day ? task.ask : null;
  task.answeredDay = askDay || (task.ask ? task.ask.day : clock.today);

  if (status === 'done') {
    closeTask(task, 'user', clock);
    return;
  }
  task.status = status;
  task.doneBy = null;
  task.closedAt = null;
  task.was = null;
  task.ask = newerQuestion ? { kind: questionFor(task), day: newerQuestion.day } : null;
}

// Runs once a day. Returns the questions to send.
export function runCheckin(tasks, today) {
  const questions = [];
  for (const task of tasks) {
    if (!isOpen(task) || !task.alertedDay || task.alertedDay >= today) continue;
    if (task.ask) {
      if (task.ask.day >= today) continue;
      task.status = 'not_started'; // No answer counts as No.
      task.ask = null;
    }
    if (task.answeredDay === today) continue;
    task.ask = { kind: questionFor(task), day: today };
    questions.push({ task, kind: task.ask.kind });
  }
  return questions;
}

export function removeTask(task, clock) {
  if (task.status === 'removed') return;
  task.was = task.status;
  task.status = 'removed';
  task.closedAt = clock.now;
  task.ask = null;
}

export function restoreTask(task) {
  if (task.status !== 'removed') return;
  task.status = task.was || 'not_started';
  task.was = null;
  if (task.status !== 'done') task.closedAt = null;
}

export function isExpired(task, now) {
  if (isOpen(task) || !task.closedAt) return false;
  if (task.due && task.due > now) return false;
  return now - task.closedAt > KEEP_CLOSED_DAYS * DAY_MS;
}
