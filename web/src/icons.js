// Stroke icons for the interface, 24x24 viewBox (sun, moon, cloud and drop are weather glyphs, see ic). The weather pictures are filled glyphs from weather-icons.js, drawn by wxic below; they are chosen from WMO codes.
const P = {
  cal: 'M5 6h14v13H5zM5 10h14M9 3v4M15 3v4',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  pencil: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  warn: 'M12 4l9 16H3zM12 10v4M12 17v.5',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  back: 'M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7zM12 9.5l5 5M17 9.5l-5 5', // rounded right end, the x centered in the body
  shift: 'M12 4l8 9h-5v6H9v-6H4z',
};
const part = (d) => '<path d="' + d + '"></path>';
// a name that is also a weather picture (sun, moon, cloud, drop: the theme toggle, the 10-day button, the rain chance) draws that glyph, a little larger because it has more padding
export const ic = (n, s, w) => GLYPH[n] ? wxic(n, (s || 24) + 8) :
  '<svg class="ic" width="' + (s || 24) + '" height="' + (s || 24) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2) +
  '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + part(P[n]) + '</svg>';

// icon name -> symbol in weather-icons.js (main.js adds that sprite to the page). The day names double as the plain WMO names; each has a night twin.
const GLYPH = {
  sun: 'day-sunny', moon: 'night-clear', mostlysunny: 'day-sunny-overcast', mostlyclear: 'night-alt-partly-cloudy', part: 'day-cloudy', nightpart: 'night-alt-cloudy',
  mostlycloudy: 'day-cloudy-high', nightmostlycloudy: 'night-alt-cloudy-high', cloud: 'cloud', fog: 'day-fog', nightfog: 'night-fog',
  lightrain: 'day-sprinkle', nightlightrain: 'night-alt-sprinkle', rain: 'day-rain', nightrain: 'night-alt-rain', heavyrain: 'day-rain-wind', nightheavyrain: 'night-alt-rain-wind',
  freezing: 'day-sleet', nightfreezing: 'night-alt-sleet', shower: 'day-showers', nightshower: 'night-alt-showers', storm: 'day-thunderstorm', nightstorm: 'night-alt-thunderstorm',
  hail: 'day-sleet-storm', nighthail: 'night-alt-sleet-storm', snow: 'day-snow', heavysnow: 'day-snow', snowshower: 'day-snow', // this set has one snow glyph
  drop: 'raindrop', // the rain-chance mark in the 10-day list
  nightsnow: 'night-alt-snow', nightheavysnow: 'night-alt-snow', nightsnowshower: 'night-alt-snow',
};
// a weather picture; unknown names throw, like ic. Colors: --sunc, --rainc, --boltc (app.css)
export const wxic = (n, s) => {
  if (!GLYPH[n]) throw new Error('unknown weather icon ' + n);
  return '<svg class="ic wi" width="' + (s || 28) + '" height="' + (s || 28) + '" viewBox="0 0 30 30" aria-hidden="true"><use href="#w-' + GLYPH[n] + '"></use></svg>';
};

// one short label per icon: the icon carries the detail, so NWS's long phrases are not shown
const LABEL = {
  sun: 'Sunny', moon: 'Clear', mostlysunny: 'Mostly sunny', mostlyclear: 'Mostly clear', part: 'Partly cloudy', nightpart: 'Partly cloudy',
  mostlycloudy: 'Mostly cloudy', nightmostlycloudy: 'Mostly cloudy', cloud: 'Cloudy', fog: 'Fog', lightrain: 'Light rain', rain: 'Rain', heavyrain: 'Heavy rain',
  freezing: 'Freezing rain', shower: 'Showers', nightshower: 'Showers', storm: 'Storms', hail: 'Storms with hail', snow: 'Snow', heavysnow: 'Snow', snowshower: 'Snow', // one snow label
  nightfog: 'Fog', nightlightrain: 'Light rain', nightrain: 'Rain', nightheavyrain: 'Heavy rain', nightfreezing: 'Freezing rain', nightstorm: 'Storms', nighthail: 'Storms with hail',
  nightsnow: 'Snow', nightheavysnow: 'Snow', nightsnowshower: 'Snow',
};
export const labelOf = (icon) => LABEL[icon] || 'Unknown';

// [icon name, text] for a WMO weather code
export function wx(code) {
  if (typeof code !== 'number' || code !== code) return ['cloud', 'Unknown']; // missing or garbled: not rain, not sun
  const n = wxIcon(code);
  return [n, LABEL[n]];
}
function wxIcon(code) {
  if (code <= 1) return 'sun';
  if (code === 2) return 'part';
  if (code === 3) return 'cloud';
  if (code === 45 || code === 48) return 'fog';
  if (code === 56 || code === 57 || code === 66 || code === 67) return 'freezing';
  if (code === 75) return 'heavysnow';
  if (code === 85 || code === 86) return 'snowshower';
  if (code >= 71 && code <= 77) return 'snow';
  if (code === 96 || code === 99) return 'hail';
  if (code >= 95) return 'storm';
  if (code >= 80) return 'shower';
  if (code === 65) return 'heavyrain';
  if (code === 63) return 'rain';
  return 'lightrain'; // drizzle 51-55 and slight rain 61; also any unlisted code
}
// the same icon after sunset: a sun becomes a moon
export const NIGHT = { sun: 'moon', mostlysunny: 'mostlyclear', part: 'nightpart', mostlycloudy: 'nightmostlycloudy', fog: 'nightfog', lightrain: 'nightlightrain', rain: 'nightrain', heavyrain: 'nightheavyrain',
  freezing: 'nightfreezing', shower: 'nightshower', storm: 'nightstorm', hail: 'nighthail', snow: 'nightsnow', heavysnow: 'nightheavysnow', snowshower: 'nightsnowshower' };
export function wxNight(code) {
  const n = wx(code)[0];
  return NIGHT[n] || n;
}

// A weather row (daily, hourly or current) may carry the server's NWS icon and words (icon, nIcon, text); without them the WMO code decides.
export const dayIcon = (x) => x.icon || wx(x.code)[0];
export const nightIcon = (x) => x.nIcon || wxNight(x.code);
export const wxText = (x) => labelOf(dayIcon(x));
