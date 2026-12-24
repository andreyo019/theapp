import { get, set, remove, queueAnswer, clearOutbox, flushOutbox } from './db.js';
import { call, callWith } from './api.js';
import { countdown, dueLine, byDeadline, groupTasks, connectLink, readConnectLink, scriptUrls } from './format.js';

const HOUR = 3600000;
const REPLY_FOR = { not_started: 'no', in_progress: 'yes', done: 'done' };
const STATUS_FOR = { no: 'not_started', yes: 'in_progress', done: 'done' };
const QUESTIONS = { started: 'Have you started?', progress: 'Any progress?' };
const SITE = new URL('./', location.href).href;

const $ = (id) => document.getElementById(id);
let state = null;
let worker = null;
let installPrompt = null;
let subscribed = false; // Whether this browser gets the daily questions.
let editing = null; // The task open in the dialog, or null when adding one.
let asked = null; // The task a notification pointed at.
let offline = false;

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value !== false && value !== undefined) node.setAttribute(name, value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
}

// ---- Data ----

// Changes are sent one after another. The screen only takes over the script's
// version once nothing is waiting, so a slow reply cannot undo a newer tap.
let queue = Promise.resolve();
let waiting = 0;

function send(action, params) {
  waiting += 1;
  const result = queue.then(async () => {
    await flushOutbox(call); // Older answers go first.
    return call(action, params);
  }).then((next) => {
    waiting -= 1;
    offline = false;
    if (waiting === 0 && next) state = next;
    render();
    return next;
  }, (error) => {
    waiting -= 1;
    offline = Boolean(error.offline);
    if (error.code === 'key') showConnect(error.message);
    render();
    throw error;
  });
  queue = result.catch(() => {});
  return result;
}

async function refresh() {
  if (!state && !(await get('connection'))) return;
  await send('state').catch(() => {});
}

async function answer(task, reply, { undo = true } = {}) {
  const before = task.status;
  // The day of the question, so that a late answer does not count for a newer one.
  const params = { id: task.id, reply, askDay: task.ask ? task.ask.day : undefined };
  Object.assign(task, { status: STATUS_FOR[reply], ask: null, doneBy: 'user', closedAt: Date.now() });
  if (reply === 'done' && undo) {
    toast('Marked as done.', () => answer(current(task.id), REPLY_FOR[before], { undo: false }));
  }
  render();
  try {
    await send('answer', params);
  } catch (error) {
    if (error.offline) {
      await queueAnswer(params);
      await set('state', state);
      toast('No connection. Your answer is saved and will be sent later.');
    } else {
      toast(error.message);
      refresh();
    }
  }
}

const current = (id) => state.tasks.find((task) => task.id === id);

// ---- Main screen ----

function render() {
  if (!state) return;
  $('connect').hidden = true;
  $('tracker').hidden = false;
  renderQuestions();
  renderNotices();
  renderLists();
  if ($('settings-dialog').open) renderSettings();
}

function renderQuestions() {
  const now = Date.now();
  const nodes = [];
  for (const kind of Object.keys(QUESTIONS)) {
    const tasks = state.tasks.filter((task) => task.ask && task.ask.kind === kind).sort(byDeadline);
    if (!tasks.length) continue;
    nodes.push(h('h2', {}, QUESTIONS[kind]), h('ul', {}, ...tasks.map((task) => {
      const reply = (value, label, style) => h('button', {
        class: style, 'aria-label': `${label}: ${task.title}`, onclick: () => answer(task, value),
      }, label);
      return h('li', { id: `ask-${task.id}`, class: asked === task.id ? 'asked' : false },
        h('h3', {}, task.title),
        h('p', {}, describe(task, now)),
        h('div', { class: 'replies' }, reply('yes', 'Yes', 'solid'), reply('no', 'No', 'line'), reply('done', 'Done', 'line')));
    })));
  }
  $('questions').replaceChildren(...nodes);
  $('questions').hidden = !nodes.length;
}

function describe(task, now) {
  const due = dueLine(task.due, now);
  return [task.course, task.due ? `${task.due < now ? 'Was due' : 'Due'} ${due}` : 'No deadline'].filter(Boolean).join(' · ');
}

