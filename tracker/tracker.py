#!/usr/bin/env python3
"""Discordiny Beta Destiny 2 tracker. Python 3.10+, standard library only."""
from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import json
import logging
import os
import pathlib
import re
import sqlite3
import threading
import signal
import time
import urllib.error
import urllib.request

LOG = logging.getLogger("discordiny-tracker")
UTC = dt.timezone.utc
BETA = "https://beta.discordiny.com"
PAGE_SIZE = 50
BATCH = 20
ID = re.compile(r"[1-9]\d{0,19}\Z")
PVP = {5, 63, 64}
SPECIFIC = [84,83,80,79,73,72,71,70,69,68,67,66,65,64,62,61,60,59,58,56,55,54,53,52,51,50,48,45,43,42,41,40,39,38,37,35,34,32,31,25,19,15,12,10]


def stamp(value):
    parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("Activity timestamp lacks timezone")
    return parsed.timestamp()


def iso(value):
    return dt.datetime.fromtimestamp(value, UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def numeric_id(value):
    value = str(value)
    return value if ID.fullmatch(value) else None


def hash_id(value):
    return str(value) if type(value) is int and 0 <= value <= 4294967295 else ""


def uint(value, default=None):
    return value if type(value) is int and 0 <= value <= 2147483647 else default


class ApiError(Exception):
    def __init__(self, message, pause=False):
        super().__init__(message)
        self.pause = pause


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ApiError("Unexpected API redirect (credentials were not forwarded)")


class Http:
    def __init__(self):
        self.opener = urllib.request.build_opener(NoRedirect())

    def json(self, url, headers, payload=None):
        data = None if payload is None else json.dumps(payload, separators=(",", ":")).encode()
        headers = {**headers, "Accept": "application/json", "User-Agent": "Discordiny-Beta-Tracker/1.0"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        for attempt in range(3):
            try:
                request = urllib.request.Request(url, data=data, headers=headers)
                with self.opener.open(request, timeout=30) as response:
                    # Limit unexpected responses; no raw responses are printed.
                    return json.loads(response.read(16 * 1024 * 1024))
            except urllib.error.HTTPError as error:
                if error.code not in (429, 500, 502, 503, 504) or attempt == 2:
                    raise ApiError(f"HTTP {error.code}", pause=error.code in (429, 500, 502, 503, 504)) from None
                retry = error.headers.get("Retry-After", "")
                delay = min(120, int(retry)) if retry.isdigit() else 2 ** (attempt + 1)
            except (urllib.error.URLError, TimeoutError, ValueError):
                if attempt == 2:
                    raise ApiError("Network error or invalid API response", pause=True) from None
                delay = 2 ** (attempt + 1)
            time.sleep(delay)
        raise ApiError("Request failed")


class Bungie:
    def __init__(self, http, api_key):
        self.http, self.headers = http, {"X-API-Key": api_key}
        self.blocked_until = 0

    def get(self, path, pgcr=False):
        root = "https://stats.bungie.net/Platform/" if pgcr else "https://www.bungie.net/Platform/"
        if time.monotonic() < self.blocked_until:
            raise ApiError("Bungie API cooldown active", pause=True)
        for attempt in range(3):
            try:
                data = self.http.json(root + path, self.headers)
            except ApiError as error:
                if error.pause:
                    self.blocked_until = time.monotonic() + 120
                raise
            if not isinstance(data, dict):
                raise ApiError("Invalid Bungie response")
            delay = data.get("ThrottleSeconds", 0)
            delay = min(120, max(0, delay)) if type(delay) in (int, float) else 0
            if data.get("ErrorCode") == 1:
                if delay:
                    time.sleep(delay)
                if not isinstance(data.get("Response"), dict):
                    raise ApiError("Bungie response data unavailable")
                return data["Response"]
            if delay and attempt < 2:
                time.sleep(delay)
                continue
            paused = bool(delay) or any(term in str(data.get("ErrorStatus","")).lower() for term in ("throttle","maintenance","unavailable"))
            if paused:
                self.blocked_until = time.monotonic() + max(120,delay)
            raise ApiError(f"Bungie code {data.get('ErrorCode', 'unknown')}", pause=paused)
        raise ApiError("Bungie temporarily unavailable")

    def characters(self, account):
        result = self.get(f"Destiny2/{account['membership_type']}/Profile/{account['membership_id']}/?components=200")
        data = (result.get("characters") or {}).get("data")
        if not isinstance(data, dict):
            raise ApiError("Character data unavailable or private")
        characters = [numeric_id(row.get("characterId")) for row in data.values()]
        if any(c is None for c in characters):
            raise ApiError("Invalid character record")
        return characters

    def history(self, account, character, page):
        result = self.get(f"Destiny2/{account['membership_type']}/Account/{account['membership_id']}/Character/{character}/Stats/Activities/?count={PAGE_SIZE}&page={page}&mode=0")
        activities = result.get("activities", [])
        if not isinstance(activities, list):
            raise ApiError("Invalid activity history")
        return activities

    def report(self, instance):
        return self.get(f"Destiny2/Stats/PostGameCarnageReport/{instance}/", pgcr=True)

    def name(self, activity_hash):
        result = self.get(f"Destiny2/Manifest/DestinyActivityDefinition/{activity_hash}/")
        name = (result.get("displayProperties") or {}).get("name")
        if not isinstance(name, str) or not name.strip() or len(name) > 300:
            return None
        name = name.strip()
        return None if name.casefold() in {"strike","raid","dungeon","story","activity","nightfall","patrol","all pve"} else name


class Discordiny:
    def __init__(self, http, base, token):
        if base.rstrip("/") != BETA:
            raise ValueError("This release is restricted to https://beta.discordiny.com")
        self.http, self.base, self.headers = http, BETA + "/api/tracker/v1/", {"Authorization": "Bearer " + token}

    def heartbeat(self):
        data = self.http.json(self.base + "heartbeat", self.headers, {"version":1})
        if not isinstance(data, dict) or data.get("ok") is not True:
            raise ApiError("Unexpected heartbeat acknowledgement")

    def accounts(self):
        data = self.http.json(self.base + "accounts", self.headers)
        accounts = data.get("accounts")
        if data.get("payoutsEnabled") is not False or not isinstance(accounts, list):
            raise ApiError("Unexpected tracker API response")
        for a in accounts:
            if not numeric_id(a.get("membership_id")) or not 1 <= a.get("membership_type", 0) <= 99 or a.get("membership") != f"{a['membership_type']}:{a['membership_id']}" or not re.fullmatch(r"[a-f0-9]{64}", a.get("version", "")):
                raise ApiError("Invalid account roster")
            stamp(a["eligible_from"])
        return accounts

    def ingest(self, reports, statuses):
        data = self.http.json(self.base + "ingest", self.headers, {"reports":reports,"statuses":statuses})
        if data.get("payoutsEnabled") is not False or not isinstance(data.get("accepted"), list) or not isinstance(data.get("rejected"), list):
            raise ApiError("Unexpected ingest acknowledgement")
        return data


HOST_HEALTH_MAX_AGE = 300


def write_host_health(path, now=None):
    """Atomic, aggregate-only status for the colocated Discord bot."""
    if path is None:
        return
    path = pathlib.Path(path)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps({"last_contact":time.time() if now is None else now}), encoding="utf-8")
    os.replace(tmp, path)


def read_host_health(path, now=None):
    """Return a recent contact timestamp (seconds), or None for stale/missing state."""
    try:
        # A local timestamp is only written after an acknowledged heartbeat.
        path = pathlib.Path(path)
        if path.stat().st_size > 256:
            return None
        stamp_value = json.loads(path.read_text(encoding="utf-8")).get("last_contact")
        if type(stamp_value) not in (int,float):
            return None
        age = (time.time() if now is None else now) - stamp_value
        return stamp_value if 0 <= age < HOST_HEALTH_MAX_AGE else None
    except (OSError,ValueError,TypeError,AttributeError):
        return None


@contextlib.contextmanager
def collector_heartbeat(base, token, interval=60, health_file=None):
    """Report collector connectivity independently of potentially long scans.

    A heartbeat failure never blocks or authorizes evidence collection.
    The client is separate so network retries cannot stall the scanner.
    """
    stopped = threading.Event()
    client = Discordiny(Http(), base, token)

    def publish():
        previously_failed = False
        while not stopped.is_set():
            try:
                client.heartbeat()
                if stopped.is_set():
                    break
                try:
                    write_host_health(health_file)
                except OSError:
                    LOG.warning("Local tracker status write unavailable; scanning continues")
                if previously_failed:
                    LOG.info("Tracker heartbeat restored")
                previously_failed = False
            except (ApiError, ValueError, OSError):
                if not previously_failed:
                    LOG.warning("Tracker heartbeat unavailable; scanning continues")
                previously_failed = True
            stopped.wait(interval)

    thread = threading.Thread(target=publish, name="tracker-heartbeat", daemon=True)
    thread.start()
    try:
        yield
    finally:
        stopped.set()
        thread.join(timeout=1)


def compact_report(instance, report):
    """Persist only evidence needed for tracking, not raw PGCRs or player names."""
    details = report.get("activityDetails") or {}
    if numeric_id(details.get("instanceId")) != instance:
        raise ApiError("PGCR instance ID mismatch or unavailable")
    period = iso(stamp(report["period"]))
    mode = uint(details.get("mode"), 0)
    modes = details.get("modes") or []
    pvp = mode in PVP or any(m in PVP for m in modes)
    display_mode = next((m for m in SPECIFIC if m in modes), mode) if pvp and mode in (0, 5) else mode
    participants = []
    for entry in report.get("entries") or []:
        info = (entry.get("player") or {}).get("destinyUserInfo") or {}
        mid, char = numeric_id(info.get("membershipId")), numeric_id(entry.get("characterId"))
        mtype = uint(info.get("membershipType"))
        completed = ((entry.get("values") or {}).get("completed") or {}).get("basic", {}).get("value")
        if not mid or not char or not mtype or type(completed) not in (int,float) or completed not in (0,1):
            continue
        standing = entry.get("standing")
        if standing is None:
            standing = ((entry.get("values") or {}).get("standing") or {}).get("basic", {}).get("value")
        outcome = ("Victory" if standing == 0 else "Defeat" if standing == 1 else None) if pvp and completed == 1 else None
        participants.append({"membership":f"{mtype}:{mid}", "character":char, "completed":bool(completed), "outcome":outcome})
    fresh = report.get("activityWasStartedFromBeginning")
    return {"instance":instance, "period":period, "mode":mode, "display_mode":display_mode,
            "reference_hash":hash_id(details.get("referenceId")), "director_hash":hash_id(details.get("directorActivityHash")),
            "tier":uint(report.get("activityDifficultyTier")), "fresh":fresh if type(fresh) is bool else None,
            "participants":participants}


class Store:
    def __init__(self, path):
        self.db = sqlite3.connect(path)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS cursor(membership TEXT,version TEXT,character TEXT,scanned REAL,PRIMARY KEY(membership,version,character));
        CREATE TABLE IF NOT EXISTS pending(membership TEXT,version TEXT,instance TEXT,character TEXT,attempts INTEGER DEFAULT 0,next_try REAL DEFAULT 0,PRIMARY KEY(membership,version,instance,character));
        CREATE INDEX IF NOT EXISTS pending_due ON pending(next_try,instance);
        CREATE INDEX IF NOT EXISTS pending_instance ON pending(instance);
        CREATE TABLE IF NOT EXISTS done(membership TEXT,version TEXT,instance TEXT,PRIMARY KEY(membership,version,instance));
        CREATE TABLE IF NOT EXISTS outbox(membership TEXT,version TEXT,instance TEXT,body TEXT,PRIMARY KEY(membership,version,instance));
        CREATE TABLE IF NOT EXISTS pgcr(instance TEXT PRIMARY KEY,fetched REAL,body TEXT);
        CREATE TABLE IF NOT EXISTS names(hash TEXT PRIMARY KEY,name TEXT,fetched REAL);
        """)
        self.db.commit()

    def prune(self, accounts):
        active = {(a["membership"],a["version"]) for a in accounts}
        with self.db:
            for table in ("cursor","pending","done","outbox"):
                rows = self.db.execute(f"SELECT DISTINCT membership,version FROM {table}").fetchall()
                self.db.executemany(f"DELETE FROM {table} WHERE membership=? AND version=?", [tuple(r) for r in rows if tuple(r) not in active])
            # Compact PGCR participants are retained locally for up to seven days.
            self.db.execute("DELETE FROM pgcr WHERE fetched<?",(time.time()-7*86400,))

    def discover(self, a, character, page):
        rows = [(a["membership"],a["version"],numeric_id((r.get("activityDetails") or {}).get("instanceId")),character) for r in page]
        if any(r[2] is None for r in rows):
            raise ApiError("Activity history returned an invalid report ID")
        with self.db:
            self.db.executemany("""INSERT OR IGNORE INTO pending(membership,version,instance,character)
                SELECT ?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM done WHERE membership=? AND version=? AND instance=?)""",
                [r+r[:3] for r in rows])

    def checkpoint(self, a, char, scanned):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO cursor VALUES(?,?,?,?)",(a["membership"],a["version"],char,scanned))

    def evidence(self, body):
        values=(body["membership"],body["version"],body["instance"])
        with self.db:
            self.db.execute("INSERT OR IGNORE INTO outbox VALUES(?,?,?,?)",(*values,json.dumps(body,separators=(",",":"))))
            self.db.execute("INSERT OR IGNORE INTO done VALUES(?,?,?)",values)
            self.db.execute("DELETE FROM pending WHERE membership=? AND version=? AND instance=?",values)

    def postpone(self, rows):
        with self.db:
            for r in rows:
                delay=min(21600,30*(2 ** min(r["attempts"],10)))
                self.db.execute("UPDATE pending SET attempts=attempts+1,next_try=? WHERE membership=? AND version=? AND instance=? AND character=?",
                   (time.time()+delay,r["membership"],r["version"],r["instance"],r["character"]))


def discover_account(store, bungie, account, now, max_pages, overlap):
    chars = bungie.characters(account)
    errors=[]
    for char in chars:
        try:
            cursor=store.db.execute("SELECT scanned FROM cursor WHERE membership=? AND version=? AND character=?",(account["membership"],account["version"],char)).fetchone()
            floor=(cursor["scanned"] if cursor else stamp(account["eligible_from"]))-overlap
            # Revisit the overlapping history window, and persist every discovered
            # ID before moving the checkpoint. A restart can safely repeat pages.
            for page_no in range(max_pages):
                page=bungie.history(account,char,page_no)
                store.discover(account,char,page)
                if len(page)<PAGE_SIZE or min(stamp(r["period"]) for r in page)<floor:
                    store.checkpoint(account,char,now)
                    break
            else:
                raise ApiError("History page limit reached; increase TRACKER_MAX_HISTORY_PAGES to catch up")
        except (ApiError,ValueError,KeyError,TypeError) as e:
            errors.append(str(e)[:250] if isinstance(e,ApiError) else "Invalid activity history response")
    return {"membership":account["membership"],"version":account["version"],"characters":len(chars),
            "success":not errors,"error":"; ".join(errors)[:300] if errors else None}


def resolve_name(store, bungie, report):
    for h in dict.fromkeys((report["reference_hash"],report["director_hash"])):
        if h in ("","0"):
            continue
        row=store.db.execute("SELECT name,fetched FROM names WHERE hash=?",(h,)).fetchone()
        if row and time.time()-row["fetched"]<86400:
            name=row["name"]
        else:
            try:
                name=bungie.name(h)
            except ApiError:
                continue
            with store.db:
                store.db.execute("INSERT OR REPLACE INTO names VALUES(?,?,?)",(h,name,time.time()))
        if name:
            return h,name
    return None,None


def process_pending(store,bungie,max_reports):
    instances=store.db.execute("SELECT instance FROM pending WHERE next_try<=? GROUP BY instance ORDER BY MIN(next_try) LIMIT ?",(time.time(),max_reports)).fetchall()
    processed=failed=0
    for (instance,) in instances:
        rows=store.db.execute("SELECT * FROM pending WHERE instance=?",(instance,)).fetchall()
        try:
            cached=store.db.execute("SELECT body FROM pgcr WHERE instance=?",(instance,)).fetchone()
            if cached:
                report=json.loads(cached["body"])
            else:
                report=compact_report(instance,bungie.report(instance))
                with store.db:
                    store.db.execute("INSERT OR REPLACE INTO pgcr VALUES(?,?,?)",(instance,time.time(),json.dumps(report,separators=(",",":"))))
            groups={}
            for r in rows:
                groups.setdefault((r["membership"],r["version"]),[]).append(r)
            unresolved=False
            for (membership,version),group in groups.items():
                if not any(r["next_try"]<=time.time() for r in group):
                    continue
                chars={r["character"] for r in group}
                matched=[p for p in report["participants"] if p["membership"]==membership and p["character"] in chars]
                if not matched:
                    unresolved=True
                    store.postpone(group)
                    failed+=1
                    continue
                selected=max(matched,key=lambda p:p["completed"])
                name_hash,name=resolve_name(store,bungie,report)
                evidence={k:v for k,v in report.items() if k!="participants"}
                evidence.update(selected,version=version,name_hash=name_hash,activity_name=name)
                store.evidence(evidence)
                processed+=1
            if unresolved:
                # A delayed/incomplete PGCR may acquire a missing participant later.
                with store.db:
                    store.db.execute("DELETE FROM pgcr WHERE instance=?",(instance,))
        except (ApiError,ValueError,KeyError,TypeError) as error:
            failed+=1
            store.postpone(rows)
            if isinstance(error,ApiError) and error.pause:
                break
    return processed,failed


def flush(store,website):
    sent=0
    while True:
        rows=store.db.execute("SELECT * FROM outbox ORDER BY rowid LIMIT ?",(BATCH,)).fetchall()
        if not rows:
            return sent
        payload=[json.loads(r["body"]) for r in rows]
        result=website.ingest(payload,[])
        acks=set(result["accepted"])|set(result["rejected"])
        with store.db:
            for r in rows:
                if r["membership"]+":"+r["instance"] in acks:
                    store.db.execute("DELETE FROM outbox WHERE membership=? AND version=? AND instance=?",(r["membership"],r["version"],r["instance"]))
                    sent+=1
        if not all(r["membership"]+":"+r["instance"] in acks for r in rows):
            raise ApiError("Incomplete ingest acknowledgement; unacknowledged reports retained")


def scan(store,bungie,website,max_pages=1000,overlap=3600,max_reports=200):
    accounts=website.accounts()
    store.prune(accounts)
    statuses=[]
    now=time.time()
    for a in accounts:
        try:
            status=discover_account(store,bungie,a,now,max_pages,overlap)
        except (ApiError,ValueError,KeyError,TypeError) as e:
            status={"membership":a["membership"],"version":a["version"],"characters":0,"success":False,
                    "error":str(e)[:300] if isinstance(e,ApiError) else "Invalid profile"}
        statuses.append(status)
    verified,retry=process_pending(store,bungie,max_reports)
    sent=flush(store,website)
    for status in statuses:
        count=store.db.execute("SELECT COUNT(*) FROM pending WHERE membership=? AND version=?",(status["membership"],status["version"])).fetchone()[0]
        if count:
            status["success"]=False
            status["error"]=((status["error"]+"; ") if status["error"] else "")+f"{count} PGCR(s) awaiting verification/retry"
            status["error"]=status["error"][:300]
    for status in statuses:
        if status["error"]:
            LOG.warning("Account ending %s: %s",status["membership"][-4:],status["error"])
    for i in range(0,len(statuses),BATCH):
        website.ingest([],statuses[i:i+BATCH])
    LOG.info("Accounts %d | verified %d | retry %d | submitted %d | server controls payouts",len(accounts),verified,retry,sent)
    return len(accounts),verified,retry,sent


@contextlib.contextmanager
def process_lock(path):
    # Prevent accidentally running two copies against the same local database.
    with open(str(path)+".lock","a+b") as lock:
        lock.seek(0,os.SEEK_END)
        if lock.tell()==0:
            lock.write(b"0");lock.flush()
        lock.seek(0)
        if os.name=="nt":
            import msvcrt
            try:
                msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1)
            except OSError:
                raise SystemExit("Another tracker is already using this database") from None
        else:
            import fcntl
            try:
                fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except OSError:
                raise SystemExit("Another tracker is already using this database") from None
        yield


def load_config(path):
    if path.exists():
        for line in path.read_text(encoding="utf-8-sig").splitlines():
            line=line.strip()
            if not line or line.startswith("#"):
                continue
            key,sep,value=line.partition("=")
            if not sep or not re.fullmatch(r"[A-Z_]+",key.strip()):
                raise ValueError("Invalid tracker.env configuration line")
            os.environ.setdefault(key.strip(),value.strip().strip("\"'"))
    return os.environ


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--once",action="store_true",help="Run one scan and exit")
    parser.add_argument("--config",type=pathlib.Path,default=pathlib.Path(__file__).with_name("tracker.env"))
    parser.add_argument("--db",type=pathlib.Path,default=pathlib.Path(__file__).with_name("tracker.sqlite3"))
    parser.add_argument("--health-file",type=pathlib.Path,help="Optional aggregate heartbeat file for the colocated Discord bot")
    args=parser.parse_args()
    def stop_tracker(_signum, _frame):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, stop_tracker)
    logging.basicConfig(level=logging.INFO,format="%(asctime)s %(levelname)s %(message)s")
    try:
        config=load_config(args.config)
        key=config.get("BUNGIE_API_KEY","")
        token=config.get("DISCORDINY_TRACKER_TOKEN","")
        if not key or len(token)<32:
            raise ValueError("Set BUNGIE_API_KEY and DISCORDINY_TRACKER_TOKEN (at least 32 characters)")
        poll=max(60,int(config.get("TRACKER_POLL_SECONDS","60")))
        max_pages=max(1,int(config.get("TRACKER_MAX_HISTORY_PAGES","1000")))
        overlap=max(600,int(config.get("TRACKER_OVERLAP_SECONDS","3600")))
        max_reports=max(1,min(1000,int(config.get("TRACKER_MAX_REPORTS","200"))))
        http=Http()
        bungie=Bungie(http,key)
        website=Discordiny(http,config.get("DISCORDINY_API_URL",BETA),token)
        args.db.parent.mkdir(parents=True,exist_ok=True)
        with process_lock(args.db), (contextlib.nullcontext() if args.once else collector_heartbeat(config.get("DISCORDINY_API_URL",BETA),token,health_file=args.health_file)):
            store=Store(args.db)
            try:
                LOG.info("Beta-only evidence collector started; server controls payouts")
                while True:
                    began=time.monotonic()
                    try:
                        scan(store,bungie,website,max_pages,overlap,max_reports)
                    except (ApiError,ValueError,KeyError,TypeError) as e:
                        LOG.error("Scan failed; queued records retained: %s",str(e) if isinstance(e,ApiError) else "Invalid API response")
                        if args.once:
                            return 1
                    if args.once:
                        return 0
                    time.sleep(max(5,poll-(time.monotonic()-began)))
            finally:
                store.db.close()
    except KeyboardInterrupt:
        LOG.info("Tracker stopped. Local state saved.")
    except (ValueError,OSError) as e:
        LOG.error("Configuration/startup failed: %s",e)
        return 1
    return 0


if __name__=="__main__":
    raise SystemExit(main())
