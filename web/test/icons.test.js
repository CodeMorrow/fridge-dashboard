import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wx } from '../src/icons.js';

test('wx: a missing or non-numeric code gets a neutral icon, real codes are unchanged', () => {
  [undefined, null, NaN, '61'].forEach((c) => assert.deepEqual(wx(c), ['cloud', 'Unknown']));
  assert.deepEqual([0, 3, 61, 85, 95].map((c) => wx(c)[1]), ['Sunny', 'Cloudy', 'Light rain', 'Snow showers', 'Storms']);
});

test('wx: partly cloudy and overcast are different icons; night swaps sun for a moon', async () => {
  const { wxNight, ic } = await import('../src/icons.js');
  assert.deepEqual(wx(2), ['part', 'Partly cloudy']);
  assert.deepEqual(wx(3), ['cloud', 'Cloudy']);
  assert.deepEqual([0, 1, 2, 3, 61, undefined].map(wxNight), ['moon', 'moon', 'nightpart', 'cloud', 'lightrain', 'cloud']);
  assert.match(ic('sun'), /class="sun"/); // sun yellow
  assert.match(ic('rain'), /class="rn"/); // drops blue
  assert.doesNotMatch(ic('cal'), /<path class=/); // plain icons keep the text color
});

test('wx: every Open-Meteo code gets an icon that exists, day and night; the new conditions are told apart', async () => {
  const { wxNight, ic } = await import('../src/icons.js');
  const codes = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99];
  codes.forEach((c) => [wx(c)[0], wxNight(c)].forEach((n) => assert.match(ic(n), /<path/, 'code ' + c + ' icon ' + n)));
  const icon = (c) => wx(c)[0];
  assert.deepEqual([45, 56, 66, 61, 63, 65, 75, 77, 85, 96, 95, 81].map(icon),
    ['fog', 'freezing', 'freezing', 'lightrain', 'rain', 'heavyrain', 'heavysnow', 'snow', 'snowshower', 'hail', 'storm', 'shower']);
  assert.deepEqual([81, 85, 75].map(wxNight), ['nightshower', 'nightsnowshower', 'heavysnow']);
  assert.match(ic('snow'), /stroke-width="1.3"/); // snowflakes use a thinner line
});

test('dayIcon, nightIcon, wxText: the server\'s NWS fields win, the code is the fallback', async () => {
  const { dayIcon, nightIcon, wxText } = await import('../src/icons.js');
  const nws = { code: 3, icon: 'mostlysunny', nIcon: 'mostlyclear' };
  assert.deepEqual([dayIcon(nws), nightIcon(nws), wxText(nws)], ['mostlysunny', 'mostlyclear', 'Mostly sunny']);
  const om = { code: 2 };
  assert.deepEqual([dayIcon(om), nightIcon(om), wxText(om)], ['part', 'nightpart', 'Partly cloudy']);
  assert.deepEqual([dayIcon({ code: 3 }), nightIcon({ code: 3 })], ['cloud', 'cloud']);
});

test('labelOf: every icon has a short label, and the label matches the icon, day or night', async () => {
  const { labelOf, wx, wxNight } = await import('../src/icons.js');
  const icons = ['sun', 'moon', 'mostlysunny', 'mostlyclear', 'part', 'nightpart', 'mostlycloudy', 'nightmostlycloudy', 'cloud', 'fog', 'lightrain', 'rain', 'heavyrain', 'freezing',
    'shower', 'nightshower', 'storm', 'hail', 'snow', 'heavysnow', 'snowshower', 'nightsnowshower'];
  icons.forEach((n) => { assert.notEqual(labelOf(n), 'Unknown', n); assert.ok(labelOf(n).length <= 16, n + ' label fits a column'); });
  assert.equal(labelOf('nope'), 'Unknown');
  [2, 3, 61, 63, 65, 81, 85, 96].forEach((c) => assert.equal(labelOf(wxNight(c)), wx(c)[1])); // night swaps the picture, not the words
  assert.deepEqual([labelOf(wxNight(0)), wx(0)[1]], ['Clear', 'Sunny']); // except the sun, which is a moon at night
});
