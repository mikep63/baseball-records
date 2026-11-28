#!/usr/bin/env python3
"""The ballparks a club played its home games in, season by season.

Lahman's HomeGames table says which parks a club used each year; it is how
the 1956 Dodgers' seven games in Jersey City and the 2024 Dodgers' one in
Seoul are known. Only the park names are used here: the games, dates and
attendance per park are game-level detail, left for Retrosheet.

Names. Parks carries one name per building, its latest: the 2019 Astros'
park would read "Daikin Park". Teams.park carries the name it had that
season ("Minute Maid Park"), which is also what the franchise page lists, so
a club's main park takes that. A second park takes the season's name from
the club whose home it was that year (the 2017 Astros' games at Tropicana
Field), and otherwise Lahman's park name. Negro Leagues clubs have no
HomeGames rows, so their Teams.park stands alone where Lahman has one.

Shared by app.py (reads sqlite) and build_site.py (reads the CSVs); both
hand it the same row dicts.
"""


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return 0


def season_parks(team_rows, home_rows, park_rows):
    """{(yearID, teamID): [park name, ...]}, the most-used park first."""
    lahman_name = {p["parkkey"]: p["parkname"] for p in park_rows}
    season_name = {(_int(t["yearID"]), t["teamID"]): (t["park"] or "").strip()
                   for t in team_rows}

    used = {}
    for h in home_rows:
        used.setdefault((_int(h["yearkey"]), h["teamkey"]), []).append(
            (_int(h["games"]), h["parkkey"]))
    for parks in used.values():
        parks.sort(key=lambda p: (-p[0], p[1]))

    # What each park was called that year, by the club that called it home.
    home_name = {}
    for (year, team), parks in used.items():
        name = season_name.get((year, team))
        if name:
            home_name.setdefault((year, parks[0][1]), name)

    out = {}
    for key, name in season_name.items():
        parks = used.get(key)
        if not parks:
            out[key] = [name] if name else []
            continue
        listed = []
        for i, (_, parkkey) in enumerate(parks):
            n = ((name if i == 0 else "") or home_name.get((key[0], parkkey))
                 or lahman_name.get(parkkey) or parkkey)
            if n not in listed:
                listed.append(n)
        out[key] = listed
    return out
