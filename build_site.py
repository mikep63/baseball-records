#!/usr/bin/env python3
"""Build the static, serverless site into docs/ (for GitHub Pages / offline PWA).

Exports compact data files from data/csv, copies the frontend from static/,
and generates the PWA pieces (manifest, icons, service worker).

Usage: python3 build_site.py
"""
import csv
import hashlib
import json
import os
import shutil
import struct
import zlib

import ballparks
import franchises
import outfield

BASE = os.path.dirname(os.path.abspath(__file__))
CSV_DIR = os.path.join(BASE, "data", "csv")
DOCS = os.path.join(BASE, "docs")
DATA_OUT = os.path.join(DOCS, "data")

# ------------------------------------------------------------- data exports

def read_csv(name):
    with open(os.path.join(CSV_DIR, name), newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        for row in reader:
            yield row


def write_csv(name, header, rows):
    path = os.path.join(DATA_OUT, name)
    with open(path, "w", newline="", encoding="utf-8") as f:
        # LF, not the csv module's default CRLF: .gitattributes normalizes
        # these to LF on commit, so writing CRLF leaves every exported file
        # showing as modified after each build with no content change.
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)
    print("  %-14s %8d rows  %6.1f KB" % (name, sum(1 for _ in open(path)) - 1,
                                          os.path.getsize(path) / 1024))


def export_franchises():
    """Franchise history, reconstructed from the per-season Teams rows.

    Two files: one listing row per franchise, and the name/location eras
    behind it (kind tells them apart) for the franchise detail page.
    """
    built = franchises.build(list(read_csv("Teams.csv")),
                             list(read_csv("TeamsFranchises.csv")),
                             list(read_csv("Parks.csv")))
    write_csv("franchises.csv",
              ["franchID", "name", "active", "firstYear", "lastYear",
               "seasons", "W", "L", "pennants", "titles", "teamID", "lgID",
               "nameCount", "former"],
              [[s["franchID"], s["name"], s["active"], s["firstYear"],
                s["lastYear"], s["seasons"], s["W"], s["L"], s["pennants"],
                s["titles"], s["teamID"], s["lgID"], s["nameCount"],
                # pipe-joined so the list survives as one CSV field
                "|".join(s["former"])]
               for s in (franchises.summary(f) for f in built)])

    era_rows = []
    for f in built:
        for e in f["eras"]:
            era_rows.append([f["franchID"], "name", e["name"], e["firstYear"],
                             e["lastYear"], e["teamID"], e["lgID"]])
        for l in f["locations"]:
            era_rows.append([f["franchID"], "location", l["location"],
                             l["firstYear"], l["lastYear"], "", ""])
    write_csv("franchise_eras.csv",
              ["franchID", "kind", "label", "firstYear", "lastYear",
               "teamID", "lgID"], era_rows)

    # parkkey identifies the building. Without it a rename is indistinguishable
    # from a move, and the Athletics read as five Oakland grounds.
    write_csv("franchise_parks.csv",
              ["franchID", "parkkey", "park", "alias", "city", "state",
               "firstYear", "lastYear"],
              [[f["franchID"], p["parkkey"], p["park"], p["alias"], p["city"],
                p["state"], p["firstYear"], p["lastYear"]]
               for f in built for p in f["parks"]])


def export_position_games():
    """Career games at the positions Fielding.csv lacks (1.7): the three
    outfield spots, DH, and the two that never take the field.

    Only those. Appearances counts the other positions too, but a few games
    apart from Fielding for one player in ten (Eddie Collins, 2,648 games at
    second against 2,650), and a page showing both would contradict itself.

    A blank is a count Lahman does not have, as opposed to none: pinch
    hitting and running mostly went unrecorded before 1900. One season
    without a count leaves the career without one. The DH is the exception,
    since nobody was one before 1973. A player with neither a game nor a blank
    has no line, so no line means none. The view PositionGames in build_db.py
    is the same sum.
    """
    games = {}
    for r in read_csv("Appearances.csv"):
        mine = games.setdefault(r["playerID"], [0] * len(POSITION_GAMES))
        for i, (name, col) in enumerate(POSITION_GAMES):
            if r[col] == "" and name != "DH":
                mine[i] = None
            elif mine[i] is not None:
                mine[i] += int(r[col] or 0)
    write_csv("positiongames.csv", ["playerID"] + [n for n, _ in POSITION_GAMES],
              [[pid] + ["" if g is None else g for g in mine]
               for pid, mine in sorted(games.items())
               if any(g != 0 for g in mine)])


