/**
 * server.js
 * ---------
 * Small Express API for the Lost & Found Matcher.
 *
 * Storage: plain in-memory JS array. This is a deliberate scope decision
 * (see README) -- swapping in a real database later would only touch the
 * handful of functions in this file marked "STORAGE".
 */

'use strict';

const path = require('path');
const express = require('express');
const cors = require('cors');
const { extractFeatures, computeMatch, MATCH_DISPLAY_THRESHOLD } = require('./matcher');

const app = express();
const PORT = process.env.PORT || 5001;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'frontend')));

// ---------------------------------------------------------------------------
// STORAGE (in-memory)
// ---------------------------------------------------------------------------
let REPORTS = [];
let nextId = 1;

function addReport({ type, description, location, date, contact }) {
  const report = {
    id: nextId++,
    type, // "lost" | "found"
    description: description.trim(),
    location: (location || '').trim(),
    date: date || null,
    contact: (contact || '').trim(),
    created_at: new Date().toISOString(),
    features: extractFeatures(description, location),
  };
  REPORTS.push(report);
  return report;
}

function getReports(type) {
  return type ? REPORTS.filter((r) => r.type === type) : [...REPORTS];
}

function getReport(id) {
  return REPORTS.find((r) => r.id === id) || null;
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------
function validateReportPayload(data) {
  const errors = [];
  const type = (data.type || '').trim().toLowerCase();
  const description = (data.description || '').trim();
  const itemDate = (data.date || '').trim();

  if (type !== 'lost' && type !== 'found') {
    errors.push("type must be 'lost' or 'found'");
  }
  if (!description) {
    errors.push('description is required');
  } else if (description.length < 5) {
    errors.push('description is too short to be useful (min 5 characters)');
  }
  if (itemDate && !/^\d{4}-\d{2}-\d{2}$/.test(itemDate)) {
    errors.push('date must be in YYYY-MM-DD format');
  }
  return errors;
}

function toPublic(report) {
  // Strip internal fields (extracted features) from API responses.
  const { features, ...rest } = report;
  return rest;
}

// ---------------------------------------------------------------------------
// Routes: reports
// ---------------------------------------------------------------------------
app.get('/api/reports', (req, res) => {
  const { type } = req.query;
  if (type && type !== 'lost' && type !== 'found') {
    return res.status(400).json({ error: "type must be 'lost' or 'found'" });
  }
  const reports = getReports(type)
    .slice()
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  res.json(reports.map(toPublic));
});

app.post('/api/reports', (req, res) => {
  const data = req.body || {};
  const errors = validateReportPayload(data);
  if (errors.length) {
    return res.status(400).json({ errors });
  }
  const report = addReport({
    type: data.type.trim().toLowerCase(),
    description: data.description,
    location: data.location || '',
    date: (data.date || '').trim() || null,
    contact: data.contact || '',
  });
  res.status(201).json(toPublic(report));
});

app.get('/api/reports/:id', (req, res) => {
  const report = getReport(Number(req.params.id));
  if (!report) return res.status(404).json({ error: 'report not found' });
  res.json(toPublic(report));
});

app.delete('/api/reports/:id', (req, res) => {
  const report = getReport(Number(req.params.id));
  if (!report) return res.status(404).json({ error: 'report not found' });
  REPORTS = REPORTS.filter((r) => r.id !== report.id);
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Routes: matching
// ---------------------------------------------------------------------------
app.get('/api/reports/:id/matches', (req, res) => {
  const report = getReport(Number(req.params.id));
  if (!report) return res.status(404).json({ error: 'report not found' });

  const otherType = report.type === 'lost' ? 'found' : 'lost';
  const candidates = getReports(otherType);

  const results = [];
  for (const candidate of candidates) {
    const [lostR, foundR] = report.type === 'lost' ? [report, candidate] : [candidate, report];
    const match = computeMatch(lostR, foundR);
    if (match.score >= MATCH_DISPLAY_THRESHOLD) {
      results.push({ ...match, report: toPublic(candidate) });
    }
  }
  results.sort((a, b) => b.score - a.score);
  res.json(results);
});

app.get('/api/matches', (req, res) => {
  // Every lost/found pair scoring above the display threshold, across the
  // whole system -- useful for a staff-facing "review queue" style view.
  const lostReports = getReports('lost');
  const foundReports = getReports('found');

  const results = [];
  for (const lostR of lostReports) {
    for (const foundR of foundReports) {
      const match = computeMatch(lostR, foundR);
      if (match.score >= MATCH_DISPLAY_THRESHOLD) {
        results.push({ ...match, lost_report: toPublic(lostR), found_report: toPublic(foundR) });
      }
    }
  }
  results.sort((a, b) => b.score - a.score);
  res.json(results);
});

// Fallback to the SPA's index.html for the root route (static middleware
// already serves it at "/", this just makes the intent explicit).
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'frontend', 'index.html'));
});

// ---------------------------------------------------------------------------
// Seed data, so the app isn't empty on first run
// ---------------------------------------------------------------------------
function seed() {
  addReport({
    type: 'lost',
    description: 'Black backpack containing a laptop charger. Lost around the library on Monday afternoon.',
    location: 'near the library',
    date: '2026-08-17',
    contact: 'alex@school.edu',
  });
  addReport({
    type: 'found',
    description: 'Dark-colored backpack found near the library entrance Monday evening.',
    location: 'library entrance',
    date: '2026-08-17',
    contact: 'front-desk@school.edu',
  });
  addReport({
    type: 'found',
    description: 'Black backpack found at the football field two weeks later.',
    location: 'football field',
    date: '2026-08-31',
    contact: 'security@school.edu',
  });
  addReport({
    type: 'lost',
    description: 'I lost my black AirPods case yesterday near the cafeteria.',
    location: 'cafeteria',
    date: '2026-08-20',
    contact: 'sam@school.edu',
  });
  addReport({
    type: 'found',
    description: 'Found a dark wireless earbud case beside the coffee shop.',
    location: 'coffee shop',
    date: '2026-08-20',
    contact: 'barista@school.edu',
  });
  addReport({
    type: 'lost',
    description: 'Lost my silver water bottle with stickers on it, somewhere in the gym.',
    location: 'gym',
    date: '2026-08-19',
    contact: '',
  });
  addReport({
    type: 'found',
    description: 'Found a blue hydroflask type bottle in the science building.',
    location: 'science building',
    date: '2026-08-22',
    contact: '',
  });
}

if (require.main === module) {
  seed();
  app.listen(PORT, () => {
    console.log(`Lost & Found Matcher running at http://127.0.0.1:${PORT}`);
  });
}

module.exports = app;
