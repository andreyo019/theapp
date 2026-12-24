// Entry points for Apps Script: the website calls doPost, a timer calls tick,
// and the owner runs setup once.

import { sha256 } from '@noble/hashes/sha2.js';
import {
  createTask, applyAnswer, runCheckin, removeTask, restoreTask, closeTask, isOpen, isExpired, MAX_TITLE,
} from './rules.js';
import { normalizeMoodleUrl } from './moodle.js';
import { findReceiptTask } from './receipts.js';
import { mergeItems } from './sync.js';
import { createVapidKeys } from './webpush.js';
import { utf8, toBase64Url } from './bytes.js';
import { load, withData, saveSecrets } from './store.js';
import { readSources } from './sources.js';
import { makeClock } from './clock.js';
import {
  newTaskMessage, summaryMessage, questionMessage, testMessage, isSubscription, send,
} from './notify.js';

const TICK_MINUTES = 15;
const SYNC_EVERY_MS = 55 * 60000;
const ALERTS_FROM = '08:00';
const ALERTS_UNTIL = '22:00';
// The timer can be up to 15 minutes late, and questions must go out before midnight.
const LATEST_CHECKIN = '23:30';
const MAX_SEPARATE_ALERTS = 3;
const MAX_DEVICES = 10;

// The request itself is wrong, so sending it again would not help. Other errors
// have no code and may pass.
class Refused extends Error {
  constructor(message, code = 'refused') {
    super(message);
    this.code = code;
  }
}

function randomBytes(count) {
  const out = [];
  while (out.length < count) out.push(...sha256(utf8(Utilities.getUuid() + Utilities.getUuid())));
  return Uint8Array.from(out.slice(0, count));
}

// ---- Reading the sources ----

function applySources(db, results, clock) {
  const { sources } = db.state;
  for (const name of Object.keys(results)) {
    const { value, error } = results[name];
    const previous = sources[name] || {};
    sources[name] = error
      ? { ok: false, at: previous.at || null, count: previous.count || 0, error }
      : { ok: true, at: clock.now, count: value.length, error: null };
  }
  for (const name of ['moodle', 'calendar']) {
    if (results[name] && results[name].value) mergeItems(db.tasks, results[name].value, clock, name);
  }
  if (results.email && results.email.value) {
    for (const receipt of results.email.value) {
      if (db.state.receiptIds.includes(receipt.id)) continue;
      const task = findReceiptTask(db.tasks, receipt.title);
      if (task) closeTask(task, 'receipt', clock);
    }
    // Until Moodle has been read once, its tasks are not here to be matched.
    if (sources.moodle && sources.moodle.at) {
      db.state.receiptsUpTo = clock.now;
      db.state.receiptIds = results.email.value.map((receipt) => receipt.id);
    }
  }
  db.state.lastSync = clock.now;
}

// ---- Timer ----

export function tick() {
  const clock = makeClock();
  const before = load();
  if (!before.key) return;
  const results = clock.now - before.state.lastSync >= SYNC_EVERY_MS
    ? readSources(before.settings, before.state.receiptsUpTo, clock) : null;

  const messages = withData((db) => {
    // The link may have changed while the sources were being read.
    if (results && db.settings.moodleUrl === before.settings.moodleUrl) applySources(db, results, clock);
    db.tasks = db.tasks.filter((task) => !isExpired(task, clock.now));
    db.state.lastTick = clock.now;
    return [...dueAlerts(db, clock), ...dueQuestions(db, clock)];
  });
  deliver(messages, clock);
}

function dueAlerts(db, clock) {
  if (clock.time < ALERTS_FROM || clock.time >= ALERTS_UNTIL) return [];
  const fresh = db.tasks.filter((task) => isOpen(task) && !task.alertedDay);
  for (const task of fresh) task.alertedDay = clock.today;
  return fresh.length > MAX_SEPARATE_ALERTS
    ? [summaryMessage(fresh)] : fresh.map((task) => newTaskMessage(task, clock));
}

function dueQuestions(db, clock) {
  const { checkinTime } = db.settings;
  const time = checkinTime < LATEST_CHECKIN ? checkinTime : LATEST_CHECKIN;
  if (db.state.lastCheckinDay === clock.today || clock.time < time) return [];
  db.state.lastCheckinDay = clock.today;
  return runCheckin(db.tasks, clock.today).map((question) => questionMessage(question, clock));
}

function deliver(messages, clock) {
  const { devices, vapid } = load();
  if (!messages.length || !devices.length) return;
  const { gone, error } = send(messages, devices, vapid, randomBytes, clock.now);
  withData((db) => {
    db.devices = db.devices.filter((device) => !gone.has(device.endpoint));
    const previous = db.state.sources.push || {};
    db.state.sources.push = { ok: !error, at: error ? previous.at || null : clock.now, error };
  });
}

// ---- Calls from the website ----

