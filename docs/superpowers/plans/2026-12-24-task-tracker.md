# University Task Tracker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A personal tracker that pulls tasks from Moodle and Google Calendar, asks about each one daily until it is done, and runs as a website and an installed Android app.

**Architecture:** A Google Apps Script web app holds the data, checks sources on a 15-minute trigger and sends encrypted web push. It is written as ES modules and bundled into one pasteable file. A static, installable site on GitHub Pages talks to it with JSON over POST.

**Tech Stack:** Node 22 (`node --test`), esbuild, @noble/curves, @noble/ciphers, @noble/hashes, plain HTML/CSS/JS, Playwright for browser tests.

**Spec:** `docs/superpowers/specs/2026-12-24-task-tracker-design.md`

## Global Constraints

- No personal data in the repo: no real names, emails, course lists, links or keys. Fixtures use invented tasks.
- Backend code must run with no `URL`, `TextEncoder`, `crypto`, `setTimeout` or `fetch`. Bundle target is es2019 plus BigInt.
- Google scopes: `gmail.readonly`, `calendar.readonly`, `script.external_request`, `script.scriptapp`. Nothing wider.
- Default check-in 18:00. New-task alerts only between 08:00 and 22:00.
- Two notification buttons at most: Yes and No.
- One stored value per task, under 9 KB. Titles are cut at 300 characters.
- Closed tasks are deleted after 90 days.

## Review Focus

1. An answer tapped the next morning, or offline and delivered after the next check-in: it must count for its own day and not cancel the newer question. (Task 1)
2. Moodle answers with "Invalid authentication", a login page or an empty feed: existing tasks stay and the app shows the problem. (Tasks 2 and 5)
3. A receipt whose name matches two open tasks: neither is marked done. (Task 2)
4. A task found at 23:30: alert at 08:00, first question the day after the alert. (Tasks 1 and 5)
5. Around midnight and clock changes, "today" must follow the script's time zone, not UTC. (Task 5)

## Data shapes

```js
// Task
{ id, title, course, due /* ms | null */, source /* 'moodle'|'calendar'|'manual' */, link, uids /* string[] */,
  status /* 'not_started'|'in_progress'|'done'|'removed' */, was /* status before removal */,
  alertedDay /* 'YYYY-MM-DD' | null */, ask /* null | {kind:'started'|'progress', day} */,
  answeredDay /* day | null */, doneBy /* null|'user'|'receipt' */, closedAt /* ms | null */, createdAt }
// Clock
{ now /* ms */, today, time /* 'HH:mm' */, dayOf(ms), timeOf(ms), at(day, 'HH:mm') /* ms */ }
// Item (from a source)
{ uids, title, course, due, link }
```

---

### Task 1: Daily rules

**Files:** Create `package.json`, `backend/src/rules.js`, `tests/rules.test.js`

**Produces:** `createTask(fields, clock, {alerted})`, `applyAnswer(task, reply, clock, askDay?)`, `runCheckin(tasks, today) -> questions[{task, kind}]`, `removeTask(task, clock)`, `restoreTask(task)`, `isOpen(task)`, `isExpired(task, now)`. All mutate the task passed in.

- [ ] Write failing tests, one per rule in the spec's daily loop, plus:
  - `applyAnswer(task, 'yes', clock(D+1 morning))` with `ask.day = D` leaves `answeredDay = D`, and the D+1 check-in asks "progress".
  - Unanswered "progress" from D: the D+1 check-in sets `not_started` and asks "started".
  - Late offline answer: `applyAnswer(task, 'yes', clock(D+1), D)` while `ask.day = D+1` sets `in_progress` and keeps an ask for D+1 with kind "progress".
  - An answer with an `askDay` to a done or removed task changes nothing.
  - `alertedDay = null` or `alertedDay = today` is not asked.
- [ ] Run `npm test`, see them fail. Implement. Run again, see them pass. Commit.

### Task 2: Reading Moodle's feed and receipts

**Files:** Create `backend/src/moodle.js`, `backend/src/receipts.js`, `backend/src/sync.js`, `tests/moodle.test.js`, `tests/receipts.test.js`, `tests/sync.test.js`

**Produces:** `normalizeMoodleUrl(text) -> url` (throws a user-readable `Error`), `parseFeed(text) -> events` (throws if not a calendar), `feedItems(events) -> Item[]`, `receiptTitle(subject) -> string|null`, `findReceiptTask(tasks, title) -> Task|null`, `mergeItems(tasks, items, clock, source) -> {added, updated}`.

