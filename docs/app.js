/* Baseball Records frontend */
'use strict';

const $ = (sel) => document.querySelector(sel);
let META = null;

/* Awards shown in the main table, in the order they are listed here.
   Everything else — press selections (Baseball Magazine, Sporting News),
   All-MLB teams, and weekly/monthly honors — collapses into a summary
   below it. */
const MAJOR_AWARD_ORDER = [
  'Most Valuable Player', 'Cy Young Award', 'Rookie of the Year',
  'Triple Crown', 'Pitching Triple Crown',
  'World Series MVP', 'ALCS MVP', 'NLCS MVP', 'All-Star Game MVP',
  'Gold Glove', 'Platinum Glove', 'Silver Slugger',
  'Reliever of the Year Award', 'Reliever of the Year',
  'Comeback Player of the Year', 'Outstanding DH Award',
  'Roberto Clemente Award', 'Hank Aaron Award',
  'Lou Gehrig Memorial Award', 'Babe Ruth Award',
  'Branch Rickey Award', 'Hutch Award',
];
const MAJOR_AWARDS = new Set(MAJOR_AWARD_ORDER);

/* award -> Map(year -> times won that year).

   A year's count is the most wins recorded in any single league, because
   some sources list one honor twice — once for the league team and once
   for an all-MLB team. Repeats within a league are real: weekly and
   monthly awards, or a Silver Slugger won at two positions. */
function groupAwardYears(awards) {
  const byAward = new Map();
  awards.forEach((a) => {
    let years = byAward.get(a.awardID);
    if (!years) { years = new Map(); byAward.set(a.awardID, years); }
    let leagues = years.get(a.yearID);
    if (!leagues) { leagues = new Map(); years.set(a.yearID, leagues); }
    const lg = a.lgID || '';
    leagues.set(lg, (leagues.get(lg) || 0) + 1);
  });
  const out = new Map();
  byAward.forEach((years, award) => {
    const counts = new Map();
    years.forEach((leagues, year) => {
      let most = 0;
      leagues.forEach((n) => { if (n > most) most = n; });
      counts.set(year, most);
    });
    out.set(award, counts);
  });
  return out;
}

function countByYear(years) {
  const counts = new Map();
  years.forEach((y) => counts.set(y, (counts.get(y) || 0) + 1));
  return counts;
}

function sumCounts(counts) {
  let total = 0;
  counts.forEach((n) => { total += n; });
  return total;
}

/* "1957, 1958, 1959 (2)" — the suffix marks years with more than one. */
function yearList(counts) {
  return Array.from(counts.keys()).sort((a, b) => a - b)
    .map((y) => (counts.get(y) > 1 ? `${y} (${counts.get(y)})` : `${y}`))
    .join(', ');
}

/* 1.6: dates of birth and death. Lahman leaves the month or the day blank
   where nobody knows them, so a date is as much of one as was recorded:
   "June 6, 1934", "June 1934" or "1934". */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];
function lifeDate(y, m, d) {
  if (!y) return '';
  const month = m >= 1 && m <= 12 ? MONTHS[m - 1] : '';
  if (month && d) return `${month} ${d}, ${y}`;
  return month ? `${month} ${y}` : `${y}`;
}
/* A debut or final game, stored as "2016-08-13", written as a birth date is:
   "August 13, 2016" (app 1.6.1). Anything else is printed as it came. */
function gameDate(stored) {
  const p = String(stored).slice(0, 10).split('-').map(Number);
  return p.length === 3 && p.every((n) => n > 0)
    ? lifeDate(p[0], p[1], p[2]) : String(stored).slice(0, 10);
}
/* Country only when it is not the USA: most of the file was born there. Lahman
   names the water twice for a death at sea ("Caribbean Sea, Caribbean Sea, At
   Sea"); a city in a province of its own name (Santiago) is said as it is. */
function lifePlace(city, state, country) {
  return [city, country === 'At Sea' && state === city ? '' : state,
          country && country !== 'USA' ? country : '']
    .filter(Boolean).join(', ');
}

/* "1st", "2nd", "T-3rd": a place on a ballot, a tie shared. */
function ordinal(n) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th');
  return n + suffix;
}
function votePlace(v) { return (v.tied ? 'T-' : '') + ordinal(v.rank); }

/* The awards Lahman has ballots for, in the order a page lists them. */
const AWARD_VOTE_ORDER = ['Most Valuable Player', 'Cy Young Award', 'Rookie of the Year',
  'BBWAA Manager of the Year'];
/* Lahman's name for an award, as a page prints it. */
function awardName(award) {
  return award === 'BBWAA Manager of the Year' ? 'Manager of the Year' : award;
}

/* A player's finishes on one award's ballots, best first, each year opening
   that season's voting: "1st 1956, 1957 · 2nd 1960 · T-4th 1955". */
function finishList(votes) {
  const byPlace = new Map();
  votes.slice().sort((a, b) => a.rank - b.rank || a.yearID - b.yearID)
    .forEach((v) => {
      const key = votePlace(v);
      if (!byPlace.has(key)) byPlace.set(key, []);
      byPlace.get(key).push(v.yearID);
    });
  return Array.from(byPlace.entries()).map(([place, years]) =>
    `${place} ${years.map((y) => `<a class="team-link" href="#teams/${y}">${y}</a>`).join(', ')}`)
    .join(' · ');
}

function pct1(votes, ballots) {
  return ballots ? (100 * votes / ballots).toFixed(1) + '%' : '—';
}

/* The name a season's ballot went by. The BBWAA has voted the MVP since
   1931; before it came the Chalmers Award (1911–1914) and the leagues' own
   awards (1922–1929). One Cy Young (1956–1966) and the first two Rookie
   awards (1947–1948) covered both leagues. */
function awardTitle(a, year) {
  const lg = a.lgID === 'ML' ? 'MLB' : a.lgID;
  let name = awardName(a.awardID);
  if (name === 'Most Valuable Player' && year <= 1914) name += ' (Chalmers Award)';
  else if (name === 'Most Valuable Player' && year >= 1922 && year <= 1929) name += ' (League Award)';
  return `${lg} ${name}`;
}

/* Lahman's POS codes. OF is deliberately generic — the LF/CF/RF split lives
   in FieldingOF, which this app does not read. */
const POS_NAMES = {
  P: 'Pitcher', C: 'Catcher', '1B': 'First Base', '2B': 'Second Base',
  '3B': 'Third Base', SS: 'Shortstop', OF: 'Outfield',
  LF: 'Left Field', CF: 'Center Field', RF: 'Right Field', DH: 'Designated Hitter',
  PH: 'Pinch Hitter', PR: 'Pinch Runner',
};

/* ---------------------------------------------------------- formatting */
function fmtRate3(v) { // .342
  if (v == null) return '—';
  return v.toFixed(3).replace(/^0\./, '.');
}
function fmt2(v) { return v == null ? '—' : v.toFixed(2); }
/* A blank is a count nobody recorded — caught stealing in the NL before
   1951, strikeouts in the 1880s — so it reads as a dash, as in the app, and
   never as a zero that was never counted. */
function fmtInt(v) { return v == null ? '—' : String(v); }
function fmtIP(v) { return v == null ? '—' : v.toFixed(1); }

function fmtStat(stat, v) {
  if (v == null) return '—';
  if (['AVG', 'OBP', 'SLG', 'OPS', 'WPCT', 'FP'].includes(stat)) return fmtRate3(v);
  if (stat === 'attendance') return Math.round(v).toLocaleString('en-US');
  if (['ERA', 'WHIP'].includes(stat)) return fmt2(v);
  if (stat === 'CSPCT') return (v * 100).toFixed(1) + '%';
  if (stat === 'IP') return fmtIP(v);
  return fmtInt(Math.round(v));
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function playerLink(id, name) {
  return `<a class="player-link" href="#player/${esc(id)}">${esc(name)}</a>`;
}

function table(headers, rows, opts = {}) {
  const ths = headers.map((h, i) =>
    `<th${opts.txtCols && opts.txtCols.includes(i) ? ' class="txt"' : ''}>${h}</th>`).join('');
  const trs = rows.map((r) => {
    if (r.__section) {
      // __league (1.6.1): a league's own heading above its divisions.
      const sc = r.__league ? 'section league' : 'section';
      return `<tr class="${sc}"><td class="txt" colspan="${headers.length}">${r.__section}</td></tr>`;
    }
    // __cls (1.6): a row marked without the totals rule above it — a
    // ballot's winner, an election.
    const cls = r.__totals ? ' class="totals"' : r.__cls ? ` class="${r.__cls}"` : '';
    const tds = r.cells.map((c, i) =>
      `<td${opts.txtCols && opts.txtCols.includes(i) ? ' class="txt"' : ''}>${c}</td>`).join('');
    return `<tr${cls}>${tds}</tr>`;
  }).join('');
  const cls = opts.cls ? ' class="' + opts.cls + '"' : '';
  return `<div class="table-wrap"><table${cls}><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`;
}

/* Every page answers asynchronously, so a slower answer to an older request
   can arrive after a newer page has started (1.4). Opening a club's season
   from a link drew that season's roster with the latest season's standings
   above it, because start-up had begun loading the latest season first. A
   page claims the containers it fills before it waits; when its answer
   arrives it draws only if no later page has claimed any of them since.
   Search has its own check, on the text in the box. */
const CLAIMS = new WeakMap();
let claimSeq = 0;
function claim(...els) {
  const t = ++claimSeq;
  els.forEach((e) => CLAIMS.set(e, t));
  return () => els.every((e) => CLAIMS.get(e) === t);
}

async function api(path) {
  if (window.LocalAPI) return window.LocalAPI.handle(path); // serverless build
  const res = await fetch('/api/' + path);
  if (!res.ok) throw new Error('API error ' + res.status);
  return res.json();
}

/* Identity, shown on the About page. APP_BUILD is stamped by build_site.py
   for the published site and stays "dev" when app.py serves static/ directly,
   so a bug report can say which copy it came from — the service worker caches
   the app on-device, and a tester may be running an older bundle than the one
   that is live. */
const APP_NAME = 'Baseball Records';
const APP_VERSION = '1.0 beta';
const APP_BUILD = '4050ac2649c0';

/* ---------------------------------------------------------- favorites

   The first thing this app stores rather than reads. Everything else on a
   page is Lahman's and identical for every reader; a list of favorites is the
   reader's own, and there is no server to keep it on — the published site is
   files on GitHub Pages. So it lives in localStorage, which means it is per
   browser, and the Favorites tab says so plainly rather than letting anyone
   assume a phone will have what was starred on a laptop.

   A label is stored beside the id, because drawing six rows should not mean
   fetching the whole people file to turn ids back into names. */
const FAV_KEY = 'baseball-records:favorites';

function favRead() {
  try {
    const raw = JSON.parse(localStorage.getItem(FAV_KEY));
    return Array.isArray(raw) ? raw.filter((f) => f && f.kind && f.id) : [];
  } catch (e) {
    return [];   // private browsing, no storage, or something else's key
  }
}

function favWrite(list) {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify(list));
    return true;
  } catch (e) {
    return false;   // a full or forbidden store; the star just won't stick
  }
}

const favHas = (kind, id) => favRead().some((f) => f.kind === kind && f.id === id);

/* Newest first: a list of favorites is more often what you were just looking
   at than an archive. Returns whether it is now on. */
function favToggle(kind, id, label, sub) {
  const list = favRead();
  const at = list.findIndex((f) => f.kind === kind && f.id === id);
  if (at >= 0) list.splice(at, 1);
  else list.unshift({ kind, id, label, sub: sub || '' });
  favWrite(list);
  return at < 0;
}

/* A button rather than a link: it changes what this browser holds, it does
   not go anywhere. */
function favStar(kind, id, label, sub) {
  const on = favHas(kind, id);
  return `<button class="fav${on ? ' on' : ''}" data-fav="${esc(kind)}"
    data-id="${esc(id)}" data-label="${esc(label)}" data-sub="${esc(sub || '')}"
    aria-pressed="${on}" title="${on ? 'Remove from favorites'
      : 'Keep this in favorites, in this browser'}">${on ? '★' : '☆'}</button>`;
}

/* ---------------------------------------------------------- routing */
const TABS = ['players', 'teams', 'franchises', 'leaders', 'favorites', 'about'];

/* Seasons opens the app: standings and a dashboard of every league's leaders
   give something to read straight away, where the search box gives an empty
   field and no hint of what is behind it. */
const HOME_TAB = 'teams';

function route() {
  const hash = location.hash.slice(1) || HOME_TAB;
  const parts = hash.split('/');
  let tab = parts[0];
  if (tab === 'player') tab = 'players';
  if (tab === 'team') tab = 'teams';
  if (tab === 'franchise') tab = 'franchises';
  if (tab === 'season' || tab === 'range') tab = 'leaders';  // pre-merge links
  if (!TABS.includes(tab)) tab = HOME_TAB;
  TABS.forEach((t) => {
    $('#tab-' + t).classList.toggle('active', t === tab);
  });
  document.querySelectorAll('nav#tabs a').forEach((a) => {
    a.classList.toggle('active', a.dataset.tab === tab);
    // On a phone the bar scrolls sideways: keep the open tab in sight.
    if (a.dataset.tab === tab) a.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });

  if (parts[0] === 'player' && parts[1]) showPlayer(parts[1]);
  if (parts[0] === 'team' && parts[2]) showRoster(+parts[1], parts[2]);
  if (parts[0] === 'franchise' && parts[1]) showFranchise(parts[1]);
  if (parts[0] === 'teams' && parts[1]) showSeason(+parts[1]);
  if (parts[0] === 'franchises') showFranchiseList();
  if (parts[0] === 'favorites') showFavorites();
  if (parts[0] === 'about') showAbout();
  // #leaders/club/<franchID> — a franchise page's "Franchise leaders"
  if (parts[0] === 'leaders' && parts[1] === 'club') openClubLeaders(parts[2]);
  // #leaders/<year>/<cat>/<stat>/<lg> — where the season dashboard tiles point
  // (a sixth part, "teams", is a season page's team tile)
  else if (parts[0] === 'leaders' && parts[1]) openLeaders(+parts[1], parts[2], parts[3], parts[4], parts[5]);
  if (parts[0] === 'leaders' && !parts[1]) closeFixedLeaders();
  goToPlace();
}

