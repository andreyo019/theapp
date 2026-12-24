// Drives the real site in a browser against the real Code.gs with stand-ins
// for Google. Needs Playwright: node tests/e2e.mjs [folder for screenshots]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createGoogle, createDevice, localTime } from './fake-google.js';
import { feed } from './feed.js';
import { startServers } from '../dev/server.mjs';
import { connectLink } from '../site/format.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.argv[2];
const ZONE = 'Europe/Kyiv';
const LINK = 'https://moodle.example.edu/calendar/export_execute.php?userid=5&authtoken=abc123';
const EVENTS = [
  { uid: 1, summary: 'Строк №7 – міст із паперу – 4 бали спливає', start: '20261007T205900Z', course: 'ENG110 Інженерний дизайн' },
  { uid: 2, summary: 'Lab report: springs is due', start: '20261006T070000Z', course: 'PHY101 Physics' },
  { uid: 3, summary: 'Week 5 quiz closes', start: '20261014T100000Z', course: 'HIS220 History of science' },
];
// The default headless browser always refuses notifications; the full one does not.
const browser = await chromium.launch({ channel: 'chromium' });
let passed = 0;
const failures = [];

async function check(name, options, run) {
  if (typeof options === 'function') [options, run] = [{}, options];
  const google = createGoogle({ start: '2026-10-05 10:00', zone: ZONE });
  google.setup();
  const servers = await startServers({ google });
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, timezoneId: ZONE, locale: 'en-GB', permissions: ['notifications'], ...options,
  });
  // A test browser has no push service, so the page is given a fixed address.
  const device = createDevice('e2e');
  google.world.devices.push(device);
  await context.addInitScript((subscription) => {
    if (!('PushManager' in window)) return;
    let current = null;
    window.madeWith = [];
    PushManager.prototype.subscribe = async ({ applicationServerKey }) => {
      window.madeWith.push(applicationServerKey);
      const bytes = Uint8Array.from(atob(applicationServerKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      return (current = {
        endpoint: subscription.endpoint, options: { applicationServerKey: bytes.buffer },
        toJSON: () => subscription, unsubscribe: async () => { current = null; },
      });
    };
    PushManager.prototype.getSubscription = async () => current;
  }, device.subscription);
  const page = await context.newPage();
  await page.clock.install({ time: google.world.now });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource|ERR_/.test(m.text()) && errors.push(m.text()));
  const t = {
    google, servers, context, page,
    link: () => connectLink(servers.siteUrl, { url: servers.apiUrl, key: google.key() }),
    open: async () => {
      await page.goto(t.link());
      await page.locator('#tracker').waitFor();
    },
    // Moves both clocks, as if the phone had been put away until then.
    later: async (text) => {
      google.runUntil(text);
      await page.clock.setSystemTime(google.world.now);
      await page.reload();
      await page.locator('#tracker').waitFor();
      await page.waitForLoadState('networkidle');
    },
    shot: async (name) => shots && page.screenshot({ path: `${shots}/${name}.png`, animations: 'disabled' }),
    noSideScroll: async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'scrolls sideways'),
  };
  try {
    await run(t);
    assert.deepEqual(errors, []);
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.log(`FAIL ${name}\n     ${String(error.message).split('\n').slice(0, 12).join('\n     ')}`);
    await t.shot(`fail-${failures.length}`);
  } finally {
    await context.close();
    servers.stop();
  }
}
const text = (page, selector) => page.locator(selector).innerText();
async function until(done) {
  for (let i = 0; i < 50 && !(await done()); i++) await new Promise((resolve) => { setTimeout(resolve, 100); });
}
const seen = (locator) => locator.waitFor({ timeout: 5000 });

await check('connects with the form and explains mistakes', async ({ page, servers, google, shot, noSideScroll }) => {
  await page.goto(servers.siteUrl);
  await seen(page.getByRole('heading', { name: 'Connect to your script' }));
  await shot('connect');
  await noSideScroll();
  await page.fill('#connect-url', 'https://script.google.com/home/projects/x/edit');
  await page.click('#connect-button');
  await seen(page.getByText('That is not a web app address'));
  await page.fill('#connect-url', servers.apiUrl);
  await page.fill('#connect-key', 'wrong');
  await page.click('#connect-button');
  await seen(page.getByText('The key is not right'));
  await page.fill('#connect-key', google.key());
  await page.click('#connect-button');
  await seen(page.getByRole('heading', { name: 'Nothing due' }));
  await page.reload();
  await seen(page.getByRole('heading', { name: 'Nothing due' }));
});

