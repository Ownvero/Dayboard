# Ownvero Planner

One screen for your day: recording, editing, client work, meetings, gym, and whether you did what you planned. For one person. It installs on a phone and a laptop from the same address.

## What it does

- **Today** shows your timeline with the current time, your top 3, anything without a time, and your habits. It warns you when you plan more than your daily limit.
- **Quick add** reads plain sentences: `edit client video Thursday 2pm for 90m`, `gym every Monday and Thursday 7am`, `send invoices tomorrow!` (the `!` makes it a top 3). Use the mic button or your keyboard's mic to say it.
- **Unfinished work rolls over** to today and counts as a miss, so nothing disappears. Missed routines, like gym, stay in the past and don't pile up.
- **Week** lets you drag blocks between days with a mouse. On a phone, tap a block to change it.
- **Accountability** shows habits against a weekly target, finished and missed work over 14 days, where your time went, and what you keep putting off.
- **Google Calendar** meetings show on your timeline. Meetings you add with a day and time go into Google Calendar, which stays the only copy. To change or delete one, click it to open Google.
- **Assistant** (optional) takes requests like "move my edit to tomorrow morning". It uses Claude and can only change this planner and add calendar events. It invites nobody.

## Run it on your computer

You need Node 24 or newer.

```bash
npm install
```

```bash
npm run build
```

```bash
npm start
```

Open http://localhost:4870 and choose a password. Your data is saved in `.data`. For the assistant or Google Calendar, copy `.env.example` to `.env` and fill in the values.

## Use it on your phone and laptop

Both devices need to reach the same server, so host it. `render.yaml` sets up the app and a Postgres database on Render, or use the `Dockerfile` anywhere with Postgres.

1. In Render, choose **New > Blueprint** and pick this repository. These are paid plans.
2. When it is live, open the app's **Environment** page and copy `SETUP_CODE`.
3. Open your address, enter the code and choose a password.
4. Install it. **iPhone:** Share, then Add to Home Screen. **Mac, Safari:** File, then Add to Dock. **Chrome:** the install icon in the address bar.

If you forget the password, delete the `password` row from the `settings` table and set up again with the code. Your plans stay.

## Connect Google Calendar

1. In Google Cloud, create a project and turn on the **Google Calendar API**.
2. Set up the OAuth consent screen and add your Google account as a test user.
3. Create an OAuth client of type **Web application** with the redirect address `https://YOUR-ADDRESS/api/google/callback` (or `http://localhost:4870/api/google/callback`).
4. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `APP_SECRET`, restart, then connect it in Settings.

While the Google app is in testing mode, Google signs it out about once a week. Ownvero Planner tells you when that happens. Moving the app to production in Google Cloud stops it.

## Privacy

Your plans stay in your database. The code is public, but your data is not in it. The Google sign-in is encrypted before it is saved. When you use Ask, your request, plan, habits and meeting titles go to Anthropic.

## Work on it

`npm run dev` starts the server and a live-reloading page on port 5173. `npm test` checks the rules, and `npm run build && npm run test:e2e` runs the browser tests at laptop and phone sizes.

Built with React, [Astryx](https://github.com/meta/astryx), Fastify and Postgres (PGlite on your own computer). Design direction follows [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky.
