# IT Handoff – Shop Board

Production tracker for the prefab shop: a read-only TV board (`/`) and a PIN-protected update page (`/admin`).
Node 22.13+ app, **no npm dependencies**, data in one SQLite file. Features and settings: `README.md`.

## 1. Deploy checklist

- [ ] Build from the `Dockerfile` (Node 22, runs as the unprivileged `node` user) or run `node server.js` on Node >= 22.13.
      **The image build has not been tested by the developer** (no Docker daemon was available); please build it and run the acceptance tests in section 7.
- [ ] **Persistent disk** mounted at `DATA_DIR` (Docker default `/data`), **writable by uid 1000** (`chown 1000:1000` for bind mounts / cloud disks). Holds `shop.db`, `backups/` and `files/` (uploaded build sheets and other job files). If it is not writable the app exits with a clear message in the log.
- [ ] Environment variables:
  - `ADMIN_PIN` (required when `NODE_ENV=production`, which the Dockerfile sets: the container exits immediately if it is missing, `1234` or shorter than 6 characters; outside production the default `1234` is accepted for local trials only)
  - `BOARD_NAME`, `BOARD_KEY` (recommended if internet-reachable), `TZ`
  - `ALLOW_CLEAR=0` (optional, recommended once the shop is live): switches off Settings → **Clear all data** (it is on by default so managers can test with an empty board; see section 4)
  - `ANTHROPIC_API_KEY` (optional: lets the PM have a material list read from a build sheet PDF; needs outbound HTTPS to `api.anthropic.com`; the PDF leaves the building to be read, so get approval first. Leave unset to switch the feature off)
  - `TRUST_PROXY=1` **if (and only if) a reverse proxy sits in front** (see section 3)
  - `RESET_ADMIN_PIN=1` only for recovery (see section 4)
  - `NODE_ENV=production` (set in the Dockerfile), `PORT`, `DATA_DIR`
- [ ] **TLS in front of the app** (reverse proxy / load balancer). The app speaks plain HTTP; the PIN travels in a request header on every update.
- [ ] **Exactly one instance.** SQLite file; do not scale horizontally.
- [ ] Restart policy `always` / `unless-stopped` (**required**): the app deliberately exits with code 1 on startup failures (port in use, unwritable data folder, weak PIN in production) and on any unexpected internal error, so that it comes back in a clean state.
- [ ] Health check: `GET /healthz` returns `ok` (HTTP 200) when the database is readable, 503 otherwise. The Dockerfile has a HEALTHCHECK.
- [ ] Leave `SEED` unset in production (it only loads demo data into an empty database).

## 2. Proxy requirements

The TV gets instant updates over Server-Sent Events at `GET /api/stream` (long-lived response; the server sends a keep-alive every 25 s and the header `X-Accel-Buffering: no`).

