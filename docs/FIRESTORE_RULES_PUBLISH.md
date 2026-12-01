# Publishing the Firestore rules (project telecom-deals-f155b)

What changes: today the live rules are one catch-all that lets every @011global.com / @011telecom.com
account read and write every collection. The new [`firestore.rules`](../firestore.rules) keeps that
for the deals dashboard, but marketing (`mkt_*`) collections follow each person's role on the
marketing **Users** page (`mkt_access`).

- **Deals dashboard:** works exactly as before for any company account. That covers all 19 collections
  it uses, plus any collection that is not `mkt_*`.
- **Marketing dashboard:** a person sees only the data for pages ticked for them. Admins see everything
  and manage Users. Without an `mkt_access` entry, a person gets no marketing data.
- **Apps Script syncs and the SEO suggestions service account:** not affected. They use Google IAM,
  which bypasses rules.
- **Lock-out guard:** `marcelo@011global.com` (when signed in with a verified email, such as Google
  sign-in) is always treated as admin, even if his `mkt_access` entry is missing.

Nothing is published yet. These steps are for you to do in the console.

---

## 1. Before you start (5 min)

1. Open **Firebase console → project 011-telecom-deals (telecom-deals-f155b) → Firestore Database → Data**.
2. Open the **`mkt_access`** collection. Check that this document exists:
   - Document ID: `marcelo@011global.com` (all lowercase)
   - Field `role` (string) = `admin`

   If it is missing, add it: **Add document**, ID `marcelo@011global.com`, field `role` = `admin`, field `pages` (array, empty).
   The rules also have the owner guard, but the entry makes the Users page show you correctly.
3. While you're there, look at everyone else in `mkt_access`. Anyone who uses the marketing dashboard
   and has **no** entry will lose marketing data after publishing. Add them now on
   marketing.011telecom.com → **Users** (that still works under the old rules).
4. Create three **temporary test entries** in `mkt_access`. The Playground checks against them, and
   you delete them at the end:

   | Document ID | role | pages (array of strings) |
   |---|---|---|
   | `test-admin@011global.com` | `admin` | *(empty)* |
   | `test-seo@011global.com` | `seo` | `seo` |
   | `test-finance@011global.com` | `finance` | `sales`, `vnumber`, `subscribers`, `recharge`, `globusim` |

## 2. Paste the new rules (do not publish yet)

1. Go to **Firestore Database → Rules**.
2. **Back up the current rules.** Select all in the editor, copy, and paste into a note. The console also keeps a version history in the left panel.
3. Replace everything in the editor with the full contents of `~/011-marketing-dashboard/firestore.rules`.
4. Check that the editor shows no red error markers. Don't click **Publish** yet.

## 3. Run the Rules Playground tests

Click **Rules Playground** (above the editor). It tests the rules **in the editor** (unpublished) against the **real data**.
For each row below:

- Set **Simulation type** and **Location**. The location is the path after `/databases/(default)/documents/`, for example `mkt_sales/2026-10`.
- Set **Authenticated** ON. Then set **Provider** to `google.com` and open the token editor (**Edit** / the `{ }` JSON view).
  Set `"email"` to the address in the table and `"email_verified": true`. Any UID is fine.
- For create/update, the request body can be left as the default `{}`.
- Click **Run** and check the result (✅ Allowed / ❌ Denied) against the table.

The locations below don't need to exist. A `get` on a missing document still tests the rule.

### A. Admin: `test-admin@011global.com`
| # | Type | Location | Expect |
|---|---|---|---|
| A1 | get | `mkt_access/test-seo@011global.com` | ✅ |
| A2 | update | `mkt_access/test-seo@011global.com` | ✅ |
| A3 | get | `mkt_sales/2026-10` | ✅ |
| A4 | get | `mkt_campaigns/x` | ✅ |
| A5 | get | `deals/x` | ✅ |

### B. Owner guard: `marcelo@011global.com`
| # | Type | Location | Expect |
|---|---|---|---|
| B1 | get | `mkt_seoPages/x` | ✅ |
| B2 | update | `mkt_access/test-seo@011global.com` | ✅ |
| B3 | same as B1 but `"email_verified": false` | `mkt_seoPages/x` | ✅ if your `mkt_access` admin entry exists, ❌ if not (guard needs a verified email) |

