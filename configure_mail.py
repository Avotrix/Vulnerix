#!/usr/bin/env python3
"""Set up (or change, or turn off) Vulnerix mail. Linux and Windows.

  Linux:   sudo python3 configure_mail.py
  Windows: python configure_mail.py      (PowerShell)

Asks a few questions, writes the values into supabase/docker/.env, restarts the
two mail services (auth, functions) and sends a test mail to CONTACT_TO.
Used for: password reset, signup confirmation, sign-in alerts, vulnerability alerts, digests,
contact form and demo requests.
"""
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "tools"))
import vxlib as vx  # noqa: E402

CHOICES = """
  Which mail service?
  1) Gmail
  2) Microsoft 365 - Graph API   (recommended for Microsoft 365, no mailbox password)
  3) Microsoft 365 / Outlook - SMTP
  4) Other SMTP server
  5) No mail (turn mail off)
"""

GUIDE = {
    "1": """
  Gmail - what you need first:
    - a Gmail / Google Workspace account (the sender)
    - 2-Step Verification ON: https://myaccount.google.com/security
    - an App Password (16 characters): https://myaccount.google.com/apppasswords
      (your normal Gmail password does NOT work)
    - limit: about 500 mails per day
""",
    "2": """
  Microsoft 365 with Graph API - what you need first (Azure / Entra admin):
    - a licensed mailbox that sends the mails (e.g. support@yourcompany.com)
    - portal.azure.com > App registrations > New registration
    - API permissions > Add > Microsoft Graph > Application permissions > Mail.Send
      then "Grant admin consent"
    - Certificates & secrets > New client secret (copy the VALUE, not the ID)
    - note: Directory (tenant) ID and Application (client) ID from the app's Overview page
""",
    "3": """
  Microsoft 365 / Outlook SMTP - what you need first:
    - Microsoft 365 admin center > Users > the mailbox > Mail > Manage email apps:
      tick "Authenticated SMTP"
    - Security defaults / MFA can block SMTP sign-in; if so use option 2 (Graph)
    - server smtp.office365.com, port 587
""",
    "4": """
  Other SMTP server - what you need first:
    - host name, port (587 STARTTLS or 465 SSL), username and password from your mail provider
""",
}

EMAIL_RE = re.compile(r"^[^\s@,;<>]+@[^\s@,;<>]+\.[A-Za-z]{2,}$")
GUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
OFF = {"SMTP_HOST": "supabase-mail", "SMTP_PORT": "2500", "SMTP_USER": "fake_mail_user", "SMTP_PASS": "fake_mail_password",
       "SMTP_ADMIN_EMAIL": "admin@example.com", "SMTP_FROM_EMAIL": "", "CONTACT_TO": "",
       "MS_TENANT_ID": "", "MS_CLIENT_ID": "", "MS_CLIENT_SECRET": "", "ENABLE_EMAIL_AUTOCONFIRM": "false",
       "DISABLE_SIGNUP": "true", "GOTRUE_HOOK_SEND_EMAIL_ENABLED": "false"}


def ask_valid(question, default="", check=None, why=""):
    while True:
        v = vx.ask(question, default, required=True)
        if check is None or check(v):
            return v
        vx.warn(why)


def test_smtp(host, port, user, password):
    import smtplib, socket, ssl
    ctx = ssl.create_default_context()
    h = host.lower()
    try:
        if int(port) == 465:
            srv = smtplib.SMTP_SSL(host, int(port), timeout=20, context=ctx)
        else:
            srv = smtplib.SMTP(host, int(port), timeout=20)
            srv.ehlo(); srv.starttls(context=ctx); srv.ehlo()
        srv.login(user, password)
        srv.quit()
        return True, ""
    except smtplib.SMTPAuthenticationError as e:
        if "gmail" in h or "google" in h:
            return False, ("Gmail refused the login. Gmail needs a 16-character App Password, not your normal password, "
                           "and 2-Step Verification must be on: https://myaccount.google.com/apppasswords")
        if "office365" in h or "outlook" in h:
            return False, ("Microsoft refused the login. Wrong password, or Authenticated SMTP is off for this mailbox, "
                           "or MFA / security defaults block it. Use option 2 (Graph API) instead.")
        return False, f"The mail server refused the username or password (code {e.smtp_code})."
    except (smtplib.SMTPNotSupportedError, smtplib.SMTPHeloError) as e:
        return False, f"The server does not support this login method ({e}). Try the other port: 587 (STARTTLS) or 465 (SSL)."
    except socket.gaierror:
        return False, f"The server name '{host}' was not found. Check the spelling, or your DNS / internet."
    except ssl.SSLError as e:
        return False, f"TLS error ({e.reason or e}). Port 465 uses SSL, port 587 uses STARTTLS: check the port matches."
    except smtplib.SMTPServerDisconnected:
        return False, (f"{host}:{port} closed the connection before login. Outgoing mail ports are often blocked by the network, "
                       "antivirus or ISP: try the other port (587 or 465) or another network.")
    except (ConnectionRefusedError, TimeoutError, socket.timeout, OSError) as e:
        return False, f"Cannot connect to {host}:{port} ({e}). Wrong port, or a firewall blocks outgoing mail."
    except Exception as e:
        return False, f"Mail check failed: {e}"


