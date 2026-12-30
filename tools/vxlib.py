"""Shared helpers for install.py, configure_mail.py and check_install.py.
Standard library only, works on Linux and Windows. Never prints secret values."""
import base64
import hashlib
import hmac
import json
import os
import platform
import re
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

IS_WINDOWS = platform.system() == "Windows"
APP_DIR = Path(__file__).resolve().parent.parent            # .../Vulnerix
BASE_DIR = APP_DIR.parent                                     # parent folder
SUPABASE_DIR = Path(os.environ.get("SUPABASE_DOCKER_DIR") or (BASE_DIR / "supabase" / "docker"))
SUPABASE_TAG = os.environ.get("SUPABASE_TAG", "self-hosted/v0.7.2")
LOG_DIR = APP_DIR / "logs"
APP_ENV = APP_DIR / ".env"
SB_ENV = SUPABASE_DIR / ".env"
DEMO_JWT_SECRET = "your-super-secret-jwt-token-with-at-least-32-characters-long"
FRONTEND_CONTAINER = "vulnerix-frontend"


# ---------------------------------------------------------------- output
def info(msg):  print(f"  {msg}", flush=True)
def ok(msg):    print(f"  [OK]   {msg}", flush=True)
def warn(msg):  print(f"  [WARN] {msg}", flush=True)
def step(n, total, msg): print(f"\n[{n}/{total}] {msg}", flush=True)


def fail(msg, hint=""):
    print(f"\n  [STOP] {msg}", flush=True)
    if hint:
        print(f"         {hint}", flush=True)
    print("         Fix the problem above and run the installer again. Finished steps are kept.", flush=True)
    sys.exit(1)


PASTE_HINT = "Paste with a right-click, then press Enter."


def ask(question, default="", secret=False, required=False):
    """Plain visible input (also for keys and passwords, so pasting can be seen to work).
    `secret` is kept only for compatibility and has no effect."""
    while True:
        shown = f" [{default}]" if default else ""
        val = input(f"  {question}{shown}: ").strip() or default
        if val or not required:
            return val
        print("  This value is required.")


def yes(question, default=False):
    d = "Y/n" if default else "y/N"
    while True:
        val = input(f"  {question} ({d}): ").strip().lower()
        if not val:
            return default
        if val in ("y", "yes"):
            return True
        if val in ("n", "no"):
            return False
        print("  Please answer y or n (or press Enter for the default).")


# ---------------------------------------------------------------- .env files
_LINE = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$")


def read_env(path):
    vals = {}
    p = Path(path)
    if not p.exists():
        return vals
    for line in p.read_text(encoding="utf-8").splitlines():
        m = _LINE.match(line)
        if m and not line.lstrip().startswith("#"):
            v = m.group(2).strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                v = v[1:-1]
            vals[m.group(1)] = v
    return vals


def write_env(path, updates, quote=False):
    """Set KEY=value in place (keeps comments and order); appends missing keys."""
    p = Path(path)
    lines = p.read_text(encoding="utf-8").splitlines() if p.exists() else []
    done = set()
    for i, line in enumerate(lines):
        m = _LINE.match(line)
        if m and not line.lstrip().startswith("#") and m.group(1) in updates:
            k = m.group(1)
            lines[i] = f'{k}="{updates[k]}"' if quote else f"{k}={updates[k]}"
            done.add(k)
    for k, v in updates.items():
        if k not in done:
            lines.append(f'{k}="{v}"' if quote else f"{k}={v}")
    p.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    if not IS_WINDOWS:
        os.chmod(p, 0o600)


def placeholder(v):
    return (not v) or bool(re.search(r"your[-_ ]|example\.com|changeme|xxxx", v, re.I))


_INSTALL_ID_WORDS = ["tulip", "maple", "amber", "cedar", "coral", "ember", "birch", "opal", "pearl", "quartz",
                     "willow", "cobalt", "violet", "indigo", "garnet", "sienna", "jasper", "umber", "linen", "sable"]


def new_install_id():
    """A random, readable identifier created once per install (e.g. tulip-4821-a1b2c3d4).
    Shown read-only in Admin > Settings as a support reference. Never derived from any
    hardware, network or account value."""
    word = secrets.choice(_INSTALL_ID_WORDS)
    number = secrets.randbelow(9000) + 1000
    suffix = secrets.token_hex(4)
    return f"{word}-{number}-{suffix}"