function publicState(db, clock) {
  const fields = ['id', 'title', 'course', 'due', 'source', 'link', 'status', 'ask', 'doneBy', 'closedAt', 'createdAt'];
  const host = /^https:\/\/([^/]+)/.exec(db.settings.moodleUrl);
  return {
    tasks: db.tasks.filter((task) => task.status !== 'removed').map((task) => {
      const shown = {};
      for (const field of fields) shown[field] = task[field];
      return shown;
    }),
    settings: { checkinTime: db.settings.checkinTime, moodleHost: host ? host[1] : '' },
    sources: db.state.sources,
    devices: db.devices.length,
    vapidPublicKey: db.vapid.publicKey,
    lastTick: db.state.lastTick,
    now: clock.now,
  };
}

function readFields({ title, course, due }) {
  const name = String(title || '').trim();
  if (!name) throw new Refused('Give the task a name.');
  if (due !== undefined && due !== null && !Number.isFinite(due)) throw new Refused('That deadline is not a date.');
  return {
    title: name.slice(0, MAX_TITLE),
    course: String(course || '').trim().slice(0, MAX_TITLE),
    due: due || null,
  };
}

function findTask(db, id) {
  const task = db.tasks.find((candidate) => candidate.id === id);
  if (!task) throw new Refused('That task is no longer here.', 'gone');
  return task;
}

const CHANGES = {
  state() {},
  add(db, request, clock) {
    const id = `u${toBase64Url(randomBytes(9))}`;
    db.tasks.push(createTask({ ...readFields(request), id, source: 'manual' }, clock, { alerted: true }));
  },
  edit(db, request) {
    Object.assign(findTask(db, request.id), readFields(request));
  },
  answer(db, request, clock) {
    if (!['yes', 'no', 'done'].includes(request.reply)) throw new Refused('Unknown answer.');
    applyAnswer(findTask(db, request.id), request.reply, clock, request.askDay);
  },
  remove(db, request, clock) {
    removeTask(findTask(db, request.id), clock);
  },
  restore(db, request) {
    restoreTask(findTask(db, request.id));
  },
  subscribe(db, { subscription }) {
    if (!isSubscription(subscription)) throw new Refused('This browser sent an unusable notification address.');
    const { endpoint, keys } = subscription;
    db.devices = db.devices.filter((device) => device.endpoint !== endpoint);
    db.devices.push({ endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } });
    db.devices = db.devices.slice(-MAX_DEVICES);
  },
  unsubscribe(db, { endpoint }) {
    db.devices = db.devices.filter((device) => device.endpoint !== endpoint);
  },
};

// These talk to other services first, so they do that before taking the lock.
const SLOW_CHANGES = {
  settings(request, clock) {
    const { checkinTime, moodleUrl } = request;
    if (checkinTime !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(checkinTime)) {
      throw new Refused('That is not a time of day.');
    }
    let results = null;
    let url;
    if (moodleUrl !== undefined) {
      url = moodleUrl ? normalizeMoodleUrl(moodleUrl) : '';
      if (url) {
        results = readSources({ moodleUrl: url }, 0, clock);
        if (results.moodle.error) throw new Refused(results.moodle.error);
      }
    }
    withData((db) => {
      if (checkinTime !== undefined) db.settings.checkinTime = checkinTime;
      if (url !== undefined) {
        db.settings.moodleUrl = url;
        if (!url) delete db.state.sources.moodle;
      }
      if (results) applySources(db, results, clock);
    });
  },
  sync(request, clock) {
    const before = load();
    const results = readSources(before.settings, before.state.receiptsUpTo, clock);
    withData((db) => applySources(db, results, clock));
  },
  test(request, clock) {
    deliver([testMessage()], clock);
  },
};

function handle(request) {
  const { key } = load();
  if (!key || request.key !== key) throw new Refused('The key is not right. Connect this device again.', 'key');
  const clock = makeClock();
  if (Object.prototype.hasOwnProperty.call(SLOW_CHANGES, request.action)) {
    SLOW_CHANGES[request.action](request, clock);
  } else if (Object.prototype.hasOwnProperty.call(CHANGES, request.action)) {
    withData((db) => CHANGES[request.action](db, request, clock));
  } else {
    throw new Refused('Unknown request.');
  }
  return publicState(load(), clock);
}

export function doPost(event) {
  let reply;
  try {
    reply = { ok: true, state: handle(JSON.parse(event.postData.contents)) };
  } catch (error) {
    console.error(error.message);
    reply = { ok: false, error: error.message, code: error.code };
  }
  return ContentService.createTextOutput(JSON.stringify(reply)).setMimeType(ContentService.MimeType.JSON);
}

export function doGet() {
  return ContentService.createTextOutput(
    'The task tracker script is running. Copy the address of this page and paste it into the tracker website.');
}

// ---- Run once by the owner ----

export function setup() {
  // Newer accounts can untick single permissions; ask again for any that are missing.
  if (typeof ScriptApp.requireAllScopes === 'function') ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  let { key } = load();
  if (!key) {
    key = toBase64Url(randomBytes(24));
    saveSecrets(key, createVapidKeys(randomBytes));
  }
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() === 'tick') ScriptApp.deleteTrigger(trigger);
  }
  ScriptApp.newTrigger('tick').timeBased().everyMinutes(TICK_MINUTES).create();
  console.log(`Your key: ${key}`);
}
