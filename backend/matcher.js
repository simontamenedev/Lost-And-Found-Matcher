/**
 * matcher.js
 * ----------
 * Feature extraction + scoring logic for the Lost & Found Matcher.
 *
 * Design summary (see README for the full rationale):
 *
 * A report's free-text description is run through a few lightweight,
 * dependency-free extractors:
 *
 *   - categories: which kind of object(s) are mentioned (backpack, phone, ...)
 *   - colors:     which color word(s) are mentioned
 *   - location:   meaningful location keywords (stopwords stripped)
 *   - date:       when the item was lost / found (structured field, not
 *                 parsed from text, since asking users to just pick a date
 *                 is far more reliable than NLP date extraction for a
 *                 3-hour project)
 *
 * Each pair of (lost, found) reports is scored on four weighted signals plus
 * a general text-overlap signal, and the weighted sum becomes a 0-1 match
 * score. Category mismatches are treated specially: if both reports clearly
 * name a category and the categories don't overlap at all, the score is
 * hard-capped low, because "black backpack" and "black wallet" should never
 * be a strong match no matter how well the locations line up.
 */

'use strict';

// ---------------------------------------------------------------------------
// Vocabulary. Small and hand-curated on purpose -- good enough to demonstrate
// the approach without pulling in an NLP dependency. Longer / more specific
// phrases are checked before single words so they aren't shadowed by a
// shorter word from a different category (e.g. "airpods case" before a
// generic "case").
// ---------------------------------------------------------------------------

const CATEGORY_KEYWORDS = {
  backpack: ['backpack', 'rucksack', 'knapsack', 'bookbag', 'book bag', 'bag'],
  earbuds_case: ['airpods case', 'airpods', 'earbud case', 'earbuds case',
    'earpods', 'earbud', 'earbuds', 'earphone case'],
  headphones: ['headphones', 'headset', 'earphones'],
  phone: ['iphone', 'smartphone', 'cell phone', 'cellphone', 'phone'],
  laptop: ['laptop', 'macbook', 'chromebook', 'notebook computer'],
  wallet: ['wallet', 'purse'],
  keys: ['keychain', 'key fob', 'key ring', 'keys', 'key'],
  water_bottle: ['water bottle', 'thermos', 'flask', 'bottle'],
  umbrella: ['umbrella'],
  jacket: ['jacket', 'hoodie', 'sweatshirt', 'sweater', 'coat'],
  glasses: ['sunglasses', 'eyeglasses', 'spectacles', 'glasses'],
  charger: ['charging cable', 'charging cord', 'power cord', 'charger', 'adapter', 'cable'],
  id_card: ['student id', 'id card', 'id badge', 'identification card'],
  watch: ['smartwatch', 'watch'],
  book: ['textbook', 'notebook', 'book'],
  gloves: ['gloves', 'mittens', 'mitten'],
  scarf: ['scarf'],
  hat: ['beanie', 'hat', 'cap'],
};

const COLOR_WORDS = [
  'black', 'white', 'red', 'blue', 'green', 'yellow', 'purple', 'pink',
  'orange', 'brown', 'gray', 'grey', 'navy', 'silver', 'gold', 'tan',
  'beige', 'maroon', 'teal', 'dark', 'light', 'multicolor', 'clear',
];
const DARK_GROUP = new Set(['black', 'navy', 'brown', 'gray', 'grey', 'maroon', 'dark']);
const LIGHT_GROUP = new Set(['white', 'silver', 'tan', 'beige', 'light', 'yellow']);

const STOPWORDS = new Set(`
a an the of in on at by near around beside next to close outside inside
i we lost found my our item report yesterday today morning afternoon
evening this that with and or it its it's was were is are be been near the
`.split(/\s+/).filter(Boolean));

const LOCATION_STOPWORDS = new Set([...STOPWORDS, 'building', 'campus', 'area', 'somewhere', 'entrance', 'front', 'back']);

function normalize(text) {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractCategories(text) {
  const norm = normalize(text);
  const padded = ` ${norm} `;
  const found = new Set();
  const pairs = [];
  for (const [cat, phrases] of Object.entries(CATEGORY_KEYWORDS)) {
    for (const p of phrases) pairs.push([cat, p]);
  }
  pairs.sort((a, b) => b[1].length - a[1].length);
  for (const [cat, phrase] of pairs) {
    if (padded.includes(` ${phrase} `)) found.add(cat);
  }
  return found;
}

function extractColors(text) {
  const tokens = new Set(normalize(text).split(' '));
  return new Set(COLOR_WORDS.filter((c) => tokens.has(c)));
}

function extractLocationKeywords(text) {
  const norm = normalize(text);
  const tokens = norm.split(' ').filter((t) => t && !LOCATION_STOPWORDS.has(t) && t.length > 2);
  return new Set(tokens);
}

function extractTextTokens(text) {
  const norm = normalize(text);
  const tokens = norm.split(' ').filter((t) => t && !STOPWORDS.has(t) && t.length > 2);
  return new Set(tokens);
}

function extractFeatures(description, location = '') {
  const combined = `${description} ${location}`;
  const locKeywords = extractLocationKeywords(location);
  return {
    categories: extractCategories(combined),
    colors: extractColors(combined),
    location_keywords: locKeywords.size ? locKeywords : extractLocationKeywords(description),
    text_tokens: extractTextTokens(description),
  };
}

function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return null;
  if (a.size === 0 || b.size === 0) return null;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  const union = a.size + b.size - inter;
  return union ? inter / union : null;
}

