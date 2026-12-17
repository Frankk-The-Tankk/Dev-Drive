# Shop Board – prefab production tracker

A live production board for the warehouse TV, plus a tablet/PC page for the crew to update jobs.

* **TV board:** `https://YOUR-URL/`  (read-only, updates instantly)
* **Update page:** `https://YOUR-URL/admin`  (PIN protected, works on phones/tablets)

Stages: Fab Request → Procurement → Material Staging → Cutting & Prep → Fabrication → QC → Packaging & Staging → Shipped.
Each job card shows job #, work order, assembly, qty complete, due date, crew, next step, RUSH flag.
Card colors: green on schedule, amber due within 2 days, red overdue, purple on hold / awaiting material.
Shipped jobs stay on the board for 24 hours, then drop off (they remain in the database).

## Settings (environment variables)

| Variable | What it does |
|---|---|
| `ADMIN_PIN` | **Required in production.** PIN for the update page. |
| `BOARD_KEY` | Optional. If set, the TV URL must be `/?key=THE_KEY`. |
| `BOARD_NAME` | Title on the TV, e.g. your company name. |
| `STAGES` | Optional comma-separated stage list (last one = shipped). |
| `DATA_DIR` | Where the database lives. **Must be a persistent disk.** |
| `PORT` | Defaults to 3000 (8080 in Docker). |

Brand color: change `--accent` at the top of `public/board.html`.

## Run locally
```bash
SEED=1 npm run dev     # demo data on http://localhost:3000, PIN 1234
```
Needs Node 22.13+. There are no npm packages to install.

## Deploy (any host that runs Docker)
1. Create a web service from this repo (Render, Fly.io, Railway, etc.), using the Dockerfile.
2. Attach a **persistent disk/volume mounted at `/data`**. Without it, data is lost on every redeploy.
3. Set `ADMIN_PIN` (and optionally `BOARD_KEY`, `BOARD_NAME`). The app refuses to start in production with the default PIN.
4. Open `/healthz` to confirm it is up. Run **one** instance only (SQLite).

## TV setup
Mini PC on HDMI, Chrome/Edge full screen (F11) on `https://YOUR-URL/?key=...`. Turn off sleep and screen saver.
The board reconnects by itself after Wi-Fi drops and reloads every 6 hours.
`?cards=8` changes how many cards show per column.

## QR codes
Print a QR for each work order pointing to `https://YOUR-URL/admin?wo=FAB-0024`. Scanning opens that order for update (after the PIN is entered once on that device).

## Backups & export
* A copy of the database is saved nightly to `DATA_DIR/backups` (newest 14 kept). **This is on the same disk**, so also take disk snapshots or download the CSV regularly.
* CSV export: `GET /api/export.csv` with header `x-admin-pin`.

## Known limits (v1)
One shared PIN (no per-user logins or audit trail), one site, no inventory/BOM, no Revit/BIM link, no email alerts.
