import { h, keyOf, dayLabel, deg, pad } from '../util.js';
import { wx, wxNight, dayIcon, nightIcon, wxText } from '../icons.js';
import { S, now, weatherOf } from '../store.js';
import { go } from '../nav.js';
import { ico, clock, pill } from './shared.js';

const hourLabel = (t) => { const hr = +t.slice(11, 13); return (hr % 12 || 12) + (hr < 12 ? ' AM' : ' PM'); };

// a clear or partly cloudy hour between sunset and sunrise gets a moon
function isNight(x, daily) {
  const d = daily.filter((y) => y.date === x.time.slice(0, 10))[0];
  const t = x.time.slice(11, 16);
  return !!d && !!d.sunrise && (t < d.sunrise.slice(11, 16) || t >= d.sunset.slice(11, 16));
}

export function forecast() {
  const w = weatherOf(S.st), d = now(), today = keyOf(d);
  const lo = Math.min.apply(null, w.daily.map((x) => x.lo).filter((v) => v != null));
  const hi = Math.max.apply(null, w.daily.map((x) => x.hi).filter((v) => v != null));
  const span = Math.max(hi - lo, 1);
  const cur = today + 'T' + pad(+new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', hour12: false }).format(d) % 24) + ':00';
  const later = w.hourly.filter((x) => x.time >= cur).slice(0, 8);
  // nothing left today shows an honest note, not the morning's hours
  return h('div', { class: 'screen' },
    h('div', { class: 'hdr' },
      pill('left', 'Back', () => go('home')),
      h('h1', { style: 'margin:0 12px 0 14px' }, w.daily.length ? w.daily.length + '-day forecast' : 'Forecast'),
      h('span', { class: 'mu', style: 'font-size:20px' }, 'Omaha, NE'),
      h('div', { class: 'grow' }),
      clock()),
    h('div', { class: 'hs grow', style: '--g:14px;align-items:stretch;flex:1 1 0;min-height:0' },
      h('div', { class: 'card grow', style: 'padding:12px 14px' },
        w.daily.map((x) => h('div', { class: 'frow' + (x.date === today ? ' today' : '') },
          h('div', { style: 'width:92px;font-size:20px;font-weight:700' }, x.date === today ? 'Today' : dayLabel(x.date)),
          h('span', { class: 'icp', style: 'color:var(--ac)' }, ico(dayIcon(x), 28, 1.8), ico(nightIcon(x), 28, 1.8)),
          h('div', { class: 'mu wt', style: 'width:250px;font-size:18px' }, wxText(x)),
          h('div', { class: 'mu hs', style: 'width:64px;font-size:16px;--g:4px' }, ico('drop', 16, 2), (x.precipChance == null ? '–' : x.precipChance + '%')),
          h('div', { class: 'mu', style: 'width:36px;text-align:right;font-size:20px' }, deg(x.lo)),
          h('div', { class: 'track' }, x.lo != null && x.hi != null && h('div', { class: 'fill', style: 'left:' + Math.round((x.lo - lo) / span * 100) + '%;width:' + Math.max(Math.round((x.hi - x.lo) / span * 100), 4) + '%' })),
          h('div', { style: 'width:36px;font-size:20px;font-weight:700' }, deg(x.hi)))),
        h('div', { class: 'credit' }, 'Weather data by the National Weather Service and Open-Meteo.com')),
      h('div', { class: 'card none', style: 'width:330px;padding:16px 18px' },
        h('div', { class: 'lab', style: 'height:28px' }, 'Next hours'),
        !later.length && h('div', { class: 'empty', style: 'font-size:18px;padding:24px 0' }, 'No more hourly data today'),
        later.map((x) => h('div', { class: 'hrow' },
          h('div', { class: 'mu', style: 'width:76px;font-size:18px' }, hourLabel(x.time)),
          h('span', { style: 'color:var(--ac)' }, ico(x.icon || (isNight(x, w.daily) ? wxNight : (c) => wx(c)[0])(x.code), 28, 1.8)),
          h('div', { class: 'grow' }),
          h('div', { style: 'font-size:22px;font-weight:700' }, x.temp == null ? '–' : Math.round(x.temp) + '°'))))));
}
