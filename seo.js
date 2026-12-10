// SEO tab (seo.html), fed by sync/SeoSync.gs, which pulls Google Search Console and
// GA4 nightly for vnumber.com, 011global.com and globusim.com. One Firestore doc
// per month per collection: {month, cols: JSON header, rows: JSON rows} — the same
// shape as the Reports API pages (reports.js). Collections:
//   mkt_seoDaily    [day, site, clicks, impressions, posw]           Search Console per day
//   mkt_seoPages    [site, page, clicks, impressions, posw]          top pages of the month
//   mkt_seoQueries  [site, query, clicks, impressions, posw]         top queries of the month
//   mkt_seoMarkets  [site, country, device, clicks, impressions, posw]
//   mkt_seoPageCountry [site, country, page, clicks, impressions, posw]  top 25 pages per country (Markets → click a country)
//   mkt_seoGa4      [day, site, channel, sessions, engaged, keyEvents]  GA4 sessions by channel group
//   mkt_seoAi       [site, source, host, page, sessions, engaged, keyEvents]  visits from AI assistants
//   mkt_seoLanding  [site, host, page, channel, sessions, engaged, keyEvents]  GA4 landing pages, all channels
//   mkt_seoDailyType [day, site, type, clicks, impressions, posw] · mkt_seoGa4Type [day, site, type, sessions, engaged, keyEvents]
//                   per page type (Home / Blog / Landing / Site page) — the Overview "Pages" filter swaps these in
//   mkt_vnEnroll    VNUMBER enrollments from ReportsSync (day, …, affiliate, count, amount, credit) — "SEO sales" tab
//   mkt_seoDevice   [site, platform, device, os, source, ptype, sessions, users, newUsers, engaged, keyEvents, purchases, revenue]  GA4 by platform/device
//   mkt_seoFunnel   [site, platform, device, source, ptype, event, users, events]  GA4 users per funnel event → Devices & funnel
//   mkt_seoBingDaily [day, site, clicks, impressions] · mkt_seoBingQueries / mkt_seoBingPages [site, query|page, clicks, impressions, posw]
//                   Bing Webmaster Tools (bingSync in SeoSync.gs; ~6 months of history)
// posw = average position × impressions, so positions can be summed and re-averaged.
// Weekly snapshots (one doc 'latest' each, {cols, rows, syncedAt}):
//   mkt_seoAudit/latest  on-page checks + URL Inspection for top and new pages
//   mkt_seoSpeed/latest  PageSpeed Insights (Lighthouse + field data), mobile and desktop
//   mkt_seoTracking/latest  daily web orders (Reports API) vs GA4 / Google Ads purchases → Alerts' tracking check
// Paid vs organic also reads mkt_markets + mkt_dailyStats (the Ads/Meta syncs), on first open.
// Views (hash): overview · pages · blog · landing · queries · markets · new · technical · speed · ai · devices · paid · alerts
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getFirestore, collection, getDocs, doc, getDoc, setDoc, query, where } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { guard, can } from './access.js?v=202611271127';

const app = initializeApp({
  apiKey: "AIzaSyBVS3csw3_p9T_E_wnEXMhyA6EkPE9VtRY",
  authDomain: "telecom-deals-f155b.firebaseapp.com",
  projectId: "telecom-deals-f155b",
  storageBucket: "telecom-deals-f155b.firebasestorage.app",
  messagingSenderId: "182881118188",
  appId: "1:182881118188:web:9d2f09995f7a1393f942c9"
});
const auth = getAuth(app), db = getFirestore(app);
const ALLOWED = ['@011global.com','@011telecom.com'];
const allowedEmail = e => ALLOWED.some(d => (e || '').toLowerCase().endsWith(d));

const COLLS = { daily: 'mkt_seoDaily', pages: 'mkt_seoPages', queries: 'mkt_seoQueries', markets: 'mkt_seoMarkets', pageCountry: 'mkt_seoPageCountry', ga4: 'mkt_seoGa4', ai: 'mkt_seoAi', landing: 'mkt_seoLanding', dailyType: 'mkt_seoDailyType', ga4Type: 'mkt_seoGa4Type',
  vnEnroll: 'mkt_vnEnroll',   // VNUMBER enrollments (Reports API sync); affiliate seo-* = sale from an SEO page — VNUMBER access only
  seoSales: 'mkt_seoSales',   // SEO-only copy of it (seo-* rows + '__total' count per day) — for SEO users without VNUMBER access
  bingDaily: 'mkt_seoBingDaily', bingQueries: 'mkt_seoBingQueries', bingPages: 'mkt_seoBingPages',
  device: 'mkt_seoDevice', funnel: 'mkt_seoFunnel' };   // Devices & funnel (GA4 platform × device × OS × channel; users per event)
const LATEST = { audit: 'mkt_seoAudit', speed: 'mkt_seoSpeed', tracking: 'mkt_seoTracking' };
// b2b sites (Teligen) stay out of "All sites": they show only when picked in the Site filter.
const SITES = [{ k: 'VNumber', c: '#EE7805' }, { k: '011 Global', c: '#3A6EA5' }, { k: 'GlobuSIM', c: '#6B8E23' }, { k: 'Teligen', c: '#0E7C86', b2b: true }];
const CONSUMER = SITES.filter(s => !s.b2b).map(s => s.k), isB2B = s => SITES.some(x => x.k === s && x.b2b);
const NOT_B2B = new Set(['sales', 'paid']);   // views built on consumer orders / ad accounts: hidden for a b2b site
const SCOLOR = Object.fromEntries(SITES.map(s => [s.k, s.c]));
let VIEWS = [['overview', 'Overview'], ['pages', 'All pages'], ['blog', 'Blog'], ['landing', 'Landing pages'], ['queries', 'Queries'], ['markets', 'Markets'],
  ['new', 'New pages'], ['technical', 'Technical'], ['speed', 'Speed'], ['ai', 'AI search'], ['bing', 'Bing'], ['sales', 'SEO sales'], ['devices', 'Devices & funnel'], ['paid', 'Paid vs organic'], ['alerts', 'Alerts'], ['suggest', 'Suggestions'], ['ideas', 'Blog ideas']];
// The sub-tab bar shows the views in these groups.
const GROUPS = [['Act on', ['suggest', 'ideas', 'alerts']], ['Traffic', ['overview', 'pages', 'blog', 'landing', 'queries', 'markets']], ['Health', ['new', 'technical', 'speed']], ['Channels', ['ai', 'bing']], ['Business', ['sales', 'devices', 'paid']]];
const PRESETS = [[1, 'Last month'], [3, '3 months'], [6, '6 months'], [12, '12 months']];
// Ranking bands on the Queries tab (by average position).
const BANDS = [['top', 'Top 3', 0, 3.5, 'var(--good)'], ['p1', 'Positions 4–10', 3.5, 10.5, 'var(--slate)'], ['p2', 'Page 2 (11–20)', 10.5, 20.5, 'var(--brand)'], ['deep', 'Beyond 20', 20.5, Infinity, 'var(--fg3)']];
// Where a position sits on a #1–#20 track, as a percentage.
const posAt = p => ((Math.min(Math.max(p, 1), 20) - 1) / 19 * 100).toFixed(1) + '%';
const posBar = (p, color) => isFinite(p) && p > 0 ? `<span class="posbar" aria-hidden="true"><span class="top3"></span><i style="left:${posAt(p)}${color ? ';border-color:' + color : ''}"></i></span>` : '';
const FOCUS = new Set(['usa', 'can', 'bra', 'isr', 'gbr', 'nld', 'mex', 'arg', 'ury', 'col']);   // diaspora focus markets
const BRAND_RE = /v\s?numbers?|\b011\b|zero eleven|globu\s?sim|teligen/i;
const QUESTION_RE = /^(how|what|which|where|why|when|who|can|could|does|do|is|are|should|will|best|cheapest)\b|\?|\bvs\.?\b/i;
const STAGING_RE = /(^|[.-])(sta|stg|staging|dev|test|qa)([.-]|$)/i;
const COUNTRY = { usa: 'United States', can: 'Canada', bra: 'Brazil', isr: 'Israel', gbr: 'United Kingdom', nld: 'Netherlands', mex: 'Mexico', arg: 'Argentina', ury: 'Uruguay', col: 'Colombia', esp: 'Spain', prt: 'Portugal', fra: 'France', deu: 'Germany', ita: 'Italy', ind: 'India', aus: 'Australia', chl: 'Chile', per: 'Peru', ven: 'Venezuela', zaf: 'South Africa', phl: 'Philippines', che: 'Switzerland', bel: 'Belgium', irl: 'Ireland', ecu: 'Ecuador', pry: 'Paraguay', bol: 'Bolivia', dom: 'Dominican Republic', pan: 'Panama', cri: 'Costa Rica', gtm: 'Guatemala', zzz: 'Unknown' };

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
const MN = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const monthName = k => { const [y, m] = k.split('-'); return MN[+m - 1] + ' ' + y; };
const N = v => Math.round(v || 0).toLocaleString('en-US');
const P = v => isFinite(v) ? (v * 100).toFixed(1) + '%' : '—';
const POS = v => isFinite(v) && v > 0 ? v.toFixed(1) : '—';
function delta(cur, prev){
  if (!prev) return '<span class="delta">—</span>';
  const d = (cur - prev) / prev;
  return `<span class="delta ${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d * 100).toFixed(1)}%</span>`;
}
// Position: lower is better, so a drop in the number is an improvement (shown as ▲).
function deltaPos(cur, prev){
  if (!(cur > 0) || !(prev > 0)) return '<span class="delta">—</span>';
  const d = prev - cur;
  return `<span class="delta ${d >= 0 ? 'up' : 'down'}" title="Positions ${d >= 0 ? 'gained' : 'lost'}">${d >= 0 ? '▲' : '▼'} ${Math.abs(d).toFixed(1)}</span>`;
}
// A page label that opens the live page in a new tab (plain text if it isn't a web address).
const plink = (url, text) => /^https?:\/\//i.test(String(url))
  ? `<a class="plink" href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>` : esc(text);
const siteDot = s => `<span class="mk" style="background:${SCOLOR[s] || '#888'}"></span>`;

// ── Loading ──
async function load(coll){
  const snap = await getDocs(collection(db, coll));
  const months = {}; let synced = null;
  snap.forEach(d => {
    const x = d.data(), cols = JSON.parse(x.cols || '[]'), rows = JSON.parse(x.rows || '[]');
    months[x.month || d.id] = rows.map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]])));
    if (x.syncedAt && (!synced || x.syncedAt > synced)) synced = x.syncedAt;
  });
  return { months, synced };
}
async function loadLatest(coll){
  const d = await getDoc(doc(db, coll, 'latest'));
  if (!d.exists()) return { rows: [], synced: null };
  const x = d.data(), cols = JSON.parse(x.cols || '[]');
  return { rows: JSON.parse(x.rows || '[]').map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]]))), synced: x.syncedAt || null };
}
async function loadAll(get, getLatest){
  const names = Object.keys(COLLS), lnames = Object.keys(LATEST);
  const [got, lat] = await Promise.all([Promise.all(names.map(n => n === 'vnEnroll' || n === 'seoSales' ? get(COLLS[n]).catch(() => ({ months: {}, synced: null })) : get(COLLS[n]))), Promise.all(lnames.map(n => getLatest(LATEST[n]).catch(e => { console.warn(n, e); return { rows: [], synced: null }; })))]);
  const out = Object.fromEntries(names.map((n, i) => [n, got[i]]));
  lnames.forEach((n, i) => out[n] = lat[i]);
  return out;
}
// Paid media from the Ads / Meta syncs: daily cost per market, converted to USD; brand 'vnumber' → VNumber, else 011 Global.
async function loadPaid(since){
  const [ms, ds] = await Promise.all([getDocs(collection(db, 'mkt_markets')), getDocs(query(collection(db, 'mkt_dailyStats'), where('date', '>=', since)))]);
  const markets = []; ms.forEach(d => markets.push({ id: d.id, ...d.data() }));
  const stats = []; ds.forEach(d => { const x = d.data(); stats.push({ marketId: x.marketId, platform: x.platform, date: x.date, cost: x.cost, clicks: x.clicks, conversions: x.conversions }); });
  return { markets, stats };
}
function paidRows(p){
  const m = Object.fromEntries((p.markets || []).map(x => [x.id, x]));
  return (p.stats || []).map(r => { const mk = m[r.marketId] || {}; return { day: r.date, site: mk.brand === 'vnumber' ? 'VNumber' : '011 Global', platform: r.platform === 'meta' ? 'Meta' : 'Google Ads', usd: (+r.cost || 0) * (mk.usdRate || 1), clicks: +r.clicks || 0, conversions: +r.conversions || 0 }; });
}

// Suggestions (seo-suggestions skill, weekly): mkt_seoSuggestions/latest {generatedAt, month, summary, items: JSON};
// the team's Done / Dismissed marks live in mkt_seoSuggestStatus/{suggestion id} so they survive the next run.
let saveStatus = async () => {}, whoAmI = '';
async function loadSuggest(){
  const out = { items: [], status: {} };
  const d = await getDoc(doc(db, 'mkt_seoSuggestions', 'latest')).catch(e => { console.warn('suggestions', e); return null; });
  if (d && d.exists()) { const x = d.data(); try { out.items = JSON.parse(x.items || '[]'); } catch { out.items = []; } out.generatedAt = x.generatedAt; out.month = x.month; out.summary = x.summary; }
  // Blog ideas (same weekly run): mkt_seoBlogIdeas/latest; Done / Dismissed marks share mkt_seoSuggestStatus (ids never clash: keys start "idea:")
  out.ideas = { items: [] };
  const bi = await getDoc(doc(db, 'mkt_seoBlogIdeas', 'latest')).catch(e => { console.warn('blog ideas', e); return null; });
  if (bi && bi.exists()) { const x = bi.data(); try { out.ideas.items = JSON.parse(x.items || '[]'); } catch {} out.ideas.generatedAt = x.generatedAt; out.ideas.month = x.month; out.ideas.summary = x.summary; }
  (await getDocs(collection(db, 'mkt_seoSuggestStatus')).catch(() => null))?.forEach(s => { out.status[s.id] = s.data(); });
  return out;
}

