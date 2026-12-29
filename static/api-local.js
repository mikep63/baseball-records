/* In-browser query engine over the exported Lahman data (docs/data/*.csv).
   Implements the same endpoints/JSON shapes as app.py, so app.js works
   unchanged with no server. */
'use strict';

window.LocalAPI = (function () {
  const FILES = ['people', 'batting', 'pitching', 'battingpost', 'pitchingpost',
    'fielding', 'teams',
    'awards', 'allstar', 'hof', 'seriespost', 'franchises', 'franchise_eras', 'managers',
    'franchise_parks', 'team_parks', 'awardvotes', 'hofvotes',
    'fieldingpost', 'positiongames'];
  // numeric columns per file (everything else stays a string)
  const NUMERIC = {
    people: ['birthYear', 'height', 'weight', 'careerG',
      'birthMonth', 'birthDay', 'deathYear', 'deathMonth', 'deathDay'],
    batting: ['yearID', 'stint', 'G', 'AB', 'R', 'H', '2B', '3B', 'HR',
      'RBI', 'SB', 'CS', 'BB', 'SO', 'HBP', 'SH', 'SF', 'IBB', 'GIDP'],
    pitching: ['yearID', 'stint', 'W', 'L', 'G', 'GS', 'CG', 'SHO', 'SV',
      'IPouts', 'H', 'ER', 'HR', 'BB', 'SO', 'GF', 'R', 'WP', 'HBP', 'BK', 'BFP',
      'SH', 'SF'],
    // Postseason (1.5): one line per series, `round` in place of `stint`.
    battingpost: ['yearID', 'G', 'AB', 'R', 'H', '2B', '3B', 'HR',
      'RBI', 'SB', 'CS', 'BB', 'SO', 'HBP', 'SH', 'SF', 'IBB', 'GIDP'],
    pitchingpost: ['yearID', 'W', 'L', 'G', 'GS', 'CG', 'SHO', 'SV',
      'IPouts', 'H', 'ER', 'HR', 'BB', 'SO', 'GF', 'R', 'WP', 'HBP', 'BK', 'BFP',
      'SH', 'SF'],
    fielding: ['yearID', 'G', 'PO', 'A', 'E', 'DP', 'SB', 'CS'],
    // 1.7: fielding by series, and career games at the positions it lacks
    fieldingpost: ['yearID', 'G', 'PO', 'A', 'E', 'DP'],
    positiongames: ['LF', 'CF', 'RF', 'DH', 'PH', 'PR'],
    teams: ['yearID', 'Rank', 'G', 'W', 'L', 'R', 'RA', 'attendance',
      'AB', 'H', '2B', '3B', 'HR', 'BB', 'SO', 'SB', 'CS', 'HBP', 'SF', 'ER',
      'CG', 'SHO', 'SV', 'IPouts', 'HA', 'HRA', 'BBA', 'SOA', 'E', 'DP', 'FP'],
    awards: ['yearID'],
    allstar: ['yearID'],
    hof: ['yearid'],
    seriespost: ['yearID', 'wins', 'losses', 'ties'],
    franchises: ['firstYear', 'lastYear', 'seasons', 'W', 'L', 'pennants',
      'titles', 'nameCount'],
    franchise_eras: ['firstYear', 'lastYear'],
    managers: ['yearID', 'inseason', 'G', 'W', 'L'],
    franchise_parks: ['firstYear', 'lastYear'],
    team_parks: ['yearID', 'seq'],
    // 1.6: award ballots, and Hall of Fame ballots with a count
    awardvotes: ['yearID', 'pointsWon', 'pointsMax', 'votesFirst'],
    hofvotes: ['yearid', 'ballots', 'needed', 'votes'],
  };

  // In the order the stat menu lists them, which is the order a player's
  // batting table uses: RBI after hits, the rate stats before the rest.
  const BATTING_STATS = {
    G: 'Games', AB: 'At Bats', R: 'Runs', H: 'Hits', RBI: 'RBI',
    '2B': 'Doubles', '3B': 'Triples', HR: 'Home Runs',
    AVG: 'Batting Average', OBP: 'On-Base %', SLG: 'Slugging %', OPS: 'OPS',
    SB: 'Stolen Bases', BB: 'Walks', SO: 'Strikeouts', TB: 'Total Bases',
  };
  const PITCHING_STATS = {
    W: 'Wins', L: 'Losses', ERA: 'ERA', G: 'Games', GS: 'Starts',
    CG: 'Complete Games', SHO: 'Shutouts', SV: 'Saves', IP: 'Innings Pitched',
    BB: 'Walks', SO: 'Strikeouts', WHIP: 'WHIP',
  };
  /* Player fielding boards (1.7): runners against a catcher, then the most
     games at each position. app.py says why the catchers' start at 1960, what
     the percentage needs, and why seven are whole careers only. */
  const FIELDING_STATS = {
    CSPCT: 'Caught Stealing %', CS: 'Runners Caught Stealing', SB: 'Stolen Bases Allowed',
    P: 'Games at Pitcher', C: 'Games at Catcher', '1B': 'Games at First Base',
    '2B': 'Games at Second Base', '3B': 'Games at Third Base', SS: 'Games at Shortstop',
    LF: 'Games in Left Field', CF: 'Games in Center Field', RF: 'Games in Right Field',
    OF: 'Games in the Outfield', DH: 'Games at DH', PH: 'Games as Pinch Hitter',
    PR: 'Games as Pinch Runner',
  };
  const RATE_FIELDING = ['CSPCT'];
  const CATCHING_STATS = ['CS', 'CSPCT', 'SB'];
  const CATCHING_FROM = 1960;
  const CATCHING_GAMES = 100, CATCHING_GAMES_CAP = 500;
  const FIELDING_CAREER_ONLY = ['CF', 'DH', 'LF', 'OF', 'PH', 'PR', 'RF'];
  /* The column that must actually have been recorded for a stat to mean
     anything in a given league-season. Stolen bases went unrecorded in 22
     league-seasons and batter strikeouts in 53; without this every player
     reads as zero and ties, which is how the 1884 Union Association listed
     276 stolen-base "leaders". Rate stats point at their numerator, since a
     missing denominator already yields null and drops out on its own. */
  const BATTING_SOURCE = {
    G: 'G', AB: 'AB', R: 'R', H: 'H', '2B': '2B', '3B': '3B', HR: 'HR',
    RBI: 'RBI', SB: 'SB', BB: 'BB', SO: 'SO',
    TB: 'H', AVG: 'H', OBP: 'H', SLG: 'H', OPS: 'H',
  };
  const PITCHING_SOURCE = {
    W: 'W', L: 'L', G: 'G', GS: 'GS', CG: 'CG', SHO: 'SHO', SV: 'SV',
    SO: 'SO', BB: 'BB', IP: 'IPouts', ERA: 'ER', WHIP: 'H',
  };

  /* Team boards (1.4), over Lahman's Teams table as published. TEAM_STATS and
     the rules below are in app.py, which says why. */
  const TEAM_STATS = {
    batting: {
      R: 'Runs', H: 'Hits', '2B': 'Doubles', '3B': 'Triples', HR: 'Home Runs',
      AVG: 'Batting Average', OBP: 'On-Base %', SLG: 'Slugging %',
      SB: 'Stolen Bases', CS: 'Caught Stealing', BB: 'Walks', SO: 'Strikeouts',
      HBP: 'Hit by Pitch', SF: 'Sacrifice Flies',
    },
    pitching: {
      ERA: 'ERA', RA: 'Runs Allowed', ER: 'Earned Runs', CG: 'Complete Games',
      SHO: 'Shutouts', SV: 'Saves', IP: 'Innings Pitched', HA: 'Hits Allowed',
      HRA: 'Home Runs Allowed', BBA: 'Walks Allowed', SOA: 'Pitching Strikeouts',
    },
    fielding: { FP: 'Fielding %', E: 'Errors', DP: 'Double Plays' },
    club: { W: 'Wins', WPCT: 'Winning %', attendance: 'Attendance' },
  };
  const TEAM_RATES = ['AVG', 'OBP', 'SLG', 'ERA', 'FP', 'WPCT'];
  const TEAM_ASCENDING = ['ERA'];
  const TEAM_SEASON_ONLY = ['FP'];
  const TEAM_SOURCE = { AVG: 'H', OBP: 'H', SLG: 'H', ERA: 'ER', IP: 'IPouts', WPCT: 'W' };
  const TEAM_SUMS = ['W', 'L', 'R', 'AB', 'H', '2B', '3B', 'HR', 'BB', 'SO', 'SB',
    'CS', 'HBP', 'SF', 'RA', 'ER', 'CG', 'SHO', 'SV', 'IPouts', 'HA', 'HRA',
    'BBA', 'SOA', 'E', 'DP', 'attendance'];
  /* Team postseason boards (1.5): TEAM_POST_STATS and TEAM_POST_LINES in
     app.py. A club's October is its players' series lines and its series,
     under the Teams column names. */
  const TEAM_POST_STATS = {
    batting: { R: 'Runs', H: 'Hits', '2B': 'Doubles', '3B': 'Triples',
      HR: 'Home Runs', AVG: 'Batting Average', OBP: 'On-Base %',
      SLG: 'Slugging %', SB: 'Stolen Bases', BB: 'Walks', SO: 'Strikeouts' },
    pitching: { ERA: 'ERA', RA: 'Runs Allowed', ER: 'Earned Runs', SV: 'Saves',
      IP: 'Innings Pitched', HA: 'Hits Allowed', HRA: 'Home Runs Allowed',
      BBA: 'Walks Allowed', SOA: 'Pitching Strikeouts' },
    club: { W: 'Wins', WPCT: 'Winning %', SW: 'Series Won' },
  };
  const TEAM_POST_SUMS = ['G', 'W', 'L', 'SW', 'R', 'AB', 'H', '2B', '3B', 'HR',
    'BB', 'SO', 'SB', 'HBP', 'SF', 'RA', 'ER', 'SV', 'IPouts', 'HA', 'HRA',
    'BBA', 'SOA'];
  const TEAM_POST_MIN_GAMES = 4;
  const TEAM_POST_SPAN_GAMES = 20, TEAM_WS_SPAN_GAMES = 10;
  /* Manager boards (1.5): MANAGER_STATS in app.py. */
  const MANAGER_STATS = { W: 'Wins', L: 'Losses', G: 'Games', WPCT: 'Winning %',
    seasons: 'Seasons', pennants: 'Pennants', titles: 'Titles' };
  const MANAGER_SPAN_ONLY = ['seasons', 'pennants', 'titles'];
  const MGR_DEC_PER_YEAR = 100, MGR_DEC_CAP = 1000;

  const RATE_BATTING = ['AVG', 'OBP', 'SLG', 'OPS'];
  const RATE_PITCHING = ['ERA', 'WHIP'];
  const ASCENDING = ['ERA', 'WHIP'];

  const D = {};          // file -> array of row objects
  const IDX = {};        // built indexes
  let readyResolve;
  const ready = new Promise((res) => { readyResolve = res; });

  /* ---------------------------------------------------- CSV parsing */
  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQ = false;
        } else field += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); field = ''; rows.push(row); row = []; }
      else if (c !== '\r') field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function ingest(name, text) {
    const raw = parseCSV(text);
    const header = raw[0];
    const numeric = new Set(NUMERIC[name] || []);
    const out = new Array(raw.length - 1);
    for (let i = 1; i < raw.length; i++) {
      const obj = {};
      const r = raw[i];
      for (let c = 0; c < header.length; c++) {
        const v = r[c];
        if (numeric.has(header[c])) obj[header[c]] = (v === '' || v == null) ? null : +v;
        else obj[header[c]] = v == null ? '' : v;
      }
      out[i - 1] = obj;
    }
    D[name] = out;
  }

  function finalize() {
    IDX.person = new Map(D.people.map((p) => [p.playerID, p]));
    IDX.hofIds = new Set(D.hof.map((h) => h.playerID));
    /* Schedule length is counted in games that were decided, not games
       played. Teams.G includes ties, which were replayed rather than settled
       before lights and belong to nobody's schedule: the 1989 Pirates show
       G=164 against a 162-game season, the 1904 Athletics G=162 against 154.
       Using G holds those leagues to a bar up to eight games too high, which
       is enough to move a batting title. */
    IDX.maxTeamG = new Map();          // yearID -> longest schedule
    IDX.lgTeamG = new Map();           // "yearID|lgID" -> longest schedule
    let minYear = Infinity, maxYear = 0;
    for (const t of D.teams) {
      if (t.yearID < minYear) minYear = t.yearID;
      if (t.yearID > maxYear) maxYear = t.yearID;
      const decided = nz(t.W) + nz(t.L);
      if (decided > (IDX.maxTeamG.get(t.yearID) || 0)) {
        IDX.maxTeamG.set(t.yearID, decided);
      }
      const k = t.yearID + '|' + (t.lgID || '');
      if (decided > (IDX.lgTeamG.get(k) || 0)) IDX.lgTeamG.set(k, decided);
    }
    IDX.minYear = minYear; IDX.maxYear = maxYear;
    IDX.batByPlayer = groupBy(D.batting, 'playerID');
    IDX.pitByPlayer = groupBy(D.pitching, 'playerID');
    IDX.fldByPlayer = groupBy(D.fielding, 'playerID');
    IDX.batPostByPlayer = groupBy(D.battingpost, 'playerID');
    IDX.pitPostByPlayer = groupBy(D.pitchingpost, 'playerID');
    IDX.fldPostByPlayer = groupBy(D.fieldingpost || [], 'playerID');
    IDX.posGames = new Map((D.positiongames || []).map((r) => [r.playerID, r]));
    IDX.votesByPlayer = groupBy(D.awardvotes || [], 'playerID');
    IDX.votesByYear = groupBy(D.awardvotes || [], 'yearID');
    IDX.hofVotesByPlayer = groupBy(D.hofvotes || [], 'playerID');
    IDX.teamsByFranch = groupBy(D.teams, 'franchID');
    IDX.erasByFranch = groupBy(D.franchise_eras || [], 'franchID');
    IDX.parksByFranch = groupBy(D.franchise_parks || [], 'franchID');
    // who ran each club that year, in the order they held the job
    // every series a club played that October, for the franchise page
    IDX.postByTeamYear = new Map();
    // and the games each club played that October: POST_GAMES in app.py
    IDX.postGames = new Map();
    // and in the World Series alone, for its boards
    IDX.wsGames = new Map();
    for (const s of D.seriespost) {
      const g = nz(s.wins) + nz(s.losses) + nz(s.ties);
      for (const tid of [s.teamIDwinner, s.teamIDloser]) {
        const k = s.yearID + '|' + tid;
        IDX.postGames.set(k, (IDX.postGames.get(k) || 0) + g);
        if (s.round === WS_ROUND) IDX.wsGames.set(k, (IDX.wsGames.get(k) || 0) + g);
      }
    }
    for (const s of D.seriespost) {
      for (const [tid, won] of [[s.teamIDwinner, 1], [s.teamIDloser, 0]]) {
        if (!tid) continue;
        const k = s.yearID + '|' + tid;
        if (!IDX.postByTeamYear.has(k)) IDX.postByTeamYear.set(k, []);
        IDX.postByTeamYear.get(k).push({ round: s.round, won });
      }
    }
    IDX.mgrByTeamYear = new Map();
    for (const m of (D.managers || []).slice()
        .sort((a, b) => a.inseason - b.inseason)) {
      const k = m.yearID + '|' + m.teamID;
      if (!IDX.mgrByTeamYear.has(k)) IDX.mgrByTeamYear.set(k, []);
      IDX.mgrByTeamYear.get(k).push(m);
    }
    IDX.mgrByPlayer = groupBy(D.managers || [], 'playerID');
    // the parks each club played its home games in, most-used first
    IDX.parksByTeamYear = new Map();
    for (const p of (D.team_parks || []).slice().sort((a, b) => a.seq - b.seq)) {
      const k = p.yearID + '|' + p.teamID;
      if (!IDX.parksByTeamYear.has(k)) IDX.parksByTeamYear.set(k, []);
      IDX.parksByTeamYear.get(k).push(p.park);
    }
    IDX.teamByYear = new Map(D.teams.map((t) => [t.yearID + '|' + t.teamID, t]));
    readyResolve();
  }

  function groupBy(rows, key) {
    const m = new Map();
    for (const r of rows) {
      const k = r[key];
      let arr = m.get(k);
      if (!arr) { arr = []; m.set(k, arr); }
      arr.push(r);
    }
    return m;
  }

  async function init() {
    const texts = await Promise.all(FILES.map((f) =>
      fetch('data/' + f + '.csv').then((r) => {
        if (!r.ok) throw new Error('failed to load ' + f);
        return r.text();
      })));
    FILES.forEach((f, i) => ingest(f, texts[i]));
    finalize();
  }

  /* ---------------------------------------------------- stat math */
  const nz = (v) => (v == null ? 0 : v);
  /* 413 players, all from the Negro League records, have no first name;
     plain concatenation leaves a leading space. */
  const fullName = (p) => ((p.nameFirst || '') + ' ' + (p.nameLast || '')).trim();

  function batValue(stat, s) {   // s: object with summed batting columns
    const ab = nz(s.AB), h = nz(s.H);
    const tb = h + nz(s['2B']) + 2 * nz(s['3B']) + 3 * nz(s.HR);
    const obpDen = ab + nz(s.BB) + nz(s.HBP) + nz(s.SF);
    const obpNum = h + nz(s.BB) + nz(s.HBP);
    switch (stat) {
      case 'TB': return tb;
      case 'AVG': return ab > 0 ? h / ab : null;
      case 'SLG': return ab > 0 ? tb / ab : null;
      case 'OBP': return obpDen > 0 ? obpNum / obpDen : null;
      case 'OPS': return (obpDen > 0 ? obpNum / obpDen : 0) + (ab > 0 ? tb / ab : 0);
      default: return nz(s[stat]);
    }
  }

  function pitValue(stat, s) {
    const ipo = nz(s.IPouts), ip = ipo / 3.0;
    switch (stat) {
      case 'IP': return ip;
      case 'ERA': return ipo > 0 ? 9.0 * nz(s.ER) / ip : null;
      case 'WHIP': return ipo > 0 ? (nz(s.BB) + nz(s.H)) / ip : null;
      default: return nz(s[stat]);
    }
  }

  /* Opponents' batting average over pitching rows: hits over batters faced
     less walks, hit batters and sacrifices. Null (a dash) unless every row
     recorded every part: pitchers' SH and SF begin in 1970, and reading a
     missing one as zero would run low. Mirrors OPP_AVG in app.py. */
  const OPP_PARTS = ['BFP', 'H', 'BB', 'HBP', 'SH', 'SF'];
  function oppAvg(rows) {
    if (!rows.length || !rows.every((r) => OPP_PARTS.every((c) => r[c] != null))) return null;
    let h = 0, ab = 0;
    for (const r of rows) { h += r.H; ab += r.BFP - r.BB - r.HBP - r.SH - r.SF; }
    return ab > 0 ? h / ab : null;
  }

  const paOf = (s) => nz(s.AB) + nz(s.BB) + nz(s.HBP) + nz(s.SH) + nz(s.SF);
  const round1 = (v) => (v == null ? null : Math.round(v * 10) / 10);

  /* Games the player's own league played — the base of the official rate
     qualifier. A player traded across leagues mid-season is held to the
     longest schedule he appeared in.

     Floored at MIN_SCHEDULE: some Lahman "leagues" are barnstorming
     fragments of a few recorded games, where 3.1 per game is a bar of three
     plate appearances and a 1-for-1 day wins the batting title. The
     recognised Negro major leagues all played 40+, so the floor leaves them
     on the real rule and only bites the fragments. */
  const MIN_SCHEDULE = 40;

  function leagueGames(a) {
    let g = 0;
    a.lgs.forEach((lg) => {
      const v = IDX.lgTeamG.get(a.yearID + '|' + (lg || '')) || 0;
      if (v > g) g = v;
    });
    return Math.max(g || IDX.maxTeamG.get(a.yearID) || 162, MIN_SCHEDULE);
  }

  /* ---------------------------------------------------- endpoints */
  /* The code a fan knows for each club Lahman's teamID spells otherwise
     ("1927|NYA" -> "NYY"), as app.py's team_codes gives it (1.6.2). */
  function teamCodes() {
    const out = {};
    for (const t of D.teams) {
      if (t.teamIDBR && t.teamIDBR !== t.teamID) out[t.yearID + '|' + t.teamID] = t.teamIDBR;
    }
    return out;
  }

  /* The leagues that played each season, as app.py's leagues_by_year gives
     it (1.6.2). */
  function leaguesByYear() {
    const seen = {};
    for (const t of D.teams) {
      if (!t.lgID) continue;
      (seen[t.yearID] = seen[t.yearID] || new Set()).add(t.lgID);
    }
    const out = {};
    for (const y of Object.keys(seen).sort()) out[y] = Array.from(seen[y]).sort();
    return out;
  }

  function apiMeta() {
    return {
      minYear: IDX.minYear, maxYear: IDX.maxYear,
      teamCodes: teamCodes(),
      leaguesByYear: leaguesByYear(),
      battingStats: BATTING_STATS, pitchingStats: PITCHING_STATS,
      fieldingStats: FIELDING_STATS, fieldingCareerOnly: FIELDING_CAREER_ONLY.slice(),
      catchingStats: CATCHING_STATS.slice(), catchingFrom: CATCHING_FROM,
      rateStats: RATE_BATTING.concat(RATE_PITCHING, RATE_FIELDING).sort(),
      teamStats: TEAM_STATS, teamRateStats: TEAM_RATES.slice().sort(),
      teamPostStats: TEAM_POST_STATS, managerStats: MANAGER_STATS,
      managerSpanOnly: MANAGER_SPAN_ONLY.slice().sort(),
      teamSeasonOnly: TEAM_SEASON_ONLY.slice(),
    };
  }

  /* Match quality, then fame, then playing time. Career games alone buries
     pitchers, who play a fraction of the games a position player does, and
     Negro League players, whose seasons ran 60 to 90 games rather than 154 —
     which is how "young" returned three journeyman infielders above Cy Young.
     Hall of Fame membership corrects both, since it does not care how the
     games were accumulated. Match quality still wins: a term buried mid-word
     ("ruth" in Caruthers) should not outrank the players named for it. */
  function matchTier(low, p) {
    const first = (p.nameFirst || '').toLowerCase();
    const last = (p.nameLast || '').toLowerCase();
    const full = (first + ' ' + last).trim();
    if (full === low || last === low) return 0;
    if (last.startsWith(low)) return 1;
    if (first.startsWith(low) || full.startsWith(low)) return 2;
    return 3;
  }

  /* Games in uniform, managed as well as played: Earl Weaver never played a
     major-league game and managed 2,541, and counting only the playing put
     him behind every Weaver who batted once. */
  function managed(pid) {
    const rows = IDX.mgrByPlayer.get(pid) || [];
    let g = 0, from = null, to = null;
    for (const m of rows) {
      g += nz(m.G);
      if (from == null || m.yearID < from) from = m.yearID;
      if (to == null || m.yearID > to) to = m.yearID;
    }
    return { g, from, to };
  }

  function apiSearch(q) {
    const term = (q.q || '').trim();
    if (term.length < 2) return { players: [] };
    const low = term.toLowerCase();
    const rx = new RegExp(
      term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '.*'), 'i');
    const hits = [];
    for (const p of D.people) {
      const full = fullName(p);
      if (rx.test(full) || rx.test(p.nameLast)) hits.push(p);
    }
    const mgr = new Map(hits.map((p) => [p.playerID, managed(p.playerID)]));
    const inUniform = (p) => nz(p.careerG) + mgr.get(p.playerID).g;
    hits.sort((a, b) =>
      matchTier(low, a) - matchTier(low, b) ||
      (IDX.hofIds.has(a.playerID) ? 0 : 1) - (IDX.hofIds.has(b.playerID) ? 0 : 1) ||
      inUniform(b) - inUniform(a));
    return {
      players: hits.slice(0, 25).map((p) => {
        const m = mgr.get(p.playerID);
        return {
          playerID: p.playerID,
          name: fullName(p),
          birthYear: p.birthYear,
          debut: (p.debut || '').slice(0, 4),
          finalGame: (p.finalGame || '').slice(0, 4),
          careerG: nz(p.careerG),
          managerG: m.g, managedFrom: m.from, managedTo: m.to,
        };
      }),
    };
  }

  /* A total keeps a blank blank, as SQL's SUM does: whole eras went without
     caught stealing, strikeouts or sacrifice flies, and a career of unknowns
     is not a career of zeros. The rate helpers read through nz(), so a blank
     still counts as nothing there. */
  function sumInto(acc, row, cols) {
    for (const c of cols) {
      if (row[c] != null) acc[c] = nz(acc[c]) + row[c];
      else if (!(c in acc)) acc[c] = null;
    }
  }
  const BAT_SUM_COLS = ['G', 'AB', 'R', 'H', '2B', '3B', 'HR', 'RBI', 'SB',
    'CS', 'BB', 'SO', 'HBP', 'SH', 'SF', 'IBB', 'GIDP'];
  const PIT_SUM_COLS = ['W', 'L', 'G', 'GS', 'CG', 'SHO', 'SV', 'IPouts',
    'H', 'ER', 'HR', 'BB', 'SO', 'GF', 'R', 'WP', 'HBP', 'BK', 'BFP'];

  /* Rounds in the order they are played, wild card to final, so a player's
     series read like the bracket: ROUND_ORDER in app.py. */
  function roundOrder(r) {
    if (r.includes('WC')) return 1;
    if (r.includes('DS') || r.endsWith('DIV') || r.startsWith('NLP')) return 2;
    if (r === 'WS' || r === 'NWS') return 4;
    return 3;
  }

  /* Regular-season lines in stint order; postseason ones (1.5) by series. */
  function byLine(post) {
    if (!post) return (a, b) => a.yearID - b.yearID || a.stint - b.stint;
    return (a, b) => a.yearID - b.yearID || roundOrder(a.round) - roundOrder(b.round)
      || (a.round < b.round ? -1 : a.round > b.round ? 1 : 0);
  }

  function careerBatting(pid, post) {
    const batRows = ((post ? IDX.batPostByPlayer : IDX.batByPlayer).get(pid) || [])
      .slice().sort(byLine(post));
    const batting = batRows.map((s) => ({
      yearID: s.yearID, [post ? 'round' : 'stint']: post ? s.round : s.stint,
      teamID: s.teamID, lgID: s.lgID,
      G: s.G, AB: s.AB, R: s.R, H: s.H, D2: s['2B'], D3: s['3B'], HR: s.HR,
      RBI: s.RBI, SB: s.SB, CS: s.CS, BB: s.BB, SO: s.SO, HBP: s.HBP, SH: s.SH,
      SF: s.SF, IBB: s.IBB, GIDP: s.GIDP,
      TB: batValue('TB', s), AVG: batValue('AVG', s), OBP: batValue('OBP', s),
      SLG: batValue('SLG', s), OPS: batValue('OPS', s),
    }));
    let battingTotals = null;
    if (batRows.length) {
      const acc = {};
      const years = new Set();
      for (const s of batRows) {
        sumInto(acc, s, BAT_SUM_COLS); years.add(s.yearID);
      }
      battingTotals = {
        years: years.size, G: acc.G, AB: acc.AB, R: acc.R, H: acc.H,
        D2: acc['2B'], D3: acc['3B'], HR: acc.HR, RBI: acc.RBI, SB: acc.SB,
        CS: acc.CS, BB: acc.BB, SO: acc.SO, HBP: acc.HBP, SH: acc.SH, SF: acc.SF,
        IBB: acc.IBB, GIDP: acc.GIDP,
        TB: batValue('TB', acc), AVG: batValue('AVG', acc),
        OBP: batValue('OBP', acc), SLG: batValue('SLG', acc),
        OPS: acc.AB > 0 ? batValue('OPS', acc) : null,
      };
    }
    return [batting, battingTotals];
  }

  function careerPitching(pid, post) {
    const pitRows = ((post ? IDX.pitPostByPlayer : IDX.pitByPlayer).get(pid) || [])
      .slice().sort(byLine(post));
    const pitching = pitRows.map((s) => ({
      yearID: s.yearID, [post ? 'round' : 'stint']: post ? s.round : s.stint,
      teamID: s.teamID, lgID: s.lgID,
      W: s.W, L: s.L, G: s.G, GS: s.GS, CG: s.CG, SHO: s.SHO, SV: s.SV,
      IP: round1(nz(s.IPouts) / 3.0), H: s.H, ER: s.ER, HR: s.HR,
      BB: s.BB, SO: s.SO, GF: s.GF, R: s.R, WP: s.WP, HBP: s.HBP, BK: s.BK,
      BFP: s.BFP, ERA: pitValue('ERA', s), WHIP: pitValue('WHIP', s),
      OppAVG: oppAvg([s]),
    }));
    let pitchingTotals = null;
    if (pitRows.length) {
      const acc = {};
      const years = new Set();
      for (const s of pitRows) { sumInto(acc, s, PIT_SUM_COLS); years.add(s.yearID); }
      pitchingTotals = {
        years: years.size, W: acc.W, L: acc.L, G: acc.G, GS: acc.GS,
        CG: acc.CG, SHO: acc.SHO, SV: acc.SV, IPouts: acc.IPouts,
        H: acc.H, ER: acc.ER, HR: acc.HR, BB: acc.BB, SO: acc.SO,
        GF: acc.GF, R: acc.R, WP: acc.WP, HBP: acc.HBP, BK: acc.BK, BFP: acc.BFP,
        IP: round1(nz(acc.IPouts) / 3.0),
        ERA: pitValue('ERA', acc), WHIP: pitValue('WHIP', acc),
        OppAVG: oppAvg(pitRows),
      };
    }
    return [pitching, pitchingTotals];
  }

  /* Career games at every position (1.7), the most first: _position_games in
     app.py. The outfield's three spots replace OF where they account for it,
     and a count nobody kept is null and comes last. */
  const POSITION_ORDER = ['P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF',
    'OF', 'DH', 'PH', 'PR'];
  function positionGames(pid, fielding) {
    const games = new Map(fielding.map((f) => [f.POS, f.G]));
    const row = IDX.posGames.get(pid);
    if (row) {
      const spots = ['LF', 'CF', 'RF'];
      const of = games.get('OF');
      if (of && spots.every((p) => row[p] !== null)
          && 100 * spots.reduce((n, p) => n + row[p], 0) >= 95 * of) {
        games.delete('OF');
        spots.filter((p) => row[p]).forEach((p) => games.set(p, row[p]));
      }
      // Fielding has pinch duty for some Negro League players too, and one
      // count is enough: the larger.
      ['DH', 'PH', 'PR'].filter((p) => row[p] !== 0 && nz(row[p]) >= nz(games.get(p)))
        .forEach((p) => games.set(p, row[p]));
    }
    return Array.from(games, ([POS, G]) => ({ POS, G }))
      .sort((a, b) => (a.G === null) - (b.G === null) || nz(b.G) - nz(a.G)
        || POSITION_ORDER.indexOf(a.POS) - POSITION_ORDER.indexOf(b.POS));
  }

  /* Runners against a catcher (1.7): a line per season and club, and the
     career. A season without a count is null, and leaves the career without
     one: _catching in app.py. */
  function catchingRecord(pid) {
    const add = (rows) => {
      const sum = (c) => (rows.some((f) => f[c] === null) ? null
        : rows.reduce((n, f) => n + f[c], 0));
      const G = rows.reduce((n, f) => n + nz(f.G), 0), SB = sum('SB'), CS = sum('CS');
      return { G, SB, CS, csPct: SB !== null && CS !== null && SB + CS > 0 ? CS / (SB + CS) : null };
    };
    const rows = (IDX.fldByPlayer.get(pid) || []).filter((f) => f.POS === 'C')
      .map((f) => ({ ...f, club: f.yearID + '|' + f.teamID }));
    if (!rows.length) return [[], null];
    const seasons = Array.from(groupBy(rows, 'club').values(), (own) => (
      { yearID: own[0].yearID, teamID: own[0].teamID, ...add(own) }))
      .sort((a, b) => a.yearID - b.yearID);
    return [seasons, { years: new Set(rows.map((f) => f.yearID)).size, ...add(rows) }];
  }

  /* October in the field (1.7): a line per series and position, and the
     career at each position. _post_fielding in app.py. */
  function postseasonFielding(pid) {
    const byPos = (a, b) => b.G - a.G || (a.POS < b.POS ? -1 : a.POS > b.POS ? 1 : 0);
    const line = byLine(true);
    const lines = (IDX.fldPostByPlayer.get(pid) || [])
      .map(({ playerID, ...f }) => f)
      .sort((a, b) => line(a, b) || byPos(a, b));
    const totals = Array.from(groupBy(lines, 'POS'), ([POS, own]) => {
      const t = { POS, years: new Set(own.map((f) => f.yearID)).size, series: own.length };
      for (const c of ['G', 'PO', 'A', 'E', 'DP']) t[c] = own.reduce((n, f) => n + nz(f[c]), 0);
      return t;
    }).sort(byPos);
    return [lines, totals];
  }

  function apiPlayer(pid) {
    const p = IDX.person.get(pid);
    if (!p) return { error: 'player not found' };

    const [batting, battingTotals] = careerBatting(pid, false);
    const [pitching, pitchingTotals] = careerPitching(pid, false);
    // His Octobers (1.5): one line per series, and the postseason career.
    const [postBatting, postBattingTotals] = careerBatting(pid, true);
    const [postPitching, postPitchingTotals] = careerPitching(pid, true);

    const [postFielding, postFieldingTotals] = postseasonFielding(pid);
    const [catching, catchingTotals] = catchingRecord(pid);

    const posAgg = new Map();
    for (const f of (IDX.fldByPlayer.get(pid) || [])) {
      let a = posAgg.get(f.POS);
      if (!a) { a = { POS: f.POS, years: new Set(), G: 0 }; posAgg.set(f.POS, a); }
      a.years.add(f.yearID);
      a.G += nz(f.G);
      sumInto(a, f, ['PO', 'A', 'E', 'DP']);  // never recorded stays null, a dash
    }
    const fielding = Array.from(posAgg.values())
      .map((a) => ({ POS: a.POS, years: a.years.size, G: a.G, PO: a.PO, A: a.A, E: a.E, DP: a.DP }))
      .sort((a, b) => b.G - a.G);

    /* Primary position per season, collapsed into contiguous runs. The career
       table above says where a player spent his time; this says when, which is
       what the totals destroy. Only his most-played position each season
       counts, so a shortstop's one inning in the outfield does not break the
       run, and a missed season does not either — Musial went to war in 1945,
       which is not a position change. Ties go to the alphabetically first
       position, matching the server's ORDER BY G DESC, POS. */
    const posByYear = new Map();
    for (const f of (IDX.fldByPlayer.get(pid) || [])) {
      const cur = posByYear.get(f.yearID);
      const g = nz(f.G);
      if (!cur || g > cur.g || (g === cur.g && f.POS < cur.POS)) {
        posByYear.set(f.yearID, { POS: f.POS, g });
      }
    }
    const positions = [];
    for (const y of Array.from(posByYear.keys()).sort((a, b) => a - b)) {
      const pos = posByYear.get(y).POS;
      const last = positions[positions.length - 1];
      if (last && last.POS === pos) last.lastYear = y;
      else positions.push({ POS: pos, firstYear: y, lastYear: y });
    }

    const awards = D.awards.filter((a) => a.playerID === pid)
      .sort((a, b) => a.yearID - b.yearID)
      .map((a) => ({ awardID: a.awardID, yearID: a.yearID, lgID: a.lgID, notes: null }));
    const allstar = D.allstar.filter((a) => a.playerID === pid)
      .map((a) => a.yearID).sort((a, b) => a - b);
    const hofRow = D.hof.find((h) => h.playerID === pid);
    const [managing, managingTotals] = managingRecord(pid);
    // Where he finished in each award's voting (1.6): AWARD_FINISHES in
    // app.py, a rank counted against the same award, year and league.
    const awardVotes = (IDX.votesByPlayer.get(pid) || []).map((v) => {
      const ballot = (IDX.votesByYear.get(v.yearID) || [])
        .filter((o) => o.awardID === v.awardID && o.lgID === v.lgID);
      return {
        awardID: v.awardID, yearID: v.yearID, lgID: v.lgID,
        pointsWon: v.pointsWon, pointsMax: v.pointsMax, votesFirst: v.votesFirst,
        rank: 1 + ballot.filter((o) => o.pointsWon > v.pointsWon).length,
        tied: ballot.filter((o) => o.pointsWon === v.pointsWon).length > 1 ? 1 : 0,
      };
    }).sort((a, b) => a.yearID - b.yearID ||
      (a.awardID < b.awardID ? -1 : a.awardID > b.awardID ? 1 : 0));
    // Every Hall of Fame ballot that counted his votes; a run-off after the
    // ballot it settled (HOF_BALLOTS in app.py).
    const hofVotes = (IDX.hofVotesByPlayer.get(pid) || []).map((h) => ({
      yearid: h.yearid, votedBy: h.votedBy, ballots: h.ballots,
      needed: h.needed, votes: h.votes, inducted: h.inducted,
    })).sort((a, b) => a.yearid - b.yearid ||
      (a.votedBy === 'Run Off') - (b.votedBy === 'Run Off') ||
      (a.votedBy < b.votedBy ? -1 : a.votedBy > b.votedBy ? 1 : 0));
    return {
      bio: p,
      batting, battingTotals, pitching, pitchingTotals,
      fielding, positions, positionGames: positionGames(pid, fielding),
      catching, catchingTotals, managing, managingTotals, awards, allstar,
      hof: hofRow ? { yearid: hofRow.yearid, votedBy: hofRow.votedBy, category: hofRow.category } : null,
      awardVotes, hofVotes,
      postBatting, postBattingTotals, postPitching, postPitchingTotals,
      postFielding, postFieldingTotals,
    };
  }

  /* The stint that managed the club in October; crew is that club-year's
     managers in inseason order. The last stint, unless it was a stand-in:
     fewer than 20 games after the season's first manager, as when a coach
     runs the last game once a club has clinched (Torre's Yankees, 2004-2007).
     Sveum's 2008 Brewers and Alomar's 2020 Indians were real changes. See
     OCTOBER_MANAGER in app.py. */
  const REAL_LATE_CHANGES = new Set(['2008|MIL', '2020|CLE']);
  function octoberInseason(crew, yearID, teamID) {
    const last = crew[crew.length - 1];
    if (nz(last.G) < 20 && last.inseason === 2 &&
        !REAL_LATE_CHANGES.has(yearID + '|' + teamID)) return 1;
    return last.inseason;
  }

  /* Every club he ran, one row per stint: Cochrane ran the 1936 Tigers,
     handed them to Del Baker for 34 games and came back, so that year is two
     rows. October goes to whoever was in the dugout at the end — the 1978
     Yankees' title is Bob Lemon's, not Billy Martin's — unless that was a
     stand-in (octoberInseason). Same as app.py. */
  function managingRecord(pid) {
    const rows = (IDX.mgrByPlayer.get(pid) || []).slice()
      .sort((a, b) => a.yearID - b.yearID || a.inseason - b.inseason);
    if (!rows.length) return [[], null];
    const out = rows.map((m) => {
      const k = m.yearID + '|' + m.teamID;
      const t = IDX.teamByYear.get(k) || {};
      const crew = IDX.mgrByTeamYear.get(k) || [];
      const finished = crew.length && octoberInseason(crew, m.yearID, m.teamID) === m.inseason;
      return {
        yearID: m.yearID, teamID: m.teamID, lgID: t.lgID, divID: t.divID,
        name: t.name, inseason: m.inseason, G: m.G, W: m.W, L: m.L,
        Rank: t.Rank, playerMgr: m.plyrMgr === 'Y' ? 1 : 0,
        wonWS: finished && t.WSWin === 'Y' ? 1 : 0,
        wonLg: finished && t.LgWin === 'Y' ? 1 : 0,
        post: finished ? (IDX.postByTeamYear.get(k) || []) : [],
      };
    });
    const sum = (f) => out.reduce((n, r) => n + nz(r[f]), 0);
    return [out, {
      years: new Set(out.map((r) => r.yearID)).size,
      G: sum('G'), W: sum('W'), L: sum('L'),
      pennants: sum('wonLg'), titles: sum('wonWS'),
    }];
  }

  function apiTeams(q) {
    const year = +q.year || 0;
    const teams = D.teams.filter((t) => t.yearID === year)
      .map((t) => ({
        yearID: t.yearID, lgID: t.lgID, divID: t.divID, teamID: t.teamID,
        name: t.name, Rank: t.Rank, G: t.G, W: t.W, L: t.L, R: t.R, RA: t.RA,
        wonWS: t.WSWin === 'Y' ? 1 : 0, wonLg: t.LgWin === 'Y' ? 1 : 0,
      }))
      .sort((a, b) =>
        leagueCompare(a.lgID, b.lgID) ||
        (a.divID || '').localeCompare(b.divID || '') ||
        nz(a.Rank) - nz(b.Rank) || nz(b.W) - nz(a.W));
    return { teams };
  }

  /* AL, then NL, then every other league alphabetically: LEAGUE_ORDER in
     app.py. */
  function leagueCompare(a, b) {
    const rank = (lg) => (lg === 'AL' ? 0 : lg === 'NL' ? 1 : 2);
    return rank(a || '') - rank(b || '') || (a || '').localeCompare(b || '');
  }

  function apiPostseason(q) {
    const year = +q.year || 0;
    const names = new Map();
    for (const t of D.teams) {
      if (t.yearID === year) names.set(t.teamID, t.name);
    }
    const series = D.seriespost.filter((s) => s.yearID === year).map((s) => ({
      round: s.round,
      teamIDwinner: s.teamIDwinner, lgIDwinner: s.lgIDwinner,
      teamIDloser: s.teamIDloser, lgIDloser: s.lgIDloser,
      wins: s.wins, losses: s.losses, ties: s.ties,
      winnerName: names.get(s.teamIDwinner) || null,
      loserName: names.get(s.teamIDloser) || null,
    }));
    return { series, year };
  }

  /* A season's award ballots (1.6): api_awards in app.py. Each ballot is an
     award and a league, most points first; teams are the clubs he played for
     that year in stint order. */
  const AWARD_VOTE_ORDER = ['Most Valuable Player', 'Cy Young Award', 'Rookie of the Year',
    'BBWAA Manager of the Year'];
  // Ballots whose clubs are the ones a man managed (MANAGER_AWARDS in app.py).
  const MANAGER_AWARDS = new Set(['BBWAA Manager of the Year']);
  function apiAwards(q) {
    const year = +q.year || 0;
    const rows = (IDX.votesByYear.get(year) || []).slice().sort((a, b) =>
      b.pointsWon - a.pointsWon || (a.playerID < b.playerID ? -1 : a.playerID > b.playerID ? 1 : 0));
    const ballots = new Map();
    for (const r of rows) {
      const key = r.awardID + '|' + r.lgID;
      if (!ballots.has(key)) ballots.set(key, []);
      ballots.get(key).push(r);
    }
    const clubs = (pid, award) => {
      const out = [];
      if (MANAGER_AWARDS.has(award)) {
        (IDX.mgrByPlayer.get(pid) || []).filter((m) => m.yearID === year)
          .sort((a, b) => a.inseason - b.inseason)
          .forEach((m) => { if (!out.includes(m.teamID)) out.push(m.teamID); });
      } else {
        (IDX.batByPlayer.get(pid) || []).filter((b) => b.yearID === year)
          .sort((a, b) => a.stint - b.stint)
          .forEach((b) => { if (!out.includes(b.teamID)) out.push(b.teamID); });
      }
      // 1.6.2: the code a fan knows, as app.py gives it
      return out.map((t) => (IDX.teamByYear.get(year + '|' + t) || {}).teamIDBR || t).join('/');
    };
    const lgRank = (lg) => (lg === 'AL' ? 0 : lg === 'NL' ? 1 : 2);
    const awardRank = (a) => {
      const i = AWARD_VOTE_ORDER.indexOf(a);
      return i < 0 ? AWARD_VOTE_ORDER.length : i;
    };
    const keys = Array.from(ballots.keys()).sort((x, y) => {
      const [ax, lx] = x.split('|'), [ay, ly] = y.split('|');
      return awardRank(ax) - awardRank(ay) || (ax < ay ? -1 : ax > ay ? 1 : 0) ||
        lgRank(lx) - lgRank(ly) || (lx < ly ? -1 : lx > ly ? 1 : 0);
    });
    const awards = keys.map((key) => {
      const votes = ballots.get(key);
      const most = Math.max(0, ...votes.map((v) => v.pointsMax || 0));
      return {
        awardID: votes[0].awardID, lgID: votes[0].lgID, pointsMax: most || null,
        votes: votes.map((v) => {
          const pe = IDX.person.get(v.playerID);
          return {
            playerID: v.playerID, name: pe ? fullName(pe) : '',
            teams: clubs(v.playerID, v.awardID),
            pointsWon: v.pointsWon, votesFirst: v.votesFirst,
            rank: 1 + votes.filter((o) => o.pointsWon > v.pointsWon).length,
            tied: votes.filter((o) => o.pointsWon === v.pointsWon).length > 1,
            share: v.pointsMax ? v.pointsWon / v.pointsMax : null,
          };
        }),
      };
    });
    return { year, awards };
  }

  function apiRoster(q) {
    const year = +q.year || 0, team = q.team || '';
    // POS with most games per player for this year+team
    const posBest = new Map();
    for (const f of D.fielding) {
      if (f.yearID !== year || f.teamID !== team) continue;
      const cur = posBest.get(f.playerID);
      if (!cur || nz(f.G) > cur.g) posBest.set(f.playerID, { pos: f.POS, g: nz(f.G) });
    }
    const bAgg = new Map();
    for (const b of D.batting) {
      if (b.yearID !== year || b.teamID !== team) continue;
      let a = bAgg.get(b.playerID);
      if (!a) { a = { playerID: b.playerID }; bAgg.set(b.playerID, a); }
      sumInto(a, b, BAT_SUM_COLS);
    }
    const batters = Array.from(bAgg.values()).map((a) => {
      const pe = IDX.person.get(a.playerID);
      return {
        playerID: a.playerID,
        name: pe ? fullName(pe) : a.playerID,
        POS: (posBest.get(a.playerID) || {}).pos || '',
        G: a.G, AB: a.AB, R: a.R, H: a.H, D2: a['2B'], D3: a['3B'],
        HR: a.HR, RBI: a.RBI, SB: a.SB, CS: a.CS, BB: a.BB,
        AVG: a.AB > 0 ? a.H / a.AB : null,
        OBP: batValue('OBP', a), SLG: batValue('SLG', a),
        OPS: a.AB > 0 ? batValue('OPS', a) : null,
        idle: paOf(a) === 0 && !nz(a.R) && !nz(a.SB) && !nz(a.CS),
      };
    })
      // Pitchers who did nothing on offense are left out (1.4): the HAVING
      // in api_roster says why.
      .filter((r) => !(r.POS === 'P' && r.idle))
      .map(({ idle, ...r }) => r)
      .sort((x, y) => nz(y.AB) - nz(x.AB) || nz(y.G) - nz(x.G));

    const pAgg = new Map();
    for (const p of D.pitching) {
      if (p.yearID !== year || p.teamID !== team) continue;
      let a = pAgg.get(p.playerID);
      if (!a) { a = { playerID: p.playerID }; pAgg.set(p.playerID, a); }
      sumInto(a, p, PIT_SUM_COLS);
    }
    const pitchers = Array.from(pAgg.values()).map((a) => {
      const pe = IDX.person.get(a.playerID);
      return {
        playerID: a.playerID,
        name: pe ? fullName(pe) : a.playerID,
        W: a.W, L: a.L, G: a.G, GS: a.GS, SV: a.SV,
        IP: round1(nz(a.IPouts) / 3.0), SO: a.SO, BB: a.BB,
        ERA: pitValue('ERA', a),
      };
    }).sort((x, y) => nz(y.IP) - nz(x.IP));

    const t = D.teams.find((r) => r.yearID === year && r.teamID === team);
    // The franchise the club belongs to, under its current name.
    const f = t && D.franchises.find((r) => r.franchID === t.franchID);
    const managers = (IDX.mgrByTeamYear.get(year + '|' + team) || []).map((m) => {
      const pe = IDX.person.get(m.playerID);
      return { playerID: m.playerID, name: pe ? fullName(pe) : m.playerID,
        playerMgr: m.plyrMgr === 'Y' ? 1 : 0, G: m.G, W: m.W, L: m.L };
    });
    // Every series the club played that October, told from its side.
    const postseason = [];
    for (const s of D.seriespost) {
      if (s.yearID !== year) continue;
      const won = s.teamIDwinner === team;
      if (!won && s.teamIDloser !== team) continue;
      const opponent = won ? s.teamIDloser : s.teamIDwinner;
      const o = IDX.teamByYear.get(year + '|' + opponent);
      postseason.push({ round: s.round, won: won ? 1 : 0, opponent,
        wins: won ? s.wins : s.losses, losses: won ? s.losses : s.wins,
        ties: s.ties, opponentName: o ? o.name : null });
    }
    return {
      team: t ? { name: t.name, W: t.W, L: t.L, Rank: t.Rank, lgID: t.lgID, divID: t.divID,
        franchID: t.franchID, franchName: f ? f.name : null,
        attendance: t.attendance } : null,
      managers, postseason,
      parks: IDX.parksByTeamYear.get(year + '|' + team) || [],
      teamStats: teamRanks(teamYear(year, ROSTER_TEAM_STATS), team),
      batters, pitchers,
    };
  }

  /* The Negro Leagues as one Leaders choice: NEGRO_LEAGUES in app.py. */
  const LEAGUE_GROUPS = {
    NEG: ['NNL', 'ECL', 'ANL', 'EWL', 'NSL', 'NN2', 'NAL', 'EAS', 'IND', 'WES', 'NAC', 'INT'],
  };

  /* A test for one stat line: in this league (or group) and/or with this
     franchise. line_filter in app.py. */
  function lineFilter(lg, franch) {
    const lgs = lg ? new Set(LEAGUE_GROUPS[lg] || [lg]) : null;
    return (r) => {
      if (lgs && !lgs.has(r.lgID)) return false;
      if (franch) {
        const t = IDX.teamByYear.get(r.yearID + '|' + r.teamID);
        if (!t || t.franchID !== franch) return false;
      }
      return true;
    };
  }

  /* lg keeps one league's lines (or a group's), as a season tile counts them;
     franch keeps one franchise's. */
  /* Postseason boards (1.5): the bars are in app.py, which says why. A
     single postseason is held to 3.1 PA or 1 IP per game his club played
     that October, floored at five games; a span to 25 PA or 10 IP a year,
     capped at 100 PA / 40 IP. */
  const POST_MIN_GAMES = 5;
  const POST_PA_PER_YEAR = 25, POST_PA_CAP = 100;
  const POST_IP_PER_YEAR = 10, POST_IP_CAP = 40;
  /* World Series boards: Lahman's "WS" rounds only, with a sweep's four
     games as the floor and half the postseason's span bar (see app.py). */
  const WS_ROUND = 'WS';
  const WS_MIN_GAMES = 4;
  const WS_PA_PER_YEAR = 10, WS_PA_CAP = 50;
  const WS_IP_PER_YEAR = 5, WS_IP_CAP = 25;

  function postGames(a) {
    let g = 0;
    a.teams.forEach((t) => { g = Math.max(g, IDX.postGames.get(a.yearID + '|' + t) || 0); });
    return Math.max(g, POST_MIN_GAMES);
  }

  function wsGames(a) {
    let g = 0;
    a.teams.forEach((t) => { g = Math.max(g, IDX.wsGames.get(a.yearID + '|' + t) || 0); });
    return Math.max(g, WS_MIN_GAMES);
  }

  /* A fielding board's figure from summed rows: _fielding_value in app.py. A
     catcher's counts need every row in the sum to have one. */
  function fieldingValue(stat, a) {
    if (!CATCHING_STATS.includes(stat)) return a.G;
    if (stat !== 'CSPCT') return a[stat];
    return a.SB !== null && a.CS !== null && a.SB + a.CS > 0 ? a.CS / (a.SB + a.CS) : null;
  }

  /* The rows at a position, summed by whatever `key` says. */
  function fieldingSums(stat, y0, y1, lg, franch, key) {
    const pos = CATCHING_STATS.includes(stat) ? 'C' : stat;
    const keep = teamFilter(lg, franch);
    const agg = new Map();
    for (const f of D.fielding) {
      if (f.POS !== pos || f.yearID < y0 || f.yearID > y1) continue;
      const t = IDX.teamByYear.get(f.yearID + '|' + f.teamID);
      if (!t || !keep(t)) continue;
      const k = key(f, t);
      let a = agg.get(k);
      if (!a) {
        a = { playerID: f.playerID, yearID: f.yearID, lgID: t.lgID, G: 0, SB: 0, CS: 0,
          years: new Set(), teams: new Set(), lgGames: 0 };
        agg.set(k, a);
      }
      a.years.add(f.yearID);
      a.teams.add(f.teamID);
      a.G += nz(f.G);
      for (const c of ['SB', 'CS']) a[c] = a[c] === null || f[c] === null ? null : a[c] + f[c];
      a.lgGames = Math.max(a.lgGames, IDX.lgTeamG.get(f.yearID + '|' + t.lgID) || 0);
    }
    return Array.from(agg.values());
  }

  const caughtEnough = (a) => a.G * 162 >= CATCHING_GAMES * Math.min(a.lgGames, 162);

  /* _fielding_leaders in app.py. */
  function fieldingLeaders(stat, y0, y1, limit, perSeason, lg, franch) {
    if (!(stat in FIELDING_STATS)) throw new Error('bad stat');
    const byRank = (x, y) => y.value - x.value || nz(y.G) - nz(x.G)
      || (x.playerID < y.playerID ? -1 : x.playerID > y.playerID ? 1 : nz(x.yearID) - nz(y.yearID));
    const name = (id) => { const pe = IDX.person.get(id); return pe ? fullName(pe) : id; };
    if (FIELDING_CAREER_ONLY.includes(stat)) {
      if (perSeason || lg || franch || y0 > IDX.minYear || y1 < IDX.maxYear) {
        throw new Error('whole careers only');
      }
      const rows = stat === 'OF'
        ? fieldingSums('OF', y0, y1, null, null, (f) => f.playerID)
          .map((a) => ({ playerID: a.playerID, value: a.G }))
        : D.positiongames.map((r) => ({ playerID: r.playerID, value: r[stat] }));
      // The years are the whole career's, not the years at the position.
      return rows.filter((r) => r.value > 0).sort(byRank).slice(0, limit).map((r) => {
        const years = (IDX.batByPlayer.get(r.playerID) || []).map((b) => b.yearID);
        return { playerID: r.playerID, yearID: null, nyears: null,
          firstYear: Math.min(...years), lastYear: Math.max(...years),
          nteams: 0, teamID: null, value: r.value, name: name(r.playerID) };
      });
    }
    if (CATCHING_STATS.includes(stat)) y0 = Math.max(y0, CATCHING_FROM);
    const rate = RATE_FIELDING.includes(stat);
    const bar = Math.min(CATCHING_GAMES_CAP, CATCHING_GAMES * (y1 - y0 + 1));
    return fieldingSums(stat, y0, y1, lg, franch,
      (f) => (perSeason ? f.playerID + '|' + f.yearID : f.playerID))
      .map((a) => ({ a, value: fieldingValue(stat, a) }))
      .filter(({ a, value }) => value !== null
        && (rate ? (perSeason ? caughtEnough(a) : a.G >= bar) : value > 0))
      .map(({ a, value }) => {
        const years = [...a.years], teams = [...a.teams].sort();
        return { playerID: a.playerID, yearID: perSeason ? a.yearID : null,
          nyears: years.length, firstYear: Math.min(...years), lastYear: Math.max(...years),
          nteams: teams.length, teamID: teams[0], G: a.G, value, name: name(a.playerID) };
      })
      .sort(byRank).slice(0, limit);
  }

  /* _fielding_history in app.py. */
  function fieldingHistory(stat, y0, y1, lg, franch) {
    if (!(stat in FIELDING_STATS) || FIELDING_CAREER_ONLY.includes(stat)) throw new Error('bad stat');
    if (CATCHING_STATS.includes(stat)) y0 = Math.max(y0, CATCHING_FROM);
    const best = new Map();
    for (const a of fieldingSums(stat, y0, y1, lg, franch,
      (f, t) => f.yearID + '|' + t.lgID + '|' + f.playerID)) {
      let value = fieldingValue(stat, a);
      if (!a.lgID || value === null || (RATE_FIELDING.includes(stat) && !caughtEnough(a))) continue;
      value = Math.round(value * 1e9) / 1e9;
      if (value <= 0) continue;
      const k = a.yearID + '|' + a.lgID, e = best.get(k);
      const pe = IDX.person.get(a.playerID);
      const leader = { playerID: a.playerID, name: pe ? fullName(pe) : a.playerID,
        teamID: [...a.teams].sort()[0] };
      if (!e || value > e.value) {
        best.set(k, { yearID: a.yearID, lgID: a.lgID, value, tied: 1, leaders: [leader] });
      } else if (value === e.value) { e.leaders.push(leader); e.tied++; }
    }
    const order = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
    best.forEach((e) => e.leaders.sort((x, y) => order(x.name, y.name) || order(x.playerID, y.playerID)));
    return Array.from(best.values())
      .sort((x, y) => y.yearID - x.yearID || leagueCompare(x.lgID, y.lgID));
  }

  function leaders(cat, stat, y0, y1, limit, perSeason, lg, franch, post, ws) {
    if (cat === 'fielding') {
      if (post) throw new Error('no postseason fielding board');
      return fieldingLeaders(stat, y0, y1, limit, perSeason, lg, franch);
    }
    ws = !!(post && ws);
    const pitching = cat === 'pitching';
    const stats = pitching ? PITCHING_STATS : BATTING_STATS;
    if (!(stat in stats)) throw new Error('bad stat');
    const rows = post ? (pitching ? D.pitchingpost : D.battingpost)
      : (pitching ? D.pitching : D.batting);
    const sumCols = pitching ? PIT_SUM_COLS : BAT_SUM_COLS;
    const valueFn = pitching ? pitValue : batValue;
    const isRate = (pitching ? RATE_PITCHING : RATE_BATTING).includes(stat);
    const asc = ASCENDING.includes(stat);
    const keep = lineFilter(lg, franch);

    const agg = new Map();
    for (const r of rows) {
      if (r.yearID < y0 || r.yearID > y1) continue;
      if (ws && r.round !== WS_ROUND) continue;
      if (!keep(r)) continue;
      const key = perSeason ? r.playerID + '|' + r.yearID : r.playerID;
      let a = agg.get(key);
      if (!a) {
        a = { playerID: r.playerID, yearID: perSeason ? r.yearID : null,
          teams: new Set(), years: new Set(), lgs: new Set(), teamID: r.teamID };
        agg.set(key, a);
      }
      a.teams.add(r.teamID);
      a.years.add(r.yearID);
      a.lgs.add(r.lgID);
      if (r.teamID < a.teamID) a.teamID = r.teamID;
      sumInto(a, r, sumCols);
    }

    const nyears = y1 - y0 + 1;
    const minPA = ws ? Math.min(WS_PA_CAP, WS_PA_PER_YEAR * nyears)
      : post ? Math.min(POST_PA_CAP, POST_PA_PER_YEAR * nyears)
      : Math.min(3000, 400 * nyears);
    const minIP = ws ? Math.min(WS_IP_CAP, WS_IP_PER_YEAR * nyears)
      : post ? Math.min(POST_IP_CAP, POST_IP_PER_YEAR * nyears)
      : Math.min(1000, 130 * nyears);
    const games = ws ? wsGames : post ? postGames : leagueGames;
    const out = [];
    for (const a of agg.values()) {
      const value = valueFn(stat, a);
      if (value == null) continue;
      if (isRate) {
        if (!pitching) {
          const need = perSeason ? 3.1 * games(a) : minPA;
          if (paOf(a) < need) continue;
        } else {
          const need = perSeason ? games(a) : minIP;
          if (nz(a.IPouts) / 3.0 < need) continue;
        }
      }
      const row = a2row(a, value);
      // A postseason ties in heaps (a 0.00 ERA in dozens of Octobers), so
      // there the larger body of work ranks first, as in app.py.
      if (post) row.work = pitching ? nz(a.IPouts) : paOf(a);
      out.push(row);
    }
    out.sort((x, y) => (asc ? x.value - y.value : y.value - x.value)
      || (post ? y.work - x.work : 0)
      || (x.playerID < y.playerID ? -1 : 1));
    if (post) out.forEach((r) => { delete r.work; });
    return out.slice(0, limit);

    function a2row(a, value) {
      const pe = IDX.person.get(a.playerID);
      let first = Infinity, last = 0;
      a.years.forEach((y) => {
        if (y < first) first = y;
        if (y > last) last = y;
      });
      return {
        playerID: a.playerID, yearID: a.yearID,
        nyears: a.years.size, firstYear: first, lastYear: last,
        nteams: a.teams.size, teamID: a.teamID,
        value,
        name: pe ? fullName(pe) : a.playerID,
      };
    }
  }

  /* The two Triple Crowns, which is what a season is remembered by.
     Deliberately not the full stat catalogue — the Leaders tab is there for
     that, and this panel earns its place by being glanceable. */
  const DASHBOARD_STATS = [['batting', 'AVG'], ['batting', 'HR'],
    ['batting', 'RBI'], ['pitching', 'W'], ['pitching', 'ERA'],
    ['pitching', 'SO']];

  function dashboardTop(rows, valueOf, qualifies, ascending) {
    let best = null, winners = [];
    for (const r of rows) {
      if (!qualifies(r)) continue;
      let v = valueOf(r);
      if (v == null) continue;
      v = Math.round(v * 1e9) / 1e9;
      if (best == null || (ascending ? v < best : v > best)) {
        best = v; winners = [r];
      } else if (v === best) winners.push(r);
    }
    return { best, winners };
  }

  function apiSeasonDashboard(q) {
    const year = +q.year || 0;
    const games = new Map();
    for (const t of D.teams) {
      if (t.yearID !== year || !t.lgID) continue;
      const decided = nz(t.W) + nz(t.L);   // ties are not schedule, see finalize
      if (decided > (games.get(t.lgID) || 0)) games.set(t.lgID, decided);
    }
    if (!games.size) return { year, leagues: [] };

    // one pass per table, aggregating each player within each league
    const agg = (rows, cols) => {
      const m = new Map();
      for (const r of rows) {
        if (r.yearID !== year || !r.lgID) continue;
        const k = r.lgID + '|' + r.playerID;
        let a = m.get(k);
        if (!a) {
          a = { lgID: r.lgID, playerID: r.playerID, teamID: r.teamID };
          m.set(k, a);
        }
        if (r.teamID < a.teamID) a.teamID = r.teamID;
        for (const c of cols) {
          if (r[c] != null) a[c] = nz(a[c]) + r[c];   // null stays null
        }
        a.PA = nz(a.PA) + paOf(r);
      }
      return m;
    };
    const bat = agg(D.batting, ['H', 'AB', 'HR', 'RBI']);
    const pit = agg(D.pitching, ['W', 'SO', 'IPouts', 'ER']);
    const byLg = new Map();
    for (const a of bat.values()) {
      if (!byLg.has(a.lgID)) byLg.set(a.lgID, { b: [], p: [] });
      byLg.get(a.lgID).b.push(a);
    }
    for (const a of pit.values()) {
      if (!byLg.has(a.lgID)) byLg.set(a.lgID, { b: [], p: [] });
      byLg.get(a.lgID).p.push(a);
    }

    const named = (r) => {
      const pe = IDX.person.get(r.playerID);
      return { playerID: r.playerID, teamID: r.teamID,
        name: pe ? fullName(pe) : r.playerID };
    };

    const leagues = Array.from(games.keys()).sort(leagueCompare).map((lg) => {
      const rows = byLg.get(lg) || { b: [], p: [] };
      const bar = Math.max(games.get(lg) || 0, MIN_SCHEDULE);
      const tiles = DASHBOARD_STATS.map(([cat, stat]) => {
        let res, label;
        if (cat === 'batting') {
          label = BATTING_STATS[stat];
          res = stat === 'AVG'
            ? dashboardTop(rows.b, (r) => (r.AB ? r.H / r.AB : null),
              (r) => nz(r.PA) >= 3.1 * bar, false)
            : dashboardTop(rows.b, (r) => nz(r[stat]), () => true, false);
        } else {
          label = PITCHING_STATS[stat];
          res = stat === 'ERA'
            ? dashboardTop(rows.p, (r) => (r.IPouts ? 9.0 * nz(r.ER) / (r.IPouts / 3.0) : null),
              (r) => nz(r.IPouts) / 3.0 >= bar, true)
            : dashboardTop(rows.p, (r) => nz(r[stat]), () => true, false);
        }
        // a column the league never kept reads as zero for everyone and ties
        // the whole roster — 1903 Eastern Independent Clubs had 24 home run
        // "leaders" on nothing. Say it was not recorded instead.
        const src = (cat === 'batting' ? BATTING_SOURCE : PITCHING_SOURCE)[stat];
        const pool = cat === 'batting' ? rows.b : rows.p;
        let recorded = pool.some((r) => r[src] != null);
        let value = res.best, winners = res.winners;
        if (!recorded || (value === 0 && !ASCENDING.includes(stat))) {
          value = null; winners = []; recorded = false;
        }
        return { cat, stat, label, value, recorded,
          leaders: winners.slice(0, 3).map(named), tied: winners.length };
      });
      return { lgID: lg, games: games.get(lg), tiles,
        teamTiles: teamTiles(teamYear(year, TEAM_TILES).filter((c) => c.lgID === lg)) };
    });
    return { year, leagues };
  }

  /* Franchise history is precomputed by build_site.py (franchises.py owns
     the name/location era logic); here it only needs reshaping. */
  function franchiseSummary(f) {
    return Object.assign({}, f, {
      former: f.former ? f.former.split('|') : [],
    });
  }

  function apiFranchises() {
    return { franchises: D.franchises.map(franchiseSummary) };
  }

  function apiFranchise(fid) {
    const f = D.franchises.find((r) => r.franchID === fid);
    if (!f) return { error: 'franchise not found' };
    const eras = (IDX.erasByFranch.get(fid) || [])
      .slice().sort((a, b) => a.firstYear - b.firstYear);
    const seasons = (IDX.teamsByFranch.get(fid) || []).slice()
      .sort((a, b) => a.yearID - b.yearID)
      .map((t) => ({
        yearID: t.yearID, teamID: t.teamID, lgID: t.lgID, divID: t.divID,
        name: t.name, Rank: t.Rank, G: t.G, W: t.W, L: t.L, R: t.R, RA: t.RA,
        wonWS: t.WSWin === 'Y' ? 1 : 0, wonLg: t.LgWin === 'Y' ? 1 : 0,
        post: IDX.postByTeamYear.get(t.yearID + '|' + t.teamID) || [],
        managers: (IDX.mgrByTeamYear.get(t.yearID + '|' + t.teamID) || [])
          .map((m) => {
            const pe = IDX.person.get(m.playerID);
            return { playerID: m.playerID, name: pe ? fullName(pe) : m.playerID,
              playerMgr: m.plyrMgr === 'Y', W: m.W, L: m.L };
          }),
      }));
    return {
      franchise: franchiseSummary(f),
      eras: eras.filter((e) => e.kind === 'name').map((e) => ({
        name: e.label, firstYear: e.firstYear, lastYear: e.lastYear,
        teamID: e.teamID, lgID: e.lgID,
      })),
      locations: eras.filter((e) => e.kind === 'location').map((e) => ({
        location: e.label, firstYear: e.firstYear, lastYear: e.lastYear,
      })),
      parks: (IDX.parksByFranch.get(fid) || []).slice()
        .sort((a, b) => a.firstYear - b.firstYear)
        .map((p) => ({ park: p.park, alias: p.alias, city: p.city, state: p.state,
          firstYear: p.firstYear, lastYear: p.lastYear })),
      seasons,
    };
  }

  /* Each league's leader in one stat, every year, newest first. The other
     spans answer "who was best" once; this answers it repeatedly, so one page
     carries the whole line of succession. Ties are kept, not broken. */
  function apiHistory(q) {
    let y0 = +q.start || 0, y1 = +q.end || 0;
    if (y1 < y0) { const t = y0; y0 = y1; y1 = t; }
    const stat = q.stat || 'HR', cat = q.cat || 'batting';
    if (q.who === 'teams') {
      const lg = q.lg || null, franch = q.franch || null;
      return { rows: teamHistory(cat, stat, y0, y1, lg, franch), stat, cat,
        start: y0, end: y1, lg, franch, who: 'teams' };
    }
    if (cat === 'fielding') {
      const lg = q.lg || null, franch = q.franch || null;
      return { rows: fieldingHistory(stat, y0, y1, lg, franch), stat, cat, lg, franch, end: y1,
        start: CATCHING_STATS.includes(stat) ? Math.max(y0, CATCHING_FROM) : y0 };
    }
    const pitching = cat === 'pitching';
    const stats = pitching ? PITCHING_STATS : BATTING_STATS;
    if (!(stat in stats)) throw new Error('bad stat');
    const src = pitching ? D.pitching : D.batting;
    const sumCols = pitching ? PIT_SUM_COLS : BAT_SUM_COLS;
    const valueFn = pitching ? pitValue : batValue;
    const isRate = (pitching ? RATE_PITCHING : RATE_BATTING).includes(stat);
    const asc = ASCENDING.includes(stat);
    const lg = q.lg || null, franch = q.franch || null;
    const keep = lineFilter(lg, franch);

    const srcCol = (pitching ? PITCHING_SOURCE : BATTING_SOURCE)[stat];
    const recorded = new Set();   // "year|lg" that kept this column at all

    const agg = new Map();
    for (const r of src) {
      if (r.yearID < y0 || r.yearID > y1 || !r.lgID) continue;
      const lgKey = r.yearID + '|' + r.lgID;
      // Whether a league kept the column is the league's, so it is read
      // before the filter narrows the lines.
      if (r[srcCol] != null) recorded.add(lgKey);
      if (!keep(r)) continue;
      const k = lgKey + '|' + r.playerID;
      let a = agg.get(k);
      if (!a) {
        a = { yearID: r.yearID, lgID: r.lgID, playerID: r.playerID, teamID: r.teamID };
        agg.set(k, a);
      }
      if (r.teamID < a.teamID) a.teamID = r.teamID;
      sumInto(a, r, sumCols);
    }

    const best = new Map();
    for (const a of agg.values()) {
      if (!recorded.has(a.yearID + '|' + a.lgID)) continue;
      const bar = Math.max(IDX.lgTeamG.get(a.yearID + '|' + a.lgID) || 0, MIN_SCHEDULE);
      if (isRate) {
        if (!pitching && paOf(a) < 3.1 * bar) continue;
        if (pitching && nz(a.IPouts) / 3.0 < bar) continue;
      }
      let v = valueFn(stat, a);
      if (v == null) continue;
      v = Math.round(v * 1e9) / 1e9;
      const k = a.yearID + '|' + a.lgID;
      const e = best.get(k);
      if (!e || (asc ? v < e.value : v > e.value)) {
        best.set(k, { yearID: a.yearID, lgID: a.lgID, value: v, rows: [a] });
      } else if (v === e.value) e.rows.push(a);
    }

    // playerID travels with the name, as it does on the season dashboard: the
    // holder's page is the one destination a leader board owes a reader.
    const named = (a) => {
      const pe = IDX.person.get(a.playerID);
      return { playerID: a.playerID, teamID: a.teamID,
        name: pe ? fullName(pe) : a.playerID };
    };
    // a leader of zero is not a leader; only where more is better, since a
    // 0.00 earned run average is a real result
    const out = Array.from(best.values())
      .filter((e) => asc || e.value > 0)
      .map((e) => ({
      yearID: e.yearID, lgID: e.lgID, value: e.value, tied: e.rows.length,
      leaders: e.rows.map(named).sort((x, y) => (x.name < y.name ? -1 : 1)),
    }));
    out.sort((a, b) => b.yearID - a.yearID || leagueCompare(a.lgID, b.lgID));
    return { rows: out, stat, cat, start: y0, end: y1, lg, franch };
  }

  /* ---------------------------------------------------- team boards */
  /* team_expr in app.py: the rates read a missing part as zero, the counts
     stay null where nobody recorded them. */
  function teamValue(stat, s) {
    const ab = nz(s.AB), h = nz(s.H);
    switch (stat) {
      case 'AVG': return ab > 0 ? h / ab : null;
      case 'SLG': {
        const tb = h + nz(s['2B']) + 2 * nz(s['3B']) + 3 * nz(s.HR);
        return ab > 0 ? tb / ab : null;
      }
      case 'OBP': {
        const den = ab + nz(s.BB) + nz(s.HBP) + nz(s.SF);
        return den > 0 ? (h + nz(s.BB) + nz(s.HBP)) / den : null;
      }
      case 'ERA': {
        const ipo = nz(s.IPouts);
        return ipo > 0 ? 9.0 * nz(s.ER) / (ipo / 3.0) : null;
      }
      case 'IP': return s.IPouts == null ? null : s.IPouts / 3.0;
      case 'WPCT': {
        const g = nz(s.W) + nz(s.L);
        return g > 0 ? nz(s.W) / g : null;
      }
      default: return s[stat] == null ? null : s[stat];
    }
  }

  function teamCheck(cat, stat, post) {
    const stats = post ? TEAM_POST_STATS : TEAM_STATS;
    if (!(cat in stats) || !(stat in stats[cat])) throw new Error('bad stat');
  }

  /* team_post_lines in app.py: each club's October, or its World Series
     alone, as Teams-shaped rows. A series is won with more wins than losses
     (1885 and 1890 were tied). Built once per kind. */
  const postLineCache = {};
  function teamPostLines(ws) {
    const key = ws ? 'ws' : 'all';
    if (postLineCache[key]) return postLineCache[key];
    const lines = new Map();
    const line = (yearID, teamID) => {
      const k = yearID + '|' + teamID;
      let l = lines.get(k);
      if (!l) {
        const t = IDX.teamByYear.get(k);
        if (!t) return null;
        l = { yearID, teamID, franchID: t.franchID, lgID: t.lgID, name: t.name,
          G: 0, W: 0, L: 0, SW: 0 };
        for (const c of TEAM_POST_SUMS) if (!(c in l)) l[c] = null;
        lines.set(k, l);
      }
      return l;
    };
    const add = (l, c, v) => { if (v != null) l[c] = nz(l[c]) + v; };
    for (const s of D.seriespost) {
      if (ws && s.round !== WS_ROUND) continue;
      const g = nz(s.wins) + nz(s.losses) + nz(s.ties);
      for (const [tid, w, l] of [[s.teamIDwinner, s.wins, s.losses],
        [s.teamIDloser, s.losses, s.wins]]) {
        const x = line(s.yearID, tid);
        if (!x) continue;
        x.G += g; x.W += nz(w); x.L += nz(l);
        if (nz(w) > nz(l)) x.SW++;
      }
    }
    // Only clubs with a series: SeriesPost drives the join, as in app.py.
    const get = (r) => lines.get(r.yearID + '|' + r.teamID);
    for (const b of D.battingpost) {
      if (ws && b.round !== WS_ROUND) continue;
      const x = get(b);
      if (!x) continue;
      for (const c of ['R', 'AB', 'H', '2B', '3B', 'HR', 'BB', 'SO', 'SB', 'HBP', 'SF']) add(x, c, b[c]);
    }
    const pit = { RA: 'R', ER: 'ER', SV: 'SV', IPouts: 'IPouts', HA: 'H', HRA: 'HR', BBA: 'BB', SOA: 'SO' };
    for (const p of D.pitchingpost) {
      if (ws && p.round !== WS_ROUND) continue;
      const x = get(p);
      if (!x) continue;
      for (const c in pit) add(x, c, p[pit[c]]);
    }
    return (postLineCache[key] = [...lines.values()]);
  }

  const teamSource = (stat) => TEAM_SOURCE[stat] || stat;
  const decidedOf = (t) => nz(t.W) + nz(t.L);

  /* team_filter in app.py: the seasons a club played in that league, and one
     franchise across its moves. */
  function teamFilter(lg, franch) {
    const lgs = lg ? new Set(LEAGUE_GROUPS[lg] || [lg]) : null;
    return (t) => (!lgs || lgs.has(t.lgID)) && (!franch || t.franchID === franch);
  }

  /* _team_seasons in app.py. A rate needs a season of MIN_SCHEDULE decided
     games, the player boards' floor. */
  function teamSeasons(cat, stat, y0, y1, limit, lg, franch, post, ws) {
    teamCheck(cat, stat, post);
    const asc = TEAM_ASCENDING.includes(stat);
    const rate = TEAM_RATES.includes(stat);
    const src = teamSource(stat);
    const keep = teamFilter(lg, franch);
    const out = [];
    for (const t of post ? teamPostLines(ws) : D.teams) {
      if (t.yearID < y0 || t.yearID > y1 || t[src] == null || !keep(t)) continue;
      if (rate && (post ? t.G < TEAM_POST_MIN_GAMES : decidedOf(t) < MIN_SCHEDULE)) continue;
      const value = teamValue(stat, t);
      if (value == null) continue;
      out.push({ yearID: t.yearID, teamID: t.teamID, franchID: t.franchID,
        lgID: t.lgID, name: t.name, value });
    }
    out.sort((a, b) => (asc ? a.value - b.value : b.value - a.value)
      || a.yearID - b.yearID || (a.teamID < b.teamID ? -1 : a.teamID > b.teamID ? 1 : 0));
    return out.slice(0, limit);
  }

  /* _team_spans in app.py: franchise totals over the span, counted only when
     every season in it recorded the stat. */
  function teamSpans(cat, stat, y0, y1, limit, lg, franch, post, ws) {
    teamCheck(cat, stat, post);
    if (TEAM_SEASON_ONLY.includes(stat)) return { rows: [], unrecorded: 0 };
    const asc = TEAM_ASCENDING.includes(stat);
    const rate = TEAM_RATES.includes(stat);
    const src = teamSource(stat);
    const keep = teamFilter(lg, franch);
    const cols = post ? TEAM_POST_SUMS : TEAM_SUMS;
    const floor = post ? (ws ? TEAM_WS_SPAN_GAMES : TEAM_POST_SPAN_GAMES) : MIN_SCHEDULE;
    const agg = new Map();
    for (const t of post ? teamPostLines(ws) : D.teams) {
      if (t.yearID < y0 || t.yearID > y1 || !keep(t)) continue;
      let a = agg.get(t.franchID);
      if (!a) {
        a = { franchID: t.franchID, nyears: 0, have: 0, games: 0,
          firstYear: t.yearID, lastYear: t.yearID };
        for (const c of cols) a[c] = null;
        agg.set(t.franchID, a);
      }
      a.nyears++;
      if (t[src] != null) a.have++;
      a.games += post ? t.G : decidedOf(t);
      if (t.yearID < a.firstYear) a.firstYear = t.yearID;
      if (t.yearID > a.lastYear) a.lastYear = t.yearID;
      // SUM() in SQL: null only when every season is null
      for (const c of cols) if (t[c] != null) a[c] = nz(a[c]) + t[c];
    }
    const names = new Map(D.franchises.map((f) => [f.franchID, f.name]));
    const out = [];
    let unrecorded = 0;
    for (const a of agg.values()) {
      if (a.have > 0 && a.have < a.nyears) unrecorded++;
      if (a.have !== a.nyears) continue;
      if (rate && a.games < floor) continue;
      const value = teamValue(stat, a);
      if (value == null) continue;
      out.push({ franchID: a.franchID, nyears: a.nyears, firstYear: a.firstYear,
        lastYear: a.lastYear, value, name: names.get(a.franchID) || a.franchID });
    }
    out.sort((a, b) => (asc ? a.value - b.value : b.value - a.value)
      || (a.franchID < b.franchID ? -1 : a.franchID > b.franchID ? 1 : 0));
    return { rows: out.slice(0, limit), unrecorded };
  }

  /* _team_history in app.py: each league's leading team, every year. */
  function teamHistory(cat, stat, y0, y1, lg, franch) {
    teamCheck(cat, stat);
    const asc = TEAM_ASCENDING.includes(stat);
    const rate = TEAM_RATES.includes(stat);
    const src = teamSource(stat);
    const keep = teamFilter(lg, franch);
    const best = new Map();
    for (const t of D.teams) {
      if (t.yearID < y0 || t.yearID > y1 || !t.lgID || t[src] == null || !keep(t)) continue;
      if (rate && decidedOf(t) < MIN_SCHEDULE) continue;
      let v = teamValue(stat, t);
      if (v == null) continue;
      v = Math.round(v * 1e9) / 1e9;
      const k = t.yearID + '|' + t.lgID;
      const e = best.get(k);
      if (!e || (asc ? v < e.value : v > e.value)) {
        best.set(k, { yearID: t.yearID, lgID: t.lgID, value: v, rows: [t] });
      } else if (v === e.value) e.rows.push(t);
    }
    const out = Array.from(best.values())
      .filter((e) => asc || e.value > 0)
      .map((e) => ({
        yearID: e.yearID, lgID: e.lgID, value: e.value, tied: e.rows.length,
        leaders: e.rows.map((t) => ({ teamID: t.teamID, franchID: t.franchID, name: t.name }))
          .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0)),
      }));
    out.sort((a, b) => b.yearID - a.yearID || leagueCompare(a.lgID, b.lgID));
    return out;
  }

  /* A season page's team tiles and a club's ranks in its league (1.4):
     TEAM_TILES, ROSTER_TEAM_STATS, _team_year, _team_tiles and _team_ranks in
     app.py, which says why. */
  const TEAM_TILES = [['batting', 'R'], ['batting', 'HR'], ['batting', 'SB'], ['pitching', 'ERA']];
  const ROSTER_TEAM_STATS = [['batting', 'R'], ['batting', 'H'], ['batting', 'HR'],
    ['batting', 'SB'], ['batting', 'AVG'], ['batting', 'OBP'], ['batting', 'SLG'],
    ['pitching', 'RA'], ['pitching', 'ERA'], ['pitching', 'SV'], ['pitching', 'SOA'],
    ['fielding', 'E'], ['fielding', 'DP'], ['fielding', 'FP']];
  const TEAM_LOWER_BETTER = ['ERA', 'RA', 'ER', 'HA', 'HRA', 'BBA', 'E'];
  const round9 = (v) => Math.round(v * 1e9) / 1e9;

  function teamYear(year, stats) {
    const out = [];
    for (const t of D.teams) {
      if (t.yearID !== year || !t.lgID) continue;
      const values = {}, recorded = {};
      for (const [, st] of stats) {
        recorded[st] = t[teamSource(st)] != null;
        values[st] = recorded[st] ? teamValue(st, t) : null;
      }
      out.push({ teamID: t.teamID, lgID: t.lgID, name: t.name, games: decidedOf(t), values, recorded });
    }
    return out;
  }

  function teamTiles(clubs) {
    return TEAM_TILES.map(([cat, stat]) => {
      const asc = TEAM_ASCENDING.includes(stat);
      let best = null, who = [];
      for (const c of clubs) {
        let v = c.values[stat];
        if (v == null || (TEAM_RATES.includes(stat) && c.games < MIN_SCHEDULE)) continue;
        v = round9(v);
        if (best == null || (asc ? v < best : v > best)) { best = v; who = [c]; }
        else if (v === best) who.push(c);
      }
      const recorded = clubs.some((c) => c.recorded[stat]);
      if (!recorded || (best === 0 && !asc)) { best = null; who = []; }
      who.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      return { cat, stat, label: TEAM_STATS[cat][stat], value: best, recorded,
        tied: who.length, leaders: who.slice(0, 3).map((c) => ({ teamID: c.teamID, name: c.name })) };
    });
  }

  function teamRanks(clubs, team) {
    const me = clubs.find((c) => c.teamID === team);
    if (!me) return [];
    const league = clubs.filter((c) => c.lgID === me.lgID);
    const out = [];
    for (const [cat, stat] of ROSTER_TEAM_STATS) {
      if (me.values[stat] == null) continue;
      const mine = round9(me.values[stat]);
      const lower = TEAM_LOWER_BETTER.includes(stat);
      const others = league.filter((c) => c !== me && c.values[stat] != null)
        .map((c) => round9(c.values[stat]));
      const better = others.filter((v) => (lower ? v < mine : v > mine)).length;
      out.push({ cat, stat, label: TEAM_STATS[cat][stat], value: mine, rank: better + 1,
        tied: others.some((v) => v === mine), of: others.length + 1 });
    }
    return out;
  }

  /* _manager_leaders in app.py: managers over a span, or season by season
     (a season sums his stints). Pennants and titles go to the club's
     October manager (octoberInseason). Ties go to more decisions. */
  function managerLeaders(stat, y0, y1, limit, perSeason, lg, franch) {
    if (!(stat in MANAGER_STATS) || (perSeason && MANAGER_SPAN_ONLY.includes(stat))) {
      throw new Error('bad stat');
    }
    const keep = teamFilter(lg, franch);
    const agg = new Map();
    for (const m of D.managers) {
      if (m.yearID < y0 || m.yearID > y1) continue;
      const k = m.yearID + '|' + m.teamID;
      const t = IDX.teamByYear.get(k);
      if (!t || !keep(t)) continue;
      const key = perSeason ? m.playerID + '|' + m.yearID : m.playerID;
      let a = agg.get(key);
      if (!a) {
        a = { playerID: m.playerID, yearID: perSeason ? m.yearID : null,
          years: new Set(), teams: new Set(), G: 0, W: 0, L: 0,
          clubDecided: 0, pennants: 0, titles: 0 };
        agg.set(key, a);
      }
      a.years.add(m.yearID);
      a.teams.add(m.teamID);
      a.G += nz(m.G); a.W += nz(m.W); a.L += nz(m.L);
      a.clubDecided += decidedOf(t);
      const crew = IDX.mgrByTeamYear.get(k) || [];
      if (crew.length && octoberInseason(crew, m.yearID, m.teamID) === m.inseason) {
        if (t.LgWin === 'Y') a.pennants++;
        if (t.WSWin === 'Y') a.titles++;
      }
    }
    const rate = stat === 'WPCT';
    const bar = Math.min(MGR_DEC_CAP, MGR_DEC_PER_YEAR * (y1 - y0 + 1));
    const out = [];
    for (const a of agg.values()) {
      const dec = a.W + a.L;
      let value;
      if (rate) {
        if (dec <= 0) continue;
        if (perSeason ? (dec < MIN_SCHEDULE || 2 * dec < a.clubDecided) : dec < bar) continue;
        value = a.W / dec;
      } else {
        value = stat === 'seasons' ? a.years.size : a[stat];
        if (!(value > 0)) continue;
      }
      const pe = IDX.person.get(a.playerID);
      const years = [...a.years], teams = [...a.teams].sort();
      out.push({ playerID: a.playerID, yearID: a.yearID, nyears: years.length,
        firstYear: Math.min(...years), lastYear: Math.max(...years),
        nteams: teams.length, teamID: teams[0], G: a.G, W: a.W, L: a.L,
        pennants: a.pennants, titles: a.titles, value,
        name: pe ? fullName(pe) : a.playerID, dec });
    }
    out.sort((x, y) => y.value - x.value || y.dec - x.dec
      || (x.playerID < y.playerID ? -1 : 1));
    out.forEach((r) => { delete r.dec; });
    return out.slice(0, limit);
  }

  function apiLeaders(q) {
    const year = +q.year || 0;
    const stat = q.stat || 'HR', cat = q.cat || 'batting';
    const limit = Math.min(+q.limit || 10, 50);
    const lg = q.lg || null, franch = q.franch || null;
    const post = q.post === '1' || q.post === 'ws', ws = q.post === 'ws';
    if (q.who === 'managers') {
      return { leaders: managerLeaders(stat, year, year, limit, true, lg, franch),
        stat, year, lg, franch, who: 'managers' };
    }
    if (q.who === 'teams') {
      return { leaders: teamSeasons(cat, stat, year, year, limit, lg, franch, post, ws),
        stat, cat, year, lg, franch, who: 'teams', post, ws };
    }
    return { leaders: leaders(cat, stat, year, year, limit, true, lg, franch, post, ws),
      stat, cat, year, lg, franch, post, ws };
  }

  /* Best individual seasons in a span — one row per player-season. The other
     span modes aggregate, so over all years they answer "most career home
     runs"; this answers "best home run season" instead. */
  function apiBestSeasons(q) {
    let y0 = +q.start || 0, y1 = +q.end || 0;
    if (y1 < y0) { const t = y0; y0 = y1; y1 = t; }
    const stat = q.stat || 'HR', cat = q.cat || 'batting';
    const limit = Math.min(+q.limit || 10, 50);
    const lg = q.lg || null, franch = q.franch || null;
    const post = q.post === '1' || q.post === 'ws', ws = q.post === 'ws';
    if (q.who === 'managers') {
      return { leaders: managerLeaders(stat, y0, y1, limit, true, lg, franch),
        stat, start: y0, end: y1, lg, franch, who: 'managers' };
    }
    if (q.who === 'teams') {
      return { leaders: teamSeasons(cat, stat, y0, y1, limit, lg, franch, post, ws),
        stat, cat, start: y0, end: y1, lg, franch, who: 'teams', post, ws };
    }
    return { leaders: leaders(cat, stat, y0, y1, limit, true, lg, franch, post, ws),
      stat, cat, start: y0, end: y1, lg, franch, post, ws };
  }

  const FEW_QUALIFIERS = 10;

  function apiLeadersRange(q) {
    let y0 = +q.start || 0, y1 = +q.end || 0;
    if (y1 < y0) { const t = y0; y0 = y1; y1 = t; }
    const stat = q.stat || 'HR', cat = q.cat || 'batting';
    const limit = Math.min(+q.limit || 10, 50);
    const lg = q.lg || null, franch = q.franch || null;
    const post = q.post === '1' || q.post === 'ws', ws = q.post === 'ws';
    if (q.who === 'managers') {
      const rows = managerLeaders(stat, y0, y1, Math.max(limit, FEW_QUALIFIERS), false, lg, franch);
      const few = !!((lg || franch) && stat === 'WPCT' && rows.length < FEW_QUALIFIERS);
      return { leaders: few ? [] : rows.slice(0, limit), stat, start: y0, end: y1,
        lg, franch, who: 'managers', fewQualifiers: few };
    }
    if (q.who === 'teams') {
      // every franchise qualifies, so a team board is never "too few"
      const r = teamSpans(cat, stat, y0, y1, limit, lg, franch, post, ws);
      return { leaders: r.rows, stat, cat, start: y0, end: y1, lg, franch,
        who: 'teams', unrecorded: r.unrecorded, post, ws,
        seasonOnly: TEAM_SEASON_ONLY.includes(stat) };
    }
    // With a filter on, a rate board over a span needs 10 qualifiers: the
    // reason is in api_leaders_range in app.py.
    const rows = leaders(cat, stat, y0, y1, Math.max(limit, FEW_QUALIFIERS), false, lg, franch, post, ws);
    const rate = (cat === 'pitching' ? RATE_PITCHING : cat === 'fielding' ? RATE_FIELDING
      : RATE_BATTING).includes(stat);
    const few = !!((lg || franch) && rate && rows.length < FEW_QUALIFIERS);
    return { leaders: few ? [] : rows.slice(0, limit), stat, cat, start: y0, end: y1,
      lg, franch, fewQualifiers: few, post, ws };
  }

  /* ---------------------------------------------------- dispatch */
  function parseQuery(qs) {
    const out = {};
    if (!qs) return out;
    for (const pair of qs.split('&')) {
      const i = pair.indexOf('=');
      if (i < 0) continue;
      out[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1));
    }
    return out;
  }

  async function handle(path) {
    await ready;
    const qi = path.indexOf('?');
    const route = qi < 0 ? path : path.slice(0, qi);
    const q = parseQuery(qi < 0 ? '' : path.slice(qi + 1));
    if (route === 'meta') return apiMeta();
    if (route === 'search') return apiSearch(q);
    if (route.startsWith('player/')) return apiPlayer(decodeURIComponent(route.slice(7)));
    if (route === 'teams') return apiTeams(q);
    if (route === 'postseason') return apiPostseason(q);
    if (route === 'awards') return apiAwards(q);
    if (route === 'roster') return apiRoster(q);
    if (route === 'leaders') return apiLeaders(q);
    if (route === 'leaders_range') return apiLeadersRange(q);
    if (route === 'best_seasons') return apiBestSeasons(q);
    if (route === 'history') return apiHistory(q);
    if (route === 'season_leaders') return apiSeasonDashboard(q);
    if (route === 'franchises') return apiFranchises();
    if (route.startsWith('franchise/')) return apiFranchise(decodeURIComponent(route.slice(10)));
    throw new Error('unknown route: ' + route);
  }

  return { handle, init, _ingest: ingest, _finalize: finalize };
})();

/* auto-start in the browser (jsc tests drive _ingest/_finalize directly) */
if (typeof fetch === 'function' && typeof document !== 'undefined') {
  window.LocalAPI.init().catch((e) => {
    document.body.innerHTML = '<p style="padding:2rem">Failed to load data: ' + e + '</p>';
  });
}
