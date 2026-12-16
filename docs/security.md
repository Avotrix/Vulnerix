# Security notes

[Back to README](../README.md)

## Security notes

Built in:
- New secrets on every install; the Supabase demo keys and example passwords are refused.
- The database port is published on `127.0.0.1` only. The connection pooler is off.
- Signup needs a 6-digit email code (valid 10 minutes). Without mail, signup is closed. Only the admin account, created by the installer, skips the code. The email address of an account can never be changed.
- Forgot password never tells whether an account exists. Account and role lookups are not open to the public.
- Contact form and demo request mails go only to `CONTACT_TO`. They are rebuilt on the server as plain text: HTML removed, links broken (`hxxps://example[.]com`), fixed subject, "sender is NOT verified" notice. Bots that fill a hidden field are dropped. Rate limited.
- "Mail Me" sends only the advisory ID; the server builds the mail from the database and sends it to the tech stack mail list. Nobody can set the recipients, subject or content of a mail.
- Links in website form records are broken when they are saved, so they are not clickable when viewed.
- Match results are written only by the CVE engine; users can read them, not change them.
- Alert mails link only to the official NVD and CERT-In pages.
- The web app page is never cached; build files are cached and a missing file returns 404.
- Supabase Studio is stopped unless you choose to keep it running.

For internet-facing servers:
- Put the web app and API behind HTTPS (reverse proxy) and pass only the API paths the app uses (`/auth/v1/`, `/rest/v1/`, `/functions/v1/`, `/storage/v1/`, `/realtime/v1/`); block `/pg/`, `/auth/v1/admin` and everything else.
- Open only 80/443 in the firewall. Note that Docker-published ports bypass `ufw`; use the `DOCKER-USER` chain to close 8000, 8443 and 8080 to the internet.
- SSH with keys only (no password login), and fail2ban.
- Microsoft 365: limit the app registration to the sender mailbox with an Exchange Application Access Policy.
