# Uni tasks

A personal tracker for university deadlines. It finds new tasks in Moodle and
asks about each one, once a day, until it is done.

| When | Your phone asks | Your answer |
|---|---|---|
| A task appears | "New task: … Start now?" | |
| The next day | "Have you started?" | Yes: in progress. No: asked again tomorrow |
| Every day after | "Any progress?" | Yes: asked again tomorrow. No: back to not started |
| You submit it on Moodle | | Marked done from the receipt email |

**To use it, follow the [setup guide](docs/SETUP.md).**

## How it works

- `site/` is the website and Android app, published with GitHub Pages. It is
  only a screen and holds no data.
- `backend/` becomes one file, `apps-script/Code.gs`, which runs in your own
  Google account. It checks Moodle, Gmail and Google Calendar, stores the
  tasks and sends the notifications.

There is no personal data in this repository. Keep your key, your Moodle link
and your web app address out of it.

## Working on it

Needs Node 22.

```
npm install
npm run build      # backend/src -> apps-script/Code.gs
npm test           # rules, Moodle, notifications, the whole script on stand-ins
npm run dev        # try it at http://localhost:8080/theapp/ with no Google account
npm run test:site  # browser tests, needs Playwright with Chromium
```

The design is in `docs/superpowers/specs/`. `dev/icons.mjs` redraws the icons.

Fonts and libraries: Golos Text (OFL), qrcode-generator (MIT), noble (MIT).
