# 011 Global — Marketing

## Project Overview
Marketing dashboard for **011 Global**'s Google Ads campaigns, which target
Israel and Brazil markets. Four sections, plus a Sales page (below):

1. **Performance** — campaigns and conversions grouped by **market**. Two markets:
   **Israel** (number porting, per the strategy doc — Israelis abroad and US/Canadian
   olim, 7 campaigns + legacy Performance Max, account in ILS) and **Brazil**
   (placeholder campaigns until it has a strategy, USD), plus **VNUMBER**
   (separate brand, Google Ads 999-677-4190, USD). Markets carry a `brand`
   ('011global' default | 'vnumber'); the top-bar brand filter scopes every view. Overview of all
   markets plus a detail page per market (daily spend/conversions, conversions
   by action, campaign table, pending proposals).
2. **Campaigns** — spend, clicks and conversions charts for all campaigns, or
   filtered by market / one campaign / several ticked campaigns combined.
3. **Landing pages** — the shared list of where each campaign sends traffic
   (URL, market, language, campaigns/audience, main conversion path, headline,
   status, notes). Real data, editable by the team; one click adds the 8 pages
   from the Israel strategy. New ads and suggestions should point at pages here.
4. **Reviews** — proposals made by the daily rule checks and the weekly agent
   review (budget changes, pauses, keywords, bid strategy, new creatives), with
   Approve/Reject, decision history, weekly review summaries and an activity log.

Sibling of [011-deals-dashboard](https://github.com/marcelo011global/011-deals-dashboard)
(deals.011telecom.com, 011 Telecom) and teligen-crm: same build philosophy (single HTML
file, vanilla JS, Firebase, GitHub Pages). Branded 011 Global: `logo.png` (trimmed from the official logo), `favicon.png` (the orange "011" speech bubble), brand orange `#EE7805` sampled from the logo.

## Live URL
- Production: https://marketing.011telecom.com (GitHub Pages — see Setup below)
- Local: serve the folder and open `http://localhost:<port>/?preview` — skips
  sign-in and runs fully on sample data without touching Firestore (localhost only).

## Tech Stack
- **Frontend**: `index.html` only — vanilla JS, no framework, no build step
- **Database/Auth**: the **same Firebase project as the deals dashboard**
  (`telecom-deals-f155b`), so one login works on both sites. All marketing data
  lives in `mkt_*` collections.
- **Auth**: Email/Password + Google Sign-In, restricted to `@011global.com` / `@011telecom.com`.
  No sign-up form here — accounts are created on deals.011telecom.com.
- **Hosting**: GitHub Pages, custom domain in `CNAME`.
- **Google Ads sync**: `sync/AdsSync.gs`, a Google Apps Script (same pattern as
  `DriveSync.gs`) that calls the Google Ads API with the owner's login and writes
  `mkt_markets`, `mkt_campaigns`, `mkt_dailyStats` daily. Setup in `sync/README.md`.
- **Meta sync**: `sync/MetaSync.gs`, same pattern via the Meta Marketing API
  (System User token in Script properties), writes `platform: 'meta'` rows.
- **Later**: daily rule checks, weekly Claude review and image/video generation
  write `mkt_proposals` / `mkt_reviews` / `mkt_activity`; this site only reads them
  and records decisions.

## Sales and VNUMBER pages (`sales.html`, `vnumber.html`)
Two pages outside the hash router, sharing `sales.css` and `sales-data.js`
(Firebase login, workbook reader, Firestore load/save, page shell with the
**Upload monthly report** button). Linked as "Sales" and "VNUMBER" in every top bar.
- **Sales** — Package Profitability dashboard (monthly retail package sales:
  subscribers, minutes, charged, cost, gross profit by market / type / package,
  sleeping packages, Vnumber split).
- **VNUMBER** — the virtual-number business: revenue (new-customer vs recurring),
  share of company sales, subscribers, new vs churned, churn rate, marketing spend,
  CPA, first-month income per new customer, margin LTV by DID country, LTV ÷ CPA,
  payback, VNUMBER packages and a month-by-month table. Recalculates the sheet's
  formulas (recurring = revenue − monthly sales; churn = prev subs + new − subs;
  CPA = spend ÷ new subs). "Share of company sales" = VNUMBER ÷ all packages
  charged; the sheet's "% of 011 Revenue" is VNUMBER ÷ the rest of 011 (shown too).
- Data (Firestore, never in the repo):
  - `mkt_sales/{YYYY-MM}` = {month, rows (JSON of [market, type, package,
    subscribers, minutes, charged, cost]), rowCount, source, uploadedBy, uploadedAt}
  - `mkt_vnumber/summary` = {months: JSON {YYYY-MM: {rev, newSales, spend, subs, newSubs}}}
    from the "Vnumber Summary" tab (row 1 years, row 2 months, labels in column A)
  - `mkt_vnumber/ltv` = {months: JSON [YYYY-MM], rows: JSON {country: [ltv]}, total}
    from the "LTV" tab (headers are month names without years; the last column
    is taken as the newest such month on or before the newest month in the file)
  - `mkt_salesMeta/last` = {by, at, file, from, to, summary, ltv}
- Upload: each tab found in the xlsx is saved; months in the package tab replace
  those months only (a one-month file adds one month); the summary and LTV docs are
  replaced whole when their tab is present. Rules: Bglobal = BGlobal,
  RenewalCombined* count as Monthly, Vnumber = package names starting `Vnumber_`,
  sleeping = subscribers with zero minutes.
- Local preview: `sales.html?preview` / `vnumber.html?preview` read a gitignored
  `test-report.xlsx` placed next to them; uploads stay in memory.
- **Download PDF** (`report-pdf.js`, both pages): captures `#app` section by
  section exactly as filtered on screen (html2canvas + jsPDF, loaded on first
  click), at a fixed 1400px layout (`body.pdf` rules in `sales.css`), onto A4
  landscape pages with a header/footer; long tables continue across pages.
- Planned: a sales API sync (like `sync/AdsSync.gs`) writing the same collections.

## Platforms
Every campaign has `platform` ('google' | 'meta'; missing = 'google'). A top-bar
filter (All / Google Ads / Meta, remembered per browser) applies to every page;
market pages show a "By platform" comparison and overview cards the spend split.
Adding a platform = a new sync writing the same format + an entry in `PLATFORMS`.

## Currency
Each market's pages show its account currency. Anything mixing markets (overview
totals, Campaigns page across markets) is converted to USD with `usdRate`
(`curOf()`, `aggFor(ids, period, cur)`).

