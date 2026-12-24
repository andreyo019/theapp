// Turns Moodle's calendar export into a list of deadlines.

const EXPORT_LINK = /^https:\/\/[^\s/]+(?:\/[^\s?]*)?\/calendar\/export_execute\.php\?\S+$/i;

// Whatever period was picked in Moodle's export form, ask for all courses and
// the next 60 days. The token does not depend on those choices.
export function normalizeMoodleUrl(text) {
  const url = String(text).trim();
  if (/^http:/i.test(url)) throw new Error('The Moodle link must start with https.');
  if (!EXPORT_LINK.test(url) || !/[?&]authtoken=\w/.test(url)) {
    throw new Error('That is not a Moodle calendar link. It should contain "calendar/export_execute.php" and "authtoken".');
  }
  const [address, query] = url.split('?');
  const kept = query.split('&').filter((part) => !/^preset_(what|time)=/.test(part));
  return `${address}?${kept.join('&')}&preset_what=all&preset_time=recentupcoming`;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ' };

export function decodeEntities(text) {
  return text
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&(amp|lt|gt|quot|nbsp);/g, (_, name) => ENTITIES[name]);
}

function unescapeText(value) {
  const plain = value.replace(/\\([\\,;nN])/g, (_, c) => (c === 'n' || c === 'N' ? ' ' : c));
  return decodeEntities(plain).replace(/\s+/g, ' ').trim();
}

function parseTime(value) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d))?/.exec(value);
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] || 0, +m[5] || 0, +m[6] || 0) : null;
}

export function parseFeed(text) {
  const body = String(text).replace(/^\uFEFF/, '').trim();
  if (/^no export/i.test(body)) {
    throw new Error('Calendar export is switched off in your Moodle.');
  }
  if (!body.startsWith('BEGIN:VCALENDAR')) {
    throw new Error('Moodle did not accept the calendar link. It stops working when you change your password, so get a new one.');
  }
  const events = [];
  let event = null;
  for (const line of body.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (line === 'BEGIN:VEVENT') event = {};
    else if (line === 'END:VEVENT') {
      if (event && event.uid && event.start !== null) events.push(event);
      event = null;
    } else if (event) {
      const m = /^([A-Z-]+)(?:;[^:]*)?:(.*)$/i.exec(line);
      if (!m) continue;
      const name = m[1].toUpperCase();
      if (name === 'UID') event.uid = m[2];
      else if (name === 'SUMMARY') event.summary = unescapeText(m[2]);
      else if (name === 'CATEGORIES') event.course = unescapeText(m[2]);
      else if (name === 'DTSTART') event.start = parseTime(m[2]);
      else if (name === 'DTEND') event.end = parseTime(m[2]);
    }
  }
  return events;
}

const NOT_A_TASK = [
  /^(attendance|відвідування)(\s|\(|$)/i,
  /\s(opens|відкрито|відкривається|відкриється)$/i,
  /\sis due to be graded$/i,
];
const ADDED_WORDS = [
  /^(.+) is due$/i,
  /^(.+) closes$/i,
  /^Строк (.+) спливає$/i,
  /^(.+) (?:закрито|закривається|закриється)$/i,
];

function cleanTitle(summary) {
  for (const pattern of ADDED_WORDS) {
    const m = pattern.exec(summary);
    if (m) return m[1].trim();
  }
  return summary;
}

export function feedItems(events) {
  const items = new Map();
  for (const event of events) {
    const summary = event.summary || '';
    if (event.end && event.end > event.start) continue; // A class, not a deadline.
    if (!summary || NOT_A_TASK.some((pattern) => pattern.test(summary))) continue;
    const title = cleanTitle(summary);
    const course = event.course || '';
    const key = JSON.stringify([title.toLowerCase(), course, event.start]);
    const same = items.get(key);
    if (same) {
      same.uids.push(event.uid);
      continue;
    }
    const site = event.uid.split('@')[1];
    items.set(key, {
      uids: [event.uid],
      title,
      course,
      due: event.start,
      link: site ? `https://${site}/calendar/view.php?view=day&time=${event.start / 1000}` : '',
    });
  }
  return [...items.values()];
}