def export_data():
    check_inputs()
    os.makedirs(DATA_OUT, exist_ok=True)
    print("Exporting data files...")

    # career games from Appearances (for search result ordering)
    career_g = {}
    for r in read_csv("Appearances.csv"):
        try:
            career_g[r["playerID"]] = career_g.get(r["playerID"], 0) + int(r["G_all"] or 0)
        except ValueError:
            pass

    # The full birth and death dates, the place he died and his given name
    # (1.6) follow the original columns, so nothing that reads by position
    # moves.
    write_csv("people.csv",
              ["playerID", "nameFirst", "nameLast", "birthYear", "birthCity",
               "birthState", "birthCountry", "bats", "throws", "height",
               "weight", "debut", "finalGame", "careerG"] + PEOPLE_EXTRA,
              [[r["playerID"], r["nameFirst"], r["nameLast"], r["birthYear"],
                r["birthCity"], r["birthState"], r["birthCountry"], r["bats"],
                r["throws"], r["height"], r["weight"], r["debut"],
                r["finalGame"], career_g.get(r["playerID"], 0)]
               + [r[c] for c in PEOPLE_EXTRA]
               for r in read_csv("People.csv")])

    bat_cols = ["playerID", "yearID", "stint", "teamID", "lgID", "G", "AB",
                "R", "H", "2B", "3B", "HR", "RBI", "SB", "CS", "BB", "SO",
                "HBP", "SH", "SF", "IBB", "GIDP"]
    write_csv("batting.csv", bat_cols,
              [[r[c] for c in bat_cols] for r in read_csv("Batting.csv")])

    pit_cols = ["playerID", "yearID", "stint", "teamID", "lgID", "W", "L",
                "G", "GS", "CG", "SHO", "SV", "IPouts", "H", "ER", "HR",
                "BB", "SO", "GF", "R", "WP", "HBP", "BK", "BFP", "SH", "SF"]
    write_csv("pitching.csv", pit_cols,
              [[r[c] for c in pit_cols] for r in read_csv("Pitching.csv")])

    # Postseason (1.5): one line per player per series, so `round` takes the
    # place of `stint`, and the columns are otherwise the regular season's.
    bat_post_cols = ["playerID", "yearID", "round"] + bat_cols[3:]
    write_csv("battingpost.csv", bat_post_cols,
              [[r[c] for c in bat_post_cols] for r in read_csv("BattingPost.csv")])
    pit_post_cols = ["playerID", "yearID", "round"] + pit_cols[3:]
    write_csv("pitchingpost.csv", pit_post_cols,
              [[r[c] for c in pit_post_cols] for r in read_csv("PitchingPost.csv")])

    # Runners stealing on a catcher and caught by him (1.7) follow the original
    # columns. Lahman fills them in for a few hundred infielders too, with the
    # figures of games they did not catch; those are left behind. The outfield
    # games it counts twice are put right: see outfield.py.
    fld_cols = ["playerID", "yearID", "teamID", "POS", "G", "PO", "A", "E", "DP"]
    fixes = outfield.corrections(read_csv("Fielding.csv"),
                                 read_csv("Appearances.csv"))

    def games(r):
        key = r["playerID"], r["yearID"], r["teamID"]
        return fixes.get(key, r["G"]) if r["POS"] == "OF" else r["G"]
    write_csv("fielding.csv", fld_cols + ["SB", "CS"],
              [[games(r) if c == "G" else r[c] for c in fld_cols]
               + ([r["SB"], r["CS"]] if r["POS"] == "C" else ["", ""])
               for r in read_csv("Fielding.csv")])

    # Postseason fielding (1.7): one line per player, series and position. The
    # stolen bases are blank for nearly all of it, so they stay behind.
    write_csv("fieldingpost.csv", FIELDING_POST_COLS,
              [[r[c] for c in FIELDING_POST_COLS]
               for r in read_csv("FieldingPost.csv")])

    export_position_games()

    # The batting, pitching and fielding columns feed the team boards (1.4).
    team_cols = ["yearID", "lgID", "divID", "teamID", "franchID", "name",
                 "Rank", "G", "W", "L", "R", "RA", "WSWin", "LgWin",
                 "attendance", "AB", "H", "2B", "3B", "HR", "BB", "SO", "SB",
                 "CS", "HBP", "SF", "ER", "CG", "SHO", "SV", "IPouts", "HA",
                 "HRA", "BBA", "SOA", "E", "DP", "FP",
                 # 1.6.2: the code a fan knows (NYY for NYA), shown in place of
                 # teamID; teamID stays the key every link and query uses.
                 "teamIDBR"]
    team_rows = list(read_csv("Teams.csv"))
    write_csv("teams.csv", team_cols,
              [[r[c] for c in team_cols] for r in team_rows])

    # the parks each club played its home games in, most-used first (seq)
    parks = ballparks.season_parks(team_rows, list(read_csv("HomeGames.csv")),
                                   list(read_csv("Parks.csv")))
    write_csv("team_parks.csv", ["yearID", "teamID", "seq", "park"],
              [[year, team, i + 1, name]
               for (year, team), names in sorted(parks.items())
               for i, name in enumerate(names)])

    export_franchises()

    # who ran each club, in the order they held the job that year
    mgr_cols = ["playerID", "yearID", "teamID", "inseason", "G", "W", "L",
                "plyrMgr"]
    write_csv("managers.csv", mgr_cols,
              [[r[c] for c in mgr_cols] for r in read_csv("Managers.csv")])

    write_csv("awards.csv", ["playerID", "awardID", "yearID", "lgID"],
              [[r["playerID"], r["awardID"], r["yearID"], r["lgID"]]
               for r in read_csv("AwardsPlayers.csv")])

    # one row per game, not per season: 1959-1962 had two All-Star games
    write_csv("allstar.csv", ["playerID", "yearID"],
              [[r["playerID"], r["yearID"]] for r in read_csv("AllstarFull.csv")])

    write_csv("hof.csv", ["playerID", "yearid", "votedBy", "category"],
              [[r["playerID"], r["yearid"], r["votedBy"], r["category"]]
               for r in read_csv("HallOfFame.csv") if r["inducted"] == "Y"])

    # Award voting (1.6): everyone who drew a vote for MVP, the Cy Young,
    # Rookie of the Year or Manager of the Year, for the season page's
    # ballots and the player page's finishes. The view AwardVotes in
    # build_db.py is the same union.
    write_csv("awardvotes.csv", AWARD_VOTE_COLS,
              [[r[c] for c in AWARD_VOTE_COLS]
               for name in ("AwardsSharePlayers.csv", "AwardsShareManagers.csv")
               for r in read_csv(name)])

    # Hall of Fame ballots with a count (1.6), elected or not; the view of
    # the same name in build_db.py selects these rows. hof.csv stays the
    # inductions alone, which is what the badge and search read.
    write_csv("hofvotes.csv", HOF_VOTE_COLS,
              [[r[c] for c in HOF_VOTE_COLS] for r in read_csv("HallOfFame.csv")
               if r["votes"].strip() and r["ballots"].strip()
               and int(r["ballots"]) > 0])

    sp_cols = ["yearID", "round", "teamIDwinner", "lgIDwinner", "teamIDloser",
               "lgIDloser", "wins", "losses", "ties"]
    write_csv("seriespost.csv", sp_cols,
              [[r[c] for c in sp_cols] for r in read_csv("SeriesPost.csv")])

