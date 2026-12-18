# Shop Board – prefab production tracker

A live production board for the warehouse TV, plus a tablet/PC page for the crew to update jobs.

* **TV board:** `https://YOUR-URL/`  (read-only, updates within a second or two)
* **Update page:** `https://YOUR-URL/admin`  (PIN protected, works on phones, tablets and PCs)

Stages: Request → Material Procurement → Kitting Storage → Kitting → Assembly → Labeling → QA/QC → NETA Testing (optional) → Ready to Ship → Shipped to Site.

* **NETA is optional per job.** The job form has a "Requires NETA testing" box. Ticking it adds the NETA Testing step to that job (it shows a NETA tag on the TV). The job **cannot move past NETA Testing until "NETA testing complete" is ticked** (the tag then turns to a green NETA ✓); jobs without the box skip the step, and it cannot be chosen for them. The NETA Testing column only appears on the TV while at least one job needs NETA, and disappears again when none do.
* **Request** is where the project manager uploads the build sheet and sets the delivery date. A job cannot leave Request without a delivery date.
* **Material Procurement:** each job has a material checklist (typed in, pasted several lines at a time, or read from the build sheet PDF) that the PM ticks off as material arrives. The TV shows "Material 7/12" on the card until the job reaches Labeling.
* **Shipped to Site** is the end of the workflow: the job leaves the board at once and is kept in the **Catalog** (searchable on the update page, with its materials and files).
* The build sheet and other files (PDF, images, Excel, Word, CSV, text, DWG/DXF; 25 MB each, 25 per job) are stored in `DATA_DIR/files/`.

## What the TV shows
Each card: job number, work order, assembly, progress bar with qty complete and percent, labor hours (actual / budget, red when over), crew, due date, RUSH flag, and the "Next step" text. Header counters: Active, In production, Ready to ship, Overdue, On hold, plus how many jobs shipped to site in the last 7 days. A NETA tag marks jobs that need NETA testing.

Card colors: **green** on schedule · **blue** in production (Kitting, Assembly, Labeling) · **amber** due within 2 days · **red** overdue · **purple** on hold / awaiting material (an overdue held job also carries an OVERDUE tag and counts under Overdue).

If a column has more jobs than fit, the column pages automatically every 10 s ("page 2/3 · 14 jobs"). Jobs are ordered RUSH first, then by due date. Shipped jobs are not shown on the TV (they go to the Catalog and stay in the CSV export).
The status pill shows **Live** (instant updates), **Updates delayed** (the instant channel is blocked, e.g. by a proxy; the board still refreshes every 30 s) or **Reconnecting** (server unreachable). After 90 s without data a red "may be out of date" banner appears.
A job whose stage no longer exists in `STAGES` appears in an extra "⚠ Unknown stage" column rather than vanishing.

## What the crew can do (`/admin`)
Advance / go back a stage, put on hold, **assign an employee** (an “Assigned to” dropdown on every job card and in Edit, filled from the **Employees** list in Settings), see the supervisors' **Calendar** tab (every active job on its delivery date, month by month: drag a job to another day, or click it to set its date and person; a workload strip shows each person's jobs for the month and a ⚠ marks days when someone has too many due; filter by employee; a day-by-day list on narrow screens), edit any field, create and delete work orders, search, filter by **Job #** (type or pick it in the header box), open the **Catalog** of shipped jobs (and reopen one if it was shipped by mistake), upload files, keep each job's material checklist, and (under **Tools**) download a CSV, open the TV view or print QR labels for the jobs currently listed. **Label** on a job prints one 4×3 in QR sticker. Work order numbers must be unique. Scanning a label opens that job on the tablet (`/admin?wo=FAB-0024`). The page refreshes itself every few seconds, and edits only send the fields you changed, so two people editing the same job don't overwrite each other's other fields.

## English / Spanish

Both the TV board and the update page have an **Español / English** button (top of the page; also on the sign-in screen). The choice is remembered per browser. For a TV, either press the button once or open its address with `?lang=es` (for example `https://board.example.com/?key=…&lang=es`) and it sticks. The ten standard stage names are translated; a stage the shop has renamed in Settings is shown exactly as typed, and so are job data (job numbers, item names, crew, notes, next steps). Server messages are translated too. CSV exports and the printed QR label text follow the page's language only for the label (CSV headers stay English). Translations live in `public/i18n.js`: edit the Spanish there if a word should change.

## Settings screen (Tools → Settings on the update page)
Managers can change these without IT; the TV follows within a second:
* **Board name** shown on the TV and browser tab.
* **Stage names.** Renaming a stage renames it on every job in it (swapping two names works too). Adding or removing stages is an IT change.
* **Which stages count as "in production"** (those on-schedule cards show cyan, and they feed the "In production" counter).
* **Calendar warning limit**: how many jobs due the same day for one person trigger the ⚠ on the Calendar (default 2).
* **Employees**: one name per line. They fill the “Assigned to” dropdown on every job and the Calendar filter. Removing a name does not change jobs already assigned to it.
* **Clear all data**: deletes every job, material list and uploaded file so you can start from an empty board (type CLEAR ALL to enable it; optionally also clears the employee list). Settings and the PIN are kept. A database copy is saved as `backups/before-clear-….db` first (never pruned automatically), but uploaded files are deleted for good. Use it for testing; on a live shop IT can switch it off with `ALLOW_CLEAR=0`.
* **Seconds per page** when a TV column has more jobs than fit, and **days before due when a card turns amber**.
* **Change the shop PIN.** The new PIN is stored as a salted hash (never in plain text); tablets signed in with the old PIN are asked to sign in again.
* **System** (read-only): jobs in the database, last backup, screens connected, whether the TV address needs a key.

