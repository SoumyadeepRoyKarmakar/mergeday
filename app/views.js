// HTML for each part of the page. Nothing here reads or changes state.

import { STATUS_LABEL } from "../src/model.js";
import { DRAFT_LABEL, action, draftKinds, isSnoozed, shortRef } from "../src/desk.js";
import { DAY, dayStart, isoDay, shortDate, shortDateTime, span } from "../src/time.js";
import { ago, bullet, esc, face, line } from "./ui.js";
import { countdownHTML } from "./week.js";

const STATE_LABEL = { draft: "Draft", open: "Open", merged: "Merged", closed: "Closed", claimed: "Assigned" };
const ext = `target="_blank" rel="noopener"`;
const leftText = (due) => { const left = due - Date.now(); return left <= 0 ? `${span(-left)} late` : span(left); };

/* ---------- List ---------- */

export function groupsOf(items, marks, filter, now) {
  const shown = filter ? items.filter((i) => i.repo === filter) : items;
  const away = (i) => isSnoozed(i, marks[i.id], now);
  const groups = ["overdue", "soon", "todo", "waiting"].map((status) => ({
    key: status, label: STATUS_LABEL[status], items: shown.filter((i) => i.status === status && !away(i)),
  }));
  groups.push({ key: "snoozed", label: "Snoozed", items: shown.filter((i) => ["todo", "waiting"].includes(i.status) && away(i)) });
  groups.push({ key: "covered", label: "Claims with a pull request", items: shown.filter((i) => i.kind === "issue" && i.status === "done") });
  return groups.filter((g) => g.items.length);
}

/** A sun that sinks towards the horizon as the time a project gave runs out. */
export function dip(item) {
  const left = item.due - Date.now();
  const rule = ruleFor(item);
  const share = Math.sqrt(Math.min(1, Math.max(0, left / Math.max(rule ? rule.ms : 7 * DAY, 1))));
  return `<svg class="dip" viewBox="0 0 26 17" aria-hidden="true"><svg width="26" height="15"><circle cx="13" cy="${(21.5 - share * 13.5).toFixed(1)}" r="6"/></svg><path d="M1 15.5h24"/></svg>`;
}

function rowHTML(item, mark, group, selected) {
  const due = item.due && item.status !== "done"
    ? `<span class="row-due" data-due="${+item.due}"><b>${esc(leftText(item.due))}</b><span>${esc(shortDateTime(item.due))}</span>${dip(item)}</span>` : "";
  const what = group === "snoozed" ? `Back ${shortDateTime(mark.until)}` : action(item);
  return `<li><button class="row s-${item.status}" type="button" data-select="${esc(item.id)}" data-status="${item.status}"${selected ? ` aria-current="true"` : ""}>
    ${bullet(item.repo)}
    <span class="row-text"><span class="row-title">${esc(item.title)}</span>
      <span class="row-sub"><span class="row-ref">${esc(shortRef(item))}</span> <span class="row-what">${esc(what)}</span></span>
      ${mark && mark.note ? `<span class="row-note">${esc(mark.note.split("\n")[0])}</span>` : ""}</span>
    ${due}</button></li>`;
}

const onlyHTML = (filter) => (filter ? `<p class="only">${bullet(filter)}<span>Only <b>${esc(filter.split("/")[1])}</b></span><button class="link" type="button" data-filter="*">Show all projects</button></p>` : "");

/** Projects in the side menu, each with what it wants from you next. */
export function projectsHTML(rows, filter) {
  if (!rows.length) return "";
  return `<h2>Projects</h2><ul>${rows.map(({ repo, open, merged, next }) => {
    const on = filter === repo;
    const more = open > 1 ? `, ${open} open` : "";
    const left = next && next.due ? next.due - Date.now() : null;
    const tone = left === null ? "" : left <= 0 ? "overdue" : left <= DAY ? "soon" : "";
    const says = merged ? `${merged.n} merged, last ${shortDate(merged.last)}`
      : left !== null ? `<b class="${tone}">${esc(left <= 0 ? leftText(next.due) : `${leftText(next.due)} left`)}</b>${more}`
        : next ? `${next.status === "waiting" ? "Waiting on them" : "Your move"}${more}` : open ? "Snoozed" : "Nothing here";
    return `<li><button type="button" data-filter="${esc(repo)}" aria-pressed="${on}" title="${esc(repo)}">${bullet(repo)}<span class="project"><strong>${esc(repo.split("/")[1])}</strong><span>${says}</span></span>${on ? `<svg class="clear" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>` : left !== null && !merged ? dip(next) : ""}</button></li>`;
  }).join("")}</ul>`;
}

