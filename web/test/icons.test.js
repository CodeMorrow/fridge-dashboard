import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wx } from '../src/icons.js';

test('wx: a missing or non-numeric code gets a neutral icon, real codes are unchanged', () => {
  [undefined, null, NaN, '61'].forEach((c) => assert.deepEqual(wx(c), ['cloud', 'Unknown']));
  assert.deepEqual([0, 3, 61, 85, 95].map((c) => wx(c)[1]), ['Sunny', 'Cloudy', 'Rain', 'Snow', 'Storms']);
});