function renderNotices() {
  const { sources, settings, lastTick, devices } = state;
  const now = Date.now();
  const notices = [];
  const add = (text, label, onclick) => notices.push(h('li', {}, h('p', {}, text), label ? h('button', { class: 'plain', onclick }, label) : null));

  if (offline) add('No connection. This is what was here last time.', 'Try again', refresh);
  if (lastTick && now - lastTick > 3 * HOUR) {
    add(`The script last ran ${dueLine(lastTick, now)}, so questions and new tasks are on hold. Run "setup" in the script again.`);
  }
  if (!settings.moodleHost) add('Link your Moodle so new tasks appear here by themselves.', 'Link Moodle', openSettings);
  if (canPush() && !subscribed && (!devices || Notification.permission === 'default')) {
    add('Turn on notifications to get your daily questions on this device.', 'Turn on', turnOnPush);
  } else if (!devices) {
    add('No device gets your daily questions yet. Connect your phone in Settings.', 'Settings', openSettings);
  }
  if (installPrompt) add('Install this as an app on this device.', 'Install', install);
  for (const [name, label] of Object.entries(SOURCE_NAMES)) {
    if (sources[name] && !sources[name].ok) add(`${label}: ${sources[name].error}`, 'Details', openSettings);
  }
  $('notices').replaceChildren(h('ul', {}, ...notices));
  $('notices').hidden = !notices.length;
}

function renderLists() {
  const groups = groupTasks(state.tasks);
  const now = Date.now();
  const nodes = [];
  const section = (title, tasks, empty) => h('section', {},
    h('h2', {}, `${title} `, h('span', {}, String(tasks.length))),
    tasks.length ? h('ul', {}, ...tasks.map((task) => row(task, now))) : h('p', { class: 'empty' }, empty));

  if (groups.not_started.length || groups.in_progress.length) {
    nodes.push(section('Not started', groups.not_started, 'Everything is under way.'),
      section('In progress', groups.in_progress, 'Say Yes to a daily question and the task moves here.'));
  } else {
    nodes.push(nothingDue(now));
  }
  if (groups.done.length) {
    const wasOpen = document.querySelector('#lists .done')?.open;
    nodes.push(h('details', { class: 'done wide', ...(wasOpen ? { open: '' } : {}) },
      h('summary', {}, `Done ${groups.done.length}`),
      h('ul', {}, ...groups.done.map((task) => row(task, now)))));
  }
  $('lists').replaceChildren(...nodes);
}

function nothingDue(now) {
  const { moodle } = state.sources;
  let text = 'Add a task yourself, or link Moodle in Settings to have them appear.';
  if (moodle && moodle.at) {
    text = `Moodle is connected and lists no open deadlines for the next 60 days. Last checked ${dueLine(moodle.at, now)}.`;
  }
  return h('section', { class: 'nothing wide' }, h('h2', {}, 'Nothing due'), h('p', { class: 'empty' }, text));
}

function row(task, now) {
  const open = () => openTask(task.id);
  if (task.status === 'done') {
    const how = task.doneBy === 'receipt' ? 'Submitted on Moodle' : 'Done';
    return h('li', {}, h('button', { class: 'row', onclick: open }, h('span', {},
      h('span', { class: 'title' }, task.title),
      h('span', { class: 'meta' }, [task.course, `${how} ${dueLine(task.closedAt, now)}`].filter(Boolean).join(' · ')))));
  }
  const { value, unit, late } = countdown(task.due, now);
  const title = task.status === 'in_progress' ? h('mark', {}, task.title) : task.title;
  return h('li', {}, h('button', { class: 'row', onclick: open },
    h('span', { class: late ? 'late' : '' }, h('b', {}, value), h('span', { class: 'unit' }, unit)),
    h('span', {}, h('span', { class: 'title' }, title), h('span', { class: 'meta' }, describe(task, now)))));
}

// ---- Adding and editing ----

const localInput = (ms) => {
  if (!ms) return '';
  const date = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return date.toISOString().slice(0, 16);
};