await check('a phone link connects and leaves no key in the address', async ({ page, open, servers }) => {
  await open();
  assert.equal(page.url(), servers.siteUrl);
});

await check('linking an empty Moodle reads as connected', async ({ page, open, shot }) => {
  await open();
  await page.getByRole('button', { name: 'Link Moodle' }).click();
  await page.fill('#moodle-url', 'https://moodle.example.edu/my/');
  await page.click('#moodle-save');
  await seen(page.getByText('That is not a Moodle calendar link'));
  await page.fill('#moodle-url', LINK);
  await page.click('#moodle-save');
  await seen(page.getByText('Moodle is linked. It lists no deadlines right now.'));
  await shot('settings');
  await page.locator('#settings-dialog [data-close]').click();
  await seen(page.getByText('Moodle is connected and lists no open deadlines'));
  await shot('nothing-due');
});

await check('add, edit, finish, undo, remove and restore', async ({ page, open, google, shot }) => {
  await open();
  await page.click('#open-add');
  await page.click('#task-save');
  await seen(page.getByText('Give the task a name.'));
  await page.fill('#task-title', 'Read chapter 3');
  await page.fill('#task-due', '2026-10-09T18:00');
  await shot('add');
  await page.click('#task-save');
  await seen(page.locator('.row', { hasText: 'Read chapter 3' }));
  assert.match(await text(page, '.row'), /4\s+days\s+Read chapter 3\s+Due Fri 9 Oct, 18:00/);
  await seen(page.getByText('The first question comes tomorrow at 18:00.'));

  await page.click('.row');
  assert.equal(await page.inputValue('#task-due'), '2026-10-09T18:00');
  await page.fill('#task-title', 'Read chapter 4');
  await page.getByText('In progress', { exact: true }).last().click();
  await page.click('#task-save');
  await seen(page.locator('mark', { hasText: 'Read chapter 4' }));

  await page.click('.row');
  await page.locator('#task-status').getByText('Done').click();
  await page.click('#task-save');
  await seen(page.getByText('Marked as done.'));
  await page.getByRole('button', { name: 'Undo' }).click();
  await seen(page.locator('mark', { hasText: 'Read chapter 4' }));

  await page.click('.row');
  await page.click('#task-remove');
  await seen(page.getByRole('heading', { name: 'Nothing due' }));
  await page.getByRole('button', { name: 'Undo' }).click();
  await seen(page.locator('mark', { hasText: 'Read chapter 4' }));
  const [task] = google.call('state').tasks;
  assert.deepEqual([task.title, task.status], ['Read chapter 4', 'in_progress']);
});

for (const scheme of ['light', 'dark']) {
  await check(`daily questions on the screen (${scheme})`, { colorScheme: scheme }, async ({ page, open, google, later, shot, noSideScroll }) => {
    google.world.moodle = { code: 200, text: feed(...EVENTS) };
    google.call('settings', { moodleUrl: LINK });
    google.tick();
    const { tasks } = google.call('state');
    google.call('answer', { id: tasks.find((t) => t.title.includes('міст')).id, reply: 'yes' });
    google.call('answer', { id: tasks.find((t) => t.title.includes('quiz')).id, reply: 'yes' });
    google.call('answer', { id: google.call('add', { title: 'Buy a lab notebook' }).tasks.find((t) => t.source === 'manual').id, reply: 'done' });
    await open();
    await shot(`list-${scheme}`);
    await later('2026-10-06 18:15');
    await seen(page.getByRole('heading', { name: 'Have you started?' }));
    await seen(page.getByRole('heading', { name: 'Any progress?' }));
    await shot(`questions-${scheme}`);
    await noSideScroll();
    await page.getByRole('button', { name: 'Yes: Lab report: springs' }).click();
    await seen(page.locator('mark', { hasText: 'Lab report' }));
    await page.getByRole('button', { name: /^No: Week 5 quiz/ }).click();
    await page.getByRole('button', { name: /^Done: №7/ }).click();
    await page.locator('#questions').waitFor({ state: 'hidden' });
    await until(() => google.call('state').tasks.every((t) => !t.ask));
    const status = Object.fromEntries(google.call('state').tasks.map((t) => [t.title, t.status]));
    assert.deepEqual(status, {
      'Lab report: springs': 'in_progress', 'Week 5 quiz': 'not_started', '№7 – міст із паперу – 4 бали': 'done', 'Buy a lab notebook': 'done',
    });
    await page.locator('.done summary').click();
    await seen(page.locator('.done .row', { hasText: '№7' }));
  });
}

