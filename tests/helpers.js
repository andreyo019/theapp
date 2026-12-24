// A clock like the one the app builds, fixed to UTC so rule tests stay simple.
export function clockAt(iso) {
  const now = Date.parse(iso + ':00Z');
  const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const timeOf = (ms) => new Date(ms).toISOString().slice(11, 16);
  return {
    now, today: dayOf(now), time: timeOf(now), dayOf, timeOf,
    at: (day, time) => Date.parse(`${day}T${time}:00Z`),
  };
}