GRAPH_REASONS = {
    "AADSTS90002": "Tenant ID not found. Copy the Directory (tenant) ID from the app's Overview page in Azure.",
    "AADSTS700016": "Client ID not found in this tenant. Copy the Application (client) ID from the app's Overview page.",
    "AADSTS7000215": "Wrong client secret. Use the secret VALUE (the long text shown once when it was created), not the secret ID.",
    "AADSTS7000222": "This client secret has expired. Create a new one under Certificates & secrets.",
    "AADSTS900023": "The tenant ID is not valid. Copy the Directory (tenant) ID again.",
    "AADSTS53003": "Blocked by a Conditional Access policy in this Microsoft 365 tenant. Ask the tenant admin to allow this app registration.",
}


def test_graph(tenant, client, secret):
    import urllib.parse, urllib.request, urllib.error, json, re as _re
    body = urllib.parse.urlencode({"client_id": client, "client_secret": secret, "grant_type": "client_credentials",
                                   "scope": "https://graph.microsoft.com/.default"}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(f"https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token", data=body), timeout=20) as r:
            return (r.status == 200), ""
    except urllib.error.HTTPError as e:
        try:
            err = json.loads(e.read().decode()).get("error_description", "")
        except Exception:
            err = ""
        m = _re.search(r"AADSTS\d+", err)
        if m and m.group(0) in GRAPH_REASONS:
            return False, GRAPH_REASONS[m.group(0)]
        first = err.split("\r\n")[0].split(" Trace ID:")[0]
        return False, (first[:220] or f"Microsoft answered HTTP {e.code}")
    except Exception as e:
        return False, f"Cannot reach Microsoft login ({e}). Check the internet connection, DNS, VPN or proxy."