await check('a wide screen uses both columns', { viewport: { width: 1280, height: 800 } }, async ({ page, open, google, shot }) => {
  google.world.moodle = { code: 200, text: feed(...EVENTS) };
  google.call('settings', { moodleUrl: LINK });
  google.call('answer', { id: google.call('state').tasks[0].id, reply: 'yes' });
  await open();
  await shot('wide');
  const [a, b] = await page.locator('#lists section').evaluateAll((all) => all.map((s) => s.getBoundingClientRect().top));
  assert.equal(a, b);
});

await check('fits a 320 px screen with long words', { viewport: { width: 320, height: 640 } }, async ({ open, page, google, noSideScroll, shot }) => {
  google.call('add', { title: `Report ${'x'.repeat(80)}`, course: 'y'.repeat(80), due: localTime(ZONE, '2026-10-09 18:00') });
  await open();
  await noSideScroll();
  await page.click('.row');
  await shot('narrow');
  assert.ok(await page.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth <= d.clientWidth; }));
});

await check('notifications: turn on, test, answer from the button', async ({ page, open, google, later, context }) => {
  await open();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.click('#push-on');
  await seen(page.locator('#push-test'));
  assert.equal(await page.getByText('Turn on notifications to get').count(), 0);
  await page.click('#push-test');
  await seen(page.getByText('Sent. It should appear'));
  assert.equal(google.takeSent()[0].type, 'test');

  google.call('add', { title: 'Essay' });
  google.runUntil('2026-10-06 18:15');
  const [message] = google.takeSent();
  assert.equal(message.title, 'Have you started?');

  // Hand the decrypted message to the service worker, as the browser would.
  const cdp = await context.newCDPSession(page);
  const registered = new Promise((resolve) => cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => registrations[0] && resolve(registrations[0].registrationId)));
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: new URL(page.url()).origin, registrationId: await registered, data: JSON.stringify(message),
  });
  const [worker] = context.serviceWorkers();
  const shown = () => worker.evaluate(async () => (await self.registration.getNotifications()).map((n) => [n.title, n.body, n.actions.map((a) => a.title)]));
  let list = [];
  await until(async () => (list = await shown()).length);
  assert.deepEqual(list, [['Have you started?', 'Essay · No deadline', ['Yes', 'No']]]);

  const press = (action) => worker.evaluate(async (name) => {
    const [notification] = await self.registration.getNotifications();
    self.dispatchEvent(new NotificationEvent('notificationclick', { notification, action: name }));
  }, action);
  await press('yes');
  await until(() => google.call('state').tasks[0].status === 'in_progress');
  assert.equal(google.call('state').tasks[0].status, 'in_progress');
  await later('2026-10-07 09:00');
  await seen(page.locator('mark', { hasText: 'Essay' }));
});

await check('opening from a notification shows that task', async ({ page, open, google, later, servers }) => {
  const [task] = google.call('add', { title: 'Essay' }).tasks;
  await open();
  await page.goto(`${servers.siteUrl}?task=${task.id}`);
  await seen(page.getByRole('heading', { name: 'Edit task' }));
  await later('2026-10-06 18:15');
  await page.goto(`${servers.siteUrl}?task=${task.id}`);
  await seen(page.locator('li.asked', { hasText: 'Essay' }));
});

await check('works offline: opens, keeps the answer, sends it later', async ({ page, open, google, later, context, shot }) => {
  google.call('add', { title: 'Essay' });
  await open();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await later('2026-10-06 18:15');
  await context.setOffline(true);
  await page.reload();
  await seen(page.getByRole('heading', { name: 'Have you started?' }));
  await seen(page.getByText('No connection. This is what was here last time.'));
  await page.getByRole('button', { name: 'Yes: Essay' }).click();
  await seen(page.getByText('Your answer is saved and will be sent later.'));
  await shot('offline');
  await page.click('#open-add');
  await page.fill('#task-title', 'Lost?');
  await page.click('#task-save');
  await seen(page.getByText('nothing was saved'));
  assert.equal(google.call('state').tasks[0].status, 'not_started');
  await context.setOffline(false);
  await until(() => google.call('state').tasks[0].status === 'in_progress');
  assert.equal(google.call('state').tasks[0].status, 'in_progress');
});

