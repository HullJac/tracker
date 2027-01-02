# Daybook

Daybook is a small, installable personal planner for tracking routines, annual goals, life balance, expenses, and calendar plans and to-dos. Its dark, responsive dashboard is built with browser-native HTML, CSS, and JavaScript, so it can be used in a desktop browser or installed from a mobile browser as a PWA.

## Run and iterate in VS Code

1. In VS Code, choose **File → Open Folder…** and open the Daybook project folder.
2. Choose **Terminal → New Terminal** and run this from the project folder:

```sh
python3 -m http.server 8000
```

3. Open [http://localhost:8000](http://localhost:8000) in your browser. This serves the app from `localhost`, which supports its service worker and PWA features.

There is no frontend build step or package install. Edit the HTML, CSS, or JavaScript in VS Code, save, then refresh the browser. Keep the terminal running while you test; press **Ctrl+C** there to stop the server. Use your browser's Developer Tools Console to inspect JavaScript errors.

Without the Docker API, Daybook keeps using this browser's local storage. In the NAS Docker setup below, all devices use the same SQLite database on the NAS instead. **Settings & sync → Export backup** saves a portable JSON copy in either mode.

## Run from a NAS with a persistent database

The Docker version serves Daybook and a small built-in API. The API stores planner state in `./data/daybook.sqlite3`; Docker mounts that folder from the NAS, so stopping or recreating the container does not remove the database. SQLite uses write-ahead logging and full synchronous commits to protect committed changes during unexpected shutdowns.

1. Put this project folder on persistent NAS storage with Docker Compose support. Install and sign in to Tailscale on the NAS and on the devices you want to use.
2. From the project folder on the NAS, run (the container creates `data/` if needed):

   ```sh
   docker compose up -d --build
   ```

3. On the NAS, expose the local-only container port privately through Tailscale Serve:

   ```sh
   tailscale serve --bg 8080
   ```

   Use the HTTPS URL Tailscale prints for the NAS. Do not use Tailscale Funnel; Serve keeps this app inside your tailnet. The Docker port is bound to `127.0.0.1`, not exposed directly to your LAN or the public internet.

To stop Daybook, run `docker compose down`; to start it again, use `docker compose up -d`. A container restart or NAS reboot also restarts the service unless you explicitly stopped it. The database remains in `data/daybook.sqlite3`; avoid deleting that file or the `data` directory. The container prepares that directory for its restricted runtime user, so manage file-level backups with NAS administrator permissions. For a file-level backup, stop the container with `docker compose down`, copy `data/daybook.sqlite3` to separate storage, then start the app again. You can also export a JSON backup from the app's Settings page while it is running.

If a migrated install previously used browser-local data, each browser merges its existing records into the NAS database on its first visit; unique records are retained, and matching records resolve to the newest edit. After that, devices load and save against the shared NAS database.

## Project structure and tests

The browser app stays dependency-free and compatible with direct `file://` previews. Classic deferred scripts load shared UI components, date and calendar helpers, local storage, and goal/balance logic before `app.js`; no bundler or package install is needed. Run the focused JavaScript tests with `node test/modules.test.js` and the NAS API tests with `python3 -m unittest discover -s test -p 'test_server.py'`.

## Test desktop and phone layouts

The same web app switches layout responsively; no separate app or mode is needed. Resize the browser window, or use your browser's responsive/device toolbar and set a phone-sized viewport (for example, 390 × 844). Widths above 740 px use the desktop navigation and layout; widths at or below 740 px use the phone layout. Existing installed PWAs may continue serving their cached shell until their service-worker cache is refreshed.

For a quick manual test, check each section's add/complete/delete actions, switch the Expenses week/month/year tabs, try monthly and weekly schedules, navigate the consistency tracker by week/month/year, navigate the calendar, then reload to verify local data persists. Test cloud sync only with a dedicated test Supabase project/account.

### Load demo data

The [test-data.js](./dev/test-data.js) helper creates realistic expenses, salary and recurring charges, routines with check-ins, calendar events, and reminders in the current browser's local database. It preserves non-demo records and replaces only its own `demo-` records when run again.

1. Run Daybook at `http://localhost:8000` and make sure you are **signed out** of cloud sync. The helper deliberately refuses to run while a local sign-in session exists, preventing demo records from being pushed to a cloud account.
2. Open the browser Developer Tools Console and run:

   ```js
   await import("/dev/test-data.js");
   daybookTestData.seed();
   ```

   The page reloads with the demo entries. To remove just these entries later, run `daybookTestData.clearDemoData()` in the console after loading the helper again.

### Clear local or cloud data

Export a backup first if there is anything you may want to keep. To clear local data, sign out in Daybook, open the Developer Tools Console on the app page, then load the helper and run:

```js
await import("/dev/test-data.js");
daybookTestData.clearLocalData();
```

Confirm the prompt to remove local Daybook records, settings, and sign-in state from this browser. You can also use Developer Tools → **Application** (Chrome/Edge) → **Local Storage** → `http://localhost:8000`, and delete the `daybook.data.v1` key. Sign out first: otherwise a later cloud sync can restore your records. Clearing local data does **not** delete the Supabase copy.

To delete the cloud copy too, use the Supabase Dashboard's **Table Editor** on `public.life_tracker` and delete only your own row (`user_id` for your account, `id` = `main`). This removes that account's entire synced tracker; export a backup first. Do not delete the table itself.

If a previous PWA or browser tab keeps showing old app code, Developer Tools → **Application** → **Service Workers** → **Unregister**, then remove `daybook-shell-v22` from **Cache Storage** and reload. This clears cached app files, not the local database. Avoid **Clear site data** unless you also intend to remove local app data.

## Optional cross-device sync

1. Create a Supabase project.
2. Run [`supabase-schema.sql`](./supabase-schema.sql) in its SQL editor.
3. In Daybook, open **Settings & sync** and enter the project's URL and public anon/publishable key.
4. Create an account and sign in. Daybook loads cloud data on sign-in and syncs changes automatically; **Sync now** is available for a manual refresh.

Only the signed-in user's row is accessible under the included row-level security policies. The client stores a Supabase session in browser local storage. Treat the public key as public; never put a service-role key in the app. Sync merges records by ID and keeps the most recently updated version, including deletion markers. Changes sync after a short debounce when connected. A signed-in app also refreshes on startup, when connectivity returns, when it becomes visible again, and every minute while open. The home section order/visibility and consistency range sync with the account too; goal progress, activities, and life-balance planning are included in the same synced tracker data. Simultaneous edits to the same record resolve to the later update.

## What works today

- Expense entry, week/month/year totals, recurring expense schedules, salary schedules (including the start/end of each month), leftover balances, and spending-by-category breakdowns. Annual salary and recurring-expense totals are annualized by cadence (52 weekly, 26 biweekly, 12 monthly, 1 yearly); shorter periods count the scheduled dates.
- Expense trends chart logged spending by day, week, or month, alongside a category ring that includes recurring-charge estimates. Today also has a quick-capture field for undated to-dos and shortcuts to log an expense or plan an event.
- Routines scheduled on selected weekdays or a target number of days per month, with a consistency tracker showing check-ins by week, month, or year and routine-level progress for each period.
- A customizable daily dashboard, plus interactive week, month, and year consistency views with date-specific routine check-ins.
- A single calendar with day, week, month, and year views; filter one-time events, recurring events, active to-dos, routine check-ins, and goal deadlines independently. Completed to-dos leave the calendar.
- A separate To-dos view keeps active items and a Finished list; finished items can be reopened or permanently deleted. Deletions sync as tombstones so they stay removed across devices.
- Recurring calendar events can repeat daily, weekly, monthly, or yearly, with an optional end date. Year view also marks completed routines and goal deadlines.
- Goals across six life areas, with deadlines, targets, progress logging, recommended daily/weekly activities, and check-ins.
- A life-balance check-in with adjustable area ratings, weekly time allocations, and a calculated free-time budget.
- A customizable home dashboard where sections can be reordered and hidden.
- Calendar entries with optional time, location, and notes; undated active to-dos remain visible below the calendar. Goal progress is separate from to-do completion.
- Offline shell caching, local data, backup import/export, and optional per-account cloud sync.
- Best-effort browser notifications for timed events and due-today reminders while the app is open and notification permission is granted.

Background reminders while the browser is closed require a push-notification service and are not included yet. Calendar invitations, recurrence rules for events, shared lists, and automatic background sync are also future decisions.

## Project handoff

- The browser app remains dependency-free. `index.html` is the shell, `app.js` contains UI behavior, `modules/` holds shared components and data helpers, and `styles.css` handles responsive layouts. `server.py` provides the optional SQLite API for Docker/NAS hosting; `docker-compose.yml` persists its database under `data/`.
- To continue, open this folder in VS Code, run `python3 -m http.server 8000` in its terminal, and use `http://localhost:8000`. Check both a desktop width and a phone width (740 px is the layout breakpoint).
- For syntax checks, run `node --check` on changed JavaScript files and `python3 -m py_compile server.py`. Run the focused suites with `node test/modules.test.js` and `python3 -m unittest discover -s test -p 'test_server.py'`; manual browser testing still covers full page interactions.
- Demo data is created only in local browser storage by [test-data.js](./dev/test-data.js). Sign out before loading or clearing demo data. The helper's `clearLocalData()` prompts before deleting local records, settings, and sign-in state; local clearing does not remove a Supabase row.
- The shared `file://` preview's Daybook records, settings, session, and notification state were cleared and verified empty on December 26, 2026. `http://localhost:8000` uses separate browser storage and was not checked. No Supabase data was deleted.
- When changing cached shell files, increment the `CACHE` name in `sw.js`; it is currently `daybook-shell-v22`. Background notifications remain possible future work.
