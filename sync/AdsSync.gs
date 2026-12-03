/**
 * Google Ads → Firestore sync for marketing.011telecom.com
 *
 * Runs as a Google Apps Script (same pattern as DriveSync.gs in the deals
 * dashboard): it calls the Google Ads API and Firestore with the signed-in
 * user's own Google login — no server, no stored passwords.
 *
 * Writes the collections the dashboard reads:
 *   mkt_markets     one doc per market (name, currency, tracking status)
 *   mkt_campaigns   one doc per campaign (name, type, status, daily budget)
 *   mkt_dailyStats  one doc per campaign per day (spend, clicks, conversions…)
 *
 * Setup: see sync/README.md. Entry points:
 *   backfill()   first run — last 180 days
 *   dailySync()  scheduled daily — last 14 days (Google revises recent conversions)
 *   keywordSync()  weekly (installKeywordTrigger, Mondays ~7am, before the 9am SEO suggestions run):
 *                  Keyword Planner ideas + monthly search volume for the blog topics in KEYWORD_GROUPS
 *                  → mkt_seoKeywords/latest (read by tools/seo-agent.mjs and the SEO page's Blog ideas tab)
 */

// ───────────────────────── Config ─────────────────────────
var CONFIG = {
  API_VERSION: 'v25',
  DEVELOPER_TOKEN: PropertiesService.getScriptProperties().getProperty('DEVELOPER_TOKEN'),
  // Manager account "011Global (MCC)" 624-832-7649, which the developer token belongs to.
  LOGIN_CUSTOMER_ID: '6248327649',
  FIRESTORE: 'projects/telecom-deals-f155b/databases/(default)/documents',
  // Google Ads account per market, digits only (no dashes). brand: '011global' | 'vnumber'.
  MARKETS: [
    { id: 'il', customerId: '2438876474', brand: '011global', name: 'Israel', flags: ['🇮🇱'],
      subtitle: 'Number porting · Israelis abroad & olim from the US/Canada', language: 'Hebrew & English' },
    { id: 'br', customerId: '1220279929', brand: '011global', name: 'Brazil', flags: ['🇧🇷'],
      subtitle: 'Brazilians abroad · calls and numbers', language: 'Portuguese & English' },
    { id: 'vn', customerId: '9996774190', brand: 'vnumber', name: 'VNUMBER', flags: ['🌐'],
      subtitle: 'VNUMBER brand · all campaigns', language: 'English' },
  ],
  // USD per 1 unit of account currency, for cross-market totals on the overview.
  USD_RATES: { USD: 1, ILS: 0.27, BRL: 0.18, EUR: 1.08 },
  // A market counts as "recording" if a purchase was recorded within this many days.
  RECORDING_WINDOW_DAYS: 3,
};

// Conversion action categories counted as leads; PURCHASE counts as purchases.
var LEAD_CATEGORIES = ['SUBMIT_LEAD_FORM', 'CONTACT', 'PHONE_CALL_LEAD', 'IMPORTED_LEAD', 'QUALIFIED_LEAD',
  'CONVERTED_LEAD', 'REQUEST_QUOTE', 'BOOK_APPOINTMENT', 'SIGNUP'];

// ───────────────────────── Entry points ─────────────────────────
function backfill() { syncAll_(180); }
/** Run once to extend history to two years (for 6- and 12-month ranges with a comparison period). */
function backfillTwoYears() { syncAll_(730); }
function dailySync() { syncAll_(14); }

/** Run once: schedules dailySync every day around 2am (script time zone). */
function installDailyTrigger() {
  requireScopes_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailySync') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('dailySync').timeBased().everyDays(1).atHour(2).create();
}

/** Quick check that the token and account IDs work, without writing anything. */
function testConnection() {
  requireScopes_();
  CONFIG.MARKETS.forEach(function (m) {
    var rows = gaql_(m.customerId, 'SELECT customer.descriptive_name, customer.currency_code FROM customer');
    Logger.log(m.id + ': ' + JSON.stringify(rows[0] && rows[0].customer));
  });
}

