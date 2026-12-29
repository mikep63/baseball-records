#!/usr/bin/env python3
"""Baseball Records web app over the Lahman database (1871-2025).

Standard library only. Usage:  python3 app.py [port]   (default 8000)
"""
import json
import os
import sqlite3
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

import ballparks
import franchises

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE, "lahman.sqlite")
STATIC = os.path.join(BASE, "static")

# ---------------------------------------------------------------- stat catalog
# expr operates on per-season columns; agg_expr on SUM()ed columns.
BATTING_SUMS = ["G", "AB", "R", "H", "2B", "3B", "HR", "RBI", "SB", "CS",
                "BB", "SO", "IBB", "HBP", "SH", "SF", "GIDP"]
PITCHING_SUMS = ["W", "L", "G", "GS", "CG", "SHO", "SV", "IPouts", "H", "ER",
                 "HR", "BB", "SO", "WP", "HBP", "BFP", "GF", "R", "BK"]

# name -> (label, kind) kind: count = plain summed column, rate = derived
# In the order the stat menu lists them, which is the order a player's batting
# table uses: RBI after hits, the rate stats before the rest.
BATTING_STATS = {
    "G":    "Games", "AB": "At Bats", "R": "Runs", "H": "Hits", "RBI": "RBI",
    "2B":   "Doubles", "3B": "Triples", "HR": "Home Runs",
    "AVG":  "Batting Average", "OBP": "On-Base %", "SLG": "Slugging %",
    "OPS":  "OPS", "SB": "Stolen Bases", "BB": "Walks", "SO": "Strikeouts",
    "TB":   "Total Bases",
}
PITCHING_STATS = {
    "W": "Wins", "L": "Losses", "ERA": "ERA", "G": "Games", "GS": "Starts",
    "CG": "Complete Games", "SHO": "Shutouts", "SV": "Saves",
    "IP": "Innings Pitched", "BB": "Walks", "SO": "Strikeouts",
    "WHIP": "WHIP",
}
# Player fielding boards (1.7): runners against a catcher, then the most games
# at each position.
FIELDING_STATS = {
    "CSPCT": "Caught Stealing %", "CS": "Runners Caught Stealing",
    "SB": "Stolen Bases Allowed",
    "P": "Games at Pitcher", "C": "Games at Catcher",
    "1B": "Games at First Base", "2B": "Games at Second Base",
    "3B": "Games at Third Base", "SS": "Games at Shortstop",
    "LF": "Games in Left Field", "CF": "Games in Center Field",
    "RF": "Games in Right Field", "OF": "Games in the Outfield",
    "DH": "Games at DH", "PH": "Games as Pinch Hitter",
    "PR": "Games as Pinch Runner",
}
RATE_FIELDING = {"CSPCT"}
CATCHING_STATS = {"CSPCT", "CS", "SB"}
# Every catcher season has both counts from 1960. Before that most decades
# lack a third or more of them, so an earlier leader could not be called one,
# and the 1890s, which are complete, had three times the running. A career
# that began before 1960 counts from there.
CATCHING_FROM = 1960
# The percentage needs a catcher's work: 100 games in a 162-game season, in
# proportion for a shorter one, and over a span 100 a year up to 500.
CATCHING_GAMES, CATCHING_GAMES_CAP = 100, 500
# Whole careers only. PositionGames has career sums and no seasons. OF has
# seasons, and outfield.py puts right the ones Lahman counts twice from
# 2023, but in the Negro Leagues it also adds the three spots together with no
# count to put in its place, so a season, league or club board would lean
# their way. The career board's top 50 is the same either way.
FIELDING_CAREER_ONLY = {"LF", "CF", "RF", "OF", "DH", "PH", "PR"}
RATE_BATTING = {"AVG", "OBP", "SLG", "OPS"}
RATE_PITCHING = {"ERA", "WHIP"}
ASCENDING = {"ERA", "WHIP"}  # lower is better

# Leaderboards rank every league in the database, with no whitelist: all 19 of
# them are major-league caliber by SABR's own reckoning (readme2025.txt §1.1).
# That includes the barnstorming clubs filed under IND, EAS, WES, NAC and INT —
# the Cuban X Giants, Philadelphia Giants, Brooklyn Royal Giants and their
# peers — which SABR states were "selected as major league caliber in light of
# the economic and social conditions that forced them to play outside a typical
# league structure". Segregation is why they have no league to be listed under;
# filtering them out would drop 876 players for the shape of their records
# rather than the substance.
#
# Sample size is a separate question, and MIN_SCHEDULE is what answers it.
# A league season too short to establish a rate title sets no rate title: some
# of these clubs have a single recorded game, where 3.1 PA per game is a bar of
# three plate appearances and a 1-for-1 afternoon takes the batting crown. This
# floors that bar, and catches stub seasons in the established leagues too —
# the ECL folded seven games into 1928.
MIN_SCHEDULE = 40

# Schedule length, for the qualifier and the dashboard, measured in games that
# were decided rather than games played. Teams.G counts ties, which were
# replayed rather than settled before lights and are not part of anyone's
# schedule: the 1989 Pirates and Cardinals show G=164 against a 162-game
# season, and the 1904 Athletics G=162 against 154. Taking G would hold those
# leagues to a bar six to eight games too high, which is enough to move a
# batting title — Billy Goodman in 1950 and Rod Carew in 1969 both lose theirs.
DECIDED = "COALESCE(t.W,0) + COALESCE(t.L,0)"

# ---------------------------------------------------------------- postseason
# 1.5: Lahman's BattingPost and PitchingPost, one line per player per series.
# A player's postseason is the sum of its series, as a traded season is the
# sum of its stints, so "1977" on a postseason board is every series that
# October.
#
# Rounds in the order they are played, wild card to final, so a player's
# series read like the bracket. The front ends name them (ROUND_INFO in
# app.js, Baseball.round in the app); this only orders them.
ROUND_ORDER = ("CASE WHEN {c} LIKE '%WC%' THEN 1"
               " WHEN {c} LIKE '%DS%' OR {c} LIKE '%DIV' OR {c} LIKE 'NLP%' THEN 2"
               " WHEN {c} IN ('WS', 'NWS') THEN 4 ELSE 3 END")

# Games each club played that October, from its series. The single-postseason
# qualifier is the official rule's shape -- 3.1 PA or 1 IP per game the club
# played -- since a postseason has no schedule to measure against.
POST_GAMES = """(SELECT yearID, teamID, SUM(g) AS g FROM (
        SELECT yearID, teamIDwinner AS teamID,
               wins + losses + COALESCE(ties, 0) AS g FROM SeriesPost{w}
        UNION ALL
        SELECT yearID, teamIDloser, wins + losses + COALESCE(ties, 0)
          FROM SeriesPost{w})
      GROUP BY yearID, teamID)"""


def post_games(ws=False):
    """POST_GAMES, or on a World Series board the games of that one series."""
    return POST_GAMES.format(w=" WHERE round = 'WS'" if ws else "")

# Floors that bar as MIN_SCHEDULE floors the regular season's. A club out
# after one wild card game sets a bar of four plate appearances, where a
# 4-for-4 night would lead the batting board; five games keeps a sweep's
# regulars (about 16 PA) and drops the one-game cameos.
POST_MIN_GAMES = 5

# Over a span, our own bar as for regular-season careers, scaled to how
# little October there is: 25 PA or 10 IP a year, capped at 100 PA / 40 IP.
POST_PA_PER_YEAR, POST_PA_CAP = 25, 100
POST_IP_PER_YEAR, POST_IP_CAP = 10, 40

# World Series boards (1.5): Lahman's "WS" rounds only, 1884-1890's NL-AA
# series included as Lahman counts them; the Negro League World Series
# ("NWS") is its own round and stays on the all-postseason boards. One
# series a year, so a sweep's four games is the floor, and the span bar is
# half the postseason's: 10 PA or 5 IP a year, capped at 50 PA / 25 IP,
# which keeps Pepper Martin (.418 in 60 PA) on the career average board.
WS_ROUND = "WS"
WS_MIN_GAMES = 4
WS_PA_PER_YEAR, WS_PA_CAP = 10, 50
WS_IP_PER_YEAR, WS_IP_CAP = 5, 25


# The column that must actually have been recorded for a stat to mean anything
# in a given league-season. Stolen bases went unrecorded in 22 league-seasons
# and batter strikeouts in 53; COALESCE then reads every player as zero and
# they all tie, which is how the 1884 Union Association listed 276 stolen-base
# "leaders". Rate stats point at their numerator, since a missing denominator
# already yields NULL and drops out on its own.
BATTING_SOURCE = {
    "G": "G", "AB": "AB", "R": "R", "H": "H", "2B": "2B", "3B": "3B",
    "HR": "HR", "RBI": "RBI", "SB": "SB", "BB": "BB", "SO": "SO",
    "TB": "H", "AVG": "H", "OBP": "H", "SLG": "H", "OPS": "H",
}
PITCHING_SOURCE = {
    "W": "W", "L": "L", "G": "G", "GS": "GS", "CG": "CG", "SHO": "SHO",
    "SV": "SV", "SO": "SO", "BB": "BB", "IP": "IPouts", "ERA": "ER",
    "WHIP": "H",
}


# The two major leagues first, AL then NL, and every other league after them
# alphabetically. Plain alphabetical order put the 1924 Eastern Colored League
# between the AL and the NL. The same order is in static/api-local.js,
# static/app.js and BaseballKit (leagueRank).
LEAGUE_ORDER = "CASE {c} WHEN 'AL' THEN 0 WHEN 'NL' THEN 1 ELSE 2 END, {c}"


# The Negro Leagues as one choice on the Leaders tab: the seven leagues
# Lahman's readme lists as major (via SABR), its three pseudo-leagues of
# barnstorming clubs (EAS, IND, WES), which it calls major league caliber, and
# two small 1907-1909 codes it does not name (NAC, INT). Careers crossed these
# leagues constantly, so a career board needs them together. The same list is
# in static/api-local.js and BaseballKit (negroLeagues).
NEGRO_LEAGUES = ("NNL", "ECL", "ANL", "EWL", "NSL", "NN2", "NAL",
                 "EAS", "IND", "WES", "NAC", "INT")
LEAGUE_GROUPS = {"NEG": NEGRO_LEAGUES}


# ---------------------------------------------------------------- team stats
# Team boards (1.4) rank Lahman's Teams table as published. Its totals differ
# from the sum of the players' lines in a few dozen cases (three home run
# totals, 55 stolen base totals, mostly before 1925), and a team board is
# about the club's own line. Four groups, in menu order. The keys are Teams
# columns, except the rates, which are computed from them.
TEAM_STATS = {
    "batting": {
        "R": "Runs", "H": "Hits", "2B": "Doubles", "3B": "Triples",
        "HR": "Home Runs", "AVG": "Batting Average", "OBP": "On-Base %",
        "SLG": "Slugging %", "SB": "Stolen Bases", "CS": "Caught Stealing",
        "BB": "Walks", "SO": "Strikeouts", "HBP": "Hit by Pitch",
        "SF": "Sacrifice Flies",
    },
    "pitching": {
        "ERA": "ERA", "RA": "Runs Allowed", "ER": "Earned Runs",
        "CG": "Complete Games", "SHO": "Shutouts", "SV": "Saves",
        "IP": "Innings Pitched", "HA": "Hits Allowed",
        "HRA": "Home Runs Allowed", "BBA": "Walks Allowed",
        "SOA": "Pitching Strikeouts",
    },
    "fielding": {"FP": "Fielding %", "E": "Errors", "DP": "Double Plays"},
    "club": {"W": "Wins", "WPCT": "Winning %", "attendance": "Attendance"},
}
TEAM_RATES = {"AVG", "OBP", "SLG", "ERA", "FP", "WPCT"}
TEAM_ASCENDING = {"ERA"}
# Lahman's Teams table has no putouts or assists, so fielding percentage
# can't be totaled over a span. It is ranked season by season only.
TEAM_SEASON_ONLY = {"FP"}
# The column that has to be recorded for a team's figure to count. A NULL is
# a count nobody kept (stolen bases in 141 team seasons, caught stealing in
# over a thousand), never a zero.
TEAM_SOURCE = {"AVG": "H", "OBP": "H", "SLG": "H", "ERA": "ER", "IP": "IPouts",
               "WPCT": "W"}
# Every column a team board reads, summed over a span.
TEAM_SUMS = ["W", "L", "R", "AB", "H", "2B", "3B", "HR", "BB", "SO", "SB",
             "CS", "HBP", "SF", "RA", "ER", "CG", "SHO", "SV", "IPouts", "HA",
             "HRA", "BBA", "SOA", "E", "DP", "attendance"]

# Team postseason boards (1.5). Lahman keeps no team line for October, so a
# club's postseason is built from its players' series lines (BattingPost,
# PitchingPost) and its series (SeriesPost), under the Teams column names so
# team_expr reads it as it reads a season. No fielding: the
# players' lines (FieldingPost, 1.7) are on their pages, not summed by club.
# No complete games or shutouts either: those are credited to one
# pitcher, and a club's combined shutout is nobody's.
TEAM_POST_STATS = {
    "batting": {
        "R": "Runs", "H": "Hits", "2B": "Doubles", "3B": "Triples",
        "HR": "Home Runs", "AVG": "Batting Average", "OBP": "On-Base %",
        "SLG": "Slugging %", "SB": "Stolen Bases", "BB": "Walks",
        "SO": "Strikeouts",
    },
    "pitching": {
        "ERA": "ERA", "RA": "Runs Allowed", "ER": "Earned Runs", "SV": "Saves",
        "IP": "Innings Pitched", "HA": "Hits Allowed",
        "HRA": "Home Runs Allowed", "BBA": "Walks Allowed",
        "SOA": "Pitching Strikeouts",
    },
    "club": {"W": "Wins", "WPCT": "Winning %", "SW": "Series Won"},
}
TEAM_POST_SUMS = ["G", "W", "L", "SW", "R", "AB", "H", "2B", "3B", "HR", "BB",
                  "SO", "SB", "HBP", "SF", "RA", "ER", "SV", "IPouts", "HA",
                  "HRA", "BBA", "SOA"]
