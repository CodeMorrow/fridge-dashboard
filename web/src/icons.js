// Stroke icons, 24x24 viewBox. Weather icons are chosen from WMO codes.
const P = {
  // an array draws each part in its own color: 'sun' yellow, 'rn' blue, '' the text color
  sun: [['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4', 'sun']],
  part: [['M8 4.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8 1v1M2 7.5h1M3.8 3.3l.7.7M12.2 3.3l-.7.7M3.8 11.7l.7-.7', 'sun'], ['M9.5 20h8a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 9 14.2 3 3 0 0 0 9.5 20z', '']],
  nightpart: [['M20.9 8.4A4.4 4.4 0 1 1 15.1 2.6a3.6 3.6 0 0 0 5.8 5.8z', ''], ['M6.5 20h8a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 6 14.2 3 3 0 0 0 6.5 20z', '']],
  cloud: 'M7.5 18h9a4 4 0 0 0 .6-7.95A6 6 0 0 0 5.6 11.2 3.5 3.5 0 0 0 7.5 18z',
  rain: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M8 17l-1 3M12 17l-1 3M16 17l-1 3', 'rn']],
  snow: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M7.5 16.6v4M5.77 17.6l3.46 2M9.23 17.6l-3.46 2M12 16.6v4M10.27 17.6l3.46 2M13.73 17.6l-3.46 2M16.5 16.6v4M14.77 17.6l3.46 2M18.23 17.6l-3.46 2', '', 1.3]],
  fog: [['M7.5 11h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 5.2 3 3 0 0 0 7.5 11z', ''], ['M4 15h16M7 19h10', '']],
  storm: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M6.5 16.5l-.8 2.3M8.8 17.5l-.8 2.3M15.2 17.5l-.8 2.3M17.5 16.5l-.8 2.3', 'rn'], ['M13 14l-3 4h4l-2 4', 'sun']],
  shower: [['M7 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM7 .5v.8M1.8 6h.8M3 2.3l.6.6M11 2.3l-.6.6', 'sun'], ['M9.5 16h7.5a3 3 0 0 0 .4-5.97A4.5 4.5 0 0 0 9 11.2 2.8 2.8 0 0 0 9.5 16z', ''], ['M10 18.5l-.7 2M13.5 18.5l-.7 2M17 18.5l-.7 2', 'rn']],
  nightshower: [['M20.9 8.4A4.4 4.4 0 1 1 15.1 2.6a3.6 3.6 0 0 0 5.8 5.8z', ''], ['M5.5 16h7.5a3 3 0 0 0 .4-5.97A4.5 4.5 0 0 0 5 11.2 2.8 2.8 0 0 0 5.5 16z', ''], ['M6 18.5l-.7 2M9.5 18.5l-.7 2M13 18.5l-.7 2', 'rn']],
  freezing: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M8 17l-1 3M16 17l-1 3', 'rn'], ['M12 16.5v4M10.3 17.5l3.4 2M13.7 17.5l-3.4 2', '']],
  snowshower: [['M7 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM7 .5v.8M1.8 6h.8M3 2.3l.6.6M11 2.3l-.6.6', 'sun'], ['M9.5 16h7.5a3 3 0 0 0 .4-5.97A4.5 4.5 0 0 0 9 11.2 2.8 2.8 0 0 0 9.5 16z', ''], ['M10 18.5v3.4M8.53 19.35l2.94 1.7M11.47 19.35l-2.94 1.7M14.5 18.5v3.4M13.03 19.35l2.94 1.7M15.97 19.35l-2.94 1.7M19 18.5v3.4M17.53 19.35l2.94 1.7M20.47 19.35l-2.94 1.7', '', 1.3]],
  nightsnowshower: [['M20.9 8.4A4.4 4.4 0 1 1 15.1 2.6a3.6 3.6 0 0 0 5.8 5.8z', ''], ['M5.5 16h7.5a3 3 0 0 0 .4-5.97A4.5 4.5 0 0 0 5 11.2 2.8 2.8 0 0 0 5.5 16z', ''], ['M6 18.5v3.4M4.53 19.35l2.94 1.7M7.47 19.35l-2.94 1.7M10.5 18.5v3.4M9.03 19.35l2.94 1.7M11.97 19.35l-2.94 1.7M15 18.5v3.4M13.53 19.35l2.94 1.7M16.47 19.35l-2.94 1.7', '', 1.3]],
  lightrain: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M10 17l-1 3M15 17l-1 3', 'rn']],
  heavyrain: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M7 16.5l-.8 2M11 16.5l-.8 2M15 16.5l-.8 2M9 20l-.8 2M13 20l-.8 2M17 20l-.8 2', 'rn']],
  heavysnow: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M6.5 16.2v3.2M5.11 17l2.77 1.6M7.89 17l-2.77 1.6M11 16.2v3.2M9.61 17l2.77 1.6M12.39 17l-2.77 1.6M15.5 16.2v3.2M14.11 17l2.77 1.6M16.89 17l-2.77 1.6M8.8 20.2v3.2M7.41 21l2.77 1.6M10.19 21l-2.77 1.6M13.3 20.2v3.2M11.91 21l2.77 1.6M14.69 21l-2.77 1.6M17.8 20.2v3.2M16.41 21l2.77 1.6M19.19 21l-2.77 1.6', '', 1.3]],
  hail: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M13 14l-3 4h4l-2 4', 'sun'], ['M7.1 17.5a0.4 0.4 0 1 0 0.8 0a0.4 0.4 0 1 0 -0.8 0zM8.1 21.5a0.4 0.4 0 1 0 0.8 0a0.4 0.4 0 1 0 -0.8 0zM16.1 17.5a0.4 0.4 0 1 0 0.8 0a0.4 0.4 0 1 0 -0.8 0zM15.1 21.5a0.4 0.4 0 1 0 0.8 0a0.4 0.4 0 1 0 -0.8 0z', '']],
  mostlysunny: [['M10 6.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zM10 1.5v1.5M3.5 10h1.5M5.4 5.4l1 1M14.6 5.4l-1 1M5.4 14.6l1-1', 'sun'], ['M14 21h4.5a2.5 2.5 0 0 0 .3-4.97A3.5 3.5 0 0 0 12 17.6 2 2 0 0 0 14 21z', '']],
  mostlyclear: [['M14.96 11.55A4.96 4.96 0 1 1 8.45 5.04a4.03 4.03 0 0 0 6.51 6.51z', ''], ['M14 21h4.5a2.5 2.5 0 0 0 .3-4.97A3.5 3.5 0 0 0 12 17.6 2 2 0 0 0 14 21z', '']],
  mostlycloudy: [['M6 3.3a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4zM6 .3v1M1.6 5.5h1M2.9 2.4l.6.6M9.1 2.4l-.6.6', 'sun'], ['M7.5 21h9a4 4 0 0 0 .6-7.95A6 6 0 0 0 5.6 14.2 3.5 3.5 0 0 0 7.5 21z', '']],
  nightmostlycloudy: [['M9.88 6.9A2.88 2.88 0 1 1 6.1 3.12a2.34 2.34 0 0 0 3.78 3.78z', ''], ['M7.5 21h9a4 4 0 0 0 .6-7.95A6 6 0 0 0 5.6 14.2 3.5 3.5 0 0 0 7.5 21z', '']],
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  cal: 'M5 6h14v13H5zM5 10h14M9 3v4M15 3v4',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  pencil: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6L6 18',
  back: 'M21 5H9l-6 7 6 7h12zM14 9.5l5 5M19 9.5l-5 5',
  shift: 'M12 4l8 9h-5v6H9v-6H4z',
  drop: 'M12 3c3 4 5 6.5 5 9.5a5 5 0 0 1-10 0C7 9.5 9 7 12 3z',
};
const part = (d, c, w) => '<path' + (c ? ' class="' + c + '"' : '') + (w ? ' stroke-width="' + w + '"' : '') + ' d="' + d + '"></path>';
export const ic = (n, s, w) =>
  '<svg class="ic" width="' + (s || 24) + '" height="' + (s || 24) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2) +
  '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (typeof P[n] === 'string' ? part(P[n]) : P[n].map((x) => part(x[0], x[1], x[2])).join('')) + '</svg>';

