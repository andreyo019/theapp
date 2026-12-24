// The only place that talks to Moodle, Gmail and Google Calendar.

import { parseFeed, feedItems } from './moodle.js';
import { RECEIPT_SEARCH, receiptTitle } from './receipts.js';

const LOOK_AHEAD_MS = 60 * 86400000;
const FIRST_LOOK_BACK_MS = 14 * 86400000;
// Gmail can list a message a little after it arrived, so look at the last hour twice.
const OVERLAP_MS = 3600000;
const DEADLINE_WORD = /deadline|дедлайн/i;
const NOT_PERSONAL = /#(holiday|contacts)@/;

function attempt(read) {
  try {
    return { value: read(), error: null };
  } catch (error) {
    const message = String((error && error.message) || error);
    return {
      value: null,
      error: /permission|authoriz/i.test(message)
        ? 'Google permission is missing. Run "setup" in the script again and tick every box.'
        : message,
    };
  }
}

function readMoodle(url) {
  let response;
  try {
    response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  } catch (error) {
    throw new Error('Could not reach Moodle.');
  }
  const code = response.getResponseCode();
  if (code !== 200) throw new Error(`Moodle answered with error ${code}.`);
  return feedItems(parseFeed(response.getContentText('UTF-8')));
}

function readCalendars(clock) {
  const calendars = Calendar.CalendarList.list({ maxResults: 250 }).items || [];
  const items = new Map();
  for (const { id } of calendars) {
    if (NOT_PERSONAL.test(id)) continue;
    // One unreadable calendar should not hide the rest.
    const { value } = attempt(() => Calendar.Events.list(id, {
      timeMin: new Date(clock.now).toISOString(),
      timeMax: new Date(clock.now + LOOK_AHEAD_MS).toISOString(),
      singleEvents: true,
      orderBy: 'startTime',
      maxResults: 250,
      fields: 'items(id,summary,status,start,htmlLink)',
    }).items);
    for (const event of value || []) {
      if (event.status === 'cancelled' || !DEADLINE_WORD.test(event.summary || '')) continue;
      items.set(event.id, {
        uids: [event.id],
        title: event.summary.trim(),
        course: '',
        due: event.start.date ? clock.at(event.start.date, '23:59') : Date.parse(event.start.dateTime),
        link: event.htmlLink || '',
      });
    }
  }
  return [...items.values()];
}

function readReceipts(since) {
  const found = Gmail.Users.Messages.list('me', {
    q: `${RECEIPT_SEARCH} after:${Math.floor(since / 1000)}`,
    maxResults: 100,
  }).messages || [];
  const receipts = [];
  for (const { id } of found) {
    const message = Gmail.Users.Messages.get('me', id, { format: 'metadata', metadataHeaders: ['Subject'] });
    const at = Number(message.internalDate);
    const header = (message.payload.headers || []).find((h) => /^subject$/i.test(h.name));
    const title = receiptTitle(header && header.value);
    if (title && at >= since) receipts.push({ id, title });
  }
  return receipts;
}

export function readSources(settings, receiptsUpTo, clock) {
  const result = { calendar: attempt(() => readCalendars(clock)) };
  if (settings.moodleUrl) {
    result.moodle = attempt(() => readMoodle(settings.moodleUrl));
    result.email = attempt(() => readReceipts(
      receiptsUpTo ? receiptsUpTo - OVERLAP_MS : clock.now - FIRST_LOOK_BACK_MS));
  }
  return result;
}