# A rate needs a postseason of four games, a sweep, the World Series
# boards' floor: a club out after a one-game wild card hit .400 in it, not
# over an October. Over a span a franchise needs 20 games (10 on the World
# Series board), about five series, before its rate is ranked.
TEAM_POST_MIN_GAMES = 4
TEAM_POST_SPAN_GAMES, TEAM_WS_SPAN_GAMES = 20, 10

# A series is won with more wins than losses: the 1885 and 1890 World Series
# were tied, and Lahman's "winner" of each won nothing.
TEAM_POST_LINES = """(
  SELECT t.yearID, t.teamID, t.franchID, t.lgID, t.name,
         s.G, s.W, s.L, s.SW, b.R, b.AB, b.H, b."2B", b."3B", b.HR, b.BB,
         b.SO, b.SB, b.HBP, b.SF, p.RA, p.ER, p.SV, p.IPouts, p.HA, p.HRA,
         p.BBA, p.SOA
  FROM (SELECT yearID, teamID, SUM(w + l + tie) AS G, SUM(w) AS W,
               SUM(l) AS L, SUM(CASE WHEN w > l THEN 1 ELSE 0 END) AS SW
        FROM (SELECT yearID, teamIDwinner AS teamID, wins AS w, losses AS l,
                     COALESCE(ties, 0) AS tie FROM SeriesPost{w}
              UNION ALL
              SELECT yearID, teamIDloser, losses, wins, COALESCE(ties, 0)
                FROM SeriesPost{w})
        GROUP BY yearID, teamID) s
  JOIN Teams t ON t.yearID = s.yearID AND t.teamID = s.teamID
  LEFT JOIN (SELECT yearID, teamID, SUM(R) AS R, SUM(AB) AS AB, SUM(H) AS H,
                    SUM("2B") AS "2B", SUM("3B") AS "3B", SUM(HR) AS HR,
                    SUM(BB) AS BB, SUM(SO) AS SO, SUM(SB) AS SB,
                    SUM(HBP) AS HBP, SUM(SF) AS SF
             FROM BattingPost{w} GROUP BY yearID, teamID) b
    ON b.yearID = s.yearID AND b.teamID = s.teamID
  LEFT JOIN (SELECT yearID, teamID, SUM(R) AS RA, SUM(ER) AS ER,
                    SUM(SV) AS SV, SUM(IPouts) AS IPouts, SUM(H) AS HA,
                    SUM(HR) AS HRA, SUM(BB) AS BBA, SUM(SO) AS SOA
             FROM PitchingPost{w} GROUP BY yearID, teamID) p
    ON p.yearID = s.yearID AND p.teamID = s.teamID)"""


def team_post_lines(ws=False):
    """Each club's postseason, or its World Series alone."""
    return TEAM_POST_LINES.format(w=" WHERE round = 'WS'" if ws else "")


def team_source(stat):
    return TEAM_SOURCE.get(stat, stat)


def team_expr(stat, p="t"):
    """A team stat over one season's columns or a span's sums. The rates read
    a missing part as zero, as the player rates do. The counts stay NULL
    where nobody recorded them."""
    n = lambda col: 'COALESCE(%s."%s",0)' % (p, col)
    if stat == "AVG":
        return 'CASE WHEN %s > 0 THEN %s*1.0/%s END' % (n("AB"), n("H"), n("AB"))
    if stat == "SLG":
        tb = '(%s + %s + 2*%s + 3*%s)' % (n("H"), n("2B"), n("3B"), n("HR"))
        return 'CASE WHEN %s > 0 THEN %s*1.0/%s END' % (n("AB"), tb, n("AB"))
    if stat == "OBP":
        num = '(%s + %s + %s)' % (n("H"), n("BB"), n("HBP"))
        den = '(%s + %s + %s + %s)' % (n("AB"), n("BB"), n("HBP"), n("SF"))
        return 'CASE WHEN %s > 0 THEN %s*1.0/%s END' % (den, num, den)
    if stat == "ERA":
        return 'CASE WHEN %s > 0 THEN 9.0*%s/(%s/3.0) END' % (
            n("IPouts"), n("ER"), n("IPouts"))
    if stat == "IP":
        return '(%s."IPouts"/3.0)' % p
    if stat == "WPCT":
        return 'CASE WHEN %s + %s > 0 THEN %s*1.0/(%s + %s) END' % (
            n("W"), n("L"), n("W"), n("W"), n("L"))
    if stat == "FP":
        return '%s."FP"' % p
    if stat in TEAM_SUMS or stat in TEAM_POST_SUMS:
        return '%s."%s"' % (p, stat)
    raise ValueError(stat)


def team_cat(cat, stat, post=False):
    stats = TEAM_POST_STATS if post else TEAM_STATS
    if cat not in stats or stat not in stats[cat]:
        raise ValueError("bad stat")


def team_filter(p, lg=None, franch=None):
    """The League and Franchise menus on a team board: the seasons a club
    played in that league, and one franchise across its moves."""
    sql, params = "", []
    if lg:
        codes = LEAGUE_GROUPS.get(lg, (lg,))
        sql += " AND %s.lgID IN (%s)" % (p, ", ".join("?" * len(codes)))
        params += list(codes)
    if franch:
        sql += " AND %s.franchID = ?" % p
        params.append(franch)
    return sql, params


def line_filter(p, lg=None, franch=None):
    """SQL and parameters keeping one league's lines (or a group's) and/or one
    franchise's. Lines, not players: a player traded across leagues or clubs
    counts only what he did in the one asked about."""
    sql, params = "", []
    if lg:
        codes = LEAGUE_GROUPS.get(lg, (lg,))
        sql += " AND %s.lgID IN (%s)" % (p, ", ".join("?" * len(codes)))
        params += list(codes)
    if franch:
        sql += (" AND EXISTS (SELECT 1 FROM Teams ft WHERE ft.yearID = {p}.yearID"
                " AND ft.teamID = {p}.teamID AND ft.franchID = ?)").format(p=p)
        params.append(franch)
    return sql, params


def league_key(lg):
    return ({"AL": 0, "NL": 1}.get(lg, 2), lg or "")


def full_name(p):
    """Display name. 413 players, all from the Negro League records, have no
    first name: plain concatenation makes them NULL in SQL and " Acea" in the
    browser, where both should read "Acea"."""
    return ("TRIM(COALESCE({p}.nameFirst,'') || ' ' || "
            "COALESCE({p}.nameLast,''))").format(p=p)


def has_lg(p):
    """Rows with a league. A blank one would group into a nameless "" league."""
    return "{p}.lgID IS NOT NULL AND {p}.lgID <> ''".format(p=p)

def batting_expr(stat, p="b"):
    """SQL expression for a batting stat over (already aggregated) columns."""
    c = lambda col: 'CAST(%s."%s" AS REAL)' % (p, col)
    n = lambda col: 'COALESCE(%s."%s",0)' % (p, col)
    TB = '(%s + %s + 2*%s + 3*%s)' % (n("H"), n("2B"), n("3B"), n("HR"))
    AB = n("AB")
    OBP_NUM = '(%s + %s + %s)' % (n("H"), n("BB"), n("HBP"))
    OBP_DEN = '(%s + %s + %s + %s)' % (n("AB"), n("BB"), n("HBP"), n("SF"))
    if stat == "TB":
        return TB
    if stat == "AVG":
        return 'CASE WHEN %s > 0 THEN %s*1.0/%s END' % (AB, n("H"), AB)
    if stat == "SLG":
        return 'CASE WHEN %s > 0 THEN %s*1.0/%s END' % (AB, TB, AB)
    if stat == "OBP":
        return 'CASE WHEN %s > 0 THEN %s*1.0/%s END' % (OBP_DEN, OBP_NUM, OBP_DEN)
    if stat == "OPS":
        return ('(CASE WHEN %s > 0 THEN %s*1.0/%s ELSE 0 END + '
                'CASE WHEN %s > 0 THEN %s*1.0/%s ELSE 0 END)'
                % (OBP_DEN, OBP_NUM, OBP_DEN, AB, TB, AB))
    if stat in BATTING_SUMS:
        return n(stat)
    raise ValueError(stat)

def pitching_expr(stat, p="p"):
    n = lambda col: 'COALESCE(%s."%s",0)' % (p, col)
    IP = '(%s/3.0)' % n("IPouts")
    if stat == "IP":
        return IP
    if stat == "ERA":
        return 'CASE WHEN %s > 0 THEN 9.0*%s/%s END' % (n("IPouts"), n("ER"), IP)
    if stat == "WHIP":
        return 'CASE WHEN %s > 0 THEN (%s+%s)*1.0/%s END' % (n("IPouts"), n("BB"), n("H"), IP)
    if stat in PITCHING_SUMS:
        return n(stat)
    raise ValueError(stat)

PA_EXPR = ('(COALESCE(b."AB",0)+COALESCE(b."BB",0)+COALESCE(b."HBP",0)'
           '+COALESCE(b."SH",0)+COALESCE(b."SF",0))')


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def rows_to_dicts(rows):
    return [dict(r) for r in rows]


# ---------------------------------------------------------------- api handlers
def team_codes(conn, year=None):
    """The code a fan knows for each club that Lahman's teamID spells
    otherwise ("1927|NYA" -> "NYY"), from Lahman's teamIDBR (1.6.2).

    teamID stays the key of every link and query; this is only what is
    shown. A club whose code is the same is left out, and a reader falls
    back to teamID, so the map carries 1,395 of the 3,614 team seasons.
    One season's, if `year` is given.
    The year is part of the key because a code is a season's: Washington's
    WAS is the Nationals' WSN now, the Senators' WSH before.
    """
    return {"%d|%s" % (r["yearID"], r["teamID"]): r["teamIDBR"]
            for r in conn.execute(
                'SELECT yearID, teamID, teamIDBR FROM Teams '
                'WHERE teamIDBR IS NOT NULL AND teamIDBR <> teamID '
                'AND (? IS NULL OR yearID = ?)', (year, year))}


def leagues_by_year(conn):
    """The leagues that played each season ("1981" -> ["AL", "NL"]) (1.6.2),
    so the Leaders League menu can offer only those the chosen span had."""
    out = {}
    for r in conn.execute('SELECT DISTINCT yearID, lgID FROM Teams '
                          'WHERE lgID IS NOT NULL ORDER BY yearID, lgID'):
        out.setdefault(str(r["yearID"]), []).append(r["lgID"])
    return out


def api_meta(q, conn):
    yr = conn.execute('SELECT MIN(yearID) lo, MAX(yearID) hi FROM Teams').fetchone()
    return {
        "minYear": yr["lo"], "maxYear": yr["hi"],
        "teamCodes": team_codes(conn),
        "leaguesByYear": leagues_by_year(conn),
        "battingStats": BATTING_STATS, "pitchingStats": PITCHING_STATS,
        "fieldingStats": FIELDING_STATS,
        "fieldingCareerOnly": sorted(FIELDING_CAREER_ONLY),
        "catchingStats": sorted(CATCHING_STATS), "catchingFrom": CATCHING_FROM,
        "rateStats": sorted(RATE_BATTING | RATE_PITCHING | RATE_FIELDING),
        "teamStats": TEAM_STATS, "teamRateStats": sorted(TEAM_RATES),
        "teamPostStats": TEAM_POST_STATS, "managerStats": MANAGER_STATS,
        "managerSpanOnly": sorted(MANAGER_SPAN_ONLY),
        "teamSeasonOnly": sorted(TEAM_SEASON_ONLY),
    }


def api_search(q, conn):
    """Name search, ranked by match quality, then fame, then playing time.

    Career games alone ranks badly. It buries pitchers, who play a fraction of
    the games a position player does — searching "young" put Cy Young fourth,
    behind three journeyman infielders — and it buries Negro League players,
    whose seasons were 60 to 90 games rather than 154, which cost Josh Gibson
    to a pair of Gibsons nobody remembers. Hall of Fame membership corrects
    both, because it does not care how the games were accumulated.

    Match quality comes first regardless: a term buried mid-word ("ruth" in
    Caruthers) should not outrank the players actually named for it.

    Playing time is games in uniform, managed as well as played. Earl Weaver
    never played a major-league game and managed 2,541; counting only the
    playing put him behind every Weaver who batted once.
    """
    term = (q.get("q", [""])[0]).strip()
    if len(term) < 2:
        return {"players": []}
    like = "%" + term.replace(" ", "%") + "%"
    low = term.lower()
    sql = '''
      SELECT p.playerID, p.nameFirst, p.nameLast, p.birthYear,
             p.debut, p.finalGame,
             (SELECT COALESCE(SUM(G_all),0) FROM Appearances a
               WHERE a.playerID = p.playerID) AS careerG,
             (SELECT COALESCE(SUM(G),0) FROM Managers m
               WHERE m.playerID = p.playerID) AS managerG,
             (SELECT MIN(yearID) FROM Managers m
               WHERE m.playerID = p.playerID) AS managedFrom,
             (SELECT MAX(yearID) FROM Managers m
               WHERE m.playerID = p.playerID) AS managedTo,
             CASE WHEN EXISTS(SELECT 1 FROM HallOfFame h
                    WHERE h.playerID = p.playerID AND h.inducted = 'Y')
                  THEN 0 ELSE 1 END AS notHof,
             CASE
               WHEN LOWER(TRIM(COALESCE(p.nameFirst,'') || ' ' ||
                               COALESCE(p.nameLast,''))) = ?
                 OR LOWER(COALESCE(p.nameLast,'')) = ? THEN 0
               WHEN LOWER(COALESCE(p.nameLast,'')) LIKE ? THEN 1
               WHEN LOWER(COALESCE(p.nameFirst,'')) LIKE ?
                 OR LOWER(TRIM(COALESCE(p.nameFirst,'') || ' ' ||
                               COALESCE(p.nameLast,''))) LIKE ? THEN 2
               ELSE 3
             END AS tier
      FROM People p
      WHERE (p.nameFirst || ' ' || p.nameLast) LIKE ? COLLATE NOCASE
         OR p.nameLast LIKE ? COLLATE NOCASE
      ORDER BY tier, notHof, careerG + managerG DESC
      LIMIT 25'''
    args = (low, low, low + "%", low + "%", low + "%", like, like)
    out = []
    for r in conn.execute(sql, args):
        out.append({
            "playerID": r["playerID"],
            "name": ("%s %s" % (r["nameFirst"] or "", r["nameLast"] or "")).strip(),
            "birthYear": r["birthYear"],
            "debut": (r["debut"] or "")[:4],
            "finalGame": (r["finalGame"] or "")[:4],
            "careerG": r["careerG"],
            "managerG": r["managerG"],
            "managedFrom": r["managedFrom"],
            "managedTo": r["managedTo"],
        })
    return {"players": out}