def mail_configured(env):
    """True when the Supabase .env has real mail settings (Microsoft Graph or SMTP), not the Supabase defaults."""
    if all(env.get(k) for k in ("MS_TENANT_ID", "MS_CLIENT_ID", "MS_CLIENT_SECRET")):
        return True
    user, pw = env.get("SMTP_USER", ""), env.get("SMTP_PASS", "")
    fake = re.compile(r"^fake_|your[-_ ]|example\.com|changeme", re.I)
    return bool(user and pw and env.get("SMTP_HOST") not in ("", "supabase-mail") and not fake.search(user) and not fake.search(pw))


def login_email_code(env):
    """True when the Supabase .env asks for a 6-digit email code on every login (LOGIN_EMAIL_CODE=true)."""
    return env.get("LOGIN_EMAIL_CODE", "").strip().lower() == "true"


def public_demo(env):
    """True when the app .env turns on the public demo on sample data (VITE_DEMO=true)."""
    return env.get("VITE_DEMO", "").strip().lower() == "true"


def password_problems(pw, email=""):
    """Same rules as the web app: 12+ characters, upper, lower, digit, special, no name from the email."""
    out = []
    if len(pw) < 12: out.append("at least 12 characters")
    if not re.search(r"[A-Z]", pw): out.append("an uppercase letter")
    if not re.search(r"[a-z]", pw): out.append("a lowercase letter")
    if not re.search(r"[0-9]", pw): out.append("a digit")
    if not re.search(r"[^A-Za-z0-9]", pw): out.append("a special character (for example ! @ # $)")
    local = email.split("@")[0].lower()
    if len(local) >= 3 and local in pw.lower(): out.append("no part of the email address")
    if re.search(r"password|admin|vulnerix|qwerty|123456", pw, re.I): out.append("no common word (password, admin, vulnerix, 123456)")
    return out


def restart_kong():
    """After functions or auth are recreated Kong can keep the old container address (HTTP 502); restart it."""
    run(["docker", "restart", "supabase-kong"], check=False, capture=True)
    wait_healthy(["supabase-kong"], 120)


