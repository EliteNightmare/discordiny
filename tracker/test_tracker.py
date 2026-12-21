import os
import tempfile
import time
import unittest
from unittest.mock import patch
import threading

from tracker import Discordiny, collector_heartbeat, Store, scan, compact_report, process_pending, flush, discover_account, ApiError, iso, PAGE_SIZE


def account(mid="1001", version="a"*64):
    return {"membership":f"3:{mid}", "membership_type":3, "membership_id":mid,
            "version":version,"eligible_from":iso(time.time()-10)}


def activity(instance,period=None):
    return {"activityDetails":{"instanceId":str(instance)},"period":period or iso(time.time()-1)}


def player(mid,char,complete=1,platform=3):
    return {"characterId":char,"player":{"destinyUserInfo":{"membershipType":platform,"membershipId":mid}},
            "values":{"completed":{"basic":{"value":complete}}}}


def pgcr(instance,entries,fresh=True,tier=3):
    return {"period":iso(time.time()-1),"activityDetails":{"instanceId":instance,"referenceId":123,"directorActivityHash":456,"mode":4,"modes":[4]},
            "activityDifficultyTier":tier,"activityWasStartedFromBeginning":fresh,"entries":entries}


class FakeBungie:
    def __init__(self, accounts):
        self.accounts=accounts
        self.report_count=0
        self.report_data={}
        self.pages={}
        self.fail=False

    def characters(self,a):
        return [a["membership_id"]+"0"]

    def history(self,a,char,page):
        return self.pages.get((a["membership_id"],page),[])

    def report(self,instance):
        self.report_count+=1
        if self.fail:
            raise ApiError("PGCR not available")
        return self.report_data[instance]

    def name(self,h):
        return "Garden of Salvation"


class FakeWebsite:
    def __init__(self,accounts):
        self.roster=accounts
        self.evidence={}
        self.statuses=[]
        self.fail=False

    def accounts(self):
        return self.roster

    def ingest(self,reports,statuses):
        for r in reports:
            self.evidence.setdefault(r["membership"]+":"+r["instance"],r)
        if self.fail and reports:
            # Simulate the server committing while client loses its response.
            raise ApiError("Lost acknowledgement")
        self.statuses.extend(statuses)
        return {"accepted":[r["membership"]+":"+r["instance"] for r in reports],"rejected":[],"payoutsEnabled":False}


class HeartbeatTests(unittest.TestCase):
    def test_heartbeat_uses_beta_endpoint_without_secrets_in_body(self):
        class FakeHttp:
            def json(self, url, headers, payload):
                assert url == "https://beta.discordiny.com/api/tracker/v1/heartbeat"
                assert headers == {"Authorization": "Bearer " + "x"*64}
                assert payload == {"version":1}
                return {"ok":True}
        Discordiny(FakeHttp(), "https://beta.discordiny.com", "x"*64).heartbeat()

    def test_acknowledged_background_heartbeat_updates_local_status_file(self):
        from pathlib import Path
        from tracker import read_host_health
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/"health.json"
            with patch.object(Discordiny, "heartbeat", return_value=None):
                with collector_heartbeat("https://beta.discordiny.com", "x"*64, interval=60, health_file=path):
                    deadline=time.monotonic()+2
                    while not path.exists() and time.monotonic()<deadline:
                        time.sleep(.01)
                    self.assertIsNotNone(read_host_health(path))

    def test_background_heartbeat_failure_does_not_stop_collector(self):
        attempted = threading.Event()
        def fail(_self):
            attempted.set()
            raise ApiError("HTTP 503")
        with patch.object(Discordiny, "heartbeat", fail):
            with collector_heartbeat("https://beta.discordiny.com", "x"*64, interval=60):
                self.assertTrue(attempted.wait(2))


class TrackerTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.path=os.path.join(self.tmp.name,"tracker.sqlite3")
        self.store=Store(self.path)

    def tearDown(self):
        self.store.db.close()
        self.tmp.cleanup()

    def test_shared_pgcr_and_restart_dedup(self):
        a,b=account(),account("2002")
        website=FakeWebsite([a,b])
        bungie=FakeBungie([a,b])
        for mid in ("1001","2002"):
            bungie.pages[(mid,0)]=[activity("1234567890123456789")]
        bungie.report_data["1234567890123456789"]=pgcr("1234567890123456789",[player("1001","10010"),player("2002","20020")])
        self.assertEqual(scan(self.store,bungie,website)[1:],(2,0,2))
        self.assertEqual(bungie.report_count,1)
        self.assertEqual(len(website.evidence),2)
        self.store.db.close()
        self.store=Store(self.path)
        self.assertEqual(scan(self.store,bungie,website)[1:],(0,0,0))
        self.assertEqual(bungie.report_count,1)

    def test_lost_ack_retains_durable_outbox(self):
        a=account(); website=FakeWebsite([a]); bungie=FakeBungie([a])
        bungie.pages[("1001",0)]=[activity("123")]
        bungie.report_data["123"]=pgcr("123",[player("1001","10010")])
        website.fail=True
        with self.assertRaises(ApiError):
            scan(self.store,bungie,website)
        self.assertEqual(self.store.db.execute("SELECT COUNT(*) FROM outbox").fetchone()[0],1)
        self.store.db.close();self.store=Store(self.path)
        website.fail=False
        self.assertEqual(flush(self.store,website),1)
        self.assertEqual(len(website.evidence),1)
        self.assertEqual(bungie.report_count,1)

    def test_pagination_catchup_and_checkpoint_not_advanced_on_failure(self):
        a=account();bungie=FakeBungie([a])
        old=iso(time.time()-7200)
        bungie.pages[("1001",0)]=[activity(str(i+100)) for i in range(PAGE_SIZE)]
        bungie.pages[("1001",1)]=[activity("901",old)]
        result=discover_account(self.store,bungie,a,time.time(),1,3600)
        self.assertFalse(result["success"])
        self.assertIsNone(self.store.db.execute("SELECT scanned FROM cursor").fetchone())
        result=discover_account(self.store,bungie,a,time.time(),5,3600)
        self.assertTrue(result["success"])
        self.assertEqual(self.store.db.execute("SELECT COUNT(*) FROM pending").fetchone()[0],51)
        self.assertIsNotNone(self.store.db.execute("SELECT scanned FROM cursor").fetchone())

    def test_invalid_pgcr_membership_or_character_not_accepted(self):
        a=account();bungie=FakeBungie([a]);website=FakeWebsite([a])
        bungie.pages[("1001",0)]=[activity("123")]
        # Same ID, wrong membership type and wrong character separately.
        bungie.report_data["123"]=pgcr("123",[player("1001","10010",platform=2),player("1001","666")],fresh=False,tier=None)
        result=scan(self.store,bungie,website)
        self.assertEqual(result[1],0)
        self.assertEqual(len(website.evidence),0)
        self.assertTrue(website.statuses[-1]["error"])
        bungie.report_data["123"]=pgcr("123",[player("1001","10010")],fresh=False,tier=None)
        with self.store.db:
            self.store.db.execute("UPDATE pending SET next_try=0")
        self.assertEqual(process_pending(self.store,bungie,100),(1,0))
        flush(self.store,website)
        evidence=website.evidence["3:1001:123"]
        self.assertIs(evidence["fresh"],False)
        self.assertIsNone(evidence["tier"])

    def test_unknown_fields_preserved_and_wrong_instance_rejected(self):
        r=compact_report("123",pgcr("123",[player("1001","10010",0)],fresh=None,tier=None))
        self.assertIsNone(r["fresh"])
        self.assertIsNone(r["tier"])
        self.assertFalse(r["participants"][0]["completed"])
        with self.assertRaises(ApiError):
            compact_report("321",pgcr("123",[]))

    def test_revocation_removes_pending_and_outbox(self):
        a=account();bungie=FakeBungie([a]);website=FakeWebsite([a])
        bungie.pages[("1001",0)]=[activity("123")]
        bungie.report_data["123"]=pgcr("123",[player("1001","10010")])
        website.fail=True
        with self.assertRaises(ApiError):
            scan(self.store,bungie,website)
        self.store.prune([])
        for table in ("cursor","pending","done","outbox"):
            self.assertEqual(self.store.db.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0],0)


if __name__=="__main__":
    unittest.main()
