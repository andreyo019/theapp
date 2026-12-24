// Builds a calendar export shaped like Moodle's.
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