PEOPLE_EXTRA = ["birthMonth", "birthDay", "deathYear", "deathMonth",
                "deathDay", "deathCity", "deathState", "deathCountry",
                "nameGiven"]
AWARD_VOTE_COLS = ["awardID", "yearID", "lgID", "playerID", "pointsWon",
                   "pointsMax", "votesFirst"]
FIELDING_POST_COLS = ["playerID", "yearID", "round", "teamID", "POS", "G",
                      "PO", "A", "E", "DP"]
POSITION_GAMES = [("LF", "G_lf"), ("CF", "G_cf"), ("RF", "G_rf"),
                  ("DH", "G_dh"), ("PH", "G_ph"), ("PR", "G_pr")]
HOF_VOTE_COLS = ["playerID", "yearid", "votedBy", "category", "ballots",
                 "needed", "votes", "inducted"]

# Every Lahman column this build reads, by file. A new release that renames a
# file or a column (HallOfFame's yearid has been spelled both ways) would
# otherwise fail halfway through with a bare KeyError, or quietly export
# blanks. Checked before anything is written, so a bad release leaves docs/
# as it was.
REQUIRED_INPUTS = {
    "People.csv": ["playerID", "nameFirst", "nameLast", "birthYear",
                   "birthCity", "birthState", "birthCountry", "bats",
                   "throws", "height", "weight", "debut", "finalGame"]
                  + PEOPLE_EXTRA,
    "Appearances.csv": ["playerID", "yearID", "teamID", "G_all", "G_of",
                        "G_defense"]
                       + [c for _, c in POSITION_GAMES],
    "Batting.csv": ["playerID", "yearID", "stint", "teamID", "lgID", "G",
                    "AB", "R", "H", "2B", "3B", "HR", "RBI", "SB", "CS", "BB",
                    "SO", "HBP", "SH", "SF", "IBB", "GIDP"],
    "Pitching.csv": ["playerID", "yearID", "stint", "teamID", "lgID", "W",
                     "L", "G", "GS", "CG", "SHO", "SV", "IPouts", "H", "ER",
                     "HR", "BB", "SO", "GF", "R", "WP", "HBP", "BK", "BFP",
                     "SH", "SF"],
    "BattingPost.csv": ["playerID", "yearID", "round", "teamID", "lgID"],
    "PitchingPost.csv": ["playerID", "yearID", "round", "teamID", "lgID"],
    "Fielding.csv": ["playerID", "yearID", "teamID", "POS", "G", "PO", "A",
                     "E", "DP", "SB", "CS"],
    "FieldingPost.csv": FIELDING_POST_COLS,
    "Teams.csv": ["yearID", "lgID", "divID", "teamID", "franchID", "name",
                  "Rank", "G", "W", "L", "R", "RA", "WSWin", "LgWin",
                  "attendance", "park", "teamIDBR"],
    "TeamsFranchises.csv": ["franchID"],
    "HomeGames.csv": ["yearkey", "teamkey", "parkkey", "games"],
    "Parks.csv": ["parkkey", "parkname", "parkalias", "city", "state"],
    "Managers.csv": ["playerID", "yearID", "teamID", "inseason", "G", "W",
                     "L", "plyrMgr"],
    "AwardsPlayers.csv": ["playerID", "awardID", "yearID", "lgID"],
    "AwardsSharePlayers.csv": AWARD_VOTE_COLS,
    "AwardsShareManagers.csv": AWARD_VOTE_COLS,
    "AllstarFull.csv": ["playerID", "yearID"],
    "HallOfFame.csv": HOF_VOTE_COLS,
    "SeriesPost.csv": ["yearID", "round", "teamIDwinner", "lgIDwinner",
                       "teamIDloser", "lgIDloser", "wins", "losses", "ties"],
}


