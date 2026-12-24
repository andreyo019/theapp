// Runs the real Code.gs with stand-ins for the Google services it uses, and
// nothing else: if the script needs something Apps Script lacks, it fails here.
import vm from 'node:vm';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const ece = createRequire(import.meta.url)('http_ece');
const CODE = new URL('../apps-script/Code.gs', import.meta.url);

function partsIn(zone, ms) {
  const parts = {};
  for (const { type, value } of new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(ms)) parts[type] = value;
  return parts;
}

export function localTime(zone, text) {
  const guess = Date.parse(text.replace(' ', 'T') + 'Z');
  const p = partsIn(zone, guess);
  const offset = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}Z`) - guess;
  return guess - offset;
}

export function createDevice(name = 'phone') {
  const ecdh = crypto.createECDH('prime256v1');
  const publicKey = ecdh.generateKeys();
  const authSecret = crypto.randomBytes(16);
  return {
    subscription: {
      endpoint: `https://push.example.com/send/${name}`,
      keys: { p256dh: publicKey.toString('base64url'), auth: authSecret.toString('base64url') },
    },
    decrypt: (body) => JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: ecdh, authSecret }).toString('utf8')),
  };
}

export function createGoogle({ start, zone = 'Europe/Kyiv', liveClock = false } = {}) {
  const props = new Map();
  const world = {
    now: localTime(zone, start),
    moodle: { code: 200, text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n' },
    calendars: {},
    emails: [],
    pushStatus: 201,
    sent: [],
    triggers: [],
    logs: [],
    fetched: [],
    denied: new Set(),
    devices: [],
    busy: false,
  };
  const now = () => (liveClock ? Date.now() : world.now);

  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now()])); }
    static now() { return now(); }
  }

  const response = (code, text) => ({ getResponseCode: () => code, getContentText: () => text });
  function fetch(request) {
    const { url } = request;
    world.fetched.push(url);
    if (url.startsWith('https://push.example.com/')) {
      if (!Array.isArray(request.payload) || request.payload.some((b) => b < -128 || b > 127)) {
        throw new Error('Apps Script only sends signed bytes');
      }
      const device = world.devices.find((d) => d.subscription.endpoint === url);
      const status = typeof world.pushStatus === 'function' ? world.pushStatus(url) : world.pushStatus;
      if (status < 300) {
        world.sent.push({ url, headers: request.headers, message: device.decrypt(Buffer.from(request.payload.map((b) => b & 255))) });
      }
      return response(status, '');
    }
    if (world.moodle.throws) throw new Error(world.moodle.throws);
    return response(world.moodle.code, world.moodle.text);
  }
  const allow = (service) => {
    if (world.denied.has(service)) throw new Error(`Specified permissions are not sufficient to call ${service}`);
  };

  const context = vm.createContext({
    Date: FakeDate,
    PropertiesService: {
      getScriptProperties: () => ({
        getProperties: () => Object.fromEntries(props),
        setProperties: (values) => {
          for (const [k, v] of Object.entries(values)) {
            if (Buffer.byteLength(v) > 9 * 1024) throw new Error('Argument too large: value');
            props.set(k, v);
          }
        },
        deleteProperty: (k) => props.delete(k),
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => !world.busy, releaseLock: () => {} }) },
    UrlFetchApp: {
      fetch: (url, options) => fetch({ url, ...options }),
      fetchAll: (requests) => requests.map(fetch),
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (date, tz, format) => {
        const p = partsIn(tz, date.getTime());
        if (format === 'yyyy-MM-dd') return `${p.year}-${p.month}-${p.day}`;
        if (format === 'HH:mm') return `${p.hour}:${p.minute}`;
        throw new Error(`Unexpected format ${format}`);
      },
      parseDate: (text, tz) => new FakeDate(localTime(tz, text)),
    },
    Session: { getScriptTimeZone: () => zone },
    ScriptApp: {
      getProjectTriggers: () => [...world.triggers],
      deleteTrigger: (t) => world.triggers.splice(world.triggers.indexOf(t), 1),
      newTrigger: (name) => ({ timeBased: () => ({ everyMinutes: (minutes) => ({
        create: () => world.triggers.push({ minutes, getHandlerFunction: () => name }) }) }) }),
    },
    ContentService: {
      MimeType: { JSON: 'json', TEXT: 'text' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    Gmail: { Users: { Messages: {
      list: (_, { q }) => {
        allow('Gmail');
        const after = Number(/after:(\d+)/.exec(q)[1]) * 1000;
        return { messages: world.emails.map((m, i) => ({ id: String(i), m })).filter(({ m }) => m.at >= after).map(({ id }) => ({ id })) };
      },
      get: (_, id, options) => {
        if (options.format !== 'metadata') throw new Error('Reads more than the subject');
        const { subject, at } = world.emails[id];
        return { internalDate: String(at), payload: { headers: [{ name: 'Subject', value: subject }] } };
      },
    } } },
    Calendar: {
      CalendarList: { list: () => { allow('Calendar'); return { items: Object.keys(world.calendars).map((id) => ({ id })) }; } },
      Events: { list: (id) => {
        if (world.calendars[id] === 'broken') throw new Error('Not Found');
        return { items: world.calendars[id] };
      } },
    },
    console: { log: (...args) => world.logs.push(args.join(' ')), error: (...args) => world.logs.push(args.join(' ')) },
  });
  vm.runInContext(readFileSync(CODE, 'utf8'), context);

  const api = {
    world, props,
    setup: () => context.setup(),
    tick: () => context.tick(),
    post: (body) => JSON.parse(context.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text),
    get: () => context.doGet().text,
    key: () => props.get('key'),
    call: (action, params = {}) => {
      const reply = api.post({ key: api.key(), action, ...params });
      if (!reply.ok) throw new Error(reply.error);
      return reply.state;
    },
    // Moves local time forward, running the 15-minute trigger on the way.
    runUntil: (text) => {
      const end = localTime(zone, text);
      while (world.now + 15 * 60000 <= end) {
        world.now += 15 * 60000;
        context.tick();
      }
      world.now = end;
    },
    addDevice: (name) => {
      const device = createDevice(name);
      world.devices.push(device);
      api.call('subscribe', { subscription: device.subscription });
      return device;
    },
    takeSent: () => world.sent.splice(0).map((s) => s.message),
  };
  return api;
}
