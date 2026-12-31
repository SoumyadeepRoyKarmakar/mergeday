// HTML for each part of the page. Nothing here reads or changes state.

import { STATUS_LABEL } from "../src/model.js";
import { DRAFT_LABEL, action, draftKinds, isSnoozed, shortRef } from "../src/desk.js";
import { DAY, shortDate, shortDateTime, span } from "../src/time.js";
import { ago, bullet, esc, line } from "./ui.js";
import { countdownHTML } from "./lines.js";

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

function rowHTML(item, mark, group, selected) {
  const due = item.due && item.status !== "done"
    ? `<span class="row-due" data-due="${+item.due}"><b>${esc(leftText(item.due))}</b><span>${esc(shortDateTime(item.due))}</span></span>` : "";
  const what = group === "snoozed" ? `Back ${shortDateTime(mark.until)}` : action(item);
  return `<li><button class="row s-${item.status}" type="button" data-select="${esc(item.id)}" data-status="${item.status}"${selected ? ` aria-current="true"` : ""}>
    ${bullet(item.repo)}
    <span class="row-text"><span class="row-title">${esc(item.title)}</span>
      <span class="row-sub"><span class="row-ref">${esc(shortRef(item))}</span> <span class="row-what">${esc(what)}</span></span>
      ${mark && mark.note ? `<span class="row-note">${esc(mark.note.split("\n")[0])}</span>` : ""}</span>
    ${due}</button></li>`;
}