/* A page opens at its top; Back returns to where the reader left it, as in
   the app (1.6.5). The browser's own way of doing that gives up here, since a
   page's tables arrive after it has looked. So each entry in the history
   carries how far down it was, and going back holds that place while the
   page fills in, until it settles or the reader scrolls. */
let placeWanted = 0;     // where the page being opened should be
let holding = null;      // stops the hold, while there is one
let placeTimer = null;

function keepPlace() {
  clearTimeout(placeTimer);
  if (!holding) history.replaceState({ y: Math.round(window.scrollY) }, '');
}

function goToPlace() {
  if (holding) holding();
  const y = placeWanted;
  placeWanted = 0;
  window.scrollTo(0, y);
  if (!y) return;
  let quiet = null;
  const again = () => {
    window.scrollTo(0, y);
    clearTimeout(quiet);
    quiet = setTimeout(() => { stop(); keepPlace(); }, 4000);
  };
  const watch = new ResizeObserver(again);
  const hands = ['wheel', 'touchstart', 'keydown', 'pointerdown'];
  const stop = () => {
    watch.disconnect();
    clearTimeout(quiet);
    hands.forEach((h) => window.removeEventListener(h, stop));
    holding = null;
  };
  holding = stop;
  hands.forEach((h) => window.addEventListener(h, stop, { passive: true }));
  watch.observe(document.body);
}

function initPlaces() {
  history.scrollRestoration = 'manual';
  placeWanted = (history.state && history.state.y) || 0;   // a reload
  window.addEventListener('scroll', () => {
    clearTimeout(placeTimer);
    placeTimer = setTimeout(keepPlace, 150);
  }, { passive: true });
  // Before a link is followed, while this is still the page it is on.
  document.addEventListener('click', keepPlace, true);
  // Comes before hashchange. A new page has no state, so it opens at its top.
  window.addEventListener('popstate', (e) => {
    clearTimeout(placeTimer);
    placeWanted = (e.state && e.state.y) || 0;
  });
}

/* A season tile opens that season's board and nothing more: the stat and the
   year are fixed, and only the count can change. It opens on the top 50,
   since a tile asks who else led that year. Every other way of asking is on
   the Leaders tab, so there is one place for the full set of options rather
   than two. The tab's own settings are put aside while the tile's board is
   showing, and come back when the reader returns to the tab. */
let leadSaved = null;
/* The league a season tile was for. A tile names one league's leader, so the
   board it opens ranks that league alone; empty when the board was not
   opened from a tile. */
let leadLeague = '';

function leaderControls() {
  return { who: leadWho, when: $('#lead-when').value, mode: $('#lead-mode').value,
           year: $('#lead-year').value,
           cat: $('#lead-cat').value, stat: $('#lead-stat').value,
           limit: $('#lead-limit').value };
}

function closeFixedLeaders() {
  if (!leadSaved) return;
  const s = leadSaved;
  leadSaved = null;
  leadLeague = '';
  $('#tab-leaders').classList.remove('fixed');
  $('#lead-when').value = s.when;
  setWho(s.who);
  $('#lead-mode').value = s.mode;
  $('#lead-cat').value = s.cat;
  fillStats($('#lead-stat'), s.cat, s.stat);
  $('#lead-stat').value = s.stat;
  syncLeaderYears();   // the years this stat has, before one is picked
  $('#lead-year').value = s.year;
  $('#lead-limit').value = s.limit;
  syncLeaderControls();
  runLeaders();
}

/* who is 'teams' for a season page's team tiles (1.4); otherwise players. */
function openLeaders(year, cat, stat, lg, who) {
  if (!META || !(year >= META.minYear && year <= META.maxYear)) return;
  const w = who === 'teams' ? 'teams' : 'players';
  const cats = categories(w);
  const c = cats.includes(cat) ? cat : 'batting';
  const stats = statsFor(w, c);
  // A fielding stat with no board for that one year (whole careers only, or
  // a catcher's before 1960) opens on games caught.
  const none = w === 'players' && c === 'fielding' && (META.fieldingCareerOnly.includes(stat)
    || (META.catchingStats.includes(stat) && year < META.catchingFrom));
  const s = none ? 'C' : stat in stats ? stat : Object.keys(stats)[0];
  if (!leadSaved) leadSaved = leaderControls();
  $('#tab-leaders').classList.add('fixed');
  leadLeague = /^[A-Z0-9]{2,3}$/.test(lg || '') ? lg : '';
  $('#lead-fixed').textContent = `${w === 'teams' ? 'Teams · ' : ''}Single Year · ${year}${leadLeague ? ' · ' + leadLeague : ''}`;
  $('#lead-when').value = 'regular';
  setWho(w);
  $('#lead-mode').value = 'year';
  syncLeaderYears();
  $('#lead-year').value = year;
  $('#lead-limit').value = '50';
  $('#lead-cat').value = c;
  fillStats($('#lead-stat'), c, s);
  $('#lead-stat').value = s;   // set it outright, not via the selected attribute
  syncLeaderControls();
  runLeaders();
}

/* ---------------------------------------------------------- players tab */
let searchTimer = null;

function initPlayers() {
  $('#player-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    if (q.length < 2) { $('#player-results').innerHTML = ''; return; }
    searchTimer = setTimeout(() => doSearch(q), 250);
  });
}

/* Search finds franchises as well as players: someone typing "Yankees" or
   "Brooklyn" into a box called Search expects the club back. Five clubs is
   enough to find the one meant without pushing the players out of sight.
   Clubs still playing come first, since a one-season club of the 1870s
   shouldn't push the Twins off the list; within each, a club named for the
   term comes before one that only used to play there. Same rule as the app. */
const SEARCH_FRANCHISE_LIMIT = 5;

async function franchiseMatches(q) {
  if (!FRANCHISES) FRANCHISES = (await api('franchises')).franchises;
  const term = q.toLowerCase();
  const named = (f) => f.name.toLowerCase().includes(term);
  const rank = (f) => (f.active === 'Y' ? 0 : 2) + (named(f) ? 0 : 1);
  return FRANCHISES
    .map((f, i) => ({ f, i }))
    .filter(({ f }) => named(f) || f.former.some((c) => c.toLowerCase().includes(term)))
    .sort((a, b) => rank(a.f) - rank(b.f) || a.i - b.i)
    .slice(0, SEARCH_FRANCHISE_LIMIT)
    .map(({ f }) => f);
}

async function doSearch(q) {
  const [data, clubs] = await Promise.all([
    api('search?q=' + encodeURIComponent(q)), franchiseMatches(q)]);
  // A slower answer to an older term must not overwrite a newer one.
  if ($('#player-search').value.trim() !== q) return;
  const el = $('#player-results');
  if (!data.players.length && !clubs.length) {
    el.innerHTML = '<p class="note">Nothing found.</p>';
    return;
  }
  let html = '';
  if (clubs.length) {
    html += '<h2>Franchises</h2><div class="result-list">' + clubs.map((f) => `
      <div class="result-item" onclick="location.hash='franchise/${esc(f.franchID)}'">
        <span><strong>${esc(f.name)}</strong>${f.former.length
          ? ` <span class="meta">formerly ${esc(f.former.join(', '))}</span>` : ''}</span>
        <span class="meta">${f.firstYear === f.lastYear ? f.firstYear
          : `${f.firstYear}–${f.lastYear}`}</span>
      </div>`).join('') + '</div>';
  }
  if (data.players.length) {
    html += (clubs.length ? '<h2>Players</h2>' : '') +
      '<div class="result-list">' + data.players.map((p) => `
      <div class="result-item" onclick="location.hash='player/${esc(p.playerID)}'">
        <span><strong>${esc(p.name)}</strong></span>
        <span class="meta">${searchMeta(p)}</span>
      </div>`).join('') + '</div>';
  }
  el.innerHTML = html;
}

/* A span of years, or the one year when it starts and ends together. */
function span(a, b) { return a === b ? `${a}` : `${a}–${b}`; }

/* When he played, and when he managed. A manager who never played reads as
   one rather than as "no playing record": Earl Weaver ran the Orioles for
   seventeen years, which is what a reader searching for him came for. */
function searchMeta(p) {
  const managed = p.managedFrom
    ? `${span(p.managedFrom, p.managedTo)}` : '';
  if (p.debut || p.finalGame) {
    return `${esc(p.debut)}–${esc(p.finalGame)} · ${p.careerG} G` +
      (managed ? ` · managed ${managed}` : '');
  }
  if (managed) return `Manager ${managed} · ${p.managerG} G`;
  return 'no playing record';
}

