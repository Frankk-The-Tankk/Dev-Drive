# IT Handoff – Shop Board

Production tracker for the prefab shop: a read-only TV board (`/`) and a PIN-protected update page (`/admin`).
Node 22.13+ app, **no npm dependencies**, data in one SQLite file. See `README.md` for features and settings.

## 1. Deploy checklist

- [ ] Build from the `Dockerfile` (Node 22) or run `npm start` on Node >= 22.13.
- [ ] **Persistent disk** mounted at `DATA_DIR` (Docker default `/data`). Holds `shop.db` and `backups/`. Without it, data is lost on redeploy.
- [ ] Environment variables:
  - `ADMIN_PIN` (required; the app exits at startup in production if it is `1234`)
  - `BOARD_NAME` (title on the TV)
  - `BOARD_KEY` (optional; TV URL becomes `/?key=...`)
  - `NODE_ENV=production`, `PORT`, `DATA_DIR`
- [ ] **TLS in front of the app** (reverse proxy / load balancer). The app speaks plain HTTP, and the PIN travels in a request header on every update.
- [ ] **Exactly one instance.** SQLite file; do not scale horizontally.
- [ ] Health check: `GET /healthz` returns `ok`.
- [ ] Do NOT seed demo data in production (leave `SEED` unset).

## 2. Proxy requirements

The TV gets instant updates over Server-Sent Events at `GET /api/stream` (long-lived response).

- Disable response buffering for `/api/stream` (nginx: `proxy_buffering off;`, `proxy_read_timeout 1h;`; or send `X-Accel-Buffering: no`).
- Allow idle connections of at least a minute (the server pings every 25 s).
- If SSE is blocked, the board still works: it polls every 30 s and shows "Reconnecting" while the stream is down.

## 3. Security notes (read before exposing to the internet)

- One shared PIN; there are no per-user accounts and no audit log of who changed what.
- Wrong PIN attempts are not rate-limited by the app. Restrict `/admin` and `/api/*` to the company network or VPN, or add rate limiting at the proxy.
- `/` and `/api/board` are readable by anyone who has the URL unless `BOARD_KEY` is set. They expose job numbers, assemblies, crews and notes-free fields (not the `notes` field).
- The PIN is stored in the browser (localStorage) on each tablet after first sign-in. Use "Sign out" on shared devices.
- No third-party dependencies, so there is no npm supply chain to audit; the only runtime is Node itself.

## 4. Backups and recovery

- Nightly (checked every 6 h) consistent copy to `DATA_DIR/backups/shop-YYYY-MM-DD.db`; newest 14 kept.
- These are on the same disk as the database. Also snapshot the volume or copy the folder off-box.
- Restore: stop the app, replace `DATA_DIR/shop.db` with a backup file, start the app.
- CSV export: `GET /api/export.csv` with header `x-admin-pin: <PIN>`.

## 5. TV setup

Mini PC on HDMI; Chrome/Edge in full screen (F11) / kiosk on `https://HOST/?key=...`. Disable sleep, screen saver and OS update restarts during shift hours. The page reconnects after network loss and reloads itself every 6 hours. `?cards=8` shows more cards per column.

## 6. Acceptance tests to run after deploy

1. `/healthz` returns `ok`; `/admin` rejects a wrong PIN and accepts the right one.
2. Create a work order on a tablet; it appears on the TV within ~2 s without refreshing.
3. Advance it through every stage to Shipped; it moves columns, shows in Shipped for 24 h, then drops off.
4. Put it on hold; it turns purple and counts under "On hold".
5. Set a due date in the past; it turns red and counts under "Behind".
6. Restart the container; data is still there (proves the persistent disk).
7. Unplug the TV's network for a minute and reconnect; the board recovers on its own.
8. Confirm a backup file exists in `DATA_DIR/backups`.

## 7. Known limits (v1)

Single shared PIN, single site, no inventory/BOM, no Revit/BIM integration, no email/SMS alerts, no automated test suite. Cards beyond `cards` per column are summarized as "+N more".
