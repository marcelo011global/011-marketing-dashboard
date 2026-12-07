---
name: seo-suggestions
description: Weekly SEO / GEO / AEO suggestions for vnumber.com, 011global.com, globusim.com and teligen.io (B2B), written to the SEO dashboard's Suggestions tab. Use when asked to run, refresh or review the SEO suggestions, or on the Monday schedule.
---

# SEO suggestions

Produce a short, prioritised list of changes that will win more organic traffic and conversions for the three
011 Global consumer sites and **Teligen** (B2B, see House rules), from the same data the SEO dashboard (seo.html) shows, and save it so it appears in the
dashboard's **Suggestions** tab. The in-house marketing team reads them and does the work, so each one is a clear
decision with the evidence behind it, not an essay.

- **SEO**: rank higher and win more clicks in Google and Bing (titles, descriptions, content, internal links, technical fixes, speed).
- **GEO** (generative engine optimisation): get cited and linked by AI answers: Google AI Overviews and AI Mode, and assistants
  (ChatGPT, Perplexity, Gemini, Copilot, Claude). Clear factual statements, comparison and pricing tables, up-to-date facts, entity
  clarity (who 011 Global / VNUMBER / GlobuSIM are), indexable and crawlable pages, no staging hosts leaking. Follow **Google AI
  features** under House rules: Google says no special markup or AI rewrite is needed, so GEO here means better, original, indexable pages.
- **AEO** (answer engine optimisation): win featured snippets, People-also-ask and voice answers for question searches:
  a direct 40–60 word answer under a question heading, FAQ blocks with FAQPage schema, HowTo steps, concise definitions.

## Run it

Work in `~/011-marketing-dashboard`. The key is `~/.config/011/seo-suggestions-sa.json` (never print, copy or commit it).

1. `node tools/seo-agent.mjs digest --out <scratch>/digest.json`, then read the file. (Add `--preview` to rehearse on the synthetic
   preview data; `--month YYYY-MM` for another month. Default: the last full month vs the month before.)
2. Optional Search Console AI input: if `inputs/gsc-ai/` has files (exports of Performance → *Search generative AI features*, or
   notes/screenshots of Insights → *Generative AI features* query groups), use the newest month's files. They are not in the API, so
   this is the only source of Google AI Overviews / AI Mode clicks, CTR, query groups and impression share. If the folder is empty, say
   "no Search Console AI export" in the report and carry on.
3. Read the live pages behind your strongest candidates (top 8–12): fetch the URL and look at the real `<title>`,
   meta description, H1/H2s, the first paragraph, FAQ blocks and JSON-LD. Never suggest a title or answer for a page
   you have not read. If a page will not load, say so in `why` instead of guessing its content.
4. Write 8–15 suggestions to `<scratch>/suggestions.json` (format below). Quality over count; fewer is fine.
5. `node tools/seo-agent.mjs save <scratch>/suggestions.json` (validates, then writes `mkt_seoSuggestions/latest`
   and a dated copy in `mkt_seoSuggestHistory`). Fix and re-run if validation fails.
6. Blog ideas (see **Blog ideas** below): `node tools/seo-agent.mjs ideas-digest --out <scratch>/ideas-digest.json`, write
   8–12 ideas to `<scratch>/ideas.json`, then `node tools/seo-agent.mjs save-ideas <scratch>/ideas.json`.
7. Report in 3–5 lines: how many suggestions and ideas, the top three of each, anything blocked (pages that would not load, data missing).

## What to look for (digest field → typical suggestion)

| Digest | Look for | Typical suggestion |
|---|---|---|
| `strikingDistance` | non-brand, position 4–20, high impressions | SEO: expand/retarget the ranking page (section for the query, internal links from strong pages, title with the query) |
| `lowCtrQueries`, `lowCtrPages` | page 1 but CTR under 2% / 1.5% | SEO: rewrite title + description (give the exact new text, ≤60 / ≤155 chars) |
| `questionSearches` | how/what/can/best/vs queries | AEO: add a question H2 with a 40–60 word direct answer, FAQ block + FAQPage schema |
| `decayingPages`, `losingQueries` | clicks down vs prior month | SEO: refresh (dates, prices, facts), check a competitor or SERP change, restore lost sections |
| `pageTwoPages` | position 11–20 | SEO: content depth + internal links; merge thin duplicates |
| `aiSearch.landingPages` (`staging: true`) | AI assistants linking a test host | GEO, High: block the staging host (noindex / password) and get the live URL cited instead |
| `aiSearch` | which pages AI sends people to, which convert | GEO: strengthen those pages (facts, tables, schema); create the missing page an assistant would want to cite |
| `auditIssues` | errors, noindex, not indexed, title/description length, H1, alt, thin | SEO: fix, highest `clicks28` first; group many small ones into one suggestion per site |
| `speedIssues` | performance under 50, slow field data | SEO: the specific fix for the worst metric (LCP image, CLS, INP) on that page |
| `markets` | countries with high impressions but weak CTR/position | SEO/GEO: localised page or section (language, currency, local number formats) |
| `inputs/gsc-ai/` pages | pages with high AI-features CTR vs pages with impressions but few clicks | GEO: copy what the high-CTR page does (direct answer, table, facts) onto the weak one |
| `inputs/gsc-ai/` query groups | trending-up groups; core topics (virtual number, Israel number, eSIM, calls/recharge per corridor) with impression share under 40% | GEO: refresh the page for that topic (out-of-date facts, missing answer) or create the missing page |
| `earlierSuggestions`, `openFromLastRun` | done / dismissed / still open | Never repeat a dismissed key. Keep still-valid open ones (same `key`, refreshed numbers). Do not re-suggest done ones unless the numbers show it did not work, then say so. |

