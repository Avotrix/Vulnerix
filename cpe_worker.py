#!/usr/bin/env python3
"""
cpe_worker.py - resolves queued software names to NVD CPE vendor:product (lazy CPE dictionary).

Runs every 5 minutes, started by global_scheduler.sh / global_scheduler.ps1 (so existing installs get it
without re-running the installer); a lock file keeps a second copy from starting while one is still busy. For each queued (publisher, name) it queries the NVD CPE API 2.0
(keywordSearch), scores the candidate vendor:product pairs and stores the result in cpe_resolution,
so the next agent with the same software is resolved locally without any NVD call. Agents waiting
on a lookup are re-scanned (asset-cve-match) when their items are done.

Only the CPE dictionary is queried; no CVE data is fetched (CVEs come from the daily 2026 NVD sync).
Rate limit: NVD allows 50 requests / 30 s with an API key (5 without); this worker uses at most
~40 / 30 s, backs off on 403/429/503, and does not run while daily_nvd_extract.py is running.
"""
import json, os, re, secrets, subprocess, sys, time, urllib.parse, urllib.request, urllib.error

PROJECT = os.path.dirname(os.path.abspath(__file__))
CPE_API = "https://services.nvd.nist.gov/rest/json/cpes/2.0"
BATCH = int(os.environ.get("CPE_BATCH", "40"))          # queue items per run
RESOLVED_MIN = float(os.environ.get("CPE_RESOLVED_MIN", "0.80"))
REVIEW_MIN = float(os.environ.get("CPE_REVIEW_MIN", "0.55"))
MARGIN_MIN = 0.05                                        # best must beat the runner-up by this much
UNMATCHED_RETRY_DAYS = 30
FAILED_RETRY_MIN = 60
MAX_ATTEMPTS = 5

SUFFIXES = {"inc", "llc", "ltd", "limited", "corp", "corporation", "co", "company", "gmbh", "ag", "sa", "bv", "plc",
            "foundation", "software", "technologies", "technology", "the", "team", "project", "org", "oy", "ab",
            "group", "development", "community", "communications", "systems", "labs"}
NOISE = {"x64", "x86", "64-bit", "32-bit", "64bit", "32bit", "amd64", "arm64", "win64", "win32", "edition",
         "for", "and", "the", "of", "home", "student", "professional", "pro", "enterprise", "standard",
         "ultimate", "service", "services", "host", "installer", "setup", "machine-wide", "update", "helper",
         "user", "version", "english", "en-us", "runtime", "machine", "wide", "client"}


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), "cpe_worker:", *a, flush=True)


