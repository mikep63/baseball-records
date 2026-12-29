#!/usr/bin/env python3
"""Build lahman.sqlite from the CSV files in data/csv/.

Usage: python3 build_db.py
"""
import csv
import os
import sqlite3
import sys

import outfield

BASE = os.path.dirname(os.path.abspath(__file__))
CSV_DIR = os.path.join(BASE, "data", "csv")
# Baseball-Reference's WAR files, which are deliberately not in data/csv/:
# update_data.py renames that whole directory aside on a Lahman refresh and
# moves the newly-unzipped folder into its place, so anything of ours in there
# would be destroyed once a year. Absent is fine — the app runs without it.
WAR_DIR = os.path.join(BASE, "data", "war")
DB_PATH = os.path.join(BASE, "lahman.sqlite")

# Indexes to create: table -> list of column tuples
INDEXES = {
    "Batting": [("playerID",), ("yearID",), ("yearID", "teamID")],
    "Pitching": [("playerID",), ("yearID",), ("yearID", "teamID")],
    "Fielding": [("playerID",), ("yearID", "teamID")],
    "BattingPost": [("playerID",), ("yearID",)],
    "PitchingPost": [("playerID",), ("yearID",)],
    "FieldingPost": [("playerID",)],
    "Appearances": [("playerID",), ("yearID", "teamID")],
    "People": [("playerID",), ("nameLast",)],
    "Teams": [("yearID",), ("teamID",)],
    "AwardsPlayers": [("playerID",)],
    "AllstarFull": [("playerID",)],
    "HallOfFame": [("playerID",)],
    "Salaries": [("playerID",), ("yearID", "teamID")],
    "AwardsSharePlayers": [("playerID",), ("yearID",)],
    "AwardsShareManagers": [("playerID",), ("yearID",)],
}

# Award voting (1.6): the players' awards and Manager of the Year, which
# Lahman keeps in two tables of the same shape. The app's database carries
# both under this name, so app.py's SQL reads the full and the slim database
# alike.
VOTES_VIEW = """
CREATE VIEW AwardVotes AS
SELECT awardID, yearID, lgID, playerID, pointsWon, pointsMax, votesFirst
FROM AwardsSharePlayers
UNION ALL
SELECT awardID, yearID, lgID, playerID, pointsWon, pointsMax, votesFirst
FROM AwardsShareManagers
"""

# Hall of Fame ballots with a count (1.6): HallOfFame mixes votes with
# committee elections that published none, so a ballot is a row with both
# votes and ballots. The app's database carries exactly these rows under this
# name (build_site.py writes them), so app.py's SQL reads the same everywhere.
BALLOTS_VIEW = """
CREATE VIEW HallOfFameBallots AS
SELECT playerID, yearid, votedBy, category, ballots, needed, votes, inducted
FROM HallOfFame
WHERE votes IS NOT NULL AND ballots > 0
"""

# Career games at the positions Fielding lacks (1.7). build_site.py's
# export_position_games says why only these, and writes the app's table of
# this name by the same rule: a season without a count leaves the career
# without one, except at DH.
POSITION_GAMES_VIEW = """
CREATE VIEW PositionGames AS
SELECT * FROM (
  SELECT playerID, %s, SUM(COALESCE(G_dh, 0)) AS DH, %s
  FROM Appearances GROUP BY playerID)
WHERE NOT (LF IS 0 AND CF IS 0 AND RF IS 0 AND DH IS 0 AND PH IS 0 AND PR IS 0)
""" % tuple(
    ", ".join("CASE WHEN COUNT(%s) = COUNT(*) THEN SUM(%s) END AS %s"
              % (col, col, name) for name, col in group)
    for group in ([("LF", "G_lf"), ("CF", "G_cf"), ("RF", "G_rf")],
                  [("PH", "G_ph"), ("PR", "G_pr")]))


