import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGoogle, localTime } from './fake-google.js';
import { feed } from './feed.js';
import { bundle } from '../backend/build.mjs';

const LINK = 'https://moodle.example.edu/calendar/export_execute.php?userid=5&authtoken=abc123';
const ZONE = 'Europe/Kyiv';
const FRIDAY = '20261009T205900Z'; // 23:59 in Kyiv
const essay = { uid: 1, summary: 'Essay is due', start: FRIDAY, course: 'ENG1' };
const moodle = (...events) => ({ code: 200, text: feed(...events) });

function ready(start, events = []) {
  const google = createGoogle({ start });
  google.setup();
  google.addDevice();
  google.world.moodle = moodle(...events);
  google.call('settings', { moodleUrl: LINK });
  return google;
}
const only = (google) => google.call('state').tasks[0];

test('the pasteable file matches the source', async () => {
  assert.equal(readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), await bundle());
});

test('setup can run twice without a second trigger or a new key', () => {
  const google = createGoogle({ start: '2026-10-05 10:00' });
  google.setup();
  const key = google.key();
  google.setup();
  assert.equal(google.key(), key);
  assert.ok(key.length >= 32);
  assert.deepEqual(google.world.triggers.map((t) => [t.getHandlerFunction(), t.minutes]), [['tick', 15]]);
  assert.ok(google.world.logs.some((line) => line.includes(key)));
});

test('refuses callers without the key and never repeats the Moodle link', () => {
  const google = ready('2026-10-05 10:00');
  for (const key of [undefined, '', 'wrong']) {
    const reply = google.post({ key, action: 'state' });
    assert.deepEqual([reply.ok, reply.code, reply.state], [false, 'key', undefined]);
  }
  assert.equal(google.post('not json').ok, false);
  assert.ok(!JSON.stringify(google.call('state')).includes('abc123'));
  assert.ok(!google.get().includes(google.key()));
});

test('before setup every call is refused', () => {
  const google = createGoogle({ start: '2026-10-05 10:00' });
  assert.equal(google.post({ action: 'state' }).ok, false);
  assert.equal(google.post({ key: undefined, action: 'state' }).ok, false);
});

test('an empty Moodle is connected, not broken', () => {
  const google = ready('2026-12-25 10:00');
  const { tasks, settings, sources } = google.call('state');
  assert.deepEqual(tasks, []);
  assert.equal(settings.moodleHost, 'moodle.example.edu');
  assert.deepEqual([sources.moodle.ok, sources.moodle.count, sources.moodle.error], [true, 0, null]);
  google.runUntil('2026-12-27 20:00');
  assert.deepEqual(google.takeSent(), []);
});

test('a bad Moodle link is explained and not saved', () => {
  const google = createGoogle({ start: '2026-10-05 10:00' });
  google.setup();
  google.world.moodle = { code: 200, text: 'Invalid authentication' };
  assert.throws(() => google.call('settings', { moodleUrl: LINK }), /did not accept/);
  assert.throws(() => google.call('settings', { moodleUrl: 'https://example.com' }), /calendar link/);
  assert.equal(google.call('state').settings.moodleHost, '');
});

test('the whole loop, day by day', () => {
  const google = ready('2026-10-05 10:00');
  google.world.moodle = moodle(essay);
  google.runUntil('2026-10-05 12:00');
  const [alert, ...rest] = google.takeSent();
  assert.deepEqual(rest, []);
  assert.deepEqual([alert.type, alert.title, alert.buttons], ['new', 'New task: Essay', false]);
  assert.match(alert.body, /ENG1.*Due Fri 9 Oct, 23:59.*Start now\?/);

  google.runUntil('2026-10-05 23:00');
  assert.deepEqual(google.takeSent(), []);

  google.runUntil('2026-10-06 18:15');
  let [question] = google.takeSent();
  assert.deepEqual([question.type, question.title, question.buttons, question.day],
    ['question', 'Have you started?', true, '2026-10-06']);
  assert.match(question.body, /Essay/);
  google.call('answer', { id: question.taskId, reply: 'yes', askDay: question.day });
  assert.equal(only(google).status, 'in_progress');

  google.runUntil('2026-10-07 18:15');
  [question] = google.takeSent();
  assert.equal(question.title, 'Any progress?');
  google.call('answer', { id: question.taskId, reply: 'no', askDay: question.day });
  assert.equal(only(google).status, 'not_started');

  google.runUntil('2026-10-08 18:15');
  [question] = google.takeSent();
  assert.equal(question.title, 'Have you started?');
  assert.match(question.body, /Due tomorrow, 23:59/);
  google.call('answer', { id: question.taskId, reply: 'done', askDay: question.day });

  google.runUntil('2026-10-12 20:00');
  assert.deepEqual(google.takeSent(), []);
});

