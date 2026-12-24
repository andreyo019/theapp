import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMoodleUrl, parseFeed, feedItems } from '../backend/src/moodle.js';

export function feed(...events) {
  const lines = ['BEGIN:VCALENDAR', 'METHOD:PUBLISH', 'VERSION:2.0'];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@moodle.example.edu`, `SUMMARY:${e.summary}`,
      `DTSTART:${e.start}`, `DTEND:${e.end || e.start}`);
    if (e.course) lines.push(`CATEGORIES:${e.course}`);
    lines.push('END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].join('\r\n');
}
const AT = '20261009T205900Z';
const itemsFrom = (...events) => feedItems(parseFeed(feed(...events)));

test('reads the name, course, deadline and a link to that day in Moodle', () => {
  const [item] = itemsFrom({ uid: 7, summary: 'Bridge report is due', start: AT, course: 'ENG1' });
  assert.deepEqual(item, {
    uids: ['7@moodle.example.edu'],
    title: 'Bridge report',
    course: 'ENG1',
    due: Date.parse('2026-10-09T20:59:00Z'),
    link: 'https://moodle.example.edu/calendar/view.php?view=day&time=1791579540',
  });
});

test('joins folded lines and undoes calendar escaping', () => {
  const text = feed({ uid: 1, summary: 'Read\\, write\\; and dr\r\n aw &amp; build is due', start: AT });
  assert.equal(feedItems(parseFeed(text))[0].title, 'Read, write; and draw & build');
});

test('strips the wording Moodle adds, in English and Ukrainian', () => {
  for (const summary of ['Міст is due', 'Міст closes', 'Строк Міст спливає', 'Міст закрито', 'Міст закривається', 'Міст']) {
    assert.equal(itemsFrom({ uid: 1, summary, start: AT })[0].title, 'Міст', summary);
  }
});

test('ignores classes, attendance, openings and grading', () => {
  assert.deepEqual(itemsFrom(
    { uid: 1, summary: 'Lecture', start: '20261009T080000Z', end: '20261009T092000Z' },
    { uid: 2, summary: 'Attendance', start: AT },
    { uid: 3, summary: 'Відвідування (Group 2)', start: AT },
    { uid: 4, summary: 'Quiz 3 opens', start: AT },
    { uid: 5, summary: 'Тест 3 відкрито', start: AT },
    { uid: 6, summary: 'Essay is due to be graded', start: AT },
  ), []);
});

test('two notices about the same task become one', () => {
  const items = itemsFrom(
    { uid: 1, summary: 'Week 12 is due', start: AT, course: 'C1' },
    { uid: 2, summary: 'Week 12 closes', start: AT, course: 'C1' });
  assert.equal(items.length, 1);
  assert.deepEqual(items[0].uids, ['1@moodle.example.edu', '2@moodle.example.edu']);
});

test('same name in another course or at another time stays separate', () => {
  assert.equal(itemsFrom(
    { uid: 1, summary: 'Quiz closes', start: AT, course: 'C1' },
    { uid: 2, summary: 'Quiz closes', start: AT, course: 'C2' },
    { uid: 3, summary: 'Quiz closes', start: '20261016T205900Z', course: 'C1' }).length, 3);
});

test('an empty calendar is fine, anything else is an error', () => {
  assert.deepEqual(itemsFrom(), []);
  assert.throws(() => parseFeed('Invalid authentication'), /link/i);
  assert.throws(() => parseFeed('no export'), /switched off/i);
  assert.throws(() => parseFeed('<!DOCTYPE html><title>Log in</title>'), /link/i);
});

const LINK = 'https://moodle.example.edu/calendar/export_execute.php?userid=5&authtoken=abc123';

test('the Moodle link always asks for everything in the next 60 days', () => {
  for (const extra of ['', '&preset_what=courses&preset_time=weeknow', '&preset_time=custom&preset_what=all']) {
    const url = normalizeMoodleUrl(`  ${LINK}${extra} `);
    assert.equal(url, `${LINK}&preset_what=all&preset_time=recentupcoming`);
  }
});

test('explains what is wrong with other links', () => {
  assert.throws(() => normalizeMoodleUrl('https://moodle.example.edu/my/'), /calendar link/i);
  assert.throws(() => normalizeMoodleUrl('http://moodle.example.edu/calendar/export_execute.php?userid=5&authtoken=a'), /https/i);
  assert.throws(() => normalizeMoodleUrl('hello'), /calendar link/i);
  assert.throws(() => normalizeMoodleUrl('https://moodle.example.edu/calendar/export_execute.php?userid=5'), /calendar link/i);
});
