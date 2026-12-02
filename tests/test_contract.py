import importlib.util
import json
import sys
import types
import unittest


class FakeTree(dict):
    @classmethod
    def __class_getitem__(cls, element):
        return cls


def expose(method):
    return method


gl = types.SimpleNamespace(
    Contract=object, public=types.SimpleNamespace(write=expose,view=expose),
    message=types.SimpleNamespace(sender_address=""),
    vm=types.SimpleNamespace(UserError=RuntimeError),
    eq_principle=types.SimpleNamespace(strict_eq=lambda observe: observe()),
    nondet=types.SimpleNamespace(web=types.SimpleNamespace(get=None)),
)
sys.modules["genlayer"] = types.SimpleNamespace(gl=gl, TreeMap=FakeTree, u256=int, Address=str.lower)
spec = importlib.util.spec_from_file_location("scorepress", "contracts/scorepress.py")
contract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(contract)


class ScorepressTests(unittest.TestCase):
    def setUp(self):
        self.editor, self.auditor = "0x" + "a"*40, "0x" + "b"*40
        gl.message.sender_address = self.editor
        gl.eq_principle.strict_eq = lambda observe: observe()
        self.app = contract.Scorepress()
        self.app.issues, self.app.versions, self.app.owner_games = {}, {}, {}
        self.payload = {
            "gamePk": 121,
            "gameData": {"status":{"detailedState":"Final"}, "teams":{
                "away":{"abbreviation":"SEA"},"home":{"abbreviation":"TOR"}}},
            "liveData":{"linescore":{"innings":[
                {"num":1,"away":{"runs":1},"home":{"runs":2}},
                {"num":2,"away":{"runs":0},"home":{}}
            ]}}
        }
        self.feed()

    def feed(self, status=200):
        gl.nondet.web.get = lambda url: types.SimpleNamespace(status=status,body=json.dumps(self.payload))

    def issue(self):
        return json.loads(self.app.get_issue(1))

    def sheet(self, version):
        return json.loads(self.app.get_version(1,version))

    def test_publish_verified_sheet_only(self):
        self.app.submit(121,"1,0","2,X")
        with self.assertRaisesRegex(RuntimeError,"VERIFIED_CURRENT_DRAFT_REQUIRED"):
            self.app.publish(1,1)
        gl.message.sender_address=self.auditor
        self.app.audit(1,1)
        self.assertEqual(self.sheet(1)["auditor"],self.auditor)
        self.assertEqual(self.issue()["status"],"VERIFIED")
        with self.assertRaisesRegex(RuntimeError,"EDITOR_ONLY"):
            self.app.publish(1,1)
        gl.message.sender_address=self.editor
        self.app.publish(1,1)
        self.assertEqual(self.issue()["status"],"PUBLISHED")
        with self.assertRaisesRegex(RuntimeError,"VERIFIED_CURRENT_DRAFT_REQUIRED"):
            self.app.publish(1,1)

    def test_same_total_conflict_and_correction(self):
        self.app.submit(121,"0,1","2,X")
        self.app.audit(1,1)
        self.assertEqual(self.issue()["status"],"CONFLICT")
        prior=self.sheet(1)
        with self.assertRaisesRegex(RuntimeError,"DRAFT_UNCHANGED"):
            self.app.revise(1,"0,1","2,X")
        self.app.revise(1,"1,0","2,X")
        with self.assertRaisesRegex(RuntimeError,"DRAFT_NO_LONGER_CURRENT"):
            self.app.audit(1,1)
        self.app.audit(1,2)
        self.app.publish(1,2)
        self.assertEqual(self.issue()["version"],2)
        self.assertEqual(self.sheet(1),prior)

    def test_duplicate_game(self):
        self.app.submit(121,"1,0","2,X")
        with self.assertRaisesRegex(RuntimeError,"ISSUE_ALREADY_EXISTS"):
            self.app.submit(121,"1,0","2,X")
        self.assertEqual(self.app.lookup(self.editor,121),1)

    def test_bad_inputs(self):
        for away,home,reason in (("1,X","2,X","INVALID_RUNS"),("1,0","2","INNING_COUNTS_DIFFER"),("01","0","INVALID_RUNS")):
            with self.assertRaisesRegex(RuntimeError,reason):
                self.app.submit(121,away,home)
        self.assertEqual(self.app.sequence,0)

    def test_unavailable_nonfinal_and_invalid_source(self):
        self.app.submit(121,"1,0","2,X")
        self.feed(503)
        with self.assertRaisesRegex(RuntimeError,"SCORE_SOURCE_UNAVAILABLE"):
            self.app.audit(1,1)
        self.payload["gameData"]["status"]["detailedState"]="In Progress"
        self.feed()
        with self.assertRaisesRegex(RuntimeError,"GAME_NOT_FINAL"):
            self.app.audit(1,1)
        self.payload["gamePk"]=222
        with self.assertRaisesRegex(RuntimeError,"INVALID_SCORE_SOURCE"):
            self.app.audit(1,1)
        self.assertEqual(self.issue()["status"],"DRAFT")
        self.assertNotIn("official",self.sheet(1))

    def test_consensus_failure_does_not_mutate(self):
        self.app.submit(121,"1,0","2,X")
        def dissent(observe):
            raise RuntimeError("simulated disagreement")
        gl.eq_principle.strict_eq=dissent
        with self.assertRaisesRegex(RuntimeError,"simulated disagreement"):
            self.app.audit(1,1)
        self.assertEqual(self.issue()["status"],"DRAFT")