async function showPlayer(pid) {
  const el = $('#player-detail');
  $('#player-results').innerHTML = '';
  el.innerHTML = '<p class="loading">Loading player…</p>';
  const mine = claim(el);
  const d = await api('player/' + encodeURIComponent(pid));
  if (!mine()) return;
  if (d.error) { el.innerHTML = `<p class="note">${esc(d.error)}</p>`; return; }
  const b = d.bio;
  const name = `${b.nameFirst || ''} ${b.nameLast || ''}`.trim();
  // Born and died (1.6): the full date where Lahman has it, then the place.
  const bornAt = lifePlace(b.birthCity, b.birthState, b.birthCountry);
  const born = b.birthYear
    ? `Born ${lifeDate(b.birthYear, b.birthMonth, b.birthDay)}${bornAt ? ', ' + bornAt : ''}`
    : '';
  const diedAt = lifePlace(b.deathCity, b.deathState, b.deathCountry);
  const died = b.deathYear
    ? `Died ${lifeDate(b.deathYear, b.deathMonth, b.deathDay)}${diedAt ? ', ' + diedAt : ''}`
    : '';
  // The name he was given, where it is not the one he played under: George
  // Herman Ruth, Henry Louis Aaron. Nothing for the 413 with no first name.
  const given = b.nameGiven && b.nameFirst && b.nameGiven !== b.nameFirst
    ? `${b.nameGiven} ${b.nameLast || ''}`.trim() : '';
  const ht = b.height ? `${Math.floor(b.height / 12)}'${b.height % 12}"` : '';
  const badges = [];
  if (d.hof) badges.push(`<span class="badge hof">Hall of Fame ${d.hof.yearid}</span>`);
  if (d.allstar.length) badges.push(`<span class="badge">${d.allstar.length}× All-Star</span>`);
  const awardCounts = {};
  d.awards.forEach((a) => { awardCounts[a.awardID] = (awardCounts[a.awardID] || 0) + 1; });
  ['Most Valuable Player', 'Cy Young Award', 'Rookie of the Year', 'Gold Glove', 'Silver Slugger', 'Triple Crown', 'Pitching Triple Crown']
    .forEach((aw) => {
      if (awardCounts[aw]) {
        const n = awardCounts[aw];
        badges.push(`<span class="badge ws">${n > 1 ? n + '× ' : ''}${esc(aw)}</span>`);
      }
    });

  /* Debut and final game are dates; the star wants the years either side. A
     one-day career reads as the single year rather than as a span from itself
     to itself — Moonlight Graham is 1905, not 1905–1905. */
  const played = [b.debut, b.finalGame].filter(Boolean)
    .map((x) => String(x).slice(0, 4));
  const managing = d.managing || [];
  const careerSpan = played.length === 2 && played[0] === played[1]
    ? played[0] : played.length ? played.join('–')
    // someone who only managed is kept under the years he managed
    : managing.length
      ? span(managing[0].yearID, managing[managing.length - 1].yearID) : '';

  let html = `
    <div class="bio-card">
      <h2>${esc(name)}${favStar('player', pid, name, careerSpan)}</h2>
      ${given ? `<p class="bio-given">${esc(given)}</p>` : ''}
      ${born || died ? `<p class="bio-line">${esc([born, died].filter(Boolean).join(' · '))}</p>` : ''}
      <p class="bio-line">
        Bats ${esc(b.bats || '?')} / Throws ${esc(b.throws || '?')}
        ${ht ? ' · ' + ht : ''}${b.weight ? ' · ' + b.weight + ' lbs' : ''}
        ${b.debut ? ' · <span class="nowrap">Debut ' + esc(gameDate(b.debut)) + '</span>' : ''}
        ${b.finalGame ? ' · <span class="nowrap">Final game ' + esc(gameDate(b.finalGame)) + '</span>' : ''}
      </p>
      <div class="badges">${badges.join('')}</div>
    </div>`;

  // Pitchers lead with pitching; position players lead with batting, in
  // the regular season and in October alike.
  const both = (post) => {
    const bat = battingTable(post ? d.postBatting : d.batting,
      post ? d.postBattingTotals : d.battingTotals, post);
    const pit = pitchingTable(post ? d.postPitching : d.pitching,
      post ? d.postPitchingTotals : d.pitchingTotals, post);
    return isPrimaryPitcher(d) ? pit + bat : bat + pit;
  };
  html += both(false);
  // His Octobers (1.5), one line per series.
  html += both(true);

  // Only worth showing when he played more than one: otherwise the games
  // (1.7) and the run list both restate the table below.
  const posGames = d.positionGames || [];
  const moved = d.positions && d.positions.length > 1;
  const several = posGames.filter((p) => p.G !== null).length > 1;
  if (moved || several) html += '<h3>Positions</h3>';
  if (moved) {
    html += '<p class="pos-arc">' + d.positions.map((p) => {
      const span = p.firstYear === p.lastYear ? `${p.firstYear}`
        : `${p.firstYear}–${p.lastYear}`;
      return `<span class="pos-run"><b title="${esc(POS_NAMES[p.POS] || p.POS)}">${esc(p.POS)}</b> ${span}</span>`;
    }).join('<span class="pos-sep">→</span>') + '</p>';
  }
  // Career games at each, the outfield by spot, with DH and pinch duty (1.7).
  if (several) {
    html += '<p class="pos-games"><span class="note">Career games</span> '
      + posGames.map((p) =>
        `<span class="pos-game"><b title="${esc(POS_NAMES[p.POS] || p.POS)}">${esc(p.POS)}</b> ${fmtInt(p.G)}</span>`)
        .join(' ') + '</p>';
  }

  if (d.fielding.length) {
    html += '<h3>Fielding (career, by position)</h3>';
    html += table(['POS', 'Years', 'G', 'PO', 'A', 'E', 'DP'],
      d.fielding.map((f) => ({ cells: [
        esc(f.POS), fmtInt(f.years), fmtInt(f.G), fmtInt(f.PO), fmtInt(f.A),
        fmtInt(f.E), fmtInt(f.DP)] })),
      { txtCols: [0] });
  }
  html += catchingTable(d.catching, d.catchingTotals);
  html += postFieldingTable(d.postFielding, d.postFieldingTotals);

  if (managing.length) html += managingTable(managing, d.managingTotals);

  const major = d.awards.filter((a) => MAJOR_AWARDS.has(a.awardID));
  const minor = d.awards.filter((a) => !MAJOR_AWARDS.has(a.awardID));

  const awardVotes = d.awardVotes || [];
  const hofVotes = d.hofVotes || [];
  if (d.allstar.length || d.awards.length || awardVotes.length || hofVotes.length) {
    html += '<h3>Awards &amp; Honors</h3>';
    // one row per honor: name, how many times, and the years
    const rows = [];
    if (d.allstar.length) {
      // two All-Star games were played each year from 1959 to 1962
      const counts = countByYear(d.allstar);
      rows.push({ cells: [
        'MLB All-Star', `${d.allstar.length}×`, yearList(counts)] });
    }
    Array.from(groupAwardYears(major).entries())
      .sort((x, y) => MAJOR_AWARD_ORDER.indexOf(x[0]) - MAJOR_AWARD_ORDER.indexOf(y[0]))
      .forEach(([award, counts]) => rows.push({ cells: [
        esc(award), `${sumCounts(counts)}×`, yearList(counts)] }));
    if (rows.length) {
      html += table(['Honor', 'Times', 'Years'], rows, { txtCols: [0, 2] });
    } else if (!awardVotes.length && !hofVotes.length) {
      html += '<p class="note">No major awards.</p>';
    }
    // Where he finished on each award's ballots (1.6), the years opening
    // that season's voting.
    if (awardVotes.length) {
      // Lines rather than a table: a long career's finishes wrap to the
      // page, where a table cell ran off the side of a phone.
      html += '<h4>Award voting</h4><div class="vote-list">' + AWARD_VOTE_ORDER
        .map((aw) => [aw, awardVotes.filter((v) => v.awardID === aw)])
        .filter(([, mine]) => mine.length)
        .map(([aw, mine]) => `<div class="vote-row">
          <div class="vote-award">${esc(awardName(aw))} <span class="note">${mine.length} season${mine.length > 1 ? 's' : ''} with votes</span></div>
          <div class="vote-finishes">${finishList(mine)}</div></div>`)
        .join('') + '</div>';
    }
    // Every Hall of Fame ballot that counted his votes (1.6), elected or not.
    if (hofVotes.length) {
      const best = hofVotes.reduce((a, v) => (v.votes / v.ballots > a.votes / a.ballots ? v : a));
      const n = hofVotes.length;
      const hofRows = hofVotes.map((v) => ({
        __cls: v.inducted === 'Y' ? 'win' : '',
        cells: [String(v.yearid), esc(v.votedBy), `${v.votes} of ${v.ballots}`,
          pct1(v.votes, v.ballots), v.inducted === 'Y' ? 'Elected' : ''],
      }));
      html += `<details class="more-awards">
        <summary>Hall of Fame voting (${n} ballot${n > 1 ? 's' : ''}, best ${pct1(best.votes, best.ballots)} in ${best.yearid})</summary>
        ${table(['Year', 'Vote', 'Votes', '%', ''], hofRows, { txtCols: [1, 4] })}
      </details>`;
    }
    if (minor.length) {
      // press, All-MLB team, and weekly/monthly honors
      const g = groupAwardYears(minor);
      const otherRows = Array.from(g.entries())
        .map(([award, counts]) => [award, counts, sumCounts(counts)])
        .sort((x, y) => y[2] - x[2] || x[0].localeCompare(y[0]))
        .map(([award, counts, total]) => ({ cells: [
          esc(award), `${total}×`, yearList(counts)] }));
      html += `<details class="more-awards">
        <summary>Other selections &amp; monthly awards (${g.size} types)</summary>
        ${table(['Award', 'Times', 'Years'], otherRows, { txtCols: [0, 2] })}
      </details>`;
    }
  }
  // People carries managers, coaches and others who never played; without
  // this their page is a bio that simply stops. A manager's page doesn't.
  if (!d.batting.length && !d.pitching.length && !d.fielding.length
      && !managing.length) {
    html += '<p class="note">No playing statistics recorded for this person.</p>';
  }

  el.innerHTML = html;
}

/* A player's batting or pitching table: one line per stint over the
   regular season, or (post, 1.5) one per series, the round beside the year.
   A postseason line keeps the year's link: the season page has the bracket. */
function lineCells(s, post) {
  const cells = [yearCell(s.yearID)];
  if (post) cells.push(esc((s.round || '').replace(/\d+$/, '')));
  cells.push(teamCell(s.teamID, s.yearID), s.lgID || '');
  return cells;
}

function totalCells(t, post) {
  return [`${t.years} yrs`, '', '']
    .concat(post ? [''] : []);
}

function battingTable(lines, t, post) {
  if (!lines || !lines.length) return '';
  const stats = (s) => [
    fmtInt(s.G), fmtInt(s.AB), fmtInt(s.R), fmtInt(s.H), fmtInt(s.RBI),
    fmtInt(s.D2), fmtInt(s.D3), fmtInt(s.HR),
    fmtRate3(s.AVG), fmtRate3(s.OBP), fmtRate3(s.SLG), fmtRate3(s.OPS),
    fmtInt(s.SB), fmtInt(s.CS), fmtInt(s.BB), fmtInt(s.SO),
    fmtInt(s.TB), fmtInt(s.GIDP), fmtInt(s.HBP), fmtInt(s.SH), fmtInt(s.SF),
    fmtInt(s.IBB)];
  const rows = lines.map((s) => ({ cells: lineCells(s, post).concat(stats(s)) }));
  if (t) rows.push({ __totals: true, cells: totalCells(t, post).concat(stats(t)) });
  const lead = post ? ['Year', 'Rd', 'Team', 'Lg'] : ['Year', 'Team', 'Lg'];
  return `<h3>${post ? 'Postseason Batting' : 'Batting'}</h3>` + table(
    lead.concat(['G', 'AB', 'R', 'H', 'RBI', '2B', '3B', 'HR', 'AVG', 'OBP', 'SLG', 'OPS', 'SB', 'CS', 'BB', 'SO', 'TB', 'GIDP', 'HBP', 'SH', 'SF', 'IBB']),
    rows, { txtCols: lead.map((_, i) => i) });
}

function pitchingTable(lines, t, post) {
  if (!lines || !lines.length) return '';
  const stats = (s) => [
    fmtInt(s.W), fmtInt(s.L), fmt2(s.ERA), fmtInt(s.G), fmtInt(s.GS),
    fmtInt(s.GF), fmtInt(s.CG), fmtInt(s.SHO), fmtInt(s.SV), fmtIP(s.IP),
    fmtInt(s.H), fmtInt(s.R), fmtInt(s.ER), fmtInt(s.HR), fmtInt(s.BB),
    fmtInt(s.SO), fmtInt(s.HBP), fmtInt(s.BK), fmtInt(s.WP), fmtInt(s.BFP),
    fmt2(s.WHIP), fmtRate3(s.OppAVG)];
  const rows = lines.map((s) => ({ cells: lineCells(s, post).concat(stats(s)) }));
  if (t) rows.push({ __totals: true, cells: totalCells(t, post).concat(stats(t)) });
  const lead = post ? ['Year', 'Rd', 'Team', 'Lg'] : ['Year', 'Team', 'Lg'];
  return `<h3>${post ? 'Postseason Pitching' : 'Pitching'}</h3>` + table(
    lead.concat(['W', 'L', 'ERA', 'G', 'GS', 'GF', 'CG', 'SHO', 'SV', 'IP', 'H', 'R', 'ER', 'HR', 'BB', 'SO', 'HBP', 'BK', 'WP', 'BFP', 'WHIP', 'BAOpp']),
    rows, { txtCols: lead.map((_, i) => i) });
}

/* Runners against a catcher (1.7), season by season. A dash is a season with
   no count, common from 1910 to 1959; where no season has one, the career's
   dashes stand for them all. */
function catchingTable(lines, t) {
  if (!lines || !lines.length) return '';
  const stats = (f) => [fmtInt(f.G), fmtInt(f.SB), fmtInt(f.CS),
    f.csPct == null ? '—' : (100 * f.csPct).toFixed(1) + '%'];
  const known = lines.some((f) => f.SB !== null || f.CS !== null);
  const rows = (known ? lines : []).map((f) => ({ cells: [
    yearCell(f.yearID), teamCell(f.teamID, f.yearID)].concat(stats(f)) }));
  rows.push({ __totals: true, cells: [`${t.years} yrs`, ''].concat(stats(t)) });
  return '<h3>Catching</h3>' + table(['Year', 'Team', 'G',
    '<span title="Stolen bases allowed">SB</span>', '<span title="Caught stealing">CS</span>',
    '<span title="Runners caught, of those who tried">CS%</span>'], rows, { txtCols: [0, 1] });
}

/* October in the field (1.7): a line per series and position, then the career
   at each position. */
function postFieldingTable(lines, totals) {
  if (!lines || !lines.length) return '';
  const stats = (f) => [fmtInt(f.G), fmtInt(f.PO), fmtInt(f.A), fmtInt(f.E), fmtInt(f.DP)];
  const rows = lines.map((f) => ({ cells: [
    yearCell(f.yearID), esc(f.round.replace(/\d+$/, '')),
    teamCell(f.teamID, f.yearID), esc(f.POS)].concat(stats(f)) }));
  totals.forEach((t, i) => rows.push({ __totals: i === 0, __cls: 'more-totals', cells: [
    `${t.years} yrs`, '', '', esc(t.POS)].concat(stats(t)) }));
  return '<h3>Postseason Fielding</h3>' + table(
    ['Year', 'Rd', 'Team', 'POS', 'G', 'PO', 'A', 'E', 'DP'], rows, { txtCols: [0, 1, 2, 3] });
}

/* True when pitching was the player's main role, so his pitching line
   should lead. Compares games pitched with games he appeared as a batter:
   a full-time pitcher's two counts are nearly equal, while a position
   player who took the mound a few times has a tiny share. */
function isPrimaryPitcher(d) {
  const pitG = (d.pitchingTotals && d.pitchingTotals.G) || 0;
  if (!pitG) return false;
  const batG = (d.battingTotals && d.battingTotals.G) || 0;
  if (!batG) return true;
  return pitG / batG >= 0.5;
}

/* What a club is called in a table (1.6.2): the code a fan knows, NYY for
   Lahman's NYA. The year is part of the key, since a code belongs to a season.
   Links and queries keep teamID. */
function teamCode(yearID, teamID) {
  return (META && META.teamCodes && META.teamCodes[yearID + '|' + teamID]) || teamID;
}

function teamCell(teamID, yearID) {
  return `<a class="team-link" href="#team/${yearID}/${esc(teamID)}">${esc(teamCode(yearID, teamID))}</a>`;
}

/* How the postseason ended, from the deepest series the club played: lost it,
   or won it and so took that bracket. ROUND_INFO already orders the rounds for
   the postseason bracket, so the depth comes from there rather than a second
   ordering. Trailing digits go — ALDS1 and ALDS2 are both the Division Series.

   52 pennant winners played no series at all, nearly all of them before the
   World Series existed, so the league flags stay as the fallback. */
function postBadge(s) {
  let best = null;
  for (const x of (s.post || [])) {
    const order = (ROUND_INFO[x.round] || [9])[0];
    if (!best || order > best.order) best = { order, round: x.round, won: x.won };
  }
  if (best) {
    const label = esc(best.round.replace(/\d+$/, ''));
    return best.won ? `<span class="badge ws">${label} Champs</span>`
      : `<span class="badge post">Lost ${label}</span>`;
  }
  if (s.wonWS) return '<span class="badge ws">WS Champs</span>';
  if (s.wonLg) return '<span class="badge">Pennant</span>';
  return '';
}

/* Who ran the club that year. 516 seasons had two managers and one had nine,
   so the first two are named and the rest counted rather than filling the
   column; the count opens to name them too, so every one is a link. A dagger
   marks a player-manager. */
function managerCell(mgrs) {
  if (!mgrs || !mgrs.length) return '—';
  const name = (m) =>
    `<a class="mgr-link" href="#player/${esc(m.playerID)}" title="${m.W}–${m.L}">${esc(m.name)}</a>` +
    (m.playerMgr ? '<span class="mgr-p" title="player-manager">†</span>' : '');
  const shown = mgrs.slice(0, 2).map(name).join(', ');
  const rest = mgrs.slice(2);
  // A hidden span and a button rather than <details>: Safari lays out an open
  // details element's contents as a block, which put the rest on a new line
  // that began with a comma.
  return shown + (rest.length
    ? `<span class="mgr-rest" hidden>, ${rest.map(name).join(', ')}</span>` +
      `<button type="button" class="mgr-more" title="${rest.length} more"
        onclick="this.previousElementSibling.hidden = false; this.remove()">+${rest.length}</button>`
    : '');
}