def env_value(name):
    if os.environ.get(name):
        return os.environ[name]
    try:
        for line in open(os.path.join(PROJECT, ".env"), encoding="utf-8"):
            if line.startswith(name + "="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    except OSError:
        pass
    return ""


def psql(sql):
    r = subprocess.run(["docker", "exec", "-i", "supabase-db", "psql", "-U", "postgres", "-d", "postgres",
                        "-v", "ON_ERROR_STOP=1", "-At"], input=sql, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.strip()[:500])
    return r.stdout


def lit(obj):
    """JSON value as a dollar-quoted SQL literal with a random tag (no escaping problems)."""
    s = json.dumps(obj)
    tag = "j" + secrets.token_hex(6)
    while tag in s:
        tag = "j" + secrets.token_hex(6)
    return "$%s$%s$%s$::jsonb" % (tag, s, tag)


def words(s):
    s = (s or "").lower()
    # Windows display names often put build flavours after the version ("ImageMagick 7.1.2-10 Q16-HDRI (64-bit)",
    # "Mozilla Firefox 128.0 (x64 en-US)"): keep only what comes before the first dotted version number.
    m = re.search(r"\s+v?\d+(\.\d+)+[a-z0-9._-]*(\s|$)", s)
    if m and re.search(r"[a-z]", s[:m.start()]):
        s = s[:m.start()]
    s = re.sub(r"\(r\)|\(tm\)|®|™", " ", s)
    s = re.sub(r"\s+-\s+[a-z]{2,3}-[a-z]{2,4}$", " ", s)
    s = re.sub(r"\([^)]*\)", " ", s)
    toks = re.split(r"[^a-z0-9+#]+", s)
    return [t for t in toks if t and not re.fullmatch(r"v?\d+([._-]\d+)+[a-z]?", t)]


def name_tokens(name):
    return [t for t in words(name) if t not in NOISE and not re.fullmatch(r"\d+", t)]


def publisher_tokens(pub):
    return [t for t in words(pub) if t not in SUFFIXES]


# ── NVD client with backoff ──────────────────────────────────────────────────────────────

class Nvd:
    def __init__(self, key):
        self.key = key
        self.gap = 0.75 if key else 6.5          # ~40 / 30 s with a key, ~4.6 / 30 s without
        self.last = 0.0
        self.calls = 0

    def search(self, keyword):
        params = {"keywordSearch": keyword, "resultsPerPage": "1000"}
        url = CPE_API + "?" + urllib.parse.urlencode(params)
        delay = 6.0
        for attempt in range(6):
            wait = self.gap - (time.time() - self.last)
            if wait > 0:
                time.sleep(wait)
            self.last = time.time()
            self.calls += 1
            req = urllib.request.Request(url, headers={"apiKey": self.key} if self.key else {})
            try:
                with urllib.request.urlopen(req, timeout=60) as resp:
                    return json.loads(resp.read().decode("utf-8")).get("products", [])
            except urllib.error.HTTPError as e:
                if e.code in (403, 429, 503) and attempt < 5:
                    ra = e.headers.get("Retry-After")
                    pause = float(ra) if ra and ra.isdigit() else delay
                    log("NVD %s, backing off %.0fs" % (e.code, pause))
                    time.sleep(min(pause, 300))
                    delay = min(delay * 2, 300)
                    continue
                raise
            except (urllib.error.URLError, TimeoutError) as e:
                if attempt < 5:
                    time.sleep(min(delay, 300))
                    delay = min(delay * 2, 300)
                    continue
                raise
        raise RuntimeError("NVD retries exhausted")


def candidates_from(products):
    seen = {}
    for p in products:
        c = p.get("cpe") or {}
        if c.get("deprecated"):
            continue
        parts = (c.get("cpeName") or "").split(":")
        if len(parts) < 6 or parts[2] != "a":
            continue
        k = (parts[3].lower(), parts[4].lower())
        if k not in seen:
            title = next((t.get("title") for t in c.get("titles", []) if t.get("lang") == "en"), "")
            seen[k] = title
    return seen


def score(vendor, product, n_toks, p_toks):
    """0..1: how well NVD vendor:product fits the installed name + publisher."""
    pt = [t for t in re.split(r"[_\-.\s]+", product.replace("\\", "")) if t]
    vt = [t for t in re.split(r"[_\-.\s]+", vendor) if t]
    if not pt or not n_toks:
        return 0.0
    pool = set(n_toks) | set(p_toks)
    pub_join, ven_join, prod_join = "".join(p_toks), "".join(vt), "".join(pt)
    core = [t for t in n_toks if t not in vt]          # name words that are not the vendor ("google chrome" -> chrome)
    if prod_join in ("".join(n_toks), "".join(core)):  # "zerotier one" == zerotierone
        prod_cov = name_cov = 1.0
    else:
        overlap = sum(1 for t in pt if t in pool)
        name_hits = sum(1 for t in n_toks if t in pt or t in vt)
        prod_cov = overlap / len(pt)                   # product words found in name/publisher
        name_cov = name_hits / len(n_toks)             # name words explained by vendor:product
    if p_toks and (set(vt) <= set(p_toks) or ven_join == pub_join or (ven_join and (ven_join in pub_join or pub_join in ven_join))):
        v = 1.0
    elif any(t in p_toks for t in vt):
        v = 0.7
    elif any(t in n_toks for t in vt):
        v = 0.5
    else:
        v = 0.0
    s = 0.35 * prod_cov + 0.35 * name_cov + 0.30 * v
    # never auto-accept when the vendor does not fit, or the product leaves name words unexplained
    # ("Chrome Remote Desktop Host" is not google:chrome, "Python Launcher" is not python:python)
    if v == 0.0 or name_cov < 0.75 or prod_cov < 1.0:
        s = min(s, RESOLVED_MIN - 0.01)
    return round(min(s, 1.0), 3)


def resolve(nvd, name, publisher):
    n_toks, p_toks = name_tokens(name), publisher_tokens(publisher)
    if not n_toks:
        return {"status": "unmatched", "candidates": []}
    # search the name first; add the publisher's main word only if that finds nothing usable; then shorten
    searches = [n_toks[:4]]
    if p_toks and p_toks[0] not in n_toks:
        searches.append([p_toks[0]] + n_toks[:3])
    if len(n_toks) > 1:
        searches.append(n_toks[:max(1, min(3, len(n_toks)) - 1)])
        # the most distinctive single word ("secuextender", "seqrite"): NVD often names products differently
        longest = max((t for t in n_toks if t not in p_toks), key=len, default=None)
        for one in ([n_toks[0]], [longest] if longest else None):
            if one and one not in searches:
                searches.append(one)
    cands = {}
    for kw in searches[:5]:
        for k, t in candidates_from(nvd.search(" ".join(kw))).items():
            cands.setdefault(k, t)
        if cands and max(score(v, p, n_toks, p_toks) for (v, p) in cands) >= REVIEW_MIN:
            break
    ranked = sorted(((score(v, p, n_toks, p_toks), v, p, t) for (v, p), t in cands.items()), reverse=True)[:5]
    top = [{"vendor": v, "product": p, "title": t, "score": s} for s, v, p, t in ranked]
    if not ranked:
        return {"status": "unmatched", "candidates": []}
    best = ranked[0]
    second = ranked[1][0] if len(ranked) > 1 else 0.0
    if best[0] >= RESOLVED_MIN and best[0] - second >= MARGIN_MIN:
        st = "resolved"
    elif best[0] >= REVIEW_MIN:
        st = "needs_review"
    else:
        st = "unmatched"
    return {"status": st, "vendor": best[1], "product": best[2], "confidence": best[0], "candidates": top}


def rescan(agent_ids):
    if not agent_ids:
        return
    srk = subprocess.run(["docker", "exec", "supabase-edge-functions", "sh", "-c", 'printf %s "$SUPABASE_SERVICE_ROLE_KEY"'],
                         capture_output=True, text=True).stdout.strip()
    if not srk:
        log("no service role key; skipping re-scan")
        return
    for a in sorted(agent_ids):
        req = urllib.request.Request("http://localhost:8000/functions/v1/asset-cve-match", data=json.dumps({"agentId": a}).encode(),
                                     headers={"Authorization": "Bearer " + srk, "Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=90) as r:
                log("re-scan", a, r.read().decode()[:200])
        except Exception as e:
            log("re-scan failed", a, e)


def nvd_sync_running():
    try:
        if os.name == "nt":
            r = subprocess.run(["powershell", "-NoProfile", "-Command",
                                "@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*daily_nvd_extract.py*' }).Count"],
                               capture_output=True, text=True, timeout=30)
            return r.stdout.strip().isdigit() and int(r.stdout.strip()) > 0
        return subprocess.run(["pgrep", "-f", "daily_nvd_extract.py"], capture_output=True).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def single_instance():
    """Hold an exclusive lock on logs/.cpe_worker.lock for the life of the process; None if another run holds it."""
    os.makedirs(os.path.join(PROJECT, "logs"), exist_ok=True)
    f = open(os.path.join(PROJECT, "logs", ".cpe_worker.lock"), "a+")
    try:
        if os.name == "nt":
            import msvcrt
            f.seek(0)
            msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        f.close()
        return None
    return f


def main():
    lock = single_instance()
    if lock is None:
        log("previous run still busy; skipping")
        return
    if nvd_sync_running():
        log("daily NVD sync running; skipping this run to share the API rate limit")
        return
    out = psql("select coalesce(json_agg(t), '[]') from (select norm_key, raw_name, raw_publisher, agent_ids, attempts "
               "from cpe_lookup_queue where next_attempt_at <= now() order by enqueued_at limit %d) t;" % BATCH).strip()
    items = json.loads(out or "[]")
    if not items:
        return
    nvd = Nvd(env_value("NVD_API_KEY"))
    done_agents, waiting = set(), set()
    for it in items:
        key, name, pub = it["norm_key"], it["raw_name"], it.get("raw_publisher") or ""
        try:
            r = resolve(nvd, name, pub)
        except Exception as e:
            att = it["attempts"] + 1
            if att >= MAX_ATTEMPTS:
                psql("insert into cpe_resolution (norm_key, raw_name_sample, raw_publisher_sample, status, retry_after) "
                     "select r->>'k', r->>'n', r->>'p', 'failed', now() + interval '1 day' from (select %s r) x "
                     "on conflict (norm_key) do update set status='failed', retry_after=excluded.retry_after "
                     "where cpe_resolution.source <> 'manual'; delete from cpe_lookup_queue where norm_key = (%s)->>'k';"
                     % (lit({"k": key, "n": name, "p": pub}), lit({"k": key})))
                done_agents.update(it["agent_ids"])
            else:
                psql("update cpe_lookup_queue set attempts=%d, next_attempt_at=now() + interval '%d minutes' where norm_key=(%s)->>'k';"
                     % (att, FAILED_RETRY_MIN, lit({"k": key})))
                waiting.update(it["agent_ids"])
            log("lookup failed", repr(name), e)
            continue
        retry = "null" if r["status"] == "resolved" else "now() + interval '%d days'" % UNMATCHED_RETRY_DAYS
        row = {"k": key, "n": name, "p": pub, "v": r.get("vendor"), "pr": r.get("product"), "c": r.get("confidence"),
               "s": r["status"], "cand": r["candidates"]}
        psql("""insert into cpe_resolution (norm_key, raw_name_sample, raw_publisher_sample, cpe_vendor, cpe_product,
                  confidence, status, source, candidates, resolved_at, retry_after)
                select r->>'k', r->>'n', r->>'p', r->>'v', r->>'pr', nullif(r->>'c','')::numeric, r->>'s', 'nvd_api', r->'cand', now(), %s
                from (select %s r) x
                on conflict (norm_key) do update set cpe_vendor=excluded.cpe_vendor, cpe_product=excluded.cpe_product,
                  confidence=excluded.confidence, status=excluded.status, candidates=excluded.candidates,
                  resolved_at=now(), retry_after=excluded.retry_after
                where cpe_resolution.source <> 'manual';
                delete from cpe_lookup_queue where norm_key = (%s)->>'k';""" % (retry, lit(row), lit({"k": key})))
        done_agents.update(it["agent_ids"])
        log("%-12s %-45s -> %s:%s (%s)" % (r["status"], name[:45], r.get("vendor"), r.get("product"), r.get("confidence")))
    log("processed %d item(s), %d NVD call(s)" % (len(items), nvd.calls))
    # re-scan agents with nothing left in the queue (others are re-scanned when their last item finishes)
    left = set(json.loads(psql("select coalesce(json_agg(distinct a), '[]') from cpe_lookup_queue, unnest(agent_ids) a;").strip() or "[]"))
    rescan((done_agents | waiting) - left)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log("fatal:", e)
        sys.exit(1)
