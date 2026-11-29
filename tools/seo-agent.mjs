#!/usr/bin/env node
// Data access for the seo-suggestions skill (.claude/skills/seo-suggestions/SKILL.md). No npm packages:
// Node's crypto signs the service-account token and Firestore is called over REST.
//
//   node tools/seo-agent.mjs digest [--month 2026-10] [--preview] [--out file.json]
//       Reads the SEO collections (same ones seo.html shows) and prints a compact digest of where
//       SEO / GEO / AEO can improve: striking-distance and low-CTR queries, question searches,
//       decaying and page-2 pages, AI-assistant landings, audit and speed problems, plus the
//       status (done / dismissed) of earlier suggestions.
//   node tools/seo-agent.mjs save suggestions.json [--preview]
//       Validates the skill's suggestions and writes them to mkt_seoSuggestions/latest
//       (and a dated copy in mkt_seoSuggestHistory). --preview writes preview-data/ instead.
//
// Key: a service account with Cloud Datastore User on telecom-deals-f155b, JSON at
// ~/.config/011/seo-suggestions-sa.json (override with SEO_SA_KEY). Never commit it.
import { createSign, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT = 'telecom-deals-f155b';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KEY_PATH = process.env.SEO_SA_KEY || join(homedir(), '.config/011/seo-suggestions-sa.json');
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const COLLS = { daily: 'mkt_seoDaily', pages: 'mkt_seoPages', queries: 'mkt_seoQueries', markets: 'mkt_seoMarkets', ga4: 'mkt_seoGa4', ai: 'mkt_seoAi', landing: 'mkt_seoLanding' };
const LATEST = { audit: 'mkt_seoAudit', speed: 'mkt_seoSpeed' };
const BRAND_RE = /v\s?numbers?|\b011\b|zero eleven|globu\s?sim/i;     // same as seo.js
const QUESTION_RE = /^(how|what|which|where|why|when|who|can|could|does|do|is|are|should|will|best|cheapest)\b|\?|\bvs\.?\b/i;
const STAGING_RE = /(^|[.-])(sta|stg|staging|dev|test|qa)([.-]|$)/i;

const args = process.argv.slice(2), cmd = args[0];
const opt = n => { const i = args.indexOf('--' + n); return i < 0 ? null : (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true); };
const PREVIEW = !!opt('preview');

// ── Auth + Firestore REST ──
let token = null;
async function auth(){
  if (token) return token;
  if (!existsSync(KEY_PATH)) throw new Error(`No service-account key at ${KEY_PATH}. Create one (Cloud Datastore User on ${PROJECT}) or run with --preview.`);
  const sa = JSON.parse(readFileSync(KEY_PATH, 'utf8')), now = Math.floor(Date.now() / 1000);
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 });
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: unsigned + '.' + sig }) });
  const j = await r.json(); if (!j.access_token) throw new Error('Token request failed: ' + (j.error_description || j.error || r.status));
  return token = j.access_token;
}
async function api(path, init = {}){
  const r = await fetch(BASE + path, { ...init, headers: { authorization: 'Bearer ' + await auth(), 'content-type': 'application/json', ...(init.headers || {}) } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`Firestore ${init.method || 'GET'} ${path}: ${r.status} ${await r.text()}`);
  return r.json();
}
const fval = v => v == null ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? +v.integerValue : 'doubleValue' in v ? v.doubleValue : 'booleanValue' in v ? v.booleanValue : 'timestampValue' in v ? v.timestampValue : 'nullValue' in v ? null : v;
const fields = d => Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, fval(v)]));
const toFields = o => ({ fields: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : { stringValue: String(v) }])) });
async function listDocs(coll){
  const out = []; let page = '';
  do { const j = await api(`/${coll}?pageSize=100${page ? '&pageToken=' + page : ''}`); if (!j) break; (j.documents || []).forEach(d => out.push({ id: d.name.split('/').pop(), ...fields(d) })); page = j.nextPageToken || ''; } while (page);
  return out;
}
const rowsOf = x => { const cols = JSON.parse(x.cols || '[]'); return JSON.parse(x.rows || '[]').map(r => Object.fromEntries(cols.map((c, i) => [c, r[i]]))); };