/* A manager's record, a stint to a row: who he ran, how they did while he
   had them, where they finished, and how October went if he was still there
   for it. */
function managingTable(rows, t) {
  const pct = (w, l) => (w + l) ? fmtRate3(w / (w + l)) : '—';
  const out = rows.map((r) => ({ cells: [
    yearCell(r.yearID), teamCell(r.teamID, r.yearID), esc(r.lgID || ''),
    r.Rank ? '#' + r.Rank : '—',
    fmtInt(r.G), fmtInt(r.W), fmtInt(r.L), pct(r.W, r.L), postBadge(r),
  ]}));
  // What he won goes under the table rather than in its totals row, where
  // the phrase widened the last column and pushed every result off a phone.
  const won = [];
  if (t) {
    if (t.pennants) won.push(`${t.pennants} pennant${t.pennants > 1 ? 's' : ''}`);
    if (t.titles) won.push(`${t.titles} World Series title${t.titles > 1 ? 's' : ''}`);
    out.push({ __totals: true, cells: [
      `${t.years} yrs`, '', '', '', fmtInt(t.G), fmtInt(t.W), fmtInt(t.L),
      pct(t.W, t.L), '',
    ]});
  }
  return '<h3>Managing</h3>' + table(
    ['Year', 'Team', 'Lg', 'Finish', 'G', 'W', 'L', 'Pct', ''], out,
    { txtCols: [0, 1, 2, 3, 8] }) +
    (won.length ? `<p class="note">${won.join(' · ')}</p>` : '');
}

/* The season a line belongs to, opening the Seasons tab on it — standings,
   postseason and that year's league leaders. The team cell beside it goes to
   the roster instead, so a career line reaches both. */
function yearCell(yearID) {
  return `<a class="team-link" href="#teams/${yearID}">${yearID}</a>`;
}

/* ---------------------------------------------------------- teams tab */
function initTeams() {
  const sel = $('#team-year');
  fillYears(sel, META.maxYear);
  sel.addEventListener('change', () => {
    $('#team-roster').innerHTML = '';
    showTeams(+sel.value);
  });
  showTeams(+sel.value);
}

const DIV_ORDER = { E: 0, C: 1, W: 2 };
const DIV_NAMES = { E: 'East', C: 'Central', W: 'West' };

/* Postseason rounds: [order played, display name]. Order runs from the
   first round to the final, so the table reads like a bracket. */
const ROUND_INFO = {
  ALWC: [1, 'AL Wild Card'], ALWC1: [1, 'AL Wild Card'],
  ALWC2: [1, 'AL Wild Card'], ALWC3: [1, 'AL Wild Card'],
  ALWC4: [1, 'AL Wild Card'],
  NLWC: [1, 'NL Wild Card'], NLWC1: [1, 'NL Wild Card'],
  NLWC2: [1, 'NL Wild Card'], NLWC3: [1, 'NL Wild Card'],
  NLWC4: [1, 'NL Wild Card'],
  ALDS1: [2, 'AL Division Series'], ALDS2: [2, 'AL Division Series'],
  NLDS1: [2, 'NL Division Series'], NLDS2: [2, 'NL Division Series'],
  AEDIV: [2, 'AL East Division Series'], AWDIV: [2, 'AL West Division Series'],
  NEDIV: [2, 'NL East Division Series'], NWDIV: [2, 'NL West Division Series'],
  NLP1: [2, 'Negro NL Playoff'], NLP2: [2, 'Negro NL Playoff'],
  ALCS: [3, 'AL Championship Series'], NLCS: [3, 'NL Championship Series'],
  CS: [3, 'Championship Series'],
  NLC: [3, 'Negro NL Championship'], ALC: [3, 'Negro AL Championship'],
  NNC: [3, 'Negro National Championship'],
  NSC: [3, 'Negro Southern Championship'],
  WS: [4, 'World Series'], NWS: [4, 'Negro World Series'],
};

async function showPostseason(year) {
  const el = $('#postseason');
  const mine = claim(el);
  const d = await api('postseason?year=' + year);
  if (!mine()) return;
  if (!d.series.length) {
    el.innerHTML = `<h3>Postseason</h3><p class="note">No postseason series recorded for ${year}.</p>`;
    return;
  }
  const series = d.series.slice().sort((a, b) => {
    const ia = ROUND_INFO[a.round] || [9, a.round];
    const ib = ROUND_INFO[b.round] || [9, b.round];
    return ia[0] - ib[0] || ia[1].localeCompare(ib[1]) ||
      a.round.localeCompare(b.round);
  });
  const teamCellNamed = (id, name) =>
    `<a class="team-link" href="#team/${year}/${esc(id)}">${esc(name || id)}</a>`;
  const rows = series.map((s) => {
    const info = ROUND_INFO[s.round] || [9, s.round];
    const isFinal = info[0] === 4;
    let score = `${s.wins}–${s.losses}`;
    if (s.ties) score += `, ${s.ties} tie${s.ties > 1 ? 's' : ''}`;
    return {
      __totals: isFinal,
      cells: [
        esc(info[1]),
        teamCellNamed(s.teamIDwinner, s.winnerName),
        teamCellNamed(s.teamIDloser, s.loserName),
        score,
      ],
    };
  });
  el.innerHTML = `<h3>Postseason</h3>` +
    table(['Round', 'Winner', 'Defeated', 'Games'], rows, { txtCols: [0, 1, 2] });
}

/* A season's award ballots (1.6), after the leaders: each
   award's top five (more where a tie runs past fifth), the rest of the
   ballot folded beneath. */
async function showSeasonAwards(year) {
  const el = $('#season-awards');
  const mine = claim(el);
  el.innerHTML = '';
  const d = await api('awards?year=' + year);
  if (!mine()) return;
  if (!d.awards.length) return;
  const headers = ['', 'Player', 'Team', 'Points', '1st', 'Share'];
  const opts = { txtCols: [0, 1, 2] };
  const row = (v) => ({
    __cls: v.rank === 1 ? 'win' : '',
    cells: [votePlace(v), playerLink(v.playerID, v.name || v.playerID), esc(v.teams),
      fmtInt(v.pointsWon), fmtInt(v.votesFirst), fmtRate3(v.share)],
  });
  el.innerHTML = '<h3>Award Voting</h3>' + d.awards.map((a) => {
    const top = a.votes.filter((v) => v.rank <= 5);
    const rest = a.votes.slice(top.length);
    return `<h4>${esc(awardTitle(a, year))}</h4>` + table(headers, top.map(row), opts) +
      (rest.length ? `<details class="more-awards">
        <summary>${rest.length} more receiving votes</summary>
        ${table(headers, rest.map(row), opts)}</details>` : '');
  }).join('');
}

function showSeason(year) {
  if (!META || !(year >= META.minYear && year <= META.maxYear)) return;
  $('#team-year').value = year;
  $('#team-roster').innerHTML = '';
  showTeams(year);
}

/* Season dashboard: each league's Triple Crown leaders, above the standings.
   Renames are trivia but leaders are the headline, so this is what the tab
   should open with. Stat names deep-link into the Leaders tab for the full
   top 10/25/50. */
/* Columns, as on a franchise's building: marks a club's tile (1.5.1). */
const CLUB_ICON = '<svg class="club-icon" viewBox="0 0 16 16" aria-hidden="true">' +
  '<path d="M8 1 1 4.5V6h14V4.5L8 1zM2.5 7v5h2V7h-2zm4.5 0v5h2V7H7zm4.5 0v5h2V7h-2zM1 13v2h14v-2H1z"/></svg>';

async function showSeasonDashboard(year) {
  const el = $('#season-dashboard');
  const mine = claim(el);
  const d = await api('season_leaders?year=' + year);
  if (!mine()) return;
  if (!d.leagues.length) { el.innerHTML = ''; return; }
  el.innerHTML = d.leagues.map((lg) => {
    const tiles = lg.tiles.map((t) => {
      let who;
      if (!t.leaders.length) {
        who = `<span class="tile-none">${t.recorded === false ? 'not recorded' : 'no qualifier'}</span>`;
      }
      else if (t.tied > 2) who = `<span class="tile-tied">${t.tied} tied</span>`;
      else who = t.leaders.map((l) => playerLink(l.playerID, l.name)).join(' / ');
      const team = t.leaders.length === 1
        ? `<span class="tile-team">${esc(teamCode(year, t.leaders[0].teamID))}</span>` : '';
      return `<div class="tile">
        <a class="tile-stat" href="#leaders/${year}/${t.cat}/${esc(t.stat)}/${esc(lg.lgID)}">${esc(t.label)}</a>
        <div class="tile-value">${t.value == null ? '—' : fmtStat(t.stat, t.value)}</div>
        <div class="tile-who">${who}${team}</div>
      </div>`;
    }).join('');
    // The league's leading clubs (1.4), each tile opening that year's team
    // board in its league.
    const teamTiles = (lg.teamTiles || []).map((t) => {
      let who;
      if (!t.leaders.length) {
        who = `<span class="tile-none">${t.recorded === false ? 'not recorded' : 'no qualifier'}</span>`;
      } else if (t.tied > 2) who = `<span class="tile-tied">${t.tied} tied</span>`;
      else who = t.leaders.map((c) => `<a class="team-link" href="#team/${year}/${esc(c.teamID)}">${esc(c.name)}</a>`).join(' / ');
      // A club's tile, told apart from a player's (app 1.5.1): green-tinted,
      // with the columns the app's Franchises tab uses.
      return `<div class="tile team-tile">
        <a class="tile-stat" href="#leaders/${year}/${t.cat}/${esc(t.stat)}/${esc(lg.lgID)}/teams">${CLUB_ICON}${esc(t.label)}</a>
        <div class="tile-value">${t.value == null ? '—' : fmtStat(t.stat, t.value)}</div>
        <div class="tile-who">${who}</div>
      </div>`;
    }).join('');
    return `<div class="dashboard-lg"><h3>${esc(lg.lgID)} leaders
      <span class="note">${lg.games}-game schedule</span></h3>
      <div class="tile-grid">${tiles}</div>${teamTiles ? `
      <h4 class="team-tiles">${esc(lg.lgID)} team leaders</h4>
      <div class="tile-grid">${teamTiles}</div>` : ''}</div>`;
  }).join('');
}

async function showTeams(year) {
  const el = $('#team-list');
  const mine = claim(el, $('#team-roster'));
  el.innerHTML = '<p class="loading">Loading…</p>';
  $('#postseason').innerHTML = '';
  showSeasonDashboard(year);
  showSeasonAwards(year);
  const d = await api('teams?year=' + year);
  if (!mine()) return;
  if (!d.teams.length) { el.innerHTML = '<p class="note">No teams for ' + year + '.</p>'; return; }
  const groups = {};
  d.teams.forEach((t) => {
    const key = (t.lgID || '?') + '|' + (t.divID || '');
    (groups[key] = groups[key] || []).push(t);
  });
  let html = `<h2>${year} Season</h2>`;
  const keys = Object.keys(groups).sort((a, b) => {
    const [la, da] = a.split('|'), [lb, db] = b.split('|');
    // AL, then NL, then every other league alphabetically (LEAGUE_ORDER in
    // app.py): the 1924 Eastern Colored League does not belong between them.
    const rank = (lg) => (lg === 'AL' ? 0 : lg === 'NL' ? 1 : 2);
    return rank(la) - rank(lb) || la.localeCompare(lb) ||
      (DIV_ORDER[da] ?? 9) - (DIV_ORDER[db] ?? 9) || da.localeCompare(db);
  });
  // one table for the whole season so columns line up across every division
  // Each league opens with its full name in the accent (1.6.1, as the app
  // does): "American League", then its divisions as "East", "Central". The
  // postseason and the leader panels keep the codes.
  const rows = [];
  let lastLg = null;
  keys.forEach((g) => {
    const [lg, div] = g.split('|');
    if (lg !== lastLg) {
      rows.push({ __section: esc(leagueName(lg)), __league: true });
      lastLg = lg;
    }
    if (div) rows.push({ __section: esc(DIV_NAMES[div] || div) });
    groups[g].forEach((t) => rows.push({ cells: [
      `<a class="team-link" href="#team/${year}/${esc(t.teamID)}">${esc(t.name)}</a>`,
      fmtInt(t.W), fmtInt(t.L),
      (t.W + t.L) ? fmtRate3(t.W / (t.W + t.L)) : '—',
      fmtInt(t.R), fmtInt(t.RA),
      t.wonWS ? '<span class="badge ws">WS Champs</span>'
        : (t.wonLg ? '<span class="badge">Pennant</span>' : ''),
    ]}));
  });
  html += table(['Team', 'W', 'L', 'Pct', 'R', 'RA', ''], rows,
    { txtCols: [0, 6], cls: 'standings' });
  el.innerHTML = html;
  showPostseason(year);
}

