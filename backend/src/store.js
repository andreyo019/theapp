// Everything is kept in the script's own private storage. Each task gets its own
// entry because one entry may hold at most 9 KB.

const TASK = 'task:';
const DEFAULTS = {
  settings: { checkinTime: '18:00', moodleUrl: '' },
  state: { lastSync: 0, lastTick: 0, lastCheckinDay: '', receiptsUpTo: 0, receiptIds: [], sources: {} },
  devices: [],
};

const storage = () => PropertiesService.getScriptProperties();

export function load() {
  const raw = storage().getProperties();
  const db = { tasks: [], raw };
  for (const name of Object.keys(DEFAULTS)) {
    const saved = raw[name] ? JSON.parse(raw[name]) : null;
    db[name] = Array.isArray(DEFAULTS[name]) ? saved || [] : { ...DEFAULTS[name], ...saved };
  }
  for (const name of Object.keys(raw)) {
    if (name.startsWith(TASK)) db.tasks.push(JSON.parse(raw[name]));
  }
  db.key = raw.key || '';
  db.vapid = raw.vapid ? JSON.parse(raw.vapid) : null;
  return db;
}

export function save(db) {
  const values = {};
  for (const name of Object.keys(DEFAULTS)) values[name] = JSON.stringify(db[name]);
  for (const task of db.tasks) values[TASK + task.id] = JSON.stringify(task);

  const changed = {};
  for (const name of Object.keys(values)) {
    if (values[name] !== db.raw[name]) changed[name] = values[name];
  }
  if (Object.keys(changed).length) storage().setProperties(changed);
  for (const name of Object.keys(db.raw)) {
    if (name.startsWith(TASK) && !(name in values)) storage().deleteProperty(name);
  }
}

// Notification addresses only work with the keys they were made for.
export function saveSecrets(key, vapid) {
  storage().setProperties({ key, vapid: JSON.stringify(vapid), devices: '[]' });
}

// Two runs at the same moment would overwrite each other's changes.
export function withData(change) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('The tracker is busy. Try again in a moment.');
  try {
    const db = load();
    const result = change(db);
    save(db);
    return result;
  } finally {
    lock.releaseLock();
  }
}