- [ ] Write failing tests:
  - Folded lines, escaped commas, `&amp;` in titles.
  - Title cleaning: `X is due`, `X closes`, `Строк X спливає`, `X закрито` all give `X`.
  - Skipped: events with a duration, `Attendance`, `Відвідування`, `X opens`, `X відкрито`, `X is due to be graded`.
  - `X is due` and `X closes` at the same time in the same course give one item with two uids.
  - `normalizeMoodleUrl` forces `preset_what=all` and `preset_time=recentupcoming`, rejects other addresses.
  - `Invalid authentication` and an HTML page throw. An empty calendar gives no items.
  - Receipt subjects: `Підтвердження подання завдання - X`, `You have submitted your assignment submission for X`, `Submission confirmation: X`.
  - Two open tasks named the same: `findReceiptTask` returns null.
  - `mergeItems`: past-due items are not added, a changed due date updates, removed tasks are not added again.
- [ ] Fail, implement, pass, commit.

### Task 3: Encrypted notifications

**Files:** Create `backend/src/bytes.js`, `backend/src/webpush.js`, `tests/webpush.test.js`

**Produces:** `utf8(text)`, `toBase64Url(bytes)`, `fromBase64Url(text)`, `createVapidKeys(randomBytes)`, `encrypt(bytes, {p256dh, auth}, randomBytes)`, `vapidAuthorization(endpoint, keys, subject, nowSeconds)`.

- [ ] Write failing tests: `http_ece` decrypts the output to the original Cyrillic text; Node's `crypto.verify` accepts the JWT with the public key; `aud` is the endpoint's origin and `exp` is 12 hours ahead.
- [ ] Fail, implement (RFC 8291, RFC 8188, RFC 8292), pass, commit.

### Task 4: The Apps Script app

**Files:** Create `backend/src/{store,sources,notify,app}.js`, `backend/build.mjs`, `apps-script/appsscript.json`, `apps-script/Code.gs` (generated), `tests/fake-google.js`, `tests/app.test.js`

**Produces:** globals `doPost`, `doGet`, `setup`, `tick`. API: `{key, action, ...}` to `{ok, state}` or `{ok:false, error}`. Actions: `state`, `add`, `edit`, `answer`, `remove`, `restore`, `settings`, `sync`, `subscribe`, `unsubscribe`, `test`. `state = {tasks, settings:{checkinTime, moodleHost}, sources:{moodle, calendar, email, push}, vapidPublicKey, lastTick, now}`; the Moodle link itself is never returned.

- [ ] Write failing tests that load `Code.gs` in a `vm` context holding only the fake Google services:
  - Wrong key is refused. `setup` twice keeps one trigger and the same key.
  - First sync sends one summary; a later new task sends one alert.
  - Task found at 23:30 local: no alert until 08:00, first question the day after that.
  - Full loop over several simulated days through real push payloads.
  - Receipt marks done; reopening it and running again leaves it open.
  - Moodle failure keeps tasks and fills `sources.moodle.error`; email still runs.
  - A 410 from the push service forgets that device.
  - `apps-script/Code.gs` equals a fresh build.
- [ ] Fail, implement, pass, commit.

### Task 5: The site

**Files:** Create `site/{index.html,style.css,app.js,api.js,db.js,format.js,sw.js,manifest.webmanifest}`, `site/icons/*`, `site/vendor/*`, `dev/server.mjs`, `tests/format.test.js`, `tests/e2e.mjs`

**Consumes:** Task 4's API and push payload `{type, title, body, tag, taskId, day, buttons}`.

- [ ] Dev server runs the real `Code.gs` on fakes, on its own port, answering through a redirect as Apps Script does.
- [ ] Write failing browser tests: connect by form and by link; add, answer, edit, remove and undo; push shows a notification and its Yes button updates the task; an answer made offline is delivered later; source errors are visible; no sideways scroll at 360 px.
- [ ] Fail, implement, pass, look at screenshots in light and dark, commit.

### Task 6: Publishing and setup guide

**Files:** Create `.github/workflows/site.yml`, `docs/SETUP.md`; modify `README.md`

- [ ] Workflow: run tests on every push, publish `site/` from `main` only.
- [ ] Setup guide in plain steps: script, permissions, deploy, connect, Moodle link, phone install, test notification, what to do if the university blocks it.
- [ ] Check the repo for personal data, commit, push.