async function showRoster(year, teamID) {
  $('#team-year').value = year;
  $('#team-list').innerHTML = '';
  $('#postseason').innerHTML = '';
  $('#season-dashboard').innerHTML = '';
  $('#season-awards').innerHTML = '';
  const el = $('#team-roster');
  const mine = claim(el, $('#team-list'), $('#postseason'), $('#season-dashboard'),
                     $('#season-awards'));
  el.innerHTML = '<p class="loading">Loading roster…</p>';
  const d = await api(`roster?year=${year}&team=${encodeURIComponent(teamID)}`);
  if (!mine()) return;
  const t = d.team;
  /* Starred only when the season is on file: without the team row there is no
     name to keep, and an id alone would draw a row saying "NYA". */
  let html = `<h2>${t ? esc(t.name) : esc(teamID)} — ${year}${
    t ? favStar('team', `${year}/${teamID}`, t.name, String(year)) : ''}</h2>`;
  if (t) {
    const div = t.divID ? ' ' + (DIV_NAMES[t.divID] || t.divID) : '';
    html += `<p class="note">${esc((t.lgID || '') + div)} · ${t.W}–${t.L},
      finished #${t.Rank} ·
      <a class="team-link" href="#teams/${year}">← ${year} season</a>${
      t.franchName ? ` · <a class="team-link" href="#franchise/${esc(t.franchID)}">${
        esc(t.franchName)} franchise →</a>` : ''}</p>`;
  }
  /* The people first: who ran the club, then who played for it; October,
     the ballpark and the club's league ranks follow (the user, 2026-12-24:
     "the manager, batting, pitching should appear before postseason,
     ballpark and team rankings"). The app's season page has the same order. */
  /* Who ran the club, in the order they held the job, each opening his own
     record. A dagger marks a player-manager, as on the franchise page. */
  const mgrs = d.managers || [];
  if (mgrs.length) {
    const pct = (w, l) => (w + l) ? fmtRate3(w / (w + l)) : '—';
    html += `<h3>${mgrs.length > 1 ? 'Managers' : 'Manager'}</h3>`;
    html += table(['Manager', 'G', 'W', 'L', 'PCT'],
      mgrs.map((m) => ({ cells: [
        playerLink(m.playerID, m.name) +
          (m.playerMgr ? '<span class="mgr-p" title="player-manager">†</span>' : ''),
        fmtInt(m.G), fmtInt(m.W), fmtInt(m.L), pct(m.W, m.L)] })),
      { txtCols: [0] });
    if (mgrs.some((m) => m.playerMgr)) html += '<p class="note">† Player-manager</p>';
  }
  if (d.batters.length) {
    html += '<h3>Batters</h3>';
    // The order a player's batting table uses: RBI after hits, the rate
    // stats before SB, CS and BB.
    html += table(['Player', 'POS', 'G', 'AB', 'R', 'H', 'RBI', '2B', '3B', 'HR',
      'AVG', 'OBP', 'SLG', 'OPS', 'SB', 'CS', 'BB'],
      d.batters.map((p) => ({ cells: [
        playerLink(p.playerID, p.name), esc(p.POS || ''), fmtInt(p.G), fmtInt(p.AB),
        fmtInt(p.R), fmtInt(p.H), fmtInt(p.RBI), fmtInt(p.D2), fmtInt(p.D3),
        fmtInt(p.HR), fmtRate3(p.AVG), fmtRate3(p.OBP), fmtRate3(p.SLG),
        fmtRate3(p.OPS), fmtInt(p.SB), fmtInt(p.CS), fmtInt(p.BB)] })),
      { txtCols: [0, 1] });
  }
  if (d.pitchers.length) {
    html += '<h3>Pitchers</h3>';
    html += table(['Player', 'W', 'L', 'ERA', 'G', 'GS', 'SV', 'IP', 'BB', 'SO'],
      d.pitchers.map((p) => ({ cells: [
        playerLink(p.playerID, p.name), fmtInt(p.W), fmtInt(p.L), fmt2(p.ERA),
        fmtInt(p.G), fmtInt(p.GS), fmtInt(p.SV), fmtIP(p.IP), fmtInt(p.BB),
        fmtInt(p.SO)] })),
      { txtCols: [0] });
  }
  /* The club's October, a series to a row in the order they were played,
     each opponent opening its own roster. The final is set off as on the
     season's bracket. */
  const post = (d.postseason || []).slice().sort((a, b) => {
    const ia = ROUND_INFO[a.round] || [9, a.round];
    const ib = ROUND_INFO[b.round] || [9, b.round];
    return ia[0] - ib[0] || a.round.localeCompare(b.round);
  });
  if (post.length) {
    html += '<h3>Postseason</h3>';
    html += table(['Round', 'Opponent', 'Result', 'Games'],
      post.map((s) => {
        const info = ROUND_INFO[s.round] || [9, s.round];
        let score = `${s.wins}–${s.losses}`;
        if (s.ties) score += `, ${s.ties} tie${s.ties > 1 ? 's' : ''}`;
        return {
          __totals: info[0] === 4,
          cells: [esc(info[1]),
            `<a class="team-link" href="#team/${year}/${esc(s.opponent)}">${
              esc(s.opponentName || s.opponent)}</a>`,
            s.won ? 'Won' : 'Lost', score],
        };
      }),
      { txtCols: [0, 1, 2] });
  }
  /* Where the club played its home games, the most-used park first, and the
     season's attendance: names only, the per-game detail waits for
     Retrosheet. A dash where Lahman has no attendance; 2020's zeros are
     real, the season was played without fans. */
  const parks = d.parks || [];
  if (parks.length || (t && t.attendance != null)) {
    html += `<h3>${parks.length > 1 ? 'Ballparks' : 'Ballpark'}</h3>`;
    if (parks.length) html += `<p>${parks.map(esc).join('<br>')}</p>`;
    html += `<p class="note">Attendance: ${t && t.attendance != null
      ? t.attendance.toLocaleString('en-US') : '—'}</p>`;
  }
  /* The club's own line (1.4), with where it ranked in its league: fewer is
     better for runs allowed, ERA and errors. */
  const ts = d.teamStats || [];
  if (t && ts.length) {
    const ord = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th'
      : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'));
    html += '<h3>Team</h3>';
    html += table(['Stat', 'Total', `${esc(t.lgID || 'League')} rank`],
      ts.map((x) => ({ cells: [esc(x.label), fmtStat(x.stat, x.value),
        `${x.tied ? 'T-' : ''}${ord(x.rank)} of ${x.of}`] })),
      { txtCols: [0, 2] });
  }
  el.innerHTML = html;
}

/* ---------------------------------------------------------- franchises tab */
let FRANCHISES = null;

function initFranchises() {
  $('#franch-scope').addEventListener('change', renderFranchiseList);
  let t = null;
  $('#franch-search').addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(renderFranchiseList, 200);
  });
}

async function showFranchiseList() {
  $('#franch-detail').innerHTML = '';
  const mine = claim($('#franch-list'), $('#franch-detail'));
  if (!FRANCHISES) {
    $('#franch-list').innerHTML = '<p class="loading">Loading franchises…</p>';
    FRANCHISES = (await api('franchises')).franchises;
  }
  if (mine()) renderFranchiseList();
}

/* The listing carries relocations but not renames: moving city changes what
   a franchise is, while a new nickname does not. Every name it ever had is
   one click away on the detail page. */
function renderFranchiseList() {
  const scope = $('#franch-scope').value;
  const term = $('#franch-search').value.trim().toLowerCase();
  let list = FRANCHISES.filter((f) => scope === 'all' || f.active === scope);
  if (term) {
    list = list.filter((f) =>
      f.name.toLowerCase().includes(term) ||
      f.former.some((c) => c.toLowerCase().includes(term)));
  }
  const el = $('#franch-list');
  if (!list.length) {
    el.innerHTML = '<h2>Franchises</h2><p class="note">No franchises match.</p>';
    return;
  }
  const rows = list.map((f) => {
    const span = f.firstYear === f.lastYear ? `${f.firstYear}`
      : `${f.firstYear}–${f.lastYear}`;
    const pct = (f.W + f.L) ? fmtRate3(f.W / (f.W + f.L)) : '—';
    const badges = [];
    if (f.titles) badges.push(`<span class="badge ws">${f.titles}× WS</span>`);
    else if (f.pennants) badges.push(`<span class="badge">${f.pennants}× Pennant</span>`);
    return { cells: [
      `<a class="team-link" href="#franchise/${esc(f.franchID)}">${esc(f.name)}</a>` +
        (f.former.length
          ? `<span class="former">formerly ${esc(f.former.join(', '))}</span>`
          : ''),
      span, fmtInt(f.seasons), fmtInt(f.W), fmtInt(f.L), pct, badges.join(''),
    ]};
  });
  const moved = list.filter((f) => f.former.length).length;
  el.innerHTML = '<h2>Franchises</h2>' +
    table(['Franchise', 'Span', 'Seasons', 'W', 'L', 'Pct', ''], rows,
      { txtCols: [0, 1, 6], cls: 'standings' }) +
    `<p class="note">${list.length} franchise${list.length > 1 ? 's' : ''}` +
    (moved ? ` · ${moved} played in more than one city` : '') + '.</p>';
}

/* Consecutive runs of the same building, collapsed into one stay.

   Lahman files each season under whatever the ballpark was called that year,
   so a rename arrives as a fresh row: the Athletics' 57 years in the Oakland
   Coliseum came through as five ballparks, with "also Overstock.com Coliseum"
   printed beside 1968-2003 — a name it did not carry until 2011. Grouping on
   the park key puts the building back together, and the names Lahman does date
   are shown dated beneath it. Only consecutive runs merge: a club that leaves
   a ground and comes back played there twice. A run with no key never merges,
   since an unknown building is not evidence of the same one. */
function ballparks(parks) {
  const out = [];
  for (const p of parks) {
    const current = out[out.length - 1];
    if (current && p.parkkey && current[current.length - 1].parkkey === p.parkkey) {
      current.push(p);
    } else {
      out.push([p]);
    }
  }
  return out;
}

async function showFranchise(fid) {
  $('#franch-list').innerHTML = '';
  const el = $('#franch-detail');
  const mine = claim(el, $('#franch-list'));
  el.innerHTML = '<p class="loading">Loading franchise…</p>';
  const d = await api('franchise/' + encodeURIComponent(fid));
  if (!mine()) return;
  if (d.error) { el.innerHTML = `<p class="note">${esc(d.error)}</p>`; return; }
  const f = d.franchise;
  const span = f.firstYear === f.lastYear ? `${f.firstYear}`
    : `${f.firstYear}–${f.lastYear}`;
  const pct = (f.W + f.L) ? fmtRate3(f.W / (f.W + f.L)) : '—';

  const badges = [];
  if (f.active === 'Y') badges.push('<span class="badge active">active</span>');
  if (f.titles) badges.push(`<span class="badge ws">${f.titles}× World Series</span>`);
  if (f.pennants) badges.push(`<span class="badge">${f.pennants}× Pennant</span>`);

  let html = `
    <div class="bio-card">
      <h2>${esc(f.name)}${favStar('franchise', fid, f.name, span)}</h2>
      <p class="bio-line">${span} · ${f.seasons} seasons ·
        ${fmtInt(f.W)}–${fmtInt(f.L)} (${pct}) ·
        ${f.nameCount} name${f.nameCount > 1 ? 's' : ''}</p>
      <div class="badges">${badges.join('')}</div>
      <p class="note"><a class="team-link" href="#franchises">← all franchises</a> ·
        <a class="team-link" href="#leaders/club/${esc(fid)}">Franchise leaders →</a></p>
    </div>`;

  // The ballparks, not the name: the Marlins were branded Florida then Miami
  // but never left Miami, so a list built from the name would report a move
  // that did not happen.
  if (d.parks && d.parks.length) {
    html += '<h3>Ballparks</h3>';
    const parkRows = [];
    for (const runs of ballparks(d.parks)) {
      const last = runs[runs.length - 1];
      // The most recent name, which is what the ground is called now. The
      // other names carry no dates in Parks, so they say so rather than
      // sitting beside a span and implying one.
      parkRows.push({ cells: [
        `<strong>${esc(last.park) || '—'}</strong>` + (last.alias
          ? `<span class="park-alias">also known as ${esc(last.alias)}` +
            ` — dates not recorded</span>` : ''),
        last.city ? esc(last.city) + (last.state ? ', ' + esc(last.state) : '') : '—',
        runs[0].firstYear, last.lastYear] });
      // The renames, dated, because these Lahman does date: it filed each
      // season under the name of the day.
      if (runs.length > 1) {
        for (const r of runs) {
          parkRows.push({ cells: [
            `<span class="park-era">${esc(r.park)}</span>`, '',
            r.firstYear, r.lastYear] });
        }
      }
    }
    html += table(['Ballpark', 'City', 'From', 'To'], parkRows,
                  { txtCols: [0, 1, 2, 3] });
  }

  // The places a club branded itself with are not listed here: they are the
  // prefixes of the names below, and the ballparks above already give the
  // geography with real cities — the only one of the three that can say the
  // 2025 Athletics played in West Sacramento. The derivation still earns its
  // keep on the franchise list, where an abandoned city is how a reader finds
  // the club, by search as well as by eye.
  // Shown even when there is only one name: a club that never renamed itself
  // still has a name, and hiding the section for the Mariners reads as
  // missing data rather than as an absence of renames.
  html += '<h3>Team Names</h3>';
  html += table(['Name', 'From', 'To', 'Lg'],
    d.eras.map((e) => ({ cells: [
      esc(e.name), e.firstYear, e.lastYear, esc(e.lgID || '')] })),
    { txtCols: [0, 1, 2, 3] });

  if (d.seasons.length) {
    html += '<h3>Season by season</h3>';
    // What the season is remembered for reads as the conclusion of the line,
    // so the result goes last. The manager sits before it: the widest column,
    // kept off the middle of the row where it was pushing the record right.
    html += table(['Year', 'Team', 'Lg', 'W', 'L', 'Pct', 'Finish', 'Manager', ''],
      d.seasons.slice().reverse().map((s) => ({ cells: [
        `<a class="team-link" href="#team/${s.yearID}/${esc(s.teamID)}">${s.yearID}</a>`,
        esc(s.name), esc((s.lgID || '') + (s.divID ? ' ' + s.divID : '')),
        fmtInt(s.W), fmtInt(s.L),
        (s.W + s.L) ? fmtRate3(s.W / (s.W + s.L)) : '—',
        s.Rank ? '#' + s.Rank : '—',
        managerCell(s.managers),
        postBadge(s),
      ]})),
      { txtCols: [0, 1, 2, 6, 7, 8] });
  }
  el.innerHTML = html;
}