def _lines(table, p, post):
    """The table, the column splitting a year, and the order: regular-season
    lines split by stint, postseason ones (1.5) by series."""
    if post:
        return (table + "Post", "%s.round" % p,
                "%s.yearID, %s, %s.round" % (p, ROUND_ORDER.format(c=p + ".round"), p))
    return table, "%s.stint" % p, "%s.yearID, %s.stint" % (p, p)


def _career_batting(conn, pid, post=False):
    table, split, order = _lines("Batting", "b", post)
    seasons = rows_to_dicts(conn.execute('''
      SELECT b.yearID, %s, b.teamID, b.lgID, b.G, b.AB, b.R, b.H,
             b."2B" AS D2, b."3B" AS D3, b.HR, b.RBI, b.SB, b.CS, b.BB, b.SO,
             b.HBP, b.SH, b.SF, b.IBB, b.GIDP,
             %s AS TB, %s AS AVG, %s AS OBP, %s AS SLG, %s AS OPS
      FROM %s b WHERE b.playerID = ?
      ORDER BY %s''' % (
        split, batting_expr("TB"), batting_expr("AVG"), batting_expr("OBP"),
        batting_expr("SLG"), batting_expr("OPS"), table, order), (pid,)))
    total = conn.execute('''
      SELECT COUNT(DISTINCT b.yearID) AS years, SUM(b.G) G, SUM(b.AB) AB,
             SUM(b.R) R, SUM(b.H) H, SUM(b."2B") D2, SUM(b."3B") D3,
             SUM(b.HR) HR, SUM(b.RBI) RBI, SUM(b.SB) SB, SUM(b.CS) CS,
             SUM(b.BB) BB, SUM(b.SO) SO, SUM(b.HBP) HBP, SUM(b.SH) SH,
             SUM(b.SF) SF, SUM(b.IBB) IBB, SUM(b.GIDP) GIDP
      FROM %s b WHERE b.playerID = ?''' % table, (pid,)).fetchone()
    totals = dict(total) if total and total["G"] else None
    if totals:
        ab = totals["AB"] or 0
        h = totals["H"] or 0
        tb = h + (totals["D2"] or 0) + 2 * (totals["D3"] or 0) + 3 * (totals["HR"] or 0)
        obp_den = ab + (totals["BB"] or 0) + (totals["HBP"] or 0) + (totals["SF"] or 0)
        obp_num = h + (totals["BB"] or 0) + (totals["HBP"] or 0)
        totals["TB"] = tb
        totals["AVG"] = h / ab if ab else None
        totals["SLG"] = tb / ab if ab else None
        totals["OBP"] = obp_num / obp_den if obp_den else None
        if ab:
            totals["OPS"] = (totals["OBP"] or 0) + (totals["SLG"] or 0)
    return seasons, totals


# Opponents' batting average: hits over the at-bats pitched to, which Lahman
# does not record directly. At-bats are batters faced less walks, hit batters
# and sacrifices, and pitchers' sacrifices (SH, SF) were kept only from 1970.
# Where any part is missing the average is NULL (a dash), never an estimate
# with the missing part read as zero: that would run low before 1970 (Gibson's
# 1968 reads .181 against .184 with the sacrifices), and Lahman's own BAOpp is
# stored to two places for those seasons. A career figure needs every season.
OPP_AVG_PARTS = ("BFP", "H", "BB", "HBP", "SH", "SF")
OPP_AB = '(p.BFP - p.BB - p.HBP - p.SH - p.SF)'
OPP_AVG = ('CASE WHEN %s THEN p.H*1.0/%s END'
           % (" AND ".join("p.%s IS NOT NULL" % c for c in OPP_AVG_PARTS)
              + " AND %s > 0" % OPP_AB, OPP_AB))


def _career_pitching(conn, pid, post=False):
    table, split, order = _lines("Pitching", "p", post)
    seasons = rows_to_dicts(conn.execute('''
      SELECT p.yearID, %s, p.teamID, p.lgID, p.W, p.L, p.G, p.GS,
             p.CG, p.SHO, p.SV, ROUND(p.IPouts/3.0, 1) AS IP, p.H, p.ER,
             p.HR, p.BB, p.SO, p.GF, p.R, p.WP, p.HBP, p.BK, p.BFP,
             %s AS ERA, %s AS WHIP, %s AS OppAVG
      FROM %s p WHERE p.playerID = ?
      ORDER BY %s''' % (
        split, pitching_expr("ERA"), pitching_expr("WHIP"), OPP_AVG, table,
        order), (pid,)))
    total = conn.execute('''
      SELECT COUNT(DISTINCT yearID) years, SUM(W) W, SUM(L) L, SUM(G) G,
             SUM(GS) GS, SUM(CG) CG, SUM(SHO) SHO, SUM(SV) SV,
             SUM(IPouts) IPouts, SUM(H) H, SUM(ER) ER, SUM(HR) HR,
             SUM(BB) BB, SUM(SO) SO, SUM(GF) GF, SUM(R) R, SUM(WP) WP,
             SUM(HBP) HBP, SUM(BK) BK, SUM(BFP) BFP,
             SUM(SH) SH, SUM(SF) SF,
             SUM(CASE WHEN %s THEN 1 ELSE 0 END) AS oppGaps
      FROM %s WHERE playerID = ?''' % (" OR ".join(
          "%s IS NULL" % c for c in OPP_AVG_PARTS), table), (pid,)).fetchone()
    totals = dict(total) if total and total["G"] else None
    if totals:
        ipo = totals["IPouts"] or 0
        totals["IP"] = round(ipo / 3.0, 1)
        totals["ERA"] = 9.0 * (totals["ER"] or 0) / (ipo / 3.0) if ipo else None
        totals["WHIP"] = ((totals["BB"] or 0) + (totals["H"] or 0)) / (ipo / 3.0) if ipo else None
        # Only the sums the average needs; SH and SF are not shown on their own.
        gaps, sh, sf = totals.pop("oppGaps"), totals.pop("SH"), totals.pop("SF")
        opp_ab = (None if gaps else
                  totals["BFP"] - totals["BB"] - totals["HBP"] - sh - sf)
        totals["OppAVG"] = totals["H"] / opp_ab if opp_ab and opp_ab > 0 else None
    return seasons, totals


def _position_runs(conn, pid):
    """Primary position per season, collapsed into contiguous runs.

    The career-by-position table says where a player spent his time; this says
    when, which is the part the totals destroy — Yount reads SS 1974-1984 then
    OF 1985-1993 rather than two undated piles of games.

    Only the position he played most that season counts, so a shortstop's one
    inning in the outfield does not break the run. Neither does a season missed
    entirely: Musial went to war in 1945, which is not a position change.
    """
    rows = conn.execute('''
      SELECT yearID, POS FROM (
        SELECT yearID, POS,
               ROW_NUMBER() OVER (PARTITION BY yearID ORDER BY G DESC, POS) rn
        FROM Fielding WHERE playerID = ?)
      WHERE rn = 1 ORDER BY yearID''', (pid,)).fetchall()
    out = []
    for r in rows:
        if out and out[-1]["POS"] == r["POS"]:
            out[-1]["lastYear"] = r["yearID"]
        else:
            out.append({"POS": r["POS"], "firstYear": r["yearID"],
                        "lastYear": r["yearID"]})
    return out


# Every position in the order a scorecard lists them, for a tie in games.
POSITION_ORDER = ["P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "OF",
                  "DH", "PH", "PR"]


def _position_games(conn, pid, fielding):
    """Career games at every position (1.7), the most first.

    Fielding has the infield, the battery and one figure for the outfield;
    PositionGames has the outfield by spot, the DH, and pinch hitting and
    running. The three spots replace OF where they account for it. For 14 or
    so of 8,751 outfielders they fall well short (Jackie Robinson's come to
    151 of 162 games), and OF stands.

    A count nobody kept, pinch hitting before 1900 for the most part, is None
    and comes last: a dash, not a zero. A position never played is left out.
    """
    games = {f["POS"]: f["G"] for f in fielding}
    row = conn.execute("SELECT * FROM PositionGames WHERE playerID = ?",
                       (pid,)).fetchone()
    if row:
        spots = [row["LF"], row["CF"], row["RF"]]
        if (games.get("OF") and None not in spots
                and 100 * sum(spots) >= 95 * games["OF"]):
            del games["OF"]
            games.update((p, g) for p, g in zip(("LF", "CF", "RF"), spots) if g)
        # Fielding has pinch duty for some Negro League players too, and one
        # count is enough: the larger.
        for p in ("DH", "PH", "PR"):
            if row[p] != 0 and (row[p] or 0) >= (games.get(p) or 0):
                games[p] = row[p]
    return [{"POS": p, "G": g} for p, g in sorted(
        games.items(), key=lambda x: (x[1] is None, -(x[1] or 0),
                                      POSITION_ORDER.index(x[0])))]


def _catching(conn, pid):
    """Runners against a catcher (1.7): a line per season and club, and the
    career.

    Lahman has few of these for 1910-1959. A season without a count is None, a
    dash on the page beside the years that have one, and it leaves the career
    without one, since a sum of some seasons would read as all of them: Yogi
    Berra's cover 900 of his 1,699 games.
    """
    def line(r):
        known = r["SB"] is not None and r["CS"] is not None
        tries = r["SB"] + r["CS"] if known else 0
        return dict(r, csPct=r["CS"] / tries if tries else None)

    one = """SUM(G) G,
             CASE WHEN COUNT(SB) = COUNT(*) THEN SUM(SB) END SB,
             CASE WHEN COUNT(CS) = COUNT(*) THEN SUM(CS) END CS
      FROM Fielding WHERE playerID = ? AND POS = 'C'"""
    # Two clubs in a year stay in the order he played for them, the table's.
    seasons = [line(r) for r in conn.execute(
        "SELECT yearID, teamID, %s GROUP BY yearID, teamID"
        " ORDER BY yearID, MIN(rowid)" % one, (pid,))]
    career = conn.execute(
        "SELECT COUNT(DISTINCT yearID) years, %s" % one, (pid,)).fetchone()
    return seasons, line(career) if seasons else None


def _post_fielding(conn, pid):
    """October in the field (1.7): a line per series and position, and the
    career at each position. Lahman gives these by outfield spot."""
    lines = rows_to_dicts(conn.execute(f'''
      SELECT f.yearID, f.round, f.teamID, f.POS, f.G, f.PO, f.A, f.E, f.DP
      FROM FieldingPost f WHERE f.playerID = ?
      ORDER BY f.yearID, {ROUND_ORDER.format(c="f.round")}, f.round,
               f.G DESC, f.POS''', (pid,)))
    totals = rows_to_dicts(conn.execute('''
      SELECT POS, COUNT(DISTINCT yearID) years, COUNT(*) series, SUM(G) G,
             SUM(PO) PO, SUM(A) A, SUM(E) E, SUM(DP) DP
      FROM FieldingPost WHERE playerID = ? GROUP BY POS
      ORDER BY SUM(G) DESC, POS''', (pid,)))
    return lines, totals


# The stint that managed the club in October, for the Managers row m.
#
# Lahman does not say who managed in the postseason, so it is the club's last
# stint of the season, with one exception: a stand-in. When a club has
# clinched, or its manager is suspended or ill, a coach often runs the last
# few games, and Lahman records him as the last manager although the regular
# one is back for October. Joe Torre ran 160 or more games for the Yankees in
# each of 2004-2007, and Willie Randolph, Joe Girardi, Lee Mazzilli and Don
# Mattingly the final one or two; Bobby Cox, Ron Gardenhire, Terry Francona
# and Dusty Baker have seasons like it. So a final stint of fewer than 20
# games that follows the season's first manager hands October back to him.
#
# Two short final stints were real changes, and keep October: Dale Sveum took
# the 2008 Brewers for their last 12 games and the Division Series, and Sandy
# Alomar the 2020 Indians for their last 7 and the Wild Card Series. Where the
# regular manager came back and Lahman says so (Cochrane's 1936 Tigers, a
# third stint), he is the last stint already.
#
# The same rule is in static/api-local.js and BaseballKit's Player.swift.
OCTOBER_MANAGER = """(
  SELECT CASE WHEN l.G < 20 AND l.inseason = 2
               AND NOT (l.yearID = 2008 AND l.teamID = 'MIL')
               AND NOT (l.yearID = 2020 AND l.teamID = 'CLE')
              THEN 1 ELSE l.inseason END
    FROM Managers l
   WHERE l.yearID = m.yearID AND l.teamID = m.teamID
   ORDER BY l.inseason DESC LIMIT 1)"""