test('a task found late in the evening waits until 08:00, and the first question until the day after', () => {
  const google = ready('2026-10-05 22:30');
  google.world.moodle = moodle(essay);
  google.runUntil('2026-10-06 07:45');
  assert.equal(google.call('state').tasks.length, 1);
  assert.deepEqual(google.takeSent(), []);
  google.runUntil('2026-10-06 08:15');
  assert.deepEqual(google.takeSent().map((m) => m.type), ['new']);
  google.runUntil('2026-10-06 23:00');
  assert.deepEqual(google.takeSent(), []);
  google.runUntil('2026-10-07 18:15');
  assert.deepEqual(google.takeSent().map((m) => m.type), ['question']);
});

test('many new tasks at once give one alert', () => {
  const many = [1, 2, 3, 4, 5].map((uid) => ({ uid, summary: `Task ${uid} is due`, start: FRIDAY }));
  const google = ready('2026-10-05 10:00', many);
  google.runUntil('2026-10-05 10:30');
  const sent = google.takeSent();
  assert.deepEqual(sent.map((m) => [m.type, m.title]), [['summary', '5 new tasks']]);
  google.runUntil('2026-10-06 18:15');
  assert.equal(google.takeSent().length, 5);
});

test('days follow the local time zone across midnight and the clock change', () => {
  const google = ready('2026-10-24 23:30');
  google.call('add', { title: 'Read', due: null }); // Still the 24th in Kyiv, 20:30 UTC.
  google.runUntil('2026-10-25 17:45');
  assert.deepEqual(google.takeSent(), []);
  google.runUntil('2026-10-25 18:15'); // Clocks went back that night.
  assert.equal(google.takeSent().length, 1);
});

test('the check-in time can be changed', () => {
  const google = ready('2026-10-05 10:00');
  google.call('add', { title: 'Read' });
  google.call('settings', { checkinTime: '09:30' });
  google.runUntil('2026-10-06 09:45');
  assert.equal(google.takeSent().length, 1);
  assert.throws(() => google.call('settings', { checkinTime: '25:00' }), /time/i);
});

test('a submission receipt finishes the task, and reopening it sticks', () => {
  const google = ready('2026-10-05 10:00', [essay]);
  google.world.emails.push({ subject: 'Підтвердження подання завдання - Essay', at: localTime(ZONE, '2026-10-05 14:00') });
  google.runUntil('2026-10-05 16:00');
  assert.deepEqual([only(google).status, only(google).doneBy], ['done', 'receipt']);
  google.call('answer', { id: only(google).id, reply: 'yes' });
  google.runUntil('2026-10-05 20:00');
  assert.equal(only(google).status, 'in_progress');
});

test('a receipt that Gmail lists late is still found', () => {
  const google = ready('2026-10-05 10:00', [essay]);
  google.runUntil('2026-10-05 12:00');
  google.world.emails.push({ subject: 'Submission confirmation: Essay', at: localTime(ZONE, '2026-10-05 11:58') });
  google.runUntil('2026-10-05 13:00');
  assert.equal(only(google).status, 'done');
});

test('work submitted before the app was connected is recognised', () => {
  const google = createGoogle({ start: '2026-10-05 10:00' });
  google.setup();
  google.runUntil('2026-10-05 12:00');
  google.world.emails.push({ subject: 'Submission confirmation: Essay', at: localTime(ZONE, '2026-10-01 14:00') });
  google.world.moodle = moodle(essay);
  google.call('settings', { moodleUrl: LINK });
  assert.equal(only(google).status, 'done');
});

test('when Moodle fails, tasks stay, the problem is shown and email still works', () => {
  const google = ready('2026-10-05 10:00', [essay]);
  google.world.moodle = { code: 503, text: '' };
  google.runUntil('2026-10-05 12:00');
  let state = google.call('state');
  assert.equal(state.tasks.length, 1);
  assert.equal(state.sources.moodle.ok, false);
  assert.match(state.sources.moodle.error, /503/);
  assert.equal(state.sources.moodle.at, localTime(ZONE, '2026-10-05 10:00'));
  google.world.moodle = { throws: 'DNS error' };
  google.world.emails.push({ subject: 'Submission confirmation: Essay', at: google.world.now });
  google.runUntil('2026-10-05 14:00');
  state = google.call('state');
  assert.match(state.sources.moodle.error, /reach/);
  assert.equal(state.tasks[0].status, 'done');
});

test('missing permission for one source does not stop the others', () => {
  const google = ready('2026-10-05 10:00', [essay]);
  google.world.denied.add('Gmail').add('Calendar');
  const { sources } = google.call('sync');
  assert.deepEqual([sources.moodle.ok, sources.email.ok, sources.calendar.ok], [true, false, false]);
  assert.match(sources.email.error, /permission/i);
});