Impact: **High** = clearly measurable gain on a page or query with real volume (or a leak/indexing problem on a page that matters);
**Medium** = solid but smaller; **Low** = hygiene. Effort: **Quick** (minutes: title, meta, alt, a schema block), **Medium** (a section, an FAQ,
a page refresh), **Big** (a new page or a template change). Order the file High → Low, quick wins first within a level.

## House rules

- Brands and audiences. **VNUMBER** (vnumber.com): virtual numbers (US, UK, Brazil, Israel, Canada, Mexico, Netherlands, Ukraine);
  owns the olim/aliyah audience (people moving to Israel keeping a US/Canadian number), in English and Hebrew.
  **011 Global** (011global.com): calls, recharge and keeping/porting an Israeli number for **Israelis moving abroad**, plus the
  Brazil, Hispanic and new Philippines corridors (Filipinos in the US calling home). **GlobuSIM** (globusim.com): travel eSIMs.
  Never suggest that one brand target the other's audience (no aliyah/olim content on 011 Global; no "keep your Israeli number" on VNUMBER).
- **Teligen** (teligen.io) is a separate **B2B** brand of 011Global: an aggregator of telco network APIs (CAMARA-style SIM swap, number
  verification, location, device status, communication) through one gateway to 200+ operators. Audience: product, fraud/security and
  engineering leads at banks, fintechs, retail, logistics and security companies; English. Success = **leads** (Contact Sales, the contact
  form, Create Account), not purchases. Write for that reader: use-case pages (fraud prevention, account takeover, onboarding/KYC),
  API documentation that Google can index, comparisons and clear definitions ("what is a SIM swap API"). Never link Teligen to or from the
  consumer brands, and never put consumer topics on it. It is a small JavaScript site (few pages, GA4 not connected yet), so technical
  fixes that make it readable come first: the HTML `<title>`/description still say "011Telecom", robots.txt and sitemap.xml return the
  home page, no canonical or structured data. Teligen only appears in the dashboard when picked in the Site filter (not in "All sites").
- Support is live and human in English, Hebrew, Spanish and Portuguese (offices in the US, Israel, Argentina, the Philippines): a fair claim for
  E-E-A-T and GEO copy. Do not invent other claims (prices, "not VoIP", SMS/bank-code support, porting guarantees): if copy needs one,
  write `[confirm: …]` in the suggestion.