function openTask(id) {
  editing = id ? current(id) : null;
  if (id && !editing) return;
  $('task-heading').textContent = editing ? 'Edit task' : 'Add task';
  $('task-save').textContent = editing ? 'Save' : 'Add task';
  $('task-remove').hidden = $('task-status').hidden = !editing;
  $('task-title').value = editing ? editing.title : '';
  $('task-course').value = editing ? editing.course : '';
  $('task-due').value = localInput(editing && editing.due);
  $('task-error').hidden = true;
  $('courses').replaceChildren(...[...new Set(state.tasks.map((t) => t.course).filter(Boolean))].map((value) => h('option', { value })));
  const source = $('task-source');
  source.replaceChildren();
  if (editing) $('task-form').elements.status.value = editing.status;
  if (editing && editing.source !== 'manual') {
    const name = editing.source === 'moodle' ? 'Moodle' : 'Google Calendar';
    source.append(`From ${name}. `);
    if (/^https:/.test(editing.link)) source.append(h('a', { href: editing.link, target: '_blank', rel: 'noopener' }, `Open in ${name}`));
  }
  $('task-dialog').showModal();
  if (editing) $('task-heading').scrollIntoView();
}

// While a request runs, its button is off, so a second tap cannot repeat it.
async function whileBusy(button, label, work) {
  const text = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = text;
  }
}

function showError(id, message) {
  $(id).textContent = message || '';
  $(id).hidden = !message;
}

$('task-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = $('task-title').value.trim();
  if (!title) {
    showError('task-error', 'Give the task a name.');
    $('task-title').focus();
    return;
  }
  const due = $('task-due').value ? new Date($('task-due').value).getTime() : null;
  const fields = { title, course: $('task-course').value.trim(), due };
  const task = editing;
  const status = $('task-form').elements.status.value;
  try {
    await whileBusy($('task-save'), 'Saving…', async () => {
      const same = task && ['title', 'course', 'due'].every((name) => (name === 'due'
        ? localInput(task.due) === $('task-due').value : task[name] === fields[name]));
      if (!task) await send('add', fields);
      else if (!same) await send('edit', { id: task.id, ...fields });
    });
  } catch (error) {
    showError('task-error', error.offline ? 'No connection, so nothing was saved. Try again in a moment.' : error.message);
    return;
  }
  $('task-dialog').close();
  if (!task) toast(`Added. The first question comes tomorrow at ${state.settings.checkinTime}.`);
  else if (status !== task.status) answer(current(task.id), REPLY_FOR[status]);
});

$('task-remove').addEventListener('click', async () => {
  const { id } = editing;
  try {
    await whileBusy($('task-remove'), 'Removing…', () => send('remove', { id }));
  } catch (error) {
    showError('task-error', error.message);
    return;
  }
  $('task-dialog').close();
  toast('Removed.', () => send('restore', { id }).catch((error) => toast(error.message)));
});

// ---- Settings ----

const SOURCE_NAMES = { moodle: 'Moodle', email: 'Submission emails', calendar: 'Google Calendar', push: 'Notifications' };

function openSettings() {
  $('moodle-url').value = '';
  $('pair').open = false;
  for (const id of ['push-error', 'moodle-error']) showError(id);
  renderSettings();
  if (!$('settings-dialog').open) $('settings-dialog').showModal();
}

function renderSettings() {
  const now = Date.now();
  const { settings, sources } = state;
  if (document.activeElement !== $('checkin-time')) $('checkin-time').value = settings.checkinTime;
  $('moodle-text').textContent = settings.moodleHost
    ? `Linked to ${settings.moodleHost}. To replace the link, paste a new one.`
    : 'Not linked yet.';
  $('sources').replaceChildren(...Object.entries(SOURCE_NAMES).map(([name, label]) => {
    const source = sources[name];
    let text = name === 'push' ? 'Nothing sent yet.' : 'Waiting for the Moodle link.';
    if (source && source.at) text = `${name === 'push' ? 'Last sent' : 'Last checked'} ${dueLine(source.at, now)}.`;
    else if (source || name === 'calendar') text = 'Not checked yet.';
    return h('div', {}, h('dt', {}, label), h('dd', {}, text),
      source && !source.ok ? h('dd', { class: 'error' }, source.error) : null);
  }));
  $('install').hidden = !installPrompt;

  $('push-on').hidden = subscribed || !canPush();
  $('push-test').hidden = $('push-off').hidden = !subscribed;
  $('push-text').textContent = !canPush() ? 'This browser does not support notifications here. On your phone, open this site in Chrome.'
    : subscribed ? 'Notifications are on.' : 'Notifications are off.';
}