def _managing(conn, pid):
    """Every club he ran, one row per stint, and the career it adds up to.

    A stint, not a season: Cochrane ran the 1936 Tigers, handed them to Del
    Baker for 34 games, and came back, so that year is two rows.

    October goes to whoever was in the dugout at the end. The 1978 Yankees'
    title is Bob Lemon's, not Billy Martin's, though Martin ran the first 94
    games; the finish beside each stint is still the club's, since that is the
    only one Lahman records. A stand-in is the exception (OCTOBER_MANAGER).
    """
    rows = rows_to_dicts(conn.execute(f'''
      SELECT m.yearID, m.teamID, t.lgID, t.divID, t.name, m.inseason,
             m.G, m.W, m.L, t.Rank,
             CASE WHEN m.plyrMgr = 'Y' THEN 1 ELSE 0 END AS playerMgr,
             CASE WHEN m.inseason = {OCTOBER_MANAGER}
                  THEN 1 ELSE 0 END AS finished,
             CASE WHEN t.WSWin = 'Y' THEN 1 ELSE 0 END AS wonWS,
             CASE WHEN t.LgWin = 'Y' THEN 1 ELSE 0 END AS wonLg
      FROM Managers m
      LEFT JOIN Teams t ON t.yearID = m.yearID AND t.teamID = m.teamID
      WHERE m.playerID = ? ORDER BY m.yearID, m.inseason''', (pid,)))
    if not rows:
        return [], None
    post = {}
    for r in conn.execute('''
      SELECT s.yearID, s.round, s.teamIDwinner AS tid, 1 AS won
        FROM SeriesPost s JOIN (SELECT DISTINCT yearID, teamID FROM Managers
                                WHERE playerID = ?) m
          ON m.yearID = s.yearID AND m.teamID = s.teamIDwinner
      UNION ALL
      SELECT s.yearID, s.round, s.teamIDloser, 0
        FROM SeriesPost s JOIN (SELECT DISTINCT yearID, teamID FROM Managers
                                WHERE playerID = ?) m
          ON m.yearID = s.yearID AND m.teamID = s.teamIDloser''', (pid, pid)):
        post.setdefault((r["yearID"], r["tid"]), []).append(
            {"round": r["round"], "won": r["won"]})
    for r in rows:
        finished = r.pop("finished")
        r["post"] = (post.get((r["yearID"], r["teamID"]), []) if finished else [])
        if not finished:
            r["wonWS"] = r["wonLg"] = 0
    totals = {
        "years": len({r["yearID"] for r in rows}),
        "G": sum(r["G"] or 0 for r in rows),
        "W": sum(r["W"] or 0 for r in rows),
        "L": sum(r["L"] or 0 for r in rows),
        "pennants": sum(r["wonLg"] for r in rows),
        "titles": sum(r["wonWS"] for r in rows),
    }
    return rows, totals


# The awards Lahman has ballots for, in the order a season page lists them.
AWARD_VOTE_ORDER = ["Most Valuable Player", "Cy Young Award", "Rookie of the Year",
                    "BBWAA Manager of the Year"]

# A finish is counted against the same ballot: the award, the year and the
# league (ML for the years one award covered both). Rank is one more than the
# number who drew more points, so a tie shares its place, as Stargell and
# Hernandez shared the 1979 NL MVP.
AWARD_FINISHES = """
  SELECT a.awardID, a.yearID, a.lgID, a.pointsWon, a.pointsMax, a.votesFirst,
         (SELECT COUNT(*) FROM AwardVotes o
           WHERE o.awardID = a.awardID AND o.yearID = a.yearID
             AND o.lgID = a.lgID AND o.pointsWon > a.pointsWon) + 1 AS rank,
         (SELECT COUNT(*) FROM AwardVotes o
           WHERE o.awardID = a.awardID AND o.yearID = a.yearID
             AND o.lgID = a.lgID AND o.pointsWon = a.pointsWon) > 1 AS tied
  FROM AwardVotes a
  WHERE a.playerID = ?
  ORDER BY a.yearID, a.awardID"""

# A run-off came after the main ballot it settled (1949, 1964, 1967).
HOF_BALLOTS = """
  SELECT yearid, votedBy, ballots, needed, votes, inducted
  FROM HallOfFameBallots
  WHERE playerID = ?
  ORDER BY yearid, votedBy = 'Run Off', votedBy"""


def api_player(pid, conn):
    p = conn.execute('SELECT * FROM People WHERE playerID = ?', (pid,)).fetchone()
    if not p:
        return {"error": "player not found"}
    bio = dict(p)
    batting, batting_tot = _career_batting(conn, pid)
    pitching, pitching_tot = _career_pitching(conn, pid)
    fielding = rows_to_dicts(conn.execute('''
      SELECT POS, COUNT(DISTINCT yearID) years, SUM(G) G, SUM(PO) PO,
             SUM(A) A, SUM(E) E, SUM(DP) DP
      FROM Fielding WHERE playerID = ? GROUP BY POS ORDER BY G DESC''', (pid,)))
    awards = rows_to_dicts(conn.execute('''
      SELECT awardID, yearID, lgID, notes FROM AwardsPlayers
      WHERE playerID = ? ORDER BY yearID''', (pid,)))
    # one row per game: 1959-1962 had two All-Star games a year
    allstar = [r["yearID"] for r in conn.execute(
        'SELECT yearID FROM AllstarFull WHERE playerID = ? ORDER BY yearID', (pid,))]
    hof = conn.execute('''
      SELECT yearid, votedBy, category FROM HallOfFame
      WHERE playerID = ? AND inducted = 'Y' ''', (pid,)).fetchone()
    # Where he finished in each award's voting (1.6), and every Hall of Fame
    # ballot that counted his votes.
    award_votes = rows_to_dicts(conn.execute(AWARD_FINISHES, (pid,)))
    hof_votes = rows_to_dicts(conn.execute(HOF_BALLOTS, (pid,)))
    # His Octobers (1.5): one line per series, and the postseason career.
    post_batting, post_batting_tot = _career_batting(conn, pid, post=True)
    post_pitching, post_pitching_tot = _career_pitching(conn, pid, post=True)
    post_fielding, post_fielding_tot = _post_fielding(conn, pid)
    catching, catching_tot = _catching(conn, pid)
    managing, managing_tot = _managing(conn, pid)
    return {
        "bio": bio,
        "batting": batting, "battingTotals": batting_tot,
        "pitching": pitching, "pitchingTotals": pitching_tot,
        "fielding": fielding, "positions": _position_runs(conn, pid),
        "positionGames": _position_games(conn, pid, fielding),
        "catching": catching, "catchingTotals": catching_tot,
        "managing": managing, "managingTotals": managing_tot,
        "awards": awards, "allstar": allstar,
        "hof": dict(hof) if hof else None,
        "awardVotes": award_votes, "hofVotes": hof_votes,
        "postBatting": post_batting, "postBattingTotals": post_batting_tot,
        "postPitching": post_pitching, "postPitchingTotals": post_pitching_tot,
        "postFielding": post_fielding, "postFieldingTotals": post_fielding_tot,
    }


def api_teams(q, conn):
    year = int(q.get("year", ["0"])[0])
    teams = rows_to_dicts(conn.execute('''
      SELECT yearID, lgID, divID, teamID, name, Rank, G, W, L, R, RA,
             attendance, park,
             CASE WHEN WSWin='Y' THEN 1 ELSE 0 END AS wonWS,
             CASE WHEN LgWin='Y' THEN 1 ELSE 0 END AS wonLg
      FROM Teams WHERE yearID = ?
      ORDER BY %s, divID, Rank, W DESC''' % LEAGUE_ORDER.format(c="lgID"), (year,)))
    return {"teams": teams}


def api_postseason(q, conn):
    year = int(q.get("year", ["0"])[0])
    series = rows_to_dicts(conn.execute('''
      SELECT s.round, s.teamIDwinner, s.lgIDwinner, s.teamIDloser,
             s.lgIDloser, s.wins, s.losses, s.ties,
             (SELECT t.name FROM Teams t
               WHERE t.yearID = s.yearID AND t.teamID = s.teamIDwinner) AS winnerName,
             (SELECT t.name FROM Teams t
               WHERE t.yearID = s.yearID AND t.teamID = s.teamIDloser) AS loserName
      FROM SeriesPost s WHERE s.yearID = ?''', (year,)))
    return {"series": series, "year": year}


# Ballots whose clubs are the ones a man managed, not the ones he played for.
MANAGER_AWARDS = {"BBWAA Manager of the Year"}


def api_awards(q, conn):
    """A season's award ballots (1.6): MVP, Cy Young, Rookie of the Year and
    Manager of the Year, each league's, everyone who drew a vote, most points
    first. Teams are the clubs he played for that year in stint order, so a
    man traded in July reads DET/NYY (1.6.2: the codes a fan knows, not
    Lahman's NYA); for Manager of the Year, the clubs he managed."""
    year = int(q.get("year", ["0"])[0])
    codes = team_codes(conn, year)
    rows = conn.execute('''
      SELECT a.awardID, a.lgID, a.playerID, a.pointsWon, a.pointsMax,
             a.votesFirst, %s AS name
      FROM AwardVotes a LEFT JOIN People pe ON pe.playerID = a.playerID
      WHERE a.yearID = ?
      ORDER BY a.pointsWon DESC, a.playerID''' % full_name("pe"), (year,)).fetchall()
    teams = {}
    for r in conn.execute('''
      SELECT playerID, teamID FROM Batting
      WHERE yearID = ? AND playerID IN
            (SELECT playerID FROM AwardVotes WHERE yearID = ?)
      ORDER BY playerID, stint''', (year, year)):
        clubs = teams.setdefault(r["playerID"], [])
        if r["teamID"] not in clubs:
            clubs.append(r["teamID"])
    managed = {}
    for r in conn.execute('''
      SELECT playerID, teamID FROM Managers
      WHERE yearID = ? AND playerID IN
            (SELECT playerID FROM AwardVotes WHERE yearID = ?)
      ORDER BY playerID, inseason''', (year, year)):
        clubs = managed.setdefault(r["playerID"], [])
        if r["teamID"] not in clubs:
            clubs.append(r["teamID"])
    ballots = {}
    for r in rows:
        ballots.setdefault((r["awardID"], r["lgID"]), []).append(r)

    def order(key):
        award, lg = key
        rank = (AWARD_VOTE_ORDER.index(award) if award in AWARD_VOTE_ORDER
                else len(AWARD_VOTE_ORDER))
        return (rank, award, league_key(lg))

    awards = []
    for key in sorted(ballots, key=order):
        votes = ballots[key]
        most = max((v["pointsMax"] or 0) for v in votes)
        awards.append({
            "awardID": key[0], "lgID": key[1], "pointsMax": most or None,
            "votes": [{
                "playerID": v["playerID"], "name": v["name"],
                "teams": "/".join(codes.get("%d|%s" % (year, t), t)
                                  for t in (managed if key[0] in MANAGER_AWARDS
                                            else teams).get(v["playerID"], [])),
                "pointsWon": v["pointsWon"], "votesFirst": v["votesFirst"],
                "rank": 1 + sum(1 for o in votes if o["pointsWon"] > v["pointsWon"]),
                "tied": sum(1 for o in votes if o["pointsWon"] == v["pointsWon"]) > 1,
                # unrounded: Python and JavaScript round .0625 differently,
                # so the page rounds what it prints
                "share": (v["pointsWon"] / v["pointsMax"]
                          if v["pointsMax"] else None),
            } for v in votes],
        })
    return {"year": year, "awards": awards}


