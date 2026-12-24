// What the phone shows, and getting it there.

import { utf8, fromBase64Url } from './bytes.js';
import { encrypt, vapidAuthorization } from './webpush.js';
import { dueText } from './clock.js';

const SITE = 'https://andreyo019.github.io/theapp/';
const QUESTIONS = { started: 'Have you started?', progress: 'Any progress?' };

const describe = (...parts) => parts.filter(Boolean).join(' · ');

export function newTaskMessage(task, clock) {
  return {
    type: 'new', taskId: task.id, tag: `task:${task.id}`, buttons: false,
    title: `New task: ${task.title}`,
    body: `${describe(task.course, dueText(task.due, clock))}. Start now?`,
  };
}

export function summaryMessage(tasks) {
  return {
    type: 'summary', tag: 'summary', buttons: false,
    title: `${tasks.length} new tasks`,
    body: tasks.map((task) => task.title).join(', ').slice(0, 300),
  };
}

export function questionMessage({ task, kind }, clock) {
  return {
    type: 'question', taskId: task.id, tag: `task:${task.id}`, day: clock.today, buttons: true,
    title: QUESTIONS[kind],
    body: describe(task.title, dueText(task.due, clock)),
  };
}

export function testMessage() {
  return {
    type: 'test', tag: 'test', buttons: false,
    title: 'Notifications work',
    body: 'Daily questions will look like this, with Yes and No buttons.',
  };
}

export function isSubscription(value) {
  try {
    return /^https:\/\/[^/]+\/./.test(value.endpoint)
      && fromBase64Url(value.keys.p256dh).length === 65
      && fromBase64Url(value.keys.auth).length === 16;
  } catch (error) {
    return false;
  }
}

// Returns the devices that no longer exist and the first problem, if any.
export function send(messages, devices, vapid, randomBytes, now) {
  const jobs = [];
  for (const device of devices) {
    const authorization = vapidAuthorization(device.endpoint, vapid, SITE, Math.floor(now / 1000));
    for (const message of messages) {
      const body = encrypt(utf8(JSON.stringify(message)), device.keys, randomBytes);
      jobs.push({
        device,
        request: {
          url: device.endpoint,
          method: 'post',
          contentType: 'application/octet-stream',
          headers: { Authorization: authorization, 'Content-Encoding': 'aes128gcm', TTL: '86400', Urgency: 'high' },
          payload: Array.from(body, (byte) => (byte > 127 ? byte - 256 : byte)),
          muteHttpExceptions: true,
        },
      });
    }
  }
  const gone = new Set();
  let error = null;
  try {
    const responses = UrlFetchApp.fetchAll(jobs.map((job) => job.request));
    responses.forEach((response, i) => {
      const code = response.getResponseCode();
      if (code === 404 || code === 410) gone.add(jobs[i].device.endpoint);
      else if (code >= 300) error = `The notification service answered with error ${code}.`;
    });
  } catch (failure) {
    error = `Notifications could not be sent: ${failure.message}`;
  }
  return { gone, error };
}