// ───────────────────────── Keyword Planner (blog ideas) ─────────────────────────
// Seed topics per site × language × countries. Keyword Planner returns related phrases with average
// monthly searches for those countries; the SEO suggestions run turns the best ones into blog ideas.
// Follows the brand audience split: olim/aliyah (EN+HE) is VNUMBER's; "keep your Israeli number abroad" is 011 Global's.
// Override with Script property KEYWORD_GROUPS (same JSON shape). Language and country IDs:
// https://developers.google.com/google-ads/api/data/codes-formats
var LANG = { en: 1000, es: 1003, pt: 1014, he: 1027 };
var GEO = { US: 2840, CA: 2124, GB: 2826, AU: 2036, IN: 2356, PH: 2608, NG: 2566, IL: 2376, MX: 2484, CO: 2170,
  AR: 2032, ES: 2724, PE: 2604, CL: 2152, BR: 2076, PT: 2620, DE: 2276 };
var KEYWORD_GROUPS = [
  { site: 'VNumber', group: 'Virtual numbers (EN)', lang: 'en', geos: ['US', 'GB', 'CA', 'IN', 'PH', 'AU', 'NG'],
    seeds: ['virtual phone number', 'us phone number from abroad', 'virtual number for whatsapp', 'second phone number',
            'receive sms online', 'uk virtual number', 'phone number for verification', 'keep us phone number abroad'] },
  { site: 'VNumber', group: 'Olim: keep a US number in Israel (EN)', lang: 'en', geos: ['IL', 'US', 'CA'],
    seeds: ['keep us phone number in israel', 'us number in israel', 'aliyah phone number', 'american phone number in israel'] },
  { site: 'VNumber', group: 'Olim (HE)', lang: 'he', geos: ['IL'],
    seeds: ['מספר אמריקאי בישראל', 'מספר וירטואלי', 'מספר טלפון אמריקאי'] },
  { site: 'VNumber', group: 'Números virtuales (ES)', lang: 'es', geos: ['MX', 'CO', 'AR', 'ES', 'PE', 'CL', 'US'],
    seeds: ['numero virtual', 'numero virtual estados unidos', 'numero de telefono virtual', 'numero virtual para whatsapp',
            'recibir sms online', 'recuperar numero de telefono', 'numero de usa'] },
  { site: 'VNumber', group: 'Números virtuais (PT)', lang: 'pt', geos: ['BR', 'PT'],
    seeds: ['numero virtual', 'numero virtual americano', 'numero virtual para whatsapp', 'numero sem chip', 'receber sms online'] },
  { site: '011 Global', group: 'Israelis abroad (EN)', lang: 'en', geos: ['US', 'CA', 'GB', 'AU', 'DE'],
    seeds: ['keep israeli phone number abroad', 'israeli phone number', 'call israel from usa', 'israeli number abroad'] },
  { site: '011 Global', group: 'Israelis abroad (HE)', lang: 'he', geos: ['IL', 'US'],
    seeds: ['מספר ישראלי בחו"ל', 'שמירת מספר ישראלי', 'ניוד מספר', 'שיחות לישראל מחו"ל'] },
  { site: '011 Global', group: 'Brazil corridor (PT)', lang: 'pt', geos: ['US', 'BR', 'PT'],
    seeds: ['ligar para o brasil', 'numero brasileiro no exterior', 'chip brasileiro nos eua', 'ligacao internacional para o brasil'] },
  { site: '011 Global', group: 'Hispanic corridors (ES)', lang: 'es', geos: ['US'],
    seeds: ['llamadas a mexico', 'recargas a cuba', 'recarga movil internacional', 'llamar a colombia desde usa'] },
  { site: '011 Global', group: 'Philippines corridor (EN)', lang: 'en', geos: ['US', 'CA'],
    seeds: ['call philippines from us', 'send load to philippines', 'cheap calls to philippines'] },
  { site: 'GlobuSIM', group: 'Travel eSIM (EN)', lang: 'en', geos: ['US', 'GB', 'IL', 'CA'],
    seeds: ['travel esim', 'esim for europe', 'esim israel', 'international esim'] },
  { site: 'GlobuSIM', group: 'Travel eSIM (HE)', lang: 'he', geos: ['IL'], seeds: ['esim לחו"ל', 'סים לחו"ל', 'esim לארצות הברית'] },
  { site: 'GlobuSIM', group: 'Travel eSIM (ES)', lang: 'es', geos: ['MX', 'AR', 'CO', 'ES'], seeds: ['esim para viajar', 'esim internacional'] },
  { site: 'GlobuSIM', group: 'Travel eSIM (PT)', lang: 'pt', geos: ['BR'], seeds: ['esim internacional', 'chip para viagem'] },
];
var KEYWORDS_PER_GROUP = 150;

