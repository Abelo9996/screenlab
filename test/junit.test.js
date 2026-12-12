import test from 'node:test';
import assert from 'node:assert/strict';
import { junit } from '../lib/junit.js';

test('JUnit separates strict width failures, failed actions and skipped targets', () => {
  const state = {
    cards: [],
    history: [
      {
        action: 'open',
        events: [
          { id: 'phone', overflow: 22 },
          { id: 'ios', error: 'private details' },
        ],
      },
      {
        action: 'click',
        events: [{ id: 'phone' }, { id: 'ios', error: 'Skipped after earlier failure' }],
      },
    ],
    scan: {
      id: 'phone',
      measurements: [
        { width: 350, excess: 20 },
        { width: 406, excess: 0 },
      ],
    },
  };
  assert.match(junit(state), /tests="6" failures="1" skipped="1"/);
  const report = junit(state, true);
  assert.match(report, /tests="6" failures="3" skipped="1"/);
  assert.match(report, /name="scan 350 px"/);
  assert.doesNotMatch(report, /private details/);
});

test('a stale image cannot pass as a fresh capture', () => {
  const report = junit({ history: [], cards: [{ id: 'ios', refreshError: 'private details' }] });
  assert.match(report, /tests="1" failures="1"/);
  assert.doesNotMatch(report, /private details/);
});
