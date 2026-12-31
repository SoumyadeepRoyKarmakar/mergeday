// Turn GitHub data into a list of things to do, each with a reason.
// Everything here is pure: same input and clock, same answer.

import { DAY, HOUR, shortDate, span, toDate } from "./time.js";
import { strictest } from "./rules.js";
import { lastReply, threadEvents, unanswered } from "./thread.js";

export const STATUS = ["overdue", "soon", "todo", "waiting", "done", "info"];
export const STATUS_LABEL = {
  overdue: "Overdue",
  soon: "Due within a day",
  todo: "Your move",
  waiting: "Waiting on others",
  done: "Done",
  info: "For the record",
};

const LINK_WORDS = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s*(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi;

export function repoOf(item) {
  return item.repository_url.split("/repos/")[1];
}

/** Issues a pull request will close on merge, as "owner/repo#n" refs. */
export function closingRefs(pr) {
  const repo = repoOf(pr);
  const refs = new Set();
  for (const m of String(pr.body || "").matchAll(LINK_WORDS)) refs.add(`${m[1] || repo}#${m[2]}`);
  return [...refs];
}

/** Issues a pull request mentions without a closing word. */
export function mentionedRefs(pr) {
  const repo = repoOf(pr);
  const closing = new Set(closingRefs(pr));
  const refs = new Set();
  for (const m of String(pr.body || "").matchAll(/(?<![\w/#])#(\d+)\b/g)) {
    const ref = `${repo}#${m[1]}`;
    if (!closing.has(ref)) refs.add(ref);
  }
  return [...refs];
}

/** The newest moment the contributor visibly worked on a thread. */
export function lastActivityBy(user, timeline, fallback) {
  const login = String(user).toLowerCase();
  let latest = toDate(fallback);
  const consider = (value) => {
    const d = toDate(value);
    if (d && (!latest || d > latest)) latest = d;
  };
  for (const e of timeline || []) {
    const who = String((e.user || e.actor || {}).login || "").toLowerCase();
    if (e.event === "committed") consider(e.committer && e.committer.date);
    else if (who === login && ["commented", "reviewed", "head_ref_force_pushed", "ready_for_review", "renamed"].includes(e.event)) {
      consider(e.created_at || e.submitted_at);
    }
  }
  return latest;
}

/** When the issue was last assigned to the contributor. */
export function assignedAt(user, timeline) {
  const login = String(user).toLowerCase();
  let latest = null;
  for (const e of timeline || []) {
    if (e.event === "assigned" && String((e.assignee || {}).login || "").toLowerCase() === login) {
      const d = toDate(e.created_at);
      if (d && (!latest || d > latest)) latest = d;
    }
  }
  return latest;
}

function base(kind, raw, state) {
  return {
    id: `${repoOf(raw)}#${raw.number}`,
    kind,
    repo: repoOf(raw),
    number: raw.number,
    title: raw.title,
    url: raw.html_url,
    state,
    status: "info",
    headline: "",
    due: null,
    dueWhat: null,
    rules: [],
    notes: [],
    labels: (raw.labels || []).map((l) => l.name),
    createdAt: toDate(raw.created_at),
    updatedAt: toDate(raw.updated_at),
    events: [],
    reply: null,
    ask: null,
    counts: null,
  };
}

function readThread(item, user, timeline) {
  item.events = threadEvents(user, timeline);
  item.reply = lastReply(item.events);
}

function applyDeadline(item, due, what, now) {
  if (!due) return;
  item.due = due;
  item.dueWhat = what;
  const left = due - now;
  if (left <= 0) item.status = "overdue";
  else if (left <= DAY && item.status !== "overdue") item.status = "soon";
}

/**
 * One pull request.
 * window: null, or { start: Date, end: Date, label }.
 * detail: { timeline, linked: [{ ref, timeline }] } for open PRs, if fetched.
 */
export function classifyPr(pr, { user, now, window, detail }) {
  const mergedAt = toDate(pr.pull_request && pr.pull_request.merged_at);
  const state = mergedAt ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
  const item = base("pr", pr, state);
  item.mergedAt = mergedAt;
  const label = window ? window.label || "your window" : null;

  if (mergedAt) {
    if (!window) {
      item.status = "done";
      item.headline = `Merged ${shortDate(mergedAt)}`;
    } else if (mergedAt >= window.start && mergedAt <= window.end) {
      item.status = "done";
      item.counts = true;
      item.headline = `Merged ${shortDate(mergedAt)}, counts for ${label}`;
    } else {
      item.status = "info";
      item.counts = false;
      item.headline = `Merged ${shortDate(mergedAt)}, ${mergedAt < window.start ? "before" : "after"} ${label}: does not count`;
    }
    return item;
  }
  if (state === "closed") {
    item.status = "info";
    item.headline = "Closed without merging";
    return item;
  }

  const windowOpen = !window || now >= window.start;
  const windowOver = window && now > window.end;

  if (state === "draft") {
    if (window && !windowOpen) {
      item.status = "waiting";
      item.headline = `Draft: mark ready for review on ${shortDate(window.start)}`;
      item.due = window.start;
      item.dueWhat = "Mark ready for review";
    } else {
      item.status = "todo";
      item.headline = "Draft: mark it ready for review when it's finished";
    }
  } else if (window && !windowOpen) {
    item.status = "waiting";
    item.headline = "Waiting for review";
    item.notes.push(`A merge before ${shortDate(window.start)} would not count for ${label}. Ask the maintainer to merge on or after it.`);
  } else {
    item.status = "waiting";
    item.headline = "Waiting for review";
  }
  if (windowOver) item.notes.push(`${label} has ended: a merge now would not count.`);

  if (detail) {
    readThread(item, user, detail.timeline);
    if (state === "open" && item.status === "waiting") {
      const open = unanswered(item.events);
      const verdict = open.find((e) => e.kind === "changes" || e.kind === "approved");
      const question = open.find((e) => e.kind === "reply" && e.asks);
      if (verdict && verdict.kind === "changes") item.ask = `${verdict.who} asked for changes`;
      else if (question) item.ask = `${question.who} is waiting for your answer`;
      else if (verdict) item.headline = `Approved by ${verdict.who}, waiting to be merged`;
      if (item.ask) { item.status = "todo"; item.headline = item.ask; }
    }
    const timelines = [detail.timeline, ...(detail.linked || []).map((l) => l.timeline)];
    item.rules = detail.rules || [];
    const update = strictest(item.rules, "update");
    if (update) {
      const last = timelines.reduce((acc, t) => {
        const d = lastActivityBy(user, t, null);
        return d && (!acc || d > acc) ? d : acc;
      }, toDate(pr.created_at));
      item.lastActivity = last;
      const due = new Date(last.getTime() + update.ms);
      const before = item.due;
      applyDeadline(item, due, "Post an update", now);
      if (before && before < due) { item.due = before; item.dueWhat = "Mark ready for review"; }
      if (item.status === "overdue") {
        item.headline = `Update overdue by ${span(now - due)}: push a commit or comment now`;
      } else if (item.status === "soon" && item.dueWhat === "Post an update") {
        item.notes.unshift(item.headline + ".");
        item.headline = `Post an update within ${span(due - now)}`;
      } else {
        item.notes.unshift(`Next update due by ${shortDate(due)}, ${span(due - now)} from now.`);
      }
    }
  }

  const quiet = item.updatedAt ? now - item.updatedAt : 0;
  if (item.state === "open" && windowOpen && !windowOver && quiet > 7 * DAY && item.status === "waiting") {
    item.notes.push(`No activity for ${span(quiet)}. A short, polite ping on the PR can help.`);
  }
  return item;
}

/** One issue assigned to the contributor. */
export function classifyIssue(issue, { user, now, prs, detail }) {
  const item = base("issue", issue, "claimed");
  const ref = item.id;
  const covering = prs.filter((p) => !(p.pull_request && p.pull_request.merged_at) && p.state === "open" && closingRefs(p).includes(ref));
  const merged = prs.filter((p) => p.pull_request && p.pull_request.merged_at && closingRefs(p).includes(ref));

  if (covering.length || merged.length) {
    item.status = "done";
    const pr = covering[0] || merged[0];
    item.headline = `Covered by #${pr.number}`;
    item.coveredBy = pr.number;
    return item;
  }

  item.status = "todo";
  item.headline = "Assigned to you, no pull request yet";
  const mentioned = prs.filter((p) => mentionedRefs(p).includes(ref));
  if (mentioned.length) {
    item.notes.push(`#${mentioned[0].number} mentions this issue without "Closes #${issue.number}", so GitHub won't link or close it.`);
  }

  if (detail) {
    readThread(item, user, detail.timeline);
    item.rules = detail.rules || [];
    const claim = strictest(item.rules, "claim");
    const update = strictest(item.rules, "update");
    const assigned = assignedAt(user, detail.timeline);
    item.assignedAt = assigned;
    if (claim && assigned) {
      const due = new Date(assigned.getTime() + claim.ms);
      applyDeadline(item, due, "Open a pull request", now);
      item.headline = item.status === "overdue"
        ? `Pull request overdue by ${span(now - due)}: the claim may be released`
        : `Open a pull request within ${span(due - now)}`;
    }
    if (update) {
      const last = lastActivityBy(user, detail.timeline, assigned || issue.created_at);
      const due = new Date(last.getTime() + update.ms);
      if (!item.due || due < item.due) {
        applyDeadline(item, due, "Post a progress update", now);
        if (item.status === "overdue") item.headline = `Progress update overdue by ${span(now - due)}`;
      }
    }
    if (!claim && !update) item.notes.push("This project hasn't stated a deadline in this thread.");
  }
  return item;
}

const ORDER = Object.fromEntries(STATUS.map((s, i) => [s, i]));
const FAR = 8.64e15;

export function sortItems(items) {
  return [...items].sort((a, b) =>
    ORDER[a.status] - ORDER[b.status]
    || (a.due ? a.due.getTime() : FAR) - (b.due ? b.due.getTime() : FAR)
    || (b.updatedAt ? b.updatedAt.getTime() : 0) - (a.updatedAt ? a.updatedAt.getTime() : 0)
    || a.repo.localeCompare(b.repo)
    || a.number - b.number);
}

export function summarize(items, window) {
  const prs = items.filter((i) => i.kind === "pr");
  return {
    overdue: items.filter((i) => i.status === "overdue").length,
    soon: items.filter((i) => i.status === "soon").length,
    yourMove: items.filter((i) => ["overdue", "soon", "todo"].includes(i.status)).length,
    open: prs.filter((i) => i.state === "open" || i.state === "draft").length,
    drafts: prs.filter((i) => i.state === "draft").length,
    merged: prs.filter((i) => i.state === "merged").length,
    counted: window ? prs.filter((i) => i.counts === true).length : null,
    notCounted: window ? prs.filter((i) => i.counts === false).length : null,
    claims: items.filter((i) => i.kind === "issue" && i.status !== "done").length,
  };
}

/** The single most urgent dated thing, for the headline. */
export function nextDeadline(items, now) {
  return sortItems(items.filter((i) => i.due && ["overdue", "soon", "todo", "waiting"].includes(i.status)))
    .sort((a, b) => a.due - b.due)
    .find((i) => i.due - now > -30 * DAY) || null;
}

export { HOUR };