function keywordSync() {
  requireScopes_();
  if (!CONFIG.DEVELOPER_TOKEN) throw new Error('Set DEVELOPER_TOKEN in Project Settings → Script properties.');
  var o = PropertiesService.getScriptProperties().getProperty('KEYWORD_GROUPS'), groups = o ? JSON.parse(o) : KEYWORD_GROUPS;
  var acct = {}; CONFIG.MARKETS.forEach(function (m) { if (!acct[m.brand]) acct[m.brand] = m.customerId; });
  var rows = [], log = [];
  groups.forEach(function (g) {
    var cid = acct.vnumber || acct['011global'];   // ideas don't depend on the account; the VNUMBER one bills in USD, so bids are USD
    var ideas = keywordIdeas_(cid, g);
    ideas.sort(function (a, b) { return b.volume - a.volume; }).slice(0, KEYWORDS_PER_GROUP).forEach(function (k) {
      rows.push([g.site, g.group, g.lang, g.geos.join(' '), k.text, k.volume, k.competition, k.bidHigh, k.trend]);
    });
    log.push(g.group + ' ' + ideas.length);
    Utilities.sleep(1100);   // Keyword Planner allows about one request per second
  });
  commit_([upsert_('mkt_seoKeywords/latest', {
    cols: JSON.stringify(['site', 'group', 'lang', 'geos', 'keyword', 'volume', 'competition', 'bidHigh', 'trend']),
    rows: JSON.stringify(rows), rowCount: rows.length, source: 'keyword-planner', syncedAt: new Date().toISOString(),
  })]);
  Logger.log('Keywords: ' + rows.length + ' · ' + log.join(' · '));
}

/** Run once: keywordSync() every Monday around 7am (before the 9am SEO suggestions run). */
function installKeywordTrigger() {
  requireScopes_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'keywordSync') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('keywordSync').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).create();
}

// KeywordPlanIdeaService.GenerateKeywordIdeas → [{text, volume, competition, bidHigh (top-of-page bid, high range, USD), trend}]
// trend = last 3 months' searches vs the 3 before, as a ratio (1.2 = +20%), or null.
function keywordIdeas_(cid, g) {
  var out = [], token = '';
  do {
    var body = {
      language: 'languageConstants/' + LANG[g.lang],
      geoTargetConstants: g.geos.map(function (c) { return 'geoTargetConstants/' + GEO[c]; }),
      keywordPlanNetwork: 'GOOGLE_SEARCH', includeAdultKeywords: false,
      keywordSeed: { keywords: g.seeds.slice(0, 20) }, pageSize: 1000,
    };
    if (token) body.pageToken = token;
    var resp = UrlFetchApp.fetch('https://googleads.googleapis.com/' + CONFIG.API_VERSION + '/customers/' + cid + ':generateKeywordIdeas', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true, payload: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'developer-token': CONFIG.DEVELOPER_TOKEN, 'login-customer-id': CONFIG.LOGIN_CUSTOMER_ID },
    });
    if (resp.getResponseCode() !== 200) throw new Error('Keyword Planner ' + resp.getResponseCode() + ' (' + g.group + '): ' + resp.getContentText().slice(0, 1000));
    var j = JSON.parse(resp.getContentText());
    (j.results || []).forEach(function (r) {
      var m = r.keywordIdeaMetrics || {}, v = +m.avgMonthlySearches || 0, mv = m.monthlySearchVolumes || [];
      var sum = function (a) { return a.reduce(function (s, x) { return s + (+x.monthlySearches || 0); }, 0); };
      var last3 = sum(mv.slice(-3)), prev3 = sum(mv.slice(-6, -3));
      out.push({ text: r.text, volume: v, competition: m.competition || '', bidHigh: m.highTopOfPageBidMicros ? Math.round(m.highTopOfPageBidMicros / 1e4) / 100 : null,
        trend: prev3 ? Math.round(last3 / prev3 * 100) / 100 : null });
    });
    token = j.nextPageToken || '';
  } while (token && out.length < 3000);
  return out.filter(function (k) { return k.volume >= 10; });
}