- nginx: `proxy_buffering off; proxy_read_timeout 1h;` for that path (the header above already disables buffering for nginx).
- Pass `X-Forwarded-For` **appended** (not replaced by a client value) and set `TRUST_PROXY=1`. The app uses the **last** entry, which is the address your proxy saw. Example nginx location:
  ```nginx
  location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;          # required for /api/stream (instant TV updates)
    proxy_read_timeout 1h;
    client_max_body_size 26m;     # build-sheet uploads are up to 25 MB; nginx's default of 1 MB would reject them
  }
  ```
  Whatever proxy or load balancer you use must allow request bodies of at least 26 MB, or build-sheet uploads fail with "413 Request Entity Too Large" before they reach the app (the app's own limit is 25 MB per file).
  If several proxies sit in front, make the outermost one set `X-Forwarded-For $remote_addr` and keep `TRUST_PROXY=1` only if the last hop is the one you trust.
- If SSE is blocked or buffered, the board still works: it polls every 30 s and its status pill turns amber and reads **"Updates delayed"** ("Reconnecting" means the server itself is unreachable).
- Max 200 live connections in total, 40 per client IP (over that: HTTP 503).

## 3. Security

Built in:
- PIN checked in constant time; **5 wrong PINs from one client IP locks that IP out for 60 s** (HTTP 429). **Without `TRUST_PROXY=1` behind a proxy, every user appears to come from the proxy's IP, so one person's typos can lock out everyone.** With it set, the **last** `X-Forwarded-For` entry (the one your proxy appended) is used; client-supplied earlier entries are ignored. The lockout clears 60 s after it starts and the counter then starts from zero.
- The public board endpoint returns only what the TV displays (never `notes` or `jobsite`). `/api/orders`, the CSV export and all writes need the PIN.
- Strict input validation (types, lengths, ranges, dates, stages), 64 KB request limit, parameterized SQL, all page content inserted as text (no HTML injection), CSV export neutralizes spreadsheet formulas, security headers (CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`).
- Errors are logged to stdout/stderr with timestamps; clients only see generic messages.

Not built in (decide whether this matters for your environment):
- One shared PIN; no per-person accounts and no history of who changed what.
- A PIN changed in the app is stored only as a salted scrypt hash and every change is logged (`admin PIN changed from <ip>`). Anyone who knows the current PIN can change it; there are no separate roles.
- The PIN is kept in the browser's localStorage on each tablet after sign-in ("Tools → Sign out" removes it).
- `BOARD_KEY` travels in the TV's URL query string (it is a viewing key, not a strong secret), and the update page (PIN holders) can see it so its "Open TV view" link works. Without a `BOARD_KEY`, anyone who can reach `/` can read job numbers, assemblies, crews, due dates and hours.
- Recommended: restrict the site to the company network/VPN, or put it behind your SSO/proxy auth.

## 4. Backups and recovery

- **Uploaded files are NOT in these database backups.** Back up `DATA_DIR/files/` as well (disk snapshot or copy). Material checklists are in the database.
- Hourly refresh of `DATA_DIR/backups/shop-YYYY-MM-DD.db` (date in the server's `TZ`, so set `TZ`); newest 14 days kept; written to a temp file and renamed so a partial backup never replaces a good one.
- These sit on the same disk as the database. Also snapshot the volume or copy the folder off-box.
- Restore: stop the app, **first copy the current `shop.db` and the `backups/` folder aside**, copy the chosen backup over `DATA_DIR/shop.db` (remove `shop.db-wal` / `shop.db-shm` if present), start the app. The app does not overwrite today's backup at startup, but it does at the next hourly refresh, so keep your aside-copy until you are satisfied.
- **Clear all data** (Settings screen, PIN-gated, must type `CLEAR ALL`; `POST /api/clear`): deletes every job, material list and everything in `DATA_DIR/files/`, keeps settings and the PIN (and the employee list unless its box is ticked). It first saves a database copy as `DATA_DIR/backups/before-clear-<timestamp>.db`. **These copies are never pruned automatically** (delete them by hand when no longer needed; they contain the old jobs), and **uploaded files are deleted for good**, so snapshot `files/` first if they might be needed. Set `ALLOW_CLEAR=0` to remove the button and make the endpoint answer 403. To undo a clear, restore that `.db` as described below.
- CSV export: "Tools → Download CSV" on `/admin`.
- **Settings screen data** (board name, stage names, in-production stages, timings, the employee list, the calendar's jobs-per-person limit, and the salted hash of a PIN changed in the app) lives in the same database, so it is in every backup and restore. Once saved, these override `BOARD_NAME`, `STAGES` and `ADMIN_PIN`; those variables only supply starting values.
- **Forgotten PIN:** start the app once with `RESET_ADMIN_PIN=1` (log shows a WARN). That deletes the PIN saved in the app so `ADMIN_PIN` applies again. Remove the variable and restart. `ADMIN_PIN` must still be a strong value in production.
- Upgrades: the app adds any new database columns automatically at startup and repairs older rows (NULL values, historic shipped jobs). Take a backup before upgrading anyway.
- Stage names from the earlier 8-stage version are converted automatically (old names map to the new ones); a saved stage list with a different length is discarded with a log warning.
- `STAGES` changes: renaming or removing stages on a database that already holds jobs leaves those jobs in an "⚠ Unknown stage" column on the TV (and a warning in the log) until someone moves them. Decide the stage list before go-live.

## 5. Operations

- Logs: stdout/stderr (`docker logs`). Look for `ERROR` and `WARN wrong PIN from <ip>`.
- Shutdown: handles SIGTERM, closes connections (including open live streams) and the database, exits 0 within about a second.
- Request errors are logged and answered with HTTP 500. An unexpected internal error or a startup failure logs the reason and exits with code 1 (the restart policy brings the app back); a crash loop would show in the container restart count.

## 6. TV setup

Mini PC on HDMI; Chrome/Edge in full screen (F11) / kiosk on `https://HOST/?key=...`. Disable sleep, screen saver and OS update restarts during shift hours. The page reconnects after network loss, shows a red banner after 90 s without data, and reloads itself every 6 hours (only when the server answers, so it never strands the TV on an error page).

## 7. Acceptance tests to run after deploy

1. `/healthz` returns `ok`; `/admin` rejects a wrong PIN and accepts the right one; 5 wrong PINs from one machine are locked out for a minute.
2. Create a work order on a tablet; it appears on the TV within ~2 s without refreshing.
3. Advance it through every stage to Shipped to Site; it moves columns, then leaves the TV at once and appears under the Catalog tab (search finds it). A job cannot leave Request without a delivery date. A job ticked "Requires NETA testing" stops in NETA Testing until "NETA testing complete" is ticked (the NETA column appears on the TV only while such a job exists); a job without the box skips it. The Job # box on /admin filters the list.
4. Put it on hold: purple, counted under "On hold". Give it a past due date: red, "OVERDUE", counted under "Overdue".
5. `curl https://HOST/api/board` (with `?key=` if set) shows no `notes` field.
6. Restart the container; data is still there (persistent disk). `docker stop` returns promptly (clean SIGTERM).
7. Unplug the TV's network for a minute and reconnect: it recovers on its own (red banner after 90 s offline).
8. A backup file exists in `DATA_DIR/backups`.
9. Print a label from `/admin` ("Label"), scan it with a tablet: it opens that work order.
10. Open Tools → Settings on a tablet: rename a stage and change the board name; the TV updates within seconds and jobs stay in the renamed column. Change the PIN; a second tablet is asked to sign in again, and the new PIN still works after a container restart.
11. Upload a PDF to a job, add materials, tick one as received: the TV card shows "Material 1/N". Restart the container: files and checklist are still there. If `ANTHROPIC_API_KEY` is set, "Read the material list from the build sheet" returns a suggested list that is only saved after the PM clicks Add.
12. Run `npm test` from a checkout (Node 22.13+): all tests should pass.

## 8. Known limits (v1)

Single shared PIN, single site, no inventory, no Revit/BIM integration (the material list is a checklist per job, and the automatic reader can miss or misread items: the PM must check it), no virus scanning of uploaded files (they are only ever downloaded, never opened by the server), no email/SMS alerts, no change history. Tested with 35 automated tests (`npm test`) plus scripted browser walkthroughs of the TV board and update page (including 60+ jobs on screen, offline/recovery, label printing and scanning); no formal load testing and the Docker image itself has not been built by the developer.
