import { h, evStartKey, evEndKey } from './util.js';

// Who has a birthday on this day: calendar events titled "Name's birthday". The name is one to three capitalised words, so
// "Order cake for Sam's birthday" and "Sam's birthday party" are not birthdays. Punctuation or an emoji may follow.
const WORD = "[A-Z\\u00C0-\\u00DE][^\\s'’]*";
const TITLE = new RegExp('^\\s*(' + WORD + '(?:\\s+(?:(?:and|&)\\s+)?' + WORD + '){0,2})[\'’]s?\\s+(?:\\d+(?:st|nd|rd|th)\\s+)?[Bb]irthday[^A-Za-z]*$');

export function birthdays(events, day) {
  const out = [];
  events.forEach((e) => {
    const m = TITLE.exec(e.title || '');
    if (m && evStartKey(e) <= day && evEndKey(e) >= day && out.indexOf(m[1]) < 0) out.push(m[1]); // the same one on two calendars counts once
  });
  return out;
}

// Our own anniversary only ("Our anniversary", "Our 10th anniversary"): friends' ones and "Buy an anniversary gift" are not it.
const OURS = /^\s*our\s+(?:\d+(?:st|nd|rd|th)\s+)?anniversary[^A-Za-z]*$/i;
// null when it is not today, else the chip's words: "Since 2023" in the event's notes counts the years.
export function anniversary(events, day) {
  const ours = events.filter((e) => OURS.test(e.title || '') && evStartKey(e) <= day && evEndKey(e) >= day);
  if (!ours.length) return null;
  const since = ours.map((e) => /\bsince\s+(\d{4})\b/i.exec(e.notes || '')).filter(Boolean)[0];
  const n = since ? day.slice(0, 4) - since[1] : 0;
  const th = n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  return 'Happy ' + (n > 0 ? n + th + ' ' : '') + 'anniversary!';
}

const COLORS = ['#E41C38', '#F0B429', '#2E9E6A', '#1D5FD6', '#A04CC4'];
const balloon = (x, y, c, w) => h('span', { style: 'position:absolute;left:' + x + 'px;top:' + y + 'px', html: '<svg opacity=".6" width="' + w + '" height="' + w * 2 + '" viewBox="0 0 60 120"><ellipse cx="30" cy="32" rx="28" ry="32" fill="' + c + '"/><path d="M30 64l-5 8h10z" fill="' + c + '"/><path d="M30 72C22 88 40 96 28 118" fill="none" stroke="#7A848A" stroke-width="2"/></svg>' });

// Confetti in the gaps around the header and see-through balloons at the edges of the home screen. Touches pass through.
export const party = () => h('div', { 'aria-hidden': 'true', style: 'position:absolute;left:0;top:0;right:0;bottom:0;margin:0;pointer-events:none;overflow:hidden' },
  Array.from({ length: 46 }, (_, i) => h('span', { style: 'position:absolute;width:10px;height:6px;left:' + (i * 173 + 37) % 1250 + 'px;top:' + (i % 2 ? (i * 7) % 14 : 88 + (i * 11) % 20) + 'px;background:' + COLORS[i % 5] + ';transform:rotate(' + (i * 47) % 180 + 'deg)' })),
  balloon(2, 104, COLORS[3], 51), balloon(1214, 330, COLORS[0], 60), balloon(1180, 356, COLORS[1], 51));
