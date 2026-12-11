import test from 'node:test';
import assert from 'node:assert/strict';
import { trackEvent } from '../src/analytics.js';

function setup(consent) {
  const events = [];
  const nodes = new Map();
  globalThis.window = {
    localStorage: { getItem: () => consent },
    gtag: (...args) => events.push(['ga', ...args]),
    plausible: (...args) => events.push(['plausible', ...args]),
    clarity: () => {},
    dispatchEvent: (event) => events.push(['local', event.detail]),
  };
  globalThis.navigator = { sendBeacon: (url, blob) => { events.push(['beacon', url, blob]); return true; } };
  globalThis.Blob = class Blob { constructor(parts, options) { this.parts = parts; this.type = options.type; } };
  globalThis.document = {
    getElementById: (id) => nodes.get(id),
    createElement: () => ({ setAttribute() {} }),
    head: { appendChild: (node) => nodes.set(node.id, node) },
  };
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, options) { this.type = type; this.detail = options.detail; }
  };
  return events;
}

function cleanup() {
  delete globalThis.window;
  delete globalThis.document;
  delete globalThis.CustomEvent;
  delete globalThis.navigator;
  delete globalThis.Blob;
}

test('analytics consent gates the existing event channel', () => {
  try {
    for (const consent of [null, 'necessary', 'denied']) {
      const events = setup(consent);
      assert.equal(trackEvent('task_start'), false);
      assert.deepEqual(events, []);
    }
    for (const consent of ['analytics', 'all']) {
      const events = setup(consent);
      assert.equal(trackEvent('task_start'), true);
      assert.equal(events.filter((event) => event[0] === 'ga' && event[1] === 'event' && event[2] === 'task_start').length, 1);
      assert.equal(events.filter((event) => event[0] === 'plausible' && event[1] === 'task_start').length, 1);
    }
  } finally { cleanup(); }
});

test('planned workflow events use the existing POST endpoint only after consent', () => {
  try {
    const events = setup('analytics');
    globalThis.window.location = { pathname: '/remove-green-screen-from-video' };
    trackEvent('task_start', { tool: 'green_screen' });
    trackEvent('task_complete', { tool: 'green_screen' });
    trackEvent('export', { format: 'webm' });
    trackEvent('task_error', { reason: 'provider_error' });
    trackEvent('tool_job', { outcome: 'error', next: 'retry' });
    trackEvent('checkout', { plan: 'creator' });
    const reports = events.filter((event) => event[0] === 'beacon');
    assert.equal(reports.length, 6);
    assert.ok(reports.every(([, url]) => url === '/api/_site/events'));
    assert.deepEqual(JSON.parse(reports[0][2].parts[0]), {
      name: 'task_start', path: '/remove-green-screen-from-video', props: { tool: 'green_screen' },
    });
  } finally { cleanup(); }
});

test('event channel filters non-scalar parameters, but does not sanitize scalar strings', () => {
  try {
    const events = setup('analytics');
    trackEvent('task_complete', { tool: 'green_screen', count: 1, ok: true, file: { name: 'private.mp4' }, empty: null });
    const ga = events.find((event) => event[0] === 'ga' && event[1] === 'event');
    const plausible = events.find((event) => event[0] === 'plausible');
    assert.deepEqual(ga[3], { tool: 'green_screen', count: 1, ok: true });
    assert.deepEqual(plausible[2], { props: ga[3] });
  } finally { cleanup(); }
});