function intersect(a, b) {
  return new Set([...a].filter((x) => b.has(x)));
}

function union(a, b) {
  return new Set([...a, ...b]);
}

function parseDate(d) {
  if (!d) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) return null;
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function scoreCategories(catsA, catsB) {
  if (catsA.size === 0 || catsB.size === 0) {
    return [0.5, 'category unknown for one or both reports'];
  }
  const overlap = intersect(catsA, catsB);
  if (overlap.size) {
    return [1.0, `same item type (${[...overlap].sort().join(', ')})`];
  }
  return [0.0, `different item types (${[...catsA].sort().join(', ')} vs ${[...catsB].sort().join(', ')})`];
}

function scoreColors(colorsA, colorsB) {
  if (colorsA.size === 0 || colorsB.size === 0) {
    return [0.5, 'color not specified on one or both reports'];
  }
  const shared = intersect(colorsA, colorsB);
  if (shared.size) {
    return [1.0, `matching color (${[...shared].sort().join(', ')})`];
  }
  const aDark = [...colorsA].some((c) => DARK_GROUP.has(c));
  const bDark = [...colorsB].some((c) => DARK_GROUP.has(c));
  const aLight = [...colorsA].some((c) => LIGHT_GROUP.has(c));
  const bLight = [...colorsB].some((c) => LIGHT_GROUP.has(c));
  if ((aDark && bDark) || (aLight && bLight)) {
    return [0.65, "similar color tone (e.g. 'dark' / 'black')"];
  }
  return [0.1, `different colors (${[...colorsA].sort().join(', ')} vs ${[...colorsB].sort().join(', ')})`];
}

function scoreLocation(locA, locB) {
  const j = jaccard(locA, locB);
  if (j === null) return [0.5, 'location not specified on one or both reports'];
  if (j === 0) return [0.15, "locations don't share any keywords"];
  const shared = intersect(locA, locB);
  const label = shared.size
    ? `locations both mention '${[...shared].sort().join(', ')}'`
    : 'locations partially overlap';
  return [0.4 + 0.6 * j, label];
}

function scoreDates(dateA, dateB, aType) {
  const da = parseDate(dateA);
  const db = parseDate(dateB);
  if (da === null || db === null) return [0.5, 'date not specified on one or both reports'];

  const lostDate = aType === 'lost' ? da : db;
  const foundDate = aType === 'lost' ? db : da;
  const diff = Math.round((foundDate - lostDate) / (1000 * 60 * 60 * 24));

  if (diff < 0) return [0.2, 'found date is before the lost date (unusual)'];
  if (diff <= 3) return [1.0, `found ${diff} day(s) after it was lost`];
  if (diff <= 7) return [0.8, `found ${diff} days after it was lost`];
  if (diff <= 14) return [0.5, `found ${diff} days after it was lost`];
  if (diff <= 30) return [0.3, `found ${diff} days after it was lost`];
  return [0.1, `found ${diff} days after it was lost (a long gap)`];
}

function scoreTextOverlap(tokensA, tokensB) {
  const j = jaccard(tokensA, tokensB);
  if (j === null) return [0.5, null];
  return [j, null];
}

const WEIGHTS = {
  category: 0.35,
  color: 0.15,
  location: 0.30,
  date: 0.10,
  text: 0.10,
};

function computeMatch(lostReport, foundReport) {
  const lf = lostReport.features;
  const ff = foundReport.features;

  const [catScore, catReason] = scoreCategories(lf.categories, ff.categories);
  const [colorScore, colorReason] = scoreColors(lf.colors, ff.colors);
  const [locScore, locReason] = scoreLocation(lf.location_keywords, ff.location_keywords);
  const [dateScore, dateReason] = scoreDates(lostReport.date, foundReport.date, 'lost');
  const [textScore] = scoreTextOverlap(lf.text_tokens, ff.text_tokens);

  let total = catScore * WEIGHTS.category
    + colorScore * WEIGHTS.color
    + locScore * WEIGHTS.location
    + dateScore * WEIGHTS.date
    + textScore * WEIGHTS.text;

  // Hard rule: confidently-different categories should never read as a
  // strong match, regardless of how well everything else lines up.
  const hardMismatch = lf.categories.size > 0 && ff.categories.size > 0
    && intersect(lf.categories, ff.categories).size === 0;
  if (hardMismatch) total = Math.min(total, 0.25);

  const score = Math.round(Math.max(0, Math.min(1, total)) * 1000) / 1000;

  let tier;
  if (score >= 0.65) tier = 'Strong';
  else if (score >= 0.45) tier = 'Moderate';
  else if (score >= 0.30) tier = 'Weak';
  else tier = 'Unlikely';

  const reasons = [catReason, colorReason, locReason, dateReason].filter(Boolean);

  return {
    score,
    tier,
    reasons,
    breakdown: {
      category: Math.round(catScore * 100) / 100,
      color: Math.round(colorScore * 100) / 100,
      location: Math.round(locScore * 100) / 100,
      date: Math.round(dateScore * 100) / 100,
      text: Math.round(textScore * 100) / 100,
    },
  };
}

const MATCH_DISPLAY_THRESHOLD = 0.30; // below this, don't bother surfacing the pair

module.exports = {
  extractFeatures,
  computeMatch,
  MATCH_DISPLAY_THRESHOLD,
};