def api_roster(q, conn):
    """A club's season. The batting table leaves out pitchers who did nothing
    on offense (1.4): Lahman's Batting lists every pitcher who appeared, and
    a reliever with 71 games and no plate appearance, run or steal is not a
    hitter. A pitcher who batted or ran stays, and a position player always
    does, an empty line included."""
    year = int(q.get("year", ["0"])[0])
    team = q.get("team", [""])[0]
    batters = rows_to_dicts(conn.execute('''
      SELECT b.playerID, TRIM(COALESCE(pe.nameFirst,'') || ' ' || COALESCE(pe.nameLast,'')) AS name,
             (SELECT f.POS FROM Fielding f
               WHERE f.playerID = b.playerID AND f.yearID = b.yearID
                 AND f.teamID = b.teamID
               ORDER BY f.G DESC LIMIT 1) AS POS,
             SUM(b.G) G, SUM(b.AB) AB, SUM(b.R) R, SUM(b.H) H,
             SUM(b."2B") D2, SUM(b."3B") D3, SUM(b.HR) HR, SUM(b.RBI) RBI,
             SUM(b.SB) SB, SUM(b.CS) CS, SUM(b.BB) BB,
             CASE WHEN SUM(b.AB) > 0
                  THEN SUM(b.H)*1.0/SUM(b.AB) END AS AVG,
             CASE WHEN SUM(COALESCE(b.AB,0) + COALESCE(b.BB,0) + COALESCE(b.HBP,0) + COALESCE(b.SF,0)) > 0
                  THEN SUM(COALESCE(b.H,0) + COALESCE(b.BB,0) + COALESCE(b.HBP,0))*1.0
                       / SUM(COALESCE(b.AB,0) + COALESCE(b.BB,0) + COALESCE(b.HBP,0) + COALESCE(b.SF,0))
                  END AS OBP,
             CASE WHEN SUM(b.AB) > 0
                  THEN SUM(COALESCE(b.H,0) + COALESCE(b."2B",0) + 2*COALESCE(b."3B",0) + 3*COALESCE(b.HR,0))*1.0
                       / SUM(b.AB) END AS SLG,
             CASE WHEN SUM(b.AB) > 0
                  THEN COALESCE(SUM(COALESCE(b.H,0) + COALESCE(b.BB,0) + COALESCE(b.HBP,0))*1.0
                       / NULLIF(SUM(COALESCE(b.AB,0) + COALESCE(b.BB,0) + COALESCE(b.HBP,0) + COALESCE(b.SF,0)), 0), 0)
                       + SUM(COALESCE(b.H,0) + COALESCE(b."2B",0) + 2*COALESCE(b."3B",0) + 3*COALESCE(b.HR,0))*1.0
                       / SUM(b.AB) END AS OPS
      FROM Batting b JOIN People pe ON pe.playerID = b.playerID
      WHERE b.yearID = ? AND b.teamID = ?
      GROUP BY b.playerID
      HAVING NOT (COALESCE(POS, '') = 'P'
        AND SUM(COALESCE(b.AB,0) + COALESCE(b.BB,0) + COALESCE(b.HBP,0)
                + COALESCE(b.SH,0) + COALESCE(b.SF,0)) = 0
        AND SUM(COALESCE(b.R,0)) = 0 AND SUM(COALESCE(b.SB,0)) = 0
        AND SUM(COALESCE(b.CS,0)) = 0)
      ORDER BY SUM(b.AB) DESC, SUM(b.G) DESC''', (year, team)))
    pitchers = rows_to_dicts(conn.execute('''
      SELECT p.playerID, TRIM(COALESCE(pe.nameFirst,'') || ' ' || COALESCE(pe.nameLast,'')) AS name,
             SUM(p.W) W, SUM(p.L) L, SUM(p.G) G, SUM(p.GS) GS,
             SUM(p.SV) SV, ROUND(SUM(p.IPouts)/3.0, 1) AS IP,
             SUM(p.SO) SO, SUM(p.BB) BB,
             CASE WHEN SUM(p.IPouts) > 0
                  THEN 9.0*SUM(p.ER)/(SUM(p.IPouts)/3.0) END AS ERA
      FROM Pitching p JOIN People pe ON pe.playerID = p.playerID
      WHERE p.yearID = ? AND p.teamID = ?
      GROUP BY p.playerID
      ORDER BY SUM(p.IPouts) DESC''', (year, team)))
    trow = conn.execute('SELECT name, W, L, Rank, lgID, divID, franchID, attendance FROM Teams WHERE yearID=? AND teamID=?',
                        (year, team)).fetchone()
    t = dict(trow) if trow else None
    if t:
        # The franchise the club belongs to, under its current name: the
        # 1901 Orioles' page says they became the Yankees, as Lahman files them.
        f = next((x for x in _franchises(conn) if x["franchID"] == t["franchID"]), None)
        t["franchName"] = f["name"] if f else None
    # Who ran the club, in the order they held the job.
    managers = rows_to_dicts(conn.execute('''
      SELECT m.playerID, %s AS name,
             CASE WHEN m.plyrMgr = 'Y' THEN 1 ELSE 0 END AS playerMgr,
             m.G, m.W, m.L
      FROM Managers m JOIN People p ON p.playerID = m.playerID
      WHERE m.yearID = ? AND m.teamID = ? ORDER BY m.inseason''' % full_name("p"),
                                     (year, team)))
    # Every series the club played that October, told from its side: the
    # games are its wins first. Rounds are ranked by whoever displays them.
    postseason = rows_to_dicts(conn.execute('''
      SELECT s.round, 1 AS won, s.teamIDloser AS opponent,
             s.wins, s.losses, s.ties,
             (SELECT t.name FROM Teams t WHERE t.yearID = s.yearID
                 AND t.teamID = s.teamIDloser) AS opponentName
        FROM SeriesPost s WHERE s.yearID = ? AND s.teamIDwinner = ?
      UNION ALL
      SELECT s.round, 0, s.teamIDwinner, s.losses, s.wins, s.ties,
             (SELECT t.name FROM Teams t WHERE t.yearID = s.yearID
                 AND t.teamID = s.teamIDwinner)
        FROM SeriesPost s WHERE s.yearID = ? AND s.teamIDloser = ?''',
                                       (year, team, year, team)))
    return {"team": t, "managers": managers, "postseason": postseason,
            "parks": _season_parks(conn).get((year, team), []),
            "teamStats": _team_ranks(_team_year(conn, year, ROSTER_TEAM_STATS),
                                     team),
            "batters": batters, "pitchers": pitchers}


# The two Triple Crowns, which is what a season is remembered by. Deliberately
# not the full stat catalogue — the Leaders tab is there for that, and this
# panel earns its place by being glanceable.
DASHBOARD_STATS = [("batting", "AVG"), ("batting", "HR"), ("batting", "RBI"),
                ("pitching", "W"), ("pitching", "ERA"), ("pitching", "SO")]


def _dashboard_top(rows, value_of, qualifies, ascending=False):
    """Leader(s) of one stat in one league, keeping ties together."""
    best, winners = None, []
    for r in rows:
        if not qualifies(r):
            continue
        v = value_of(r)
        if v is None:
            continue
        v = round(v, 9)
        if best is None or (v < best if ascending else v > best):
            best, winners = v, [r]
        elif v == best:
            winners.append(r)
    return best, winners


def api_season_leaders(q, conn):
    """Every league's leaders for one season, for the Seasons tab panel."""
    year = int(q.get("year", ["0"])[0])
    games = {r["lgID"]: r["g"] for r in conn.execute(
        'SELECT lgID, MAX(%s) g FROM Teams t WHERE t.yearID = ? AND %s '
        'GROUP BY lgID' % (DECIDED, has_lg("t")), (year,))}
    if not games:
        return {"year": year, "leagues": []}

    bat = rows_to_dicts(conn.execute('''
      SELECT b.lgID, b.playerID, TRIM(COALESCE(pe.nameFirst,'') || ' ' || COALESCE(pe.nameLast,'')) AS name,
             MIN(b.teamID) AS teamID, SUM(b.H) H, SUM(b.AB) AB,
             SUM(b.HR) HR, SUM(b.RBI) RBI,
             SUM(COALESCE(b.AB,0)+COALESCE(b.BB,0)+COALESCE(b.HBP,0)
                 +COALESCE(b.SH,0)+COALESCE(b.SF,0)) AS PA
      FROM Batting b JOIN People pe ON pe.playerID = b.playerID
      WHERE b.yearID = ? AND %s
      GROUP BY b.lgID, b.playerID''' % has_lg("b"), (year,)))
    pit = rows_to_dicts(conn.execute('''
      SELECT p.lgID, p.playerID, TRIM(COALESCE(pe.nameFirst,'') || ' ' || COALESCE(pe.nameLast,'')) AS name,
             MIN(p.teamID) AS teamID, SUM(p.W) W, SUM(p.SO) SO,
             SUM(p.IPouts) AS IPouts, SUM(p.ER) ER
      FROM Pitching p JOIN People pe ON pe.playerID = p.playerID
      WHERE p.yearID = ? AND %s
      GROUP BY p.lgID, p.playerID''' % has_lg("p"), (year,)))

    by_lg = {}
    for r in bat:
        by_lg.setdefault(r["lgID"], ([], []))[0].append(r)
    for r in pit:
        by_lg.setdefault(r["lgID"], ([], []))[1].append(r)

    clubs = _team_year(conn, year, TEAM_TILES)
    leagues = []
    for lg in sorted(games, key=league_key):
        rows_b, rows_p = by_lg.get(lg, ([], []))
        bar = max(games[lg] or 0, MIN_SCHEDULE)
        tiles = []
        for cat, stat in DASHBOARD_STATS:
            if cat == "batting":
                if stat == "AVG":
                    value_of = lambda r: (r["H"] / r["AB"]) if r["AB"] else None
                    qualifies = lambda r: (r["PA"] or 0) >= 3.1 * bar
                else:
                    value_of = lambda r, s=stat: r[s]
                    qualifies = lambda r: True
                best, who = _dashboard_top(rows_b, value_of, qualifies)
                label = BATTING_STATS[stat]
            else:
                if stat == "ERA":
                    value_of = (lambda r: 9.0 * (r["ER"] or 0) / (r["IPouts"] / 3.0)
                                if r["IPouts"] else None)
                    qualifies = lambda r: (r["IPouts"] or 0) / 3.0 >= bar
                else:
                    value_of = lambda r, s=stat: r[s]
                    qualifies = lambda r: True
                best, who = _dashboard_top(rows_p, value_of, qualifies,
                                        ascending=(stat in ASCENDING))
                label = PITCHING_STATS[stat]
            # A column the league never kept reads as zero for everyone and
            # ties the whole roster — 1903 Eastern Independent Clubs had 24
            # home run "leaders" on nothing. Say it was not recorded instead.
            src = (BATTING_SOURCE if cat == "batting" else PITCHING_SOURCE)[stat]
            pool = rows_b if cat == "batting" else rows_p
            recorded = any(r[src] is not None for r in pool)
            if not recorded or (best == 0 and stat not in ASCENDING):
                best, who, recorded = None, [], False
            tiles.append({
                "cat": cat, "stat": stat, "label": label, "value": best,
                "recorded": recorded,
                "leaders": [{"playerID": r["playerID"], "name": r["name"],
                             "teamID": r["teamID"]} for r in who[:3]],
                "tied": len(who),
            })
        leagues.append({"lgID": lg, "games": games[lg], "tiles": tiles,
                        "teamTiles": _team_tiles([c for c in clubs
                                                  if c["lgID"] == lg])})
    return {"year": year, "leagues": leagues}


# Franchise history costs a full pass over Teams to build, and the database
# is read-only while the server runs, so build it once.
_FRANCHISES = None


def _franchises(conn):
    global _FRANCHISES
    if _FRANCHISES is None:
        _FRANCHISES = franchises.build(
            rows_to_dicts(conn.execute(
                'SELECT franchID, yearID, teamID, lgID, name, park, W, L, WSWin, '
                'LgWin FROM Teams')),
            rows_to_dicts(conn.execute(
                'SELECT franchID, franchName, active FROM TeamsFranchises')),
            rows_to_dicts(conn.execute(
                'SELECT parkname, parkalias, city, state FROM Parks')))
    return _FRANCHISES


# The parks each club played its home games in, built once for the same
# reason as franchise history: a pass over Teams and HomeGames.
_SEASON_PARKS = None


def _season_parks(conn):
    global _SEASON_PARKS
    if _SEASON_PARKS is None:
        _SEASON_PARKS = ballparks.season_parks(
            rows_to_dicts(conn.execute('SELECT yearID, teamID, park FROM Teams')),
            rows_to_dicts(conn.execute(
                'SELECT yearkey, teamkey, parkkey, games FROM HomeGames')),
            rows_to_dicts(conn.execute('SELECT parkkey, parkname FROM Parks')))
    return _SEASON_PARKS


def api_franchises(q, conn):
    return {"franchises": [franchises.summary(f) for f in _franchises(conn)]}


def api_franchise(fid, conn):
    f = next((x for x in _franchises(conn) if x["franchID"] == fid), None)
    if not f:
        return {"error": "franchise not found"}
    seasons = rows_to_dicts(conn.execute('''
      SELECT yearID, teamID, lgID, divID, name, Rank, G, W, L, R, RA,
             CASE WHEN WSWin='Y' THEN 1 ELSE 0 END AS wonWS,
             CASE WHEN LgWin='Y' THEN 1 ELSE 0 END AS wonLg
      FROM Teams WHERE franchID = ? ORDER BY yearID''', (fid,)))
    # who ran the club, in the order they held the job — 516 seasons had two
    # managers and one had nine, so this is a list rather than a name
    mgrs = {}
    for r in conn.execute('''
      SELECT m.yearID, m.teamID, m.playerID, m.plyrMgr, m.W, m.L, %s AS name
      FROM Managers m JOIN People p ON p.playerID = m.playerID
      JOIN Teams t ON t.yearID = m.yearID AND t.teamID = m.teamID
      WHERE t.franchID = ? ORDER BY m.yearID, m.inseason''' % full_name("p"),
                          (fid,)):
        mgrs.setdefault((r["yearID"], r["teamID"]), []).append(
            {"playerID": r["playerID"], "name": r["name"],
             "playerMgr": r["plyrMgr"] == "Y", "W": r["W"], "L": r["L"]})
    # every series the club played that October. The rounds are sent raw and
    # ranked in the browser, which already orders them for the postseason
    # bracket — duplicating that ordering here would be a second copy to drift.
    post = {}
    for r in conn.execute('''
      SELECT s.yearID, s.round, s.teamIDwinner AS tid, 1 AS won
        FROM SeriesPost s JOIN Teams t
          ON t.yearID = s.yearID AND t.teamID = s.teamIDwinner
        WHERE t.franchID = ?
      UNION ALL
      SELECT s.yearID, s.round, s.teamIDloser, 0
        FROM SeriesPost s JOIN Teams t
          ON t.yearID = s.yearID AND t.teamID = s.teamIDloser
        WHERE t.franchID = ?''', (fid, fid)):
        post.setdefault((r["yearID"], r["tid"]), []).append(
            {"round": r["round"], "won": r["won"]})
    for s_ in seasons:
        s_["managers"] = mgrs.get((s_["yearID"], s_["teamID"]), [])
        s_["post"] = post.get((s_["yearID"], s_["teamID"]), [])
    return {"franchise": franchises.summary(f), "eras": f["eras"],
            "locations": f["locations"], "parks": f["parks"],
            "seasons": seasons}