// ── Loading (Firestore, or preview-data/ for a dry run) ──
const pv = (n, empty) => { const f = join(ROOT, 'preview-data', n + '.json'); return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : empty; };
async function loadMonths(coll){
  if (PREVIEW) return pv(coll, { months: {} }).months;
  const m = {}; (await listDocs(coll)).forEach(d => { if (d.rows) m[d.month || d.id] = rowsOf(d); }); return m;
}
async function loadLatest(coll){
  if (PREVIEW) return pv(coll, { rows: [] });
  const d = await api(`/${coll}/latest`); if (!d) return { rows: [] };
  const x = fields(d); return { rows: rowsOf(x), synced: x.syncedAt || null };
}
async function loadStatuses(){
  if (PREVIEW) return pv('mkt_seoSuggestStatus', { rows: [] }).rows;
  return (await listDocs('mkt_seoSuggestStatus')).map(({ id, ...x }) => ({ id, ...x }));
}
async function loadPrevSuggestions(){
  if (PREVIEW) return pv('mkt_seoSuggestions', { items: [] }).items || [];
  const d = await api('/mkt_seoSuggestions/latest'); if (!d) return [];
  try { return JSON.parse(fields(d).items || '[]'); } catch { return []; }
}

// ── Helpers ──
const agg = (rows, kf) => { const m = new Map(); rows.forEach(r => { const k = kf(r); const a = m.get(k) || { k, site: r.site, clicks: 0, impressions: 0, posw: 0 }; a.clicks += +r.clicks || 0; a.impressions += +r.impressions || 0; a.posw += +r.posw || 0; m.set(k, a); }); return m; };
const pos = a => a && a.impressions ? +(a.posw / a.impressions).toFixed(1) : null;
const ctr = a => a && a.impressions ? +(a.clicks / a.impressions * 100).toFixed(2) : null;
const sum = (rows, f) => rows.reduce((s, r) => s + (+r[f] || 0), 0);
const pageType = u => { let p; try { p = new URL(u).pathname.toLowerCase(); } catch { p = String(u).toLowerCase(); } if (/^\/([a-z]{2}(-[a-z]{2})?\/?)?$/.test(p)) return 'Home'; if (/\/(blogs?|news|articles?|posts?|guides?)(\/|$)/.test(p)) return 'Blog'; if (/\/(lp|landing|go|promo|offers?)(\/|$)/.test(p) || /^https?:\/\/lp[.-]/i.test(u)) return 'Landing'; return 'Site page'; };
const hostOf = u => { try { return new URL(u).host; } catch { return String(u).replace(/^https?:\/\//, '').split('/')[0]; } };
const row = (a, prev) => ({ site: a.site, clicks: a.clicks, impressions: a.impressions, ctr: ctr(a), position: pos(a), ...(prev ? { prevClicks: prev.clicks, prevPosition: pos(prev) } : {}) });

async function digest(){
  const data = {}; for (const [n, c] of Object.entries(COLLS)) data[n] = await loadMonths(c);
  const audit = await loadLatest(LATEST.audit), speed = await loadLatest(LATEST.speed);
  const keys = Object.keys(data.daily).sort(), thisMonth = new Date().toISOString().slice(0, 7);
  const month = typeof opt('month') === 'string' ? opt('month') : [...keys].reverse().find(k => k < thisMonth) || keys[keys.length - 1];
  const prevMonth = keys[keys.indexOf(month) - 1];
  if (!month) throw new Error('No SEO data found.');
  const cur = n => data[n][month] || [], prv = n => (prevMonth && data[n][prevMonth]) || [];

  const sites = [...new Set(cur('daily').map(r => r.site))].map(s => {
    const c = agg(cur('daily').filter(r => r.site === s), () => s).get(s), p = agg(prv('daily').filter(r => r.site === s), () => s).get(s);
    const og = rows => rows.filter(r => r.site === s && r.channel === 'Organic Search');
    return { site: s, ...row(c, p), organicSessions: sum(og(cur('ga4')), 'sessions'), organicKeyEvents: sum(og(cur('ga4')), 'keyEvents') };
  });

  const qk = r => r.site + '|' + r.query, qc = agg(cur('queries'), qk), qp = agg(prv('queries'), qk);
  const qrow = a => ({ query: a.k.split('|').slice(1).join('|'), ...row(a, qp.get(a.k)) });
  const nonBrand = [...qc.values()].filter(a => !BRAND_RE.test(a.k.split('|')[1]));
  const strikingDistance = nonBrand.filter(a => pos(a) >= 4 && pos(a) <= 20 && a.impressions >= 50).sort((a, b) => b.impressions - a.impressions).slice(0, 40).map(qrow);
  const lowCtrQueries = nonBrand.filter(a => a.impressions >= 500 && pos(a) <= 10 && ctr(a) < 2).sort((a, b) => b.impressions - a.impressions).slice(0, 20).map(qrow);
  const questionSearches = [...qc.values()].filter(a => QUESTION_RE.test(a.k.split('|')[1])).sort((a, b) => b.impressions - a.impressions).slice(0, 30).map(qrow);
  const losingQueries = [...qc.values()].map(a => ({ a, d: a.clicks - (qp.get(a.k)?.clicks || 0) })).filter(x => x.d < -10).sort((x, y) => x.d - y.d).slice(0, 15).map(x => qrow(x.a));

  const pc = agg(cur('pages'), r => r.page), pp = agg(prv('pages'), r => r.page);
  const prow = a => ({ page: a.k, type: pageType(a.k), ...row(a, pp.get(a.k)) });
  const topPages = [...pc.values()].sort((a, b) => b.clicks - a.clicks).slice(0, 15).map(prow);
  const decayingPages = [...pc.values()].filter(a => (pp.get(a.k)?.clicks || 0) >= 10 && a.clicks < pp.get(a.k).clicks * 0.8).sort((a, b) => (a.clicks - pp.get(a.k).clicks) - (b.clicks - pp.get(b.k).clicks)).slice(0, 20).map(prow);
  const pageTwoPages = [...pc.values()].filter(a => pos(a) >= 11 && pos(a) <= 20).sort((a, b) => b.impressions - a.impressions).slice(0, 20).map(prow);
  const lowCtrPages = [...pc.values()].filter(a => a.impressions >= 1000 && ctr(a) < 1.5).sort((a, b) => b.impressions - a.impressions).slice(0, 15).map(prow);

  const aiRows = cur('ai'), aiAgg = (kf) => { const m = new Map(); aiRows.forEach(r => { const k = kf(r); const a = m.get(k) || { k, site: r.site, sessions: 0, keyEvents: 0 }; a.sessions += +r.sessions || 0; a.keyEvents += +r.keyEvents || 0; m.set(k, a); }); return [...m.values()].sort((a, b) => b.sessions - a.sessions); };
  const aiSearch = {
    sessions: sum(aiRows, 'sessions'), prevSessions: sum(prv('ai'), 'sessions'), keyEvents: sum(aiRows, 'keyEvents'),
    bySource: aiAgg(r => r.source).slice(0, 10).map(a => ({ source: a.k, sessions: a.sessions, keyEvents: a.keyEvents })),
    landingPages: aiAgg(r => 'https://' + r.host + r.page).slice(0, 20).map(a => ({ page: a.k, site: a.site, sessions: a.sessions, keyEvents: a.keyEvents, staging: STAGING_RE.test(hostOf(a.k)) })),
  };

  const auditIssues = audit.rows.map(r => {
    const issues = [];
    if (+r.status >= 400) issues.push('HTTP ' + r.status); else if (+r.status >= 300) issues.push('redirect → ' + (r.location || '?'));
    if (r.noindex === 'Yes') issues.push('noindex');
    if (r.verdict && r.verdict !== 'PASS') issues.push('not indexed: ' + (r.coverage || r.verdict));
    if (+r.status < 300) {
      if (+r.title_len < 25 || +r.title_len > 60) issues.push('title ' + r.title_len + ' chars');
      if (+r.desc_len === 0) issues.push('no meta description'); else if (+r.desc_len < 70 || +r.desc_len > 160) issues.push('description ' + r.desc_len + ' chars');
      if (+r.h1 !== 1) issues.push(r.h1 + ' H1s');
      if (+r.img_no_alt > 0) issues.push(r.img_no_alt + ' images without alt');
      if (+r.words && +r.words < 300) issues.push('thin: ' + r.words + ' words');
    }
    return { site: r.site, page: r.url, clicks28: +r.clicks28 || 0, isNew: r.is_new === 'Yes', issues };
  }).filter(r => r.issues.length).sort((a, b) => b.clicks28 - a.clicks28).slice(0, 30);
  const speedIssues = speed.rows.filter(r => +r.performance < 50 || r.field_rating === 'Slow').map(r => ({ site: r.site, page: r.url, strategy: r.strategy, performance: +r.performance, lcp_s: +r.lcp_s, cls: +r.cls, inp_ms: +r.field_inp_ms || null, fieldRating: r.field_rating || null })).slice(0, 20);

  const mk = agg(cur('markets'), r => String(r.country).toLowerCase());
  const markets = [...mk.values()].sort((a, b) => b.clicks - a.clicks).slice(0, 12).map(a => ({ country: a.k, clicks: a.clicks, impressions: a.impressions, ctr: ctr(a), position: pos(a) }));

  const statuses = await loadStatuses(), prevItems = await loadPrevSuggestions();
  const byId = new Map(prevItems.map(i => [i.id, i]));
  const earlierSuggestions = statuses.map(s => ({ id: s.id, key: byId.get(s.id)?.key || s.key || null, title: byId.get(s.id)?.title || s.title || null, status: s.status, at: s.at || null }));

  return { generatedFrom: PREVIEW ? 'preview-data (synthetic)' : 'Firestore ' + PROJECT, month, prevMonth: prevMonth || null, auditSynced: audit.synced || null, speedSynced: speed.synced || null,
    sites, strikingDistance, lowCtrQueries, questionSearches, losingQueries, topPages, decayingPages, pageTwoPages, lowCtrPages, aiSearch, auditIssues, speedIssues, markets,
    openFromLastRun: prevItems.filter(i => !statuses.some(s => s.id === i.id)).map(i => ({ id: i.id, key: i.key, title: i.title })), earlierSuggestions };
}

// ── Save ──
const TYPES = ['SEO', 'GEO', 'AEO'], IMPACT = ['High', 'Medium', 'Low'], EFFORT = ['Quick', 'Medium', 'Big'];
function validate(doc){
  const items = Array.isArray(doc) ? doc : doc.items, errs = [];
  if (!Array.isArray(items) || !items.length) throw new Error('Expected {items:[…]} with at least one suggestion.');
  const seen = new Set();
  const out = items.map((s, i) => {
    const e = m => errs.push(`items[${i}] ${m}`);
    if (!TYPES.includes(s.type)) e('type must be ' + TYPES.join('/'));
    if (!IMPACT.includes(s.impact)) e('impact must be ' + IMPACT.join('/'));
    if (!EFFORT.includes(s.effort)) e('effort must be ' + EFFORT.join('/'));
    ['key', 'site', 'title', 'why', 'action'].forEach(f => { if (!s[f] || typeof s[f] !== 'string') e(f + ' is required'); });
    if (s.title && s.title.length > 120) e('title over 120 characters');
    const id = createHash('sha1').update(String(s.key)).digest('hex').slice(0, 12);
    if (seen.has(id)) e('duplicate key ' + s.key); seen.add(id);
    return { id, key: s.key, type: s.type, impact: s.impact, effort: s.effort, site: s.site, title: s.title, target: s.target || '', url: s.url || '', why: s.why, action: s.action, detail: s.detail || '' };
  });
  if (errs.length) throw new Error('Invalid suggestions:\n' + errs.join('\n'));
  return { items: out, summary: (!Array.isArray(doc) && doc.summary) || '', month: (!Array.isArray(doc) && doc.month) || '' };
}
async function save(file){
  const { items, summary, month } = validate(JSON.parse(readFileSync(file, 'utf8')));
  const at = new Date().toISOString(), body = { generatedAt: at, month, summary, count: items.length, items: JSON.stringify(items) };
  if (PREVIEW) { writeFileSync(join(ROOT, 'preview-data/mkt_seoSuggestions.json'), JSON.stringify({ ...body, items }, null, 1)); return `Saved ${items.length} suggestions to preview-data/mkt_seoSuggestions.json`; }
  await api('/mkt_seoSuggestions/latest', { method: 'PATCH', body: JSON.stringify(toFields(body)) });
  await api('/mkt_seoSuggestHistory/' + at.slice(0, 10), { method: 'PATCH', body: JSON.stringify(toFields(body)) });
  return `Saved ${items.length} suggestions to mkt_seoSuggestions/latest (history: mkt_seoSuggestHistory/${at.slice(0, 10)})`;
}

try {
  if (cmd === 'digest') { const d = JSON.stringify(await digest(), null, 1); const out = opt('out'); if (typeof out === 'string') { writeFileSync(out, d); console.log('Digest written to ' + out); } else console.log(d); }
  else if (cmd === 'save' && args[1] && !args[1].startsWith('--')) console.log(await save(args[1]));
  else { console.error('Usage: node tools/seo-agent.mjs digest [--month YYYY-MM] [--preview] [--out file] | save suggestions.json [--preview]'); process.exit(2); }
} catch (e) { console.error(e.message); process.exit(1); }
