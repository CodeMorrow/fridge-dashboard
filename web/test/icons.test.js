import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wx } from '../src/icons.js';

test('wx: a missing or non-numeric code gets a neutral icon, real codes are unchanged', () => {
  [undefined, null, NaN, '61'].forEach((c) => assert.deepEqual(wx(c), ['cloud', 'Unknown']));
  assert.deepEqual([0, 3, 61, 85, 95].map((c) => wx(c)[1]), ['Sunny', 'Cloudy', 'Light rain', 'Snow', 'Storms']);
});

test('wx: partly cloudy and overcast are different icons; night swaps sun for a moon', async () => {
  const { wxNight, ic, wxic } = await import('../src/icons.js');
  assert.deepEqual(wx(2), ['part', 'Partly cloudy']);
  assert.deepEqual(wx(3), ['cloud', 'Cloudy']);
  assert.deepEqual([0, 1, 2, 3, 61, undefined].map(wxNight), ['moon', 'moon', 'nightpart', 'cloud', 'nightlightrain', 'cloud']);
  assert.match(wxic('sun'), /#w-day-sunny"/); // weather pictures point at a symbol in the sprite
  assert.match(wxic('nightrain'), /#w-night-alt-rain"/);
  assert.throws(() => wxic('nope'), /unknown weather icon/);
  assert.match(ic('cal'), /<path d=/); // interface icons are plain strokes
  assert.match(ic('moon', 24), /#w-night-clear"/); // the theme toggle and the 10-day button use the weather glyphs
  assert.match(ic('cloud', 24), /width="32"/);
  assert.match(ic('drop', 16), /#w-raindrop"/); // the rain-chance mark
});

test('wx: every Open-Meteo code gets an icon that exists, day and night; the new conditions are told apart', async () => {
  const { wxNight, wxic } = await import('../src/icons.js');
  const { SPRITE } = await import('../src/weather-icons.js');
  const codes = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99];
  codes.forEach((c) => [wx(c)[0], wxNight(c)].forEach((n) => assert.ok(SPRITE.includes('id="w-' + /#w-([a-z-]+)"/.exec(wxic(n))[1] + '"'), 'code ' + c + ' icon ' + n)));
  const icon = (c) => wx(c)[0];
  assert.deepEqual([45, 56, 66, 61, 63, 65, 75, 77, 85, 96, 95, 81].map(icon),
    ['fog', 'freezing', 'freezing', 'lightrain', 'rain', 'heavyrain', 'heavysnow', 'snow', 'snowshower', 'hail', 'storm', 'shower']);
  assert.deepEqual([81, 85, 75].map(wxNight), ['nightshower', 'nightsnowshower', 'nightheavysnow']);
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
    'shower', 'nightshower', 'storm', 'hail', 'snow', 'heavysnow', 'snowshower', 'nightsnowshower', 'nightfog', 'nightlightrain', 'nightrain', 'nightheavyrain', 'nightfreezing',
    'nightstorm', 'nighthail', 'nightsnow', 'nightheavysnow'];
  icons.forEach((n) => { assert.notEqual(labelOf(n), 'Unknown', n); assert.ok(labelOf(n).length <= 16, n + ' label fits a column'); });
  assert.equal(labelOf('nope'), 'Unknown');
  [2, 3, 45, 56, 61, 63, 65, 71, 75, 81, 85, 95, 96].forEach((c) => assert.equal(labelOf(wxNight(c)), wx(c)[1])); // night swaps the picture, not the words
  assert.deepEqual([labelOf(wxNight(0)), wx(0)[1]], ['Clear', 'Sunny']); // except the sun, which is a moon at night
});

test('every icon name has a glyph, and every glyph is in the sprite', async () => {
  const { wxic } = await import('../src/icons.js');
  const { SPRITE } = await import('../src/weather-icons.js');
  const names = ['sun', 'moon', 'mostlysunny', 'mostlyclear', 'part', 'nightpart', 'mostlycloudy', 'nightmostlycloudy', 'cloud', 'fog', 'nightfog', 'lightrain', 'nightlightrain', 'rain',
    'nightrain', 'heavyrain', 'nightheavyrain', 'freezing', 'nightfreezing', 'shower', 'nightshower', 'storm', 'nightstorm', 'hail', 'nighthail', 'snow', 'nightsnow', 'heavysnow',
    'nightheavysnow', 'snowshower', 'nightsnowshower'];
  names.forEach((n) => assert.ok(SPRITE.includes('id="w-' + /#w-([a-z-]+)"/.exec(wxic(n))[1] + '"'), n));
  assert.equal((SPRITE.match(/<symbol /g) || []).length, 28); // 27 weather pictures and the raindrop
});