// ───────────────────────── Sync ─────────────────────────
// Google shows each permission as its own checkbox; if one was left unticked,
// Apps Script won't ask again unless the script requires it. This re-prompts.
function requireScopes_() { ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL); }

function syncAll_(days) {
  requireScopes_();
  if (!CONFIG.DEVELOPER_TOKEN || !CONFIG.LOGIN_CUSTOMER_ID) throw new Error('Set DEVELOPER_TOKEN in Project Settings → Script properties.');
  var end = ymd_(addDays_(new Date(), -1));
  var start = ymd_(addDays_(new Date(), -days));
  CONFIG.MARKETS.forEach(function (m) { syncMarket_(m, start, end); });
}

function syncMarket_(m, start, end) {
  var cid = m.customerId;
  var customer = gaql_(cid, 'SELECT customer.currency_code FROM customer')[0].customer;
  var currency = customer.currencyCode;

  // Campaigns (current state).
  var camps = gaql_(cid,
    "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign_budget.amount_micros " +
    "FROM campaign WHERE campaign.status != 'REMOVED'");

  // Daily performance per campaign.
  var perf = gaql_(cid,
    "SELECT campaign.id, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, " +
    "metrics.conversions, metrics.conversions_value FROM campaign " +
    "WHERE segments.date BETWEEN '" + start + "' AND '" + end + "' AND campaign.status != 'REMOVED'");

  // Conversions split by action category (leads vs purchases).
  var byAction = gaql_(cid,
    "SELECT campaign.id, segments.date, segments.conversion_action_category, metrics.conversions " +
    "FROM campaign WHERE segments.date BETWEEN '" + start + "' AND '" + end + "' AND metrics.conversions > 0");

  var split = {};
  byAction.forEach(function (r) {
    var key = r.campaign.id + '_' + r.segments.date;
    var s = split[key] || (split[key] = { leads: 0, purchases: 0 });
    var n = +r.metrics.conversions || 0;
    if (r.segments.conversionActionCategory === 'PURCHASE') s.purchases += n;
    else if (LEAD_CATEGORIES.indexOf(r.segments.conversionActionCategory) >= 0) s.leads += n;
  });

  var writes = [];
  camps.forEach(function (r) {
    writes.push(upsert_('mkt_campaigns/' + m.id + '-' + r.campaign.id, {
      marketId: m.id,
      platform: 'google',
      googleAdsId: String(r.campaign.id),
      name: r.campaign.name,
      type: channelLabel_(r.campaign.advertisingChannelType),
      status: r.campaign.status,                           // ENABLED | PAUSED
      dailyBudget: r.campaignBudget ? (+r.campaignBudget.amountMicros || 0) / 1e6 : 0,
    }));
  });
  perf.forEach(function (r) {
    var campaignId = m.id + '-' + r.campaign.id, s = split[r.campaign.id + '_' + r.segments.date] || { leads: 0, purchases: 0 };
    writes.push(upsert_('mkt_dailyStats/' + campaignId + '_' + r.segments.date, {
      campaignId: campaignId, marketId: m.id, platform: 'google', date: r.segments.date,
      impressions: +r.metrics.impressions || 0,
      clicks: +r.metrics.clicks || 0,
      cost: (+r.metrics.costMicros || 0) / 1e6,
      conversions: +r.metrics.conversions || 0,
      leads: s.leads, purchases: s.purchases,
      value: +r.metrics.conversionsValue || 0,
    }));
  });
  writes.push(upsert_('mkt_markets/' + m.id, {
    name: m.name, brand: m.brand, subtitle: m.subtitle, flags: m.flags, language: m.language,
    currency: currency, usdRate: CONFIG.USD_RATES[currency] || 1,
    tracking: trackingStatus_(cid),
    syncedAt: new Date().toISOString(),
  }));
  commit_(writes);
  Logger.log(m.id + ': ' + camps.length + ' campaigns, ' + perf.length + ' campaign-days (' + start + ' → ' + end + ')');
}

