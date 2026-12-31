export function ignoreRepository(ignore, repo) {
  const normalized = repo.trim().toLowerCase();
  if (!normalized) return [...ignore];
  const existing = ignore.map((name) => name.trim().toLowerCase());
  return existing.includes(normalized) ? [...new Set(existing)] : [...new Set([...existing, normalized])];
}

/** The app was called Holdfast before. Carry its saved settings and token over. */
export function migrateStorage(storage) {
  for (const key of ["settings", "token"]) {
    const old = storage.getItem(`holdfast:${key}`);
    if (old === null) continue;
    if (storage.getItem(`mergeday:${key}`) === null) storage.setItem(`mergeday:${key}`, old);
    storage.removeItem(`holdfast:${key}`);
  }
  // Only cached GitHub answers, which are fetched again when needed.
  const stale = [];
  for (let i = 0; i < storage.length; i++) {
    if (storage.key(i).startsWith("holdfast:etag:")) stale.push(storage.key(i));
  }
  stale.forEach((key) => storage.removeItem(key));
}

/* ---------- Shape of the settings ---------- */

export const LEADS = [72, 24, 3, 1];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d\d-\d\d$/;
const REPO = /^[\w.-]+\/[\w.-]+$/;
const USER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const time = (v, fallback) => (TIME.test(v) ? v : fallback);
const object = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

export const isRepository = (name) => typeof name === "string" && REPO.test(name);
export const isUser = (name) => typeof name === "string" && USER.test(name);

/** Settings from storage, a link or a backup, with anything missing or odd put right. */
export function normalizeSettings(raw) {
  const s = object(raw);
  const w = object(s.window);
  const q = object(s.quiet);
  const leads = Array.isArray(s.leads) ? LEADS.filter((h) => s.leads.includes(h)) : [];
  const goal = Math.floor(Number(w.goal));
  return {
    user: isUser(s.user) ? s.user : "",
    theme: ["light", "dark"].includes(s.theme) ? s.theme : null,
    sky: ["dawn", "day", "dusk", "night"].includes(s.sky) ? s.sky : null,
    calm: s.calm === true,
    map: [3, 7, 14].includes(s.map) ? s.map : null,
    notify: s.notify === true,
    leads: leads.length ? leads : [24, 3],
    quiet: { on: q.on === true, from: time(q.from, "22:00"), to: time(q.to, "08:00") },
    morning: time(s.morning, "09:00"),
    ignore: Array.isArray(s.ignore) ? [...new Set(s.ignore.filter((r) => typeof r === "string" && isRepository(r)))] : [],
    window: {
      on: w.on === true, label: typeof w.label === "string" ? w.label.slice(0, 80) : "",
      from: DATE.test(w.from) ? w.from : "", to: DATE.test(w.to) ? w.to : "",
      goal: goal > 0 && goal < 1000 ? goal : null,
    },
  };
}

/* ---------- Reminders ---------- */

/** The reminder a deadline has reached: the shortest chosen lead it is inside of, in hours. */
export function reminderStage(left, leads) {
  if (left <= 0) return null;
  const reached = leads.filter((h) => left <= h * 3600_000);
  return reached.length ? Math.min(...reached) : null;
}

/** Whether a moment falls in quiet hours, which may run past midnight. */
export function inQuietHours(date, { on, from, to }) {
  if (!on || from === to) return false;
  const now = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/** Reminders still ahead, soonest first. One that falls in quiet hours waits until they end. */
export function planReminders(items, { leads, quiet }, now) {
  const plan = new Map();
  for (const item of items) {
    if (!item.due) continue;
    for (const lead of leads) {
      let at = +item.due - lead * 3600_000;
      if (at <= now) continue;
      while (at < +item.due && inQuietHours(new Date(at), quiet)) at = Math.floor(at / 60_000 + 1) * 60_000;
      if (at >= +item.due) continue;
      // Two that waited for the same morning are one reminder.
      const key = `${item.id} ${at}`;
      if (!plan.has(key) || plan.get(key).lead > lead) plan.set(key, { item, at, lead });
    }
  }
  return [...plan.values()].sort((a, b) => a.at - b.at).slice(0, 60);
}

/* ---------- Backup ---------- */

/** Everything worth keeping. The token is left out on purpose. */
export function makeBackup(settings, marks, at) {
  return JSON.stringify({ app: "mergeday", version: 1, savedAt: new Date(at).toISOString(), settings: normalizeSettings(settings), marks }, null, 2);
}

/** Read a backup file. Returns null if it isn't one. */
export function readBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || data.app !== "mergeday" || data.version !== 1) return null;
  const marks = {};
  for (const [id, mark] of Object.entries(object(data.marks))) {
    const kept = Object.fromEntries(["note", "until", "since"].filter((k) => typeof object(mark)[k] === "string" && mark[k]).map((k) => [k, mark[k]]));
    for (const k of ["until", "since"]) if (kept[k] && Number.isNaN(Date.parse(kept[k]))) delete kept[k];
    if (id !== "__proto__" && Object.keys(kept).length) marks[id] = kept;
  }
  return { settings: normalizeSettings(data.settings), marks };
}
