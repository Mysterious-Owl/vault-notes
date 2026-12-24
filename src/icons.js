// Inline SVG icons (stroke style, 24x24). Paths adapted from Lucide (ISC license).
const NS = 'http://www.w3.org/2000/svg';

const P = (d) => ['path', { d }];
const ICONS = {
  plus: [P('M5 12h14'), P('M12 5v14')],
  search: [['circle', { cx: 11, cy: 11, r: 8 }], P('m21 21-4.3-4.3')],
  lock: [['rect', { x: 3, y: 11, width: 18, height: 11, rx: 2 }], P('M7 11V7a5 5 0 0 1 10 0v4')],
  trash: [P('M3 6h18'), P('M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'), P('M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'), P('M10 11v6'), P('M14 11v6')],
  pin: [P('M12 17v5'), P('M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z')],
  download: [P('M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'), P('m7 10 5 5 5-5'), P('M12 15V3')],
  settings: [P('M4 21v-7'), P('M4 10V3'), P('M12 21v-9'), P('M12 8V3'), P('M20 21v-5'), P('M20 12V3'), P('M2 14h4'), P('M10 8h4'), P('M18 16h4')],
  shield: [P('M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z'), P('m9 12 2 2 4-4')],
  eye: [P('M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z'), ['circle', { cx: 12, cy: 12, r: 3 }]],
  eyeOff: [P('M9.88 9.88a3 3 0 1 0 4.24 4.24'), P('M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68'), P('M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61'), P('m2 2 20 20')],
  share: [['circle', { cx: 18, cy: 5, r: 3 }], ['circle', { cx: 6, cy: 12, r: 3 }], ['circle', { cx: 18, cy: 19, r: 3 }], P('m8.6 13.5 6.8 4'), P('m15.4 6.5-6.8 4')],
  copy: [['rect', { x: 8, y: 8, width: 14, height: 14, rx: 2 }], P('M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2')],
  logout: [P('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'), P('m16 17 5-5-5-5'), P('M21 12H9')],
  fingerprint: [P('M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4'), P('M14 13.12c0 2.38 0 6.38-1 8.88'), P('M17.29 21.02c.12-.6.43-2.3.5-3.02'), P('M2 12a10 10 0 0 1 18-6'), P('M2 16h.01'), P('M21.8 16c.2-2 .131-5.354 0-6'), P('M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2'), P('M8.65 22c.21-.66.45-1.32.57-2'), P('M9 6.8a6 6 0 0 1 9 5.2v2')],
  grid: [['rect', { x: 3, y: 3, width: 7, height: 9, rx: 1.5 }], ['rect', { x: 14, y: 3, width: 7, height: 5, rx: 1.5 }], ['rect', { x: 14, y: 12, width: 7, height: 9, rx: 1.5 }], ['rect', { x: 3, y: 16, width: 7, height: 5, rx: 1.5 }]],
  rows: [['rect', { x: 3, y: 4, width: 18, height: 6, rx: 1.5 }], ['rect', { x: 3, y: 14, width: 18, height: 6, rx: 1.5 }]],
  tag: [P('M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z'), ['circle', { cx: 7.5, cy: 7.5, r: 0.5, fill: 'currentColor' }]],
  info: [['circle', { cx: 12, cy: 12, r: 10 }], P('M12 16v-4'), P('M12 8h.01')],
  paste: [['rect', { x: 8, y: 2, width: 8, height: 4, rx: 1 }], P('M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2')],
  swap: [P('m16 3 4 4-4 4'), P('M20 7H4'), P('m8 21-4-4 4-4'), P('M4 17h16')],
  undo: [P('M9 14 4 9l5-5'), P('M4 9h10.5a5.5 5.5 0 0 1 0 11H11')],
  redo: [P('m15 14 5-5-5-5'), P('M20 9H9.5a5.5 5.5 0 0 0 0 11H13')],
  up: [P('m18 15-6-6-6 6')],
  down: [P('m6 9 6 6 6-6')],
  bold: [P('M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8')],
  italic: [P('M19 4h-9'), P('M14 20H5'), P('M15 4 9 20')],
  strike: [P('M16 4H9a3 3 0 0 0-2.83 4'), P('M14 12a4 4 0 0 1 0 8H6'), P('M4 12h16')],
  heading: [P('M6 12h12'), P('M6 20V4'), P('M18 20V4')],
  list: [P('M8 6h13'), P('M8 12h13'), P('M8 18h13'), P('M3 6h.01'), P('M3 12h.01'), P('M3 18h.01')],
  olist: [P('M10 6h11'), P('M10 12h11'), P('M10 18h11'), P('M4 6h1v4'), P('M4 10h2'), P('M6 18H4c0-1 2-2 2-3s-1-1.5-2-1')],
  task: [['rect', { x: 3, y: 5, width: 6, height: 6, rx: 1 }], P('m3 17 2 2 4-4'), P('M13 6h8'), P('M13 12h8'), P('M13 18h8')],
  code: [P('m16 18 6-6-6-6'), P('m8 6-6 6 6 6')],
  link: [P('M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71'), P('M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71')],
  quote: [P('M17 6H3'), P('M21 12H8'), P('M21 18H8'), P('M3 12v6')],
  hr: [P('M3 12h18')],
  note: [P('M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'), P('M14 2v4a2 2 0 0 0 2 2h4'), P('M16 13H8'), P('M16 17H8'), P('M10 9H8')],
  check: [P('M20 6 9 17l-5-5')],
  checks: [P('M18 6 7 17l-5-5'), P('m22 10-7.5 7.5L13 16')],
  x: [P('M18 6 6 18'), P('m6 6 12 12')],
  pen: [P('M12 20h9'), P('M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z')],
  mail: [['rect', { x: 2, y: 4, width: 20, height: 16, rx: 2 }], P('m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7')],
  card: [['rect', { x: 2, y: 5, width: 20, height: 14, rx: 2 }], P('M2 10h20'), P('M6 15h4')],
  gift: [['rect', { x: 3, y: 8, width: 18, height: 4, rx: 1 }], P('M12 8v13'), P('M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7'), P('M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5')],
  key: [['circle', { cx: 7.5, cy: 15.5, r: 5.5 }], P('m21 2-9.6 9.6'), P('m15.5 7.5 3 3L22 7l-3-3')],
};

export function icon(name, cls = '') {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `icon ${cls}`.trim());
  for (const [tag, attrs] of ICONS[name] || []) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    svg.append(el);
  }
  return svg;
}

/** Replace every [data-icon] placeholder's leading icon. */
export function mountIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) {
    el.prepend(icon(el.dataset.icon));
    el.removeAttribute('data-icon');
  }
}