// one short label per icon: the icon carries the detail, so NWS's long phrases are not shown
const LABEL = {
  sun: 'Sunny', moon: 'Clear', mostlysunny: 'Mostly sunny', mostlyclear: 'Mostly clear', part: 'Partly cloudy', nightpart: 'Partly cloudy',
  mostlycloudy: 'Mostly cloudy', nightmostlycloudy: 'Mostly cloudy', cloud: 'Cloudy', fog: 'Fog', lightrain: 'Light rain', rain: 'Rain', heavyrain: 'Heavy rain',
  freezing: 'Freezing rain', shower: 'Showers', nightshower: 'Showers', storm: 'Storms', hail: 'Storms with hail', snow: 'Snow', heavysnow: 'Heavy snow',
  snowshower: 'Snow showers', nightsnowshower: 'Snow showers',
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
const NIGHT = { sun: 'moon', mostlysunny: 'mostlyclear', part: 'nightpart', mostlycloudy: 'nightmostlycloudy', shower: 'nightshower', snowshower: 'nightsnowshower' };
export function wxNight(code) {
  const n = wx(code)[0];
  return NIGHT[n] || n;
}

// A weather row (daily, hourly or current) may carry the server's NWS icon and words (icon, nIcon, text); without them the WMO code decides.
export const dayIcon = (x) => x.icon || wx(x.code)[0];
export const nightIcon = (x) => x.nIcon || wxNight(x.code);
export const wxText = (x) => labelOf(dayIcon(x));
