# Shop Board – prefab production tracker

A live production board for the warehouse TV, plus a tablet/PC page for the crew to update jobs.

* **TV board:** `https://YOUR-URL/`  (read-only, updates within a second or two)
* **Update page:** `https://YOUR-URL/admin`  (PIN protected, works on phones, tablets and PCs)

Stages: Fab Request → Procurement → Material Staging → Cutting & Prep → Fabrication → QC → Packaging & Staging → Shipped.

## What the TV shows
Each card: job number, work order, assembly, progress bar with qty complete and percent, labor hours (actual / budget, red when over), crew, due date, RUSH flag, and the "Next step" text. Header counters: Active, In production, Ready to ship, Overdue, On hold.

Card colors: **green** on schedule · **blue** in production (Cutting & Prep, Fabrication) · **amber** due within 2 days · **red** overdue · **purple** on hold / awaiting material (an overdue held job also carries an OVERDUE tag and counts under Overdue).

If a column has more jobs than fit, the column pages automatically every 10 s ("page 2/3 · 14 jobs"). Jobs are ordered RUSH first, then by due date. Shipped jobs stay in the Shipped column for 24 hours, then leave the TV (they stay in the database and the CSV export).
If the TV loses the server for 90 s it shows a red "may be out of date" banner.

## What the crew can do (`/admin`)
Advance / go back a stage, put on hold, edit any field, create and delete work orders, search, show shipped jobs, download a CSV, and **print 4×3 in QR labels** (one job, or all active jobs). Scanning a label opens that job on the tablet (`/admin?wo=FAB-0024`). The page refreshes itself every few seconds, and edits only send the fields you changed, so two people editing the same job don't overwrite each other's other fields.

## Settings (environment variables)

| Variable | What it does |
|---|---|
| `ADMIN_PIN` | **Required in production**, at least 6 characters, not `1234`. PIN for the update page. |
| `BOARD_KEY` | Optional. If set, the TV address must end in `/?key=THE_KEY`. Recommended if the server is reachable from the internet. |
| `BOARD_NAME` | Title on the TV, e.g. your company name. |
| `STAGES` | Optional comma-separated stage list (last one = shipped). The TV's blue "in production" color is tied to the stage names `Cutting & Prep` and `Fabrication`. |
| `DATA_DIR` | Where the database lives. **Must be a persistent disk**, writable by the app user. |
| `TRUST_PROXY` | Set to `1` when running behind a reverse proxy/load balancer so the PIN lockout and connection limits use each user's real IP (from `X-Forwarded-For`). Never set it when the app is directly reachable by users. |
| `TZ` | Time zone for backup file dates, e.g. `America/New_York`. |
| `PORT` | Defaults to 3000 (8080 in Docker). |

Brand color: change `--accent` at the top of `public/board.html`.

## Run locally
```bash
npm run dev      # demo data on http://localhost:3000 , PIN 1234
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
* Every hour the server refreshes today's copy of the database in `DATA_DIR/backups/shop-YYYY-MM-DD.db`; the newest 14 days are kept. These are on the same disk as the database, so also snapshot the disk or copy them off the machine.
* CSV export: "Tools → Download CSV" on the update page (or `GET /api/export.csv` with header `x-admin-pin`).
* Restore: stop the app, replace `DATA_DIR/shop.db` with a backup file (delete any `shop.db-wal`/`shop.db-shm` next to it), start the app.

## Known limits (v1)
One shared PIN (no per-person logins or change history), one site, no inventory/BOM, no Revit/BIM link, no email alerts. Cards are not drag-and-drop.
