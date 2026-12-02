# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }
from genlayer import *
import json
import re

SOURCE = "https://statsapi.mlb.com/api/v1.1/game/"
FIELDS = "?fields=gamePk,gameData,status,abstractGameState,detailedState,teams,away,home,abbreviation,liveData,linescore,innings,num,runs"


def score_vector(value):
    cells = value.split(",")
    if not 1 <= len(cells) <= 30 or any(re.fullmatch(r"0|[1-9][0-9]?", s) is None for s in cells):
        raise gl.vm.UserError("INVALID_RUNS")
    return [int(cell) for cell in cells]


def canonical(payload, game):
    if payload["gamePk"] != game:
        raise ValueError("game mismatch")
    header = payload["gameData"]
    if header["status"]["detailedState"] != "Final":
        raise gl.vm.UserError("GAME_NOT_FINAL")
    official = [[], []]
    abbreviations = [header["teams"][side]["abbreviation"] for side in ("away", "home")]
    for abbreviation in abbreviations:
        if not re.fullmatch(r"[A-Z0-9]{2,4}", abbreviation):
            raise ValueError("invalid team code")
    innings = payload["liveData"]["linescore"]["innings"]
    if not 1 <= len(innings) <= 30:
        raise ValueError("invalid inning count")
    for index, inning in enumerate(innings, 1):
        if inning["num"] != index:
            raise ValueError("unexpected inning number")
        for column, side in enumerate(("away", "home")):
            cell = inning[side].get("runs")
            if cell is None and side == "home" and index == len(innings):
                cell = "X"
            if cell != "X" and (type(cell) is not int or not 0 <= cell <= 99):
                raise ValueError("invalid inning runs")
            official[column].append(cell)
    return json.dumps({"teams": abbreviations, "runs": official}, sort_keys=True)


def draft_runs(away, home):
    rows = [score_vector(away), score_vector(home[:-2]) + ["X"] if home.endswith(",X") else score_vector(home)]
    if len(rows[0]) != len(rows[1]):
        raise gl.vm.UserError("INNING_COUNTS_DIFFER")
    return rows


class Scorepress(gl.Contract):
    sequence: u256
    issues: TreeMap[u256, str]
    versions: TreeMap[str, str]
    owner_games: TreeMap[str, u256]

    def __init__(self):
        self.sequence = u256(0)

    @gl.public.view
    def lookup(self, owner: str, game: int) -> int:
        return int(self.owner_games.get(owner.lower() + ":" + str(game), u256(0)))

    @gl.public.view
    def get_issue(self, issue: int) -> str:
        return self.issues.get(u256(issue), "") if issue > 0 else ""

    @gl.public.view
    def get_version(self, issue: int, version: int) -> str:
        return self.versions.get(f"{issue}:{version}", "")

    @gl.public.write
    def submit(self, game: int, away: str, home: str) -> None:
        if not 1 <= game <= 99999999:
            raise gl.vm.UserError("INVALID_GAME_ID")
        runs = draft_runs(away, home)
        owner = str(gl.message.sender_address).lower()
        key = owner + ":" + str(game)
        if key in self.owner_games:
            raise gl.vm.UserError("ISSUE_ALREADY_EXISTS")
        self.sequence = u256(int(self.sequence) + 1)
        issue = int(self.sequence)
        self.owner_games[key] = self.sequence
        self._save(issue, {"owner": owner, "game": game, "version": 1, "status": "DRAFT"})
        self.versions[f"{issue}:1"] = json.dumps({"draft": runs, "status": "DRAFT"})

    @gl.public.write
    def revise(self, issue: int, away: str, home: str) -> None:
        record = self._load(issue)
        self._owner(record)
        if record["status"] != "CONFLICT":
            raise gl.vm.UserError("NOT_IN_CORRECTION")
        runs = draft_runs(away, home)
        prior = json.loads(self.versions[f'{issue}:{record["version"]}'])
        if runs == prior["draft"]:
            raise gl.vm.UserError("DRAFT_UNCHANGED")
        record["version"] += 1
        record["status"] = "DRAFT"
        self.versions[f'{issue}:{record["version"]}'] = json.dumps({"draft": runs, "status": "DRAFT"})
        self._save(issue, record)

    @gl.public.write
    def audit(self, issue: int, version: int) -> None:
        record = self._load(issue)
        if record["version"] != version or record["status"] != "DRAFT":
            raise gl.vm.UserError("DRAFT_NO_LONGER_CURRENT")
        game = record["game"]

        def observe():
            response = gl.nondet.web.get(SOURCE + str(game) + "/feed/live" + FIELDS)
            if response.status != 200:
                raise gl.vm.UserError("SCORE_SOURCE_UNAVAILABLE")
            try:
                return canonical(json.loads(response.body), game)
            except (ValueError, KeyError, TypeError, AttributeError):
                raise gl.vm.UserError("INVALID_SCORE_SOURCE")

        result = gl.eq_principle.strict_eq(observe)
        official = json.loads(result)
        key = f"{issue}:{version}"
        sheet = json.loads(self.versions[key])
        sheet["official"] = official
        sheet["auditor"] = str(gl.message.sender_address)
        sheet["status"] = "VERIFIED" if sheet["draft"] == official["runs"] else "CONFLICT"
        record["status"] = sheet["status"]
        self.versions[key] = json.dumps(sheet)
        self._save(issue, record)

    @gl.public.write
    def publish(self, issue: int, version: int) -> None:
        record = self._load(issue)
        self._owner(record)
        if record["version"] != version or record["status"] != "VERIFIED":
            raise gl.vm.UserError("VERIFIED_CURRENT_DRAFT_REQUIRED")
        record["status"] = "PUBLISHED"
        record["publisher"] = str(gl.message.sender_address)
        self._save(issue, record)

    def _load(self, issue: int):
        packed = self.get_issue(issue)
        if not packed:
            raise gl.vm.UserError("UNKNOWN_ISSUE")
        return json.loads(packed)

    def _owner(self, record):
        if Address(record["owner"]) != gl.message.sender_address:
            raise gl.vm.UserError("EDITOR_ONLY")

    def _save(self, issue, record):
        self.issues[u256(issue)] = json.dumps(record)
