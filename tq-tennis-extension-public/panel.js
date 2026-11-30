'use strict';
/* TQ 网球选手查询 — 数据源: tq.tournamentsoftware.com (Tennis Québec)
   搜索: /find/player/DoSearch?Query=<姓名或会员号>
   档案: /player-profile/<GUID> (+ /tournaments, /tournaments/<年>/TournamentsForYear, /ranking)
   交手: /head-2-head?OrganizationCode=...&T1P1MemberID=<号>&T2P1MemberID=<号> */
const BASE = 'https://tq.tournamentsoftware.com';
const ORG = 'DE68C458-FF0C-4BD0-B058-AB3E54F4D450';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');
function setStatus(t) { statusEl.textContent = t || ''; }

async function fetchText(url, ajax) {
  const opts = {};
  if (ajax) opts.headers = { 'X-Requested-With': 'XMLHttpRequest' };
  let lastErr = null;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(url, opts);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
// 并发上限 5 + 失败重试一次（全并发抓取会被网站丢请求，chess 项目的教训）
const limit = (() => {
  let active = 0; const queue = [];
  const pump = () => {
    while (active < 5 && queue.length) {
      active++;
      const job = queue.shift();
      job.fn().then(
        (v) => { active--; job.res(v); pump(); },
        (e) => { active--; job.rej(e); pump(); }
      );
    }
  };
  return (fn) => new Promise((res, rej) => { queue.push({ fn, res, rej }); pump(); });
})();

function parseHTML(html) { return new DOMParser().parseFromString(html, 'text/html'); }
function txt(el) { return el ? el.textContent.replace(/\s+/g, ' ').trim() : ''; }
function normName(s) {
  return (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/* ---------------- 搜索 ---------------- */
function parseSearch(html) {
  const doc = parseHTML(html);
  const out = []; const seen = new Set();
  doc.querySelectorAll('.media').forEach((media) => {
    const a = media.querySelector('a[href^="/player-profile/"]');
    if (!a) return;
    const guid = (a.getAttribute('href') || '').split('/').filter(Boolean).pop();
    if (!guid || seen.has(guid)) return;
    seen.add(guid);
    out.push({
      guid,
      name: txt(media.querySelector('.media__title .nav-link__value')),
      memberId: (txt(media.querySelector('.media__title-aside')) || '').replace(/[^\d]/g, ''),
      club: txt(media.querySelector('.media__subheading .nav-link__value')),
    });
  });
  return out;
}

/* ---------------- 档案 ---------------- */
function parseWL(text) {
  const m = (text || '').match(/(\d+)\s*\/\s*(\d+)\s*\((\d+)\)/);
  return m ? { w: +m[1], l: +m[2], total: +m[3] } : null;
}
function statsFromModule(mod) {
  const out = {};
  if (!mod) return out;
  mod.querySelectorAll('.list__item').forEach((item) => {
    const label = txt(item.querySelector('.list__label'));
    const val = parseWL(txt(item.querySelector('.list__value-start')));
    if (label && val) out[label] = val;
  });
  return out;
}
function parseProfile(html) {
  const doc = parseHTML(html);
  const p = {};
  p.name = txt(doc.querySelector('.page-head .media__title--large .nav-link__value'))
        || txt(doc.querySelector('.hgroup__heading'));
  p.memberId = (txt(doc.querySelector('.page-head .media__title-aside')) || '').replace(/[^\d]/g, '');
  p.club = txt(doc.querySelector('#mediaContentSubinfo .media__subheading a .nav-link__value'))
        || txt(doc.querySelector('#mediaContentSubinfo .media__subheading .nav-link__value'));
  const validEl = doc.querySelector('[title^="Valid until"]');
  p.validUntil = validEl ? validEl.getAttribute('title').replace('Valid until ', '') : '';
  p.singles = statsFromModule(doc.getElementById('tabStatsSingles'));
  p.doubles = statsFromModule(doc.getElementById('tabStatsDoubles'));
  p.total = statsFromModule(doc.getElementById('tabStatsTotal'));
  if (!Object.keys(p.singles).length) p.singles = p.total;
  // 近况（Historique 行的 W/L 标签，网站顺序）
  p.form = [];
  const totalMod = doc.getElementById('tabStatsTotal');
  if (totalMod) {
    totalMod.querySelectorAll('.list__item').forEach((item) => {
      if (txt(item.querySelector('.list__label')) === 'Historique') {
        item.querySelectorAll('.match__status').forEach((s) => {
          p.form.push({ res: txt(s), date: s.getAttribute('title') || '' });
        });
      }
    });
  }
  // 冠军/决赛记录
  p.titles = [];
  doc.querySelectorAll('.module').forEach((mod) => {
    const h = mod.querySelector('h3');
    if (!h || !/Titres\/Finales/.test(h.textContent)) return;
    let year = '';
    mod.querySelectorAll('dl .list__item').forEach((item) => {
      const dt = item.querySelector('dt');
      if (dt) { year = txt(dt); return; }
      const links = item.querySelectorAll('a .nav-link__value');
      if (links.length) p.titles.push({ year, tournament: txt(links[0]), event: links.length > 1 ? txt(links[1]) : '' });
    });
  });
  return p;
}

/* ---------------- 全国排名 ---------------- */
function parseRanking(html) {
  const doc = parseHTML(html);
  const out = { week: '', rows: [] };
  const bodyText = doc.body ? doc.body.textContent : '';
  const wm = bodyText.match(/Canada National Ranking[\s\S]{0,120}?(\d{1,2})-(\d{4})/);
  if (wm) out.week = wm[1] + '-' + wm[2];
  doc.querySelectorAll('tr').forEach((tr) => {
    const cells = Array.from(tr.querySelectorAll('th, td')).map((td) => txt(td));
    if (cells.length >= 3 && /Under \d+/i.test(cells[0]) && /^\d+$/.test(cells[1])) {
      out.rows.push({
        category: cells[0],
        rank: parseInt(cells[1], 10),
        points: parseFloat(cells[2].replace(/\s/g, '').replace(',', '.')),
      });
    }
  });
  return out;
}

/* ---------------- 比赛列表 ---------------- */
function parseMatch(li, ownerName, ownerMemberId) {
  const m = { round: '', rows: [], sets: [], date: '', venue: '', note: '' };
  m.round = txt(li.querySelector('.match__header-title-item .nav-link__value'));
  li.querySelectorAll('.match__row').forEach((row) => {
    const names = Array.from(row.querySelectorAll('a .nav-link__value')).map((e) => txt(e)).filter(Boolean);
    const tag = txt(row.querySelector('.match__status'));
    m.rows.push({ names, won: row.classList.contains('has-won'), tag });
  });
  li.querySelectorAll('.match__result ul.points').forEach((ul) => {
    const cells = Array.from(ul.querySelectorAll('li.points__cell')).map((c) => {
      const mm = txt(c).match(/\d+/);
      return mm ? parseInt(mm[0], 10) : null;
    });
    if (cells.length >= 2 && cells[0] !== null && cells[1] !== null) m.sets.push(cells);
  });
  const foot = Array.from(li.querySelectorAll('.match__footer-list-item .nav-link__value')).map((e) => txt(e));
  const dm = (foot[0] || '').match(/\d{4}-\d{2}-\d{2}/);
  m.date = dm ? dm[0] : '';
  m.venue = foot[1] || '';
  const h2h = li.querySelector('a.match__btn-h2h');
  if (h2h) {
    const href = h2h.getAttribute('href') || '';
    const t1 = (href.match(/T1P1MemberID=(\d+)/) || [])[1];
    const t2 = (href.match(/T2P1MemberID=(\d+)/) || [])[1];
    m.oppMemberId = t1 === ownerMemberId ? t2 : (t2 === ownerMemberId ? t1 : (t1 || t2 || ''));
  }
  // 归属与结果（以 has-won 为准）
  const on = normName(ownerName);
  m.ownerRow = m.rows.findIndex((r) => r.names.some((n) => normName(n) === on));
  // 无比分的场次 = 弃权/轮空，网站官方胜负统计不计入（已与官方数核对一致）
  m.played = m.sets.length > 0;
  if (m.ownerRow >= 0) {
    m.result = m.rows[m.ownerRow].won ? 'W' : (m.rows.some((r) => r.won) ? 'L' : 'N');
    m.oppNames = m.rows[m.ownerRow === 0 ? 1 : 0] ? m.rows[m.ownerRow === 0 ? 1 : 0].names : [];
    const tag = m.rows[m.ownerRow].tag;
    if (tag && tag !== 'W' && tag !== 'V') m.note = tag;
    if (!m.played && m.result === 'W') m.note = (m.note ? m.note + ' · ' : '') + '对方弃权';
    if (!m.played && m.result === 'L') m.note = (m.note ? m.note + ' · ' : '') + '弃权';
  } else {
    m.result = 'N'; m.oppNames = [];
  }
  // 比分换成选手视角（选手在第二行时交换每盘）
  m.scoreOwner = m.sets.map((s) => (m.ownerRow === 1 ? [s[1], s[0]] : s));
  return m;
}
function parseTournamentCards(html, ownerName, ownerMemberId, yearGroup) {
  const doc = parseHTML(html);
  const cards = [];
  doc.querySelectorAll('.module--card').forEach((card) => {
    const titleA = card.querySelector('h4.media__title a');
    if (!titleA) return;
    const t = {
      id: (titleA.getAttribute('href') || '').match(/id=([0-9A-Fa-f-]+)/) ? RegExp.$1 : '',
      title: txt(titleA.querySelector('.nav-link__value')) || txt(titleA),
      venue: '', start: '', end: '', tags: [], yearGroup, matches: [],
    };
    const subs = card.querySelectorAll('.media__subheading .nav-link__value');
    if (subs.length) t.venue = txt(subs[0]);
    const times = card.querySelectorAll('time[datetime]');
    if (times.length) {
      t.start = (times[0].getAttribute('datetime') || '').slice(0, 10);
      t.end = (times[times.length - 1].getAttribute('datetime') || '').slice(0, 10);
    }
    t.tags = Array.from(card.querySelectorAll('.list--inline .tag')).map((e) => txt(e)).filter(Boolean);
    let event = '', draw = '';
    card.querySelectorAll('h4.module-divider, h5.module-divider, li.match-group__item').forEach((el) => {
      if (el.tagName === 'H4') { event = txt(el).replace(/^Évènement\s*:\s*/i, ''); draw = ''; }
      else if (el.tagName === 'H5') { draw = txt(el); }
      else {
        const m = parseMatch(el, ownerName, ownerMemberId);
        if (!m.rows.length) return; // 空占位（轮空槽位），无对手无比分，跳过
        m.event = event; m.draw = draw; m.tournament = t.title;
        t.matches.push(m);
      }
    });
    if (t.matches.length) cards.push(t);
  });
  return cards;
}
function yearTabsOf(html) {
  const doc = parseHTML(html);
  const years = new Set();
  doc.querySelectorAll('[data-tabid]').forEach((e) => {
    const y = e.getAttribute('data-tabid');
    if (/^\d{4}$/.test(y)) years.add(y);
  });
  return Array.from(years).sort().reverse();
}

/* ---------------- 交手记录 ---------------- */
function parseH2H(html, ownerName, ownerMemberId) {
  const out = { scoreText: '', meetings: [] };
  const doc = parseHTML(html);
  const scoreEl = doc.querySelector('.comparison-average__value--sub');
  if (scoreEl) out.scoreText = txt(scoreEl);
  if (!out.scoreText) {
    doc.querySelectorAll('.module').forEach((mod) => {
      if (!/Toutes les rencontres/.test(mod.textContent || '')) return;
      const m = (mod.textContent || '').match(/(\d+)\s*-\s*(\d+)/);
      if (m && !out.scoreText) out.scoreText = m[1] + ' - ' + m[2];
    });
  }
  // 交手页的比赛不是赛事卡片结构: div.match 直挂在 #tab_matchescontent 下，
  // 表头三段依次是 赛事名 / 组别-签表 / 轮次
  const scope = doc.getElementById('tab_matchescontent') || doc;
  scope.querySelectorAll('div.match').forEach((el) => {
    const m = parseMatch(el, ownerName, ownerMemberId);
    if (!m.rows.length) return;
    const heads = Array.from(el.querySelectorAll('.match__header-title-item .nav-link__value')).map((e) => txt(e));
    m.tournament = heads[0] || '';
    m.event = heads[1] || '';
    m.round = heads[2] || heads[1] || '';
    out.meetings.push(m);
  });
  return out;
}

/* ---------------- 渲染与流程 ---------------- */
let current = null; // {guid,name,memberId,club,profile,ranking,cards,allMatches}
// 查询代次：每次新搜索 +1。异步加载（尤其逐年补齐）可能在新查询开始后才返回，
// 渲染前先核对代次，过期就丢弃 — 否则旧选手的数据会串进新查询的页面（2026-11-30 修）。
let querySeq = 0;
let listShown = 10; // 比赛记录每批显示的赛事数（分页「显示更多」）
let freqShown = 30; // 对阵表每批显示人数
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function hideChooser() { $('chooserCard').classList.add('hidden'); $('chooserList').innerHTML = ''; }
function showChooser(cands, container, onPick) {
  container.innerHTML = '';
  cands.slice(0, 15).forEach((c) => {
    const b = document.createElement('button');
    b.className = 'cand';
    b.innerHTML = esc(c.name) + '<div class="csub">会员号 ' + esc(c.memberId) + (c.club ? ' · ' + esc(c.club) : '') + '</div>';
    b.addEventListener('click', () => onPick(c));
    container.appendChild(b);
  });
  if (cands.length > 15) {
    const d = document.createElement('div');
    d.className = 'h2h-note';
    d.textContent = '共 ' + cands.length + ' 位，仅显示前 15 位 — 输入更完整的名字缩小范围';
    container.appendChild(d);
  }
}
function catLabel(cat) {
  const m = /Under (\d+)/i.exec(cat || '');
  return (m ? 'U' + m[1] : cat) + (/Doubles/i.test(cat) ? ' 双打' : ' 单打');
}
function wlChip(label, wl) {
  return wl ? '<span class="dchip">' + label + ' <b>' + wl.w + '胜 ' + wl.l + '负</b></span>' : '';
}
function renderPlayer() {
  const p = current.profile;
  $('pName').textContent = current.name;
  $('pSub').textContent = '会员号 ' + current.memberId + (current.club ? ' · ' + current.club : '')
    + (p.validUntil ? ' · 会员有效期至 ' + p.validUntil : '');
  let rh = '';
  if (current.ranking && current.ranking.rows.length) {
    current.ranking.rows.forEach((r) => {
      rh += '<span class="dchip rank">' + esc(catLabel(r.category)) + ' <b>#' + r.rank + '</b></span>';
    });
    const pts = current.ranking.rows[0].points;
    if (pts) rh += '<span class="dchip rank">积分 <b>' + pts.toFixed(3) + '</b></span>';
    if (current.ranking.week) rh += '<span class="dchip rank">第 ' + esc(current.ranking.week.split('-')[0]) + ' 周</span>';
  }
  $('rankChips').innerHTML = rh;
  let sh = '';
  sh += wlChip('生涯单打', p.singles['Carrière']);
  sh += wlChip('今年单打', p.singles['Cette année']);
  if (p.doubles['Carrière'] && p.doubles['Carrière'].total > 0) {
    sh += wlChip('生涯双打', p.doubles['Carrière']);
    sh += wlChip('今年双打', p.doubles['Cette année']);
  }
  $('statChips').innerHTML = sh;
  if (p.form && p.form.length) {
    $('formRow').innerHTML = '近况 ' + p.form.map((f) =>
      '<span class="wl ' + (f.res === 'W' ? 'W' : 'L') + '" title="' + esc(f.date) + '">' + esc(f.res) + '</span>').join('');
  } else $('formRow').innerHTML = '';
  if (p.titles && p.titles.length) {
    $('titlesBox').innerHTML = '<div class="tt">冠军 / 决赛</div>' + p.titles.map((t) =>
      '<div>' + esc(t.year) + ' · ' + esc(t.tournament) + (t.event ? '（' + esc(t.event) + '）' : '') + '</div>').join('');
  } else $('titlesBox').innerHTML = '';
}
function scoreText(m) { return m.scoreOwner.map((s) => s[0] + '-' + s[1]).join('  '); }
function matchRowHTML(m, showTournament) {
  const badge = m.result === 'W' ? '<span class="badge W">胜</span>'
    : m.result === 'L' ? '<span class="badge L">负</span>' : '<span class="badge N">–</span>';
  const opp = m.oppNames.length ? m.oppNames.join(' / ') : '（对手未知）';
  const meta = [showTournament ? m.tournament : '', m.event, m.round, m.date, m.note]
    .filter(Boolean).join(' · ');
  return '<div class="match">' + badge
    + '<span class="opp" data-oppid="' + esc(m.oppMemberId || '') + '" data-oppname="' + esc(opp) + '">' + esc(opp) + '</span>'
    + (m.scoreOwner.length ? '<span class="score">' + esc(scoreText(m)) + '</span>' : '')
    + '<span class="meta">' + esc(meta) + '</span></div>';
}
function bindOppClicks(container) {
  container.querySelectorAll('.opp').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.getAttribute('data-oppid');
      const name = el.getAttribute('data-oppname');
      if (id) openH2H(id, name); else if (name) doH2HByName(name);
    });
  });
}
function renderList() {
  const yf = ($('year').value || '').trim();
  const matches = current.allMatches.filter((m) => {
    if (!/^\d{4}$/.test(yf)) return true;
    return (m.date || '').startsWith(yf) || m.yearGroup === yf;
  });
  let w = 0, l = 0, wo = 0;
  matches.forEach((m) => {
    if (!m.played) { if (m.result === 'W') wo++; return; }
    if (m.result === 'W') w++; else if (m.result === 'L') l++;
  });
  const played = matches.filter((m) => m.played).length;
  $('listSummary').textContent = '共 ' + played + ' 场 · ' + w + ' 胜 ' + l + ' 负'
    + (wo ? '（另有 ' + wo + ' 场弃权胜，不计入）' : '')
    + (/^\d{4}$/.test(yf) ? '（' + yf + ' 年）' : '（全部年份）');
  const groups = [];
  current.cards.forEach((card) => {
    const ms = card.matches.filter((m) => matches.includes(m));
    if (!ms.length) return;
    const meta = [card.venue, card.start + (card.end && card.end !== card.start ? ' ~ ' + card.end : ''), card.tags.join(' · ')]
      .filter(Boolean).join(' · ');
    groups.push('<div class="tourn"><div class="tourn-name">' + esc(card.title) + '</div>'
      + '<div class="tourn-meta">' + esc(meta) + '</div>'
      + ms.map((m) => matchRowHTML(m, false)).join('') + '</div>');
  });
  let html = groups.slice(0, listShown).join('');
  if (groups.length > listShown) {
    html += '<div class="more-row"><button class="chip" id="btnMoreTourn">再显示 10 个赛事（还剩 ' + (groups.length - listShown) + ' 个）</button></div>';
  }
  $('tournList').innerHTML = html || '<div class="h2h-note">该年份没有比赛记录</div>';
  bindOppClicks($('tournList'));
  const mbt = $('btnMoreTourn');
  if (mbt) mbt.addEventListener('click', () => { listShown += 10; renderList(); });
  // 对阵表：全部对手（不再要求交手 ≥ 2 次），按交手次数从多到少排
  const freq = {};
  matches.forEach((m) => {
    if (!m.oppNames.length || !m.played) return;
    const k = m.oppNames.join(' / ');
    freq[k] = freq[k] || { n: 0, w: 0, l: 0, id: m.oppMemberId || '' };
    freq[k].n++; if (m.result === 'W') freq[k].w++; else if (m.result === 'L') freq[k].l++;
    if (!freq[k].id && m.oppMemberId) freq[k].id = m.oppMemberId;
  });
  const rows = Object.keys(freq)
    .sort((a, b) => freq[b].n - freq[a].n || freq[b].w - freq[a].w);
  if (rows.length) {
    $('freqBox').innerHTML = '<div class="ft">对阵表（全部对手，点击看交手记录）</div><table>' + rows.slice(0, freqShown).map((k) => {
      const f = freq[k];
      return '<tr><td><span class="opp" data-oppid="' + esc(f.id) + '" data-oppname="' + esc(k) + '" style="font-weight:600;cursor:pointer;color:#14549e">' + esc(k) + '</span></td>'
        + '<td class="n">' + f.n + ' 次 · ' + f.w + ' 胜 ' + f.l + ' 负</td></tr>';
    }).join('') + '</table>'
      + (rows.length > freqShown
        ? '<div class="more-row"><button class="chip" id="btnMoreFreq">再显示 30 个对手（还剩 ' + (rows.length - freqShown) + ' 个）</button></div>'
        : '');
    bindOppClicks($('freqBox'));
    const mbf = $('btnMoreFreq');
    if (mbf) mbf.addEventListener('click', () => { freqShown += 30; renderList(); });
  } else $('freqBox').innerHTML = '';
}
async function loadPlayer(cand, seq) {
  hideChooser();
  // 加载新选手期间先收起三张卡并清空交手区，避免页面上残留上一位选手的内容
  $('playerCard').classList.add('hidden');
  $('listCard').classList.add('hidden');
  $('h2hCard').classList.add('hidden');
  $('h2hResult').innerHTML = ''; $('h2hChooser').innerHTML = '';
  listShown = 10; freqShown = 30;
  setStatus('加载 ' + cand.name + ' 的档案…');
  try {
    const profHtml = await fetchText(BASE + '/player-profile/' + cand.guid);
    if (seq !== querySeq) return; // 已有新查询，这次加载作废
    const profile = parseProfile(profHtml);
    if (!profile.name) throw new Error('档案页解析失败');
    // 全程只写本地对象 mine，全部加载完才赋给 current — 中途换人不会互相污染
    const mine = {
      guid: cand.guid,
      name: profile.name,
      memberId: profile.memberId || cand.memberId,
      club: profile.club || cand.club,
      profile, ranking: null, cards: [], allMatches: [],
    };
    const [rankHtml, tournHtml] = await Promise.all([
      fetchText(BASE + '/player-profile/' + cand.guid + '/ranking').catch(() => null),
      fetchText(BASE + '/player-profile/' + cand.guid + '/tournaments'),
    ]);
    if (seq !== querySeq) return;
    if (rankHtml) mine.ranking = parseRanking(rankHtml);
    const years = yearTabsOf(tournHtml);
    const mainYear = years.length ? years[0] : String(new Date().getFullYear());
    let cards = parseTournamentCards(tournHtml, mine.name, mine.memberId, mainYear);
    const otherYears = years.filter((y) => y !== mainYear);
    const frags = await Promise.all(otherYears.map((y) => limit(() =>
      fetchText(BASE + '/player-profile/' + cand.guid + '/tournaments/' + y + '/TournamentsForYear', true)
        .then((h) => ({ y, h })).catch(() => null))));
    if (seq !== querySeq) return; // 本 bug 的核心：逐年数据回来时，查询可能已经换人了
    frags.forEach((f) => { if (f) cards = cards.concat(parseTournamentCards(f.h, mine.name, mine.memberId, f.y)); });
    mine.cards = cards;
    cards.forEach((c) => c.matches.forEach((m) => { m.yearGroup = c.yearGroup; mine.allMatches.push(m); }));
    current = mine;
    renderPlayer(); renderList();
    $('playerCard').classList.remove('hidden');
    $('listCard').classList.remove('hidden');
    $('h2hCard').classList.remove('hidden');
    setStatus('');
  } catch (e) { if (seq === querySeq) setStatus('加载失败：' + e.message); }
}
async function doSearch(q) {
  q = (q || '').trim();
  if (!q) return;
  const seq = ++querySeq;
  hideChooser();
  $('playerCard').classList.add('hidden');
  $('listCard').classList.add('hidden');
  $('h2hCard').classList.add('hidden');
  setStatus('搜索中…');
  try {
    const html = await fetchText(BASE + '/find/player/DoSearch?Query=' + encodeURIComponent(q) + '&Page=1&SportID=0', true);
    if (seq !== querySeq) return; // 搜索期间又发起了新查询，这批候选作废
    const cands = parseSearch(html);
    if (!cands.length) { setStatus('找不到这位选手 — 换个名字或会员号试试'); return; }
    if (cands.length === 1) { loadPlayer(cands[0], seq); return; }
    setStatus('找到 ' + cands.length + ' 位同名/近似选手，点选一位');
    showChooser(cands, $('chooserList'), (c) => { hideChooser(); setStatus(''); loadPlayer(c, seq); });
    $('chooserCard').classList.remove('hidden');
  } catch (e) { if (seq === querySeq) setStatus('搜索失败：' + e.message); }
}