/* Season spans are asked in eras, not year pairs. "All time" is every year in
   the data; the other two take their conventional names and openings — the
   modern era from the American League's founding in 1901, the divisional era
   from the 1969 expansion and split into divisions. Each label carries its
   year so the span is explicit rather than assumed.

   Decade is the span most readers bring — "best home run seasons of the
   1990s" — so it is one pick from a menu of decades. Custom is for everything
   else, and takes a From/To pair. */
const LEAD_ERAS = [
  { id: 'all', label: 'All time', from: null },
  { id: 'modern', label: 'Modern 1901–', from: 1901 },
  { id: 'divisional', label: 'Divisional 1969–', from: 1969 },
  { id: 'decade', label: 'Decade', from: null },
  { id: 'custom', label: 'Custom', from: null },
];
let leadEra = 'all';

function eraRange() {
  if (leadEra === 'decade') return decadeSpan(+$('#lead-decade').value);
  const e = LEAD_ERAS.find((x) => x.id === leadEra);
  return { start: e && e.from ? e.from : leadFrom(), end: META.maxYear };
}

/* The player fielding boards (1.7) that differ from the rest. A catcher's
   runners are complete from 1960 and start there; seven positions are whole
   careers only. app.py says why. */
function leadCatching() {
  return leadWho === 'players' && $('#lead-cat').value === 'fielding'
    && META.catchingStats.includes($('#lead-stat').value);
}
function leadCareerOnly() {
  return leadWho === 'players' && $('#lead-cat').value === 'fielding'
    && META.fieldingCareerOnly.includes($('#lead-stat').value);
}
function leadFrom() { return leadCatching() ? META.catchingFrom : META.minYear; }

/* Offer the years the stat has. A year, pair or decade already chosen stays
   if it is still on offer. A tile's board shows none of these pickers, so it
   leaves the tab's own choices whole. */
let leadYearsFrom = null;
function syncLeaderYears() {
  const from = leadSaved ? META.minYear : leadFrom();
  if (from === leadYearsFrom) return;
  const first = leadYearsFrom === null;
  leadYearsFrom = from;
  const pick = (id, fallback) => (first || +$(id).value < from ? fallback : +$(id).value);
  fillYears($('#lead-year'), pick('#lead-year', META.maxYear), from);
  const start = pick('#lead-start', first ? 1990 : from);
  const end = pick('#lead-end', first ? 1999 : META.maxYear);
  fillYears($('#lead-start'), start, from);
  fillYears($('#lead-end'), end, from);
  fillDecades(first ? null : +$('#lead-decade').value, from);
}

/* Select an era and light the button that says so. Separate from the click
   handler because a span can drop the era out from under the reader: Career
   does not take Decade or Custom, so arriving there from such a Season board
   has to land on something. */
function setEra(id) {
  leadEra = id;
  Array.from($('#lead-era').children).forEach((c) =>
    c.classList.toggle('on', c.dataset.era === leadEra));
}

function initEras() {
  $('#lead-era').innerHTML = LEAD_ERAS.map((e) =>
    `<button type="button" data-era="${e.id}"${e.id === leadEra ? ' class="on"' : ''}>${esc(e.label)}</button>`).join('');
  $('#lead-era').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-era]');
    if (!b) return;
    setEra(b.dataset.era);
    syncLeaderControls();
    runLeaders();
  });
}

/* ---------------------------------------------------------- leaders tabs */
function fillYears(sel, selected, from) {
  const opts = [];
  for (let y = META.maxYear; y >= (from || META.minYear); y--) {
    opts.push(`<option${y === selected ? ' selected' : ''}>${y}</option>`);
  }
  sel.innerHTML = opts.join('');
}

/* Who is ranked (1.5): players, managers or teams. Players and teams are
   asked about the regular season, the postseason or the World Series alone
   (the When menu); managers have the regular season only, since Lahman
   credits them with no postseason games. Teams have their own stat lists,
   with fielding and club groups that players lack. */
let leadWho = 'players';
const CATEGORY_LABELS = { batting: 'Batting', pitching: 'Pitching', fielding: 'Fielding',
  club: 'Club', managing: 'Managing' };

/* 'regular', 'post' or 'ws'; always 'regular' for managers. */
function leadWhen() {
  return leadWho === 'managers' ? 'regular' : $('#lead-when').value;
}

function categories(who) {
  if (who === 'managers') return ['managing'];
  if (who === 'teams') return Object.keys(leadWhen() === 'regular' ? META.teamStats : META.teamPostStats);
  // The fielding boards are the regular season's.
  return leadWhen() === 'regular' ? ['batting', 'pitching', 'fielding'] : ['batting', 'pitching'];
}

function statsFor(who, cat) {
  if (who === 'managers') return META.managerStats;
  if (who === 'teams') {
    const all = leadWhen() === 'regular' ? META.teamStats : META.teamPostStats;
    return all[cat] || all.batting;
  }
  return cat === 'pitching' ? META.pitchingStats
    : cat === 'fielding' ? META.fieldingStats : META.battingStats;
}

/* A stat's name on the board. A club's series won in the World Series are
   its titles. */
function statLabel(who, cat, stat) {
  if (who === 'teams' && stat === 'SW' && leadWhen() === 'ws') return 'Titles';
  return statsFor(who, cat)[stat];
}

/* Light the button and offer that side's categories, keeping the category
   where both have it. A postseason board, and a manager's, has no Year by
   Year: neither is a league's title race. */
function setWho(who) {
  leadWho = who === 'teams' || who === 'managers' ? who : 'players';
  Array.from($('#lead-who').children).forEach((c) =>
    c.classList.toggle('on', c.dataset.who === leadWho));
  const keep = $('#lead-cat').value;
  const cats = categories(leadWho);
  $('#lead-cat').innerHTML = cats.map((c) =>
    `<option value="${c}">${CATEGORY_LABELS[c]}</option>`).join('');
  $('#lead-cat').value = cats.includes(keep) ? keep : cats[0];
  // One category is no choice.
  $('#lead-cat-wrap').style.display = cats.length > 1 ? '' : 'none';
  $('#lead-when-wrap').style.display = leadWho === 'managers' ? 'none' : '';
  // Career is a franchise's total over the span for teams.
  $('#lead-mode').querySelector('option[value="career"]').textContent =
    leadWho === 'teams' ? 'Franchise Totals' : 'Career';
  const noHistory = leadWho === 'managers' || leadWhen() !== 'regular';
  if (noHistory && $('#lead-mode').value === 'history') $('#lead-mode').value = 'season';
}

/* A new side or a new When keeps the stat where the new list has it. Under
   another category the same letters are another stat: SB is stolen bases for
   a batter and stolen bases allowed for a catcher. */
function resetWho(who) {
  const stat = $('#lead-stat').value, cat = $('#lead-cat').value;
  setWho(who);
  const stats = statsFor(leadWho, $('#lead-cat').value);
  const keep = stat in stats && (cat !== 'fielding' || $('#lead-cat').value === cat);
  fillStats($('#lead-stat'), $('#lead-cat').value, keep ? stat : Object.keys(stats)[0]);
  syncLeaderControls();
  runLeaders();
}

function initWho() {
  $('#lead-who').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-who]');
    if (!b || b.dataset.who === leadWho) return;
    resetWho(b.dataset.who);
  });
  $('#lead-when').addEventListener('change', () => resetWho(leadWho));
}

function fillStats(sel, cat, selected) {
  const stats = statsFor(leadWho, cat);
  sel.innerHTML = Object.entries(stats).map(([k, label]) =>
    `<option value="${k}"${k === selected ? ' selected' : ''}>${label}${
      k === 'CSPCT' ? '' : ` (${k})`}</option>`).join('');
}

/* Every decade the data reaches into, newest first like the year pickers.
   Derived from the data rather than listed, so a new season opens its own
   decade and the first one never runs off the front of the record. */
function decades(from) {
  const out = [];
  for (let d = Math.floor(META.maxYear / 10) * 10;
       d >= Math.floor((from || META.minYear) / 10) * 10; d -= 10) out.push(d);
  return out;
}

/* A decade clipped to the seasons on record: the first one starts partway
   through, and the current one has not finished. */
function decadeSpan(d) {
  return { start: Math.max(d, META.minYear), end: Math.min(d + 9, META.maxYear) };
}

/* The decade still being played says where it stops, so a total from six
   seasons is not read as one from ten. */
function decadeLabel(d) {
  return d + 9 > META.maxYear ? `${d}s (through ${META.maxYear})` : `${d}s`;
}

/* Opens on the latest decade on record in full. The current one is still
   being played, and opening on a few seasons of it would rank partial totals
   against nothing. */
function fillDecades(chosen, from) {
  const all = decades(from);
  const now = all.includes(chosen) ? chosen
    : all.find((d) => d + 9 <= META.maxYear) ?? all[all.length - 1];
  $('#lead-decade').innerHTML = all.map((d) =>
    `<option value="${d}"${d === now ? ' selected' : ''}>${esc(decadeLabel(d))}</option>`).join('');
}

function initLeaders() {
  setWho('players');
  fillStats($('#lead-stat'), 'batting', 'HR');
  syncLeaderYears();
  initWho();
  initEras();
  fillLeagues();
  fillFranchises();
  // One pick is the whole question, so each runs at once, as an era does.
  $('#lead-league').addEventListener('change', runLeaders);
  $('#lead-franch').addEventListener('change', runLeaders);
  // A new category opens on its headline stat: home runs, wins, or for a
  // team's pitching ERA, its fielding percentage, its wins.
  $('#lead-cat').addEventListener('change', () => {
    const cat = $('#lead-cat').value;
    const first = leadWho !== 'players' ? (cat === 'batting' ? 'HR' : Object.keys(statsFor(leadWho, cat))[0])
      : (cat === 'pitching' ? 'W' : cat === 'fielding' ? Object.keys(META.fieldingStats)[0] : 'HR');
    fillStats($('#lead-stat'), cat, first);
    syncLeaderControls();
  });
  // Some fielding stats change what else can be asked.
  $('#lead-stat').addEventListener('change', syncLeaderControls);
  $('#lead-mode').addEventListener('change', () => {
    syncLeaderControls();
    runLeaders();
  });
  // One pick is the whole question, so it runs at once, as an era does.
  $('#lead-decade').addEventListener('change', runLeaders);
  $('#lead-go').addEventListener('click', runLeaders);
  // On a season tile's board the count is the only control and there is no
  // Go button, so a new count runs at once.
  $('#lead-limit').addEventListener('change', () => {
    if ($('#tab-leaders').classList.contains('fixed')) runLeaders();
  });
  syncLeaderControls();
  runLeaders();
}

/* The League menu: the two majors, the Negro Leagues together and then one
   by one (careers crossed them, so the group is the one most boards want),
   and the early majors. Names are Lahman's, from its readme; the two codes it
   does not name stay codes. NEG is LEAGUE_GROUPS in app.py. */
const LEAGUE_MENU = [
  ['', 'All leagues'], ['AL', 'American League'], ['NL', 'National League'],
  ['Negro Leagues', [
    ['NEG', 'All Negro Leagues'],
    ['NNL', 'Negro National League I (1920–1931)'],
    ['ECL', 'Eastern Colored League (1923–1928)'],
    ['ANL', 'American Negro League (1929)'],
    ['EWL', 'East-West League (1932)'],
    ['NSL', 'Negro Southern League (1932)'],
    ['NN2', 'Negro National League II (1933–1948)'],
    ['NAL', 'Negro American League (1937–1948)'],
    ['EAS', 'Eastern Independent Clubs'],
    ['IND', 'Independent Clubs'],
    ['WES', 'Western Independent Clubs'],
    ['NAC', 'NAC (1907–1908)'],
    ['INT', 'INT (1909)'],
  ]],
  ['Early major leagues', [
    ['NA', 'National Association (1871–1875)'],
    ['AA', 'American Association (1882–1891)'],
    ['UA', 'Union Association (1884)'],
    ['PL', 'Players League (1890)'],
    ['FL', 'Federal League (1914–1915)'],
  ]],
];
const LEAGUE_NAMES = Object.fromEntries(LEAGUE_MENU.flatMap((e) =>
  Array.isArray(e[1]) ? e[1] : [e]));

/* A league's full name, for a season's standings (1.6.1): the menu's names
   without their years; a code the menu doesn't name stays a code. Same as
   Baseball.leagueName in the app. */
function leagueName(code) {
  return (LEAGUE_NAMES[code] || code).replace(/ \(\d{4}(–\d{4})?\)$/, '');
}

/* The League menu offers the leagues that played in the span the controls
   describe (1.6.2): the 1980s have the AL and the NL, not the Federal League
   or the Negro leagues. A league already chosen that the new span lacks goes
   back to All leagues. `have` is a Set of codes, or null for every one. */
function fillLeagues(have) {
  const sel = $('#lead-league');
  const keep = sel.value;
  const negro = LEAGUE_MENU.find((e) => e[0] === 'Negro Leagues')[1];
  const anyNegro = !have || negro.some(([v]) => v !== 'NEG' && have.has(v));
  const offer = ([v]) => !have || v === '' || (v === 'NEG' ? anyNegro : have.has(v));
  const opt = ([v, label]) => `<option value="${v}">${esc(label)}</option>`;
  sel.innerHTML = LEAGUE_MENU.map((e) => {
    if (!Array.isArray(e[1])) return offer(e) ? opt(e) : '';
    const rows = e[1].filter(offer);
    return rows.length ? `<optgroup label="${esc(e[0])}">${rows.map(opt).join('')}</optgroup>` : '';
  }).join('');
  sel.value = keep;
  if (sel.value !== keep) sel.value = '';
}

/* The span the Leaders controls describe: one season, a decade, a pair of
   years, or an era running to today. */
function leaderSpan() {
  const mode = $('#lead-mode').value;
  let r;
  if (mode === 'year') r = { start: +$('#lead-year').value, end: +$('#lead-year').value };
  else if (mode === 'decade') r = decadeSpan(+$('#lead-decade').value);
  else if (mode === 'range' || (leadEra === 'custom' && mode !== 'career')) {
    r = { start: +$('#lead-start').value, end: +$('#lead-end').value };
  } else r = eraRange();
  return { start: Math.min(r.start, r.end), end: Math.max(r.start, r.end) };
}