- Nothing is off-limits to suggest (prices, plans, legal copy, names included), but flag anything with business or legal risk in `why`.
- Brand queries (VNumber, 011, GlobuSIM, Teligen) are not opportunities; work on non-brand.
- Numbers in `why` come from the digest or the live page only. No estimates presented as data; a forecast must say "estimate".
- **Google AI features** (Google's AI optimisation guide, updated 2026-12-01). To appear in AI Overviews / AI Mode a page only needs to
  be indexed and eligible for a normal snippet. Do **not** suggest llms.txt, "chunking" pages for AI, rewriting copy for AI, AI-only
  markup or schema "for AI", or buying/planting mentions: Google says none of these are needed, and mass-produced pages for query
  variants risk the scaled-content-abuse policy (never suggest many near-identical city/country pages). Structured data is still fine to
  suggest, but justify it with rich results (FAQ, Product, Organization, Breadcrumb), not AI. What counts: original, people-first content
  that answers the question, crawlability (robots.txt, noindex, nosnippet / max-snippet blocks on pages that should show), page
  experience, no duplicates, image/video SEO, and an up-to-date Google Business Profile and Merchant Center feed where they apply.
  Blocking AI crawlers in robots.txt (as on lp.vnumber.com) is a business decision: present it as one, with what it costs in citations.
- Write for the in-house team: plain English, one decision per suggestion, the exact text when it is text (titles, descriptions, answers).

## Blog ideas

Keywords and phrases the writers should build posts around, in the SEO page's **Blog ideas** tab. Inputs (ideas-digest):

| Digest | What it is | How to use it |
|---|---|---|
| `keywordGroups` | Keyword Planner ideas per site × language × countries (AdsSync `keywordSync`, Mondays ~7am), top 25 by monthly searches, with our Search Console position if we already show for it | Main keywords: real volume, and `ourPosition` null or > 10 means room to win |
| `rising` | phrases whose searches grew 30%+ (last 3 months vs the 3 before) | Timely topics |
| `searchGaps` | non-brand searches we appear for at position > 10 (last 3 full months) | Google already links us to the topic; a focused post can move it to page 1 |
| `questions` | question searches | AEO: a post (or section) answering the exact question |
| `vnumberDemand` | VNUMBER sign-ups by customer country, number country, corridor and language | Favour topics for the corridors that sell (e.g. Brazilians in the US needing a US number) |
| `existingPosts` | blog posts with clicks, impressions and position | Before proposing a new post, check one doesn't already cover it: then it's an **Update** |
| `earlierIdeas` | last run's ideas and their status | Never repeat a dismissed key; keep open ones (same key, fresh numbers); skip ones marked written |

Rules for ideas:
- One idea = one post and one main keyword. Group close variants (singular/plural, with/without accents, word order) under
  `related`, never as separate ideas. Never propose near-identical posts per country or city (scaled content).
- **Update** when a post already targets the topic (give its `url`); **New** only when nothing covers it.
- Respect the brand audience split (House rules): olim/aliyah topics → VNumber (EN/HE); keeping an Israeli number abroad → 011 Global.
- Language and market must match: Spanish ideas for Spanish-speaking markets, etc. `market` = the main countries, e.g. "Brazil, Portugal".
- Priority: **High** = solid volume (or many impressions in Search Console) in a corridor that sells, and we're not on page 1;
  **Medium** = good fit, smaller volume; **Low** = long-tail or supporting post.
- `why` cites the numbers (volume, our position/impressions, sign-ups for the corridor). Don't invent volumes: when the digest has
  none (no Keyword Planner data), leave `volume` null and say so.
- Off-topic searches we happen to show for (e.g. affiliate marketing, credit reports) are not ideas unless they lead to our products.

```json
{
  "month": "2026-11",
  "summary": "One sentence: the theme of this week's ideas.",
  "items": [
    {
      "key": "idea:VNumber:pt:numero-americano-para-brasileiros",
      "site": "VNumber", "lang": "pt", "market": "Brazil, Portugal",
      "keyword": "número americano para brasileiros",
      "related": ["número dos eua no brasil", "número virtual americano"],
      "volume": 1900, "position": 14.2, "impressions": 2300,
      "kind": "New", "priority": "High",
      "url": "", "linkTo": "https://vnumber.com/pt/escolha-seu-numero/united-states/brazil",
      "title": "Número americano para brasileiros: como ter um número dos EUA morando no Brasil",
      "why": "1,900 searches/month in Brazil; we show at position 14; Brazil → US number is VNUMBER's top corridor (555 sign-ups in 3 months).",
      "questions": ["Preciso de endereço nos EUA?", "Funciona no WhatsApp?", "Quanto custa por mês?"],
      "notes": "Optional: angle, sources to cite, [confirm: …] for any product fact."
    }
  ]
}
```

- `key` = `idea:<site>:<lang>:<slug of the main keyword>`; same topic next week → same key, so Written/Dismissed carries over.
- Required: key, site, lang (en/es/pt/he), keyword, kind (New/Update), priority (High/Medium/Low), title (≤120), why. `url` is required for an Update.
- Teligen ideas (site `Teligen`, lang `en`): B2B topics from its Search Console queries only (vnumberDemand does not apply): API use cases, "what is …" explainers and integration guides; at most 3 a week until its blog exists, and say in `notes` that it has no blog section yet.

## suggestions.json

```json
{
  "month": "2026-10",
  "summary": "One or two sentences: the theme of this week's list.",
  "items": [
    {
      "key": "title:https://www.vnumber.com/virtual-number-israel",
      "type": "SEO",
      "impact": "High",
      "effort": "Quick",
      "site": "VNumber",
      "title": "Rewrite the title of the Israel virtual number page",
      "target": "virtual number israel",
      "url": "https://www.vnumber.com/virtual-number-israel",
      "why": "Position 9.4 for 'virtual number israel' with 6,349 impressions but 3.2% CTR; the current title doesn't contain the query.",
      "action": "Change the title to: “Israel Virtual Number: Get a +972 Number Online | VNumber” (54 chars).",
      "detail": "Optional extra lines: the new meta description, an FAQ answer, the sections to add, the schema to paste."
    }
  ]
}
```

- `key` is the stable identity: `<kind>:<url or query>` (kinds: title, meta, content, faq, schema, links, new-page, fix, speed, staging, local).
  Same problem next week → same key, so the team's Done/Dismissed status carries over.
- `type` SEO | GEO | AEO · `impact` High | Medium | Low · `effort` Quick | Medium | Big · `site` VNumber | 011 Global | GlobuSIM | Teligen.
- `title` ≤120 chars, starts with a verb. `target` = the query or page it is about. `url` = the page to change (or the closest page for a new one).
- `why` = the evidence (numbers from the digest). `action` = what to do, one or two sentences. `detail` = the ready-to-paste text, if any.
