"""Outfield games that Lahman's 2025 release counts twice (1.7).

From 2023, Fielding.csv gives a player's outfield games as left, center and
right added together, so a game played at two spots counts as two: Andy Pages
has 199 for 2025, in a season of 162. Only the games are wrong; putouts,
assists and errors happen once.

Appearances.csv has the count of games for 2024 and 2025 (Pages, 156). Its 2023
is added up in the same way, but its games in the field at any position are
right, and an outfielder cannot have more than those. That is the count for a
player who was only an outfielder. For one who also played elsewhere it is a
ceiling: 42 of them stay too high, by 162 games between them and mostly by one
to five each, and nothing in Lahman says by how much.

Used by build_db.py and build_site.py, so both databases agree.
"""

FIRST_YEAR = 2023


def _int(v):
    return int(v or 0)


def corrections(fielding, appearances):
    """{(playerID, yearID, teamID): games} for the lines to put right, from
    rows of the two files, the years as strings.

    A line is changed only when it is exactly the three spots added up and
    Appearances has a smaller count, so a release that gets this right is left
    alone. Earlier seasons are too: the Negro Leagues have no such count in
    Appearances (it is blank, and reading it as 0 would erase their
    outfielders), and in the other leagues the two files differ by a game or
    two for reasons of their own.
    """
    spots = {}
    for r in appearances:
        if (_int(r["yearID"]) >= FIRST_YEAR and _int(r["G_of"])
                and _int(r["G_defense"])):
            spots[r["playerID"], r["yearID"], r["teamID"]] = (
                _int(r["G_lf"]) + _int(r["G_cf"]) + _int(r["G_rf"]),
                min(_int(r["G_of"]), _int(r["G_defense"])))
    out = {}
    for r in fielding:
        key = r["playerID"], r["yearID"], r["teamID"]
        if r["POS"] == "OF" and key in spots:
            added, games = spots[key]
            if _int(r["G"]) == added > games:
                out[key] = games
    return out