def collect():
    while True:
        print(CHOICES)
        c = vx.ask("Choose 1-5", "5")
        if c in ("1", "2", "3", "4", "5"):
            break
        vx.warn("enter 1, 2, 3, 4 or 5")
    if c == "5":
        return dict(OFF), False
    print(GUIDE[c])
    is_mail = lambda v: bool(EMAIL_RE.match(v))
    sender = ask_valid("Sender email address (mails come from this address)", check=is_mail, why="not a valid email address")
    contact = ask_valid("Where should contact-form / demo-request mails go", sender, is_mail, "not a valid email address")
    name = vx.ask("Sender name shown in mails", "Vulnerix by Avotrix")
    vals = {"SMTP_ADMIN_EMAIL": sender, "SMTP_FROM_EMAIL": sender, "SMTP_SENDER_NAME": name, "CONTACT_TO": contact,
            "MS_TENANT_ID": "", "MS_CLIENT_ID": "", "MS_CLIENT_SECRET": "", "GOTRUE_HOOK_SEND_EMAIL_ENABLED": "false"}
    while True:
        if c == "2":
            is_guid = lambda v: bool(GUID_RE.match(v))
            vals["MS_TENANT_ID"] = ask_valid("Directory (tenant) ID", vals["MS_TENANT_ID"], is_guid, "looks like 12345678-90ab-cdef-1234-567890abcdef")
            vals["MS_CLIENT_ID"] = ask_valid("Application (client) ID", vals["MS_CLIENT_ID"], is_guid, "looks like 12345678-90ab-cdef-1234-567890abcdef")
            vals["MS_CLIENT_SECRET"] = vx.ask("Client secret VALUE (" + vx.PASTE_HINT.lower().rstrip(".") + ")", required=True)
            # GoTrue still needs syntactically valid SMTP values; unused while Graph is on.
            vals.update({"SMTP_HOST": "smtp.office365.com", "SMTP_PORT": "587", "SMTP_USER": sender, "SMTP_PASS": "unused-graph-mode",
                         "GOTRUE_HOOK_SEND_EMAIL_ENABLED": "true"})
            vx.info("checking the app registration with Microsoft ...")
            good, why = test_graph(vals["MS_TENANT_ID"], vals["MS_CLIENT_ID"], vals["MS_CLIENT_SECRET"])
            if good:
                vx.ok("Microsoft accepted the tenant / client / secret (Mail.Send is checked by the test mail at the end)")
        else:
            host, port = {"1": ("smtp.gmail.com", "587"), "3": ("smtp.office365.com", "587")}.get(c, ("", "587"))
            vals["SMTP_HOST"] = ask_valid("SMTP host", vals.get("SMTP_HOST") or host, lambda v: bool(re.match(r"^[A-Za-z0-9.\-]+$", v)), "host name only, e.g. smtp.gmail.com")
            vals["SMTP_PORT"] = ask_valid("SMTP port (587 = STARTTLS, 465 = SSL)", vals.get("SMTP_PORT") or port,
                                          lambda v: v.isdigit() and 1 <= int(v) <= 65535, "enter a port number, e.g. 587")
            vals["SMTP_USER"] = ask_valid("SMTP username", vals.get("SMTP_USER") or sender)
            hint = " (16-character App Password)" if c == "1" else ""
            paste = " - " + vx.PASTE_HINT.lower().rstrip(".")
            if c == "1":
                vals["SMTP_PASS"] = vx.ask("SMTP password" + hint + paste, required=True).replace(" ", "")
            else:
                vals["SMTP_PASS"] = vx.ask("SMTP password" + paste, required=True)
            vx.info(f"checking the login on {vals['SMTP_HOST']}:{vals['SMTP_PORT']} ...")
            good, why = test_smtp(vals["SMTP_HOST"], vals["SMTP_PORT"], vals["SMTP_USER"], vals["SMTP_PASS"])
            if good:
                vx.ok("mail server accepted the login")
        if good:
            break
        vx.warn(why)
        if not vx.yes("Enter the mail details again?", True):
            if vx.yes("Continue WITHOUT mail (you can set it up later with configure_mail.py)?", True):
                return dict(OFF), False
            vx.fail("Mail setup stopped.")
    # Signup is open only with working mail, and every new user must confirm a 6-digit email code.
    # Auth mails (signup code, password reset) go through the send-auth-email function for both Graph and SMTP.
    vals.update({"ENABLE_EMAIL_AUTOCONFIRM": "false", "DISABLE_SIGNUP": "false", "GOTRUE_HOOK_SEND_EMAIL_ENABLED": "true"})
    return vals, True


def apply(vals, mail_on, restart=True, test=True):
    vx.write_env(vx.SB_ENV, vals)
    vx.ok(f"mail settings written to {vx.SB_ENV}")
    if not restart:
        return
    vx.compose("up", "-d", "--no-deps", "auth", "functions")
    good, states = vx.wait_healthy(["supabase-auth", "supabase-edge-functions"], 120)
    vx.restart_kong()
    vx.ok("auth and functions restarted") if good else vx.warn(f"services not healthy yet: {states}")
    if not (mail_on and test):
        if not mail_on:
            vx.info("Mail is OFF: alerts and password-reset mails are not sent, and new users cannot sign up.")
        return
    vx.ok("signup is open; every new user confirms a 6-digit code sent by email")
    env = vx.read_env(vx.SB_ENV)
    url = f"http://localhost:{env.get('KONG_HTTP_PORT', '8000')}/functions/v1/send-email"
    anon = env.get("ANON_KEY", "")
    code, body = vx.http_json(url, {"kind": "contact", "subject": "Vulnerix test mail",
                                    "html": "<p>Mail from your Vulnerix installation works.</p>"},
                              headers={"apikey": anon, "Authorization": f"Bearer {anon}"}, timeout=60)
    if code == 200:
        vx.ok(f"test mail sent to {env.get('CONTACT_TO') or env.get('SMTP_FROM_EMAIL')} - check the inbox (and spam)")
    else:
        vx.warn(f"test mail failed (HTTP {code}): {body[:300]}")
        vx.info("Run this script again to correct the values. Logs: docker logs supabase-edge-functions")


def main():
    if not vx.SB_ENV.exists():
        vx.fail(f"{vx.SB_ENV} not found.", "Run the installer first.")
    print("\nVulnerix mail setup")
    vals, mail_on = collect()
    apply(vals, mail_on)


if __name__ == "__main__":
    main()
