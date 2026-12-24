# University task tracker: design

Status: approved in conversation on 2026-12-24.

## Intent

A personal tracker for one student that gets them to start university work
early. Tasks appear by themselves, and the system keeps asking about each one,
every day, until it is done.

**Goals**
- Pick up new Moodle tasks without typing, soon after a teacher creates them.
- Follow each task with one daily question that takes one tap to answer.
- Mark a task done by itself when Moodle confirms a submission by email.
- Let the user add tasks by hand.
- Work as a website and as an app on an Android phone.

**Non-goals:** several users, grades, timetables, iPhone support, reading the
content of emails.

**It fails if** it is one more thing to maintain, if it goes quiet without
saying so, or if it wrongly marks unfinished work as done.

## The daily loop (the user's rules)

| When | What the phone says | Answer and result |
|---|---|---|
| Task appears | "New task: ... Due ... Start now?" | none needed |
| Next day | "Have you started?" | Yes: In progress. No: asked again tomorrow |
| Each day after | "Any progress?" | Yes: asked again tomorrow. No: back to Not started |
| Any time | | Done: finished, no more questions |

Rules that follow from it:
- Questions go out once a day at the check-in time (18:00, adjustable).
- No answer by the next check-in counts as No.
- An answer belongs to the day the question was asked, so answering the next
  morning does not skip that evening's question.
- If the user changes a task's status in the app before the check-in, that
  counts as today's answer.
- Overdue tasks are still asked about until they are done or removed.
- New-task alerts are held between 22:00 and 08:00.
- A task the user types in gets an on-screen confirmation, not a notification.
- The first import sends one summary, not one alert per task.

## Sources

| Source | What it gives | Rule |
|---|---|---|
| Moodle calendar link | tasks | Checked hourly. Skip events with a duration (classes), attendance, "opens" and grading events. Merge "is due" and "closes" for the same task. A changed deadline updates the task. |
| Moodle receipt emails | done | Read subject lines only. Mark done only when exactly one open task has that exact name. |
| Google Calendar | tasks | Events with "deadline" or "дедлайн" in the title. |
| The user | tasks | Title, optional course, optional deadline. |

Moodle's link does not say whether something was submitted. Quizzes and
in-person work send no receipt, so the user taps Done for those. Tasks with no
due date in Moodle do not appear in the link and must be added by hand.

A removed task stays removed, even though Moodle still lists it. A task the
user reopens is not marked done again by the same email.

## Approaches considered

1. **Google Apps Script plus a static site (picked).** A free script in the
   user's university Google account checks sources, stores tasks and sends
   notifications. The site on GitHub Pages is only a screen. It reaches Gmail
   and Calendar with no separate login system and costs nothing. The
   university may block outside access to scripts.
2. **Cloud backend (Cloudflare or Supabase).** Sturdier, but Gmail access needs
   a Google app registration that a university can also block, plus another
   account to look after. This is the fallback.
3. **Native Android app that does everything.** Android stops background work
   to save battery, and the website would have no data. Rejected.

The user approved approach 1, a public repository, and an Android app that is
installed from the website.

## Parts

- **`backend/`**: the logic as small modules, bundled into one file to paste
  into Apps Script. Rules, feed parsing and encryption are pure code, tested
  without Google.
- **`site/`**: plain HTML, CSS and JavaScript with no build step. Installable,
  with a service worker that shows notifications and sends answers.
- **GitHub Pages workflow**: tests, then publishes `site/`.

**Notifications.** Standard web push, encrypted end to end. Android's Chrome
allows two buttons per notification, so these are Yes and No. Tapping the
notification itself opens the task, where Done is.

**Privacy.** The repository holds code only. The Moodle link, tasks and keys
live in the script's private storage. The site and the script share a long
random key, delivered once through a setup link. The key sits after the `#`,
so it is never sent to GitHub. Google permissions are read-only for email and
calendar.

**When something breaks.** Each source fails separately and the app shows what
failed and when it last worked. An answer tapped without a connection is
stored and sent later.

## Constraints

- Apps Script: 90 minutes of trigger time a day on consumer accounts, 9 KB per
  stored value, 500 KB in total. One stored value per task fits.
- Apps Script has no `URL`, `TextEncoder` or `crypto`.
- Only the account owner can install the script and approve its permissions.

## Left to the builder

Visual design, wording, module boundaries, and how long finished tasks are
kept (90 days).
