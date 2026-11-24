// Stroke icons, 24x24 viewBox. Weather icons are chosen from WMO codes.
const P = {
  // an array draws each part in its own color: 'sun' yellow, 'rn' blue, '' the text color
  sun: [['M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4', 'sun']],
  part: [['M8 4.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8 1v1M2 7.5h1M3.8 3.3l.7.7M12.2 3.3l-.7.7M3.8 11.7l.7-.7', 'sun'], ['M9.5 20h8a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 9 14.2 3 3 0 0 0 9.5 20z', '']],
  nightpart: [['M20.9 8.4A4.4 4.4 0 1 1 15.1 2.6a3.6 3.6 0 0 0 5.8 5.8z', ''], ['M6.5 20h8a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 6 14.2 3 3 0 0 0 6.5 20z', '']],
  cloud: 'M7.5 18h9a4 4 0 0 0 .6-7.95A6 6 0 0 0 5.6 11.2 3.5 3.5 0 0 0 7.5 18z',
  rain: [['M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14z', ''], ['M8 17l-1 3M12 17l-1 3M16 17l-1 3', 'rn']],
  snow: 'M7.5 14h9a3.5 3.5 0 0 0 .5-6.96A5.5 5.5 0 0 0 6.4 8.2 3 3 0 0 0 7.5 14zM8 18h.01M12 18h.01M16 18h.01M10 21h.01M14 21h.01',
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
const part = (d, c) => '<path' + (c ? ' class="' + c + '"' : '') + ' d="' + d + '"></path>';
export const ic = (n, s, w) =>
  '<svg class="ic" width="' + (s || 24) + '" height="' + (s || 24) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + (w || 2) +
  '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (typeof P[n] === 'string' ? part(P[n]) : P[n].map((x) => part(x[0], x[1])).join('')) + '</svg>';

// [icon name, text] for a WMO weather code
export function wx(code) {
  if (typeof code !== 'number' || code !== code) return ['cloud', 'Unknown']; // missing or garbled: not rain, not sun
  if (code <= 1) return ['sun', 'Sunny'];
  if (code === 2) return ['part', 'Partly cloudy'];
  if (code === 3) return ['cloud', 'Cloudy'];
  if (code === 45 || code === 48) return ['cloud', 'Fog'];
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['snow', 'Snow'];
  if (code >= 95) return ['rain', 'Storms'];
  return ['rain', code >= 80 ? 'Showers' : 'Rain'];
}

// the same icon after sunset: clear gets a moon, partly cloudy a moon behind a cloud
export function wxNight(code) {
  const n = wx(code)[0];
  return n === 'sun' ? 'moon' : n === 'part' ? 'nightpart' : n;
}
