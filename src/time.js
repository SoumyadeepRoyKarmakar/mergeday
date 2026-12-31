// Small time helpers shared by the engine, the web app and the CLI.

export const HOUR = 3600_000;
export const DAY = 24 * HOUR;

export function toDate(value) {
  if (value == null || value === "") return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "3 h", "1 d 4 h", "5 d": a short, rounded span for lists. */
export function span(ms) {
  const abs = Math.abs(ms);
  if (abs < HOUR) return `${Math.max(1, Math.round(abs / 60_000))} min`;
  const totalHours = Math.round(abs / HOUR);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days && hours && days < 3) return `${days} d ${hours} h`;
  if (days) return `${days} d`;
  if (totalHours) return `${totalHours} h`;
  return `${Math.max(1, Math.floor(Math.abs(ms) / 60_000))} min`;
}

/** Split a span into countdown parts. */
export function parts(ms) {
  const s = Math.max(0, Math.floor(Math.abs(ms) / 1000));
  return {
    days: Math.floor(s / 86400),
    hours: Math.floor((s % 86400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "31 Dec" in the viewer's local time (or UTC when asked). */
export function shortDate(date, utc = false) {
  const d = toDate(date);
  if (!d) return "";
  const day = utc ? d.getUTCDate() : d.getDate();
  const month = utc ? d.getUTCMonth() : d.getMonth();
  return `${day} ${MONTHS[month]}`;
}

/** "31 Dec, 16:48" in local time. */
export function shortDateTime(date) {
  const d = toDate(date);
  if (!d) return "";
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${shortDate(d)}, ${hh}:${mm}`;
}

/** A plain YYYY-MM-DD string as the start of that day in the viewer's time zone. */
export function dayStart(isoDay) {
  const [y, m, d] = String(isoDay).split("-").map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

/** The end of a YYYY-MM-DD day in the viewer's time zone. */
export function dayEnd(isoDay) {
  const start = dayStart(isoDay);
  return start ? new Date(start.getTime() + DAY - 1) : null;
}

export function isoDay(date) {
  const d = toDate(date);
  if (!d) return "";
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