await check('a late answer counts for its own day', async ({ page, open, google, later, context }) => {
  google.call('add', { title: 'Essay' });
  await open();
  await later('2026-10-06 18:15');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Yes: Essay' }).click();
  await seen(page.getByText('Your answer is saved and will be sent later.'));
  google.runUntil('2026-10-07 18:15'); // The next question has been asked meanwhile.
  await context.setOffline(false);
  await until(() => google.call('state').tasks[0].status === 'in_progress');
  assert.deepEqual(google.call('state').tasks[0].ask, { kind: 'progress', day: '2026-10-07' });
});

await check('a saved answer survives a busy script and goes before newer ones', async ({ page, open, google, later, context }) => {
  google.call('add', { title: 'Essay' });
  await open();
  await later('2026-10-06 18:15');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Yes: Essay' }).click();
  await seen(page.getByText('Your answer is saved and will be sent later.'));
  google.world.busy = true;
  const refused = page.waitForResponse((response) => response.url().includes('/echo'));
  await context.setOffline(false);
  await refused;
  await page.waitForLoadState('networkidle');
  google.world.busy = false;
  assert.equal(google.call('state').tasks[0].status, 'not_started');
  await page.click('.row');
  await page.locator('#task-status').getByText('Not started').click();
  await page.click('#task-save');
  await until(() => google.call('state').tasks[0].ask === null);
  await page.waitForLoadState('networkidle');
  await page.reload();
  await page.waitForLoadState('networkidle');
  assert.equal(google.call('state').tasks[0].status, 'not_started');
});

await check('after a new key, connecting again brings notifications back', async ({ page, open, google, servers }) => {
  await open();
  await page.getByRole('button', { name: 'Turn on' }).click();
  await seen(page.getByText('Notifications are on.'));
  google.props.delete('key');
  google.setup();
  await page.click('#open-settings');
  await page.click('#push-test');
  await seen(page.locator('#connect-error', { hasText: 'The key is not right' }));
  await page.fill('#connect-url', servers.apiUrl);
  await page.fill('#connect-key', google.key());
  await page.click('#connect-button');
  await page.locator('#tracker').waitFor();
  await until(() => google.call('state').devices === 1);
  assert.equal(google.call('state').devices, 1);
  assert.equal((await page.evaluate(() => window.madeWith)).at(-1), google.call('state').vapidPublicKey);
});

await check('a university address falls back to the longer form', async ({ page, servers, google }) => {
  const reply = async (route) => {
    const answer = google.post(route.request().postData());
    await route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(answer) });
  };
  await page.route('https://script.google.com/macros/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', headers: { 'access-control-allow-origin': '*' }, body: '<html>Sign in</html>' }));
  await page.route('https://script.google.com/a/macros/**', reply);
  await page.goto(servers.siteUrl);
  await page.fill('#connect-url', 'https://script.google.com/a/macros/uni.example.edu/s/AbC/exec');
  await page.fill('#connect-key', google.key());
  await page.click('#connect-button');
  await seen(page.getByRole('heading', { name: 'Nothing due' }));
});

await check('problems are visible', async ({ page, open, google, later, shot }) => {
  google.world.moodle = { code: 200, text: feed(...EVENTS) };
  google.call('settings', { moodleUrl: LINK });
  await open();
  google.world.moodle = { code: 200, text: 'Invalid authentication' };
  google.world.denied.add('Gmail');
  await later('2026-10-05 12:00');
  await seen(page.getByText('Moodle: Moodle did not accept the calendar link'));
  await seen(page.getByText('Submission emails: Google permission is missing'));
  await shot('problems');
  google.world.now += 5 * 3600000; // The timer has stopped.
  await page.clock.setSystemTime(google.world.now);
  await page.reload();
  await seen(page.getByText('The script last ran'));
});

await check('a hostile task name stays text', async ({ page, open, google }) => {
  google.call('add', { title: '<img src=x onerror="window.hacked=1">' });
  await open();
  await seen(page.getByText('<img src=x'));
  assert.equal(await page.evaluate(() => window.hacked), undefined);
});

await check('pairing code and disconnecting', async ({ page, open, shot }) => {
  await open();
  await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.locator('#pair summary').click();
  await seen(page.locator('#qr svg path'));
  await page.locator('#qr').scrollIntoViewIfNeeded();
  await shot('pair');
  await page.click('#disconnect');
  await seen(page.getByRole('heading', { name: 'Connect to your script' }));
});

await browser.close();
console.log(`${passed} passed, ${failures.length} failed`);
process.exit(failures.length ? 1 : 0);