def _leaders(conn, cat, stat, y0, y1, limit=10, per_season=False, lg=None,
             franch=None, post=False, ws=False):
    """Leader query. per_season=True ranks individual seasons; else aggregates the span.

    lg keeps one league's lines only (or a group's, see LEAGUE_GROUPS): a
    season tile names a league's leader, so the board it opens ranks that
    league, and a player traded across leagues counts only his line in it, as
    the tile does. franch keeps one franchise's lines, across its moves.

    post ranks postseason lines (1.5); per_season is then one October.
    ws, with post, keeps the World Series lines only."""
    if cat == "fielding":
        if post:
            raise ValueError("no postseason fielding board")
        return _fielding_leaders(conn, stat, y0, y1, limit, per_season, lg, franch)
    if cat == "pitching":
        if stat not in PITCHING_STATS:
            raise ValueError("bad stat")
        table, prefix = ("PitchingPost" if post else "Pitching"), "p"
        expr_fn, sums = pitching_expr, PITCHING_SUMS
        is_rate = stat in RATE_PITCHING
    else:
        if stat not in BATTING_STATS:
            raise ValueError("bad stat")
        table, prefix = ("BattingPost" if post else "Batting"), "b"
        expr_fn, sums = batting_expr, BATTING_SUMS
        is_rate = stat in RATE_BATTING
    order = "ASC" if stat in ASCENDING else "DESC"

    if per_season:
        group = '%s.playerID, %s.yearID' % (prefix, prefix)
    else:
        group = '%s.playerID' % prefix
    sum_cols = ", ".join('SUM({p}."{c}") AS "{c}"'.format(p=prefix, c=c) for c in sums)

    # Games the player's own league played, for the rate-stat qualifier
    # below. A player traded across leagues mid-season has no single league,
    # so he is held to the longest schedule he appeared in — exact for the
    # overwhelming majority, conservative for the rare crossover.
    #
    # The schedules are joined once rather than looked up line by line: a
    # subquery per line made the all-time batting average board take half a
    # second (1.4). A league with no clubs that year joins nothing, as the
    # lookup found nothing, and falls back to the year's longest schedule.
    lg_games, schedules = "", ""
    if is_rate and per_season and post:
        # The games his club played that October, from its series.
        lg_games = ",\n             MAX(pg.g) AS lgGames"
        schedules = """
      LEFT JOIN {g} pg ON pg.yearID = {p}.yearID AND pg.teamID = {p}.teamID""".format(
            g=post_games(ws), p=prefix)
    elif is_rate and per_season:
        lg_games = ",\n             MAX(COALESCE(lgs.g, yrs.g)) AS lgGames"
        schedules = """
      LEFT JOIN (SELECT yearID, lgID, MAX({d}) AS g FROM Teams t
                 GROUP BY yearID, lgID) lgs
        ON lgs.yearID = {p}.yearID AND lgs.lgID = {p}.lgID
      LEFT JOIN (SELECT yearID, MAX({d}) AS g FROM Teams t GROUP BY yearID) yrs
        ON yrs.yearID = {p}.yearID""".format(d=DECIDED, p=prefix)

    inner = '''
      SELECT {p}.playerID AS playerID, {year_col} AS yearID,
             COUNT(DISTINCT {p}.yearID) AS nyears,
             MIN({p}.yearID) AS firstYear, MAX({p}.yearID) AS lastYear,
             COUNT(DISTINCT {p}.teamID) AS nteams,
             MIN({p}.teamID) AS teamID, {sums}{lg}
      FROM {table} {p}{schedules}
      WHERE {p}.yearID BETWEEN ? AND ?{ws}{lg_filter}
      GROUP BY {group}'''.format(lg_filter=line_filter(prefix, lg, franch)[0],
        ws=(" AND %s.round = '%s'" % (prefix, WS_ROUND)) if post and ws else "",
        p=prefix, year_col=('%s.yearID' % prefix) if per_season else 'NULL',
        sums=sum_cols, lg=lg_games, table=table, group=group,
        schedules=schedules)

    # Qualifiers for rate stats (min playing time). Single seasons follow the
    # official rule — 3.1 PA (or 1 IP) per game the player's league played.
    # Measuring against the whole year instead holds a short-schedule league
    # to a longer one's bar: in 1924 the Negro Leagues played ~80 games to the
    # AL's 157, so nobody in them could ever qualify, and in strike-shortened
    # 1994 it cost Steve Ontiveros the AL ERA title he actually won.
    #
    # MIN_SCHEDULE floors that bar. Some Lahman "leagues" are barnstorming
    # fragments of a handful of recorded games, where 3.1 per game is a bar
    # of three plate appearances and a 1-for-1 day wins the batting title.
    # The recognised Negro major leagues all played 40+, so the floor leaves
    # them on the real rule and only bites the fragments.
    qual = ""
    ws = post and ws
    bar = 'MAX(x.lgGames, %d)' % (WS_MIN_GAMES if ws else
                                  POST_MIN_GAMES if post else MIN_SCHEDULE)
    years = y1 - y0 + 1
    if is_rate:
        if cat == "batting":
            pa = ('(COALESCE(x."AB",0)+COALESCE(x."BB",0)+COALESCE(x."HBP",0)'
                  '+COALESCE(x."SH",0)+COALESCE(x."SF",0))')
            if per_season:
                qual = 'AND %s >= 3.1 * %s' % (pa, bar)
            else:
                # not the official rule: a span-length heuristic of our own
                min_pa = (min(WS_PA_CAP, WS_PA_PER_YEAR * years) if ws
                          else min(POST_PA_CAP, POST_PA_PER_YEAR * years) if post
                          else min(3000, 400 * years))
                qual = 'AND %s >= %d' % (pa, min_pa)
        else:
            if per_season:
                qual = 'AND COALESCE(x."IPouts",0)/3.0 >= %s' % bar
            else:
                min_ip = (min(WS_IP_CAP, WS_IP_PER_YEAR * years) if ws
                          else min(POST_IP_CAP, POST_IP_PER_YEAR * years) if post
                          else min(1000, 130 * years))
                qual = 'AND COALESCE(x."IPouts",0)/3.0 >= %d' % min_ip

    # A postseason is short enough that values tie in heaps -- a 0.00 ERA in
    # dozens of Octobers -- so there the larger body of work ranks first.
    tiebreak = ""
    if post:
        tiebreak = ('COALESCE(x."IPouts",0) DESC, ' if cat == "pitching" else
                    '(COALESCE(x."AB",0)+COALESCE(x."BB",0)+COALESCE(x."HBP",0)'
                    '+COALESCE(x."SH",0)+COALESCE(x."SF",0)) DESC, ')

    expr = expr_fn(stat, "x")
    sql = '''
      SELECT x.*, %s AS value, TRIM(COALESCE(pe.nameFirst,'') || ' ' || COALESCE(pe.nameLast,'')) AS name
      FROM (%s) x
      JOIN People pe ON pe.playerID = x.playerID
      WHERE %s IS NOT NULL %s
      ORDER BY value %s, %sx.playerID
      LIMIT ?''' % (expr, inner, expr, qual, order, tiebreak)
    params = [y0, y1] + line_filter(prefix, lg, franch)[1] + [limit]
    rows = rows_to_dicts(conn.execute(sql, params))
    return rows


def _fielding_value(stat, p):
    """A fielding board's figure over summed rows. A catcher's counts need
    every row in the sum to have one."""
    if stat not in CATCHING_STATS:
        return "%s.G" % p
    known = {c: "{p}.n{c} = {p}.n".format(p=p, c=c) for c in ("SB", "CS")}
    if stat == "CSPCT":
        return ("CASE WHEN {a} AND {b} AND {p}.SB + {p}.CS > 0"
                " THEN {p}.CS*1.0/({p}.SB + {p}.CS) END").format(
                    a=known["SB"], b=known["CS"], p=p)
    return "CASE WHEN %s THEN %s.%s END" % (known[stat], p, stat)


FIELDING_SUMS = """SUM(f.G) AS G, SUM(f.SB) AS SB, SUM(f.CS) AS CS,
             COUNT(*) AS n, COUNT(f.SB) AS nSB, COUNT(f.CS) AS nCS"""
# Games of the season a catcher must have caught, in 162nds of 100.
CATCHING_SEASON_BAR = "{p}.G*162 >= %d*MIN({g}, 162)" % CATCHING_GAMES


def _fielding_leaders(conn, stat, y0, y1, limit, per_season=False, lg=None,
                      franch=None):
    """Player fielding boards (1.7), rows as _leaders gives them. League and
    franchise come from the club's Teams row."""
    if stat not in FIELDING_STATS:
        raise ValueError("bad stat")
    name = full_name("pe")
    if stat in FIELDING_CAREER_ONLY:
        lo, hi = conn.execute("SELECT MIN(yearID), MAX(yearID) FROM Teams").fetchone()
        if per_season or lg or franch or y0 > lo or y1 < hi:
            raise ValueError("whole careers only")
        source = ("SELECT playerID, SUM(G) AS value FROM Fielding"
                  " WHERE POS = 'OF' GROUP BY playerID" if stat == "OF" else
                  "SELECT playerID, %s AS value FROM PositionGames" % stat)
        # The years are the whole career's, not the years at the position.
        return rows_to_dicts(conn.execute(f"""
          SELECT x.playerID, NULL AS yearID, NULL AS nyears,
                 (SELECT MIN(yearID) FROM Batting b WHERE b.playerID = x.playerID) AS firstYear,
                 (SELECT MAX(yearID) FROM Batting b WHERE b.playerID = x.playerID) AS lastYear,
                 0 AS nteams, NULL AS teamID, x.value, {name} AS name
          FROM (SELECT * FROM ({source}) WHERE value > 0
                ORDER BY value DESC, playerID LIMIT ?) x
          JOIN People pe ON pe.playerID = x.playerID
          ORDER BY x.value DESC, x.playerID""", (limit,)))
    catching = stat in CATCHING_STATS
    if catching:
        y0 = max(y0, CATCHING_FROM)
    value = _fielding_value(stat, "x")
    schedule = lg_games = qual = ""
    if stat in RATE_FIELDING:
        if per_season:
            lg_games = ", MAX(s.g) AS lgGames"
            schedule = f"""
          JOIN (SELECT yearID, lgID, MAX({DECIDED}) AS g FROM Teams t
                GROUP BY yearID, lgID) s ON s.yearID = t.yearID AND s.lgID = t.lgID"""
            qual = " AND " + CATCHING_SEASON_BAR.format(p="x", g="x.lgGames")
        else:
            qual = " AND x.G >= %d" % min(CATCHING_GAMES_CAP,
                                          CATCHING_GAMES * (y1 - y0 + 1))
    else:
        qual = " AND %s > 0" % value   # a board of zeros ranks nobody
    filt, fparams = team_filter("t", lg, franch)
    return rows_to_dicts(conn.execute(f"""
      SELECT x.playerID, x.yearID, x.nyears, x.firstYear, x.lastYear, x.nteams,
             x.teamID, x.G, {value} AS value, {name} AS name
      FROM (SELECT f.playerID, {"f.yearID" if per_season else "NULL"} AS yearID,
                   COUNT(DISTINCT f.yearID) AS nyears,
                   MIN(f.yearID) AS firstYear, MAX(f.yearID) AS lastYear,
                   COUNT(DISTINCT f.teamID) AS nteams, MIN(f.teamID) AS teamID,
                   {FIELDING_SUMS}{lg_games}
            FROM Fielding f
            JOIN Teams t ON t.yearID = f.yearID AND t.teamID = f.teamID{schedule}
            WHERE f.POS = ? AND f.yearID BETWEEN ? AND ?{filt}
            GROUP BY {"f.playerID, f.yearID" if per_season else "f.playerID"}) x
      JOIN People pe ON pe.playerID = x.playerID
      WHERE {value} IS NOT NULL{qual}
      ORDER BY value DESC, x.G DESC, x.playerID{", x.yearID" if per_season else ""}
      LIMIT ?""", ["C" if catching else stat, y0, y1] + fparams + [limit]))


def _fielding_history(conn, stat, y0, y1, lg=None, franch=None):
    """Each league's leader every year on a fielding board (1.7), newest
    first, a shared lead kept shared: api_history's rows."""
    if stat not in FIELDING_STATS or stat in FIELDING_CAREER_ONLY:
        raise ValueError("bad stat")
    catching = stat in CATCHING_STATS
    if catching:
        y0 = max(y0, CATCHING_FROM)
    value = _fielding_value(stat, "v")
    qual = (" AND " + CATCHING_SEASON_BAR.format(p="v", g="v.lgGames")
            if stat in RATE_FIELDING else "")
    filt, fparams = team_filter("t", lg, franch)
    out = []
    for r in conn.execute(f"""
      WITH v AS (
        SELECT f.yearID, t.lgID, f.playerID, MIN(f.teamID) AS teamID,
               {FIELDING_SUMS}, s.g AS lgGames
        FROM Fielding f
        JOIN Teams t ON t.yearID = f.yearID AND t.teamID = f.teamID
        JOIN (SELECT yearID, lgID, MAX({DECIDED}) AS g FROM Teams t
              GROUP BY yearID, lgID) s ON s.yearID = t.yearID AND s.lgID = t.lgID
        WHERE f.POS = ? AND f.yearID BETWEEN ? AND ? AND {has_lg("t")}{filt}
        GROUP BY f.yearID, t.lgID, f.playerID),
      ranked AS (
        SELECT v.yearID, v.lgID, v.playerID, v.teamID, ROUND({value}, 9) AS value,
               RANK() OVER (PARTITION BY v.yearID, v.lgID
                            ORDER BY ROUND({value}, 9) DESC) AS rnk
        FROM v WHERE {value} IS NOT NULL{qual})
      SELECT r.*, {full_name("pe")} AS name
      FROM ranked r JOIN People pe ON pe.playerID = r.playerID
      WHERE r.rnk = 1 AND r.value > 0
      ORDER BY r.yearID DESC, {LEAGUE_ORDER.format(c="r.lgID")}, name, r.playerID""",
                          ["C" if catching else stat, y0, y1] + fparams):
        leader = {"playerID": r["playerID"], "name": r["name"], "teamID": r["teamID"]}
        if out and (out[-1]["yearID"], out[-1]["lgID"]) == (r["yearID"], r["lgID"]):
            out[-1]["leaders"].append(leader)
            out[-1]["tied"] += 1
        else:
            out.append({"yearID": r["yearID"], "lgID": r["lgID"],
                        "value": r["value"], "tied": 1, "leaders": [leader]})
    return out