test('calendar events named as deadlines become tasks', () => {
  const google = ready('2026-10-05 10:00');
  google.world.calendars = {
    'me@example.edu': [
      { id: 'e1', summary: 'Дедлайн: есе', start: { dateTime: '2026-10-09T15:00:00+03:00' }, end: { dateTime: '2026-10-09T16:00:00+03:00' } },
      { id: 'e2', summary: 'Project deadline', start: { date: '2026-10-10' }, end: { date: '2026-10-11' } },
      { id: 'e3', summary: 'Lecture', start: { dateTime: '2026-10-09T15:00:00+03:00' } },
      { id: 'e4', summary: 'Old deadline', status: 'cancelled', start: { date: '2026-10-10' } },
      { id: 'e5', start: { date: '2026-10-10' } },
    ],
    'gone@example.edu': 'broken',
  };
  const { tasks, sources } = google.call('sync');
  assert.deepEqual(tasks.map((t) => [t.title, t.due, t.source]), [
    ['Дедлайн: есе', localTime(ZONE, '2026-10-09 15:00'), 'calendar'],
    ['Project deadline', localTime(ZONE, '2026-10-10 23:59'), 'calendar'],
  ]);
  assert.equal(sources.calendar.ok, true);
});

test('adding, editing, removing and undoing', () => {
  const google = ready('2026-10-05 10:00');
  const due = localTime(ZONE, '2026-10-09 12:00');
  let [task] = google.call('add', { title: '  Read chapter 3 ', course: 'ENG1', due }).tasks;
  assert.deepEqual([task.title, task.course, task.due, task.source], ['Read chapter 3', 'ENG1', due, 'manual']);
  assert.throws(() => google.call('add', { title: '  ' }), /name/i);
  assert.throws(() => google.call('add', { title: 'x', due: 'soon' }), /deadline/i);

  [task] = google.call('edit', { id: task.id, title: 'Read chapter 4', course: '', due: null }).tasks;
  assert.deepEqual([task.title, task.course, task.due], ['Read chapter 4', '', null]);

  assert.deepEqual(google.call('remove', { id: task.id }).tasks, []);
  assert.equal(google.call('restore', { id: task.id }).tasks.length, 1);
  assert.equal(google.post({ key: google.key(), action: 'edit', id: 'nope', title: 'x' }).code, 'gone');
  assert.equal(google.post({ key: google.key(), action: 'dance' }).ok, false);
});

test('a phone that unsubscribed is forgotten, other phones still get messages', () => {
  const google = ready('2026-10-05 10:00');
  google.addDevice('laptop');
  assert.equal(google.call('state').devices, 2);
  google.world.pushStatus = (url) => (url.endsWith('phone') ? 410 : 201);
  const state = google.call('test');
  assert.equal(google.takeSent().length, 1);
  assert.equal(state.devices, 1);
});

test('a push failure is shown, and the question still waits in the app', () => {
  const google = ready('2026-10-05 10:00');
  google.call('add', { title: 'Read' });
  google.world.pushStatus = 500;
  google.runUntil('2026-10-06 18:15');
  const state = google.call('state');
  assert.equal(state.sources.push.ok, false);
  assert.equal(state.tasks[0].ask.kind, 'started');
  assert.equal(state.devices, 1);
});

test('subscribing the same phone twice keeps one entry', () => {
  const google = ready('2026-10-05 10:00');
  google.call('subscribe', { subscription: google.world.devices[0].subscription });
  assert.equal(google.call('state').devices, 1);
  assert.throws(() => google.call('subscribe', { subscription: { endpoint: 'http://x' } }), /notification/i);
  assert.equal(google.call('unsubscribe', { endpoint: google.world.devices[0].subscription.endpoint }).devices, 0);
});

test('finished tasks are cleared away after 90 days', () => {
  const google = ready('2026-10-05 10:00');
  const [task] = google.call('add', { title: 'Read' }).tasks;
  google.call('answer', { id: task.id, reply: 'done' });
  google.world.now += 91 * 86400000;
  google.tick();
  assert.equal([...google.props.keys()].some((k) => k.startsWith('task:')), false);
});

test('a class timetable is checked hourly, not every 15 minutes', () => {
  const google = ready('2026-10-05 10:00');
  google.world.fetched.length = 0;
  google.runUntil('2026-10-05 14:00');
  assert.equal(google.world.fetched.length, 4);
});

test('a very late check-in time is still reached before midnight', () => {
  const google = ready('2026-10-05 10:07');
  google.call('settings', { checkinTime: '23:59' });
  google.call('add', { title: 'Essay' });
  google.runUntil('2026-10-06 23:59');
  assert.deepEqual(google.takeSent().map((m) => m.title), ['Have you started?']);
});

test('a new key locks out every device that had the old one', () => {
  const google = ready('2026-10-05 10:00');
  const before = google.call('state');
  google.props.delete('key');
  google.setup();
  const after = google.call('state');
  assert.notEqual(after.vapidPublicKey, before.vapidPublicKey);
  assert.equal(after.devices, 0);
  assert.equal(after.settings.moodleHost, 'moodle.example.edu');
});

test('refusals carry a code and passing problems do not', () => {
  const google = ready('2026-10-05 10:00');
  assert.equal(google.post({ key: google.key(), action: 'add', title: ' ' }).code, 'refused');
  google.world.busy = true;
  const reply = google.post({ key: google.key(), action: 'add', title: 'Essay' });
  assert.equal(reply.ok, false);
  assert.equal(reply.code, undefined);
});
