// The daily side of the app: snoozing, what changed since you last looked, the
// sentence at the top of the page, and comment drafts. All pure.

import { DAY, shortDate, span, toDate } from "./time.js";

export const LIVE = ["overdue", "soon", "todo", "waiting"];
const isLive = (item) => LIVE.includes(item.status);
const plural = (n, one, many) => (n === 1 ? one : many);
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n) => WORDS[n] || String(n);
const capital = (s) => s[0].toUpperCase() + s.slice(1);

/** "harbor #412": short enough for a sentence. */
export function shortRef(item) {
  return `${item.repo.split("/")[1]} #${item.number}`;
}

/** An item's status right now. The list may have been read hours ago. */
export function statusNow(item, now) {
  if (!item.due || !isLive(item) || item.dueWhat === "Mark ready for review") return item.status;
  const left = item.due - now;
  if (left <= 0) return "overdue";
  if (left <= DAY) return "soon";
  return item.status;
}

/** What to do, in a few words that don't go stale. */
export function action(item) {
  const urgent = item.status === "overdue" || item.status === "soon";
  if (urgent && item.ask) return `${item.dueWhat}. ${item.ask}`;
  if (item.ask) return item.ask;
  if (item.dueWhat && (urgent || (item.kind === "issue" && item.status === "todo"))) return item.dueWhat;
  return item.headline;
}

/* ---------- Snooze ---------- */

/**
 * Snoozed items step aside until their time, but come back early when a
 * deadline is a day away or the project answers.
 */
export function isSnoozed(item, mark, now) {
  if (!mark || !mark.until || toDate(mark.until) <= now) return false;
  if (["overdue", "soon"].includes(item.status)) return false;
  return !(item.reply && mark.since && item.reply.at > mark.since);
}

/** The start of the day, some days from now. */
export function morningIn(days, now, at = "09:00") {
  const d = new Date(now);
  d.setDate(d.getDate() + days);
  const [h, m] = at.split(":").map(Number);
  d.setHours(h, m, 0, 0);
  return d;
}

/* ---------- What changed ---------- */

export function snapshot(items, at) {
  return {
    at: new Date(at).toISOString(),
    items: Object.fromEntries(items.map((i) => [i.id, { state: i.state, reply: i.reply ? i.reply.at : null }])),
  };
}

/** What happened since a snapshot: merges, closes, new claims, answers. */
export function changesSince(before, items) {
  if (!before) return [];
  const out = [];
  for (const item of items) {
    const was = before.items[item.id];
    if (item.state === "merged") {
      if ((!was || was.state !== "merged") && item.mergedAt && item.mergedAt.toISOString() > before.at) out.push({ id: item.id, kind: "merged", text: `${shortRef(item)} was merged` });
      continue;
    }
    if (item.state === "closed") {
      if (was && was.state !== "closed") out.push({ id: item.id, kind: "closed", text: `${shortRef(item)} was closed` });
      continue;
    }
    if (!was && item.kind === "issue") out.push({ id: item.id, kind: "assigned", text: `${shortRef(item)} was assigned to you` });
    if (item.reply && item.reply.at > ((was && was.reply) || before.at)) {
      const verb = { approved: "approved", changes: "asked for changes on", reply: "replied on" }[item.reply.kind];
      out.push({ id: item.id, kind: item.reply.kind, text: `${item.reply.who} ${verb} ${shortRef(item)}` });
    }
  }
  return out;
}

/* ---------- The day in a sentence ---------- */

function clock(due, now) {
  const time = `${String(due.getHours()).padStart(2, "0")}:${String(due.getMinutes()).padStart(2, "0")}`;
  const midnight = new Date(now);
  midnight.setHours(24, 0, 0, 0);
  return due < midnight ? `by ${time} today` : `by ${time} tomorrow`;
}

/** The most pressing thing as a headline, and the rest as one line. */
export function brief(items, now) {
  const of = (status) => items.filter((i) => i.status === status);
  const byDue = (a, b) => a.due - b.due;
  const overdue = of("overdue").sort(byDue);
  const soon = of("soon").sort(byDue);
  const todo = of("todo");
  const waiting = of("waiting");
  let lead;
  let counted = 1;
  if (overdue.length) {
    const first = overdue[0];
    lead = overdue.length === 1 ? `${first.dueWhat} on ${shortRef(first)}. It's ${span(now - first.due)} late.` : `${capital(word(overdue.length))} deadlines have passed.`;
    counted = overdue.length;
  } else if (soon.length) lead = `${soon[0].dueWhat} on ${shortRef(soon[0])} ${clock(soon[0].due, now)}.`;
  else {
    counted = 0;
    lead = items.some(isLive) ? "Nothing is due today." : "You have nothing open.";
  }
  const move = overdue.length + soon.length + todo.length - counted;
  const rest = [];
  if (move) rest.push(`${word(move)} ${counted ? plural(move, "more is", "more are") : plural(move, "thing is", "things are")} your move`);
  if (waiting.length) rest.push(`${word(waiting.length)} ${plural(waiting.length, "is", "are")} waiting on maintainers`);
  return { lead, rest: rest.length ? `${capital(rest.join(", "))}.` : "" };
}

/* ---------- Comment drafts ---------- */

export function draftKinds(item) {
  if (item.kind === "issue") return ["progress", "time", "release"];
  return item.state === "draft" ? ["progress", "time"] : ["progress", "review", "time"];
}
export const DRAFT_LABEL = { progress: "Progress", review: "Ask for review", time: "More time", release: "Give it back" };

/** A comment to finish and post yourself. It never claims work you didn't do. */
export function draftComment(kind, item, now) {
  if (kind === "review") return "This is ready for a look whenever you have time. Happy to change anything.";
  if (kind === "time") return `I need a little more time on this. Would it be all right to keep it until ${shortDate(new Date(+now + 3 * DAY))}?\n\nWhat's left: `;
  if (kind === "release") return "I won't be able to finish this one, so please unassign me and let someone else pick it up. What I found so far: ";
  const update = item.rules.filter((r) => r.kind === "update").sort((a, b) => a.ms - b.ms)[0];
  return `Quick update.\n\nDone: \nNext: \n${update ? `\nI'll post again by ${shortDate(new Date(+now + update.ms))}.` : ""}`.trimEnd() + (update ? "" : " ");
}

/* ---------- Keeping the last list for an instant start ---------- */

const ITEM_DATES = ["due", "updatedAt", "createdAt", "mergedAt", "lastActivity", "assignedAt"];

/** Turn a stored report's date strings back into dates. */
export function reviveReport(raw) {
  const items = raw.items.map((i) => ({ ...i, ...Object.fromEntries(ITEM_DATES.filter((k) => k in i).map((k) => [k, toDate(i[k])])) }));
  const window = raw.window && { ...raw.window, start: toDate(raw.window.start), end: toDate(raw.window.end) };
  return { ...raw, now: toDate(raw.now), since: toDate(raw.since), window, items, next: null };
}
