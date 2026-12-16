# Troubleshooting

[Back to README](../README.md)

## Troubleshooting

| Problem | Fix |
|---|---|
| "port ... already used" | another program uses it; stop it or pass `--web-port` / `--api-port` |
| First start: "supabase-db is unhealthy" | normal on the very first start; the installer waits and starts again |
| Login / signup hangs | on hosts with a company DNS search domain; the bundled compose override sets `dns_search: .` on Kong. Restart: `docker compose up -d kong` in the Supabase folder |
| No mail arrives | run `configure_mail.py` again; check spam; `docker logs supabase-edge-functions` |
| Advisories empty | first download still running (`logs/initial_load.log`), or the tech stack names do not match NVD spelling |
| Windows: "Cannot connect to PostgreSQL ... port 5433 refused" | The installer checks this itself and, if `127.0.0.1` is not reachable, publishes the database port on all interfaces (keep Windows Firewall on). If it still stops: make sure Docker Desktop is running, run `docker port supabase-db`, and check `netsh interface ipv4 show excludedportrange protocol=tcp` for port 5433 |
| Admin panel not visible | log in with `ADMIN_EMAIL`; if needed run `setup_db.py --admin-only` |
| Signup says "New accounts are not open yet" | mail is not set up; run `configure_mail.py` |
| Verification code expired | on the code page click "Send a new code" (codes are valid 10 minutes) |
| API returns HTTP 502 after restarting Supabase services | restart Kong: `docker restart supabase-kong` |
| Edge function errors on a small machine | give Docker at least 4 GB RAM |
