# The Lost & Found Matcher

A small full-stack app for a university lost-and-found office: people submit
lost or found reports, and the app surfaces ranked potential matches along
with an explanation of why each pair was flagged.

- **Backend:** Node.js + Express, in-memory storage, no database
- **Frontend:** a single static HTML/CSS/JS file, no build step, no framework
- **Matching:** hand-written rule-based scoring, no ML, no external API

---

## Running it

You'll need Node.js 18+.

```bash
cd backend
npm install
npm start
```

Then open **http://127.0.0.1:5001**. Express serves both the API and the
frontend as static files, so that's the only thing you need to start. The
app boots with 7 seeded demo reports, including the exact examples from the
assignment, so the Matches tab isn't empty on first load.

There's no database, so restarting the server resets everything back to the
seed data. Set the `PORT` environment variable if you want it on a
different port.

---

## Approach

There are three tabs, one for each required capability:

1. **Report an item** — two side-by-side forms, Lost and Found.
2. **All reports** — browse everything that's been submitted, split by type.
3. **Matches** — every lost/found pair the system thinks is plausible,
   ranked by confidence with a plain-English explanation for each. You can
   also jump here filtered to a single report via "Find matches →" on any
   report card.

A report is just a free-text `description`, a `location`, a `date`, and an
optional `contact`. I kept the schema close to how someone would naturally
describe a lost item rather than forcing them through a rigid
category/color dropdown. There's a tradeoff to that choice, which I get
into under "what I'd improve" below.

---

## How matching works

Each report's `description` and `location` get run through a handful of
small, dependency-free extractors in `backend/matcher.js`:

| Signal | How it's extracted | Weight |
|---|---|---|
| **Category** | keyword/phrase lookup against an ~18-category taxonomy (backpack, phone, earbuds case, wallet, keys, water bottle, jacket, etc.) | 0.35 |
| **Color** | keyword match against a color word list; "dark"/"light" are treated as loosely compatible with black/navy/brown/gray or white/silver/tan respectively | 0.15 |
| **Location** | Jaccard similarity of location keywords, after stripping stopwords like "near," "the," "entrance" | 0.30 |
| **Date** | days between the lost date and the found date, with found-before-lost flagged as unusual; closer in time scores higher | 0.10 |
| **General text overlap** | Jaccard similarity on whatever description words are left over, as a catch-all for details the structured signals miss | 0.10 |

Each signal returns both a 0–1 sub-score and a human-readable reason. The
weighted sum becomes the overall match score, which then gets bucketed into
a tier: **Strong** (≥0.65), **Moderate** (≥0.45), **Weak** (≥0.30), or
hidden entirely below 0.30.

Missing information counts as neutral, not as a penalty. If neither report
mentions a color, that signal contributes 0.5 (i.e. its own weight, meaning
"we don't know") rather than counting against the match. This matters a lot
in practice, since real reports are often incomplete.

There's also one hard rule sitting on top of the weighted average: if both
reports confidently name a category — say, "backpack" vs. "wallet" — and
those categories don't overlap at all, the total score gets capped at 0.25
no matter how well location, date, or color line up. Two black bags found
in the same place on the same day still probably aren't a match if one is
explicitly a backpack and the other is explicitly a wallet. Category is a
stronger signal than incidental co-location, and I didn't want other
signals to be able to "average it out" into a falsely confident match.

### Worked example, from the assignment

*Lost: "Black backpack containing a laptop charger... near the library on
Monday afternoon."* vs. *Found: "Dark-colored backpack... near the library
entrance Monday evening."* → **88%, Strong.** Same category, compatible
color, shared location keyword, same day.

Same lost report vs. *Found: "Black backpack found at the football field
two weeks later."* → **61%, Moderate.** Category and color agree, but
location and date don't — which is exactly the "may or may not be a good
match" ambiguity the assignment describes. I chose to surface this as a
visible but clearly-hedged Moderate match rather than silently discarding
it or presenting it as confident, since a human should probably still
glance at it.

---

## Key assumptions

A report's location and date are structured fields, not something to be
parsed out of free text. Asking "where?" and "when?" as separate inputs is
far more reliable than NLP date/location extraction, and it's closer to how
a real intake form would work anyway — so `description` is reserved for
what the item actually looks like.

Found-before-lost is unusual but not invalid; someone might report a find
well after the fact, so it's scored low rather than rejected outright.

A report can imply more than one category. "Backpack containing a laptop
charger" mentions both `backpack` and `charger`, so category matching uses
set overlap rather than forcing a single best-guess label. That's also why
that example still matches on "backpack" even though "charger" is
mentioned too.

Matches below 0.30 are hidden entirely, not just ranked low, on the
assumption that showing every conceivable pair — including totally
unrelated ones — would make the match list useless as reports pile up.
That threshold lives as a constant in `matcher.js` and is easy to tune.

Beyond that: single university, single timezone, no accounts or auth.
Reports are visible to whoever is running the matcher (lost & found staff),
not to students directly, and contact info is optional and freeform.

---

## Technical decisions

**In-memory storage instead of a database.** For a 3-hour scoped demo, a
database just adds a layer of setup — migrations, schema, an ORM — that
doesn't touch the interesting part of the exercise, which is the matching
logic. Storage is isolated to three functions in `server.js`
(`addReport`, `getReports`, `getReport`), so swapping in a real database
later is a contained change rather than a rewrite.

**Rule-based scoring instead of embeddings or ML.** A small university
lost-and-found probably has a few dozen open reports at a time, and a
fairly predictable vocabulary of items and locations. A transparent,
tunable scoring function that staff can actually reason about — "why did
it say Strong?" — felt like a better fit here than a black-box similarity
model, and it's honest about its own confidence via the reasons list
instead of returning a single opaque number.

**No framework on the frontend.** The UI is one static HTML file with
inline CSS and JS. There isn't enough state or interactivity here to
justify React or a build step, and it means "clone and open" works with
zero frontend setup.

**Express serves the frontend directly**, via `express.static`, so there's
one process and one port to run instead of juggling two dev servers and
CORS for a project this size.

---

## What I intentionally didn't build

- **Claiming or resolving a match** — marking a report as "returned" and
  pulling it out of the pool. Matching quality was the point of the
  exercise; lifecycle management is a separate, fairly mechanical problem.
- **Photo upload or image similarity.** Genuinely useful for a real
  product, but a meaningfully bigger scope (storage, image matching) than
  three hours of thoughtful text-matching allows.
- **Accounts/auth**, and **student-facing self-service** as opposed to a
  staff review queue — reports here are just open data.
- **Fuzzy/typo-tolerant matching**, e.g. Levenshtein distance on words. The
  keyword taxonomy is exact-match, so "backpak" won't be recognized.
  Worth adding eventually, but a wider net of correctly-spelled synonyms
  mattered more given the time available.
- **Persistence.** No database, so a server restart clears everything back
  to the seed set. Fine for a demo, not for production.

## What I'd improve for a real product

Swap in a real database and add a "resolved" state for reports, plus a
simple audit trail of who marked what as returned and when. Expand the
category taxonomy — ideally letting it grow from real report data instead
of being hand-curated — and add typo tolerance. Let a report optionally
carry a photo and use basic image similarity, even just a color-histogram
comparison, as an additional signal. Notify both parties automatically when
a Strong match appears instead of requiring a human to check the Matches
tab. Add geocoding for campus locations so "20 meters apart" scores
differently than "opposite ends of campus," rather than relying on keyword
overlap of location text. And let staff confirm or reject matches, then use
that feedback to tune the weights over time instead of leaving them as
fixed constants.