const canPush = () => Boolean(worker && 'PushManager' in window && 'Notification' in window);

async function turnOnPush() {
  try {
    if (await Notification.requestPermission() !== 'granted') {
      throw new Error('Notifications are blocked for this site. Allow them in your browser\'s site settings, then try again.');
    }
    await subscribe();
    toast('Notifications are on.');
  } catch (error) {
    if ($('settings-dialog').open) showError('push-error', error.message);
    else toast(error.message);
  }
  render();
}

const madeForThisScript = ({ options }) => btoa(String.fromCharCode(...new Uint8Array(options.applicationServerKey)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') === state.vapidPublicKey;

async function subscribe() {
  let subscription = await worker.pushManager.getSubscription();
  if (subscription && !madeForThisScript(subscription)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ||= await worker.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: state.vapidPublicKey,
  });
  await send('subscribe', { subscription: subscription.toJSON() });
  await set('endpoint', subscription.endpoint);
  subscribed = true;
}

$('push-on').addEventListener('click', () => {
  showError('push-error');
  whileBusy($('push-on'), 'Turning on…', turnOnPush);
});

$('push-off').addEventListener('click', () => whileBusy($('push-off'), 'Turning off…', async () => {
  try {
    const subscription = await worker.pushManager.getSubscription();
    if (subscription) {
      await send('unsubscribe', { endpoint: subscription.endpoint });
      await subscription.unsubscribe();
    }
    await remove('endpoint');
    subscribed = false;
  } catch (error) {
    showError('push-error', error.message);
  }
  render();
}));

$('push-test').addEventListener('click', () => whileBusy($('push-test'), 'Sending…', async () => {
  showError('push-error');
  try {
    const { sources } = await send('test');
    if (sources.push && !sources.push.ok) throw new Error(sources.push.error);
    toast('Sent. It should appear within a few seconds.');
  } catch (error) {
    showError('push-error', error.message);
  }
}));

$('checkin-time').addEventListener('change', async () => {
  const checkinTime = $('checkin-time').value;
  if (!checkinTime) return;
  await send('settings', { checkinTime }).then(
    () => toast(`Questions will come at ${checkinTime}.`), (error) => toast(error.message));
});

$('moodle-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const moodleUrl = $('moodle-url').value.trim();
  showError('moodle-error', moodleUrl ? '' : 'Paste the link first.');
  if (!moodleUrl) return;
  try {
    const { sources } = await whileBusy($('moodle-save'), 'Checking Moodle…', () => send('settings', { moodleUrl }));
    $('moodle-url').value = '';
    const { count } = sources.moodle;
    toast(count ? `Moodle is linked. Deadlines found: ${count}.` : 'Moodle is linked. It lists no deadlines right now.');
  } catch (error) {
    showError('moodle-error', error.message);
  }
});

$('sync').addEventListener('click', () => whileBusy($('sync'), 'Checking…', () => send('sync').then(
  () => toast('Checked.'), (error) => toast(error.message))));