def check_inputs(csv_dir=CSV_DIR):
    """Stop with every missing file and column named, before writing.
    update_data.py runs this on a new release's folder before swapping it
    in, so a release this build cannot read never replaces one it can."""
    problems = []
    for name, cols in REQUIRED_INPUTS.items():
        path = os.path.join(csv_dir, name)
        if not os.path.exists(path):
            problems.append("%s: file missing" % name)
            continue
        with open(path, newline="", encoding="utf-8-sig") as f:
            header = next(csv.reader(f), [])
        missing = [c for c in cols if c not in header]
        if missing:
            problems.append("%s: no column %s" % (name, ", ".join(missing)))
    if problems:
        raise SystemExit("build_site.py: the Lahman CSVs in %s are not "
                         "what this build reads:\n  %s"
                         % (csv_dir, "\n  ".join(problems)))


DATA_FILES = ["people.csv", "batting.csv", "pitching.csv", "fielding.csv",
              "battingpost.csv", "pitchingpost.csv",
              "teams.csv", "awards.csv", "allstar.csv", "hof.csv",
              "seriespost.csv", "franchises.csv", "franchise_eras.csv",
              "managers.csv", "franchise_parks.csv", "team_parks.csv",
              "awardvotes.csv", "hofvotes.csv",
              "fieldingpost.csv", "positiongames.csv"]

# ------------------------------------------------------------- icon (pure py)