def sniff_types(path, sample_rows=2000):
    """Return per-column SQLite type based on a sample of rows."""
    with open(path, newline="", encoding="utf-8-sig") as f:
        reader = csv.reader(f)
        header = next(reader)
        ncols = len(header)
        is_int = [True] * ncols
        is_real = [True] * ncols
        seen = [False] * ncols
        for i, row in enumerate(reader):
            if i >= sample_rows:
                break
            for c in range(min(ncols, len(row))):
                v = row[c].strip()
                if v == "":
                    continue
                seen[c] = True
                if is_int[c]:
                    try:
                        int(v)
                    except ValueError:
                        is_int[c] = False
                if not is_int[c] and is_real[c]:
                    try:
                        float(v)
                    except ValueError:
                        is_real[c] = False
    types = []
    for c in range(ncols):
        if not seen[c]:
            types.append("TEXT")
        elif is_int[c]:
            types.append("INTEGER")
        elif is_real[c]:
            types.append("REAL")
        else:
            types.append("TEXT")
    return header, types


def load_csv(conn, path):
    table = os.path.splitext(os.path.basename(path))[0]
    header, types = sniff_types(path)
    cols = ", ".join('"%s" %s' % (h, t) for h, t in zip(header, types))
    conn.execute('DROP TABLE IF EXISTS "%s"' % table)
    conn.execute('CREATE TABLE "%s" (%s)' % (table, cols))
    placeholders = ", ".join("?" * len(header))
    ins = 'INSERT INTO "%s" VALUES (%s)' % (table, placeholders)
    with open(path, newline="", encoding="utf-8-sig") as f:
        reader = csv.reader(f)
        next(reader)  # header
        batch = []
        for row in reader:
            # pad/trim ragged rows, convert '' -> None
            row = row[: len(header)] + [""] * (len(header) - len(row))
            batch.append([v if v != "" else None for v in row])
            if len(batch) >= 5000:
                conn.executemany(ins, batch)
                batch = []
        if batch:
            conn.executemany(ins, batch)
    n = conn.execute('SELECT COUNT(*) FROM "%s"' % table).fetchone()[0]
    print("  %-22s %8d rows" % (table, n))
    return table


def fix_outfield_games(conn):
    """Put right the outfield games Lahman counts twice: see outfield.py."""
    def rows(name):
        with open(os.path.join(CSV_DIR, name), newline="",
                  encoding="utf-8-sig") as f:
            yield from csv.DictReader(f)
    fixes = outfield.corrections(rows("Fielding.csv"), rows("Appearances.csv"))
    conn.executemany(
        "UPDATE Fielding SET G = ? WHERE playerID = ? AND yearID = ?"
        " AND teamID = ? AND POS = 'OF'",
        [(games, pid, int(year), team)
         for (pid, year, team), games in fixes.items()])
    print("  Outfield games put right: %d lines" % len(fixes))


def main():
    if not os.path.isdir(CSV_DIR):
        sys.exit("CSV directory not found: %s" % CSV_DIR)
    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)
    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA journal_mode=OFF")
    conn.execute("PRAGMA synchronous=OFF")
    print("Building %s" % DB_PATH)
    for name in sorted(os.listdir(CSV_DIR)):
        if name.endswith(".csv"):
            load_csv(conn, os.path.join(CSV_DIR, name))
    fix_outfield_games(conn)
    if os.path.isdir(WAR_DIR):
        for name in sorted(os.listdir(WAR_DIR)):
            if name.endswith(".csv"):
                load_csv(conn, os.path.join(WAR_DIR, name))
        print("Linking WAR to Lahman...")
        import link_war
        link_war.link(conn)
    else:
        print("No data/war/ — building without WAR (run python3 fetch_war.py).")
    conn.execute(BALLOTS_VIEW)
    conn.execute(VOTES_VIEW)
    conn.execute(POSITION_GAMES_VIEW)
    print("Creating indexes...")
    for table, idxs in INDEXES.items():
        for cols in idxs:
            idx_name = "ix_%s_%s" % (table, "_".join(cols))
            conn.execute(
                'CREATE INDEX IF NOT EXISTS "%s" ON "%s" (%s)'
                % (idx_name, table, ", ".join('"%s"' % c for c in cols))
            )
    conn.execute("ANALYZE")
    conn.commit()
    conn.close()
    size_mb = os.path.getsize(DB_PATH) / 1e6
    print("Done. %s (%.1f MB)" % (DB_PATH, size_mb))


if __name__ == "__main__":
    main()
