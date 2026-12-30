# Security notes

[Back to README](../README.md)

## Security notes

Built in:
- New secrets on every install; the Supabase demo keys and example passwords are refused.
- The database port is published on `127.0.0.1` only. The connection pooler is off.
- Signup needs a 6-digit email code (valid 10 minutes). Without mail, signup is closed. Only the admin account, created by the installer, skips the code. The email address of an account can never be changed.
- Forgot password never tells whether an account exists. Account and role lookups are not open to the public.
- Contact form and demo request mails go only to `CONTACT_TO`. They are rebuilt on the server from the text only: HTML removed, links broken (`hxxps://example[.]com`), fixed subject, "sender is NOT verified" notice. Bots that fill a hidden field are dropped. Rate limited.
- "Mail Me" sends only the advisory ID; the server builds the mail from the database and sends it to the tech stack mail list. Nobody can set the recipients, subject or content of a mail.
- Links in website form records are broken when they are saved, so they are not clickable when viewed.
- Match results are written only by the CVE engine; users can read them, not change them.
- Alert mails link only to the official NVD and CERT-In pages.
- The web app page is never cached; build files are cached and a missing file returns 404.
- Supabase Studio is stopped unless you choose to keep it running.

### Who can see Assets and Clients

Assets and Clients list the PCs, software and client names of the whole installation. Only admins can see and change them. Tech Stack, Advisories and alert mails stay separate for each account.

If everyone with an account on your server is on the same team, you can open the section to all of them. **Do not do this when several companies have accounts:** they would see each other's PCs. Run in the database:

```sql
INSERT INTO public.vulnerix_config (k, v) VALUES ('assets_open_to', 'all')
ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v, updated_at = now();
```

To close it again: `DELETE FROM public.vulnerix_config WHERE k = 'assets_open_to';`

### Login by emailed code (optional)

With this setting every login needs the password and a 6-digit code sent by email (valid 10 minutes). It is off by default.

1. Set up mail first (`configure_mail.py`). Without mail nobody can log in.
2. In the Supabase `.env` set `LOGIN_EMAIL_CODE=true`, then run the installer again. It rebuilds the web app and passes the setting to the functions.
3. Block the password-only login at your reverse proxy. **Without this step anyone who has a password can skip the code.** Example for nginx, when the API is on the same host name:

```nginx
# outside the server block
# (use it exactly like this: it allows only the web app's own session refresh)
map "$args $content_type" $vx_token_ok {
    default 0;
    "~^grant_type=refresh_token application/json(;|$)" 1;
}

# inside the server block, before the general /auth/v1/ location
location ~ ^/auth/v1/(otp|magiclink)$ { return 403; }
location ~ ^/auth/v1/token$ {
    if ($vx_token_ok = 0) { return 403; }
    proxy_pass http://127.0.0.1:8000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

If your API is under a path such as `/supabase-api`, add that path to both locations and strip it before `proxy_pass`. Also close the API port (8000) to the network: a direct call to it would skip the proxy. `check_install.py` tests the public address and fails if password-only login is still open.

If the mail service is down, an admin can log in with the password alone, at most twice a day (IST). Each time is recorded in System Logs. Other users have to wait until mail works again.

### Sign-in alerts

After every sign-in the account owner gets an email with the date and time (IST), device, browser, approximate location and IP address. It is on as soon as mail is set up. To turn it off, set `LOGIN_ALERTS=false` in the Supabase `.env` and run the installer again.

- The database records each sign-in itself, so signing in directly through the API is reported too. The mail normally goes out within seconds, at the latest with the next scheduler run (5 minutes). If sending fails it is tried again for one day.
- The location is looked up on your own server. Once a month the scheduler downloads the public [DB-IP](https://db-ip.com) City Lite file (`download.db-ip.com`, about 100 MB); no IP address is ever sent out. Without that download the mail shows the IP address and "Location: Not available". Set `IP_LOCATION_DOWNLOAD="false"` in the Vulnerix `.env` to stop it.
- An IP location is an estimate. Mobile networks and VPNs often show another city.
- Sign-in records (IP address, browser, time) are kept for 90 days, in a table only the server can read.
- **Behind a reverse proxy**, pass the real visitor address and nothing the visitor sent: `proxy_set_header X-Forwarded-For $remote_addr;` on the API locations. With `$proxy_add_x_forwarded_for` a visitor can put a false address into the mail. Behind Cloudflare, first set nginx's `set_real_ip_from` to the Cloudflare ranges and `real_ip_header CF-Connecting-IP;`, so that `$remote_addr` is the visitor and not Cloudflare.

For internet-facing servers:
- Put the web app and API behind HTTPS (reverse proxy) and pass only the API paths the app uses (`/auth/v1/`, `/rest/v1/`, `/functions/v1/`, `/storage/v1/`, `/realtime/v1/`); block `/pg/`, `/auth/v1/admin` and everything else.
- Open only 80/443 in the firewall. Note that Docker-published ports bypass `ufw`; use the `DOCKER-USER` chain to close 8000, 8443 and 8080 to the internet.
- SSH with keys only (no password login), and fail2ban.
- Microsoft 365: limit the app registration to the sender mailbox with an Exchange Application Access Policy.