// Local-only preview (?preview on localhost): no sign-in; reads gitignored preview-data/<coll>.json.
const LOCAL_PREVIEW = ['localhost','127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).has('preview');

// "Paid vs organic" reads ad spend: shown only with Paid media access. "SEO sales" is for everyone with SEO
// access: with VNUMBER access it reads all enrollments, otherwise the SEO-only copy (mkt_seoSales).
let FULL_SALES = false;
function limitViews(acc){
  FULL_SALES = can(acc, 'vnumber');
  VIEWS = VIEWS.filter(([v]) => !(v === 'paid' && !can(acc, 'paid')));
}

export async function initSeo(){
  const gate = html => { $('app').hidden = true; const g = $('gate'); g.hidden = false; g.innerHTML = html; };
  $('signout').onclick = async () => { await signOut(auth); location.href = 'index.html'; };
  if (LOCAL_PREVIEW) {
    $('user-display').textContent = 'Local preview';
    const pacc = await guard(null, null, () => { location.search = ''; });
    if (!pacc) return;
    limitViews(pacc);
    const pf = (c, empty) => fetch(`preview-data/${c}.json`).then(r => r.json()).catch(() => empty);
    whoAmI = 'preview';
    Promise.all([loadAll(c => pf(c, { months: {} }), c => pf(c, { rows: [] })), pf('mkt_seoSuggestions', { items: [] }), pf('mkt_seoBlogIdeas', { items: [] })])
      .then(([d, sg, bi]) => {
        d.suggest = { ...sg, ideas: bi, status: {} };   // preview: Done / Dismiss marks stay in this tab only
        saveStatus = async (id, rec) => { d.suggest.status[id] = rec; };
        $('gate').hidden = true; $('app').hidden = false; start(d, () => pf('seo_paid', { markets: [], stats: [] }));
      });
    return;
  }
  onAuthStateChanged(auth, async user => {
    if (!user || !allowedEmail(user.email)) {
      gate(`<h1>Sign in to continue</h1><p>SEO figures are for 011 Global and 011 Telecom staff. Sign in on the marketing dashboard, then come back here.</p><a class="btn primary" href="index.html">Go to sign in</a>`);
      return;
    }
    $('user-display').textContent = user.displayName || user.email;
    gate('<p>Loading…</p>');
    const acc = await guard(db, user, async () => { await signOut(auth); location.href = 'index.html'; });
    if (!acc) return;
    limitViews(acc);
    try {
      const [data, sg] = await Promise.all([loadAll(load, loadLatest), loadSuggest()]);
      data.suggest = sg; whoAmI = user.email;
      saveStatus = (id, rec) => setDoc(doc(db, 'mkt_seoSuggestStatus', id), rec);
      if (!Object.keys(data.daily.months).length) { gate('<h1>SEO</h1><p>No data yet. It arrives from the nightly Search Console and GA4 sync (sync/SeoSync.gs).</p>'); return; }
      $('gate').hidden = true; $('app').hidden = false;
      start(data, loadPaid);
    } catch (e) {
      console.error(e);
      gate(`<h1>SEO could not load</h1><p>${/permission|insufficient/i.test(e.message || '') ? 'Firestore refused access. The security rules need to allow signed-in staff to read the mkt_seo* collections.' : 'Something went wrong while loading. Reload the page to try again.'}</p>`);
    }
  });
}

// ── Helpers on rows ──
function gscAgg(rows, keyf){
  const m = new Map();
  rows.forEach(r => {
    const k = keyf(r); let a = m.get(k);
    if (!a) { a = { k, r, clicks: 0, impressions: 0, posw: 0 }; m.set(k, a); }
    a.clicks += +r.clicks || 0; a.impressions += +r.impressions || 0; a.posw += +r.posw || 0;
  });
  return m;
}
const tot = rows => { const a = { clicks: 0, impressions: 0, posw: 0 }; rows.forEach(r => { a.clicks += +r.clicks || 0; a.impressions += +r.impressions || 0; a.posw += +r.posw || 0; }); return a; };
const ctr = a => a && a.impressions ? a.clicks / a.impressions : NaN;
const pos = a => a && a.impressions ? a.posw / a.impressions : NaN;
const sum = (rows, f) => rows.reduce((s, r) => s + (+r[f] || 0), 0);

const isLpHost = u => { try { return /^lp[.-]/i.test(new URL(u).host); } catch { return false; } };
function pageType(url){
  let p; try { p = new URL(url).pathname.toLowerCase(); } catch { p = String(url).toLowerCase(); }
  if (/^\/([a-z]{2}(-[a-z]{2})?\/?)?$/.test(p)) return 'Home';
  if (/\/(blogs?|news|articles?|posts?|guides?)(\/|$)/.test(p)) return 'Blog';   // VNumber uses /blogs/
  if (/\/(lp|landing|go|promo|offers?)(\/|$)/.test(p) || isLpHost(url)) return 'Landing';
  return 'Site page';
}

// Language of a page: a code in the path (/pt/, /es-mx/) or ?lang=, else guessed from the slug words.
const LANGS = { en: 'English', es: 'Spanish', pt: 'Portuguese', he: 'Hebrew', iw: 'Hebrew', fr: 'French', de: 'German', it: 'Italian', ru: 'Russian', ar: 'Arabic' };
const LANG_WORDS = {
  Spanish: 'como cómo para que qué mi mis tu tus sin el los las del desde mejor mejores por una uno celular número numero llamadas recibir puedo hacer tener cuando dónde donde perder pierdo seguridad mensajes códigos codigos',
  Portuguese: 'sem você voce seu sua do da dos das não nao uma brasileiro brasil celular número numero ligações ligacoes receber posso fazer ter quando onde perder segurança mensagens códigos chip',
  English: 'how to the your you for with best what why get abroad number phone calls receive can do have when where lose security messages codes without and',
};
function langOf(url){
  let x; try { x = new URL(url); } catch { return { lang: 'Unknown', guess: true }; }
  const segs = x.pathname.toLowerCase().split('/').filter(Boolean);
  const code = (segs.find(sg => /^[a-z]{2}(-[a-z]{2})?$/.test(sg) && LANGS[sg.slice(0, 2)]) || x.searchParams.get('lang') || '').slice(0, 2).toLowerCase();
  if (LANGS[code]) return { lang: LANGS[code], guess: false };
  const slug = decodeURIComponent(segs[segs.length - 1] || '');
  if (/[\u0590-\u05FF]/.test(slug)) return { lang: 'Hebrew', guess: true };
  const words = slug.split(/[-_]+/), score = {};
  Object.entries(LANG_WORDS).forEach(([l, list]) => { const set = new Set(list.split(' ')); score[l] = words.filter(w => set.has(w)).length; });
  const best = Object.entries(score).sort((a, b) => b[1] - a[1]);
  return best[0][1] > 0 && best[0][1] > best[1][1] ? { lang: best[0][0], guess: true } : { lang: 'Unknown', guess: true };
}

function start(data, getPaid){
  const keys = [...new Set(Object.values(data).flatMap(d => Object.keys(d.months || {})))].sort();
  if (!keys.length) { $('app').innerHTML = '<p class="empty">No data yet.</p>'; return; }
  const today = new Date().toISOString().slice(0, 7);
  const st = { from: keys[keys.length - 1], to: keys[keys.length - 1], site: '', ptype: '', brand: 'nonbrand', q: { pages: '', queries: '', blog: '' }, blang: '', open: {}, metric: 'clicks', strategy: 'mobile', lpOnly: 'yes', paid: null, paidErr: '', country: '', otype: '', hideSite: {}, band: '', sort: {}, stype: '', sstat: 'open', ilang: '', ikind: '', istat: 'open', dsrc: '', dptype: '', fseg: '', smetric: '' };
  if (st.to === today && keys.length > 1) st.from = st.to = keys[keys.length - 2];   // default: last full month
  const lastFull = st.to, iLast = keys.indexOf(lastFull);
  const presetFrom = n => keys[Math.max(0, iLast - n + 1)];
  const synced = Object.values(data).map(d => d.synced).filter(Boolean).sort().pop();
  $('srcnote').textContent = synced ? 'Synced ' + new Date(synced).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' from Search Console and GA4' : '';

  const view = () => { const v = (location.hash.match(/^#\/(\w+)/) || [])[1]; return VIEWS.some(x => x[0] === v) ? v : 'overview'; };
  const vlabel = Object.fromEntries(VIEWS);
  $('views').innerHTML = GROUPS.map(([g, vs]) => {
    const items = vs.filter(v => vlabel[v]);
    return items.length ? `<div class="vgroup"><span class="vg">${g}</span>${items.map(v => `<a href="#/${v}" data-v="${v}">${vlabel[v]}</a>`).join('')}</div>` : '';
  }).join('');

  const opt = (v, l, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(l)}</option>`;
  $('filters').innerHTML =
    `<div class="f"><span class="lbl">Period</span><div class="seg" role="group" id="preset">${PRESETS.map(([n, l]) => `<button type="button" data-preset="${n}">${l}</button>`).join('')}</div></div>
     <div class="f"><label for="from">From</label><select id="from">${keys.map(k => opt(k, monthName(k), k === st.from)).join('')}</select></div>
     <div class="f"><label for="to">To</label><select id="to">${keys.map(k => opt(k, monthName(k) + (k === today ? ' (so far)' : ''), k === st.to)).join('')}</select></div>
     <div class="f"><span class="lbl">Site</span><div class="seg" role="group" id="site">${[['', 'All sites'], ...SITES.map(s => [s.k, s.k])].map(([v, l]) => `<button type="button" data-site="${esc(v)}" aria-pressed="${st.site === v}"${isB2B(v) ? ' class="b2b" title="B2B: not included in All sites"' : ''}>${esc(l)}${isB2B(v) ? ' <small>B2B</small>' : ''}</button>`).join('')}</div></div>
     <div class="f" id="otype-f" hidden><span class="lbl">Pages</span><div class="seg" role="group" id="otype" title="Organic figures for these pages only (GA4 counted by landing page)">${[['', 'All pages'], ['Home', 'Home'], ['Blog', 'Blog'], ['Landing', 'Landing'], ['Site page', 'Other']].map(([v, l]) => `<button type="button" data-otype="${v}" aria-pressed="${st.otype === v}">${l}</button>`).join('')}</div></div>`;
  $('from').onchange = e => { st.from = e.target.value; if (st.from > st.to) { st.to = st.from; $('to').value = st.to; } render(); };
  $('to').onchange = e => { st.to = e.target.value; if (st.to < st.from) { st.from = st.to; $('from').value = st.from; } render(); };
  $('preset').querySelectorAll('button').forEach(b => b.onclick = () => {
    st.from = presetFrom(+b.dataset.preset); st.to = lastFull; $('from').value = st.from; $('to').value = st.to; render();
  });
  $('otype').querySelectorAll('button').forEach(b => b.onclick = () => {
    st.otype = b.dataset.otype; $('otype').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); render();
  });
  $('site').querySelectorAll('button').forEach(b => b.onclick = () => {
    st.site = b.dataset.site; $('site').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); render();
  });
  window.addEventListener('hashchange', () => render());

  const charts = [];
  // A view sets its own top figures with setKpis([{ l, v, d?, note?, bad? }]); the first is the lead card.
  let viewKpis = null;
  const setKpis = list => { viewKpis = list.filter(Boolean).map((k, i) => ({ ...k, lead: i === 0 })); };
  function render(focusId){
    viewKpis = null;
    charts.splice(0).forEach(c => c.destroy());
    if (isB2B(st.site) && NOT_B2B.has(view())) { location.hash = '#/overview'; return; }   // hashchange renders again
    const v = view();
    $('views').querySelectorAll('a').forEach(a => { a.style.display = isB2B(st.site) && NOT_B2B.has(a.dataset.v) ? 'none' : ''; });
    $('views').querySelectorAll('a').forEach(a => { a.classList.toggle('active', a.dataset.v === v); a.toggleAttribute('aria-current', a.dataset.v === v); });
    $('preset').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', st.to === lastFull && st.from === presetFrom(+b.dataset.preset)));
    const inRange = keys.filter(k => k >= st.from && k <= st.to), n = inRange.length, i0 = keys.indexOf(st.from);
    const prevKeys = i0 - n >= 0 ? keys.slice(i0 - n, i0) : [];
    const passSite = r => st.site ? r.site === st.site : !isB2B(r.site);
    const rowsOf = (name, ks) => ks.flatMap(k => (data[name].months[k] || [])).filter(name === 'vnEnroll' || name === 'seoSales' ? () => !st.site || st.site === 'VNumber' : passSite);
    const C = {}, Pv = {};
    Object.keys(COLLS).forEach(name => { C[name] = rowsOf(name, inRange); Pv[name] = rowsOf(name, prevKeys); });
    // Overview "Pages" filter: swap in the per-page-type series so the KPIs, chart and site table all follow it.
    $('otype-f').hidden = v !== 'overview';
    const hasType = Object.keys(data.dailyType?.months || {}).length > 0, ftype = v === 'overview' && st.otype && hasType ? st.otype : '';
    if (ftype) [C, Pv].forEach(X => {
      X.daily = X.dailyType.filter(r => r.type === ftype);
      X.ga4 = X.ga4Type.filter(r => r.type === ftype).map(r => ({ ...r, channel: 'Organic Search' }));
      X.ai = X.ai.filter(r => pageType('https://' + r.host + r.page) === ftype);
    });
    const hasPrev = prevKeys.length > 0;
    const period = n === 1 ? monthName(st.from) : monthName(st.from) + ' – ' + monthName(st.to);
    const prevLabel = hasPrev ? (prevKeys.length === 1 ? monthName(prevKeys[0]) : monthName(prevKeys[0]) + ' – ' + monthName(prevKeys[prevKeys.length - 1])) : '';
    $('sub').textContent = (st.site || 'All sites') + (ftype ? ' · ' + (ftype === 'Site page' ? 'Other pages' : ftype + ' pages') : '') + ' · ' + period + (inRange.includes(today) ? ' (so far)' : '') + (prevLabel ? ' · compared with ' + prevLabel : '');

    // KPI strip (every view)
    const tc = tot(C.daily), tp = tot(Pv.daily);
    const org = rows => sum(rows.filter(r => r.channel === 'Organic Search'), 'sessions');
    const orgK = rows => sum(rows.filter(r => r.channel === 'Organic Search'), 'keyEvents');
    // Queries has its own figures (brand split, page 1, striking distance, questions); every other view shares these.
    const qStats = rows => {
      const o = { nb: 0, b: 0, n: 0, p1: 0, strike: 0, qq: 0 };
      gscAgg(rows, r => r.site + '|' + r.query).forEach(a => {
        const br = BRAND_RE.test(a.r.query), p = pos(a);
        if (br) o.b += a.clicks; else { o.nb += a.clicks; o.n++; if (p < 10.5) o.p1++; if (p >= 4 && p <= 20 && a.impressions >= 20) o.strike++; }
        if (QUESTION_RE.test(a.r.query)) o.qq++;
      });
      return o;
    };
    const qc = v === 'queries' ? qStats(C.queries) : null, qp = qc ? qStats(Pv.queries) : null;
    if (qc) setKpis([
      { l: 'Non-brand clicks', v: N(qc.nb), d: delta(qc.nb, qp.nb), lead: true, note: hasPrev ? 'prior ' + N(qp.nb) : '' },
      { l: 'Non-brand share', v: P(qc.nb / (qc.nb + qc.b)), d: delta(qc.nb / (qc.nb + qc.b), qp.nb / (qp.nb + qp.b)) },
      { l: 'Brand clicks', v: N(qc.b), d: delta(qc.b, qp.b) },
      { l: 'Non-brand on page 1', v: N(qc.p1) + ' <small>of ' + N(qc.n) + '</small>', d: delta(qc.p1, qp.p1) },
      { l: 'Striking distance', v: N(qc.strike), d: delta(qc.strike, qp.strike) },
      { l: 'Question searches', v: N(qc.qq), d: delta(qc.qq, qp.qq) },
    ]);
    const noGa4 = !!st.site && !C.ga4.length && !Pv.ga4.length;   // a site without GA4 yet (Teligen)
    const kpis = [
      { l: 'Clicks from Google', v: N(tc.clicks), d: delta(tc.clicks, tp.clicks), lead: true, spark: true },
      { l: 'Impressions', v: N(tc.impressions), d: delta(tc.impressions, tp.impressions) },
      { l: 'CTR', v: P(ctr(tc)), d: delta(ctr(tc), ctr(tp)) },
      { l: 'Avg position', v: POS(pos(tc)), d: deltaPos(pos(tc), pos(tp)) },
      ...(noGa4 ? [{ l: 'GA4', v: '—', note: st.site + ': GA4 not connected yet (visits and leads appear once its tag is live)' }] : [
      { l: 'Organic sessions (GA4)', v: N(org(C.ga4)), d: delta(org(C.ga4), org(Pv.ga4)) },
      { l: 'Organic conversions', v: N(orgK(C.ga4)), d: delta(orgK(C.ga4), orgK(Pv.ga4)) },
      { l: 'Organic conv. rate', v: P(orgK(C.ga4) / org(C.ga4)), d: delta(orgK(C.ga4) / org(C.ga4), orgK(Pv.ga4) / org(Pv.ga4)) },
      { l: 'AI assistant visits', v: N(sum(C.ai, 'sessions')), d: delta(sum(C.ai, 'sessions'), sum(Pv.ai, 'sessions')) }]),
    ];
    // Lead card: clicks with a daily sparkline (Search Console, all sites in the selection).
    const dayClicks = new Map(); C.daily.forEach(r => dayClicks.set(r.day, (dayClicks.get(r.day) || 0) + (+r.clicks || 0)));
    const spark = [...dayClicks.keys()].sort().map(d => dayClicks.get(d));
    let sparkSvg = '';
    if (spark.length > 1) {
      const hi = Math.max(...spark), lo = Math.min(...spark), rng = hi - lo || 1;
      const pts = spark.map((y, i) => (i * 300 / (spark.length - 1)).toFixed(1) + ',' + (54 - (y - lo) / rng * 48).toFixed(1)).join(' ');
      sparkSvg = `<svg class="spark" viewBox="0 0 300 56" preserveAspectRatio="none" aria-hidden="true"><polygon points="0,56 ${pts} 300,56"></polygon><polyline points="${pts}" vector-effect="non-scaling-stroke"></polyline></svg>`;
    }


    const ctx = { C, Pv, hasPrev, inRange, prevKeys, hasType, ftype };
    const al = alertList(ctx), high = al.filter(a => a.sev === 'High').length;
    const at = $('views').querySelector('[data-v="alerts"]'); at.innerHTML = 'Alerts' + (al.length ? ` <span class="pill ${high ? 'p-loss' : 'p-low'}">${al.length}</span>` : '');
    ctx.alerts = al;
    const sgOpen = (data.suggest?.items || []).filter(i => passSite(i) && (data.suggest.status[i.id]?.status || 'open') === 'open');
    const sgt = $('views').querySelector('[data-v="suggest"]');
    if (sgt) sgt.innerHTML = 'Suggestions' + (sgOpen.length ? ` <span class="pill ${sgOpen.some(i => i.impact === 'High') ? 'p-new' : 'p-low'}">${sgOpen.length}</span>` : '');
    const biOpen = (data.suggest?.ideas?.items || []).filter(i => passSite(i) && (data.suggest.status[i.id]?.status || 'open') === 'open');
    const bit = $('views').querySelector('[data-v="ideas"]');
    if (bit) bit.innerHTML = 'Blog ideas' + (biOpen.length ? ` <span class="pill p-low">${biOpen.length}</span>` : '');
    $('body').innerHTML = ({ overview, pages, blog, landing, queries, markets, new: newPages, technical, speed, ai, bing, sales, devices, paid, alerts, suggest, ideas })[v](ctx);
    $('kpis').innerHTML = (viewKpis || kpis).map(k => k.lead
      ? `<div class="kpi lead${k.spark ? '' : ' solo'}"><div class="kh"><span class="lbl">${esc(k.l)}</span>${hasPrev && k.d ? k.d : ''}</div><span class="v${k.bad ? ' bad' : ''}">${k.v}</span>${k.spark ? sparkSvg : ''}<span class="kn">${k.spark ? (spark.length ? 'Daily clicks · ' + period : '') + (hasPrev ? ' · prior ' + N(tp.clicks) : '') : esc(k.note || '')}</span></div>`
      : `<div class="kpi"><span class="lbl">${esc(k.l)}</span><span class="v${k.bad ? ' bad' : ''}">${k.v}</span>${hasPrev && k.d ? k.d : ''}${k.note ? `<span class="kn">${esc(k.note)}</span>` : ''}</div>`).join('');
    $('body').querySelectorAll('[data-more]').forEach(b => b.onclick = () => { st.open[b.dataset.more] = !st.open[b.dataset.more]; render(); });
    $('body').querySelectorAll('[data-seg]').forEach(b => b.onclick = () => { st[b.dataset.seg] = b.dataset.val; render(); });
    $('body').querySelectorAll('select[data-segsel]').forEach(x => x.onchange = () => { st[x.dataset.segsel] = x.value; render(); });
    $('body').querySelectorAll('[data-go]').forEach(b => b.onclick = () => { location.hash = '#/' + b.dataset.go; });
    $('body').querySelectorAll('[data-sort]').forEach(b => b.onclick = () => {
      const [id, i] = b.dataset.sort.split(':'), cur = st.sort[id], col = +i;
      // first click: the column's natural order (high first, position low first); next click reverses
      const nat = b.dataset.asc === '1';
      st.sort[id] = cur && cur.i === col ? { i: col, asc: !cur.asc } : { i: col, asc: nat };
      render();
    });
    $('body').querySelectorAll('[data-hide]').forEach(b => b.onclick = () => { st.hideSite[b.dataset.hide] = !st.hideSite[b.dataset.hide]; render(); });
    $('body').querySelectorAll('[data-sact]').forEach(b => b.onclick = async () => {
      const [id, status] = b.dataset.sact.split(':'), item = [...(data.suggest.items || []), ...(data.suggest.ideas?.items || [])].find(i => i.id === id);
      const rec = { status, by: whoAmI, at: new Date().toISOString(), key: item?.key || '', title: item?.title || '' };
      b.disabled = true;
      try { await saveStatus(id, rec); data.suggest.status[id] = rec; render(); }
      catch (e) { console.error(e); b.disabled = false; b.textContent = 'Could not save'; b.title = /permission|insufficient/i.test(e.message || '') ? 'Firestore rules do not allow this yet (mkt_seoSuggestStatus write).' : e.message; }
    });
    $('body').querySelectorAll('[data-band]').forEach(b => b.onclick = () => { st.band = st.band === b.dataset.band ? '' : b.dataset.band; render(); });
    $('body').querySelectorAll('input[data-q]').forEach(inp => inp.oninput = () => { st.q[inp.dataset.q] = inp.value; render(inp.id); });
    $('body').querySelectorAll('[data-country]').forEach(b => b.onclick = () => {
      st.country = st.country === b.dataset.country ? '' : b.dataset.country; render();
      if (st.country) $('cpages')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('body').querySelectorAll('[data-find]').forEach(li => li.onclick = () => { st.q.pages = li.dataset.find; render(); });
    $('body').querySelectorAll('[data-find-q]').forEach(li => li.onclick = () => { st.q.queries = li.dataset.findQ; st.band = ''; render(); });
    ctx.after && ctx.after.forEach(f => f());
    if (focusId) { const el = $(focusId); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
  }

  // A ranked table with "Show all"; cols: [{l, f(row) → html, t?(row) → title, s?(row) → sort value, asc?: sort low first}]
  // Columns with s sort when their header is clicked (again: reverse).
  function table(id, title, note, cols, list, opts = {}){
    const so = st.sort[id];
    if (so && cols[so.i]?.s) { const f = cols[so.i].s, dir = so.asc ? 1 : -1; list = list.slice().sort((a, b) => ((f(a) ?? Infinity) - (f(b) ?? Infinity)) * dir || b.clicks - a.clicks); }
    const lim = opts.limit || 15, open = st.open[id], shown = open ? list : list.slice(0, lim);
    const th = (c, i) => {
      if (!c.s) return `<th${c.left ? ' class="tx"' : ''}>${esc(c.l)}</th>`;
      const on = so && so.i === i, sort = on ? (so.asc ? 'ascending' : 'descending') : 'none';
      return `<th aria-sort="${sort}"><button type="button" class="thb${on ? ' on' : ''}" data-sort="${id}:${i}" data-asc="${c.asc ? 1 : 0}">${esc(c.l)}<span aria-hidden="true">${on ? (so.asc ? ' ↑' : ' ↓') : ''}</span></button></th>`;
    };
    return `<section class="panel"${opts.wide ? ' style="grid-column:1/-1"' : ''}><div class="ph"><h2>${esc(title)}</h2><p class="note">${esc(note)}</p></div>${opts.tools || ''}
      <div class="tbl"><table><thead><tr>${cols.map(th).join('')}</tr></thead>
      <tbody>${shown.length ? shown.map(r => `<tr>${cols.map((c, i) => `<td${i === 0 ? ` class="name" title="${esc(c.t ? c.t(r) : '')}"` : c.left ? ' class="tx"' : c.cls && c.cls(r) ? ` class="${c.cls(r)}"` : ''}>${c.f(r)}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${cols.length}" class="empty">Nothing for this selection</td></tr>`}</tbody></table></div>
      ${list.length > lim ? `<button class="more" type="button" data-more="${id}">${open ? 'Show top ' + lim : 'Show all ' + list.length.toLocaleString('en-US')}</button>` : ''}</section>`;
  }
  const seg = (key, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-seg="${key}" data-val="${v}" aria-pressed="${st[key] === v}">${l}</button>`).join('')}</div>`;
  const gscCols = (hasPrev, prevMap, label) => [
    { l: 'Clicks', f: a => N(a.clicks), s: a => a.clicks }, { l: 'Impressions', f: a => N(a.impressions), s: a => a.impressions },
    { l: 'CTR', f: a => P(ctr(a)), s: a => ctr(a) || 0 },
    { l: 'Position', f: a => `<span class="posc">${posBar(pos(a), SCOLOR[a.r?.site])}${POS(pos(a))}</span>`, s: a => pos(a) || 999, asc: true },
    ...(hasPrev ? [{ l: 'Clicks vs prior', f: a => delta(a.clicks, prevMap.get(a.k)?.clicks || 0), s: a => a.clicks - (prevMap.get(a.k)?.clicks || 0) }] : []),
  ];
  const lineChart = (canvasId, labels, sets, o = {}) => () => {
    const el = $(canvasId); if (!el) return;
    charts.push(new Chart(el, {
      type: 'line', data: { labels, datasets: sets.map(s => ({ ...s, borderWidth: 2, pointRadius: 0, tension: .25, fill: false })) },
      options: { maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: o.legend !== false && sets.length > 1, position: 'top', align: 'start', labels: { boxWidth: 10, boxHeight: 10 } },
          tooltip: { backgroundColor: '#18181B', padding: 10, cornerRadius: 10, boxPadding: 4, usePointStyle: true, callbacks: { label: c => ' ' + c.dataset.label + ': ' + N(c.parsed.y) } } },
        scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 12 } }, y: { beginAtZero: true, ticks: { callback: v => N(v) } } } },
    }));
  };
  const stackChart = (canvasId, labels, sets, pre = '') => () => {
    const el = $(canvasId); if (!el) return;
    charts.push(new Chart(el, {
      type: 'bar', data: { labels, datasets: sets.map(s => ({ ...s, borderRadius: 2, maxBarThickness: 28 })) },
      options: { maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
        plugins: { legend: { display: sets.length > 1, position: 'top', align: 'start', labels: { boxWidth: 10, boxHeight: 10 } },
          tooltip: { backgroundColor: '#18181B', padding: 10, cornerRadius: 10, boxPadding: 4, filter: c => c.parsed.y > 0,
            callbacks: { label: c => ' ' + c.dataset.label + ': ' + pre + N(c.parsed.y), footer: it => 'Total: ' + pre + N(it.reduce((a, c) => a + c.parsed.y, 0)) } } },
        scales: { x: { stacked: true, grid: { display: false }, ticks: { maxTicksLimit: 16 } }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0, callback: v => pre + N(v) } } } },
    }));
  };
  const dayLabel = (ds, multi) => multi ? MN[+ds.slice(5, 7) - 1] + ' ' + +ds.slice(8) : String(+ds.slice(8));

  // ── Overview ──
  function overview(ctx){
    const { C, Pv, hasPrev, inRange } = ctx;
    // Conversions = GA4 key events from Organic Search sessions; clicks / impressions = Search Console.
    const conv = st.metric === 'conversions';
    const src = conv ? C.ga4.filter(r => r.channel === 'Organic Search') : C.daily, fld = conv ? 'keyEvents' : st.metric;
    const days = [...new Set(src.map(r => r.day))].sort();
    const sites = st.site ? [st.site] : CONSUMER;
    const by = {}; src.forEach(r => { const k = r.site + '|' + r.day; by[k] = (by[k] || 0) + (+r[fld] || 0); });
    ctx.after = [lineChart('trend', days.map(d => dayLabel(d, inRange.length > 1)), sites.map(s => ({ label: s, data: days.map(d => by[s + '|' + d] || 0), borderColor: SCOLOR[s], backgroundColor: SCOLOR[s], hidden: !!st.hideSite[s] })), { legend: false })];

    const sc = gscAgg(C.daily, r => r.site), sp = gscAgg(Pv.daily, r => r.site);
    const ga = (rows, s, ch, f) => sum(rows.filter(r => r.site === s && (!ch || r.channel === ch)), f);
    const allClicks = tot(C.daily).clicks;
    // Site chips toggle the lines; one card per site underneath the chart.
    const chips = sites.length > 1 ? sites.map(s => `<button type="button" class="chip" data-hide="${esc(s)}" aria-pressed="${!st.hideSite[s]}"><span class="dot" style="background:${SCOLOR[s]}"></span>${esc(s)}</button>`).join('') : '';
    const cards = `<div class="scards">${sites.map(s => {
      const a = sc.get(s) || { clicks: 0, impressions: 0, posw: 0 }, b = sp.get(s);
      const ses = ga(C.ga4, s, 'Organic Search', 'sessions'), ke = ga(C.ga4, s, 'Organic Search', 'keyEvents');
      return `<div class="scard"><div class="sch"><span>${siteDot(s)}<b>${esc(s)}</b></span>${hasPrev ? delta(a.clicks, b?.clicks || 0) : ''}</div>
        <div class="scv"><b>${N(a.clicks)}</b> clicks</div>
        <dl><div><dt>CTR</dt><dd>${P(ctr(a))}</dd></div><div><dt>Position</dt><dd>${POS(pos(a))}</dd></div><div><dt>Organic sessions</dt><dd>${N(ses)}</dd></div><div><dt>Conversions</dt><dd>${N(ke)}</dd></div></dl>
        ${sites.length > 1 ? `<div class="share" aria-hidden="true"><i style="width:${allClicks ? (a.clicks / allClicks * 100).toFixed(1) : 0}%;background:${SCOLOR[s]}"></i></div><span class="note">${P(a.clicks / allClicks)} of all clicks</span>` : ''}</div>`;
    }).join('')}</div>`;

    // Striking distance: non-brand queries at position 4–20, on a #1–#20 track.
    const strike = [...gscAgg(C.queries, r => r.site + '|' + r.query).values()]
      .filter(a => !BRAND_RE.test(a.r.query) && pos(a) >= 4 && pos(a) <= 20 && a.impressions >= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 6);
    const strikeCard = `<section class="panel"><div class="ph"><h2>Striking distance</h2><button type="button" class="linkbtn" data-go="queries">All queries →</button></div>
      <p class="note">Non-brand queries at position 4–20, most impressions first. The marker is where each one ranks; green is the top 3.</p>
      <div class="strike">${strike.map(a => `<div class="sk"><div class="skh"><span class="skq">${siteDot(a.r.site)}${esc(a.r.query)}</span><span class="note">${N(a.impressions)} impr · ${N(a.clicks)} clicks</span></div>
        ${posBar(pos(a), SCOLOR[a.r.site]).replace('class="posbar"', 'class="posbar wide"')}<div class="tl"><span>#1</span><span>Position ${POS(pos(a))}</span><span>#20</span></div></div>`).join('') || '<p class="empty">Nothing in striking distance for this selection</p>'}</div></section>`;

    const plabel = u => { try { const x = new URL(u); return (st.site ? '' : x.host.replace(/^www\./, '')) + x.pathname; } catch { return u; } };
    const pg = [...gscAgg(ctx.ftype ? C.pages.filter(r => pageType(r.page) === ctx.ftype) : C.pages, r => r.page).values()].sort((a, b) => b.clicks - a.clicks).slice(0, 6);
    const pmax = pg[0]?.clicks || 1;
    const pagesCard = `<section class="panel"><div class="ph"><h2>Top pages</h2><button type="button" class="linkbtn" data-go="pages">All pages →</button></div>
      <ol class="bars">${pg.map(a => `<li><span class="bl">${plink(a.k, plabel(a.k))}<i style="width:${(a.clicks / pmax * 100).toFixed(1)}%;background:${SCOLOR[a.r.site] || 'var(--brand)'}"></i></span><b>${N(a.clicks)}</b><span class="note" title="Average position">#${POS(pos(a))}</span></li>`).join('') || '<li class="empty">No pages</li>'}</ol></section>`;
    const cs = [...gscAgg(C.markets, r => String(r.country).toLowerCase()).values()].sort((a, b) => b.clicks - a.clicks).slice(0, 6), cmax = cs[0]?.clicks || 1;
    const ctyCard = `<section class="panel"><div class="ph"><h2>Where searchers are</h2><button type="button" class="linkbtn" data-go="markets">Markets →</button></div>
      <ol class="cbars">${cs.map(a => `<li><span>${esc(COUNTRY[a.k] || a.k.toUpperCase())}</span><span class="cb" aria-hidden="true"><i style="width:${(a.clicks / cmax * 100).toFixed(1)}%"></i></span><b>${N(a.clicks)}</b></li>`).join('') || '<li class="empty">No country data</li>'}</ol></section>`;

    const chAgg = rows => { const m = new Map(); rows.forEach(r => { const a = m.get(r.channel) || { k: r.channel, sessions: 0, engaged: 0, keyEvents: 0 }; a.sessions += +r.sessions || 0; a.engaged += +r.engaged || 0; a.keyEvents += +r.keyEvents || 0; m.set(r.channel, a); }); return m; };
    const cc = chAgg(C.ga4), cp = chAgg(Pv.ga4), allS = sum(C.ga4, 'sessions');
    const chTbl = table('channels', 'All traffic by channel (GA4)', N(allS) + ' sessions', [
      { l: 'Channel', f: a => esc(a.k) + (a.k === 'Organic Search' ? ' <span class="pill p-new">SEO</span>' : a.k === 'AI Assistant' ? ' <span class="pill p-sleep">GEO</span>' : ''), t: a => a.k },
      { l: 'Sessions', f: a => N(a.sessions) }, { l: 'Share', f: a => P(a.sessions / allS) },
      { l: 'Engaged', f: a => P(a.engaged / a.sessions) }, { l: 'Key events', f: a => N(a.keyEvents) },
      ...(hasPrev ? [{ l: 'vs prior', f: a => delta(a.sessions, cp.get(a.k)?.sessions || 0) }] : []),
    ], [...cc.values()].sort((a, b) => b.sessions - a.sessions), { limit: 10 });

    const typeAgg = gscAgg(C.pages, r => pageType(r.page)), typeAll = tot(C.pages);
    const types = `<section class="panel"><div class="ph"><h2>Clicks by page type</h2><p class="note">Which kinds of pages bring organic traffic</p></div><div class="sstats">${['Home', 'Landing', 'Blog', 'Site page'].map(t => { const a = typeAgg.get(t) || { clicks: 0 }; return `<div class="stat"><span class="lbl">${t === 'Site page' ? 'Other pages' : t}</span><b>${N(a.clicks)}</b><span class="note">${P(a.clicks / typeAll.clicks)} of clicks</span></div>`; }).join('')}</div></section>`;
    const title = ({ clicks: 'Clicks from Google', impressions: 'Impressions in Google results', conversions: 'Conversions from organic search' })[st.metric] + ' per day';
    return `<section class="panel"><div class="ph"><div><h2>${title}</h2><p class="note">${conv ? 'GA4 key events from Organic Search sessions · lags about 1 day' : 'Search Console · data lags about 2 days'}${chips ? ' · click a site to hide its line' : ''}</p></div>
      <div class="tools">${seg('metric', [['clicks', 'Clicks'], ['impressions', 'Impressions'], ['conversions', 'Conversions']])}${chips}</div></div>
      <div class="chart"><canvas id="trend"></canvas></div>${cards}</section>
      <div class="grid2">${ctx.ftype ? '' : strikeCard}<div class="stack">${pagesCard}${ctx.ftype ? '' : ctyCard}</div></div>
      ${types}${ctx.ftype ? '' : chTbl}`;
  }

  // ── Pages ──
  function pages(ctx){
    const { C, Pv, hasPrev } = ctx;
    const cur = gscAgg(C.pages, r => r.page), prev = gscAgg(Pv.pages, r => r.page);
    const label = u => { try { const x = new URL(u); return (st.site ? '' : x.host.replace(/^www\./, '')) + x.pathname + x.search; } catch { return u; } };
    const q = st.q.pages.trim().toLowerCase();
    let list = [...cur.values()].map(a => ({ ...a, type: pageType(a.k), label: label(a.k) }));
    const typeCount = t => list.filter(a => a.type === t).reduce((s, a) => s + a.clicks, 0);
    if (st.ptype) list = list.filter(a => a.type === st.ptype);
    if (q) list = list.filter(a => a.label.toLowerCase().includes(q));
    list.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);

    let movers = '';
    if (hasPrev) {
      const ch = [...new Set([...cur.keys(), ...prev.keys()])].map(k => ({ k, d: (cur.get(k)?.clicks || 0) - (prev.get(k)?.clicks || 0) }))
        .filter(x => !st.ptype || pageType(x.k) === st.ptype);
      const up = ch.filter(x => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 8), dn = ch.filter(x => x.d < 0).sort((a, b) => a.d - b.d).slice(0, 8);
      const li = x => `<li data-find="${esc(label(x.k))}" title="${esc(x.k)}"><span>${esc(label(x.k))}</span><span class="${x.d > 0 ? 'up' : 'down'}">${x.d > 0 ? '+' : '−'}${N(Math.abs(x.d))}</span></li>`;
      movers = `<section class="panel"><div class="ph"><h2>Biggest movers</h2><p class="note">Change in clicks vs prior period · click a page to find it below</p></div>
        <div class="movers"><div><h3>Gaining</h3><ol>${up.map(li).join('') || '<li><span>None</span></li>'}</ol></div><div><h3>Losing</h3><ol>${dn.map(li).join('') || '<li><span>None</span></li>'}</ol></div></div></section>`;
    }
    const tools = `<div class="tools">${seg('ptype', [['', 'All'], ['Home', 'Home'], ['Landing', 'Landing'], ['Blog', 'Blog'], ['Site page', 'Other pages']])}
      <input type="search" id="q-pages" data-q="pages" placeholder="Find a page" value="${esc(st.q.pages)}" aria-label="Find a page"></div>`;
    const prevType = t => [...prev.values()].filter(a => pageType(a.k) === t).reduce((s, a) => s + a.clicks, 0);
    const withClicks = m => [...m.values()].filter(a => a.clicks > 0).length;
    setKpis([
      { l: 'Pages in Google', v: N(cur.size), d: delta(cur.size, prev.size), note: N(withClicks(cur)) + ' with clicks' },
      ...['Home', 'Landing', 'Blog', 'Site page'].map(t => ({ l: (t === 'Site page' ? 'Other pages' : t) + ' clicks', v: N(typeCount(t)), d: delta(typeCount(t), prevType(t)) })),
    ]);
    return movers + table('pages', 'Pages in Google results', `${list.length.toLocaleString('en-US')} pages · Search Console, top pages per site per month`, [
      { l: 'Page', f: a => siteDot(a.r.site) + plink(a.k, a.label), t: a => a.k }, { l: 'Type', f: a => esc(a.type) }, ...gscCols(hasPrev, prev),
    ], list, { limit: 25, tools });
  }

  // ── Queries ──
  function queries(ctx){
    const { C, Pv, hasPrev } = ctx;
    const key = r => r.site + '|' + r.query;
    const cur = gscAgg(C.queries, key), prev = gscAgg(Pv.queries, key);
    const all = [...cur.values()].map(a => ({ ...a, brand: BRAND_RE.test(a.r.query) }));
    const keepQ = q => st.brand === 'brand' ? BRAND_RE.test(q) : st.brand === 'nonbrand' ? !BRAND_RE.test(q) : true;
    const base = all.filter(a => keepQ(a.r.query));
    const inBand = (a, b) => pos(a) >= b[2] && pos(a) < b[3];

    // Ranking bands: how many queries sit at each depth; a click filters the table.
    const bands = BANDS.map(b => { const rs = base.filter(a => inBand(a, b)); return { b, n: rs.length, clicks: rs.reduce((s, a) => s + a.clicks, 0) }; });
    const bn = bands.reduce((s, x) => s + x.n, 0) || 1;
    const scope = st.brand === 'brand' ? 'brand queries' : st.brand === 'nonbrand' ? 'non-brand queries' : 'queries';
    const bandPanel = `<section class="panel"><div class="ph"><div><h2>Where ${scope} rank</h2><p class="note">Click a band to filter the table · page 1 = positions 1–10</p></div></div>
      <div class="bandbar" aria-hidden="true">${bands.map(x => `<i style="width:${(x.n / bn * 100).toFixed(2)}%;background:${x.b[4]}"></i>`).join('')}</div>
      <div class="bands">${bands.map(x => `<button type="button" class="band${st.band === x.b[0] ? ' on' : ''}" data-band="${x.b[0]}" aria-pressed="${st.band === x.b[0]}"><span class="bl"><i style="background:${x.b[4]}"></i>${x.b[1]}</span><b>${N(x.n)} <small>queries</small></b><span class="note">${N(x.clicks)} clicks</span></button>`).join('')}</div></section>`;

    let movers = '';
    if (hasPrev) {
      const ks = new Map(); [...prev.values(), ...cur.values()].filter(a => keepQ(a.r.query)).forEach(a => ks.set(a.k, a.r));
      const ch = [...ks].map(([k, r]) => { const c = cur.get(k), p = prev.get(k); return { r, d: (c?.clicks || 0) - (p?.clicks || 0), pc: pos(c), pp: pos(p) }; });
      const up = ch.filter(x => x.d > 0).sort((a, b) => b.d - a.d).slice(0, 5), dn = ch.filter(x => x.d < 0).sort((a, b) => a.d - b.d).slice(0, 5);
      const li = x => `<li data-find-q="${esc(x.r.query)}" title="${esc(x.r.query)}"><span>${siteDot(x.r.site)}${esc(x.r.query)}</span><span class="mv"><b class="${x.d > 0 ? 'up' : 'down'}">${x.d > 0 ? '+' : '−'}${N(Math.abs(x.d))}</b> <span class="note">pos ${POS(x.pp)} → ${POS(x.pc)}</span></span></li>`;
      movers = `<section class="panel"><div class="ph"><h2>Biggest movers</h2><p class="note">Change in clicks vs prior period · click a query to find it below</p></div>
        <div class="movers"><div><h3>Gaining</h3><ol>${up.map(li).join('') || '<li><span>None</span></li>'}</ol></div><div><h3>Losing</h3><ol>${dn.map(li).join('') || '<li><span>None</span></li>'}</ol></div></div></section>`;
    }

    const qcell = { l: 'Query', f: a => siteDot(a.r.site) + esc(a.r.query), t: a => a.r.query };
    const q = st.q.queries.trim().toLowerCase(), band = BANDS.find(b => b[0] === st.band);
    let list = base;
    if (band) list = list.filter(a => inBand(a, band));
    if (q) list = list.filter(a => a.r.query.toLowerCase().includes(q));
    list = list.slice().sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
    const tools = `<div class="tools">${seg('brand', [['nonbrand', 'Non-brand'], ['brand', 'Brand'], ['', 'All']])}
      ${band ? `<button type="button" class="chip" data-band="${band[0]}" aria-pressed="true" aria-label="Clear the ${esc(band[1])} filter">${esc(band[1])} ✕</button>` : ''}
      <input type="search" id="q-queries" data-q="queries" placeholder="Find a query" value="${esc(st.q.queries)}" aria-label="Find a query"></div>`;
    const note = list.length.toLocaleString('en-US') + ' queries' + (band ? ' · ' + band[1] : '') + ' · click a column to sort · anonymised queries are not reported by Google';
    return bandPanel + movers + table('queries', 'Search queries', note, [qcell, ...gscCols(hasPrev, prev)], list, { limit: 15, tools });
  }

  // ── Markets ──
  function markets(ctx){
    const { C, Pv, hasPrev } = ctx;
    const t = tot(C.markets), tpv = tot(Pv.markets);
    const share = { l: 'Share of clicks', f: a => P(a.clicks / t.clicks) };
    {
      const byC = gscAgg(C.markets, r => String(r.country).toLowerCase()), byP = gscAgg(Pv.markets, r => String(r.country).toLowerCase());
      const ranked = [...byC.values()].sort((a, b) => b.clicks - a.clicks), top = ranked[0];
      const focus = m => [...m.values()].filter(a => FOCUS.has(a.k)).reduce((s, a) => s + a.clicks, 0);
      const mob = rows => sum(rows.filter(r => r.device === 'MOBILE'), 'clicks');
      setKpis([
        { l: 'Clicks by market', v: N(t.clicks), d: delta(t.clicks, tpv.clicks), note: 'Search Console, all countries' },
        { l: 'Countries with clicks', v: N(ranked.filter(a => a.clicks > 0).length), d: delta(ranked.filter(a => a.clicks > 0).length, [...byP.values()].filter(a => a.clicks > 0).length) },
        { l: 'Top country', v: top ? esc(COUNTRY[top.k] || top.k.toUpperCase()) : '—', note: top ? P(top.clicks / t.clicks) + ' of clicks' : '' },
        { l: 'Focus markets share', v: P(focus(byC) / t.clicks), d: delta(focus(byC) / t.clicks, focus(byP) / tpv.clicks), note: 'US, CA, BR, IL, UK, NL, MX, AR, UY, CO' },
        { l: 'Mobile share', v: P(mob(C.markets) / t.clicks), d: delta(mob(C.markets) / t.clicks, mob(Pv.markets) / tpv.clicks), note: 'of clicks' },
      ]);
    }
    const cc = gscAgg(C.markets, r => r.country), cp = gscAgg(Pv.markets, r => r.country);
    const dc = gscAgg(C.markets, r => r.device), dp = gscAgg(Pv.markets, r => r.device);
    const sort = m => [...m.values()].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
    const cname = c => COUNTRY[c] || String(c).toUpperCase();
    const dname = d => ({ DESKTOP: 'Desktop', MOBILE: 'Mobile', TABLET: 'Tablet' }[d] || d);
    // Click a country → the pages its searchers landed on (Search Console page × country, top 25 per country per site).
    const ckey = c => String(c).toLowerCase();
    const countryCell = a => `<button type="button" class="linkbtn${ckey(a.k) === st.country ? ' on' : ''}" data-country="${esc(ckey(a.k))}" aria-expanded="${ckey(a.k) === st.country}">${esc(cname(a.k))}</button>`;
    let detail = '';
    if (st.country) {
      const rows = C.pageCountry.filter(r => ckey(r.country) === st.country);
      const pc = gscAgg(rows, r => r.page), pp = gscAgg(Pv.pageCountry.filter(r => ckey(r.country) === st.country), r => r.page);
      const label = u => { try { const x = new URL(u); return (st.site ? '' : x.host.replace(/^www\./, '')) + x.pathname + x.search; } catch { return u; } };
      const list = [...pc.values()].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
      const ct = tot(rows);
      const note = !data.pageCountry || !Object.keys(data.pageCountry.months).length
        ? 'No page-by-country data yet: run backfill() in the SEO Sync script once to load it'
        : 'Pages Google searchers in ' + cname(st.country) + ' clicked through to · top 25 pages per site per month';
      detail = `<div id="cpages">${table('cpages', 'Pages visited from ' + cname(st.country), note, [
        { l: 'Page', f: a => plink(a.k, label(a.k)), t: a => a.k }, { l: 'Type', f: a => esc(pageType(a.k) === 'Site page' ? 'Other' : pageType(a.k)) },
        ...gscCols(hasPrev, pp), { l: 'Share of country clicks', f: a => P(a.clicks / ct.clicks) },
      ], list, { limit: 25, wide: true, tools: '<div class="tools"><button type="button" class="more" data-country="' + esc(st.country) + '">Close</button></div>' })}</div>`;
    }
    return `${table('countries', 'By country', cc.size + ' countries · where searchers are · click a country to see its pages', [{ l: 'Country', f: countryCell, t: a => cname(a.k) }, ...gscCols(hasPrev, cp), share], sort(cc), { limit: 15 })}
      ${detail}
      ${table('devices', 'By device', 'Search Console', [{ l: 'Device', f: a => esc(dname(a.k)) }, ...gscCols(hasPrev, dp), share], sort(dc))}`;
  }

  // ── AI search (GEO) ──
  function ai(ctx){
    const { C, Pv, hasPrev, inRange } = ctx;
    const allS = sum(C.ga4, 'sessions'), aiS = sum(C.ai, 'sessions'), aiK = sum(C.ai, 'keyEvents');
    const agg = (rows, kf) => { const m = new Map(); rows.forEach(r => { const k = kf(r); const a = m.get(k) || { k, r, sessions: 0, engaged: 0, keyEvents: 0 }; a.sessions += +r.sessions || 0; a.engaged += +r.engaged || 0; a.keyEvents += +r.keyEvents || 0; m.set(k, a); }); return [...m.values()].sort((a, b) => b.sessions - a.sessions); };
    const src = agg(C.ai, r => r.source), srcP = new Map(agg(Pv.ai, r => r.source).map(a => [a.k, a]));
    const lp = agg(C.ai, r => r.host + r.page);
    const staging = lp.filter(a => STAGING_RE.test(a.r.host));
    const qs = [...gscAgg(C.queries.filter(r => QUESTION_RE.test(r.query)), r => r.site + '|' + r.query).values()].sort((a, b) => b.impressions - a.impressions);

    const days = [...new Set(C.ga4.map(r => r.day))].sort(), by = {};
    C.ga4.filter(r => r.channel === 'AI Assistant').forEach(r => by[r.day] = (by[r.day] || 0) + (+r.sessions || 0));
    ctx.after = [lineChart('aitrend', days.map(d => dayLabel(d, inRange.length > 1)), [{ label: 'AI Assistant sessions', data: days.map(d => by[d] || 0), borderColor: '#5A5F86', backgroundColor: '#5A5F86' }])];

    const aiP = sum(Pv.ai, 'sessions'), stagingS = staging.reduce((s, a) => s + a.sessions, 0);
    setKpis([
      { l: 'Visits from AI assistants', v: N(aiS), d: delta(aiS, aiP), note: 'ChatGPT, Perplexity, Gemini, Copilot, Claude…' },
      { l: 'Share of all sessions', v: P(aiS / allS), d: delta(aiS / allS, aiP / sum(Pv.ga4, 'sessions')) },
      { l: 'Key events', v: N(aiK), d: delta(aiK, sum(Pv.ai, 'keyEvents')) },
      { l: 'Engaged', v: P(sum(C.ai, 'engaged') / aiS), d: delta(sum(C.ai, 'engaged') / aiS, sum(Pv.ai, 'engaged') / aiP) },
      { l: 'Assistants sending visits', v: N(src.length) },
      { l: 'Landings on staging', v: N(stagingS), bad: stagingS > 0, note: stagingS ? 'AI links to a test site' : '' },
    ]);
    const stats = '';
    const warn = staging.length ? `<div class="banner">AI assistants are sending visitors to a staging site (${esc([...new Set(staging.map(a => a.r.host))].join(', '))}). Block it from crawlers (noindex / password) and point those links to the live site.</div>` : '';
    const sessCols = [{ l: 'Sessions', f: a => N(a.sessions) }, { l: 'Engaged', f: a => P(a.engaged / a.sessions) }, { l: 'Key events', f: a => N(a.keyEvents) }];
    return stats + warn + `<section class="panel"><div class="ph"><h2>AI Assistant sessions per day</h2><p class="note">GA4 channel group "AI Assistant"</p></div><div class="chart"><canvas id="aitrend"></canvas></div></section>
      <div class="grid2">${table('aisrc', 'By assistant', 'Session source (ChatGPT, Perplexity, Gemini, Copilot, Claude…)', [{ l: 'Source', f: a => esc(a.k), t: a => a.k }, ...sessCols, { l: 'Share', f: a => P(a.sessions / aiS) }, ...(hasPrev ? [{ l: 'vs prior', f: a => delta(a.sessions, srcP.get(a.k)?.sessions || 0) }] : [])], src, { limit: 10 })}
      ${table('ailp', 'Where AI visitors land', 'Landing page (GA4)', [{ l: 'Page', f: a => siteDot(a.r.site) + plink('https://' + a.r.host + a.r.page, a.r.host.replace(/^www\./, '') + a.r.page) + (STAGING_RE.test(a.r.host) ? ' <span class="pill p-loss">staging</span>' : ''), t: a => a.r.host + a.r.page }, ...sessCols], lp, { limit: 10 })}</div>
      ${table('aiq', 'Question-style searches on Google', 'The kind of questions people also ask AI assistants: answer them clearly on the page', [{ l: 'Query', f: a => siteDot(a.r.site) + esc(a.r.query), t: a => a.r.query }, { l: 'Impressions', f: a => N(a.impressions) }, { l: 'Clicks', f: a => N(a.clicks) }, { l: 'Position', f: a => POS(pos(a)) }], qs, { limit: 15, wide: true })}`;
  }

  // ── Shared for the views below ──
  const passSt = r => st.site ? r.site === st.site : !isB2B(r.site);
  const plabel = u => { try { const x = new URL(u); return (st.site ? '' : x.host.replace(/^www\./, '')) + x.pathname + x.search; } catch { return String(u); } };
  const pathOf = u => { try { const x = new URL(u); return x.host.replace(/^www\./, '') + x.pathname; } catch { return String(u); } };
  const pcell = (u, site) => ({ l: 'Page', f: r => siteDot(site(r)) + plink(u(r), plabel(u(r))), t: r => u(r) });
  const pill = (t, c) => `<span class="pill ${c}">${esc(t)}</span>`;
  const panel = (title, note, html) => `<section class="panel"><div class="ph"><h2>${esc(title)}</h2><p class="note">${esc(note)}</p></div>${html}</section>`;
  const stats = list => { setKpis(list.map(([l, v, bad, d, note]) => ({ l, v, bad, d, note }))); return ''; };
  const dateFmt = d => d ? new Date(String(d).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  const daysSince = d => d ? Math.max(0, Math.round((Date.now() - new Date(String(d).slice(0, 10) + 'T12:00:00')) / 864e5)) : NaN;
  const idxCls = r => !r.verdict ? '' : r.verdict === 'PASS' ? 'good' : r.verdict === 'FAIL' ? 'bad' : 'warn';
  const idxText = r => esc(r.coverage || r.verdict || '—');
  const syncedNote = (d, what) => d.synced ? what + ' · checked ' + dateFmt(d.synced) : what;
  const noAudit = what => panel(what, 'Not run yet', `<p class="empty">No results yet. These checks come from the weekly ${what === 'Speed' ? 'speedSync()' : 'auditSync()'} in sync/SeoSync.gs.</p>`);
  const barChart = (canvasId, labels, values, color) => () => {
    const el = $(canvasId); if (!el) return;
    charts.push(new Chart(el, { type: 'bar', data: { labels, datasets: [{ data: values, backgroundColor: color, borderRadius: 3 }] },
      options: { indexAxis: 'y', maintainAspectRatio: false, animation: false, plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => ' ' + N(c.parsed.x) + ' clicks' } } },
        scales: { x: { beginAtZero: true, ticks: { callback: v => N(v) } }, y: { grid: { display: false }, ticks: { callback: function (v) { const s = this.getLabelForValue(v); return s.length > 48 ? s.slice(0, 47) + '…' : s; } } } } } }));
  };

  // ── Blog ──
  function blog(ctx){
    const { C, Pv, hasPrev } = ctx;
    const isBlog = r => pageType(r.page) === 'Blog';
    const cur = gscAgg(C.pages.filter(isBlog), r => r.page), prev = gscAgg(Pv.pages.filter(isBlog), r => r.page);
    const all = [...cur.values()].map(a => ({ ...a, ...langOf(a.k) }));
    const langs = [...new Set(all.map(a => a.lang))].sort((a, b) => (a === 'Unknown') - (b === 'Unknown') || a.localeCompare(b));
    if (st.blang && !langs.includes(st.blang)) st.blang = '';
    const q = st.q.blog.trim().toLowerCase();
    const list = all.filter(a => (!st.blang || a.lang === st.blang) && (!q || decodeURIComponent(plabel(a.k)).toLowerCase().includes(q))).map(a => {
      const p = prev.get(a.k)?.clicks || 0, ps = pos(a), flags = [];
      if (hasPrev && p >= 10 && a.clicks < p * 0.8) flags.push(['Decaying', 'p-loss']);
      if (a.impressions >= 1000 && ctr(a) < 0.01) flags.push(['Low CTR', 'p-low']);
      if (ps >= 11 && ps <= 20) flags.push(['Page 2', 'p-sleep']);
      return { ...a, flags };
    }).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
    const has = f => list.filter(a => a.flags.some(x => x[0] === f)).length;
    const top = list.slice(0, 10);
    ctx.after = [barChart('blogtop', top.map(a => plabel(a.k)), top.map(a => a.clicks), '#EE7805')];
    const tools = `<div class="tools">${seg('blang', [['', 'All languages'], ...langs.map(l => [l, l])])}
      <input type="search" id="q-blog" data-q="blog" placeholder="Find a post" value="${esc(st.q.blog)}" aria-label="Find a post"></div>`;
    const bClicks = list.reduce((s, a) => s + a.clicks, 0), bPrev = [...prev.values()].reduce((s, a) => s + a.clicks, 0);
    return stats([['Blog clicks', N(bClicks), false, delta(bClicks, bPrev)], ['Posts in Google', N(list.length), false, st.blang || q ? '' : delta(list.length, prev.size)], ['Decaying', N(has('Decaying')), has('Decaying') > 0, '', 'clicks down 20%+'], ['Low CTR', N(has('Low CTR')), false, '', 'under 1% on 1,000+ impr'], ['On page 2', N(has('Page 2')), false, '', 'position 11–20']])
      + panel('Top blog posts', 'Organic clicks', `<div class="chart" style="height:${Math.max(160, top.length * 30 + 40)}px"><canvas id="blogtop"></canvas></div>`)
      + table('blog', 'Blog posts in Google Search', 'Language from the URL (/pt/, ?lang=); * = no code in the URL, guessed from its words. Decaying: clicks down over 20% vs prior period. Low CTR: under 1% on 1,000+ impressions. Page 2: position 11–20.', [
        pcell(a => a.k, a => a.r.site), { l: 'Language', f: a => esc(a.lang) + (a.guess && a.lang !== 'Unknown' ? '<span class="note" title="No language code in the URL; guessed from the words in it"> *</span>' : '') },
        ...gscCols(hasPrev, prev), { l: 'Flags', f: a => a.flags.map(([t, c]) => pill(t, c)).join('') || '—' }], list, { limit: 25, tools });
  }

  // ── SEO sales: VNUMBER enrollments whose affiliate tag is seo-* (seo-blog-es, seo-lp-…), tied to blog traffic ──
  function sales(ctx){
    const { C, Pv, hasPrev, inRange } = ctx;
    if (st.site && st.site !== 'VNumber') return panel('SEO sales', 'VNUMBER only', '<p class="empty">Sales tags come from the VNUMBER enrollment report. Choose All sites or VNumber.</p>');
    // Full = all VNUMBER enrollments; otherwise the SEO-only copy, whose '__total' rows carry just the daily count.
    const full = FULL_SALES && C.vnEnroll.some(r => r.affiliate !== undefined);
    const isTot = r => r.affiliate === '__total';
    if (!full && !C.seoSales.length) return panel('SEO sales', 'VNUMBER enrollments by affiliate tag', FULL_SALES
      ? '<p class="empty">No affiliate data yet. Paste the updated ReportsSync.gs into the Reports Sync script and run backfill() once.</p>'
      : '<p class="empty">No SEO sales data yet. It appears after the next Reports sync.</p>');
    const tagOf = r => String(r.affiliate || '').trim();
    const srcOf = a => !a ? 'No affiliate tag' : /^gads/i.test(a) ? 'Google Ads' : /^(fb|meta|ig)\b|meta|facebook/i.test(a) ? 'Meta' : /^seo/i.test(a) ? 'SEO' : 'Other affiliate';
    const isSeo = r => /^seo/i.test(tagOf(r));
    // seo-blog-es → { kind: 'Blog', lang: 'Spanish' }; seo-lp-xx / seo-landing-xx → Landing.
    const parse = t => {
      const p = t.toLowerCase().split(/[-_]/);
      const kind = p[1] === 'blog' ? 'Blog' : /^(lp|landing)$/.test(p[1]) ? 'Landing' : /^(home|web|site)$/.test(p[1]) ? 'Home' : 'Other';
      const lc = p.slice(2).find(x => LANGS[x]);
      return { kind, lang: lc ? LANGS[lc] : '' };
    };
    const agg = (rows, kf) => {
      const m = new Map();
      rows.forEach(r => {
        const k = kf(r), a = m.get(k) || { k, n: 0, sales: 0, multi: 0, active: 0 }, c = +r.count || 0;
        a.n += c; a.sales += (+r.amount || 0) + (+r.credit || 0);
        if (+r.term > 1) a.multi += c;
        if (/^(active|sleeping)$/i.test(String(r.status || '').trim())) a.active += c;
        m.set(k, a);
      });
      return m;
    };
    const all = full ? C.vnEnroll : C.seoSales.filter(isTot), seo = (full ? C.vnEnroll : C.seoSales).filter(isSeo), seoP = (full ? Pv.vnEnroll : Pv.seoSales).filter(isSeo);
    const tN = sum(all, 'count'), sN = sum(seo, 'count'), sP = sum(seoP, 'count');
    const sS = sum(seo, 'amount') + sum(seo, 'credit'), sSP = sum(seoP, 'amount') + sum(seoP, 'credit');
    const gaK = sum(C.ga4.filter(r => r.site === 'VNumber' && r.channel === 'Organic Search'), 'keyEvents');
    // Blog clicks per language on vnumber.com, to put next to each seo-blog-xx tag.
    const blogBy = new Map();
    C.pages.filter(r => r.site === 'VNumber' && pageType(r.page) === 'Blog').forEach(r => { const l = langOf(r.page).lang; blogBy.set(l, (blogBy.get(l) || 0) + (+r.clicks || 0)); });
    const dl = (a, b) => hasPrev && b ? ' <span class="note">' + delta(a, b) + '</span>' : '';
    setKpis([
      { l: 'SEO enrollments', v: N(sN), d: delta(sN, sP), note: 'VNUMBER enrollments with a seo-… tag' },
      { l: 'SEO initial sales', v: '$' + N(Math.round(sS)), d: delta(sS, sSP), note: 'initial charge + credit' },
      { l: 'Share of VNUMBER enrollments', v: P(sN / tN), note: N(tN) + ' in total' },
      { l: 'Avg first sale', v: sN ? '$' + (sS / sN).toFixed(2) : '—' },
      { l: 'GA4 organic conversions', v: N(gaK), note: 'vnumber.com · tracking check' },
    ]);
    const sstats = '';
    // SEO only: sales (or enrollments) per day, stacked by seo-… tag.
    const days = [...new Set(all.map(r => r.day))].sort(), byT = {}, money = st.smetric !== 'n';
    seo.forEach(r => { const k = tagOf(r) + '|' + r.day; byT[k] = (byT[k] || 0) + (money ? (+r.amount || 0) + (+r.credit || 0) : (+r.count || 0)); });
    const TAGC = ['#1E7F4F', '#4CAF7A', '#9BD3AE', '#0E7C86', '#5BB5BD', '#8A6FB0', '#C9A227', '#A8A29E'];
    const tagsOrd = [...agg(seo, tagOf).values()].sort((a, b) => b.n - a.n).map(a => a.k);
    ctx.after = [stackChart('salestrend', days.map(d => dayLabel(d, inRange.length > 1)),
      tagsOrd.map((t, i) => ({ label: t, data: days.map(d => Math.round(byT[t + '|' + d] || 0)), backgroundColor: TAGC[i % TAGC.length] })), money ? '$' : '')];
    const cols = prev => [{ l: 'Enrollments', f: a => N(a.n) }, { l: 'Share', f: a => P(a.n / tN) }, { l: 'Initial sales', f: a => '$' + N(Math.round(a.sales)) },
      { l: 'Avg first sale', f: a => a.n ? '$' + (a.sales / a.n).toFixed(2) : '—' }, { l: 'Multi-month', f: a => P(a.multi / a.n) }, { l: 'Still active', f: a => P(a.active / a.n) },
      ...(hasPrev ? [{ l: 'vs prior', f: a => delta(a.n, prev.get(a.k)?.n || 0) }] : [])];
    const ms = agg(all, r => srcOf(tagOf(r))), mp = agg(Pv.vnEnroll, r => srcOf(tagOf(r)));
    const srcTbl = !full ? '' : table('salessrc', 'VNUMBER enrollments by source', 'From the affiliate tag: GAds-… = Google Ads campaign, seo-… = SEO page, blank = no tag (direct, untagged organic, app…)', [
      { l: 'Source', f: a => esc(a.k) + (a.k === 'SEO' ? ' <span class="pill p-new">SEO</span>' : ''), t: a => a.k }, ...cols(mp)], [...ms.values()].sort((a, b) => b.n - a.n));
    const ts = agg(seo, tagOf), tp = agg(seoP, tagOf);
    const tagRows = [...ts.values()].map(a => ({ ...a, ...parse(a.k) }))
      .map(a => ({ ...a, clicks: a.kind === 'Blog' && a.lang ? blogBy.get(a.lang) || 0 : null })).sort((a, b) => b.n - a.n);
    const tagTbl = table('salestag', 'SEO sales by tag', 'Each seo-… tag is a page or group of pages. Blog clicks = Google clicks to vnumber.com blog posts in that language.', [
      { l: 'Tag', f: a => esc(a.k), t: a => a.k }, { l: 'Page type', f: a => esc(a.kind) }, { l: 'Language', f: a => esc(a.lang || '—') }, ...cols(tp),
      { l: 'Blog clicks', f: a => a.clicks === null ? '—' : N(a.clicks) }, { l: 'Sales per 1,000 clicks', f: a => a.clicks ? (a.n / a.clicks * 1000).toFixed(1) : '—' },
    ], tagRows);
    return sstats + `<section class="panel"><div class="ph"><h2>SEO ${st.smetric === 'n' ? 'enrollments' : 'sales'} per day by tag</h2><div class="tools">${seg('smetric', [['', 'Sales ($)'], ['n', 'Enrollments']])}</div></div><p class="note" style="margin:-6px 0 8px">VNUMBER enrollments with a seo-… affiliate tag · initial charge + credit · Reports API</p><div class="chart"><canvas id="salestrend"></canvas></div></section>` + tagTbl + srcTbl;
  }

  // ── Bing (Bing Webmaster Tools) ──
  function bing(ctx){
    const { C, Pv, hasPrev, inRange } = ctx;
    if (!Object.keys(data.bingDaily?.months || {}).length)
      return panel('Bing', 'Bing Webmaster Tools', '<p class="empty">No Bing data yet. Set Script property BING_API_KEY in the SEO Sync script and run bingSync() once; the daily sync keeps it current after that.</p>');
    const metric = st.metric === 'impressions' ? 'impressions' : 'clicks';
    const days = [...new Set(C.bingDaily.map(r => r.day))].sort();
    const sites = st.site ? [st.site] : CONSUMER;
    const by = {}; C.bingDaily.forEach(r => { const k = r.site + '|' + r.day; by[k] = (by[k] || 0) + (+r[metric] || 0); });
    ctx.after = [lineChart('bingtrend', days.map(d => dayLabel(d, inRange.length > 1)), sites.map(s => ({ label: s, data: days.map(d => by[s + '|' + d] || 0), borderColor: SCOLOR[s], backgroundColor: SCOLOR[s] })))];
    // Totals from the daily series; position from the query report (the daily one has none).
    const bt = tot(C.bingDaily), bq = tot(C.bingQueries), bp = tot(Pv.bingDaily), gt = tot(C.daily);
    const share = bt.clicks / (bt.clicks + gt.clicks);
    const dl = (a, b) => hasPrev && b ? ' <span class="note">' + delta(a, b) + '</span>' : '';
    const bqP = tot(Pv.bingQueries), gp = tot(Pv.daily);
    setKpis([
      { l: 'Bing clicks', v: N(bt.clicks), d: delta(bt.clicks, bp.clicks), note: 'Bing Webmaster Tools' },
      { l: 'Bing impressions', v: N(bt.impressions), d: delta(bt.impressions, bp.impressions) },
      { l: 'Bing CTR', v: P(ctr(bt)), d: delta(ctr(bt), ctr(bp)) },
      { l: 'Avg position', v: POS(pos(bq)), d: deltaPos(pos(bq), pos(bqP)) },
      { l: 'Bing share of search clicks', v: P(share), d: delta(share, bp.clicks / (bp.clicks + gp.clicks)), note: 'Bing ÷ (Bing + Google)' },
    ]);
    const sstats = '';
    const vs = sites.map(s => {
      const b = tot(C.bingDaily.filter(r => r.site === s)), g = tot(C.daily.filter(r => r.site === s));
      return { k: s, bc: b.clicks, bi: b.impressions, gc: g.clicks, gi: g.impressions };
    });
    const vsTbl = table('bingvs', 'Google vs Bing by site', 'Clicks and impressions from each search engine', [
      { l: 'Site', f: a => siteDot(a.k) + esc(a.k), t: a => a.k }, { l: 'Google clicks', f: a => N(a.gc) }, { l: 'Bing clicks', f: a => N(a.bc) },
      { l: 'Bing share', f: a => P(a.bc / (a.bc + a.gc)) }, { l: 'Google impressions', f: a => N(a.gi) }, { l: 'Bing impressions', f: a => N(a.bi) },
    ], vs);
    const qc = gscAgg(C.bingQueries, r => r.site + '|' + r.query), qp = gscAgg(Pv.bingQueries, r => r.site + '|' + r.query);
    const pc = gscAgg(C.bingPages, r => r.page), pp = gscAgg(Pv.bingPages, r => r.page);
    const sortL = m => [...m.values()].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
    const qTbl = table('bingq', 'Top Bing queries', 'What people searched on Bing', [
      { l: 'Query', f: a => esc(a.k.split('|').slice(1).join('|')) + (st.site ? '' : ' ' + siteDot(a.k.split('|')[0])), t: a => a.k.split('|').slice(1).join('|') }, ...gscCols(hasPrev, qp)], sortL(qc), { limit: 20 });
    const label = u => { try { const x = new URL(u); return (st.site ? '' : x.host.replace(/^www\./, '')) + x.pathname + x.search; } catch { return u; } };
    const pTbl = table('bingp', 'Top pages on Bing', 'Pages Bing searchers clicked through to', [
      { l: 'Page', f: a => plink(a.k, label(a.k)), t: a => a.k }, ...gscCols(hasPrev, pp)], sortL(pc), { limit: 20 });
    return sstats + `<section class="panel"><div class="ph"><h2>${metric === 'clicks' ? 'Clicks from Bing' : 'Impressions in Bing results'} per day</h2><div class="tools">${seg('metric', [['clicks', 'Clicks'], ['impressions', 'Impressions']])}<p class="note">Bing Webmaster Tools · about 6 months of history</p></div></div><div class="chart"><canvas id="bingtrend"></canvas></div></section>`
      + vsTbl + qTbl + pTbl;
  }

  // ── Landing pages ──
  function landing(ctx){
    const { C, Pv, hasPrev } = ctx;
    const isLp = r => pageType(r.page) === 'Landing';
    const cur = gscAgg(C.pages.filter(isLp), r => r.page), prev = gscAgg(Pv.pages.filter(isLp), r => r.page);
    const gsc = [...cur.values()].sort((a, b) => b.clicks - a.clicks);
    const rows = C.landing.filter(r => st.lpOnly !== 'yes' || pageType('https://' + r.host + r.page) === 'Landing');
    const m = new Map();
    rows.forEach(r => {
      const k = r.host + r.page, a = m.get(k) || { k, r, sessions: 0, organic: 0, search: 0, social: 0, other: 0, engaged: 0, keyEvents: 0 };
      const s = +r.sessions || 0; a.sessions += s; a.engaged += +r.engaged || 0; a.keyEvents += +r.keyEvents || 0;
      if (r.channel === 'Organic Search') a.organic += s; else if (r.channel === 'Paid Search') a.search += s; else if (/^Paid (Social|Other|Video)|Cross-network|Display/.test(r.channel)) a.social += s; else a.other += s;
      m.set(k, a);
    });
    const ga = [...m.values()].sort((a, b) => b.sessions - a.sessions);
    const tools = `<div class="tools">${seg('lpOnly', [['yes', 'Landing pages'], ['no', 'All pages']])}</div>`;
    const lClicks = gsc.reduce((s, a) => s + a.clicks, 0), lPrev = [...prev.values()].reduce((s, a) => s + a.clicks, 0);
    const lS = ga.reduce((s, a) => s + a.sessions, 0), lK = ga.reduce((s, a) => s + a.keyEvents, 0);
    return stats([['Landing-page sessions', N(lS), false, '', st.lpOnly === 'yes' ? 'GA4, all channels' : 'GA4, all pages, all channels'], ['Key events', N(lK)], ['Key-event rate', P(lK / lS)], ['Landing pages in Google', N(gsc.length), false, delta(gsc.length, prev.size)], ['Organic clicks', N(lClicks), false, delta(lClicks, lPrev), 'Search Console']])
      + table('lpga', 'Traffic and conversions by landing page (GA4)', 'All channels. Landing pages: lp. subdomains or /lp/, /landing/, /go/, /promo/, /offer/ paths', [
        { l: 'Page', f: a => siteDot(a.r.site) + plink('https://' + a.r.host + a.r.page, (st.site ? '' : a.r.host.replace(/^www\./, '')) + a.r.page), t: a => a.r.host + a.r.page },
        { l: 'Sessions', f: a => N(a.sessions) }, { l: 'Organic', f: a => N(a.organic) }, { l: 'Paid search', f: a => N(a.search) }, { l: 'Paid social / other paid', f: a => N(a.social) }, { l: 'Other', f: a => N(a.other) },
        { l: 'Key events', f: a => N(a.keyEvents) }, { l: 'Key-event rate', f: a => P(a.keyEvents / a.sessions) }], ga, { limit: 20, tools })
      + table('lpgsc', 'Landing pages in Google Search', 'Organic only (Search Console)', [pcell(a => a.k, a => a.r.site), ...gscCols(hasPrev, prev)], gsc, { limit: 15 });
  }

  // ── New pages ──
  function newPages(ctx){
    const { C, inRange } = ctx;
    const au = data.audit.rows.filter(passSt).filter(r => r.is_new === 'Yes').sort((a, b) => String(b.first_impression).localeCompare(String(a.first_impression)));
    const auTbl = au.length ? table('newau', 'New pages: how fast Google found them', syncedNote(data.audit, 'First impression in the last 90 days, never seen before that'), [
      pcell(r => r.url, r => r.site), { l: 'First impression', f: r => dateFmt(r.first_impression) }, { l: 'Days since', f: r => N(daysSince(r.first_impression)) },
      { l: 'Google index', f: idxText, cls: idxCls }, { l: 'Impressions to date', f: r => N(r.impr_to_date) }, { l: 'Clicks to date', f: r => N(r.clicks_to_date) }], au, { limit: 20 }) : noAudit('New pages');
    // From the monthly page lists: pages whose first month with impressions falls in the selected period.
    const first = {};
    keys.forEach(k => (data.pages.months[k] || []).forEach(r => { if (!(r.page in first)) first[r.page] = k; }));
    const fresh = gscAgg(C.pages.filter(r => first[r.page] > keys[0] && inRange.includes(first[r.page])), r => r.page);
    const list = [...fresh.values()].sort((a, b) => b.impressions - a.impressions);
    const idx = au.filter(r => r.verdict === 'PASS').length, notIdx = au.filter(r => r.verdict && r.verdict !== 'PASS').length;
    const ages = au.map(r => daysSince(r.first_impression)).filter(isFinite).sort((a, b) => a - b);
    setKpis([
      { l: 'Pages first seen', v: N(list.length), note: 'new in Google results this period' },
      { l: 'Their clicks', v: N(list.reduce((s, a) => s + a.clicks, 0)) },
      { l: 'Their impressions', v: N(list.reduce((s, a) => s + a.impressions, 0)) },
      au.length && { l: 'New pages checked', v: N(au.length), note: 'weekly audit, last 90 days' },
      au.length && { l: 'Indexed', v: N(idx) + ' <small>of ' + N(au.length) + '</small>' },
      au.length && { l: 'Not indexed', v: N(notIdx), bad: notIdx > 0 },
      ages.length && { l: 'Median days live', v: N(ages[Math.floor(ages.length / 2)]), note: 'since first impression' },
    ]);
    return auTbl + table('newm', 'Pages first seen in this period', 'Not in Google results in any earlier month we have', [
      pcell(a => a.k, a => a.r.site), { l: 'First month', f: a => esc(monthName(first[a.k])) }, { l: 'Clicks', f: a => N(a.clicks) }, { l: 'Impressions', f: a => N(a.impressions) }, { l: 'Position', f: a => POS(pos(a)) }], list, { limit: 20 });
  }

  // ── Technical ──
  function technical(){
    const rows = data.audit.rows.filter(passSt);
    if (!rows.length) return noAudit('Technical health');
    const score = r => (+r.status >= 400 ? 16 : 0) + (r.noindex === 'Yes' ? 8 : 0) + (r.verdict === 'FAIL' ? 4 : r.verdict && r.verdict !== 'PASS' ? 2 : 0) + (+r.desc_len === 0 ? 2 : 0) + (+r.h1 !== 1 ? 1 : 0) + (+r.title_len < 25 || +r.title_len > 60 ? 1 : 0);
    const list = rows.slice().sort((a, b) => score(b) - score(a) || (+b.clicks28 || 0) - (+a.clicks28 || 0));
    const c = f => rows.filter(f).length, ok = r => +r.status < 300;
    return stats([['Pages checked', N(rows.length)], ['Errors (4xx/5xx)', N(c(r => +r.status >= 400)), c(r => +r.status >= 400) > 0], ['Redirects', N(c(r => +r.status >= 300 && +r.status < 400))],
        ['Noindex', N(c(r => r.noindex === 'Yes')), c(r => r.noindex === 'Yes') > 0], ['Not indexed', N(c(r => r.verdict && r.verdict !== 'PASS'))], ['No meta description', N(c(r => ok(r) && +r.desc_len === 0))], ['H1 issues', N(c(r => ok(r) && +r.h1 !== 1))]])
      + table('tech', 'On-page and technical checks', syncedNote(data.audit, 'Titles 25–60 characters, descriptions 70–160, one H1 per page'), [
        pcell(r => r.url, r => r.site),
        { l: 'Status', f: r => esc(r.status) + (r.location ? ' →' : ''), cls: r => +r.status >= 400 ? 'bad' : +r.status >= 300 ? 'warn' : '' },
        { l: 'Google index', f: idxText, cls: idxCls }, { l: 'Noindex', f: r => esc(r.noindex || '—'), cls: r => r.noindex === 'Yes' ? 'bad' : '' },
        { l: 'Title', f: r => ok(r) ? N(r.title_len) : '—', cls: r => ok(r) && (+r.title_len < 25 || +r.title_len > 60) ? 'warn' : '' },
        { l: 'Description', f: r => ok(r) ? N(r.desc_len) : '—', cls: r => !ok(r) ? '' : +r.desc_len === 0 ? 'bad' : (+r.desc_len < 70 || +r.desc_len > 160) ? 'warn' : '' },
        { l: 'H1', f: r => ok(r) ? N(r.h1) : '—', cls: r => ok(r) && +r.h1 !== 1 ? 'warn' : '' },
        { l: 'Images no alt', f: r => ok(r) ? N(r.img_no_alt) : '—', cls: r => +r.img_no_alt > 0 ? 'warn' : '' },
        { l: 'Words', f: r => ok(r) ? N(r.words) : '—' }, { l: 'Clicks (28 days)', f: r => N(r.clicks28) }], list, { limit: 25 });
  }

  // ── Speed ──
  function speed(){
    const all = data.speed.rows.filter(passSt);
    if (!all.length) return noAudit('Speed');
    const rows = all.filter(r => r.strategy === st.strategy).sort((a, b) => a.performance - b.performance);
    const perf = rows.map(r => +r.performance).sort((a, b) => a - b), med = perf.length ? perf[Math.floor(perf.length / 2)] : NaN;
    const tools = `<div class="tools">${seg('strategy', [['mobile', 'Mobile'], ['desktop', 'Desktop']])}</div>`;
    const tri = (v, good, bad) => +v > bad ? 'bad' : +v > good ? 'warn' : 'good';
    return stats([['Median performance', isFinite(med) ? N(med) : '—'], ['Pages under 50', N(rows.filter(r => +r.performance < 50).length), rows.some(r => +r.performance < 50)], ['Slow for real users', N(rows.filter(r => r.field_rating === 'Slow').length)], ['Pages tested', N(rows.length)]])
      + table('speed', 'PageSpeed and Core Web Vitals', syncedNote(data.speed, 'Good: LCP under 2.5 s, CLS under 0.1, INP under 200 ms'), [
        pcell(r => r.url, r => r.site),
        { l: 'Performance', f: r => N(r.performance), cls: r => +r.performance < 50 ? 'bad' : +r.performance < 90 ? 'warn' : 'good' },
        { l: 'SEO', f: r => N(r.seo) }, { l: 'Accessibility', f: r => N(r.accessibility) },
        { l: 'LCP (s)', f: r => (+r.lcp_s).toFixed(1), cls: r => tri(r.lcp_s, 2.5, 4) }, { l: 'CLS', f: r => (+r.cls).toFixed(2), cls: r => tri(r.cls, 0.1, 0.25) },
        { l: 'INP real users (ms)', f: r => r.field_inp_ms ? N(r.field_inp_ms) : '—', cls: r => r.field_inp_ms ? tri(r.field_inp_ms, 200, 500) : '' },
        { l: 'Real-user rating', f: r => esc(r.field_rating || 'Not enough data'), cls: r => r.field_rating === 'Slow' ? 'bad' : r.field_rating === 'Average' ? 'warn' : r.field_rating === 'Fast' ? 'good' : '' }], rows, { limit: 25, tools });
  }

  // ── Paid vs organic ──
  function paid(ctx){
    const { C, Pv, hasPrev, inRange, prevKeys } = ctx;
    if (!st.paid && !st.paidErr) {
      if (!st.paidLoading) { st.paidLoading = true; getPaid(keys[0] + '-01').then(p => { st.paid = paidRows(p); render(); }).catch(e => { console.error(e); st.paidErr = /permission|insufficient/i.test(e.message || '') ? 'Firestore refused access to the ad data.' : 'The ad data could not load.'; render(); }); }
      return panel('Paid vs organic', 'Loading the Google Ads and Meta data…', '<p class="empty">Loading…</p>');
    }
    const inM = ks => r => ks.includes(String(r.day).slice(0, 7));
    const pr = (st.paid || []).filter(passSt), pc = pr.filter(inM(inRange)), pp = pr.filter(inM(prevKeys));
    const isPaid = ch => /^Paid|Cross-network|Display/.test(ch);
    const days = [...new Set(C.ga4.map(r => r.day))].sort(), series = [['Organic Search', '#1E7F4F', r => r.channel === 'Organic Search'], ['Paid Search', '#EE7805', r => r.channel === 'Paid Search'], ['Paid social & other paid', '#3A6EA5', r => isPaid(r.channel) && r.channel !== 'Paid Search']];
    ctx.after = [lineChart('paidtrend', days.map(d => dayLabel(d, inRange.length > 1)), series.map(([l, c, f]) => { const by = {}; C.ga4.filter(f).forEach(r => by[r.day] = (by[r.day] || 0) + (+r.sessions || 0)); return { label: l, data: days.map(d => by[d] || 0), borderColor: c, backgroundColor: c }; }))];
    const sites = st.site ? [st.site] : CONSUMER;
    const g = (rows, s, f, m) => sum(rows.filter(r => r.site === s && f(r.channel)), m);
    const bySite = sites.map(s => {
      const spend = sum(pc.filter(r => r.site === s), 'usd'), pke = g(C.ga4, s, isPaid, 'keyEvents'), oke = g(C.ga4, s, ch => ch === 'Organic Search', 'keyEvents');
      return { k: s, os: g(C.ga4, s, ch => ch === 'Organic Search', 'sessions'), oke, ps: g(C.ga4, s, isPaid, 'sessions'), pke, spend, cpa: pke && spend ? spend / pke : NaN, spendPrev: sum(pp.filter(r => r.site === s), 'usd') };
    });
    const usd = v => isFinite(v) ? '$' + Math.round(v).toLocaleString('en-US') : '—';
    const T = f => bySite.reduce((s, a) => s + (a[f] || 0), 0);
    const plat = ['Google Ads', 'Meta'].map(p => { const r = pc.filter(x => x.platform === p); return { k: p, spend: sum(r, 'usd'), clicks: sum(r, 'clicks'), conv: sum(r, 'conversions'), prev: sum(pp.filter(x => x.platform === p), 'usd') }; });
    return (st.paidErr ? `<div class="banner">${esc(st.paidErr)} Spend columns are empty; sessions still come from GA4.</div>` : '')
      + stats([['Organic sessions', N(T('os'))], ['Paid sessions', N(T('ps'))], ['Organic share', P(T('os') / (T('os') + T('ps')))], ['Ad spend', usd(T('spend'))], ['Organic key events', N(T('oke'))], ['Paid key events', N(T('pke'))]])
      + panel('Sessions per day: organic vs paid', 'GA4 default channel groups', '<div class="chart"><canvas id="paidtrend"></canvas></div>')
      + table('paidsite', 'By site', 'Spend from the Google Ads and Meta syncs (USD). Organic value = organic key events × your paid cost per key event.', [
        { l: 'Site', f: a => siteDot(a.k) + esc(a.k), t: a => a.k }, { l: 'Organic sessions', f: a => N(a.os) }, { l: 'Organic key events', f: a => N(a.oke) },
        { l: 'Paid sessions', f: a => N(a.ps) }, { l: 'Paid key events', f: a => N(a.pke) }, { l: 'Ad spend', f: a => usd(a.spend) },
        ...(hasPrev ? [{ l: 'Spend vs prior', f: a => delta(a.spend, a.spendPrev) }] : []),
        { l: 'Paid cost / key event', f: a => usd(a.cpa) }, { l: 'Organic value', f: a => usd(a.oke * a.cpa) }], bySite)
      + table('paidplat', 'Ad platforms', 'Clicks and conversions as reported by each platform', [
        { l: 'Platform', f: a => esc(a.k) }, { l: 'Spend', f: a => usd(a.spend) }, ...(hasPrev ? [{ l: 'vs prior', f: a => delta(a.spend, a.prev) }] : []),
        { l: 'Clicks', f: a => N(a.clicks) }, { l: 'Conversions', f: a => N(a.conv) }, { l: 'Cost / conversion', f: a => usd(a.conv ? a.spend / a.conv : NaN) }], plat)
      + '<p class="note">GlobuSIM has no ad account in the Ads/Meta syncs, so its spend shows $0.</p>';
  }

  // ── Suggestions (seo-suggestions skill) ──
  // ── Devices & funnel ── GA4 (SeoSync → mkt_seoDevice / mkt_seoFunnel): visits and purchases by platform
  // (website on mobile / desktop / tablet, iOS app, Android app), operating system and channel, plus a funnel
  // built from the GA4 events each site sends (users who fired each step's event).
  const DSEGS = [['Mobile web', '#EE7805'], ['Desktop web', '#3A6EA5'], ['Tablet web', '#8A6FB0'], ['iOS app', '#2E8B57'], ['Android app', '#6B8E23'], ['Other', '#9A9AA0']];
  const DSEGC = Object.fromEntries(DSEGS);
  const segOf = r => {
    const pl = String(r.platform || '').toLowerCase(), d = String(r.device || '').toLowerCase();
    if (pl === 'ios') return 'iOS app';
    if (pl === 'android') return 'Android app';
    return d === 'mobile' ? 'Mobile web' : d === 'desktop' ? 'Desktop web' : d === 'tablet' ? 'Tablet web' : 'Other';
  };
  const segDot = s => `<span class="mk" style="background:${DSEGC[s] || '#888'}"></span>`;
  // Funnel steps (GA4 events) and their labels; a step shows only when every selected site sends that event.
  const FSTEPS = [['session_start', 'Visited the site'], ['view_item_list', 'Saw the plans'], ['view_item', 'Opened a product'], ['select_item', 'Picked a product'],
    ['add_to_cart', 'Added to cart'], ['view_cart', 'Viewed the cart'], ['begin_checkout', 'Started checkout'], ['add_shipping_info', 'Shipping details'],
    ['checkout_s1_personal_info', 'Entered their details'], ['checkout_s1_send_code', 'Asked for the SMS code'], ['checkout_s1_check_code', 'Verified the SMS code'],
    ['add_payment_info', 'Payment details'], ['sign_up', 'Created an account'], ['purchase', 'Purchased']];
  // Landing-page types (same rules as pageType()) for the Pages filter; 'Site page' shows as Other.
  const DPT = [['', 'All pages'], ['Home', 'Home'], ['Blog', 'Blog'], ['Landing', 'Landing'], ['Site page', 'Other']];
  const ptLabel = t => t === 'Site page' ? 'Other pages' : t ? t + ' pages' : '';
  function devices(ctx){
    const { C, Pv, hasPrev } = ctx;
    // Filters: Source (srcGroup_ in SeoSync: Google Ads, Meta Ads, SEO…) and landing-page type. Months synced before
    // these existed have a GA4 channel instead of a source and no page type.
    const srcOf = r => r.source || r.channel || 'Unassigned / other', ptOf = r => r.ptype || '';
    const hasPt = C.device.some(r => r.ptype);
    const srcs = [...new Set([...C.device, ...C.funnel].map(srcOf))].sort((a, b) => sum(C.device.filter(r => srcOf(r) === b), 'sessions') - sum(C.device.filter(r => srcOf(r) === a), 'sessions'));
    if (st.dsrc && !srcs.includes(st.dsrc)) st.dsrc = '';
    if (!hasPt) st.dptype = '';
    const passSrc = r => !st.dsrc || srcOf(r) === st.dsrc, passPt = r => !st.dptype || ptOf(r) === st.dptype, passF = r => passSrc(r) && passPt(r);
    const D = C.device.filter(passF), DP = Pv.device.filter(passF), F = C.funnel.filter(passF);
    if (!C.device.length && !C.funnel.length) {
      setKpis([{ l: 'Sessions', v: '—', note: 'No device data yet' }]);
      if (isB2B(st.site)) return panel('Devices & funnel', 'GA4 not connected', `<p class="empty">${esc(st.site)} has no GA4 data yet. Visits, leads and the funnel appear here once its GA4 tag is live and its property id is added to SeoSync.gs.</p>`);
      return panel('Devices & funnel', 'Not synced yet', `<p class="empty">No data for this period yet. It comes from GA4 through the nightly SEO sync (sync/SeoSync.gs → mkt_seoDevice and mkt_seoFunnel). After updating the script, run backfill() once to load past months.</p>`);
    }
    const M = ['sessions', 'users', 'newUsers', 'engaged', 'keyEvents', 'purchases', 'revenue'];
    const agg = (rows, kf) => { const m = new Map(); rows.forEach(r => { const k = kf(r); const a = m.get(k) || m.set(k, { k, r, ...Object.fromEntries(M.map(x => [x, 0])) }).get(k); M.forEach(x => a[x] += +r[x] || 0); }); return m; };
    const all = agg(D, () => 'all').get('all') || { sessions: 0 }, allP = agg(DP, () => 'all').get('all') || { sessions: 0 };
    const hasRev = sum(C.device, 'revenue') > 0, hasApp = D.some(r => /app$/.test(segOf(r)));
    const cr = a => a && a.sessions ? a.purchases / a.sessions : NaN;
    const mob = rows => sum(rows.filter(r => segOf(r) === 'Mobile web' || /app$/.test(segOf(r))), 'sessions');
    const bySeg = agg(D, segOf), segP = agg(DP, segOf);
    const order = s => DSEGS.findIndex(x => x[0] === s);
    const segList = [...bySeg.values()].sort((a, b) => b.sessions - a.sessions || order(a.k) - order(b.k));
    const best = segList.filter(a => a.sessions >= 100).sort((a, b) => cr(b) - cr(a))[0];
    setKpis([
      { l: 'Sessions', v: N(all.sessions), d: delta(all.sessions, allP.sessions), note: (st.dsrc || 'All sources') + (st.dptype ? ' · ' + ptLabel(st.dptype) : '') + ' · GA4' },
      { l: hasApp ? 'Mobile share (web + app)' : 'Mobile share', v: P(mob(D) / all.sessions), d: delta(mob(D) / all.sessions, mob(DP) / allP.sessions), note: 'of sessions' },
      { l: 'Purchases (GA4)', v: N(all.purchases), d: delta(all.purchases, allP.purchases) },
      { l: 'Conversion rate', v: P(cr(all)), d: delta(cr(all), cr(allP)), note: 'purchases per session' },
      hasRev ? { l: 'Revenue (GA4)', v: '$' + N(all.revenue), d: delta(all.revenue, allP.revenue) } : null,
      best ? { l: 'Best converting', v: esc(best.k), note: P(cr(best)) + ' of sessions buy' } : null,
    ]);

    const vsPrior = (m, f = 'sessions') => hasPrev ? [{ l: 'Sessions vs prior', f: a => delta(a[f], m.get(a.k)?.[f] || 0), s: a => a[f] - (m.get(a.k)?.[f] || 0) }] : [];
    const mcols = [
      { l: 'Sessions', f: a => N(a.sessions), s: a => a.sessions }, { l: 'Share', f: a => P(a.sessions / all.sessions), s: a => a.sessions },
      { l: 'Users', f: a => N(a.users), s: a => a.users }, { l: 'New users', f: a => P(a.newUsers / a.users), s: a => a.newUsers / a.users || 0 },
      { l: 'Engaged', f: a => P(a.engaged / a.sessions), s: a => a.engaged / a.sessions || 0 },
      { l: 'Purchases', f: a => N(a.purchases), s: a => a.purchases }, { l: 'Conv. rate', f: a => P(cr(a)), s: a => cr(a) || 0 },
      ...(hasRev ? [{ l: 'Revenue', f: a => '$' + N(a.revenue), s: a => a.revenue }, { l: 'Per session', f: a => a.sessions ? '$' + (a.revenue / a.sessions).toFixed(2) : '—', s: a => a.revenue / a.sessions || 0 }] : []),
    ];

    // Funnel: users per step (event) for the chosen platform; steps every selected site sends.
    const fsites = [...new Set(F.map(r => r.site))];
    const fu = (rows, e) => sum(rows.filter(r => r.event === e), 'users');
    // Sites send these events in different orders (account before or after checkout…), so between "Visited" and
    // "Purchased" the steps go from most to fewest users: the funnel always narrows.
    const fixedAt = e => e === 'session_start' ? -1 : e === 'purchase' ? 1 : 0;
    const steps = FSTEPS.filter(([e]) => fsites.length && fsites.every(s => F.some(r => r.site === s && r.event === e && +r.users > 0)))
      .sort((a, b) => fixedAt(a[0]) - fixedAt(b[0]) || fu(F, b[0]) - fu(F, a[0]));
    const fseg = st.fseg && F.some(r => segOf(r) === st.fseg) ? st.fseg : '';
    const fRows = fseg ? F.filter(r => segOf(r) === fseg) : F;
    const vals = steps.map(([e]) => fu(fRows, e)), top = vals[0] || 0;
    const missing = FSTEPS.filter(([e]) => !steps.some(x => x[0] === e) && F.some(r => r.event === e && +r.users > 0)).map(x => x[1]);
    const segsF = DSEGS.map(x => x[0]).filter(s => F.some(r => segOf(r) === s && r.event === 'session_start' && +r.users > 0));
    const fbar = steps.map(([e, l], i) => {
      const v = vals[i], prev = i ? vals[i - 1] : 0, w = top ? Math.max(1.5, v / top * 100) : 0;
      return `<div class="fnr"><div class="fl">${esc(l)}<small>${esc(e)}</small></div>
        <div class="fnb" role="img" aria-label="${esc(l)}: ${N(v)} users"><i style="width:${w.toFixed(1)}%;background:${fseg ? DSEGC[fseg] : 'var(--fg)'}"></i></div>
        <div class="fnv">${N(v)}<small>${i ? `<span class="${prev && v / prev < .3 ? 'drop' : ''}">${P(v / prev)} of previous</span> · ${P(v / top)} of visitors` : 'users'}</small></div></div>`;
    }).join('');
    const ftools = `<div class="tools">${seg('fseg', [['', 'All platforms'], ...segsF.map(s => [s, s])])}</div>`;
    const funnelPanel = steps.length >= 2
      ? `<section class="panel"><div class="ph"><h2>Funnel${fseg ? ' · ' + esc(fseg) : ''}</h2><p class="note">GA4 users who reached each step${st.site ? '' : ' · steps all selected sites send'}${missing.length ? ' · not shown: ' + esc(missing.join(', ')) + (st.site ? '' : ' (pick one site)') : ''}</p>${ftools}</div><div class="fnl">${fbar}</div>
        <p class="note fnfoot">Users are counted per month, so over several months a person can count more than once. Purchases here are GA4's; the Alerts tab's tracking check compares them with real orders.</p></section>`
      : panel('Funnel', 'GA4 events', `<p class="empty">${F.length ? 'This selection has fewer than two funnel steps. GA4 only records ' + esc([...new Set(F.map(r => r.event))].slice(0, 12).join(', ')) + '. Add the ecommerce events (view_item, begin_checkout, add_payment_info…) on the site to see where people drop off.' : 'No funnel events synced yet.'}</p>`);

    // Step-to-step conversion by platform: where each platform loses people.
    const cmp = steps.length >= 2 ? (() => {
      const segV = segsF.map(s => { const rows = F.filter(r => segOf(r) === s); return { s, v: steps.map(([e]) => fu(rows, e)) }; });
      const head = `<tr><th class="tx">Step</th>${segV.map(x => `<th>${segDot(x.s)}${esc(x.s)}</th>`).join('')}</tr>`;
      const body = steps.map(([e, l], i) => `<tr><td class="name">${esc(l)}</td>${segV.map(x => {
        const v = x.v[i], p = i ? x.v[i - 1] : 0, rate = i && p ? v / p : NaN;
        const rates = segV.map(y => i && y.v[i - 1] ? y.v[i] / y.v[i - 1] : NaN).filter(isFinite), lo = Math.min(...rates), hi = Math.max(...rates);
        const cls = i && segV.length > 1 && x.v[0] >= 50 ? (rate === lo && lo < hi ? ' class="bad"' : rate === hi && lo < hi ? ' class="good"' : '') : '';
        return `<td${cls}>${i ? P(rate) : N(v)}<small class="sub">${i ? N(v) + ' users' : 'users'}</small></td>`;
      }).join('')}</tr>`).join('') + `<tr class="tot"><td class="name">Overall</td>${segV.map(x => `<td>${P(x.v[x.v.length - 1] / x.v[0])}</td>`).join('')}</tr>`;
      return `<section class="panel"><div class="ph"><h2>Funnel by platform</h2><p class="note">Share of the previous step that continued · weakest platform per step in red, strongest in green</p></div><div class="tbl"><table class="fncmp"><thead>${head}</thead><tbody>${body}</tbody></table></div></section>`;
    })() : '';

    const os = [...agg(D, r => segOf(r).replace(/ (web|app)$/, '') + '|' + r.os).values()].sort((a, b) => b.sessions - a.sessions);
    const osP = agg(DP, r => segOf(r).replace(/ (web|app)$/, '') + '|' + r.os);
    // By source ignores the Source filter (and By page type the Pages filter), so each compares all of its values.
    const SD = C.device.filter(passPt), SDP = Pv.device.filter(passPt), PD = C.device.filter(passSrc), PDP = Pv.device.filter(passSrc);
    const chRows = [...agg(SD, srcOf).values()].sort((a, b) => b.sessions - a.sessions), chP = agg(SDP, srcOf);
    const chSeg = (src, s) => agg(SD.filter(r => srcOf(r) === src && segOf(r) === s), () => 1).get(1);
    const chCr = s => ({ l: s + ' conv.', f: a => { const x = chSeg(a.k, s); return x && x.sessions >= 20 ? P(cr(x)) : '—'; }, s: a => cr(chSeg(a.k, s)) || 0 });
    const allS = sum(SD, 'sessions'), allPt = sum(PD, 'sessions');
    const ptRows = hasPt ? [...agg(PD, ptOf).values()].sort((a, b) => b.sessions - a.sessions) : [], ptP = agg(PDP, ptOf);
    const pick = (key, v, html) => `<button type="button" class="linkbtn${st[key] === v ? ' on' : ''}" data-seg="${key}" data-val="${st[key] === v ? '' : esc(v)}" title="${st[key] === v ? 'Show all again' : 'Show only this'}">${html}</button>`;
    const siteTbl = !st.site ? table('dsite', 'By site and platform', 'Sessions and purchases per site', [
      { l: 'Site · platform', f: a => siteDot(a.r.site) + esc(a.r.site) + ' · ' + segDot(segOf(a.r)) + esc(segOf(a.r)), t: a => a.k }, ...mcols.filter(c => c.l !== 'Share')],
      [...agg(D, r => r.site + '|' + segOf(r)).values()].sort((a, b) => a.r.site.localeCompare(b.r.site) || b.sessions - a.sessions), { limit: 18, wide: true }) : '';

    const tools = `<div class="tools dfilters"><label class="lbl" for="dsrc">Source</label><select id="dsrc" data-segsel="dsrc">${[['', 'All sources'], ...srcs.map(c => [c, c])].map(([v, l]) => `<option value="${esc(v)}"${st.dsrc === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
      ${hasPt ? `<span class="lbl">Pages</span>${seg('dptype', DPT)}` : ''}</div>`;
    const srcNote = 'Google Ads, Meta Ads, SEO (organic search), AI assistants… from GA4 channel + source · click one to filter' + (st.dptype ? ' · ' + ptLabel(st.dptype) : '');
    return `${table('dseg', 'By platform & device', 'Website on mobile / desktop / tablet and the apps · GA4' + (hasPt ? '' : ' · run backfill() again for the Pages filter'), [{ l: 'Platform', f: a => segDot(a.k) + esc(a.k), t: a => a.k }, ...mcols, ...vsPrior(segP)], segList, { limit: 10, wide: true, tools })}
      ${funnelPanel}${cmp}
      ${table('dsrctbl', 'By source', srcNote, [{ l: 'Source', f: a => pick('dsrc', a.k, esc(a.k)), t: a => a.k }, { ...mcols[0] }, { l: 'Share', f: a => P(a.sessions / allS), s: a => a.sessions },
        { l: 'Mobile share', f: a => P(mob(SD.filter(r => srcOf(r) === a.k)) / a.sessions), s: a => mob(SD.filter(r => srcOf(r) === a.k)) / a.sessions || 0 }, mcols[4], mcols[5], mcols[6], chCr('Mobile web'), chCr('Desktop web'),
        ...(hasRev ? [mcols[7]] : []), ...vsPrior(chP)], chRows, { limit: 12, wide: true })}
      ${hasPt ? table('dpttbl', 'By landing page', 'Where the visit started · Home, Blog, Landing (lp. sites, /lp/ /landing/ /promo/…) or Other' + (st.dsrc ? ' · ' + st.dsrc : '') + ' · click one to filter', [{ l: 'Pages', f: a => pick('dptype', a.k, esc(ptLabel(a.k))), t: a => a.k }, { ...mcols[0] }, { l: 'Share', f: a => P(a.sessions / allPt), s: a => a.sessions },
        { l: 'Mobile share', f: a => P(mob(PD.filter(r => ptOf(r) === a.k)) / a.sessions), s: a => mob(PD.filter(r => ptOf(r) === a.k)) / a.sessions || 0 }, mcols[4], mcols[5], mcols[6], ...(hasRev ? [mcols[7]] : []), ...vsPrior(ptP)], ptRows, { limit: 6, wide: true }) : ''}
      ${table('dos', 'By operating system', 'Device type · OS', [{ l: 'OS', f: a => esc(a.k.split('|')[1] || '(not set)') + ' <small class="sub">' + esc(a.k.split('|')[0]) + '</small>', t: a => a.k }, mcols[0], mcols[1], mcols[4], mcols[5], mcols[6], ...vsPrior(osP)], os, { limit: 10, wide: true })}
      ${siteTbl}`;
  }

  function suggest(){
    const S = data.suggest || { items: [], status: {} };
    const items = (S.items || []).filter(passSt), stOf = i => S.status[i.id]?.status || 'open';
    const open = items.filter(i => stOf(i) === 'open'), cnt = (l, f) => l.filter(f).length;
    setKpis([
      { l: 'Open suggestions', v: N(open.length), note: S.generatedAt ? 'Updated ' + dateFmt(S.generatedAt) + (S.month ? ' · ' + monthName(S.month) + ' data' : '') : 'New every Monday' },
      { l: 'High impact', v: N(cnt(open, i => i.impact === 'High')) },
      { l: 'Quick wins', v: N(cnt(open, i => i.effort === 'Quick')), note: 'minutes each' },
      { l: 'SEO', v: N(cnt(open, i => i.type === 'SEO')), note: 'rank and win clicks' },
      { l: 'GEO', v: N(cnt(open, i => i.type === 'GEO')), note: 'get cited by AI assistants' },
      { l: 'AEO', v: N(cnt(open, i => i.type === 'AEO')), note: 'answer boxes, questions' },
    ]);
    if (!items.length) return panel('Suggestions', 'From the weekly seo-suggestions run', '<p class="empty">No suggestions yet. A new list arrives every Monday morning, after the weekly audit and speed checks.</p>');
    const rank = { High: 0, Medium: 1, Low: 2 }, erank = { Quick: 0, Medium: 1, Big: 2 };
    const list = items.filter(i => (st.sstat === 'all' || stOf(i) === st.sstat) && (!st.stype || i.type === st.stype))
      .sort((a, b) => rank[a.impact] - rank[b.impact] || erank[a.effort] - erank[b.effort]);
    const tcls = { SEO: 'sg-seo', GEO: 'sg-geo', AEO: 'sg-aeo' }, icls = { High: 'sg-high', Medium: 'sg-med', Low: 'sg-low' };
    const who = r => r.by && r.by !== 'preview' ? ' by ' + esc(r.by.split('@')[0]) : '';
    const card = i => {
      const r = S.status[i.id], state = stOf(i);
      const foot = state === 'open'
        ? `<button type="button" class="btn sg-done" data-sact="${i.id}:done">Mark done</button><button type="button" class="btn ghost" data-sact="${i.id}:dismissed">Dismiss</button>`
        : `<span class="note">${state === 'done' ? 'Done' : 'Dismissed'}${who(r)} · ${dateFmt(r.at)}</span><button type="button" class="btn ghost" data-sact="${i.id}:open">Reopen</button>`;
      return `<article class="sg${state !== 'open' ? ' sg-closed' : ''}">
        <div class="sg-tags"><span class="sg-tag ${icls[i.impact]}">${esc(i.impact)} impact</span><span class="sg-tag ${tcls[i.type]}">${esc(i.type)}</span><span class="sg-tag">${esc(i.effort)}</span><span class="sg-site">${siteDot(i.site)}${esc(i.site)}</span></div>
        <h3>${esc(i.title)}</h3>
        ${i.target || i.url ? `<p class="sg-target">${i.url ? plink(i.url, i.target || pathOf(i.url)) : esc(i.target)}</p>` : ''}
        <p class="sg-why">${esc(i.why)}</p>
        <p class="sg-action"><b>Do:</b> ${esc(i.action)}</p>
        ${i.detail ? `<details><summary>Ready-to-use text</summary><div class="sg-detail">${esc(i.detail)}</div></details>` : ''}
        <div class="sg-foot">${foot}</div></article>`;
    };
    const tools = `<div class="tools">${seg('stype', [['', 'All types'], ['SEO', 'SEO'], ['GEO', 'GEO'], ['AEO', 'AEO']])}${seg('sstat', [['open', 'Open'], ['done', 'Done'], ['dismissed', 'Dismissed'], ['all', 'All']])}</div>`;
    return `<section class="panel"><div class="ph"><div><h2>What to change next</h2><p class="note">${esc(S.summary || 'Ranked by impact, quick wins first. Mark each one done or dismiss it; the next run keeps your marks.')}</p></div>${tools}</div>
      <div class="sgs">${list.map(card).join('') || '<p class="empty">Nothing here for this selection</p>'}</div></section>`;
  }

  // ── Blog ideas: keywords and phrases to write about (weekly seo-suggestions run, `ideas-digest` → `save-ideas`) ──
  const LANG_NAME = { en: 'English', es: 'Spanish', pt: 'Portuguese', he: 'Hebrew' };
  function ideas(){
    const S = data.suggest || { status: {} }, I = S.ideas || { items: [] };
    const items = (I.items || []).filter(passSt), stOf = i => S.status[i.id]?.status || 'open';
    const open = items.filter(i => stOf(i) === 'open'), cnt = f => open.filter(f).length;
    const vol = open.reduce((t, i) => t + (+i.volume || 0), 0);
    setKpis([
      { l: 'Open ideas', v: N(open.length), note: I.generatedAt ? 'Updated ' + dateFmt(I.generatedAt) : 'New every Monday' },
      { l: 'High priority', v: N(cnt(i => i.priority === 'High')) },
      { l: 'New posts', v: N(cnt(i => i.kind === 'New')) },
      { l: 'Updates', v: N(cnt(i => i.kind === 'Update')), note: 'improve a post we have' },
      { l: 'Monthly searches', v: open.some(i => i.volume != null) ? N(vol) : '—', note: 'main keywords, Keyword Planner' },
    ]);
    if (!items.length) return panel('Blog ideas', 'From the weekly seo-suggestions run', '<p class="empty">No blog ideas yet. They arrive every Monday morning with the suggestions, from Keyword Planner volumes, Search Console and VNUMBER sign-ups by country.</p>');
    const rank = { High: 0, Medium: 1, Low: 2 };
    const list = items.filter(i => (st.istat === 'all' || stOf(i) === st.istat) && (!st.ilang || i.lang === st.ilang) && (!st.ikind || i.kind === st.ikind))
      .sort((a, b) => rank[a.priority] - rank[b.priority] || (+b.volume || 0) - (+a.volume || 0));
    const pcls = { High: 'sg-high', Medium: 'sg-med', Low: 'sg-low' };
    const who = r => r.by && r.by !== 'preview' ? ' by ' + esc(r.by.split('@')[0]) : '';
    const card = i => {
      const r = S.status[i.id], state = stOf(i);
      const foot = state === 'open'
        ? `<button type="button" class="btn sg-done" data-sact="${i.id}:done">Mark written</button><button type="button" class="btn ghost" data-sact="${i.id}:dismissed">Dismiss</button>`
        : `<span class="note">${state === 'done' ? 'Written' : 'Dismissed'}${who(r)} · ${dateFmt(r.at)}</span><button type="button" class="btn ghost" data-sact="${i.id}:open">Reopen</button>`;
      const facts = [i.volume != null ? `<b>${N(i.volume)}</b> searches/mo${i.market ? ' · ' + esc(i.market) : ''}` : (i.market ? esc(i.market) : ''),
        i.position != null ? `position <b>${POS(i.position)}</b>${i.impressions != null ? ' (' + N(i.impressions) + ' impressions, 3 months)' : ''}` : 'not ranking yet'].filter(Boolean).join(' · ');
      return `<article class="sg${state !== 'open' ? ' sg-closed' : ''}">
        <div class="sg-tags"><span class="sg-tag ${pcls[i.priority]}">${esc(i.priority)}</span><span class="sg-tag ${i.kind === 'New' ? 'sg-aeo' : 'sg-seo'}">${i.kind === 'New' ? 'New post' : 'Update'}</span><span class="sg-tag">${esc(LANG_NAME[i.lang] || i.lang)}</span><span class="sg-site">${siteDot(i.site)}${esc(i.site)}</span></div>
        <p class="bi-kw" dir="auto">${esc(i.keyword)}</p>
        <h3 dir="auto">${esc(i.title)}</h3>
        <p class="sg-target">${facts}</p>
        ${i.related?.length ? `<p class="bi-rel">${i.related.map(k => `<span dir="auto">${esc(k)}</span>`).join('')}</p>` : ''}
        <p class="sg-why">${esc(i.why)}</p>
        ${i.kind === 'Update' && i.url ? `<p class="sg-action"><b>Update:</b> ${plink(i.url, pathOf(i.url))}</p>` : ''}
        ${i.linkTo ? `<p class="sg-action"><b>Link to:</b> ${plink(i.linkTo, pathOf(i.linkTo))}</p>` : ''}
        ${i.questions?.length || i.notes ? `<details><summary>Questions to answer${i.notes ? ' and notes' : ''}</summary><div class="sg-detail" dir="auto">${i.questions?.length ? i.questions.map(q => '• ' + esc(q)).join('\n') : ''}${i.notes ? (i.questions?.length ? '\n\n' : '') + esc(i.notes) : ''}</div></details>` : ''}
        <div class="sg-foot">${foot}</div></article>`;
    };
    const langs = [...new Set(items.map(i => i.lang))].sort();
    const tools = `<div class="tools">${seg('ilang', [['', 'All languages'], ...langs.map(l => [l, LANG_NAME[l] || l])])}${seg('ikind', [['', 'New and updates'], ['New', 'New posts'], ['Update', 'Updates']])}${seg('istat', [['open', 'Open'], ['done', 'Written'], ['dismissed', 'Dismissed'], ['all', 'All']])}</div>`;
    return `<section class="panel"><div class="ph"><div><h2>What to write next</h2><p class="note">${esc(I.summary || 'Keywords and phrases with real search demand, ranked by priority. One solid post per topic: an idea marked Update improves a post we already have.')}</p></div>${tools}</div>
      <div class="sgs">${list.map(card).join('') || '<p class="empty">Nothing here for this selection</p>'}</div></section>`;
  }

  // ── Alerts ──
  // ── Tracking check: does GA4 / Google Ads still record purchases? ──
  // Each site's recorded purchases per web order (Reports API, creator mobile_site) over the last few complete
  // days, against the same ratio in the 28 days before. Counts never match 1:1 (attribution, app orders,
  // renewals), so only a change in the ratio is flagged. Ads conversions are by click date and revised for
  // days, so that check ends a day earlier.
  const TRACK_SIGS = [
    { k: 'ga4', real: 'orders', l: 'GA4 purchases', lag: 2 },
    { k: 'ads', real: 'orders', l: 'Google Ads purchases', lag: 3 },
    { k: 'ga4Mr', real: 'mrOrders', l: 'GA4 recharge purchases', lag: 2 },
  ];
  const addDay = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const shortDate = d => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const per100 = v => isFinite(v) ? N(v * 100) : '—';
  function trackCheck(){
    const rows = data.tracking?.rows || [];
    if (!rows.length) return [];
    const last = rows.reduce((m, r) => /^\d{4}-\d{2}-\d{2}$/.test(r.day) && r.day > m ? r.day : m, ''), out = [];
    if (!last) return [];
    SITES.forEach(({ k: site }) => {
      const by = new Map(rows.filter(r => r.site === site).map(r => [r.day, r]));
      const tot = (f, a, b) => { let s = 0; for (let d = a; d <= b; d = addDay(d, 1)) s += +(by.get(d)?.[f]) || 0; return s; };
      TRACK_SIGS.forEach(g => {
        const end = addDay(last, -(g.lag - 1));
        let n = 3; while (n < 14 && tot(g.real, addDay(end, -n + 1), end) < 20) n++;   // low-volume sites get a longer window
        const ws = addDay(end, -n + 1), bs = addDay(ws, -28), be = addDay(ws, -1);
        const w = { real: tot(g.real, ws, end), sig: tot(g.k, ws, end) }, b = { real: tot(g.real, bs, be), sig: tot(g.k, bs, be) };
        if (b.real < 20) return;                     // hardly any web orders of this kind: nothing to compare
        if (g.k === 'ads' && b.sig < 5) return;      // no Google Ads purchases for this site (no account or not used)
        const o = { site, check: g.l, n, ws, end, w, b, rw: w.real ? w.sig / w.real : NaN, rb: b.sig / b.real, sev: null, status: 'OK' };
        if (b.sig < 5 || o.rb < 0.1) { o.status = 'Not recorded'; o.sev = 'Low'; }   // under 10 per 100 orders: not really tracked
        else if (w.real < 10) o.status = 'Too few orders';
        else {
          const rel = o.rw / o.rb;
          if (w.sig === 0) { o.status = 'Stopped'; o.sev = 'High'; }
          else if (rel < 0.5) { o.status = 'Far below usual'; o.sev = 'High'; }
          else if (rel < 0.75) { o.status = 'Below usual'; o.sev = 'Medium'; }
          else if (rel > 2) { o.status = 'Above usual'; o.sev = 'Medium'; }
        }
        out.push(o);
      });
    });
    return out;
  }
  const trackIssue = o => o.status === 'Not recorded'
    ? `Only ${N(o.b.sig)} ${o.check} in the 28 days to ${shortDate(addDay(o.ws, -1))} for ${N(o.b.real)} web orders: this purchase isn't really tracked`
    : o.status === 'Stopped' ? `No ${o.check} recorded ${shortDate(o.ws)}–${shortDate(o.end)}, while the site took ${N(o.w.real)} web orders (usually ${per100(o.rb)} per 100 orders)`
    : `${N(o.w.sig)} ${o.check} for ${N(o.w.real)} web orders ${shortDate(o.ws)}–${shortDate(o.end)}: ${per100(o.rw)} per 100 orders, usually ${per100(o.rb)}${o.status === 'Above usual' ? ' (double counting?)' : ''}`;

  function alertList({ C, Pv, hasPrev }){
    const out = [], add = (sev, site, cat, path, issue) => out.push({ sev, site, cat, path, issue });
    let tk = []; try { tk = trackCheck(); } catch (e) { console.warn('tracking check', e); }
    tk.filter(passSt).filter(o => o.sev).forEach(o => add(o.sev, o.site, 'Tracking', o.check, trackIssue(o)));
    if (hasPrev) {
      const sc = gscAgg(C.daily, r => r.site), sp = gscAgg(Pv.daily, r => r.site);
      sp.forEach((p, s) => { const c = sc.get(s)?.clicks || 0; if (p.clicks >= 100 && c < p.clicks * 0.8) add(c < p.clicks * 0.6 ? 'High' : 'Medium', s, 'Traffic', '(whole site)', `Clicks down ${Math.round((1 - c / p.clicks) * 100)}% vs prior period (${N(p.clicks)} → ${N(c)})`); });
      const pc = gscAgg(C.pages, r => r.page), pp = gscAgg(Pv.pages, r => r.page);
      pp.forEach((p, u) => { const c = pc.get(u)?.clicks || 0; if (p.clicks >= 50 && c < p.clicks * 0.6) add(pageType(u) === 'Home' ? 'High' : 'Medium', p.r.site, 'Traffic', pathOf(u), `Clicks down ${Math.round((1 - c / p.clicks) * 100)}% (${N(p.clicks)} → ${N(c)})`); });
    }
    const stg = new Map(); C.ai.filter(r => STAGING_RE.test(r.host)).forEach(r => stg.set(r.host, { site: r.site, n: (stg.get(r.host)?.n || 0) + (+r.sessions || 0) }));
    stg.forEach((v, h) => add('High', v.site, 'AI search', h, `AI assistants sent ${N(v.n)} visits to this staging site`));
    data.audit.rows.filter(passSt).forEach(r => {
      const p = pathOf(r.url), traffic = +r.clicks28 > 0;
      if (+r.status >= 400) add('High', r.site, 'Technical', p, `Returns HTTP ${r.status}`);
      else if (+r.status >= 300 && traffic) add('Low', r.site, 'Technical', p, `Redirects (${r.status})${r.location ? ' to ' + r.location : ''}`);
      if (r.noindex === 'Yes') add(traffic ? 'High' : 'Medium', r.site, 'Indexing', p, 'Page is marked noindex');
      if (r.verdict && r.verdict !== 'PASS' && (traffic || (r.is_new === 'Yes' && daysSince(r.first_impression) > 14))) add('Medium', r.site, 'Indexing', p, 'Google: ' + (r.coverage || r.verdict));
      if (+r.status && +r.status < 300) {
        if (+r.desc_len === 0) add('Medium', r.site, 'On-page', p, 'No meta description');
        if (+r.h1 !== 1) add('Low', r.site, 'On-page', p, `${r.h1} H1 headings (should be 1)`);
        if (+r.title_len < 25 || +r.title_len > 60) add('Low', r.site, 'On-page', p, `Title is ${r.title_len} characters (aim for 25–60)`);
      }
    });
    data.speed.rows.filter(passSt).filter(r => r.strategy === 'mobile').forEach(r => {
      if (+r.performance < 50) add('Medium', r.site, 'Speed', pathOf(r.url), `Mobile PageSpeed score ${r.performance}/100`);
      if (r.field_rating === 'Slow') add('Medium', r.site, 'Speed', pathOf(r.url), 'Real users find this page slow (Chrome data)');
    });
    const rank = { High: 0, Medium: 1, Low: 2 };
    return out.sort((a, b) => rank[a.sev] - rank[b.sev]);
  }
  function alerts(ctx){
    const al = ctx.alerts, n = s => al.filter(a => a.sev === s).length;
    const cls = { High: 'p-loss', Medium: 'p-low', Low: 'p-sleep' };
    const cats = [...new Set(al.map(a => a.cat))].length;
    let tc = []; try { tc = trackCheck().filter(passSt); } catch (e) { console.warn('tracking check', e); }
    const tBad = tc.filter(o => o.sev === 'High' || o.sev === 'Medium').length;
    const tCls = { OK: 'p-new', 'Too few orders': 'p-sleep', 'Not recorded': 'p-sleep', 'Below usual': 'p-low', 'Above usual': 'p-low', 'Far below usual': 'p-loss', Stopped: 'p-loss' };
    const rank = { High: 0, Medium: 1, Low: 2 };
    tc.sort((a, b) => (rank[a.sev] ?? 3) - (rank[b.sev] ?? 3));
    const synced = data.tracking?.synced ? ' Updated ' + new Date(data.tracking.synced).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + '.' : '';
    return stats([['Open issues', N(al.length), false, '', 'most severe first'], ['High', N(n('High')), n('High') > 0], ['Medium', N(n('Medium'))], ['Low', N(n('Low'))], ['Tracking', tc.length ? (tBad ? N(tBad) + ' off' : 'OK') : '—', tBad > 0, '', tc.length ? 'purchases recorded vs real orders' : 'no data yet'], ['Categories', N(cats)]])
      + (tc.length ? table('tracking', 'Tracking check', 'Purchases recorded by GA4 and Google Ads per 100 real web orders (Reports API), last complete days vs the 28 days before. Only a change matters: the two never match 1:1.' + synced, [
        { l: 'Site', f: o => siteDot(o.site) + esc(o.site) }, { l: 'Check', f: o => esc(o.check), left: true }, { l: 'Days', f: o => shortDate(o.ws) + '–' + shortDate(o.end), left: true },
        { l: 'Web orders', f: o => N(o.w.real) }, { l: 'Recorded', f: o => N(o.w.sig) },
        { l: 'Per 100 orders', f: o => per100(o.rw) }, { l: 'Usual', f: o => per100(o.rb) },
        { l: 'Status', f: o => pill(o.status, tCls[o.status] || 'p-sleep') }], tc, { limit: 20 }) : '')
      + table('alerts', 'Open issues', 'Tracking, traffic drops vs prior period, staging links, broken or noindexed pages, indexing, on-page and speed issues; most severe first', [
        { l: 'Severity', f: a => pill(a.sev, cls[a.sev]) }, { l: 'Site', f: a => siteDot(a.site) + esc(a.site) }, { l: 'Category', f: a => esc(a.cat) },
        { l: 'Page', f: a => esc(a.path) }, { l: 'Issue', f: a => esc(a.issue) }], al, { limit: 40 });
  }

  render();
}