# ---------------------------------------------------------------- secrets (same output as Supabase utils/generate-keys.sh)
def _b64url(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def make_jwt(payload, secret):
    header = _b64url(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = _b64url(json.dumps(payload, separators=(",", ":")).encode())
    sig = hmac.new(secret.encode(), f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{_b64url(sig)}"


def jwt_claims(token):
    try:
        part = token.split(".")[1]
        part += "=" * (-len(part) % 4)
        return json.loads(base64.urlsafe_b64decode(part))
    except Exception:
        return {}


def supabase_secrets():
    jwt_secret = base64.b64encode(secrets.token_bytes(30)).decode()
    iat = int(time.time())
    exp = iat + 5 * 365 * 24 * 3600
    b64 = lambda n: base64.b64encode(secrets.token_bytes(n)).decode()
    return {
        "JWT_SECRET": jwt_secret,
        "ANON_KEY": make_jwt({"role": "anon", "iss": "supabase", "iat": iat, "exp": exp}, jwt_secret),
        "SERVICE_ROLE_KEY": make_jwt({"role": "service_role", "iss": "supabase", "iat": iat, "exp": exp}, jwt_secret),
        "SECRET_KEY_BASE": b64(48),
        "REALTIME_DB_ENC_KEY": secrets.token_hex(8),
        "VAULT_ENC_KEY": secrets.token_hex(16),
        "PG_META_CRYPTO_KEY": b64(24),
        "LOGFLARE_PUBLIC_ACCESS_TOKEN": b64(24),
        "LOGFLARE_PRIVATE_ACCESS_TOKEN": b64(24),
        "S3_PROTOCOL_ACCESS_KEY_ID": secrets.token_hex(16),
        "S3_PROTOCOL_ACCESS_KEY_SECRET": secrets.token_hex(32),
        "MINIO_ROOT_PASSWORD": secrets.token_hex(16),
        "POSTGRES_PASSWORD": secrets.token_hex(16),
        "DASHBOARD_PASSWORD": secrets.token_hex(16),
        "POOLER_TENANT_ID": "vulnerix-" + secrets.token_hex(4),
        "SEND_EMAIL_HOOK_SECRET": "v1,whsec_" + base64.b64encode(secrets.token_bytes(32)).decode(),
    }


def keys_are_demo(env):
    if env.get("JWT_SECRET", "") == DEMO_JWT_SECRET:
        return True
    for k in ("ANON_KEY", "SERVICE_ROLE_KEY"):
        if jwt_claims(env.get(k, "")).get("iss") == "supabase-demo":
            return True
    return False


# ---------------------------------------------------------------- processes
def run(cmd, cwd=None, check=True, capture=False, env=None, timeout=None):
    r = subprocess.run(cmd, cwd=cwd, text=True, capture_output=capture, env=env, timeout=timeout)
    if check and r.returncode != 0:
        detail = (r.stderr or r.stdout or "").strip()[-800:] if capture else ""
        fail(f"Command failed: {' '.join(str(c) for c in cmd)}", detail)
    return r


def have(cmd):
    return shutil.which(cmd) is not None


def compose(*args, check=True, capture=False):
    # Explicit -f: the Supabase .env sets COMPOSE_FILE=docker-compose.yml, which would make
    # Docker Compose ignore docker-compose.override.yml (and so our port, pooler and mail settings).
    files = ["-f", "docker-compose.yml"]
    if (SUPABASE_DIR / "docker-compose.override.yml").exists():
        files += ["-f", "docker-compose.override.yml"]
    return run(["docker", "compose", *files, *args], cwd=SUPABASE_DIR, check=check, capture=capture)


def container_health(name):
    try:
        r = subprocess.run(["docker", "inspect", "-f", "{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}", name],
                           text=True, capture_output=True)
    except OSError:
        return "missing"
    return r.stdout.strip() if r.returncode == 0 else "missing"


def wait_healthy(names, timeout_s=300):
    end = time.time() + timeout_s
    while time.time() < end:
        states = {n: container_health(n) for n in names}
        if all(s in ("healthy", "running") for s in states.values()):
            return True, states
        time.sleep(5)
    return False, {n: container_health(n) for n in names}


def psql(sql, user="postgres"):
    """Run SQL inside the db container (no password needed there). Returns stdout."""
    r = subprocess.run(["docker", "exec", "-i", "supabase-db", "psql", "-U", user, "-d", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
                       input=sql, text=True, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or "").strip()[-500:])
    return r.stdout


def port_free(port):
    """Free = nothing listens on it AND this machine lets us bind it
    (catches Windows reserved / excluded port ranges too)."""
    port = int(port)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        if s.connect_ex(("127.0.0.1", port)) == 0:
            return False
    for host in ("0.0.0.0", "127.0.0.1"):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if not IS_WINDOWS:
                # Like any server: don't let recently closed connections
                # (TIME_WAIT, e.g. from a check a few seconds ago) count as "in use".
                # Not on Windows, where SO_REUSEADDR would hide a real listener.
                s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind((host, port))
            except OSError:
                return False
    return True


def _norm_path(p):
    return os.path.normcase(os.path.normpath(str(p))).rstrip("\\/") if p else ""


def our_ports():
    """Host ports published by THIS install's containers (our Supabase folder, our web app)."""
    try:
        r = subprocess.run(["docker", "ps", "--format",
                            '{{.Names}}|{{.Label "com.docker.compose.project.working_dir"}}|{{.Ports}}'],
                           text=True, capture_output=True)
    except OSError:
        return set()
    mine = set()
    for line in r.stdout.splitlines():
        parts = line.split("|", 2)
        if len(parts) < 3:
            continue
        name, wd, ports = parts
        if name == FRONTEND_CONTAINER or (wd and _norm_path(wd) == _norm_path(SUPABASE_DIR)):
            for m in re.finditer(r":(\d+)->", ports):
                mine.add(m.group(1))
    return mine


def port_usable(port):
    return str(port) in our_ports() or port_free(port)


def next_free_port(start, avoid=(), limit=200):
    """First port from `start` upwards that is free (or already ours) and not in `avoid`."""
    ours = our_ports()
    for p in range(int(start), int(start) + limit):
        if str(p) in avoid:
            continue
        if str(p) in ours or port_free(p):
            return str(p)
    return ""


def foreign_supabase_containers():
    """supabase-* containers that belong to ANOTHER folder (an older install). Same names would clash."""
    try:
        r = subprocess.run(["docker", "ps", "-a", "--format", '{{.Names}}|{{.Label "com.docker.compose.project.working_dir"}}'],
                           text=True, capture_output=True)
    except OSError:
        return []
    out = []
    for line in r.stdout.splitlines():
        name, _, wd = line.partition("|")
        if (name.startswith("supabase-") or name.startswith("realtime-dev.supabase")) and _norm_path(wd) != _norm_path(SUPABASE_DIR):
            out.append((name, wd or "(unknown folder)"))
    return out


def can_connect(port, host="127.0.0.1", tries=12, wait=5):
    """TCP connect test with retries (Docker Desktop publishes ports a little after start)."""
    for i in range(tries):
        try:
            with socket.create_connection((host, int(port)), timeout=3):
                return True
        except OSError:
            if i < tries - 1:
                time.sleep(wait)
    return False


def guess_host_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
    except Exception:
        return "localhost"


def venv_python():
    return APP_DIR / ".venv" / ("Scripts/python.exe" if IS_WINDOWS else "bin/python")


def http_json(url, data=None, headers=None, timeout=30):
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, method="POST" if body is not None else "GET",
                                 headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")
    except Exception as e:
        return 0, str(e)


def storage_upload(bucket, path, data, timeout=300):
    """Upload bytes to this server's Supabase storage (replaces an existing object). Returns (HTTP code, body)."""
    sb = read_env(SB_ENV)
    key = sb["SERVICE_ROLE_KEY"]
    req = urllib.request.Request(
        f"http://localhost:{sb.get('KONG_HTTP_PORT', '8000')}/storage/v1/object/{bucket}/{path}", data=data, method="POST",
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/octet-stream", "x-upsert": "true"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace")
    except Exception as e:
        return 0, str(e)


def read_sha256sums(path):
    """{relative file name: sha256} from a sha256sum list ("<hash>  ./linux/file")."""
    out = {}
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        parts = line.split(None, 1)
        if len(parts) == 2:
            name = parts[1].strip().lstrip("*")
            out[name[2:] if name.startswith("./") else name] = parts[0].lower()
    return out


NVD_KEY_RE = re.compile(r"^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$")
NVD_KEY_EXAMPLE = "12345678-ABCD-1234-ABCD-1234567890AB"


def clean_nvd_key(raw):
    """Trim spaces / quotes. A 32-character key without hyphens gets its hyphens back."""
    k = (raw or "").strip().strip("\"'").strip()
    k = re.sub(r"\s+", "", k)
    if re.fullmatch(r"[0-9A-Fa-f]{32}", k):
        k = f"{k[0:8]}-{k[8:12]}-{k[12:16]}-{k[16:20]}-{k[20:32]}"
    return k


def nvd_check(key):
    """Returns (kind, message). kind: ok | empty | format | invalid | forbidden | limit | busy | network."""
    if not key:
        return "empty", "No key entered."
    if not NVD_KEY_RE.match(key):
        return "format", (f"This is not an NVD key. An NVD key has 5 groups separated by hyphens, like {NVD_KEY_EXAMPLE} "
                          f"(you entered {len(key)} characters). Copy the whole key from the NVD email, including the hyphens.")
    req = urllib.request.Request("https://services.nvd.nist.gov/rest/json/cves/2.0?resultsPerPage=1",
                                 headers={"apiKey": key, "User-Agent": "Vulnerix-installer"})
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return ("ok", "") if r.status == 200 else ("busy", f"NVD answered HTTP {r.status}")
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return "invalid", ("NVD does not accept this key (HTTP 404). Either one character is wrong, or the key is not active yet "
                               "(a new key can take a few minutes after the email). Copy it again from the email.")
        if e.code in (401, 403):
            return "forbidden", f"NVD refused this key (HTTP {e.code}). The key may be revoked: request a new one."
        if e.code == 429:
            return "limit", "NVD says too many requests (HTTP 429). Wait a minute and try again."
        return "busy", f"NVD answered HTTP {e.code}. NVD may be busy; try again in a minute."
    except Exception as e:
        return "network", (f"Cannot reach NVD from this computer ({e}). This is a network problem, not a wrong key: "
                           "check the internet connection, DNS, VPN or proxy (try: nslookup services.nvd.nist.gov).")


def nvd_key_ok(key):
    kind, msg = nvd_check(key)
    return kind == "ok", msg