/* Re-offer the League menu for the current span. A tile's board has its own
   league and no menu to keep in step. */
function syncLeagueMenu() {
  if (leadSaved || !META || !META.leaguesByYear) return;
  const { start, end } = leaderSpan();
  const have = new Set();
  for (const [y, lgs] of Object.entries(META.leaguesByYear)) {
    if (+y >= start && +y <= end) lgs.forEach((lg) => have.add(lg));
  }
  fillLeagues(have);
}

/* Every franchise, under its current name: the clubs playing today first. */
async function fillFranchises() {
  if (!FRANCHISES) FRANCHISES = (await api('franchises')).franchises;
  const sel = $('#lead-franch');
  const keep = sel.value;
  const opt = (f) => `<option value="${esc(f.franchID)}">${esc(f.name)}</option>`;
  const active = FRANCHISES.filter((f) => f.active === 'Y');
  const former = FRANCHISES.filter((f) => f.active !== 'Y');
  sel.innerHTML = '<option value="">All franchises</option>' +
    `<optgroup label="Active">${active.map(opt).join('')}</optgroup>` +
    `<optgroup label="Former">${former.map(opt).join('')}</optgroup>`;
  sel.value = keep;
}

/* A franchise page's "Franchise leaders": the Leaders tab, with the club
   chosen and every other setting as the reader left it. */
async function openClubLeaders(fid) {
  closeFixedLeaders();
  await fillFranchises();
  if (!FRANCHISES.some((f) => f.franchID === fid)) return;
  $('#lead-franch').value = fid;
  runLeaders();
}

/* The query string and the heading suffix for the League and Franchise
   menus. A tile's board has its own league and no franchise. */
function leaderFilters() {
  if (leadSaved) return { qs: leadLeague ? '&lg=' + leadLeague : '', label: '', on: false };
  if (leadCareerOnly()) return { qs: '', label: '', on: false };
  const lg = $('#lead-league').value, fr = $('#lead-franch').value;
  const club = fr && FRANCHISES ? (FRANCHISES.find((f) => f.franchID === fr) || {}).name : '';
  const names = [club, lg ? LEAGUE_NAMES[lg] : ''].filter(Boolean);
  return {
    qs: (lg ? '&lg=' + encodeURIComponent(lg) : '') + (fr ? '&franch=' + encodeURIComponent(fr) : ''),
    label: names.length ? ' — ' + names.join(', ') : '',
    on: !!(lg || fr), club: !!fr,
  };
}

/* Show only the year pickers the current span needs. */
let lastLeaderMode = null;

function syncLeaderControls() {
  const catching = !leadSaved && leadCatching();
  const careerOnly = !leadSaved && leadCareerOnly();
  syncLeaderYears();
  const noHistory = leadWho === 'managers' || leadWhen() !== 'regular';
  for (const o of $('#lead-mode').options) {
    o.hidden = o.disabled = (careerOnly && o.value !== 'career')
      || (noHistory && o.value === 'history');
  }
  if (careerOnly) {
    $('#lead-mode').value = 'career';
    setEra('all');
  }
  // The league and club of a whole career are every one he played for.
  for (const id of ['#lead-league', '#lead-franch']) {
    $(id).closest('label').style.display = careerOnly ? 'none' : '';
  }
  $('#lead-era').querySelector('[data-era="all"]').textContent =
    catching ? `Since ${META.catchingFrom}` : 'All time';
  $('#lead-era').querySelector('[data-era="modern"]').style.display = catching ? 'none' : '';
  if (catching && leadEra === 'modern') setEra('all');
  const mode = $('#lead-mode').value;
  // Season picks an era; Decade and Custom Range pick a decade or a year
  // pair, and Season falls back to the same pickers when its era says so.
  const byEra = mode === 'season' || mode === 'history' || mode === 'career';
  // Career takes a cutoff but not a decade or a custom pair. Its eras are
  // open-ended spans running to today, there to stop the 1890s swamping the
  // counting stats — not a way to ask about one decade. Those questions are
  // Decade and Custom Range, and offering them on Career too would be two
  // doors into the same room.
  const takesCustom = mode !== 'career';
  if (!takesCustom && (leadEra === 'custom' || leadEra === 'decade')) setEra('all');
  const oneDecade = mode === 'decade' || (byEra && takesCustom && leadEra === 'decade');
  const pair = mode === 'range' || (byEra && takesCustom && leadEra === 'custom');
  $('#lead-span-detail').style.display = '';
  $('#lead-year-wrap').style.display = mode === 'year' ? '' : 'none';
  $('#lead-era-wrap').style.display = byEra && !careerOnly ? '' : 'none';
  for (const id of ['decade', 'custom']) {
    const b = $('#lead-era').querySelector(`[data-era="${id}"]`);
    if (b) b.style.display = takesCustom ? '' : 'none';
  }
  // Year by Year shows one leader per league-season, so a count has no
  // meaning; nor does one season's teams, which are listed in full (1.4.1)
  $('#lead-limit-wrap').style.display =
    mode === 'history' || (mode === 'year' && leadWho === 'teams') ? 'none' : '';
  $('#lead-decade-wrap').style.display = oneDecade ? '' : 'none';
  $('#lead-start-wrap').style.display = pair ? '' : 'none';
  $('#lead-end-wrap').style.display = pair ? '' : 'none';
  if (byEra && leadEra === 'custom' && lastLeaderMode !== mode) {
    $('#lead-start').value = leadFrom();
    $('#lead-end').value = META.maxYear;
  }
  lastLeaderMode = mode;
}

async function runLeaders() {
  syncLeagueMenu();
  const mode = $('#lead-mode').value;
  const cat = $('#lead-cat').value;
  const stat = $('#lead-stat').value;
  const limit = $('#lead-limit').value;
  const el = $('#lead-results');
  const note = $('#lead-note');
  const teams = leadWho === 'teams';
  const managers = leadWho === 'managers';
  const when = leadWhen();
  const post = when !== 'regular';
  const ws = when === 'ws';
  const label = statLabel(leadWho, cat, stat);
  const isRate = managers ? stat === 'WPCT'
    : teams ? META.teamRateStats.includes(stat) : META.rateStats.includes(stat);
  const T = teams ? 'Team ' : managers ? 'Manager ' : '';

  let path, heading, qualNote;
  if (mode === 'year') {
    const year = $('#lead-year').value;
    const lg = leadSaved ? leadLeague : '';
    // One season's teams fit on one board: never more than 38 took the field
    // in a year (1932, the Negro leagues included), so all of them are listed.
    path = `leaders?year=${year}&stat=${stat}&cat=${cat}&limit=${teams ? 50 : limit}`;
    heading = `${year} ${lg ? lg + ' ' : ''}${T}${label} Leaders`;
    qualNote = 'Rate stats require qualifying playing time (≈3.1 plate appearances or 1 inning pitched per team game).';
  } else if (mode === 'season') {
    let start, end, suffix;
    if (leadEra === 'custom') {
      start = $('#lead-start').value; end = $('#lead-end').value;
      if (+end < +start) {
        note.innerHTML = `<span class="warn">⚠ The ending year (${esc(end)}) is before the starting year (${esc(start)}) — please swap them.</span>`;
        el.innerHTML = '';
        return;
      }
      suffix = `, ${start}–${end}`;
    } else {
      const r = eraRange();
      start = r.start; end = r.end;
      suffix = leadEra === 'all' ? ''
        : leadEra === 'decade' ? `, ${decadeLabel(+$('#lead-decade').value)}`
        : ` (${LEAD_ERAS.find((x) => x.id === leadEra).label})`;
    }
    path = `best_seasons?start=${start}&end=${end}&stat=${stat}&cat=${cat}&limit=${limit}`;
    heading = `Best ${T}Seasons: ${label}${suffix}`;
    qualNote = 'Rate stats require qualifying playing time in that season (≈3.1 plate appearances or 1 inning pitched per game the player\'s league played).';
  } else if (mode === 'history') {
    const r = leadEra === 'custom'
      ? { start: +$('#lead-start').value, end: +$('#lead-end').value }
      : eraRange();
    if (r.end < r.start) {
      note.innerHTML = `<span class="warn">⚠ The ending year (${r.end}) is before the starting year (${r.start}) — please swap them.</span>`;
      el.innerHTML = '';
      return;
    }
    path = `history?start=${r.start}&end=${r.end}&stat=${stat}&cat=${cat}`;
    heading = `Year by Year: ${T}${label}`;
    qualNote = 'Rate stats require qualifying playing time in that season (≈3.1 plate appearances or 1 inning pitched per game the league scheduled).';
  } else if (mode === 'decade') {
    const d = +$('#lead-decade').value;
    const s = decadeSpan(d);
    path = `leaders_range?start=${s.start}&end=${s.end}&stat=${stat}&cat=${cat}&limit=${limit}`;
    heading = teams ? `${label} by Franchise, ${decadeLabel(d)}` : `${label} Leaders, ${decadeLabel(d)}`;
    qualNote = 'Rate stats require minimum playing time over the span (400 plate appearances or 130 innings pitched per year, capped at 3,000 PA / 1,000 IP).';
  } else if (mode === 'range') {
    const start = $('#lead-start').value, end = $('#lead-end').value;
    if (+end < +start) {
      note.innerHTML = `<span class="warn">⚠ The ending year (${esc(end)}) is before the starting year (${esc(start)}) — please swap them.</span>`;
      el.innerHTML = '';
      return;
    }
    path = `leaders_range?start=${start}&end=${end}&stat=${stat}&cat=${cat}&limit=${limit}`;
    heading = teams ? `${label} by Franchise, ${start}–${end}` : `${label} Leaders, ${start}–${end}`;
    qualNote = 'Rate stats require minimum playing time over the span (400 plate appearances or 130 innings pitched per year, capped at 3,000 PA / 1,000 IP).';
  } else {
    // A cutoff, so the counting stats are not decided by whoever played most
    // in the 1890s. The span always runs to today; only where it starts moves.
    const r = eraRange();
    const suffix = leadEra === 'all' ? ''
      : ` (${LEAD_ERAS.find((x) => x.id === leadEra).label})`;
    path = `leaders_range?start=${r.start}&end=${r.end}&stat=${stat}&cat=${cat}&limit=${limit}`;
    heading = teams ? `${label} by Franchise${leadEra === 'all' ? ', All Seasons' : suffix}` : `Career ${label} Leaders${suffix}`;
    qualNote = leadEra === 'all'
      ? 'Rate stats require a full career of playing time (3,000 plate appearances or 1,000 innings pitched).'
      : 'Rate stats require minimum playing time over the span (400 plate appearances or 130 innings pitched per year, capped at 3,000 PA / 1,000 IP).';
  }

  const spanTotal = ['decade', 'range', 'career'].includes(mode);
  if (post) {
    // The same questions over Octobers (1.5), every round or the World
    // Series alone. The bars are in app.py; a postseason has no schedule,
    // so a single one is measured against the games his club played.
    const P = ws ? 'World Series' : 'Postseason';
    path += ws ? '&post=ws' : '&post=1';
    heading = mode === 'year' ? `${$('#lead-year').value} ${P} ${T}${label} Leaders`
      : mode === 'season' ? heading.replace(/Best (Team )?Seasons/,
        (m, t) => `Best ${t || ''}${ws ? 'World Series' : 'Postseasons'}`)
      : mode === 'career' && !teams ? heading.replace('Career ', `Career ${P} `)
      : P + ' ' + heading;
    qualNote = ws
      ? (!spanTotal
        ? 'Rate stats require qualifying playing time in that World Series (≈3.1 plate appearances or 1 inning pitched per game of the Series, counting at least four games).'
        : mode === 'career' && leadEra === 'all'
          ? 'Rate stats require 50 World Series plate appearances or 25 World Series innings pitched.'
          : 'Rate stats require minimum World Series playing time over the span (10 plate appearances or 5 innings pitched per year, capped at 50 PA / 25 IP).')
      : !spanTotal
        ? 'Rate stats require qualifying playing time that postseason (≈3.1 plate appearances or 1 inning pitched per game his club played, counting at least five games).'
        : mode === 'career' && leadEra === 'all'
          ? 'Rate stats require 100 postseason plate appearances or 40 postseason innings pitched.'
          : 'Rate stats require minimum postseason playing time over the span (25 plate appearances or 10 innings pitched per year, capped at 100 PA / 40 IP).';
  }
  if (teams) {
    path += '&who=teams';
    const G = ws ? 'World Series games' : 'postseason games';
    qualNote = post
      ? (spanTotal
        ? `Rates count a franchise with at least ${ws ? 10 : 20} ${G} in the span.`
        : `Rates count a club only in ${ws ? 'a World Series' : 'a postseason'} of at least four games.`)
      : spanTotal
        ? 'Rates count a franchise with at least 40 games decided (wins plus losses) in the span.'
        : 'Rates count a team only in a season of at least 40 games decided (wins plus losses), the floor the player boards use for short league seasons.';
  }
  if (managers) {
    // Manager boards (1.5): the bars are in app.py. "Career Wins" alone
    // reads as a pitcher's.
    path += '&who=managers';
    if (mode === 'career') heading = heading.replace('Career ', 'Career Manager ');
    else if (spanTotal) heading = 'Manager ' + heading;
    const r = mode === 'year' ? null : mode === 'decade' ? decadeSpan(+$('#lead-decade').value)
      : mode === 'range' || leadEra === 'custom' ? { start: +$('#lead-start').value, end: +$('#lead-end').value }
      : eraRange();
    const whole = r && r.start <= META.minYear && r.end >= META.maxYear;
    qualNote = !spanTotal
      ? 'Winning percentage counts a season of at least 40 decisions (wins plus losses), and at least half his club\'s.'
      : whole
        ? 'Winning percentage requires 1,000 decisions (wins plus losses).'
        : 'Winning percentage requires 100 decisions (wins plus losses) per year of the span, capped at 1,000.';
  }
  const catching = !teams && !managers && cat === 'fielding' && META.catchingStats.includes(stat);
  const careerOnly = leadCareerOnly();
  const wholeSpan = leadEra === 'all' && ['season', 'history', 'career'].includes(mode);
  if (catching) {
    if (wholeSpan) heading += `, Since ${META.catchingFrom}`;
    qualNote = !spanTotal
      ? 'The percentage counts a catcher with 100 games caught in a 162-game season, fewer in a shorter one.'
      : wholeSpan ? 'The percentage requires 500 games caught.'
        : 'The percentage requires 100 games caught per year of the span, capped at 500.';
  }
  const filt = leaderFilters();
  path += filt.qs;
  heading += filt.label;
  const notes = isRate ? [qualNote] : [];
  if (catching && wholeSpan) {
    notes.push(`Many seasons before ${META.catchingFrom} lack counts of stolen bases against catchers, so this board starts there.`
      + (mode === 'career' ? ' A career that began earlier counts from then.' : ''));
  }
  if (careerOnly) notes.push('Whole careers only: this position has no board by season, league or franchise.');
  note.innerHTML = notes.join(' ');
  // Lahman's team records have no putouts or assists, so fielding
  // percentage can't be totaled over a span.
  if (teams && spanTotal && META.teamSeasonOnly.includes(stat)) {
    note.innerHTML = '';
    el.innerHTML = `<h2>${esc(heading)}</h2><p class="note">${esc(label)} is ranked season by season only: Lahman's team records have no putouts or assists to total over a span. Try Season, Single Year or Year by Year.</p>`;
    return;
  }
  // A season holds one pennant at most, so these count over a span only.
  if (managers && !spanTotal && META.managerSpanOnly.includes(stat)) {
    note.innerHTML = '';
    el.innerHTML = `<h2>${esc(heading)}</h2><p class="note">${esc(label)} are counted over a span only: one season holds one at most. Try Career, Decade or Custom Range.</p>`;
    return;
  }
  el.innerHTML = '<p class="loading">Crunching…</p>';
  const mine = claim(el);
  const d = await api(path);
  if (!mine()) return;

  // "Games as Pinch Hitter" over a column of three figures pushed the figures
  // off the side of a phone. The heading above has the full name.
  const column = teams || managers || cat !== 'fielding' ? label
    : !META.catchingStats.includes(stat) ? 'Games' : stat === 'CSPCT' ? 'CS%' : stat;
  let html = `<h2>${esc(heading)}</h2>`;
  if (teams) {
    el.innerHTML = html + teamBoard(mode, d, label, stat, filt);
    return;
  }
  // Narrowed to a club or a league, a span may have no seasons at all (the
  // Yankees in the NL), which is a different answer from nobody qualifying.
  const nothing = filt.on
    ? `Nothing on record for this ${filt.club ? 'club' : 'league'}${filt.club && $('#lead-league').value ? ' in this league' : ''} in this span.`
    : null;
  if (d.fewQualifiers) {
    el.innerHTML = html + (managers
      ? `<p class="note">Too few managers ${filt.club ? 'with this club' : 'in this league'} for winning percentage: fewer than 10 reach the minimum decisions. The other stats, and Best Seasons, still rank every manager.</p>`
      : `<p class="note">Too few careers ${filt.club ? 'with this club' : 'in this league'} for rate leaders: fewer than 10 players reach the minimum playing time. Counting stats${post ? (ws ? ' and Best World Series' : ' and Best Postseasons') : ', Best Seasons and Year by Year'} still rank every player.</p>`);
    return;
  }
  if (mode === 'history') {
    if (!d.rows.length) {
      el.innerHTML = html + `<p class="note">${nothing || 'No qualifying players in this span.'}</p>`;
      return;
    }
    // The holder is the link and nothing else is, as on every other board.
    // The year and the club place the title; a row offering three different
    // destinations invites a mis-tap on the one a reader did not want.
    html += table(['Year', 'Lg', 'Leader', 'Team', column],
      d.rows.map((r) => ({ cells: [
        r.yearID,
        esc(r.lgID),
        r.tied > 2 ? `<span class="tile-tied">${r.tied} tied</span>`
          : r.leaders.map((l) => playerLink(l.playerID, l.name)).join(' / '),
        r.tied === 1 ? esc(teamCode(r.yearID, r.leaders[0].teamID || '')) : '',
        `<strong>${fmtStat(stat, r.value)}</strong>`] })),
      { txtCols: [0, 1, 2, 3] });
    el.innerHTML = html + `<p class="note">${d.rows.length} league-seasons,
      ${d.start}–${d.end}.</p>`;
    return;
  }
  if (!d.leaders.length) {
    // rate stats in a thin season can leave nobody over the qualifier
    el.innerHTML = html + `<p class="note">${isRate || !nothing ? `No qualifying ${managers ? 'managers' : 'players'}${isRate
      ? (managers ? ' — nobody reached the minimum decisions.' : ' — nobody reached the minimum playing time.') : '.'}` : nothing}</p>`;
    return;
  }
  if (mode === 'season') {
    // one row per player-season, so the year carries the meaning here
    html += table(['#', managers ? 'Manager' : 'Player', 'Year', 'Team', column],
      d.leaders.map((r, i) => ({ cells: [
        `<span class="rank-num">${i + 1}</span>`,
        playerLink(r.playerID, r.name),
        // That year's board, for a regular season; a postseason's year
        // opens its season page, where the bracket is, as a manager's does.
        post || managers ? yearCell(r.yearID)
          : `<a class="team-link" href="#leaders/${r.yearID}/${cat}/${esc(stat)}">${r.yearID}</a>`,
        r.nteams > 1 ? `${r.nteams} teams` : teamCell(r.teamID, r.yearID),
        `<strong>${fmtStat(stat, r.value)}</strong>`] })),
      { txtCols: [1, 2, 3] });
  } else if (mode === 'year') {
    html += table(['#', managers ? 'Manager' : 'Player', 'Team', column],
      d.leaders.map((r, i) => ({ cells: [
        `<span class="rank-num">${i + 1}</span>`,
        playerLink(r.playerID, r.name),
        r.nteams > 1 ? `${r.nteams} teams` : teamCell(r.teamID, r.yearID),
        `<strong>${fmtStat(stat, r.value)}</strong>`] })),
      { txtCols: [1, 2] });
  } else {
    // A career reaching the latest season in the data is still going. Not
    // said of a postseason career: a club missing October ends nothing.
    // Nor of a manager's: a year out of the dugout ends nothing either.
    // A career-only fielding board has no count of seasons: its years are
    // the whole career's, and would read as seasons at the position.
    const active = post || managers ? 0 : d.leaders.filter((r) => r.lastYear === META.maxYear).length;
    html += table(['#', managers ? 'Manager' : 'Player', ...(careerOnly ? ['Career'] : ['Seasons', 'Span']), column],
      d.leaders.map((r, i) => ({ cells: [
        `<span class="rank-num">${i + 1}</span>`,
        playerLink(r.playerID, r.name) +
          (!post && !managers && r.lastYear === META.maxYear ? ' <span class="badge active">active</span>' : ''),
        ...(careerOnly ? [] : [fmtInt(r.nyears)]),
        r.firstYear === r.lastYear ? `${r.firstYear}` : `${r.firstYear}–${r.lastYear}`,
        `<strong>${fmtStat(stat, r.value)}</strong>`] })),
      { txtCols: careerOnly ? [1, 2] : [1, 3] });
    if (active) {
      html += `<p class="note">${active} active player${active > 1 ? 's' : ''}
        — still playing as of the ${META.maxYear} season.</p>`;
    }
  }
  el.innerHTML = html;
}