## Data modes
- **Sample** — shown while `mkt_markets` is empty (or unreadable). Data is generated
  in `loadSample()` with a seeded RNG. Approve/Reject still persists, but to
  `mkt_sampleDecisions` / `mkt_sampleActivity` so it can never mix with real data.
- **Live** — as soon as `mkt_markets` has documents. The top-bar pill switches from
  "Sample data" to "Live".

## Firestore Collections (written by the backend unless noted)
- `mkt_markets/{id}` — {name, brand ('011global'|'vnumber', missing = 011 Global), subtitle, flags:[emoji], language, currency ('ILS'|'USD'…, the Google Ads account currency), usdRate (USD per 1 unit, for cross-market totals), tracking:{status ('recording'|'not_recording'|'check'), lastConversion 'YYYY-MM-DD', note}}
- `mkt_campaigns/{id}` — {marketId, platform ('google'|'meta'), name, type, status (ENABLED|PAUSED), dailyBudget, currency? (overrides the market's), googleAdsId | metaId}
- `mkt_dailyStats/{campaignId_date}` — {campaignId, marketId, platform, date 'YYYY-MM-DD', impressions, clicks, cost, conversions, leads (callback form), purchases, value} — cost/value in the market's currency
- `mkt_proposals/{id}` — {marketId, campaignId, type, level (approval|auto_limit), source, title, rationale, impact, change:{label,from,to}, keywords[], creatives[], createdAt, status (pending|approved|rejected|applied)}.
  **The site writes** `status, decidedBy, decidedByEmail, decidedAt, decisionNote` on Approve/Reject; the backend applies approved ones and sets `applied`.
- `mkt_landingPages/{id}` — **written by the site** (real data in every mode): {url, marketId, lang, status (live|draft|planned|retired), path (Callback form|Buy online|Phone call|WhatsApp), usedFor, headline, notes, updatedBy, createdAt, updatedAt}
- `mkt_reviews/{id}` — weekly agent review: {weekOf 'YYYY-MM-DD', author, summary, highlights[], concerns[]}
- `mkt_activity/{id}` — {at, actor, kind, text, marketId?, proposalId?} — **the site** adds one per decision; the backend adds syncs, alerts, auto-applied changes.

Proposal types: `budget_increase, budget_decrease, pause_campaign, add_keywords,
add_negative_keywords, new_creatives, bid_strategy` (labels in `TYPE_LABEL`).
Autonomy levels: `approval` (nothing happens until approved) and `auto_limit`
(applies automatically 24h after creation unless rejected; backend enforces the
±15% cap — the UI only displays it).

## Deployment
```bash
git add .
git commit -m "description of change"
git push origin main
```

## Setup (done 2026-09-26)
Repo `marcelo011global/011-marketing-dashboard` on GitHub Pages (HTTPS enforced),
GoDaddy CNAME `marketing` → `marcelo011global.github.io`, domain added to Firebase
Auth authorized domains, and existing Firestore rules already allow the `mkt_*`
writes (Approve verified on the live site).

## Company Info
- **Company**: 011 Global · **Contact**: Marcelo Licht (marcelo@011global.com)
- **Firebase project**: telecom-deals-f155b (shared with the 011 Telecom deals dashboard)

## Reports API pages (since 2026-11-05)
`sync/ReportsSync.gs` (own Apps Script project "Reports Sync" under ai@011global.com, key in Script property
REPORTS_API_KEY, manifest `sync/appsscript.reports.json`) pulls the internal Reports API
(hub.011global.com/api/externalreports) nightly at ~4am and writes AGGREGATED monthly docs — no names,
phone numbers or customer IDs: `mkt_sales` (same format as the Sales xlsx upload, plus didCost),
`mkt_vnEnroll`, `mkt_subs`, `mkt_mr`, `mkt_sims`; each doc {month, cols, rows, rowCount, source, syncedAt}.
Also `mkt_seoSales` (SEO-only copy of mkt_vnEnroll: seo-* rows + one '__total' count row per day, no other amounts) so the
SEO "SEO sales" tab works for people with SEO access but not VNUMBER (read via the mkt_seo* rule); with VNUMBER access it reads mkt_vnEnroll and also shows the by-source table.
Pages `enrollments.html`, `subscriber-enrollments.html`, `recharge.html`, `sims.html` share `reports.js`
(config: coll, dims, measures, kpis). Local preview: `?preview` on localhost reads gitignored
`preview-data/<coll>.json` (synthetic only).
Report pages have a Monthly/Daily view toggle (Monthly default, with a by-month table); SIMs and Recharge
default to the last 12 full months (`months: 12`). The Sales page also loads `mkt_sims` and `mkt_mr` and
adds them as types "SIM activation" (market Globusim, plan = package) and "Mobile recharge", revenue only
(no cost in the API); a Product filter switches All / Calling packages / SIM activations / Mobile recharge,
and ARPU always uses calling-package revenue. Landing pages and Reviews are sub-tabs of Campaigns
(`.subnav` in index.html); their old #/pages and #/reviews routes still work.

### Subscribers tab (subscribers.html + subscriber-enrollments.html)
- One top-nav tab "Subscribers" with sub-tabs Business overview (subscribers.html) / Enrollments (subscriber-enrollments.html, the reports.js page).
- Overview: `initPage({load:{subs:true}})` → `loadSubs()` in sales-data.js: mkt_sales (active, revenue, cost, minutes; no SIM/recharge), mkt_subs (new), mkt_markets + mkt_dailyStats (spend per brand, USD, full months only). Line filter: All / 011 Global (everything that is not VNUMBER) / VNUMBER (/vnumber/i in the package name).
- Churned = last month's active + new − this month's active, from the month after mkt_subs starts. Months where the package report has no cost or minutes at all (e.g. Nov 2025–Jul 2026) show dashes, not 100% margin or everyone sleeping.
- Growth (split table, growth charts, plans table) uses the projected month end for the month in progress, so a part month is never compared with a full one. Plans = packages; the table sorts by any column and a row opens its history.
- Type filter (Monthly / Prepaid) and active / sleeping split. `build(line, ty)` is the record per month. Active / sleeping = each subscriber's own status: `syncStatuses()` in ReportsSync.gs (end of dailySync) counts the whole base by plan × status into statusCols/statusRows/statusAt of this month's mkt_subs doc (no new rules needed; syncMonth_ writes with an updateMask so it keeps them). No history before it was installed, no market. About half the base is sleeping; the Sales page's zero-minutes rule finds ~5%, so never mix the two. Status filter (`build(line, ty, status)`): revenue per status is an ESTIMATE, since the API has revenue per plan only: monthly by head count, prepaid all to active (checked Dec 2026: 50%-sleeping $5.99 plans still average $5.99 per subscriber; all-sleeping prepaid plans ~$0). Ad spend and churn are not split by type (dashes when a type is selected): people switch between monthly and prepaid, which made prepaid churn negative.
- mkt_subs has no market, and packages are sold in several markets: never split new subscribers by market. It also has no first-charge amount, so there are no new-customer sales, recurring or LTV here.
- Needs Sales or VNUMBER access for mkt_sales: with Subscribers only, the overview redirects to Enrollments and its sub-tab is hidden (`data-needs` on .subnav links, applyNav in access.js). Without Paid media or VNUMBER access, spend, CPA and payback show dashes.
- Preview data: preview-data/mkt_sales.json, mkt_subs.json, subs_spend.json ({brand: {months, first}}), subs_status.json ({months: {YYYY-MM: [[plan, status, count]]}}).

### VNUMBER tab (vnumber.html + enrollments.html)
- One top-nav tab "VNUMBER" with sub-tabs Business overview (vnumber.html) / Enrollments (enrollments.html); enrollments are VNUMBER only.
- vnumber.html loads extras via `initPage({load:{vn:true}})` → `loadVn()` in sales-data.js: mkt_vnEnroll (new subscribers = Σcount, new-customer sales = Σ(amount + credit)) and mkt_dailyStats for mkt_markets with brand 'vnumber' (spend in USD via usdRate; only months fully covered by the ad data).
- These override the workbook's Vnumber Summary tab where present; older months fall back to it. Recurring = revenue − new-customer sales; churned = last month's active + new − this month's active; CPA = spend ÷ new subs; first-month income = new-customer sales ÷ new subs.

### Cache busting
Pages import the shared modules as `./reports.js?v=…` / `./sales-data.js?v=…`. Bump the `v` in every page whenever reports.js or sales-data.js changes, or browsers can pair a new page with a stale module for up to 10 minutes (GitHub Pages cache).

### Navigation
Top tabs: Sales · VNUMBER · Subscribers · Recharge · Globusim · SEO · Paid media. Paid media (index.html) has sub-tabs Markets (#/performance, incl. #/market/<id>) · Campaigns · Landing pages · Reviews; the review count badge sits on the Paid media tab.

### Paid media date ranges
Ranges: 7/30/90 days, 6 and 12 months, this month, last month, this year, custom. The page loads two years of mkt_dailyStats (DATA_START) so 12 months has a prior period; charts switch to weekly points over ~3 months. History depth depends on the syncs: backfill() = 180 days, backfillTwoYears() = 730 days (run once in each Apps Script project). Campaigns sub-tab filters: market, campaign, status, type, name search.

## SEO tab (seo.html, since 2026-11-26)
`sync/SeoSync.gs` (own Apps Script project "SEO Sync", manifest `sync/appsscript.seo.json`, run as an account with
read access to the three Search Console properties and the three GA4 properties) calls the Search Console API and the
GA4 Data API with its own OAuth token (no keys) nightly at ~5am and writes monthly docs {month, cols, rows, rowCount, source:'seo-sync', syncedAt}:
`mkt_seoDaily` [day, site, clicks, impressions, posw], `mkt_seoPages` / `mkt_seoQueries` (top 700 by clicks + top 700 by
impressions per site per month), `mkt_seoMarkets` [site, country, device, …], `mkt_seoGa4` [day, site, channel, sessions,
engaged, keyEvents], `mkt_seoAi` (GA4 sessions whose channel is "AI Assistant" or whose source is a known AI assistant).
posw = position × impressions so positions re-average correctly. Sites: VNumber (GA4 463884649), 011 Global (254146485),
GlobuSIM (351943909), **Teligen** (sc-domain:teligen.io, GA4 567591415, B2B; a site with `ga4: ''` gets Search Console only; trackingSync skips
b2b sites); Search Console properties default to sc-domain:… (override with Script property SEO_SITES).
Also `mkt_seoLanding` [site, host, page, channel, sessions, engaged, keyEvents] (GA4 landing pages, all channels), and weekly
snapshots in one doc each: `mkt_seoAudit/latest` (auditSync, Mon ~6am: status, noindex, title/description length, H1, images
without alt, words + URL Inspection verdict/coverage for each site's top 40 pages and up to 20 new pages) and `mkt_seoSpeed/latest`
(speedSync, Mon ~7am: PageSpeed Insights for top 8 pages × mobile/desktop; optional Script property PSI_API_KEY).
`seo.js` renders sub-tabs (hash) Overview · All pages · Blog · Landing pages · Queries · Markets · New pages · Technical · Speed ·
AI search · Devices & funnel · Paid vs organic · Alerts, with From/To month and Site filters, default the last full month vs the month before.
Paid vs organic reads mkt_markets + mkt_dailyStats on first open (brand 'vnumber' → VNumber, else 011 Global; GlobuSIM has no ad
account). Alerts are computed in the page (traffic drops, staging landings from AI assistants, audit and speed issues).
**Blog ideas** tab (Act on group, `ideas()` in seo.js): keywords/phrases to write about, from `mkt_seoBlogIdeas/latest`, written by the
weekly seo-suggestions run (`seo-agent.mjs ideas-digest` → `save-ideas`). Inputs: `mkt_seoKeywords/latest` (Keyword Planner ideas +
volumes per site × language × countries, `keywordSync()` in AdsSync.gs, Mondays ~7am; seed topics in `KEYWORD_GROUPS`), Search
Console gaps/questions, VNUMBER demand by country (mkt_vnEnroll) and existing blog posts. Written/Dismissed marks share
`mkt_seoSuggestStatus` (idea keys start `idea:`). Hebrew text uses dir="auto".
**Teligen (B2B)** in seo.js: SITES entry with `b2b: true`. passSite/passSt keep b2b sites out of "All sites" (CONSUMER list for charts);
picking Teligen hides SEO sales and Paid vs organic (NOT_B2B) and shows "—" for GA4 cards while it has no GA4 rows. BRAND_RE includes teligen.
The seo-suggestions skill has a Teligen house rule (B2B API audience, leads not purchases, no links to/from consumer brands).
**Devices & funnel** tab (Business group, `devices()` in seo.js): GA4 by platform — Mobile / Desktop / Tablet web, iOS app, Android app
(`segOf()`: GA4 platform iOS/Android = app, else deviceCategory) — from `mkt_seoDevice` [site, platform, device, os, source, ptype, sessions,
users, newUsers, engaged, keyEvents, purchases (ecommercePurchases), revenue (purchaseRevenue)] and `mkt_seoFunnel` [site, platform, device,
source, ptype, event, users, events] (users per SEO.FUNNEL_EVENTS event), monthly from SeoSync's syncMonth_ (own try/catch; on a GA4 error the
month's old docs are kept). `source` = `srcGroup_(channel, sessionSource)`: Google Ads, Meta Ads (Meta sources unless Organic Social/Referral),
SEO (organic search), AI assistants, Direct, Social (organic), Email, Referral, Other ads, Unassigned / other. `ptype` = landing-page type via
one GA4 request per type (`ptFilters_()`, same regexes as pageType_). Filters: Source select + Pages (Home/Blog/Landing/Other); By source
ignores the Source filter and By landing page the Pages filter (click a row to filter). Months synced before these columns have `channel`
and no `ptype` (the page falls back). Funnel: FSTEPS events every selected site sends (incl. the sites' checkout_s1_send_code / check_code SMS
steps), session_start first, purchase last, the rest by users; "Funnel by platform" shows step rates, weakest red / strongest green.
Users add up across months and source/page groups (noted on the page).
Alerts also has a **Tracking check** (`trackCheck()` in seo.js) from `mkt_seoTracking/latest`, written by `trackingSync()` at the end of
SeoSync's dailySync: per site per day, web orders (Reports API rows with creator `mobile_site`: VNUMBER enrollments, 011 Global new
subscribers on non-Vnumber_ plans, GlobuSIM SIMs, 011 Global web recharges) vs GA4 `purchase` / `purchase_mr` events and Google Ads
purchase conversions. It compares purchases recorded per 100 web orders over the last complete days (GA4 ends 2 days back, Ads 3; the
window grows to 14 days until it holds 20 orders; under 10 = "Too few orders") with the 28 days before: 0 recorded = High "Stopped", under 50% of usual = High, under
75% = Medium, over 2× = Medium (double counting?), a baseline under 5 or under 10 per 100 orders = Low "Not recorded". Counts only, no order details; the
`mkt_seo*` rule makes it readable to SEO users without access to the sales collections.
Brand queries match BRAND_RE; page types come from the URL (Home, Blog, Landing = lp. hosts or /lp/ /landing/ /go/ /promo/ /offer/).
Sub-tabs show in groups (Traffic · Health · Channels · Business, `GROUPS` in seo.js); Period presets (last month, 3/6/12 months) sit beside From/To. Table columns with a sort value sort on header click; Position cells show a #1–#20 track. Overview: clicks sparkline card, site chips that hide chart lines, site cards, striking distance, top pages, countries. Queries: ranking bands (click to filter) and query movers. The top figure cards are per tab: a view calls setKpis([{l, v, d, note, bad}]) (or stats([...]), which now feeds the cards instead of a row in the tab); Overview's clicks/impressions/GA4 cards are the fallback. SEO-only styles live in `seo.css` (on top of sales.css).
**Suggestions tab** (#/suggest, group "Act on"): the `seo-suggestions` skill (`.claude/skills/seo-suggestions/SKILL.md`) runs weekly
(Monday morning, after auditSync/speedSync): `node tools/seo-agent.mjs digest` → reads live pages → writes suggestions.json →
`node tools/seo-agent.mjs save …` → `mkt_seoSuggestions/latest` {generatedAt, month, summary, items: JSON} + `mkt_seoSuggestHistory/{date}`.
Each item: {id (sha1 of key), key, type SEO|GEO|AEO, impact, effort, site, title, target, url, why, action, detail}. Staff marks go to
`mkt_seoSuggestStatus/{id}` {status done|dismissed|open, by, at, key, title} (rules: write needs seo access); the same key next week keeps
its mark. tools/seo-agent.mjs uses a service-account key at ~/.config/011/seo-suggestions-sa.json (Cloud Datastore User; never commit);
`--preview` runs on preview-data/ instead.
Local preview: `seo.html?preview` reads synthetic `preview-data/mkt_seo*.json`. Bump `seo.js?v=` in seo.html and `seo.css?v=` when seo.js or seo.css change.

## Access (who sees which page)
- `access.js` (shared by every page): `mkt_access/{email lowercase}` = {email, role, pages, updatedBy, updatedAt}.
  Page keys: sales, vnumber (also enrollments.html), subscribers (also subscriber-enrollments.html), recharge, globusim (sims.html), seo, paid (index.html).
  Roles: admin (every page + **Users** page), marketing (paid, seo), seo (SEO agency: seo), finance
  (sales, vnumber, subscribers, recharge, globusim), custom (ticked pages). No entry = no access.
- `users.html`: admin-only page to add/edit/remove people. The first person in, while `mkt_access` is
  empty and the rules are not published, gets a "Make me admin" button.
- Pages hide top-bar links the person can't open and block direct visits; index.html (sign-in) forwards
  people without Paid media to their first page. SEO hides "SEO sales" (needs vnumber) and
  "Paid vs organic" (needs paid). Subscribers skips package types without sales/vnumber.
- `firestore.rules`: the same access enforced on the data. Merged by hand into the project's rules in the
  Firebase console (the deals dashboard shares them); never let a catch-all match mkt_*.
- Local preview: `?preview&role=seo` or `?preview&pages=seo,paid` shows what that person would see.
