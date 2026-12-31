// Fetch a contributor's pull requests and assigned issues, read the threads
// that can carry deadlines, and build the list.

import { GitHubError, pool } from "./github.js";
import { classifyIssue, classifyPr, closingRefs, repoOf, sortItems, summarize, nextDeadline } from "./model.js";
import { extractRules, rulesFromTimeline } from "./rules.js";
import { DAY, toDate } from "./time.js";

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

/**
 * options: { user, now, window, sinceDays = 120, ignore = [] , onProgress }
 * Returns { user, now, window, items, summary, next, warnings, rate }.
 */
export async function collect(github, options) {
  const { user, window = null, sinceDays = 120, ignore = [], onProgress = () => {} } = options;
  const now = toDate(options.now) || new Date();
  const ignored = new Set(ignore.map((r) => r.toLowerCase()));
  const keep = (x) => !ignored.has(repoOf(x).toLowerCase());
  const since = new Date(Math.min(now - sinceDays * DAY, window ? window.start - 30 * DAY : Infinity));

  onProgress({ phase: "search", done: 0, total: 3 });
  const [openPrs, closedPrs, issues] = await Promise.all([
    github.search(`author:${user} type:pr is:open`),
    github.search(`author:${user} type:pr is:closed updated:>=${isoDate(since)}`),
    github.search(`assignee:${user} type:issue is:open`),
  ]);
  const prs = [...openPrs, ...closedPrs].filter(keep);
  const assigned = issues.filter(keep);

  // Threads worth reading: every open PR, the issues it closes, and every
  // assigned issue. Each is read once, even when several items share it.
  const threads = new Map();
  const want = (ref) => { if (!threads.has(ref)) threads.set(ref, null); };
  const live = prs.filter((p) => p.state === "open");
  live.forEach((p) => { want(`${repoOf(p)}#${p.number}`); closingRefs(p).forEach(want); });
  assigned.forEach((i) => want(`${repoOf(i)}#${i.number}`));

  const refs = [...threads.keys()];
  const warnings = [];
  onProgress({ phase: "threads", done: 0, total: refs.length });
  const results = await pool(
    refs.map((ref) => () => {
      const [repo, n] = ref.split("#");
      return github.timeline(repo, Number(n));
    }),
    4,
    (done, total) => onProgress({ phase: "threads", done, total }),
  );
  let rateError = null;
  results.forEach((r, i) => {
    if (r.ok) threads.set(refs[i], r.value);
    else if (r.error && r.error.kind === "rate") rateError = r.error;
    else if (r.error && r.error.kind !== "missing") warnings.push(`Could not read ${refs[i]}: ${r.error.message}`);
  });
  if (rateError) {
    const unread = results.filter((r) => !r.ok && r.error && r.error.kind === "rate").length;
    warnings.unshift(
      `GitHub's request limit ran out, so ${unread} thread${unread === 1 ? "" : "s"} could not be read`
      + (rateError.resetAt ? ` until ${rateError.resetAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "")
      + ". Their deadlines are missing. Add a token to raise the limit.",
    );
  }

  const bodies = new Map([...prs, ...assigned].map((x) => [`${repoOf(x)}#${x.number}`, x]));
  const rulesFor = (ref) => {
    const timeline = threads.get(ref) || [];
    const rules = rulesFromTimeline(timeline, user, ref);
    const body = bodies.get(ref);
    const assoc = body && body.author_association;
    const authorIsUser = body && body.user && body.user.login.toLowerCase() === user.toLowerCase();
    if (body && !authorIsUser && ["OWNER", "MEMBER", "COLLABORATOR"].includes(assoc)) {
      for (const rule of extractRules(body.body)) {
        rules.push({ ...rule, author: body.user.login, at: body.created_at, url: body.html_url, thread: ref });
      }
    }
    return rules;
  };

  const items = [];
  for (const pr of prs) {
    const ref = `${repoOf(pr)}#${pr.number}`;
    let detail = null;
    if (pr.state === "open" && threads.get(ref)) {
      const linked = closingRefs(pr).map((l) => ({ ref: l, timeline: threads.get(l) || [] }));
      detail = {
        timeline: threads.get(ref),
        linked,
        rules: [ref, ...linked.map((l) => l.ref)].flatMap(rulesFor),
      };
    } else if (pr.state === "open" && !rateError) {
      warnings.push(`Deadlines for ${ref} are unknown: its thread could not be read.`);
    }
    items.push(classifyPr(pr, { user, now, window, detail }));
  }
  for (const issue of assigned) {
    const ref = `${repoOf(issue)}#${issue.number}`;
    const detail = threads.get(ref) ? { timeline: threads.get(ref), rules: rulesFor(ref) } : null;
    items.push(classifyIssue(issue, { user, now, prs, detail }));
  }

  const sorted = sortItems(items);
  return {
    user,
    now,
    since,
    window,
    items: sorted,
    summary: summarize(sorted, window),
    next: nextDeadline(sorted, now),
    warnings,
    rate: github.rate,
  };
}

export { GitHubError };