/* A team board (1.4). A season row is the club that year, opening its season
   page; a span row is the franchise under its current name, opening its
   history, with how many seasons it played in the span. */
function teamSeasonLink(yearID, teamID, name, withYear) {
  return `<a class="team-link" href="#team/${yearID}/${esc(teamID)}">${withYear ? yearID + ' ' : ''}${esc(name)}</a>`;
}

function teamBoard(mode, d, label, stat, filt) {
  const nothing = filt.on
    ? `Nothing on record for this ${filt.club ? 'club' : 'league'}${filt.club && $('#lead-league').value ? ' in this league' : ''} in this span.`
    : `No teams on record for this span.`;
  if (mode === 'history') {
    if (!d.rows.length) return `<p class="note">${nothing}</p>`;
    return table(['Year', 'Lg', 'Team', label],
      d.rows.map((r) => ({ cells: [
        r.yearID,
        esc(r.lgID),
        r.tied > 2 ? `<span class="tile-tied">${r.tied} tied</span>`
          : r.leaders.map((t) => teamSeasonLink(r.yearID, t.teamID, t.name, false)).join(' / '),
        `<strong>${fmtStat(stat, r.value)}</strong>`] })),
      { txtCols: [0, 1, 2] }) + `<p class="note">${d.rows.length} league-seasons, ${d.start}–${d.end}.</p>`;
  }
  if (!d.leaders.length) return `<p class="note">${nothing}</p>`;
  if (mode === 'season' || mode === 'year') {
    return table(['#', 'Team', 'Lg', label],
      d.leaders.map((r, i) => ({ cells: [
        `<span class="rank-num">${i + 1}</span>`,
        teamSeasonLink(r.yearID, r.teamID, r.name, mode === 'season'),
        esc(r.lgID),
        `<strong>${fmtStat(stat, r.value)}</strong>`] })),
      { txtCols: [1, 2] });
  }
  let html = table(['#', 'Franchise', 'Seasons', 'Span', label],
    d.leaders.map((r, i) => ({ cells: [
      `<span class="rank-num">${i + 1}</span>`,
      `<a class="team-link" href="#franchise/${esc(r.franchID)}">${esc(r.name)}</a>`,
      fmtInt(r.nyears),
      r.firstYear === r.lastYear ? `${r.firstYear}` : `${r.firstYear}–${r.lastYear}`,
      `<strong>${fmtStat(stat, r.value)}</strong>`] })),
    { txtCols: [1, 3] });
  if (d.unrecorded) {
    html += `<p class="note">${d.unrecorded} franchise${d.unrecorded > 1 ? 's are' : ' is'} left out:
      Lahman doesn't have this figure for every one of ${d.unrecorded > 1 ? 'their' : 'its'} seasons in this span, so a total would run short.</p>`;
  }
  return html;
}

/* ---------------------------------------------------------- about tab */
/* Reachable from the footer rather than the nav, so browsing keeps the four
   tabs. The attribution here is a licence requirement, not decoration:
   CC BY-SA asks for credit and for changes to be stated. */
/* ---------------------------------------------------------- favorites tab */

/* Three lists, because a player, a franchise and a single season are read for
   different reasons, and each row goes back to where its star was pressed. */
function showFavorites() {
  const list = favRead();
  const rows = (kind, href) => list.filter((f) => f.kind === kind).map((f) => ({
    cells: [
      kind === 'player' ? playerLink(f.id, f.label)
        : `<a class="team-link" href="${esc(href(f))}">${esc(f.label)}</a>`,
      esc(f.sub || ''),
      `<button class="fav on" data-fav="${esc(f.kind)}" data-id="${esc(f.id)}"
         data-label="${esc(f.label)}" data-sub="${esc(f.sub || '')}"
         aria-pressed="true" title="Remove from favorites">★</button>`,
    ],
  }));

  const players = rows('player', null);
  const franchises = rows('franchise', (f) => `#franchise/${f.id}`);
  // The id is "year/teamID", which is already the shape of the route.
  const teams = rows('team', (f) => `#team/${f.id}`);

  /* The second column is the span the star was stored with, which reads
     differently per kind: a career, a franchise's life, a single season. */
  const section = (title, head, span, rs) => (rs.length
    ? `<h3>${title}</h3>` + table([head, span, ''], rs, { txtCols: [0, 1, 2] })
    : '');

  $('#fav-list').innerHTML = `
    <h2>Favorites</h2>
    <p class="note">Kept in this browser and nowhere else. There is no account
      and no server behind this app — it runs on your device — so a list made
      here is not the list on another machine, and clearing your browser data
      clears it.</p>
    ${list.length ? '' : `<p class="note">Nothing yet. The ☆ on a player, a
      franchise or a team's season puts it here.</p>`}
    ${section('People', 'Name', 'Seasons', players)}
    ${section('Franchises', 'Franchise', 'Years', franchises)}
    ${section('Team seasons', 'Team', 'Season', teams)}`;
}

function showAbout() {
  const el = $('#about-version');
  if (el && !el.textContent) {
    el.textContent = `${APP_NAME} ${APP_VERSION} · build ${APP_BUILD} · `
      + `seasons ${META.minYear}–${META.maxYear}`;
  }
}

/* ---------------------------------------------------------- boot */
async function boot() {
  META = await api('meta');
  initPlayers();
  initTeams();
  initFranchises();
  initLeaders();
  /* Delegated from the document: every view rewrites the container its star
     sits in, and a listener bound to the button would go with it. The
     favorites tab redraws instead of toggling in place, since removing a row
     from the list you are looking at should take the row away. */
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-fav]');
    if (!b) return;
    const on = favToggle(b.dataset.fav, b.dataset.id, b.dataset.label, b.dataset.sub);
    if (location.hash.slice(1).split('/')[0] === 'favorites') { showFavorites(); return; }
    b.classList.toggle('on', on);
    b.textContent = on ? '★' : '☆';
    b.setAttribute('aria-pressed', String(on));
    b.title = on ? 'Remove from favorites' : 'Keep this in favorites, in this browser';
  });
  initPlaces();
  window.addEventListener('hashchange', route);
  route();
}
boot();
