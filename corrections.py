#!/usr/bin/env python3
"""Where this site departs from Lahman on purpose.

data/csv is Lahman exactly as released, and update_data.py replaces it whole
every year, so a fix made by editing those files would quietly vanish at the
next update. The fixes live here instead and are applied as the data is read:
build_db.py patches lahman.sqlite (what app.py serves) and build_site.py
patches the rows it exports (what the static site and the iOS app read).

Each entry is a judgment about baseball history, not a repair of a typo, so
each says who holds the view it follows.
"""

# The 1901-02 Baltimore Orioles are not the Yankees. Lahman files them under
# NYY, but the American League dropped the Baltimore club after 1902 and
# granted New York a new franchise for 1903; the Yankees count their history
# from 1903, and Baseball-Reference lists the Orioles as their own two-season
# franchise. So the two seasons move to a defunct franchise of their own,
# taking the Baltimore name, record and ballpark off the Yankees' page.
#
# The new franchID reuses the club's teamID, as Baseball-Reference does. It
# is free in Lahman (TeamsFranchises has no BLA) and distinct from BLO, the
# 1882-1899 Orioles, and BAL, today's club, which came from Milwaukee and St.
# Louis.
#
# (teamID, firstYear, lastYear, franchID)
FRANCHISE_MOVES = [
    ("BLA", 1901, 1902, "BLA"),
]

# TeamsFranchises rows for franchises the moves above create.
NEW_FRANCHISES = [
    {"franchID": "BLA", "franchName": "Baltimore Orioles", "active": "N",
     "NAassoc": ""},
]


def _franchise_for(team_id, year):
    for tid, lo, hi, fid in FRANCHISE_MOVES:
        if tid == team_id and lo <= year <= hi:
            return fid
    return None


def teams(rows):
    """Teams rows (dicts from the CSV) with the franchise moves applied."""
    for r in rows:
        try:
            year = int(r.get("yearID") or 0)
        except ValueError:
            year = 0
        fid = _franchise_for((r.get("teamID") or "").strip(), year)
        if fid:
            r = dict(r, franchID=fid)
        yield r


def teams_franchises(rows):
    """TeamsFranchises rows plus the franchises the moves create."""
    seen = set()
    for r in rows:
        seen.add((r.get("franchID") or "").strip())
        yield r
    for f in NEW_FRANCHISES:
        if f["franchID"] not in seen:
            yield dict(f)


def apply_sql(conn):
    """The same corrections, made to a lahman.sqlite already loaded."""
    for tid, lo, hi, fid in FRANCHISE_MOVES:
        conn.execute("UPDATE Teams SET franchID = ? "
                     "WHERE teamID = ? AND yearID BETWEEN ? AND ?",
                     (fid, tid, lo, hi))
    cols = [c[1] for c in conn.execute("PRAGMA table_info(TeamsFranchises)")]
    for f in NEW_FRANCHISES:
        exists = conn.execute("SELECT 1 FROM TeamsFranchises WHERE franchID = ?",
                              (f["franchID"],)).fetchone()
        if exists:
            continue
        conn.execute('INSERT INTO TeamsFranchises (%s) VALUES (%s)'
                     % (", ".join('"%s"' % c for c in cols),
                        ", ".join("?" * len(cols))),
                     [f.get(c) or None for c in cols])
