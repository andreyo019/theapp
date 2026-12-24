// "Today" always means today in the script's time zone.

export function makeClock() {
  const zone = Session.getScriptTimeZone();
  const now = Date.now();
  const dayOf = (ms) => Utilities.formatDate(new Date(ms), zone, 'yyyy-MM-dd');
  const timeOf = (ms) => Utilities.formatDate(new Date(ms), zone, 'HH:mm');
  return {
    now, today: dayOf(now), time: timeOf(now), dayOf, timeOf,
    at: (day, time) => Utilities.parseDate(`${day} ${time}`, zone, 'yyyy-MM-dd HH:mm').getTime(),
  };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayNumber = (day) => Date.parse(`${day}T00:00:00Z`) / 86400000;

export function dueText(due, clock) {
  if (!due) return 'No deadline';
  const day = clock.dayOf(due);
  const names = { '-1': 'yesterday', 0: 'today', 1: 'tomorrow' };
  const date = new Date(`${day}T00:00:00Z`);
  const when = names[dayNumber(day) - dayNumber(clock.today)]
    || `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return `${due < clock.now ? 'Was due' : 'Due'} ${when}, ${clock.timeOf(due)}`;
}