def api_history(q, conn):
    """Each league's leader in one stat, every year, newest first.

    The other spans answer "who was best" once. This answers it repeatedly, so
    a single page carries the whole line of succession — every strikeout title
    from 2025 back to 1871, in every league that played, one row each.

    RANK() rather than ROW_NUMBER(), so a shared title stays shared.
    """
    y0 = int(q.get("start", ["0"])[0])
    y1 = int(q.get("end", ["0"])[0])
    if y1 < y0:
        y0, y1 = y1, y0
    stat = q.get("stat", ["HR"])[0]
    cat = q.get("cat", ["batting"])[0]
    lg, franch = _filters(q)
    if _is_teams(q):
        return {"rows": _team_history(conn, cat, stat, y0, y1, lg, franch),
                "stat": stat, "cat": cat, "start": y0, "end": y1, "lg": lg,
                "franch": franch, "who": "teams"}
    if cat == "fielding":
        return {"rows": _fielding_history(conn, stat, y0, y1, lg, franch),
                "stat": stat, "cat": cat, "lg": lg, "franch": franch, "end": y1,
                "start": max(y0, CATCHING_FROM) if stat in CATCHING_STATS else y0}

    if cat == "pitching":
        if stat not in PITCHING_STATS:
            raise ValueError("bad stat")
        table, prefix, sums = "Pitching", "p", PITCHING_SUMS
        expr = pitching_expr(stat, "v")
        src = PITCHING_SOURCE[stat]
        qual = ('AND COALESCE(v."IPouts",0)/3.0 >= v.bar'
                if stat in RATE_PITCHING else "")
    else:
        if stat not in BATTING_STATS:
            raise ValueError("bad stat")
        table, prefix, sums = "Batting", "b", BATTING_SUMS
        expr = batting_expr(stat, "v")
        src = BATTING_SOURCE[stat]
        qual = ('AND (COALESCE(v."AB",0)+COALESCE(v."BB",0)+COALESCE(v."HBP",0)'
                '+COALESCE(v."SH",0)+COALESCE(v."SF",0)) >= 3.1 * v.bar'
                if stat in RATE_BATTING else "")
    order = "ASC" if stat in ASCENDING else "DESC"
    # A leader of zero is not a leader: where a column was only partly kept,
    # everyone COALESCEs to nothing and ties. Only for stats where more is
    # better — a 0.00 earned run average is a real result.
    nonzero = "" if stat in ASCENDING else "AND r.value > 0"
    # Only the columns the stat and its qualifier read: summing all fifteen
    # for 122,000 player-seasons doubled the time of every board (1.4).
    needed = [c for c in sums if '"%s"' % c in expr + qual]
    sum_cols = ", ".join('SUM({p}."{c}") AS "{c}"'.format(p=prefix, c=c)
                         for c in needed)

    sql = """
      WITH sched AS (
        SELECT yearID, lgID, MAX({decided}) AS g
        FROM Teams t WHERE t.yearID BETWEEN ? AND ? AND {haslg}
        GROUP BY yearID, lgID),
      have AS (
        SELECT yearID, lgID FROM {table} h
        WHERE h.yearID BETWEEN ? AND ?
        GROUP BY yearID, lgID HAVING COUNT(h."{src}") > 0),
      agg AS (
        SELECT {p}.yearID, {p}.lgID, {p}.playerID,
               MIN({p}.teamID) AS teamID, COUNT(DISTINCT {p}.teamID) AS nteams,
               {sums}
        FROM {table} {p}
        WHERE {p}.yearID BETWEEN ? AND ?
          AND {p}.lgID IS NOT NULL AND {p}.lgID <> ''{filt}
        GROUP BY {p}.yearID, {p}.lgID, {p}.playerID),
      v AS (
        SELECT agg.*, MAX(sched.g, {floor}) AS bar
        FROM agg JOIN sched
          ON sched.yearID = agg.yearID AND sched.lgID = agg.lgID),
      ranked AS (
        SELECT v.yearID, v.lgID, v.playerID, v.teamID, v.nteams,
               ROUND({expr}, 9) AS value,
               RANK() OVER (PARTITION BY v.yearID, v.lgID
                            ORDER BY ROUND({expr}, 9) {order}) AS rnk
        FROM v WHERE {expr} IS NOT NULL {qual})
      SELECT r.yearID, r.lgID, r.value, r.teamID, r.nteams, r.playerID,
             TRIM(COALESCE(pe.nameFirst,'') || ' ' || COALESCE(pe.nameLast,'')) AS name
      FROM ranked r
      JOIN People pe ON pe.playerID = r.playerID
      JOIN have ON have.yearID = r.yearID AND have.lgID = r.lgID
      WHERE r.rnk = 1 {nonzero}
      ORDER BY r.yearID DESC, {league_order}, name""".format(league_order=LEAGUE_ORDER.format(c="r.lgID"),
        decided=DECIDED, haslg=has_lg("t"), p=prefix, sums=sum_cols,
        table=table, floor=MIN_SCHEDULE, expr=expr, order=order, qual=qual,
        src=src, nonzero=nonzero, filt=line_filter(prefix, lg, franch)[0])

    # playerID travels with the name. The query already had it; without it in
    # the response the one destination a leader board owes a reader — the
    # holder's own page — is the one it cannot offer.
    def leader(r):
        return {"playerID": r["playerID"], "name": r["name"], "teamID": r["teamID"]}

    out = []
    params = [y0, y1, y0, y1, y0, y1] + line_filter(prefix, lg, franch)[1]
    for r in conn.execute(sql, params):
        key = (r["yearID"], r["lgID"])
        if out and (out[-1]["yearID"], out[-1]["lgID"]) == key:
            out[-1]["leaders"].append(leader(r))
            out[-1]["tied"] += 1
        else:
            out.append({"yearID": r["yearID"], "lgID": r["lgID"],
                        "value": r["value"], "tied": 1,
                        "leaders": [leader(r)]})
    return {"rows": out, "stat": stat, "cat": cat, "start": y0, "end": y1,
            "lg": lg, "franch": franch}


FEW_QUALIFIERS = 10


def _filters(q):
    """The Leaders tab's league and franchise choices, both optional."""
    return (q.get("lg", [""])[0] or None, q.get("franch", [""])[0] or None)


def _is_post(q):
    """A postseason board (1.5), of players or teams; a manager board
    ignores it. post=1 is every round, post=ws the World Series alone."""
    return q.get("post", [""])[0] in ("1", "ws")


def _is_ws(q):
    return q.get("post", [""])[0] == "ws"


def api_leaders(q, conn):
    year = int(q.get("year", ["0"])[0])
    stat = q.get("stat", ["HR"])[0]
    cat = q.get("cat", ["batting"])[0]
    limit = min(int(q.get("limit", ["10"])[0]), 50)
    lg, franch = _filters(q)
    if _is_managers(q):
        return {"leaders": _manager_leaders(conn, stat, year, year, limit,
                                            True, lg, franch),
                "stat": stat, "year": year, "lg": lg, "franch": franch,
                "who": "managers"}
    if _is_teams(q):
        return {"leaders": _team_seasons(conn, cat, stat, year, year, limit,
                                         lg, franch, _is_post(q), _is_ws(q)),
                "stat": stat, "cat": cat, "year": year, "lg": lg,
                "franch": franch, "who": "teams", "post": _is_post(q),
                "ws": _is_ws(q)}
    rows = _leaders(conn, cat, stat, year, year, limit, per_season=True,
                    lg=lg, franch=franch, post=_is_post(q), ws=_is_ws(q))
    return {"leaders": rows, "stat": stat, "cat": cat, "year": year, "lg": lg,
            "franch": franch, "post": _is_post(q), "ws": _is_ws(q)}


def api_best_seasons(q, conn):
    """Best individual seasons in a span — one row per player-season.

    The other span modes aggregate: over all years they answer "most career
    home runs" (Bonds 762). This ranks the seasons themselves, so the same
    span answers "best home run season" (Bonds 73 in 2001) instead.
    """
    y0 = int(q.get("start", ["0"])[0])
    y1 = int(q.get("end", ["0"])[0])
    if y1 < y0:
        y0, y1 = y1, y0
    stat = q.get("stat", ["HR"])[0]
    cat = q.get("cat", ["batting"])[0]
    limit = min(int(q.get("limit", ["10"])[0]), 50)
    lg, franch = _filters(q)
    if _is_managers(q):
        return {"leaders": _manager_leaders(conn, stat, y0, y1, limit, True,
                                            lg, franch),
                "stat": stat, "start": y0, "end": y1, "lg": lg,
                "franch": franch, "who": "managers"}
    if _is_teams(q):
        return {"leaders": _team_seasons(conn, cat, stat, y0, y1, limit,
                                         lg, franch, _is_post(q), _is_ws(q)),
                "stat": stat, "cat": cat, "start": y0, "end": y1, "lg": lg,
                "franch": franch, "who": "teams", "post": _is_post(q),
                "ws": _is_ws(q)}
    rows = _leaders(conn, cat, stat, y0, y1, limit, per_season=True,
                    lg=lg, franch=franch, post=_is_post(q), ws=_is_ws(q))
    return {"leaders": rows, "stat": stat, "cat": cat, "start": y0, "end": y1,
            "lg": lg, "franch": franch, "post": _is_post(q), "ws": _is_ws(q)}


def api_leaders_range(q, conn):
    y0 = int(q.get("start", ["0"])[0])
    y1 = int(q.get("end", ["0"])[0])
    if y1 < y0:
        y0, y1 = y1, y0
    stat = q.get("stat", ["HR"])[0]
    cat = q.get("cat", ["batting"])[0]
    limit = min(int(q.get("limit", ["10"])[0]), 50)
    lg, franch = _filters(q)
    if _is_managers(q):
        # A narrowed winning-percentage board needs a field, as a player
        # rate board does.
        rows = _manager_leaders(conn, stat, y0, y1,
                                max(limit, FEW_QUALIFIERS), False, lg, franch)
        few = bool((lg or franch) and stat in MANAGER_RATES
                   and len(rows) < FEW_QUALIFIERS)
        return {"leaders": [] if few else rows[:limit], "stat": stat,
                "start": y0, "end": y1, "lg": lg, "franch": franch,
                "who": "managers", "fewQualifiers": few}
    if _is_teams(q):
        # Every franchise qualifies, so a team board is never "too few".
        rows, unrecorded = _team_spans(conn, cat, stat, y0, y1, limit, lg,
                                       franch, _is_post(q), _is_ws(q))
        return {"leaders": rows, "stat": stat, "cat": cat, "start": y0,
                "end": y1, "lg": lg, "franch": franch, "who": "teams",
                "unrecorded": unrecorded, "post": _is_post(q),
                "ws": _is_ws(q),
                "seasonOnly": stat in TEAM_SEASON_ONLY}
    # Rate leaders over a span need a field to rank. Narrowed to one club or
    # one league, a career board of three qualifiers would crown whoever
    # happened to stay long enough, so with a filter on, a rate board appears
    # only when at least 10 players qualify. 128 of 203 franchises lasted
    # four seasons or fewer and none of them has a 3,000 PA batter.
    rows = _leaders(conn, cat, stat, y0, y1, max(limit, FEW_QUALIFIERS),
                    per_season=False, lg=lg, franch=franch, post=_is_post(q), ws=_is_ws(q))
    rate = stat in {"pitching": RATE_PITCHING,
                    "fielding": RATE_FIELDING}.get(cat, RATE_BATTING)
    few = bool((lg or franch) and rate and len(rows) < FEW_QUALIFIERS)
    return {"leaders": [] if few else rows[:limit], "stat": stat, "cat": cat,
            "start": y0, "end": y1, "lg": lg, "franch": franch,
            "fewQualifiers": few, "post": _is_post(q), "ws": _is_ws(q)}


# ---------------------------------------------------------------- team boards
def _team_seasons(conn, cat, stat, y0, y1, limit, lg=None, franch=None,
                  post=False, ws=False):
    """Team seasons ranked, best first. A rate needs a season of at least
    MIN_SCHEDULE decided games, the floor the player boards use: the 1910
    Kansas City Royal Giants went 4-2 and hit .405, which doesn't make them
    the best-hitting team there ever was.

    post ranks clubs' postseasons (1.5), ws their World Series alone; a rate
    then needs TEAM_POST_MIN_GAMES games that October."""
    team_cat(cat, stat, post)
    order = "ASC" if stat in TEAM_ASCENDING else "DESC"
    expr = team_expr(stat, "t")
    if post:
        source = team_post_lines(ws)
        qual = (" AND t.G >= %d" % TEAM_POST_MIN_GAMES) if stat in TEAM_RATES else ""
    else:
        source = "Teams"
        qual = (" AND %s >= %d" % (DECIDED, MIN_SCHEDULE)) if stat in TEAM_RATES else ""
    filt, fparams = team_filter("t", lg, franch)
    sql = """
      SELECT t.yearID, t.teamID, t.franchID, t.lgID, t.name, %s AS value
      FROM %s t
      WHERE t.yearID BETWEEN ? AND ? AND t."%s" IS NOT NULL
        AND %s IS NOT NULL%s%s
      ORDER BY value %s, t.yearID, t.teamID
      LIMIT ?""" % (expr, source, team_source(stat), expr, qual, filt, order)
    return rows_to_dicts(conn.execute(sql, [y0, y1] + fparams + [limit]))


def _team_spans(conn, cat, stat, y0, y1, limit, lg=None, franch=None,
                post=False, ws=False):
    """Franchises ranked by their total over the span, under their current
    names. A total counts only when every season in it recorded the stat,
    the rule for a player's career figure. So a franchise with a gap is left
    out and counted in `unrecorded`, not ranked on part of its record.

    post totals franchises' Octobers (1.5), ws their World Series alone:
    the seasons counted are the ones it played in."""
    team_cat(cat, stat, post)
    if stat in TEAM_SEASON_ONLY:
        return [], 0
    order = "ASC" if stat in TEAM_ASCENDING else "DESC"
    src = team_source(stat)
    columns = TEAM_POST_SUMS if post else TEAM_SUMS
    sums = ", ".join('SUM(t."{c}") AS "{c}"'.format(c=c) for c in columns)
    filt, fparams = team_filter("t", lg, franch)
    inner = """
      SELECT t.franchID, COUNT(*) AS nyears, MIN(t.yearID) AS firstYear,
             MAX(t.yearID) AS lastYear, COUNT(t."{src}") AS have,
             SUM({decided}) AS games, {sums}
      FROM {source} t WHERE t.yearID BETWEEN ? AND ?{filt}
      GROUP BY t.franchID""".format(
        src=src, decided="t.G" if post else DECIDED, sums=sums, filt=filt,
        source=team_post_lines(ws) if post else "Teams")
    expr = team_expr(stat, "x")
    floor = ((TEAM_WS_SPAN_GAMES if ws else TEAM_POST_SPAN_GAMES) if post
             else MIN_SCHEDULE)
    qual = (" AND x.games >= %d" % floor) if stat in TEAM_RATES else ""
    params = [y0, y1] + fparams
    rows = rows_to_dicts(conn.execute("""
      SELECT x.franchID, x.nyears, x.firstYear, x.lastYear, %s AS value
      FROM (%s) x
      WHERE x.have = x.nyears AND %s IS NOT NULL%s
      ORDER BY value %s, x.franchID
      LIMIT ?""" % (expr, inner, expr, qual, order), params + [limit]))
    unrecorded = conn.execute(
        "SELECT COUNT(*) FROM (%s) x WHERE x.have > 0 AND x.have < x.nyears"
        % inner, params).fetchone()[0]
    names = {f["franchID"]: franchises.summary(f)["name"]
             for f in _franchises(conn)}
    for r in rows:
        r["name"] = names.get(r["franchID"], r["franchID"])
    return rows, unrecorded