export function listHTML(groups, { marks, selected, filter, repos, closed, user }) {
  const filters = (repos.length > 1 ? `<div class="filters" role="group" aria-label="Show one project">
    ${repos.map((r) => `<button type="button" data-filter="${esc(r)}" aria-pressed="${filter === r}" title="${esc(r)}">${bullet(r)}<span>${esc(r.split("/")[1])}</span></button>`).join("")}</div>` : "") + onlyHTML(filter);
  if (!groups.length) {
    return `${filters}<div class="empty"><h2>${filter ? "Nothing open here" : "Nothing open yet"}</h2>
      <p>${filter ? "This project has no open work of yours." : `When a project assigns @${esc(user)} an issue, or you open a pull request, it shows up here with its deadline.`}</p></div>`;
  }
  return filters + groups.map((g) => {
    const open = !closed.has(g.key);
    return `<section class="group g-${g.key}">
      <h2><button type="button" data-group="${g.key}" aria-expanded="${open}">${esc(g.label)} <span>${g.items.length}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button></h2>
      <ul${open ? "" : " hidden"}>${g.items.map((i) => rowHTML(i, marks[i.id], g.key, i.id === selected)).join("")}</ul></section>`;
  }).join("");
}

export const listSkeleton = () => `<div class="rows-skeleton" aria-hidden="true">${"<div><i></i><span><i></i><i></i></span></div>".repeat(5)}</div>`;

/* ---------- Panel ---------- */

export function ruleFor(item) {
  const kind = /pull request/i.test(item.dueWhat || "") ? "claim" : "update";
  const matching = item.rules.filter((r) => r.kind === kind);
  // The strictest rule decides the date; among equals, quote the newest statement of it.
  const newer = (a, b) => (b.at ? +new Date(b.at) : 0) > (a.at ? +new Date(a.at) : 0);
  return (matching.length ? matching : item.rules)
    .reduce((best, r) => (!best || r.ms < best.ms || (r.ms === best.ms && newer(best, r)) ? r : best), null);
}

const HAPPENED = {
  push: () => "You pushed", comment: () => "You commented", assigned: () => "Assigned to you",
  reply: (e) => `<b>${esc(e.who)}</b> replied`, approved: (e) => `<b>${esc(e.who)}</b> approved`, changes: (e) => `<b>${esc(e.who)}</b> asked for changes`,
};
const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const MINE = {
  push: icon('<path d="M12 19V6M6.5 11.5 12 6l5.5 5.5"/>'),
  comment: icon('<path d="M5 6h14v10h-8l-4 3.5V16H5z"/>'),
  assigned: icon('<circle cx="12" cy="9" r="3.4"/><path d="M5.5 19c1-3.4 3.5-5 6.5-5s5.5 1.6 6.5 5"/>'),
};

/** What happened, newest first, with the project's last words where they were said. */
export function historyHTML(item, rule) {
  // A run of the same thing on one day reads as one line.
  const runs = [];
  for (const e of [...item.events].reverse()) {
    const last = runs.at(-1);
    if (last && last.kind === e.kind && last.who === e.who && shortDate(last.at) === shortDate(e.at)) last.n++;
    else runs.push({ ...e, n: 1 });
  }
  if (!runs.length) return "";
  const reply = item.reply;
  // The comment that set the deadline is already quoted above.
  const said = (e) => (reply && reply.text && e.at === reply.at && e.who === reply.who && !(rule && rule.url && rule.url === reply.url)
    ? `<blockquote>${esc(reply.text)}</blockquote>` : "");
  return `<section><h3>So far</h3><ol class="history">${runs.slice(0, 7).map((e) => {
    const link = e.url ? `<a href="${esc(e.url)}" ${ext} title="See it on GitHub">` : "";
    return `<li class="h-${e.kind}">${MINE[e.kind] ? `<span class="face is-mine">${MINE[e.kind]}</span>` : face(e.who)}<div><p>${HAPPENED[e.kind](e)}${e.n > 1 ? ` ${e.n} times` : ""}</p>${said(e)}</div>${link}<time datetime="${esc(e.at)}">${esc(shortDate(e.at))}</time>${link ? "</a>" : ""}</li>`;
  }).join("")}</ol>${runs.length > 7 ? `<p class="hint">${runs.length - 7} earlier on GitHub.</p>` : ""}</section>`;
}

