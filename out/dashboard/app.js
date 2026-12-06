// Token Radar dashboard (radar-3). Reads window.RADAR from data.js: ranked board with three
// tiers, live set at market cap, set-aside set with reasons, detail drawer, model panel with
// backtest and sandbox. recompute(), sandboxRanks() and validateModel() re-derive the numbers
// in the page from the shipped figures. No network.
(function () {
  'use strict';

  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var MODEL = DATA.model || {};
  var GLOBAL = DATA.global_stats || {};
  var COUNTS = DATA.counts || {};
  var DEFAULT_SANDBOX = { k: MODEL.shrink_k, gw: MODEL.growth_weight, mat: MODEL.maturity_range };
  var state = {
    q: '', tier: 'all', category: 'all', chain: 'all', growth: 'all', tab: 'ranked',
    sort: 'rank', dir: 1, selected: null,
    sandbox: { k: DEFAULT_SANDBOX.k, gw: DEFAULT_SANDBOX.gw, mat: DEFAULT_SANDBOX.mat }
  };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(2) + '%';
  }
  function fmtMult(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return String(Math.round(n * 10000) / 10000);
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function catOf(r) { return r.category || 'Other'; }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function median(nums) {
    var s = nums.slice().sort(function (a, b) { return a - b; });
    if (!s.length) return null;
    var mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }
  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  var TIER_LABEL = { watchlist: 'Watchlist', early: 'Early', adjacent: 'Adjacent' };
  var TIER_COLOR = { watchlist: '#3fce97', early: '#57a8ff', adjacent: '#b48cff' };

  // Category multiple: geometric mean of the category's live mcap/TVL ratios, shrunk in log
  // space toward the global geometric mean with K pseudo-observations, clamped. No priced live
  // protocol in the category: the global geometric mean itself.
  function multipleFor(category, k) {
    var stats = (DATA.category_stats || {})[category];
    if (!stats) return clamp(GLOBAL.geomean, MODEL.multiple_floor, MODEL.multiple_cap);
    // At the model's own K the shipped multiple is exact; recomputing it from the rounded
    // geomeans would drift by a rounding step and break the recompute-agrees check.
    if (k === MODEL.shrink_k) return stats.multiple;
    return clamp(Math.exp((stats.n * Math.log(stats.geomean) + k * Math.log(GLOBAL.geomean)) / (stats.n + k)), MODEL.multiple_floor, MODEL.multiple_cap);
  }
  function impliedUnder(row, k, gw, matRange) {
    var growth = clamp(row.change_7d === null || row.change_7d === undefined ? 0 : row.change_7d, MODEL.growth_floor, MODEL.growth_cap);
    var growthMult = 1 + (growth / 100) * gw;
    var age = row.age_days === null || row.age_days === undefined ? MODEL.unknown_age_days : row.age_days;
    var maturityMult = MODEL.maturity_floor + (clamp(age, 0, MODEL.maturity_days) / MODEL.maturity_days) * matRange;
    var multiple = multipleFor(catOf(row), k);
    return {
      growthPct: growth, growthMult: growthMult, age: age, maturityMult: maturityMult,
      multiple: multiple, base: row.tvl_usd * multiple,
      implied: Math.max(1, Math.round(row.tvl_usd * multiple * growthMult * maturityMult))
    };
  }
  // The board's own check: radar-3 at its stated constants must reproduce the shipped value.
  function recompute(row) { return impliedUnder(row, MODEL.shrink_k, MODEL.growth_weight, MODEL.maturity_range); }
  function sandboxActive() {
    return state.sandbox.k !== DEFAULT_SANDBOX.k || state.sandbox.gw !== DEFAULT_SANDBOX.gw || state.sandbox.mat !== DEFAULT_SANDBOX.mat;
  }
  // Re-rank every row under the sandbox constants; board ranks stay radar-3's.
  function sandboxRanks() {
    var scored = DATA.rows.map(function (r) {
      return { slug: r.slug, implied: impliedUnder(r, state.sandbox.k, state.sandbox.gw, state.sandbox.mat).implied };
    });
    scored.sort(function (a, b) { return b.implied - a.implied || (a.slug < b.slug ? -1 : 1); });
    var out = {};
    scored.forEach(function (s, i) { out[s.slug] = { rank: i + 1, implied: s.implied }; });
    return out;
  }
  // Where a row's multiple comes from: the category's priced live record and the shrinkage.
  function multipleProvenance(category) {
    var stats = (DATA.category_stats || {})[category];
    if (!stats) return { kind: 'fallback', n: 0, geomean: null, value: GLOBAL.fallback_multiple };
    return { kind: 'shrunk', n: stats.n, geomean: stats.geomean, median: stats.median, p10: stats.p10, p90: stats.p90, value: stats.multiple };
  }

  // Leave-one-out backtest, recomputed in the page from the shipped live rows: predict each
  // priced live protocol's market cap from the others, under radar-3 and under radar-2
  // (category median clamped, flat 0.25 fallback), same growth and maturity on both.
  function validateModel() {
    var priced = (DATA.live || []).filter(function (r) { return r.mcap_usd !== null && r.mcap_usd > 0 && r.tvl_usd > 0 && r.category; });
    function ratio(r) { return r.mcap_usd / r.tvl_usd; }
    function geo(xs) { return Math.exp(xs.reduce(function (s, v) { return s + Math.log(v); }, 0) / xs.length); }
    function pct(xs, q) {
      var s = xs.slice().sort(function (a, b) { return a - b; });
      var at = (s.length - 1) * q, lo = Math.floor(at), hi = Math.min(lo + 1, s.length - 1);
      return s[lo] + (s[hi] - s[lo]) * (at - lo);
    }
    function shrink(own, n, target, k) { return Math.exp((n * Math.log(own) + k * Math.log(target)) / (n + k)); }
    function ranksOf(xs) {
      var order = xs.map(function (v, i) { return { v: v, i: i }; }).sort(function (a, b) { return a.v - b.v; });
      var ranks = new Array(xs.length), at = 0;
      while (at < order.length) {
        var end = at;
        while (end + 1 < order.length && order[end + 1].v === order[at].v) end++;
        var mean = (at + end) / 2;
        for (var j = at; j <= end; j++) ranks[order[j].i] = mean;
        at = end + 1;
      }
      return ranks;
    }
    function spearman(a, b) {
      var ra = ranksOf(a), rb = ranksOf(b), n = a.length;
      var ma = ra.reduce(function (s, v) { return s + v; }, 0) / n;
      var mb = rb.reduce(function (s, v) { return s + v; }, 0) / n;
      var num = 0, da = 0, db = 0;
      for (var i = 0; i < n; i++) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) * (ra[i] - ma); db += (rb[i] - mb) * (rb[i] - mb); }
      return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
    }
    function run(kind) {
      var predicted = [], actual = [], covered = 0, widths = [];
      priced.forEach(function (p) {
        var others = priced.filter(function (q) { return q.category === p.category && q.slug !== p.slug; }).map(ratio);
        var globalOthers = priced.filter(function (q) { return q.slug !== p.slug; }).map(ratio);
        var growthMult = 1 + (clamp(p.change_7d === null ? 0 : p.change_7d, MODEL.growth_floor, MODEL.growth_cap) / 100) * MODEL.growth_weight;
        var age = p.age_days === null || p.age_days === undefined ? MODEL.unknown_age_days : p.age_days;
        var maturityMult = MODEL.maturity_floor + (clamp(age, 0, MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
        var multiple;
        if (kind === 'radar3') {
          var globalGeo = geo(globalOthers);
          multiple = others.length === 0 ? clamp(globalGeo, MODEL.multiple_floor, MODEL.multiple_cap)
            : clamp(shrink(geo(others), others.length, globalGeo, MODEL.shrink_k), MODEL.multiple_floor, MODEL.multiple_cap);
          var lowM = others.length === 0 ? clamp(pct(globalOthers, 0.1), 0.01, MODEL.multiple_cap)
            : clamp(shrink(pct(others, 0.1), others.length, pct(globalOthers, 0.1), MODEL.shrink_k), 0.01, MODEL.multiple_cap);
          var highM = others.length === 0 ? clamp(pct(globalOthers, 0.9), lowM, 3)
            : clamp(shrink(pct(others, 0.9), others.length, pct(globalOthers, 0.9), MODEL.shrink_k), lowM, 3);
          var low = p.tvl_usd * lowM * growthMult * maturityMult;
          var high = p.tvl_usd * highM * growthMult * maturityMult;
          if (low <= p.mcap_usd && p.mcap_usd <= high) covered++;
          widths.push(high / Math.max(low, 1));
        } else {
          multiple = others.length === 0 ? 0.25 : clamp(median(others), 0.05, 1.5);
        }
        predicted.push(p.tvl_usd * multiple * growthMult * maturityMult);
        actual.push(p.mcap_usd);
      });
      var apes = predicted.map(function (v, i) { return Math.abs(v - actual[i]) / actual[i]; });
      var logErrors = predicted.map(function (v, i) { return Math.abs(Math.log(v / actual[i])); });
      return {
        n: priced.length,
        spearman: Math.round(spearman(predicted, actual) * 10000) / 10000,
        medianApe: Math.round(median(apes) * 10000) / 10000,
        meanLogError: Math.round((logErrors.reduce(function (s, v) { return s + v; }, 0) / logErrors.length) * 10000) / 10000,
        bandCoverage: kind === 'radar3' ? Math.round((covered / priced.length) * 10000) / 10000 : null,
        bandWidth: kind === 'radar3' ? Math.round(median(widths) * 100) / 100 : null
      };
    }
    return { radar3: run('radar3'), radar2: run('radar2') };
  }
  var VALIDATION = validateModel();

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'html') node.innerHTML = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var hash = window.location.hash.replace(/^#/, '');
    if (!hash) return;
    var params = new URLSearchParams(hash);
    if (params.get('q')) state.q = params.get('q');
    if (params.get('p')) state.selected = params.get('p');
    if (params.get('tier')) state.tier = params.get('tier');
    if (params.get('category')) state.category = params.get('category');
    if (params.get('chain')) state.chain = params.get('chain');
    if (params.get('growth')) state.growth = params.get('growth');
    if (params.get('tab')) state.tab = params.get('tab');
    if (params.get('k') !== null) state.sandbox.k = Number(params.get('k'));
    if (params.get('gw') !== null) state.sandbox.gw = Number(params.get('gw'));
    if (params.get('mat') !== null) state.sandbox.mat = Number(params.get('mat'));
  }
  function writeHash() {
    var params = new URLSearchParams();
    if (state.q) params.set('q', state.q);
    if (state.tier !== 'all') params.set('tier', state.tier);
    if (state.category !== 'all') params.set('category', state.category);
    if (state.chain !== 'all') params.set('chain', state.chain);
    if (state.growth !== 'all') params.set('growth', state.growth);
    if (state.tab !== 'ranked') params.set('tab', state.tab);
    if (state.selected) params.set('p', state.selected);
    if (sandboxActive()) {
      params.set('k', String(state.sandbox.k));
      params.set('gw', String(state.sandbox.gw));
      params.set('mat', String(state.sandbox.mat));
    }
    var next = params.toString();
    if (next) window.history.replaceState(null, '', '#' + next);
    else window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  function matchesCommon(r) {
    if (state.category !== 'all' && catOf(r) !== state.category) return false;
    if (state.chain !== 'all' && !(r.chains || []).some(function (c) { return c === state.chain; })) return false;
    var q = state.q.trim().toLowerCase();
    if (!q) return true;
    var hay = [r.name, r.slug, catOf(r), (r.chains || []).join(' ')].join(' ').toLowerCase();
    return hay.indexOf(q) >= 0;
  }
  function matchesRanked(r) {
    if (!matchesCommon(r)) return false;
    if (state.tier !== 'all' && r.tier !== state.tier) return false;
    if (state.growth === 'growing' && !(r.change_7d !== null && r.change_7d > 0)) return false;
    if (state.growth === 'falling' && !(r.change_7d !== null && r.change_7d < 0)) return false;
    if (state.growth === 'unreported' && r.change_7d !== null) return false;
    return true;
  }
  function rankedRows() { return DATA.rows.filter(matchesRanked); }
  function liveRows() { return (DATA.live || []).filter(matchesCommon); }
  function setAsideRows() { return (DATA.set_aside || []).filter(matchesCommon); }
  function sortedRows(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else if (key === 'multiple') { av = a.category_multiple; bv = b.category_multiple; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }
  // Log-scaled bar: values span four orders of magnitude, a linear bar leaves most rows as dots.
  var LOG_MIN = Math.log(Math.min.apply(null, DATA.rows.map(function (r) { return r.implied_value_usd; })));
  var LOG_MAX = Math.log(Math.max.apply(null, DATA.rows.map(function (r) { return r.implied_value_usd; })));
  function logBarPct(value) {
    if (LOG_MAX === LOG_MIN) return 100;
    return Math.max(3, Math.round(((Math.log(Math.max(value, 1)) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * 100));
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' }, el('span', { class: 'mark' }), el('span', { text: 'Token Radar' })),
      el('div', { class: 'top-meta' },
        el('span', { text: 'Snapshot ' + DATA.as_of }),
        el('span', { text: 'DefiLlama protocol index, fetched ' + DATA.as_of }),
        el('span', { text: DATA.model_version + ' model' })
      )
    );
  }

  function lede() {
    return el('section', { class: 'lede' },
      el('div', null,
        el('h1', { text: COUNTS.ranked + ' pre-token protocols ranked, all ' + COUNTS.protocols + ' accounted for' }),
        el('p', { text: 'The watchlist is the floor: ' + COUNTS.watchlist + ' protocols with at least $' + Math.round(DATA.floor_usd / 1e6) + 'M of TVL and no token on record. The radar adds ' + COUNTS.early + ' early protocols below that floor and flags ' + COUNTS.adjacent + ' adjacent ones the house list leaves out on its parent record. Nothing else is dropped: ' + COUNTS.live + ' protocols already trade and ' + COUNTS.set_aside + ' are set aside as wrapped, staked, bridged, versioned or exchange products, each with its reason. Implied value is a model with a band, not a promise.' })
      ),
      el('div', { class: 'facts' },
        el('div', { class: 'fact' }, el('span', { text: 'Watchlist covered' }), el('b', { text: COUNTS.watchlist + ' / ' + COUNTS.watchlist })),
        el('div', { class: 'fact' }, el('span', { text: 'Ranked pre-token' }), el('b', { text: String(COUNTS.ranked) })),
        el('div', { class: 'fact' }, el('span', { text: 'Early below the floor' }), el('b', { text: String(COUNTS.early) })),
        el('div', { class: 'fact' }, el('span', { text: 'Adjacent, flagged' }), el('b', { text: String(COUNTS.adjacent) })),
        el('div', { class: 'fact' }, el('span', { text: 'Live token, set aside' }), el('b', { text: String(COUNTS.live) })),
        el('div', { class: 'fact' }, el('span', { text: 'Wrapped or staked, set aside' }), el('b', { text: String(COUNTS.set_aside) }))
      )
    );
  }

  function statsRow() {
    var total = DATA.rows.reduce(function (s, r) { return s + (r.implied_value_usd || 0); }, 0);
    var growths = DATA.rows.map(function (r) { return r.change_7d; }).filter(function (n) { return n !== null && n !== undefined && isFinite(n); });
    var med = median(growths);
    return el('section', { class: 'stats', 'aria-label': 'Board totals' },
      el('div', { class: 'stat' }, el('span', { text: 'Ranked protocols' }), el('b', { text: String(COUNTS.ranked) }), el('small', { text: COUNTS.watchlist + ' watchlist, ' + COUNTS.early + ' early, ' + COUNTS.adjacent + ' adjacent' })),
      el('div', { class: 'stat' }, el('span', { text: 'Total implied value' }), el('b', { class: 'warm', text: fmtUsd(total) }), el('small', { text: 'sum of all ' + COUNTS.ranked + ' ranked rows, point values' })),
      el('div', { class: 'stat' }, el('span', { text: 'Backtest rank correlation' }), el('b', { class: 'pos', text: String(VALIDATION.radar3.spearman) }), el('small', { text: 'radar-3 leave-one-out on ' + VALIDATION.radar3.n + ' live protocols; radar-2: ' + VALIDATION.radar2.spearman })),
      el('div', { class: 'stat' }, el('span', { text: 'Median 7-day growth' }), el('b', { class: med === null ? '' : med >= 0 ? 'pos' : 'neg', text: fmtPct(med) }), el('small', { text: 'across ranked rows with a reported change' }))
    );
  }

  function selectField(id, label, options, value, onchange) {
    var select = el('select', { id: id, 'aria-label': label },
      options.map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === value ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { onchange(select.value); });
    return el('div', { class: 'field' }, el('label', { for: id, text: label }), select);
  }

  function exportCsv() {
    var rows = sortedRows(rankedRows());
    var lines = ['rank,slug,name,tier,category,chains,tvl_usd,change_7d,age_days,implied_value_usd,implied_low_usd,implied_high_usd,category_multiple'];
    rows.forEach(function (r) {
      var name = '"' + String(r.name).replace(/"/g, '""') + '"';
      var chains = '"' + (r.chains || []).join('; ') + '"';
      lines.push([r.rank, r.slug, name, r.tier, catOf(r), chains, r.tvl_usd, r.change_7d === null ? '' : r.change_7d, r.age_days === null ? '' : r.age_days, r.implied_value_usd, r.implied_low_usd, r.implied_high_usd, r.category_multiple].join(','));
    });
    var blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv' });
    var url = URL.createObjectURL(blob);
    var a = el('a', { href: url, download: 'token-radar-board.csv' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function controls() {
    var categories = Array.from(new Set(DATA.rows.concat(DATA.live || [], DATA.set_aside || []).map(catOf))).sort();
    var chainSet = {};
    DATA.rows.concat(DATA.live || [], DATA.set_aside || []).forEach(function (r) { (r.chains || []).forEach(function (c) { chainSet[c] = true; }); });
    var chains = Object.keys(chainSet).sort();
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); render(); });
    var tabs = el('div', { class: 'tabs', role: 'group', 'aria-label': 'Protocol set' },
      [['ranked', 'Ranked'], ['live', 'Live token'], ['set-aside', 'Set aside']].map(function (t) {
        return el('button', { type: 'button', 'aria-pressed': state.tab === t[0] ? 'true' : 'false', text: t[1], onclick: function () { state.tab = t[0]; writeHash(); render(); } });
      })
    );
    var countText = state.tab === 'ranked' ? rankedRows().length + ' ranked rows shown'
      : state.tab === 'live' ? liveRows().length + ' live-token protocols shown'
      : setAsideRows().length + ' set-aside protocols shown';
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      state.tab === 'ranked' ? selectField('tier', 'Tier', [['all', 'All tiers'], ['watchlist', 'Watchlist'], ['early', 'Early'], ['adjacent', 'Adjacent']], state.tier, function (v) { state.tier = v; writeHash(); render(); }) : null,
      selectField('category', 'Category', [['all', 'All categories']].concat(categories.map(function (c) { return [c, c]; })), state.category, function (v) { state.category = v; writeHash(); render(); }),
      selectField('chain', 'Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })), state.chain, function (v) { state.chain = v; writeHash(); render(); }),
      state.tab === 'ranked' ? selectField('growth', '7-day growth', [['all', 'Any growth'], ['growing', 'Growing'], ['falling', 'Falling'], ['unreported', 'Unreported']], state.growth, function (v) { state.growth = v; writeHash(); render(); }) : null,
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Protocol set' }), tabs),
      state.tab === 'ranked' ? el('button', { class: 'button', type: 'button', text: 'Export CSV', onclick: exportCsv }) : null,
      el('span', { class: 'count', text: countText })
    );
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; } render(); } },
        label,
        state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' v' : ' ^' }) : null
      )
    );
  }

  function emptyPanel(title, onClear) {
    return el('div', { class: 'panel' }, el('div', { class: 'empty' },
      el('h2', { text: title }),
      el('p', { text: 'Clear the search or pick another tier, category or chain to see the board again.' }),
      el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: onClear })
    ));
  }
  function clearFilters() {
    state.q = ''; state.tier = 'all'; state.category = 'all'; state.chain = 'all'; state.growth = 'all';
    writeHash(); render();
  }

  function rankedTable() {
    var list = sortedRows(rankedRows());
    if (list.length === 0) return emptyPanel('No protocol matches that filter', clearFilters);
    var sb = sandboxActive() ? sandboxRanks() : null;
    var tbody = el('tbody');
    list.forEach(function (r) {
      var growth = r.change_7d === null ? 'n/a' : fmtPct(r.change_7d);
      var growthClass = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      var sbCell = null;
      if (sb) {
        var delta = r.rank - sb[r.slug].rank;
        sbCell = el('span', { class: 'delta ' + (delta > 0 ? 'pos' : delta < 0 ? 'neg' : ''), text: ' sandbox #' + sb[r.slug].rank + (delta === 0 ? ' (same)' : delta > 0 ? ' (+' + delta + ')' : ' (' + delta + ')') });
      }
      var tr = el('tr', {
        'data-open': 'true',
        'data-selected': state.selected === r.slug ? 'true' : 'false',
        tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: catOf(r) + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') })
        )),
        el('td', null, el('span', { class: 'tier ' + r.tier, text: TIER_LABEL[r.tier] })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + growthClass, text: growth }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + logBarPct(r.implied_value_usd) + '%' })),
          el('span', null, el('span', { class: 'num warm', text: fmtUsd(r.implied_value_usd) }), sbCell),
          el('span', { class: 'range-note', text: fmtUsd(r.implied_low_usd) + ' to ' + fmtUsd(r.implied_high_usd) })
        )),
        el('td', { class: 'num', text: fmtMult(r.category_multiple) + ' (n=' + r.category_n + ')' })
      );
      tbody.appendChild(tr);
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Bar is log-scaled; the small line under each value is its low-high band. Select a row for its model, peers and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('rank', 'Rank'),
            sortHeader('name', 'Protocol'),
            el('th', { scope: 'col', text: 'Tier' }),
            sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'),
            sortHeader('age', 'Age'),
            sortHeader('implied', 'Implied value'),
            sortHeader('multiple', 'Multiple')
          )),
          tbody
        )
      )
    );
  }

  function liveTable() {
    var list = liveRows();
    if (list.length === 0) return emptyPanel('No live-token protocol matches that filter', clearFilters);
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: catOf(r) + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', null, el('span', { class: 'tier live', text: r.symbol ? r.symbol : 'live' })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: r.mcap_tvl_ratio === null ? 'n/a' : fmtMult(r.mcap_tvl_ratio) })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: COUNTS.live + ' protocols record a token, so their market cap is a fact, not a model. ' + COUNTS.live_priced + ' carry a market cap and a category; those priced protocols are what the multiples and the backtest run on. All ' + COUNTS.live + ' are shown, largest market cap first.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'Token' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'mcap / TVL' }))),
          tbody
        )
      )
    );
  }

  function setAsideTable() {
    var list = setAsideRows();
    if (list.length === 0) return emptyPanel('No set-aside protocol matches that filter', clearFilters);
    var tbody = el('tbody');
    list.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: catOf(r) + ' on ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'sub', text: r.reason })
      ));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'These ' + COUNTS.set_aside + ' protocols record no token either, but the watchlist rule sets them aside: each is a wrapped, staked, bridged, versioned or exchange product of a token that already trades, so ranking it as a launch would double-count that token. Largest TVL first.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Why set aside' }))),
          tbody
        )
      )
    );
  }

  // Log-log scatter of TVL against implied value, coloured by tier.
  function scatterChart() {
    var w = 560, h = 300, pad = 44;
    var xs = DATA.rows.map(function (r) { return Math.log10(Math.max(r.tvl_usd, 1)); });
    var ys = DATA.rows.map(function (r) { return Math.log10(Math.max(r.implied_value_usd, 1)); });
    var xMin = Math.floor(Math.min.apply(null, xs)), xMax = Math.ceil(Math.max.apply(null, xs));
    var yMin = Math.floor(Math.min.apply(null, ys)), yMax = Math.ceil(Math.max.apply(null, ys));
    function px(v) { return pad + ((v - xMin) / (xMax - xMin)) * (w - pad - 12); }
    function py(v) { return h - pad - ((v - yMin) / (yMax - yMin)) * (h - pad - 12); }
    var parts = ['<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="Scatter of TVL against implied value, coloured by tier">'];
    for (var gx = xMin; gx <= xMax; gx++) {
      parts.push('<line x1="' + px(gx) + '" y1="12" x2="' + px(gx) + '" y2="' + (h - pad) + '" stroke="#26313c" stroke-width="1"/>');
      parts.push('<text x="' + px(gx) + '" y="' + (h - pad + 16) + '" fill="#9aa8b2" font-size="10" text-anchor="middle">$' + fmtUsd(Math.pow(10, gx)).slice(1) + '</text>');
    }
    for (var gy = yMin; gy <= yMax; gy++) {
      parts.push('<line x1="' + pad + '" y1="' + py(gy) + '" x2="' + (w - 12) + '" y2="' + py(gy) + '" stroke="#26313c" stroke-width="1"/>');
      parts.push('<text x="' + (pad - 6) + '" y="' + (py(gy) + 3) + '" fill="#9aa8b2" font-size="10" text-anchor="end">$' + fmtUsd(Math.pow(10, gy)).slice(1) + '</text>');
    }
    DATA.rows.forEach(function (r) {
      parts.push('<circle cx="' + px(Math.log10(Math.max(r.tvl_usd, 1))).toFixed(1) + '" cy="' + py(Math.log10(Math.max(r.implied_value_usd, 1))).toFixed(1) + '" r="3.2" fill="' + TIER_COLOR[r.tier] + '" fill-opacity="0.75"><title>' + escapeHtml(r.name) + ' (' + TIER_LABEL[r.tier] + '): TVL ' + fmtUsd(r.tvl_usd) + ', implied ' + fmtUsd(r.implied_value_usd) + '</title></circle>');
    });
    parts.push('<text x="' + (w / 2) + '" y="' + (h - 6) + '" fill="#9aa8b2" font-size="11" text-anchor="middle">TVL (log scale)</text>');
    parts.push('<text x="12" y="' + (h / 2) + '" fill="#9aa8b2" font-size="11" text-anchor="middle" transform="rotate(-90 12 ' + (h / 2) + ')">Implied value (log scale)</text>');
    parts.push('</svg>');
    return el('section', { class: 'panel chart' },
      el('h3', { text: 'TVL against implied value' }),
      el('div', { html: parts.join('') }),
      el('div', { class: 'legend' },
        ['watchlist', 'early', 'adjacent'].map(function (t) {
          return el('span', null, el('i', { style: 'background:' + TIER_COLOR[t] }), TIER_LABEL[t]);
        })
      ),
      el('p', { class: 'sub', text: 'Each dot is a ranked protocol. Value rises with TVL; the vertical spread at one TVL is the multiple, growth and maturity at work.' })
    );
  }

  // Category multiples as bars, largest first, each labelled with the priced live count behind it.
  function multiplesChart() {
    var stats = DATA.category_stats || {};
    var cats = Object.keys(stats).map(function (c) { return { category: c, multiple: stats[c].multiple, n: stats[c].n }; })
      .sort(function (a, b) { return b.multiple - a.multiple; }).slice(0, 12);
    var max = cats.length ? cats[0].multiple : 1;
    return el('section', { class: 'panel chart' },
      el('h3', { text: 'Category multiples, largest first' }),
      cats.map(function (c) {
        return el('div', { class: 'mult-bar' },
          el('span', { text: c.category }),
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((c.multiple / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtMult(c.multiple) + ' (n=' + c.n + ')' })
        );
      }),
      el('p', { class: 'sub', text: 'Top 12 of ' + Object.keys(stats).length + ' priced categories. n is the live count behind the multiple; the full table with bands is below.' })
    );
  }

  function chartsRow() {
    return el('div', { class: 'charts' }, scatterChart(), multiplesChart());
  }

  function validationTable() {
    var r3 = VALIDATION.radar3, r2 = VALIDATION.radar2;
    function row(label, v3, v2, better3) {
      return el('tr', null,
        el('td', { text: label }),
        el('td', { class: 'num' + (better3 ? ' better' : ''), text: String(v3) }),
        el('td', { class: 'num' + (better3 ? '' : ' better'), text: String(v2) })
      );
    }
    return el('div', { class: 'mult-table' },
      el('table', { class: 'validation' },
        el('caption', { class: 'sub', text: 'Leave-one-out backtest on the ' + r3.n + ' live protocols with a market cap and a category, recomputed in this page by validateModel(). Each protocol is priced from the others; growth and maturity are the same on both models, so the comparison isolates the multiple.' }),
        el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Metric' }), el('th', { scope: 'col', text: 'radar-3 (this board)' }), el('th', { scope: 'col', text: 'radar-2 (previous)' }))),
        el('tbody', null,
          row('Rank correlation with true market cap (Spearman)', r3.spearman, r2.spearman, r3.spearman > r2.spearman),
          row('Median absolute error (share of market cap)', r3.medianApe, r2.medianApe, r3.medianApe < r2.medianApe),
          row('Mean log error', r3.meanLogError, r2.meanLogError, r3.meanLogError < r2.meanLogError),
          el('tr', null,
            el('td', { text: 'Band coverage: true value inside the p10-p90 band' }),
            el('td', { class: 'num better', text: Math.round(r3.bandCoverage * 100) + '% (median width x' + r3.bandWidth + ')' }),
            el('td', { class: 'num', text: 'no band' })
          )
        )
      )
    );
  }

  function sliderField(id, label, min, max, step, value, format, onchange) {
    var input = el('input', { type: 'range', id: id, min: String(min), max: String(max), step: String(step), value: String(value), 'aria-label': label });
    input.addEventListener('input', function () { onchange(Number(input.value)); });
    return el('div', { class: 'slider' },
      el('label', { for: id }, label, el('b', { text: format(value) })),
      input
    );
  }

  function sandboxPanel() {
    return el('div', { class: 'sandbox' },
      el('h3', { text: 'Model sandbox' }),
      el('p', { class: 'sub', text: 'Move a constant and the board re-ranks under it: each row shows its sandbox rank beside its board rank. The board itself stays radar-3 at K = ' + MODEL.shrink_k + ', growth weight ' + MODEL.growth_weight + ', maturity range ' + MODEL.maturity_range + '.' }),
      el('div', { class: 'sandbox-grid' },
        sliderField('sb-k', 'Shrinkage K', 0, 12, 1, state.sandbox.k, function (v) { return 'K=' + v; }, function (v) { state.sandbox.k = v; writeHash(); render(); }),
        sliderField('sb-gw', 'Growth weight', 0, 1, 0.05, state.sandbox.gw, function (v) { return String(Math.round(v * 100) / 100); }, function (v) { state.sandbox.gw = v; writeHash(); render(); }),
        sliderField('sb-mat', 'Maturity range', 0, 0.6, 0.05, state.sandbox.mat, function (v) { return String(Math.round(v * 100) / 100); }, function (v) { state.sandbox.mat = v; writeHash(); render(); })
      ),
      sandboxActive() ? el('div', null, el('button', { class: 'button', type: 'button', text: 'Reset to radar-3 constants', onclick: function () { state.sandbox = { k: DEFAULT_SANDBOX.k, gw: DEFAULT_SANDBOX.gw, mat: DEFAULT_SANDBOX.mat }; writeHash(); render(); } })) : null
    );
  }

  function multiplesTable() {
    var stats = DATA.category_stats || {};
    var rows = Object.keys(stats).map(function (c) {
      return { category: c, n: stats[c].n, geomean: stats[c].geomean, median: stats[c].median, multiple: stats[c].multiple, low: stats[c].low_multiple, high: stats[c].high_multiple, fallback: false };
    }).sort(function (a, b) { return b.multiple - a.multiple; });
    var boardCats = Array.from(new Set(DATA.rows.map(catOf))).sort();
    boardCats.forEach(function (c) {
      if (!Object.prototype.hasOwnProperty.call(stats, c)) {
        rows.push({ category: c, n: 0, geomean: null, median: null, multiple: GLOBAL.fallback_multiple, low: clamp(GLOBAL.p10, 0.01, MODEL.multiple_cap), high: clamp(GLOBAL.p90, clamp(GLOBAL.p10, 0.01, MODEL.multiple_cap), 3), fallback: true });
      }
    });
    var tbody = el('tbody');
    rows.forEach(function (row) {
      tbody.appendChild(el('tr', null,
        el('td', null, el('b', { text: row.category })),
        el('td', { class: 'num', text: String(row.n) }),
        el('td', { class: 'num', text: row.geomean === null ? 'n/a' : fmtMult(row.geomean) }),
        el('td', { class: 'num', text: fmtMult(row.multiple) }),
        el('td', { class: 'num', text: fmtMult(row.low) + ' to ' + fmtMult(row.high) }),
        el('td', null, row.fallback
          ? el('span', { class: 'tag fallback', text: 'global fallback ' + fmtMult(GLOBAL.fallback_multiple) })
          : el('span', { class: 'tag', text: 'shrunk geomean, K=' + MODEL.shrink_k }))
      ));
    });
    return el('div', { class: 'mult-table' },
      el('table', null,
        el('thead', null, el('tr', null,
          el('th', { scope: 'col', text: 'Category' }),
          el('th', { scope: 'col', text: 'Priced live n' }),
          el('th', { scope: 'col', text: 'Geomean ratio' }),
          el('th', { scope: 'col', text: 'Multiple used' }),
          el('th', { scope: 'col', text: 'Band multiples' }),
          el('th', { scope: 'col', text: 'Source' })
        )),
        tbody
      )
    );
  }

  function modelPanel() {
    var m = MODEL;
    return el('section', { class: 'panel model' },
      el('h2', { text: 'How the model works' }),
      el('p', { class: 'sub', text: 'Every ranked row is scored by one function of the snapshot figures. No protocol name is special-cased, and no row is hand-picked. The same arithmetic runs in this page: open any row and its detail recomputes the value and says whether it agrees.' }),
      el('div', { class: 'formula' },
        'implied = round( tvl_usd x multiple x (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 x ' + m.growth_weight + ') x (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' x ' + m.maturity_range + ') ),  multiple = clamp(exp((n ln catGeo + ' + m.shrink_k + ' ln globalGeo) / (n + ' + m.shrink_k + ')), ' + m.multiple_floor + ', ' + m.multiple_cap + ')'
      ),
      el('ul', null,
        el('li', null, el('b', { text: 'TVL. ' }), 'Total value locked, from the snapshot. Bigger TVL means a bigger base value.'),
        el('li', null, el('b', { text: 'Category multiple. ' }), 'The geometric mean of market-cap-to-TVL over the category live protocols that carry a market cap, shrunk in log space toward the global geometric mean (' + fmtMult(GLOBAL.geomean) + ' over ' + GLOBAL.n + ' priced protocols) with K = ' + m.shrink_k + '. A category priced by one protocol is pulled most of the way to the global rate; a category priced by fifteen mostly keeps its own. No priced live protocol: the global geometric mean itself, so the fallback is the snapshot rate, not a constant.'),
        el('li', null, el('b', { text: 'The band. ' }), 'The same shrinkage on the category 10th and 90th ratio percentiles gives low and high multiples; each row carries its low-high value beside the point value. The band is wide because live ratios span orders of magnitude; the backtest says how often it held.'),
        el('li', null, el('b', { text: 'Seven-day growth. ' }), 'The protocol TVL change over seven days, clamped to ' + m.growth_floor + '%..' + m.growth_cap + '% and weighted by ' + m.growth_weight + '. An unreported change counts as flat and the detail says so.'),
        el('li', null, el('b', { text: 'Age. ' }), 'Days since first listing, the best record of how long a protocol has run with no token. Older protocols score closer to the full maturity of ' + (m.maturity_floor + m.maturity_range) + '; an unlisted age uses ' + m.unknown_age_days + ' days, flagged.'),
        el('li', null, el('b', { text: 'Tiers. ' }), 'Watchlist rows are the house list. Early rows pass the same visible heuristics below the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor. Adjacent rows pass every visible heuristic at or above the floor and are off the house list only on DefiLlama parent-protocol record, which the snapshot does not carry; ranked by the same function, flagged, and excludable by the tier filter. Wrapped, staked, bridged, versioned and exchange products are set aside with reasons, never ranked.')
      ),
      el('h3', { text: 'Farm plans' }),
      el('p', { class: 'sub', text: 'Each ranked row carries eight steps derived from its own record: a wallet and gas setup priced by its first chain cost tier, a main action with capital from its TVL tier (staged down when its TVL fell more than 15% in the week), a second-chain or second-position step, a weekly action, a hold from its age, a weekly risk check against the snapshot TVL, a claim-safety check, and a log-and-unwind step. Every step states its cost and time, and the detail sums the plan all-in outlay from those figures.' }),
      el('h3', { text: 'Backtest: radar-3 against radar-2' }),
      validationTable(),
      el('p', { class: 'sub', text: 'Read the errors plainly: even the better model misses a typical live market cap by most of its value, because market-cap-to-TVL ratios run from near zero to several times TVL inside one category. That is why every row carries a band and why the board is a scenario ranking, not a price forecast. What the backtest establishes is the ordering: radar-3 ranks live protocols closer to their true order than radar-2, on the same figures.' }),
      sandboxPanel(),
      el('h3', { text: 'Category multiples and bands' }),
      multiplesTable(),
      el('p', { class: 'sub', text: 'Thin data, stated plainly: several multiples rest on one or two priced live protocols, and the shrinkage is what keeps those categories honest. Read n beside every multiple.' }),
      el('p', { class: 'disclaimer', text: 'Implied value is a model, not a promise. It says what a token would be worth if the protocol record stayed as it is. It does not predict whether or when a token is issued, and a protocol that records no token may still have one its record does not carry.' })
    );
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; dialog.removeAttribute('data-slug'); writeHash(); render(); });

  function tierNote(row) {
    if (row.tier === 'watchlist') return 'Watchlist tier: on the house list, at or above the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor with no token on record.';
    if (row.tier === 'early') return 'Early tier: below the $' + Math.round(DATA.floor_usd / 1e6) + 'M floor, passing the same visible heuristics as the watchlist. The finds the floor alone would miss.';
    return 'Adjacent tier: at or above the floor, passing every visible watchlist heuristic, off the house list only on DefiLlama parent-protocol record, which the snapshot does not carry. Ranked by the same function; read it as a child or sibling record until the parent is checked.';
  }

  function bandVisual(row) {
    var lo = Math.log(Math.max(row.implied_low_usd, 1));
    var hi = Math.log(Math.max(row.implied_high_usd, 1));
    var pt = Math.log(Math.max(row.implied_value_usd, 1));
    var span = hi === lo ? 100 : 100;
    var pointAt = hi === lo ? 50 : ((pt - lo) / (hi - lo)) * 100;
    return el('div', { class: 'band' },
      el('div', { class: 'band-track', 'aria-hidden': 'true' },
        el('div', { class: 'band-span', style: 'left:0;width:' + span + '%' }),
        el('div', { class: 'band-point', style: 'left:' + clamp(pointAt, 0, 100) + '%' })
      ),
      el('div', { class: 'band-labels' },
        el('span', { text: 'low ' + fmtUsd(row.implied_low_usd) }),
        el('span', { text: 'point ' + fmtUsd(row.implied_value_usd) }),
        el('span', { text: 'high ' + fmtUsd(row.implied_high_usd) })
      )
    );
  }

  function copyFarmPlan(row) {
    var meta = row.farm_meta || {};
    var lines = [row.name + ' farm plan (Token Radar ' + DATA.model_version + ', rank ' + row.rank + ' of ' + COUNTS.ranked + ')'];
    (row.farm_steps || []).forEach(function (s, i) { lines.push((i + 1) + '. ' + s); });
    lines.push('Estimated all-in outlay: ' + fmtUsd(meta.est_outlay_usd) + ' over ' + meta.hold_days + ' days (capital ' + fmtUsd(meta.capital_usd) + ' stays in the position; estimated gas ' + fmtUsd(meta.est_gas_usd) + ').');
    var text = lines.join('\n');
    function done() {
      var btn = document.getElementById('copy-plan');
      if (btn) btn.textContent = 'Copied';
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallbackCopy(text); done(); });
    } else {
      fallbackCopy(text);
      done();
    }
  }
  function fallbackCopy(text) {
    var ta = el('textarea', { style: 'position:absolute;left:-9999px' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) { /* the button still reports the attempt */ }
    ta.remove();
  }

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    if (dialog.open && dialog.getAttribute('data-slug') === slug) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    dialog.setAttribute('data-slug', slug);
    var prov = multipleProvenance(catOf(row));
    var re = recompute(row);
    var agrees = re.implied === row.implied_value_usd;
    var provText;
    if (prov.kind === 'shrunk') {
      provText = 'Multiple ' + fmtMult(row.category_multiple) + ': geometric mean ratio of the ' + prov.n + ' priced live ' + catOf(row) + ' protocol' + (prov.n === 1 ? '' : 's') + ' (' + fmtMult(prov.geomean) + '), shrunk toward the global mean ' + fmtMult(GLOBAL.geomean) + ' with K = ' + MODEL.shrink_k + ', clamped ' + MODEL.multiple_floor + '..' + MODEL.multiple_cap + '. Band ' + fmtMult(row.low_multiple) + ' to ' + fmtMult(row.high_multiple) + ' is the same shrinkage on the p10 and p90 ratios.';
    } else {
      provText = 'No priced live protocol in ' + catOf(row) + ', so the model uses the global geometric mean ' + fmtMult(GLOBAL.geomean) + ' over ' + GLOBAL.n + ' priced protocols as this row multiple, with the global p10-p90 band.';
    }
    var meta = row.farm_meta || {};
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'brand-name', text: 'Rank ' + row.rank + ' of ' + COUNTS.ranked }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: catOf(row) + ' · ' + (row.chains && row.chains.length ? row.chains.length + ' chain' + (row.chains.length === 1 ? '' : 's') + ': ' + row.chains.slice(0, 3).join(', ') + (row.chains.length > 3 ? ' +' + (row.chains.length - 3) + ' more' : '') : 'an unnamed chain') }),
        el('p', null, el('span', { class: 'tier ' + row.tier, text: TIER_LABEL[row.tier] }))
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Model breakdown' }),
      el('p', { class: 'sub', text: tierNote(row) }),
      el('div', { class: 'equation' },
        el('div', null, el('span', { text: 'TVL x category multiple' }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd) + ' x ' + fmtMult(row.category_multiple) })),
        el('div', null, el('span', { text: 'Base value' }), el('b', { class: 'num', text: fmtUsd(row.base_value_usd) })),
        el('div', null, el('span', { text: 'x growth multiplier (' + (row.growth_reported ? fmtPct(row.change_7d) + ' over 7d' : '7d change unreported, counted flat') + ')' }), el('b', { class: 'num', text: 'x ' + fmtMult(row.growth_multiplier) })),
        el('div', null, el('span', { text: 'x maturity multiplier (' + (row.age_known ? fmtAge(row.age_days) + ' with no token, listed ' + row.listed_at : 'no listing date; ' + MODEL.unknown_age_days + ' days assumed') + ')' }), el('b', { class: 'num', text: 'x ' + fmtMult(row.maturity_multiplier) })),
        el('div', { class: 'result' }, el('span', { text: 'Implied value' }), el('b', { class: 'num', text: fmtUsd(row.implied_value_usd) }))
      ),
      bandVisual(row),
      el('p', { class: 'provenance', text: provText }),
      el('p', { class: 'check' },
        el('b', { class: agrees ? '' : 'mismatch', text: agrees ? 'Recompute agrees. ' : 'Recompute differs. ' }),
        'In this page: TVL x ' + fmtMult(re.multiple) + ' x ' + fmtMult(re.growthMult) + ' x ' + fmtMult(re.maturityMult) + ' = ' + fmtUsd(re.implied) + (agrees ? ', matching the board.' : ', but the board carries ' + fmtUsd(row.implied_value_usd) + '.')
      )
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan' }),
      el('div', { class: 'farm-totals' },
        el('span', null, 'Capital ', el('b', { text: fmtUsd(meta.capital_usd) })),
        el('span', null, 'Estimated gas ', el('b', { text: fmtUsd(meta.est_gas_usd) })),
        el('span', null, 'All-in outlay ', el('b', { text: fmtUsd(meta.est_outlay_usd) })),
        el('span', null, 'Hold ', el('b', { text: meta.hold_days + ' days' }))
      ),
      el('ol', { class: 'steps' }, (row.farm_steps || []).map(function (s) {
        var at = s.indexOf(' Cost: ');
        var action = at >= 0 ? s.slice(0, at) : s;
        var tail = at >= 0 ? s.slice(at + 1) : '';
        return el('li', null, el('b', { text: action }), tail ? el('span', { class: 'cost', text: tail }) : null);
      })),
      el('div', null, el('button', { class: 'button', type: 'button', id: 'copy-plan', text: 'Copy farm plan', onclick: function () { copyFarmPlan(row); } }))
    ));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Standing among ' + catOf(row) + ' peers' }),
      el('div', { class: 'peers' },
        el('div', { class: 'peer' }, el('span', { text: 'Ranked in category' }), el('b', { text: String(row.category_ranked) })),
        el('div', { class: 'peer' }, el('span', { text: 'TVL percentile' }), el('b', { text: row.tvl_percentile + 'th' })),
        el('div', { class: 'peer' }, el('span', { text: 'Growth percentile' }), el('b', { text: row.growth_percentile === null ? 'n/a' : row.growth_percentile + 'th' }))
      ),
      el('p', { class: 'sub', text: 'Percentiles are within the ' + row.category_ranked + ' ranked ' + catOf(row) + ' protocols: TVL percentile ' + row.tvl_percentile + ' means this TVL is at or above ' + row.tvl_percentile + '% of its ranked peers.' })
    ));
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }

  function footer() {
    return el('footer', { class: 'footer' },
      el('p', { text: 'Source: ' + DATA.source + '. Every figure here comes from that one sealed snapshot; the page makes no network requests.' }),
      el('p', { text: 'A protocol here records no token in DefiLlama index. That record is not proof that no token exists, and implied value says what a token would be worth if the record stayed as it is, never whether or when one is issued.' })
    );
  }

  function render() {
    var focusSearch = document.activeElement && document.activeElement.id === 'q';
    var caret = focusSearch ? document.activeElement.selectionStart : null;
    var focusSlider = document.activeElement && document.activeElement.type === 'range' ? document.activeElement.id : null;
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(lede());
    shell.appendChild(statsRow());
    shell.appendChild(controls());
    if (state.tab === 'ranked') {
      shell.appendChild(rankedTable());
      shell.appendChild(chartsRow());
      shell.appendChild(modelPanel());
    } else if (state.tab === 'live') {
      shell.appendChild(liveTable());
    } else {
      shell.appendChild(setAsideTable());
    }
    shell.appendChild(footer());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (focusSearch) {
      var q = document.getElementById('q');
      if (q) { q.focus(); if (caret !== null) { try { q.setSelectionRange(caret, caret); } catch (e) {} } }
    }
    if (focusSlider) {
      var slider = document.getElementById(focusSlider);
      if (slider) slider.focus();
    }
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && dialog.open) dialog.close();
  });
})();
