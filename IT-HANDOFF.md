# IT Handoff – Shop Board

Production tracker for the prefab shop: a read-only TV board (`/`) and a PIN-protected update page (`/admin`).
Node 22.13+ app, **no npm dependencies**, data in one SQLite file. Features and settings: `README.md`.

## 1. Deploy checklist

- [ ] Build from the `Dockerfile` (Node 22, runs as the unprivileged `node` user) or run `node server.js` on Node >= 22.13.
      **The image build has not been tested by the developer** (no Docker daemon was available); please build it and run the acceptance tests in section 7.
- [ ] **Persistent disk** mounted at `DATA_DIR` (Docker default `/data`), **writable by uid 1000** (`chown 1000:1000` for bind mounts / cloud disks). Holds `shop.db` and `backups/`. If it is not writable the app exits with a clear message in the log.
- [ ] Environment variables:
  - `ADMIN_PIN` (required; the app refuses to start in production if it is `1234` or shorter than 6 characters)
  - `BOARD_NAME`, `BOARD_KEY` (recommended if internet-reachable), `TZ`
  - `TRUST_PROXY=1` **if (and only if) a reverse proxy sits in front** (see section 3)
  - `NODE_ENV=production` (set in the Dockerfile), `PORT`, `DATA_DIR`
- [ ] **TLS in front of the app** (reverse proxy / load balancer). The app speaks plain HTTP; the PIN travels in a request header on every update.
- [ ] **Exactly one instance.** SQLite file; do not scale horizontally.
- [ ] Restart policy `always` / `unless-stopped`, so the app comes back after a host reboot.
- [ ] Health check: `GET /healthz` returns `ok` (HTTP 200) when the database is readable, 503 otherwise. The Dockerfile has a HEALTHCHECK.
- [ ] Leave `SEED` unset in production (it only loads demo data into an empty database).

## 2. Proxy requirements

The TV gets instant updates over Server-Sent Events at `GET /api/stream` (long-lived response; the server sends a keep-alive every 25 s and the header `X-Accel-Buffering: no`).

- nginx: `proxy_buffering off; proxy_read_timeout 1h;` for that path (the header above already disables buffering for nginx).
- Pass `X-Forwarded-For` and set `TRUST_PROXY=1`.
- If SSE is blocked, the board still works: it polls every 30 s and shows "Reconnecting".
- Max 200 live connections in total, 40 per client IP (over that: HTTP 503).

## 3. Security

Built in:
- PIN checked in constant time; **5 wrong PINs from one client IP locks that IP out for 60 s** (HTTP 429). **Without `TRUST_PROXY=1` behind a proxy, every user appears to come from the proxy's IP, so one person's typos can lock out everyone.** With it set, the first `X-Forwarded-For` entry is trusted, so the proxy must overwrite that header rather than append to a client-supplied one.
- The public board endpoint returns only what the TV displays (never `notes` or `jobsite`). `/api/orders`, the CSV export and all writes need the PIN.
- Strict input validation (types, lengths, ranges, dates, stages), 64 KB request limit, parameterized SQL, all page content inserted as text (no HTML injection), CSV export neutralizes spreadsheet formulas, security headers (CSP, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy: no-referrer`).
- Errors are logged to stdout/stderr with timestamps; clients only see generic messages.

Not built in (decide whether this matters for your environment):
- One shared PIN; no per-person accounts and no history of who changed what.
- The PIN is kept in the browser's localStorage on each tablet after sign-in ("Tools → Sign out" removes it).
- `BOARD_KEY` travels in the TV's URL query string (it is a viewing key, not a strong secret). Without a `BOARD_KEY`, anyone who can reach `/` can read job numbers, assemblies, crews, due dates and hours.
- Recommended: restrict the site to the company network/VPN, or put it behind your SSO/proxy auth.

## 4. Backups and recovery

- Hourly refresh of `DATA_DIR/backups/shop-YYYY-MM-DD.db` (date in the server's `TZ`, so set `TZ`); newest 14 days kept; written to a temp file and renamed so a partial backup never replaces a good one.
- These sit on the same disk as the database. Also snapshot the volume or copy the folder off-box.
- Restore: stop the app, copy a backup over `DATA_DIR/shop.db` (remove `shop.db-wal` / `shop.db-shm` if present), start the app.
- CSV export: "Tools → Download CSV" on `/admin`.
- Upgrades: the app adds any new database columns automatically at startup (an older `shop.db` keeps working). Take a backup before upgrading anyway.

## 5. Operations

- Logs: stdout/stderr (`docker logs`). Look for `ERROR` and `WARN wrong PIN from <ip>`.
- Shutdown: handles SIGTERM, closes connections and the database, exits 0.
- Unhandled errors are logged and the process keeps running; a crash loop would show in the container restart count.

## 6. TV setup

Mini PC on HDMI; Chrome/Edge in full screen (F11) / kiosk on `https://HOST/?key=...`. Disable sleep, screen saver and OS update restarts during shift hours. The page reconnects after network loss, shows a red banner after 90 s without data, and reloads itself every 6 hours (only when the server answers, so it never strands the TV on an error page).

## 7. Acceptance tests to run after deploy

1. `/healthz` returns `ok`; `/admin` rejects a wrong PIN and accepts the right one; 5 wrong PINs from one machine are locked out for a minute.
2. Create a work order on a tablet; it appears on the TV within ~2 s without refreshing.
3. Advance it through every stage to Shipped; it moves columns, stays in Shipped for 24 h, then drops off the TV.
4. Put it on hold: purple, counted under "On hold". Give it a past due date: red, "OVERDUE", counted under "Overdue".
5. `curl https://HOST/api/board` (with `?key=` if set) shows no `notes` field.
6. Restart the container; data is still there (persistent disk). `docker stop` returns promptly (clean SIGTERM).
7. Unplug the TV's network for a minute and reconnect: it recovers on its own (red banner after 90 s offline).
8. A backup file exists in `DATA_DIR/backups`.
9. Print a label from `/admin` ("Label"), scan it with a tablet: it opens that work order.
10. Run `npm test` from a checkout (Node 22.13+): all tests should pass.

## 8. Known limits (v1)

Single shared PIN, single site, no inventory/BOM, no Revit/BIM integration, no email/SMS alerts, no change history. Tested with a dozen automated API tests plus manual browser walkthroughs; no load testing beyond roughly 100 simultaneous jobs on screen.
