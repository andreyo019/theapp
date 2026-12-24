// Dates, sorting and links. No page access, so it can be tested in Node.

const DAY = 86400000;
const startOfDay = (ms) => new Date(ms).setHours(0, 0, 0, 0);
// Rounded because a day is 23 or 25 hours long when the clocks change.
const daysBetween = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / DAY);
const plural = (count, unit) => (count === 1 ? unit : `${unit}s`);

export function countdown(due, now) {
  if (!due) return { value: '–', unit: 'no date', late: false };
  const late = due < now;
  const days = Math.abs(daysBetween(now, due));
  const minutes = Math.floor(Math.abs(due - now) / 60000);
  const hours = Math.floor(minutes / 60);
  let value = minutes;
  let unit = 'min';
  if (days > 0) [value, unit] = [days, plural(days, 'day')];
  else if (hours > 0) [value, unit] = [hours, plural(hours, 'hour')];
  return { value: String(value), unit: late ? `${unit} late` : unit, late };
}

export function clockTime(ms) {
  const date = new Date(ms);
  return [date.getHours(), date.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':');
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dueLine(due, now) {
  if (!due) return 'no deadline';
  const near = { '-1': 'yesterday', 0: 'today', 1: 'tomorrow' }[daysBetween(now, due)];
  const date = new Date(due);
  const year = date.getFullYear() === new Date(now).getFullYear() ? '' : ` ${date.getFullYear()}`;
  const day = near || `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}${year}`;
  return `${day}, ${clockTime(due)}`;
}

// Tasks without a deadline come last.
export const byDeadline = (a, b) => (a.due || Infinity) - (b.due || Infinity) || a.createdAt - b.createdAt || 0;

export function groupTasks(tasks) {
  const pick = (status) => tasks.filter((task) => task.status === status);
  return {
    not_started: pick('not_started').sort(byDeadline),
    in_progress: pick('in_progress').sort(byDeadline),
    done: pick('done').sort((a, b) => b.closedAt - a.closedAt),
  };
}

// The part after # stays in the browser and is never sent to the website's host.
export function connectLink(site, { url, key }) {
  const packed = btoa(JSON.stringify([url, key])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${site}#connect=${packed}`;
}

export function readConnectLink(hash) {
  try {
    const packed = /^#connect=(.+)$/.exec(hash)[1];
    const [url, key] = JSON.parse(atob(packed.replace(/-/g, '+').replace(/_/g, '/')));
    return url && key ? { url, key } : null;
  } catch {
    return null;
  }
}

// Returns the addresses to try. University accounts get a longer address with
// the domain in it, which may ask for a sign-in where the short one does not.
export function scriptUrls(text) {
  const url = String(text).trim();
  if (/^http:\/\/localhost:\d+\//.test(url)) return [url]; // For trying the site out during development.
  const match = /^https:\/\/script\.google\.com\/(?:a\/macros\/[^/]+|a\/[^/]+\/macros|macros)\/s\/([\w-]+)\/(exec|dev)\b/.exec(url);
  if (!match) throw new Error('That is not a web app address. In the script, open Deploy, then Manage deployments, and copy the web app URL.');
  if (match[2] === 'dev') throw new Error('That is the test address. Use the one that ends in /exec.');
  return [...new Set([`https://script.google.com/macros/s/${match[1]}/exec`, match[0]])];
}