def _team_history(conn, cat, stat, y0, y1, lg=None, franch=None):
    """Each league's leading team, every year, newest first. A shared lead
    stays shared, as on the player boards."""
    team_cat(cat, stat)
    order = "ASC" if stat in TEAM_ASCENDING else "DESC"
    expr = team_expr(stat, "t")
    qual = (" AND %s >= %d" % (DECIDED, MIN_SCHEDULE)) if stat in TEAM_RATES else ""
    nonzero = "" if stat in TEAM_ASCENDING else "AND r.value > 0"
    filt, fparams = team_filter("t", lg, franch)
    sql = """
      WITH ranked AS (
        SELECT t.yearID, t.lgID, t.teamID, t.franchID, t.name,
               ROUND(%s, 9) AS value,
               RANK() OVER (PARTITION BY t.yearID, t.lgID
                            ORDER BY ROUND(%s, 9) %s) AS rnk
        FROM Teams t
        WHERE t.yearID BETWEEN ? AND ? AND %s AND t."%s" IS NOT NULL
          AND %s IS NOT NULL%s%s)
      SELECT r.yearID, r.lgID, r.teamID, r.franchID, r.name, r.value
      FROM ranked r WHERE r.rnk = 1 %s
      ORDER BY r.yearID DESC, %s, r.name""" % (
        expr, expr, order, has_lg("t"), team_source(stat), expr, qual, filt,
        nonzero, LEAGUE_ORDER.format(c="r.lgID"))
    out = []
    for r in conn.execute(sql, [y0, y1] + fparams):
        leader = {"teamID": r["teamID"], "franchID": r["franchID"],
                  "name": r["name"]}
        if out and (out[-1]["yearID"], out[-1]["lgID"]) == (r["yearID"], r["lgID"]):
            out[-1]["leaders"].append(leader)
            out[-1]["tied"] += 1
        else:
            out.append({"yearID": r["yearID"], "lgID": r["lgID"],
                        "value": r["value"], "tied": 1, "leaders": [leader]})
    return out


def _is_teams(q):
    return q.get("who", [""])[0] == "teams"


def _is_managers(q):
    return q.get("who", [""])[0] == "managers"


# ---------------------------------------------------------- manager boards
# Manager boards (1.5): Lahman's Managers table, one line per stint, with
# the league and franchise from the club's Teams row. Regular season only:
# Lahman credits a manager with no postseason games. Pennants and titles go
# to whoever managed the club in October (OCTOBER_MANAGER), as on his page,
# and a title is Teams.WSWin, which counts the Negro League World Series.
MANAGER_STATS = {
    "W": "Wins", "L": "Losses", "G": "Games", "WPCT": "Winning %",
    "seasons": "Seasons", "pennants": "Pennants", "titles": "Titles",
}
MANAGER_RATES = {"WPCT"}
# One season holds one of each, so these are ranked over a span only.
MANAGER_SPAN_ONLY = {"seasons", "pennants", "titles"}
# Winning percentage needs decisions, wins plus losses. A season: at least
# MIN_SCHEDULE, and at least half his club's, so a September replacement
# who went 15-5 doesn't lead the board. A span: 100 a year, capped at 1,000.
MGR_DEC_PER_YEAR, MGR_DEC_CAP = 100, 1000


def _manager_leaders(conn, stat, y0, y1, limit, per_season=False, lg=None,
                     franch=None):
    """Managers ranked over a span, or season by season. A season is the sum
    of his stints that year, as a traded player's is; ties go to the one with
    more decisions."""
    if stat not in MANAGER_STATS or (per_season and stat in MANAGER_SPAN_ONLY):
        raise ValueError("bad stat")
    filt, fparams = team_filter("t", lg, franch)
    group = "m.playerID, m.yearID" if per_season else "m.playerID"
    inner = f"""
      SELECT m.playerID, {"m.yearID" if per_season else "NULL"} AS yearID,
             COUNT(DISTINCT m.yearID) AS nyears,
             MIN(m.yearID) AS firstYear, MAX(m.yearID) AS lastYear,
             COUNT(DISTINCT m.teamID) AS nteams, MIN(m.teamID) AS teamID,
             SUM(m.G) AS G, SUM(m.W) AS W, SUM(m.L) AS L,
             SUM({DECIDED}) AS clubDecided,
             SUM(CASE WHEN m.inseason = {OCTOBER_MANAGER} AND t.LgWin = 'Y'
                      THEN 1 ELSE 0 END) AS pennants,
             SUM(CASE WHEN m.inseason = {OCTOBER_MANAGER} AND t.WSWin = 'Y'
                      THEN 1 ELSE 0 END) AS titles
      FROM Managers m
      JOIN Teams t ON t.yearID = m.yearID AND t.teamID = m.teamID
      WHERE m.yearID BETWEEN ? AND ?{filt}
      GROUP BY {group}"""
    decided = "(COALESCE(x.W,0) + COALESCE(x.L,0))"
    expr = {"WPCT": f"CASE WHEN {decided} > 0 THEN x.W*1.0/{decided} END",
            "seasons": "x.nyears"}.get(stat, f"x.{stat}")
    qual = ""
    if stat in MANAGER_RATES:
        if per_season:
            qual = (f" AND {decided} >= {MIN_SCHEDULE}"
                    f" AND 2*{decided} >= COALESCE(x.clubDecided, 0)")
        else:
            qual = " AND %s >= %d" % (
                decided, min(MGR_DEC_CAP, MGR_DEC_PER_YEAR * (y1 - y0 + 1)))
    # A board of zeros ranks nobody: most managers won no pennant.
    nonzero = "" if stat in MANAGER_RATES else f" AND {expr} > 0"
    sql = f"""
      SELECT x.*, {expr} AS value,
             TRIM(COALESCE(pe.nameFirst,'') || ' ' || COALESCE(pe.nameLast,'')) AS name
      FROM ({inner}) x
      JOIN People pe ON pe.playerID = x.playerID
      WHERE {expr} IS NOT NULL{qual}{nonzero}
      ORDER BY value DESC, {decided} DESC, x.playerID
      LIMIT ?"""
    rows = rows_to_dicts(conn.execute(sql, [y0, y1] + fparams + [limit]))
    for r in rows:
        r.pop("clubDecided", None)
    return rows


# A season page's team tiles (1.4): each league's leading club in four stats,
# each opening that year's team board in its league.
TEAM_TILES = [("batting", "R"), ("batting", "HR"), ("batting", "SB"),
              ("pitching", "ERA")]
# A club's season page (1.4) gives these with the club's rank in its league:
# "264 home runs, 1st in AL".
ROSTER_TEAM_STATS = [("batting", "R"), ("batting", "H"), ("batting", "HR"),
                     ("batting", "SB"), ("batting", "AVG"), ("batting", "OBP"),
                     ("batting", "SLG"), ("pitching", "RA"), ("pitching", "ERA"),
                     ("pitching", "SV"), ("pitching", "SOA"), ("fielding", "E"),
                     ("fielding", "DP"), ("fielding", "FP")]
# Within one league and one year every club played the same schedule, so
# fewer is better for these when ranking a club against its league. The
# boards rank the counts most first, as the player boards do: across years a
# short season (2020's 60 games) would otherwise win every "fewest".
TEAM_LOWER_BETTER = {"ERA", "RA", "ER", "HA", "HRA", "BBA", "E"}


def _team_year(conn, year, stats):
    """Every club in a year with a league, and its value for each stat: None
    where the source column was not recorded."""
    cols = ", ".join('%s AS "v_%s", t."%s" AS "s_%s"'
                     % (team_expr(s, "t"), s, team_source(s), s) for _, s in stats)
    rows = conn.execute("""
      SELECT t.teamID, t.lgID, t.name, %s AS games, %s
      FROM Teams t WHERE t.yearID = ? AND %s""" % (DECIDED, cols, has_lg("t")),
                        (year,)).fetchall()
    out = []
    for r in rows:
        values = {s: (r["v_" + s] if r["s_" + s] is not None else None)
                  for _, s in stats}
        out.append({"teamID": r["teamID"], "lgID": r["lgID"], "name": r["name"],
                    "games": r["games"], "values": values,
                    "recorded": {s: r["s_" + s] is not None for _, s in stats}})
    return out


def _team_tiles(clubs):
    """One league's team tiles from its clubs, as _dashboard_top does for
    players: ties kept, a rate needs the 40-game floor, a lead of zero is no
    lead, and a stat nobody in the league kept says so."""
    tiles = []
    for cat, stat in TEAM_TILES:
        asc = stat in TEAM_ASCENDING
        best, who = None, []
        for c in clubs:
            v = c["values"][stat]
            if v is None or (stat in TEAM_RATES and c["games"] < MIN_SCHEDULE):
                continue
            v = round(v, 9)
            if best is None or (v < best if asc else v > best):
                best, who = v, [c]
            elif v == best:
                who.append(c)
        recorded = any(c["recorded"][stat] for c in clubs)
        if not recorded or (best == 0 and not asc):
            best, who = None, []
        who = sorted(who, key=lambda c: c["name"])
        tiles.append({"cat": cat, "stat": stat, "label": TEAM_STATS[cat][stat],
                      "value": best, "recorded": recorded, "tied": len(who),
                      "leaders": [{"teamID": c["teamID"], "name": c["name"]}
                                  for c in who[:3]]})
    return tiles


def _team_ranks(clubs, team):
    """The club's figures with its rank among its league's clubs that year.
    `tied` when another club has the same figure."""
    me = next((c for c in clubs if c["teamID"] == team), None)
    if not me:
        return []
    league = [c for c in clubs if c["lgID"] == me["lgID"]]
    out = []
    for cat, stat in ROSTER_TEAM_STATS:
        mine = me["values"][stat]
        if mine is None:
            continue
        mine = round(mine, 9)
        lower = stat in TEAM_LOWER_BETTER
        others = [round(c["values"][stat], 9) for c in league
                  if c is not me and c["values"][stat] is not None]
        better = sum(1 for v in others if (v < mine if lower else v > mine))
        out.append({"cat": cat, "stat": stat, "label": TEAM_STATS[cat][stat],
                    "value": mine, "rank": better + 1,
                    "tied": any(v == mine for v in others),
                    "of": len(others) + 1})
    return out


ROUTES = {
    "meta": api_meta,
    "search": api_search,
    "teams": api_teams,
    "postseason": api_postseason,
    "awards": api_awards,
    "roster": api_roster,
    "leaders": api_leaders,
    "leaders_range": api_leaders_range,
    "franchises": api_franchises,
    "season_leaders": api_season_leaders,
    "best_seasons": api_best_seasons,
    "history": api_history,
}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=STATIC, **kwargs)

    def log_message(self, fmt, *args):
        pass  # quiet

    def do_GET(self):
        parsed = urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]
        if parts and parts[0] == "api":
            q = parse_qs(parsed.query)
            conn = db()
            try:
                if len(parts) >= 3 and parts[1] == "player":
                    payload = api_player(parts[2], conn)
                elif len(parts) >= 3 and parts[1] == "franchise":
                    payload = api_franchise(parts[2], conn)
                elif len(parts) >= 2 and parts[1] in ROUTES:
                    payload = ROUTES[parts[1]](q, conn)
                else:
                    self.send_error(404)
                    return
                body = json.dumps(payload).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except (ValueError, KeyError) as e:
                body = json.dumps({"error": str(e)}).encode()
                self.send_response(400)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            finally:
                conn.close()
        else:
            super().do_GET()


def ensure_db():
    """Build/rebuild lahman.sqlite whenever the CSVs are newer than it."""
    csv_dir = os.path.join(BASE, "data", "csv")
    if not os.path.isdir(csv_dir):
        sys.exit("data/csv not found — run: python3 update_data.py")
    csv_mtime = max(
        os.path.getmtime(os.path.join(csv_dir, f))
        for f in os.listdir(csv_dir) if f.endswith(".csv"))
    if not os.path.exists(DB_PATH) or os.path.getmtime(DB_PATH) < csv_mtime:
        print("Database missing or older than CSVs — rebuilding...")
        import build_db
        build_db.main()


def main():
    args = [a for a in sys.argv[1:] if a != "--lan"]
    lan = "--lan" in sys.argv[1:]
    port = int(args[0]) if args else 8000
    ensure_db()
    host = "0.0.0.0" if lan else "127.0.0.1"
    server = ThreadingHTTPServer((host, port), Handler)
    print("Baseball Records running at http://127.0.0.1:%d" % port)
    if lan:
        import socket
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            s.close()
            print("On your iPhone/iPad (same Wi-Fi): http://%s:%d" % (ip, port))
        except OSError:
            print("LAN mode on — open http://<this-Mac's-IP>:%d from your device" % port)
    server.serve_forever()


if __name__ == "__main__":
    main()