export function listHTML(groups, { marks, selected, filter, repos, closed, user }) {
  const filters = repos.length > 1 ? `<div class="filters" role="group" aria-label="Show one project">
    ${repos.map((r) => `<button type="button" data-filter="${esc(r)}" aria-pressed="${filter === r}" title="${esc(r)}">${bullet(r)}<span>${esc(r.split("/")[1])}</span></button>`).join("")}</div>` : "";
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

function quote(text, who, when, url) {
  return `<figure class="quote"><blockquote>${esc(text)}</blockquote>
    <figcaption>${esc(who)}, ${esc(when)}${url ? `. <a href="${esc(url)}" ${ext}>See the comment</a>` : ""}</figcaption></figure>`;
}

const HAPPENED = {
  push: () => "You pushed", comment: () => "You commented", assigned: () => "Assigned to you",
  reply: (e) => `${e.who} replied`, approved: (e) => `${e.who} approved`, changes: (e) => `${e.who} asked for changes`,
};

export function historyHTML(events) {
  // A run of the same thing on one day reads as one line.
  const runs = [];
  for (const e of [...events].reverse()) {
    const last = runs.at(-1);
    if (last && last.kind === e.kind && last.who === e.who && shortDate(last.at) === shortDate(e.at)) last.n++;
    else runs.push({ ...e, n: 1 });
  }
  if (!runs.length) return "";
  return `<h3>So far</h3><ol class="history">${runs.slice(0, 7).map((e) =>
    `<li class="h-${e.kind}"><span>${esc(HAPPENED[e.kind](e))}${e.n > 1 ? ` ${e.n} times` : ""}</span><time datetime="${esc(e.at)}">${esc(shortDate(e.at))}</time></li>`).join("")}</ol>`;
}

export function panelHTML(item, mark, { composing, draft, snoozed }) {
  const live = ["overdue", "soon", "todo", "waiting"].includes(item.status);
  const rule = ruleFor(item);
  const left = item.due ? item.due - Date.now() : null;
  const tone = left === null ? "" : left <= 0 ? "overdue" : left <= DAY ? "soon" : "";
  const what = action(item);
  const due = item.due && live ? `<div class="due-block">
      <p class="count" id="count" data-due="${+item.due}" data-tone="${tone}">${countdownHTML(left)}</p>
      <p class="due-line">${left <= 0 ? "Late. It was due" : `${esc(item.dueWhat)} by`} ${esc(shortDateTime(item.due))}, your time.</p></div>` : "";
  const source = rule ? quote(rule.quote, rule.author, rule.at ? shortDate(rule.at) : "in this thread", rule.url)
    : live ? `<p class="none">${item.dueWhat === "Mark ready for review" ? "This date comes from your event window, not from a comment." : `No one has stated a deadline in this thread${item.kind === "pr" ? " or the issue it closes" : ""}.`}</p>` : "";
  const reply = item.reply && item.reply.text ? `<h3>${esc({ approved: "Approved", changes: "Changes requested", reply: "Last word from the project" }[item.reply.kind])}</h3>
    ${quote(item.reply.text, item.reply.who, shortDate(item.reply.at), item.reply.url)}` : "";
  const notes = item.notes.filter((n) => !/^Next update due|stated a deadline|^Waiting for review\.$/.test(n));
  const kinds = draftKinds(item);
  const composer = live ? `<div class="composer" id="composer"${composing ? "" : " hidden"}>
      <div class="kinds" role="group" aria-label="Kind of comment">${kinds.map((k) => `<button type="button" data-kind="${k}" aria-pressed="${k === composing}">${DRAFT_LABEL[k]}</button>`).join("")}</div>
      <label class="sr" for="draft">Comment to post on GitHub</label>
      <textarea id="draft" rows="7">${esc(draft)}</textarea>
      <button class="go" type="button" data-post>Copy and open the thread</button>
      <p class="hint">You paste and post it yourself. Mergeday can't write to GitHub.</p></div>` : "";
  const snooze = !live || ["overdue", "soon"].includes(item.status) ? ""
    : snoozed ? `<button class="plain" type="button" data-wake>Bring back now</button>`
      : `<details class="menu"><summary class="plain">Snooze</summary><div>
          <button type="button" data-snooze="1">Until tomorrow, 09:00</button><button type="button" data-snooze="3">For three days</button><button type="button" data-snooze="7">For a week</button></div></details>`;
  return `
    <header><span class="panel-ref">${bullet(item.repo)}<span>${esc(item.repo)} #${item.number}</span></span>
      <span class="state">${STATE_LABEL[item.state] || esc(item.state)}</span>
      <button class="tool panel-close" type="button" data-close-panel aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>
    <h2 class="panel-title"><a href="${esc(item.url)}" ${ext}>${esc(item.title)}</a></h2>
    ${due && !item.ask ? "" : `<p class="panel-what">${esc(item.ask || what)}.</p>`}
    ${due}${source}
    <div class="panel-actions">
      ${live ? `<button class="go" type="button" data-compose aria-expanded="${!!composing}" aria-controls="composer">Write an update</button>` : ""}
      <a class="plain" href="${esc(item.url)}" ${ext}>Open on GitHub</a>${snooze}
    </div>
    ${composer}${reply}
    ${notes.length ? `<h3>Worth knowing</h3><ul class="notes">${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    <label class="note-label" for="note">Note to self</label>
    <textarea id="note" rows="2" placeholder="Next step, a file to look at, a question to ask">${esc((mark && mark.note) || "")}</textarea>
    ${historyHTML(item.events)}
    <div class="panel-foot">${item.due && live ? `<button class="link" type="button" data-ics="${esc(item.id)}">Add to calendar</button>` : ""}
      <button class="link" type="button" data-ignore-repo="${esc(item.repo)}">Leave this project out</button></div>`;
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
    <p>${inside.length} merge${inside.length === 1 ? " counts" : "s count"}${outside ? `, ${outside} landed outside the dates` : ""}.</p>
    <div class="track"><span class="track-done" data-w="${at(now)}"></span>
      ${inside.map((i) => `<span class="track-dot ${line(i.repo)}" data-x="${at(i.mergedAt)}" title="${esc(`${shortRef(i)}, merged ${shortDate(i.mergedAt)}`)}"></span>`).join("")}</div>
    <div class="track-ends"><span>${esc(shortDate(w.start))}</span><span>${esc(shortDate(w.end))}</span></div></section>`;
}

export function mergedHTML(r) {
  const merged = r.items.filter((i) => i.state === "merged").sort((a, b) => b.mergedAt - a.mergedAt);
  const closed = r.items.filter((i) => i.state === "closed");
  const since = r.since ? ` since ${shortDate(r.since)}` : "";
  const months = new Map();
  for (const i of merged) {
    const key = i.mergedAt.toLocaleDateString("en", { month: "long", year: "numeric" });
    months.set(key, [...(months.get(key) || []), i]);
  }
  const took = (i) => { const ms = i.mergedAt - i.createdAt; return i.createdAt && ms > 0 ? `took ${span(ms)}` : ""; };
  return `<div class="merged-head"><h1>${merged.length ? `${merged.length} merged${esc(since)}.` : `Nothing merged${esc(since)} yet.`}</h1>
      ${merged.length ? `<button class="plain" type="button" data-copy-merged>Copy as Markdown</button>` : ""}</div>
    ${windowHTML(r)}
    ${merged.length ? `<div class="trunk-list">${[...months].map(([month, items]) => `<section><h2>${esc(month)}</h2><ul>${items.map((i) => `
      <li class="${line(i.repo)}"><a href="${esc(i.url)}" ${ext}><span class="merge-title">${esc(i.title)}</span>
        <span class="merge-sub"><span>${esc(i.repo)} #${i.number}</span>${i.counts === false ? `<span>doesn't count for ${esc(r.window.label)}</span>` : ""}</span>
        <span class="merge-when">${esc(shortDate(i.mergedAt))}<span>${esc(took(i))}</span></span></a></li>`).join("")}</ul></section>`).join("")}</div>`
      : `<p class="none">Merged pull requests join the line here, grouped by month.</p>`}
    ${closed.length ? `<section class="closed-list"><h2>Closed without merging</h2><ul>${closed.map((i) => `<li><a href="${esc(i.url)}" ${ext}>${esc(i.title)}</a> <span>${esc(shortRef(i))}</span></li>`).join("")}</ul></section>` : ""}`;
}

/* ---------- Changes and warnings ---------- */

export function changesHTML(changes, before) {
  return `<p><strong>Since ${esc(ago(before.at))}:</strong> ${changes.slice(0, 6).map((c) => `<span><button class="link" type="button" data-change="${esc(c.id)}">${esc(c.text)}</button></span>`).join(" ")}${changes.length > 6 ? ` <span>${changes.length - 6} more</span>` : ""}</p>
    <button class="plain" type="button" data-seen>Got it</button>`;
}
export const warningsHTML = (warnings) => warnings.slice(0, 3).map((w) =>
  `<p>${esc(w)}${/token/.test(w) ? ` <button class="link" type="button" data-open-settings>Add a token</button>` : ""}</p>`).join("");