/** Last day with a recorded purchase in the past year → recording / not_recording. */
function trackingStatus_(cid) {
  var rows = gaql_(cid,
    "SELECT segments.date, segments.conversion_action_category, metrics.conversions FROM campaign " +
    "WHERE segments.date BETWEEN '" + ymd_(addDays_(new Date(), -365)) + "' AND '" + ymd_(new Date()) + "' " +
    "AND segments.conversion_action_category = 'PURCHASE' AND metrics.conversions > 0");
  var last = rows.reduce(function (acc, r) { return r.segments.date > acc ? r.segments.date : acc; }, '');
  var recent = last && last >= ymd_(addDays_(new Date(), -CONFIG.RECORDING_WINDOW_DAYS));
  return {
    status: recent ? 'recording' : 'not_recording',
    lastConversion: last || null,
    note: recent ? '' : (last ? 'No purchases recorded since ' + last + '.' : 'No purchases recorded in the last 12 months.'),
  };
}

// ───────────────────────── Google Ads API ─────────────────────────
function gaql_(customerId, query) {
  var url = 'https://googleads.googleapis.com/' + CONFIG.API_VERSION + '/customers/' + customerId + '/googleAds:searchStream';
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
      'developer-token': CONFIG.DEVELOPER_TOKEN,
      'login-customer-id': CONFIG.LOGIN_CUSTOMER_ID,
    },
    payload: JSON.stringify({ query: query }),
    muteHttpExceptions: true,
  });
  if (resp.getResponseCode() !== 200) throw new Error('Google Ads API ' + resp.getResponseCode() + ' for ' + customerId + ': ' + resp.getContentText().slice(0, 1500));
  var out = [];
  JSON.parse(resp.getContentText()).forEach(function (batch) { (batch.results || []).forEach(function (r) { out.push(r); }); });
  return out;
}

function channelLabel_(t) {
  return { SEARCH: 'Search', PERFORMANCE_MAX: 'Performance Max', DISPLAY: 'Display', VIDEO: 'YouTube',
           DEMAND_GEN: 'Demand Gen', SHOPPING: 'Shopping', MULTI_CHANNEL: 'App' }[t] || t;
}

// ───────────────────────── Firestore ─────────────────────────
function upsert_(path, obj) {
  return { update: { name: CONFIG.FIRESTORE + '/' + path, fields: toFields_(obj) } };
}

function commit_(writes) {
  var url = 'https://firestore.googleapis.com/v1/' + CONFIG.FIRESTORE + ':commit';
  for (var i = 0; i < writes.length; i += 400) {
    var resp = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      payload: JSON.stringify({ writes: writes.slice(i, i + 400) }),
      muteHttpExceptions: true,
    });
    if (resp.getResponseCode() !== 200) throw new Error('Firestore ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 1500));
  }
}

function toValue_(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue_) } };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'object') return { mapValue: { fields: toFields_(v) } };
  return { stringValue: String(v) };
}
function toFields_(obj) {
  var f = {};
  Object.keys(obj).forEach(function (k) { f[k] = toValue_(obj[k]); });
  return f;
}

// ───────────────────────── Dates ─────────────────────────
function addDays_(d, n) { var x = new Date(d); x.setDate(x.getDate() + n); return x; }
function ymd_(d) { return Utilities.formatDate(d, Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