/* ---------------- 交手记录 ---------------- */
async function openH2H(oppMemberId, oppName) {
  if (!current || !oppMemberId) return;
  const mine = current;
  const seq = querySeq;
  $('h2hChooser').innerHTML = '';
  const box = $('h2hResult');
  box.textContent = '加载交手记录中…';
  try {
    const url = BASE + '/head-2-head?OrganizationCode=' + ORG
      + '&T1P1MemberID=' + mine.memberId + '&T2P1MemberID=' + oppMemberId;
    const html = await fetchText(url);
    if (seq !== querySeq || current !== mine) return; // 期间换了选手，这份交手记录作废
    const h = parseH2H(html, mine.name, mine.memberId);
    let w = 0, l = 0;
    h.meetings.forEach((m) => { if (!m.played) return; if (m.result === 'W') w++; else if (m.result === 'L') l++; });
    const opp = oppName || (h.meetings.length ? h.meetings[0].oppNames.join(' / ') : '对手');
    let out = '<div class="h2h-score">' + esc(mine.name) + ' vs ' + esc(opp) + '：' + w + ' 胜 ' + l + ' 负</div>';
    if (h.scoreText) out += '<div class="h2h-note">网站统计 ' + esc(h.scoreText) + '（仅计排名赛，可能与逐场列表口径不同）</div>';
    if (!h.meetings.length) out += '<div class="h2h-note">没有查到交手记录</div>';
    out += h.meetings.map((m) => matchRowHTML(m, true)).join('');
    box.innerHTML = out;
  } catch (e) { if (seq === querySeq && current === mine) box.textContent = '交手记录加载失败：' + e.message; }
}
async function doH2HByName(name) {
  if (!current) return;
  const mine = current;
  const seq = querySeq;
  $('h2hChooser').innerHTML = '';
  const box = $('h2hResult');
  box.textContent = '搜索对手中…';
  try {
    const html = await fetchText(BASE + '/find/player/DoSearch?Query=' + encodeURIComponent(name) + '&Page=1&SportID=0', true);
    if (seq !== querySeq || current !== mine) return;
    const cands = parseSearch(html).filter((c) => c.memberId && c.memberId !== mine.memberId);
    if (!cands.length) { box.textContent = '找不到这位对手'; return; }
    if (cands.length === 1) { openH2H(cands[0].memberId, cands[0].name); return; }
    box.textContent = '找到多位同名选手，点选一位';
    showChooser(cands, $('h2hChooser'), (c) => { $('h2hChooser').innerHTML = ''; openH2H(c.memberId, c.name); });
  } catch (e) { if (seq === querySeq && current === mine) box.textContent = '搜索对手失败：' + e.message; }
}
function doH2H() {
  const q = ($('h2hQ').value || '').trim();
  if (!q || !current) return;
  if (/^\d+$/.test(q)) openH2H(q, '');
  else doH2HByName(q);
}

/* ---------------- 接线 ---------------- */
$('go').addEventListener('click', () => doSearch($('q').value));
$('q').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch($('q').value); });
$('year').addEventListener('input', () => { if (current) { listShown = 10; freqShown = 30; renderList(); } });
$('h2hGo').addEventListener('click', doH2H);
$('h2hQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') doH2H(); });
// 公开版：不预置任何选手，打开后由用户输入姓名或会员号查询。
setStatus('输入选手姓名或会员号开始查询。');

// 供测试调用
window.__tq = { parseSearch, parseProfile, parseRanking, parseTournamentCards, parseH2H, yearTabsOf, renderList,
  _setCurrent: (c) => { current = c; }, _resetPaging: () => { listShown = 10; freqShown = 30; } };