$('pair').addEventListener('toggle', async () => {
  if (!$('pair').open) {
    $('qr').replaceChildren();
    return;
  }
  const { default: qrcode } = await import('./vendor/qrcode.mjs');
  const code = qrcode(0, 'M');
  code.addData(connectLink(SITE, await get('connection')));
  code.make();
  const size = code.getModuleCount();
  let path = '';
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (code.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `-4 -4 ${size + 8} ${size + 8}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Code that connects your phone');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  $('qr').replaceChildren(svg);
});

$('copy-link').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(connectLink(SITE, await get('connection')));
    toast('Link copied. Open it on your phone.');
  } catch {
    toast('This browser did not allow copying. Scan the code instead.');
  }
});

$('disconnect').addEventListener('click', async () => {
  const subscription = canPush() ? await worker.pushManager.getSubscription() : null;
  if (subscription) {
    await send('unsubscribe', { endpoint: subscription.endpoint }).catch(() => {});
    await subscription.unsubscribe();
  }
  for (const name of ['connection', 'state', 'endpoint']) await remove(name);
  await clearOutbox();
  location.replace(SITE);
});

async function install() {
  const prompt = installPrompt;
  installPrompt = null;
  await prompt.prompt();
  render();
}
$('install').addEventListener('click', install);
addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPrompt = event;
  render();
});

// ---- Connecting ----

function showConnect(message) {
  state = null;
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  $('tracker').hidden = true;
  $('connect').hidden = false;
  showError('connect-error', message);
}

async function connect({ url, key }) {
  let connection;
  for (const address of scriptUrls(url)) {
    try {
      connection = { url: address, key };
      state = await callWith(connection, 'state');
      break;
    } catch (error) {
      if (!error.offline || address === scriptUrls(url).at(-1)) throw error;
    }
  }
  await set('connection', connection);
  await set('state', state);
  render();
}

$('connect-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('connect-error');
  try {
    const [url] = scriptUrls($('connect-url').value).slice(-1);
    const key = $('connect-key').value.trim();
    if (!key) throw new Error('Paste the key as well. It is in the log after you run "setup".');
    await whileBusy($('connect-button'), 'Connecting…', () => connect({ url, key }));
  } catch (error) {
    showError('connect-error', error.message);
    return;
  }
  await keepSubscribed().catch(() => {});
});

// ---- Shared bits ----

let toastTimer;
function toast(message, undo) {
  const box = $('toast');
  const [text, button] = box.children;
  text.textContent = message;
  button.hidden = !undo;
  button.onclick = () => {
    box.hidePopover();
    undo();
  };
  if (box.matches(':popover-open')) box.hidePopover();
  box.showPopover(); // Shown again each time so that it sits above an open dialog.
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.matches(':popover-open') && box.hidePopover(), undo ? 8000 : 5000);
}

for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('click', (event) => event.target === dialog && event.clientY < dialog.getBoundingClientRect().top && dialog.close());
}
$('open-settings').addEventListener('click', openSettings);
$('task-form').addEventListener('input', () => showError('task-error'));
$('open-add').addEventListener('click', () => openTask(null));

// A tapped notification leads to its question, or to the task itself.
function show(taskId) {
  const task = state && taskId && current(taskId);
  if (!task) return;
  if (!task.ask) {
    openTask(taskId);
    return;
  }
  asked = taskId;
  render();
  document.getElementById(`ask-${taskId}`)?.scrollIntoView({ block: 'center' });
}

async function startWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', async ({ data }) => {
    await refresh();
    if (data.type === 'open') show(data.taskId);
  });
  await navigator.serviceWorker.register('sw.js', { type: 'module' });
  worker = await navigator.serviceWorker.ready;
  subscribed = canPush() && Notification.permission === 'granted'
    && Boolean(await get('endpoint') && await worker.pushManager.getSubscription());
  render();
}

// The script may have dropped this device, or the browser may have changed its
// address. Repeating the subscription is harmless.
async function keepSubscribed() {
  if (!state || !canPush() || Notification.permission !== 'granted' || !(await get('endpoint'))) return;
  const subscription = await worker.pushManager.getSubscription();
  if (!subscription || subscription.endpoint !== (await get('endpoint')) || !state.devices) await subscribe();
  render();
}

async function start() {
  const link = readConnectLink(location.hash);
  const wanted = new URLSearchParams(location.search).get('task');
  if (link || wanted) history.replaceState(null, '', SITE);
  const workerReady = startWorker().catch(() => {});

  if (link) {
    try {
      await connect(link);
    } catch (error) {
      $('connect-url').value = link.url;
      $('connect-key').value = link.key;
      showConnect(error.message);
    }
  } else if (await get('connection')) {
    state = await get('state');
    if (state) render();
    await refresh();
    if (state) show(wanted);
  } else {
    showConnect();
  }
  await workerReady;
  await keepSubscribed().catch(() => {});
}

document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && state && refresh());
addEventListener('online', refresh);
setInterval(() => state && render(), 60000); // Keeps the countdowns moving.

start();