/** The time left as a piece of sky: the sun goes down as the deadline comes. */
function dueHTML(item, rule) {
  const left = item.due - Date.now();
  const share = Math.sqrt(Math.min(1, Math.max(0, left / Math.max(rule ? rule.ms : 7 * DAY, 1))));
  const tone = left <= 0 ? "overdue" : left <= DAY ? "soon" : "later";
  return `<div class="due-sky" data-tone="${tone}">
      <svg viewBox="0 0 520 170" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
        ${left <= 0 ? '<g class="ds-stars"><circle cx="330" cy="34" r="1.6"/><circle cx="392" cy="62" r="1.2"/><circle cx="470" cy="26" r="1.7"/><circle cx="428" cy="88" r="1.1"/><circle cx="498" cy="74" r="1.3"/><circle cx="360" cy="96" r="1.2"/></g>' : ""}
        <circle class="ds-sun" cx="432" cy="${(174 - share * 116).toFixed(0)}" r="27"/>
        <path class="ds-far" d="M0 142C120 118 240 146 340 132S470 112 520 124V170H0Z"/><path class="ds-near" d="M0 158C150 144 300 164 520 146V170H0Z"/></svg>
      <p class="due-what">${esc(left <= 0 ? `${item.dueWhat}. It's late` : item.dueWhat)}</p>
      <p class="count" id="count" data-due="${+item.due}">${countdownHTML(left)}</p>
      <p class="due-line">${left <= 0 ? "Was due" : "By"} ${esc(shortDateTime(item.due))}, your time</p></div>`;
}

export function panelHTML(item, mark, { composing, draft, snoozed, morning, at = 0, of = 0 }) {
  const live = ["overdue", "soon", "todo", "waiting"].includes(item.status);
  const rule = ruleFor(item);
  const timed = item.due && live;
  const source = rule ? `<figure class="quote"><blockquote>${esc(rule.quote)}</blockquote>
      <figcaption>${esc(rule.author)}, ${esc(rule.at ? shortDate(rule.at) : "in this thread")}${rule.url ? `<a href="${esc(rule.url)}" ${ext}>See the comment</a>` : ""}</figcaption></figure>`
    : live ? `<p class="none">${item.dueWhat === "Mark ready for review" ? "This date comes from your event window, not from a comment." : `No one has stated a deadline in this thread${item.kind === "pr" ? " or the issue it closes" : ""}.`}</p>` : "";
  const notes = item.notes.filter((n) => !/^Next update due|stated a deadline|^Waiting for review\.$/.test(n));
  const kinds = draftKinds(item);
  const composer = live ? `<div class="composer" id="composer"${composing ? "" : " hidden"}>
      <div class="kinds" role="group" aria-label="Kind of comment">${kinds.map((k) => `<button type="button" data-kind="${k}" aria-pressed="${k === composing}">${DRAFT_LABEL[k]}</button>`).join("")}</div>
      <label class="sr" for="draft">Comment to post on GitHub</label>
      <textarea id="draft" rows="7">${esc(draft)}</textarea>
      <div class="composer-foot"><button class="go" type="button" data-post>Copy and open the thread</button>
      <p class="hint">You paste and post it yourself.</p></div></div>` : "";
  const snooze = !live || ["overdue", "soon"].includes(item.status) ? ""
    : snoozed ? `<button class="plain" type="button" data-wake>Bring back now</button>`
      : `<details class="menu"><summary class="plain">Snooze</summary><div>
          <button type="button" data-snooze="1">Until tomorrow, ${esc(morning)}</button><button type="button" data-snooze="3">For three days</button><button type="button" data-snooze="7">For a week</button></div></details>`;
  const say = item.ask || (timed ? "" : action(item));
  return `<div class="panel-in">
    <header>${bullet(item.repo)}
      <p class="panel-ref"><b>${esc(item.repo.split("/")[1])}</b><span>#${item.number} by ${esc(item.repo.split("/")[0])}</span></p>
      ${of > 1 ? `<span class="stepper"><button class="tool" type="button" data-step="-1" aria-label="Previous thread" title="Previous (K)"${at ? "" : " disabled"}>${icon('<path d="m6 15 6-6 6 6"/>')}</button><button class="tool" type="button" data-step="1" aria-label="Next thread" title="Next (J)"${at < of - 1 ? "" : " disabled"}>${icon('<path d="m6 9 6 6 6-6"/>')}</button></span>` : ""}
      <button class="tool panel-close" type="button" data-close-panel aria-label="Close">${icon('<path d="M6 6l12 12M18 6 6 18"/>')}</button></header>
    <h2 class="panel-title"><a href="${esc(item.url)}" ${ext}>${esc(item.title)}</a></h2>
    <p class="panel-what"><span class="state is-${esc(item.state)}">${STATE_LABEL[item.state] || esc(item.state)}</span>${say ? `<span>${esc(say)}</span>` : ""}</p>
    ${timed ? `<div class="due-card">${dueHTML(item, rule)}${source}</div>` : source}
    <div class="panel-actions">
      ${live ? `<button class="go" type="button" data-compose aria-expanded="${!!composing}" aria-controls="composer">${composing ? "Close the draft" : "Write an update"}</button>` : ""}
      <a class="plain" href="${esc(item.url)}" ${ext}>Open on GitHub</a>${snooze}
    </div>
    ${composer}
    ${notes.length ? `<section><h3>Worth knowing</h3><ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></section>` : ""}
    ${historyHTML(item, rule)}
    <section><label class="note-label" for="note">Note to self</label>
    <textarea id="note" rows="2" placeholder="Next step, a file to look at, a question to ask">${esc((mark && mark.note) || "")}</textarea></section>
    <div class="panel-foot">${timed ? `<button class="link" type="button" data-ics="${esc(item.id)}">Add to calendar</button>` : ""}
      <button class="link" type="button" data-copy-url="${esc(item.url)}">Copy link</button>
      <button class="link" type="button" data-ignore-repo="${esc(item.repo)}">Leave this project out</button></div></div>`;
}

/* ---------- Merged ---------- */

function windowHTML(r) {
  const w = r.window;
  if (!w) return "";
  const total = w.end - w.start;
  const now = Date.now();
  const at = (d) => Math.min(100, Math.max(0, ((d - w.start) / total) * 100));
  const status = now < w.start ? `starts ${shortDate(w.start)}, in ${span(w.start - now)}`
    : now > w.end ? `ended ${shortDate(w.end)}` : `day ${Math.floor((now - w.start) / DAY) + 1} of ${Math.round(total / DAY)}`;
  const merged = r.items.filter((i) => i.state === "merged");
  const inside = merged.filter((i) => i.counts);
  const outside = merged.length - inside.length;
  return `<section class="window"><h2>${esc(w.label)}, ${esc(status)}</h2>
    <p>${w.goal ? `${inside.length} of ${w.goal} merges${inside.length >= w.goal ? ", goal reached" : ""}` : `${inside.length} merge${inside.length === 1 ? " counts" : "s count"}`}${outside ? `, ${outside} landed outside the dates` : ""}.</p>
    <div class="track"><span class="track-done" data-w="${at(now)}"></span>
      ${inside.map((i) => `<span class="track-dot ${line(i.repo)}" data-x="${at(i.mergedAt)}" title="${esc(`${shortRef(i)}, merged ${shortDate(i.mergedAt)}`)}"></span>`).join("")}</div>
    <div class="track-ends"><span>${esc(shortDate(w.start))}</span><span>${esc(shortDate(w.end))}</span></div></section>`;
}

/** A row for each month and a cell for each day. A day with a merge has a sun. */
export function calendarHTML(merged, since, w = null, months = 6) {
  const now = new Date();
  const first = since ? new Date(since) : new Date(Math.min(now, ...merged.map((i) => +i.mergedAt)));
  const on = new Map();
  for (const i of merged) { const k = isoDay(i.mergedAt); on.set(k, [...(on.get(k) || []), i]); }
  const rows = [];
  for (let m = new Date(now.getFullYear(), now.getMonth(), 1); m >= new Date(first.getFullYear(), first.getMonth(), 1) && rows.length < months; m = new Date(m.getFullYear(), m.getMonth() - 1, 1)) {
    const cells = Array.from({ length: new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate() }, (_, d) => {
      const day = new Date(m.getFullYear(), m.getMonth(), d + 1);
      const here = on.get(isoDay(day)) || [];
      const inside = w && day >= dayStart(isoDay(w.start)) && day <= w.end;
      const cls = [here.length ? "sun" : day > now ? "ahead" : "", inside ? "inside" : "", day.toDateString() === now.toDateString() ? "now" : ""].filter(Boolean).join(" ");
      return `<i${cls ? ` class="${cls}"` : ""}${here.length ? ` title="${esc(here.map((i) => `${shortRef(i)}, ${shortDate(i.mergedAt)}`).join("\n"))}"` : ""}>${here.length > 1 ? here.length : ""}</i>`;
    }).join("");
    rows.push(`<div><span>${esc(m.toLocaleDateString("en", { month: "short" }))}</span>${cells}</div>`);
  }
  return `<div class="cal" aria-hidden="true">${rows.join("")}<div class="cal-days"><span></span>${Array.from({ length: 31 }, (_, d) => `<i>${d === 0 || (d + 1) % 5 === 0 ? d + 1 : ""}</i>`).join("")}</div></div>`;
}

export function mergedHTML(r, filter = null) {
  const mine = filter ? r.items.filter((i) => i.repo === filter) : r.items;
  const open = filter ? mine.filter((i) => ["overdue", "soon", "todo", "waiting"].includes(i.status)).length : 0;
  const all = r.items.filter((i) => i.state === "merged");
  const merged = mine.filter((i) => i.state === "merged").sort((a, b) => b.mergedAt - a.mergedAt);
  const closed = mine.filter((i) => i.state === "closed");
  const since = r.since ? ` since ${shortDate(r.since)}` : "";
  const months = new Map();
  for (const i of merged) {
    const key = i.mergedAt.toLocaleDateString("en", { month: "long", year: "numeric" });
    months.set(key, [...(months.get(key) || []), i]);
  }
  const took = (i) => { const ms = i.mergedAt - i.createdAt; return i.createdAt && ms > 0 ? `took ${span(ms)}` : ""; };
  const share = new Map();
  for (const i of all) share.set(i.repo, (share.get(i.repo) || 0) + 1);
  const mix = [...share].sort((a, b) => b[1] - a[1]);
  return `<div class="merged-head"><h1>${merged.length ? `<span class="tally">${merged.length}</span> merged${filter ? ` in ${esc(filter.split("/")[1])}` : ""}${esc(since)}` : `Nothing merged${filter ? ` in ${esc(filter.split("/")[1])}` : ""}${esc(since)} yet`}</h1>
      ${merged.length ? `<button class="go" type="button" data-copy-merged>Copy as Markdown</button>` : ""}</div>
    <div class="merged-body">${mix.length > 1 ? `<div class="mix" role="group" aria-label="Show one project">${mix.map(([repo, n]) => `<button type="button" data-filter="${esc(repo)}" aria-pressed="${filter === repo}">${bullet(repo)}<span>${esc(repo.split("/")[1])}</span><b>${n}</b></button>`).join("")}</div>` : ""}
      ${onlyHTML(filter)}${calendarHTML(merged, r.since, r.window)}
    ${filter ? "" : windowHTML(r)}
    ${merged.length ? `<div class="months">${[...months].map(([month, items]) => `<section><h2>${esc(month)}</h2><ul>${items.map((i) => `
      <li><a href="${esc(i.url)}" ${ext}>${bullet(i.repo)}<span class="merge-title">${esc(i.title)}</span>
        <span class="merge-sub"><span>${esc(i.repo)} #${i.number}</span>${i.counts === false ? `<span>doesn't count for ${esc(r.window.label)}</span>` : ""}</span>
        <span class="merge-when">${esc(shortDate(i.mergedAt))}<span>${esc(took(i))}</span></span></a></li>`).join("")}</ul></section>`).join("")}</div>`
      : `<p class="none">${open ? `You have ${open} open ${open === 1 ? "thread" : "threads"} in this project. <button class="link" type="button" data-view="today">See ${open === 1 ? "it" : "them"} in Today</button>` : "Merged pull requests show up here, each as a sun on its day."}</p>`}
    ${closed.length ? `<section class="closed-list"><h2>Closed without merging</h2><ul>${closed.map((i) => `<li><a href="${esc(i.url)}" ${ext}>${esc(i.title)}</a> <span>${esc(shortRef(i))}</span></li>`).join("")}</ul></section>` : ""}</div>`;
}

/* ---------- Changes and warnings ---------- */

export function changesHTML(changes, before) {
  return `<p><strong>Since ${esc(ago(before.at))}<i>:</i></strong> ${changes.slice(0, 6).map((c) => `<span><button class="link" type="button" data-change="${esc(c.id)}">${esc(c.text)}</button></span>`).join(" ")}${changes.length > 6 ? ` <span>${changes.length - 6} more</span>` : ""}</p>
    <button class="plain" type="button" data-seen>Got it</button>`;
}
export const warningsHTML = (warnings) => warnings.slice(0, 3).map((w) =>
  `<p>${esc(w)}${/token/.test(w) ? ` <button class="link" type="button" data-open-settings>Add a token</button>` : ""}</p>`).join("");
