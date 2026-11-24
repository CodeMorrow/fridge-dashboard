import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wx } from '../src/icons.js';

test('wx: a missing or non-numeric code gets a neutral icon, real codes are unchanged', () => {
  [undefined, null, NaN, '61'].forEach((c) => assert.deepEqual(wx(c), ['cloud', 'Unknown']));
  assert.deepEqual([0, 3, 61, 85, 95].map((c) => wx(c)[1]), ['Sunny', 'Cloudy', 'Rain', 'Snow', 'Storms']);
});

test('wx: partly cloudy and overcast are different icons; night swaps sun for a moon', async () => {
  const { wxNight, ic } = await import('../src/icons.js');
  assert.deepEqual(wx(2), ['part', 'Partly cloudy']);
  assert.deepEqual(wx(3), ['cloud', 'Cloudy']);
  assert.deepEqual([0, 1, 2, 3, 61, undefined].map(wxNight), ['moon', 'moon', 'nightpart', 'cloud', 'rain', 'cloud']);
  assert.match(ic('sun'), /class="sun"/); // sun yellow
  assert.match(ic('rain'), /class="rn"/); // drops blue
  assert.doesNotMatch(ic('cal'), /<path class=/); // plain icons keep the text color
});
