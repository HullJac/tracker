# Daybook

Daybook is a small, installable web app foundation for tracking expenses, recurring routines, calendar events, and a separate reminder list. It is built with browser-native HTML, CSS, and JavaScript, so the same responsive app can be used in a desktop browser or installed from a mobile browser as a PWA.

## Run and iterate in VS Code

1. In VS Code, choose **File → Open Folder…** and open the Daybook project folder.
2. Choose **Terminal → New Terminal** and run this from the project folder:

```sh
python3 -m http.server 8000
```

3. Open [http://localhost:8000](http://localhost:8000) in your browser. This serves the app from `localhost`, which supports its service worker and PWA features.

There is no build step or package install. Edit the HTML, CSS, or JavaScript in VS Code, save, then refresh the browser. Keep the terminal running while you test; press **Ctrl+C** there to stop the server. Use your browser's Developer Tools Console to inspect JavaScript errors.

Daybook stores its local database in this browser's local storage. **Settings & sync → Export backup** saves a JSON copy.

## Test desktop and phone layouts

The same web app switches layout responsively; no separate app or mode is needed. Resize the browser window, or use your browser's responsive/device toolbar and set a phone-sized viewport (for example, 390 × 844). Widths above 740 px use the desktop navigation and layout; widths at or below 740 px use the phone layout. Existing installed PWAs may continue serving their cached shell until their service-worker cache is refreshed.

For a quick manual test, check each section's add/complete/delete actions, switch the Expenses week/month/year tabs, try monthly and weekly schedules, change routine consistency ranges, navigate the calendar, then reload to verify local data persists. Test cloud sync only with a dedicated test Supabase project/account.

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

If a previous PWA or browser tab keeps showing old app code, Developer Tools → **Application** → **Service Workers** → **Unregister**, then remove `daybook-shell-v2` from **Cache Storage** and reload. This clears cached app files, not the local database. Avoid **Clear site data** unless you also intend to remove local app data.

## Optional cross-device sync

1. Create a Supabase project.
2. Run [`supabase-schema.sql`](./supabase-schema.sql) in its SQL editor.
3. In Daybook, open **Settings & sync** and enter the project's URL and public anon/publishable key.
4. Create an account and sign in. Daybook loads cloud data on sign-in and syncs changes automatically; **Sync now** is available for a manual refresh.

Only the signed-in user's row is accessible under the included row-level security policies. The client stores a Supabase session in browser local storage. Treat the public key as public; never put a service-role key in the app. Sync merges records by ID and keeps the most recently updated version, including deletion markers. Changes sync after a short debounce when connected. A signed-in app also refreshes on startup, when connectivity returns, when it becomes visible again, and every minute while open. The home section order/visibility and consistency range sync with the account too. Simultaneous edits to the same record resolve to the later update.

## What works today

- Expense entry, week/month/year totals, recurring expense schedules, salary schedules (including the start/end of each month), leftover balances, and spending-by-category breakdowns. Annual salary and recurring-expense totals are annualized by cadence (52 weekly, 26 biweekly, 12 monthly, 1 yearly); shorter periods count the scheduled dates.
- Routines scheduled on selected weekdays or a target number of days per month, with per-task completion rates and 7-, 30-, or 90-day consistency charts.
- A customizable home dashboard where sections can be reordered and hidden, including a direct close control for the welcome card.
- Month calendar with dated events, optional time/location/notes.
- A separate due-date reminder list.
- Offline shell caching, local data, backup import/export, and optional per-account cloud sync.
- Best-effort browser notifications for timed events and due-today reminders while the app is open and notification permission is granted.

Background reminders while the browser is closed require a push-notification service and are not included yet. Calendar invitations, recurrence rules for events, shared lists, and automatic background sync are also future decisions.

## Project handoff

- This is a dependency-free browser app. `index.html` is the shell, `app.js` contains the data model and UI behavior, `styles.css` handles responsive layouts, and `sw.js` caches the app shell. There is no package install or build command.
- To continue, open this folder in VS Code, run `python3 -m http.server 8000` in its terminal, and use `http://localhost:8000`. Check both a desktop width and a phone width (740 px is the layout breakpoint).
- For a quick syntax check, run `node --check app.js && node --check dev/test-data.js`. Manual browser testing is still the primary validation; there is not yet a formal automated test suite.
- Demo data is created only in local browser storage by [test-data.js](./dev/test-data.js). Sign out before loading or clearing demo data. The helper's `clearLocalData()` prompts before deleting local records, settings, and sign-in state; local clearing does not remove a Supabase row.
- The shared `file://` preview's Daybook records, settings, session, and notification state were cleared and verified empty on December 26, 2026. `http://localhost:8000` uses separate browser storage and was not checked. No Supabase data was deleted.
- When changing cached shell files, increment the `CACHE` name in `sw.js`; it is currently `daybook-shell-v2`. Background notifications, recurring calendar events, and automated tests remain possible future work.
