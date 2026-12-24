// Date formatting (no DOM, so tests can import it directly).

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
export function fmtDate(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  const diff = (d.getTime() - Date.now()) / 1000;
  const a = Math.abs(diff);
  if (a < 45) return 'just now';
  if (a < 3570) return rtf.format(Math.round(diff / 60), 'minute');
  if (a < 84600) return rtf.format(Math.round(diff / 3600), 'hour');
  if (a < 86400 * 7) return rtf.format(Math.round(diff / 86400), 'day');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
export function fmtFull(d) {
  if (!(d instanceof Date) || isNaN(d)) return '';
  return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** A date as YYYY-MM-DD in the local time zone (toISOString would give the UTC day). */
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "5 Jan" */
export const fmtDay = (d) => d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