### C. SEO only: `test-seo@011global.com`
| # | Type | Location | Expect |
|---|---|---|---|
| C1 | get | `mkt_seoPages/x` | ✅ |
| C2 | get | `mkt_seoSuggestions/x` | ✅ |
| C3 | update | `mkt_seoSuggestStatus/x` | ✅ |
| C4 | get | `mkt_access/test-seo@011global.com` (own entry) | ✅ |
| C5 | get | `mkt_access/test-finance@011global.com` | ❌ |
| C6 | update | `mkt_access/test-seo@011global.com` (promote self) | ❌ |
| C7 | get | `mkt_sales/2026-10` | ❌ |
| C8 | get | `mkt_campaigns/x` | ❌ |
| C9 | update | `mkt_seoPages/x` (only the sync writes these) | ❌ |
| C10 | get | `deals/x` | ✅ (deals stays open to every company account, as today) |

### D. Finance: `test-finance@011global.com`
| # | Type | Location | Expect |
|---|---|---|---|
| D1 | get | `mkt_sales/2026-10` | ✅ |
| D2 | create | `mkt_vnumber/summary` | ✅ |
| D3 | get | `mkt_subs/x` | ✅ |
| D4 | get | `mkt_mr/x` | ✅ |
| D5 | get | `mkt_sims/x` | ✅ |
| D6 | get | `mkt_markets/x` (ad spend, used by VNUMBER CPA) | ✅ |
| D7 | get | `mkt_seoPages/x` | ❌ |
| D8 | get | `mkt_landingPages/x` | ❌ |
| D9 | update | `mkt_access/test-finance@011global.com` | ❌ |

### E. Deals user, no marketing access: `test-deals@011telecom.com` (no `mkt_access` entry)
| # | Type | Location | Expect |
|---|---|---|---|
| E1 | get | `deals/x` | ✅ |
| E2 | update | `reportRows/x` | ✅ |
| E3 | create | `partnerLogEntries/x` | ✅ |
| E4 | get | `mktSellDestinations/x` (a deals collection) | ✅ |
| E5 | delete | `vendorRates/x` | ✅ |
| E6 | get | `someNewCollection/x` (catch-all) | ✅ |
| E7 | get | `mkt_sales/2026-10` | ❌ |
| E8 | get | `mkt_seoPages/x` | ❌ |
| E9 | update | `mkt_access/test-deals@011telecom.com` (self-grant) | ❌ |

### F. Not staff: `someone@gmail.com`, plus one unauthenticated run
| # | Type | Location | Expect |
|---|---|---|---|
| F1 | get | `deals/x` | ❌ |
| F2 | update | `reportRows/x` | ❌ |
| F3 | get | `mkt_seoPages/x` | ❌ |
| F4 | get | `mkt_sales/2026-10` | ❌ |
| F5 | **Authenticated OFF**, get | `deals/x` | ❌ |

If any result is different from the table, **don't publish.** Note the row number and bring it back here.

## 4. Publish

1. Click **Publish**. Rules take up to about a minute to apply everywhere.
2. Do a live check signed in as yourself:
   - deals.011telecom.com: Overview loads, then Deals, Performance, Traffic Report, Partners, Vendors/Rates.
     Open one partner and save a log entry.
   - marketing.011telecom.com: open every page (Paid, Sales, VNUMBER, Subscribers, Recharge, GlobuSIM, SEO), then **Users**.
     On SEO → Suggestions, mark one suggestion Done and undo it.
3. Ask one non-admin marketing user (for example the SEO agency) to reload. They should see only their pages, with no errors on those pages.
4. In **Data → mkt_access**, delete the three `test-…` documents.

## 5. If something breaks: roll back

**Firestore → Rules**. Either pick the previous version in the history panel on the left and publish it, or paste this and publish:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null && (request.auth.token.email.matches('.*@011global\\.com') || request.auth.token.email.matches('.*@011telecom\\.com'));
    }
  }
}
```

## Notes

- Only this file is the source of truth. If you edit rules in the console, copy them back here.
- A new `mkt_*` collection needs its own rule in the marketing block. Until it has one, nobody can read it from the browser.
  A new deals collection works straight away (catch-all), but add it to the deals list too.
- These are **Firestore** rules only. The deals dashboard's rate file uploads use **Firebase Storage**, which has separate rules. Nothing here touches them.
- The marketing dashboard's "Make me admin" first-run button can no longer write `mkt_access`. That's intended: admins are added on Users or in the console.
- Known gap (unchanged from today): `staff()` doesn't require a verified email. The domain check at sign-up is in the browser only, so someone could create an email/password account under an @011global.com address they don't own. Fix it later by adding `&& request.auth.token.email_verified == true` to `staff()` and `mktHas()`, after checking that nobody signs in with an unverified password account.