Settings are saved in the database (so they are included in backups). Once saved they take priority over the `BOARD_NAME` / `STAGES` variables below, which then only supply the starting values. If the PIN saved on the update page is ever forgotten, IT starts the app once with `RESET_ADMIN_PIN=1`: that deletes the saved PIN and `ADMIN_PIN` applies again (remove the variable afterwards).

## Server variables (set by IT)

| Variable | What it does |
|---|---|
| `ADMIN_PIN` | Starting PIN for the update page (the PIN changed on the Settings screen takes priority; see `RESET_ADMIN_PIN` in IT-HANDOFF.md). With `NODE_ENV=production` (the Docker image sets this) it is **required**, at least 6 characters, not `1234`; the app refuses to start otherwise. Outside production the default `1234` works, for local trials only. |
| `BOARD_KEY` | Optional. If set, the TV address must end in `/?key=THE_KEY`. Recommended if the server is reachable from the internet. |
| `BOARD_NAME` | Starting value for the board name (default `Andrew Electric`); the Settings screen takes over after its first save. |
| `ALLOW_CLEAR` | Set to `0` to switch off Settings → Clear all data (default: on). |
| `ANTHROPIC_API_KEY` | Optional. Turns on "Read the material list from the build sheet". The PM's PDF is sent to Anthropic's API (outbound HTTPS to `api.anthropic.com` must be allowed) and the suggested list comes back for the PM to check; nothing is saved until the PM adds it. Without a key the button is hidden and everything else works. `EXTRACT_MODEL` (default `claude-sonnet-5-5`) and `ANTHROPIC_API_URL` are optional overrides. |
| `STAGES` | Starting stage list (comma-separated, last one = shipped; the stage named `NETA Testing` is the optional one); the Settings screen can rename them afterwards. Adding or removing stages after go-live: change `STAGES` and move any stranded jobs, which show in an "Unknown stage" column until you do. The Settings screen's saved stage list takes priority over this variable. |
| `DATA_DIR` | Where the database lives. **Must be a persistent disk**, writable by the app user. |
| `TRUST_PROXY` | Set to `1` when running behind a reverse proxy/load balancer that **appends** to `X-Forwarded-For` (nginx `$proxy_add_x_forwarded_for`, most load balancers), so the PIN lockout and connection limits use each user's real IP (the last entry). Never set it when the app is directly reachable by users. |
| `TZ` | Time zone for backup file dates, e.g. `America/New_York`. |
| `PORT` | Defaults to 3000 (8080 in Docker). |

Branding (from the AE 2026 Logo Guide): navy `#003057` (Pantone 540C) and blue `#0084D5` (Pantone 2173C), set as CSS variables at the top of `public/board.html` and `public/admin.html`. The logo images are `public/logo-mark.png` (TV header, update-page header) and `public/logo.png` (sign-in page); replace those files to rebrand. The guide's fonts (Big Caslon for the name, Gotham for "ELECTRIC") are not bundled; the TV title uses Big Caslon when installed on the TV's computer and falls back to a similar serif font.

## Run locally
```bash
npm run dev      # demo data on http://localhost:3000 , PIN 1234 (works on Windows too)
npm test         # automated API tests
```
Needs Node 22.13+. There are no npm packages to install.

## Deploy
See **IT-HANDOFF.md** (checklist, proxy settings, security notes, acceptance tests).

## TV setup
Mini PC on HDMI, Chrome/Edge full screen (F11) on `https://YOUR-URL/?key=...`. Turn off sleep and screen saver.
The board reconnects by itself after network loss and reloads itself every 6 hours (only when the server is reachable).
Options: `?page=15` seconds per page of a long column.

## Backups & export
* Every hour the server refreshes today's copy of the database in `DATA_DIR/backups/shop-YYYY-MM-DD.db` (the date uses the server's `TZ`); the newest 14 days are kept. These are on the same disk as the database, so also snapshot the disk or copy them off the machine.
* CSV export: "Tools → Download CSV" on the update page (or `GET /api/export.csv` with header `x-admin-pin`).
* Restore: stop the app, **first copy the current `shop.db` and the whole `backups/` folder somewhere safe**, then replace `DATA_DIR/shop.db` with the backup file you want (delete any `shop.db-wal`/`shop.db-shm` next to it) and start the app. The app does not overwrite today's backup when it starts, but it does after the next hourly refresh.

## Known limits (v1)
One shared PIN (no per-person logins or change history), one site, no inventory/BOM, no Revit/BIM link, no email alerts. Cards are not drag-and-drop.