def make_icon(size, path):
    """Draw a baseball on a green field; write as PNG with no image libs."""
    cx = cy = size / 2.0
    ball_r = size * 0.36
    stitch_r = ball_r * 0.95
    stitch_off = ball_r * 1.35          # stitch-arc circle centers, off-ball
    stitch_w = max(2.0, size * 0.02)
    bg = (11, 61, 46)                   # --green
    white = (250, 247, 240)
    red = (184, 68, 44)                 # --accent

    rows = []
    for y in range(size):
        row = bytearray([0])            # PNG filter byte
        for x in range(size):
            dx, dy = x - cx, y - cy
            d = (dx * dx + dy * dy) ** 0.5
            color = bg
            if d <= ball_r:
                color = white
                for sx in (cx - stitch_off, cx + stitch_off):
                    sd = ((x - sx) ** 2 + dy * dy) ** 0.5
                    if abs(sd - stitch_r) < stitch_w and d < ball_r - 1:
                        color = red
                if ball_r - 1.5 < d:    # soft dark edge
                    color = tuple((c + bg[i]) // 2 for i, c in enumerate(color))
            row += bytes(color)
        rows.append(bytes(row))

    raw = zlib.compress(b"".join(rows), 9)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", ihdr))
        f.write(chunk(b"IDAT", raw))
        f.write(chunk(b"IEND", b""))

# ------------------------------------------------------------- site assembly

def build_site():
    print("Assembling site...")
    shutil.copy(os.path.join(BASE, "static", "style.css"), DOCS)
    shutil.copy(os.path.join(BASE, "static", "app.js"), DOCS)
    shutil.copy(os.path.join(BASE, "static", "api-local.js"), DOCS)

    # Pages runs the branch through Jekyll unless this file is present, and
    # Jekyll drops anything whose name starts with _ or . from the output.
    # Nothing here is named that way today; this keeps it that way if the
    # exports ever grow a directory that is.
    open(os.path.join(DOCS, ".nojekyll"), "w").close()

    with open(os.path.join(BASE, "static", "index.html"), encoding="utf-8") as f:
        html = f.read()
    html = html.replace(
        '<link rel="stylesheet" href="style.css">',
        '<link rel="stylesheet" href="style.css">\n'
        '<link rel="manifest" href="manifest.json">\n'
        '<link rel="apple-touch-icon" href="icon-180.png">')
    html = html.replace(
        '<script src="app.js"></script>',
        '<script src="api-local.js"></script>\n'
        '<script src="app.js"></script>\n'
        '<script>\n'
        "if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');\n"
        '</script>')
    with open(os.path.join(DOCS, "index.html"), "w", encoding="utf-8") as f:
        f.write(html)

    make_icon(180, os.path.join(DOCS, "icon-180.png"))
    make_icon(512, os.path.join(DOCS, "icon-512.png"))

    manifest = {
        "name": "Baseball Records",
        "short_name": "Baseball",
        "start_url": ".",
        "display": "standalone",
        "background_color": "#faf7f0",
        "theme_color": "#0b3d2e",
        "icons": [
            {"src": "icon-180.png", "sizes": "180x180", "type": "image/png"},
            {"src": "icon-512.png", "sizes": "512x512", "type": "image/png"},
        ],
    }
    with open(os.path.join(DOCS, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)

    # version = hash of the data + code, so the service worker refreshes caches.
    # app.js is read from static/ rather than docs/ because the build id gets
    # stamped into the copy below: hashing the stamped file would feed its own
    # output back in and produce a fresh version on every build, even when
    # nothing changed.
    h = hashlib.sha256()
    for name in DATA_FILES:
        with open(os.path.join(DATA_OUT, name), "rb") as f:
            h.update(f.read())
    for path in [os.path.join(DOCS, "index.html"),
                 os.path.join(DOCS, "style.css"),
                 os.path.join(BASE, "static", "app.js"),
                 os.path.join(DOCS, "api-local.js")]:
        with open(path, "rb") as f:
            h.update(f.read())
    version = h.hexdigest()[:12]

    # stamp the build id so a bug report can say which copy it came from
    app_path = os.path.join(DOCS, "app.js")
    with open(app_path, encoding="utf-8") as f:
        app_js = f.read()
    stamped = app_js.replace("const APP_BUILD = 'dev';",
                             "const APP_BUILD = '%s';" % version, 1)
    if stamped == app_js:
        raise SystemExit("build_site.py: APP_BUILD placeholder not found in app.js")
    with open(app_path, "w", encoding="utf-8") as f:
        f.write(stamped)

    assets = (["./", "index.html", "style.css", "app.js", "api-local.js",
               "manifest.json", "icon-180.png", "icon-512.png"]
              + ["data/" + n for n in DATA_FILES])
    sw = """/* generated by build_site.py */
const CACHE = 'baseball-records-%s';
const ASSETS = %s;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) =>
    Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) =>
      hit || fetch(e.request))
  );
});
""" % (version, json.dumps(assets))
    with open(os.path.join(DOCS, "sw.js"), "w") as f:
        f.write(sw)
    print("Site version: %s" % version)


def main():
    os.makedirs(DOCS, exist_ok=True)
    export_data()
    build_site()
    total = sum(os.path.getsize(os.path.join(dp, f))
                for dp, _, fs in os.walk(DOCS) for f in fs)
    print("Done. docs/ is %.1f MB — serve locally with:" % (total / 1e6))
    print("  python3 -m http.server -d docs 8001")


if __name__ == "__main__":
    main()
