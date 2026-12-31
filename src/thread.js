// What happened in a thread, as a short list of moments: your pushes and
// comments, and what the project's people answered.

import { plainText, speaksForProject } from "./rules.js";
import { toDate } from "./time.js";

const ASKS = /\?|\b(?:please|can you|could you|would you|needs? (?:a )?(?:rebase|changes?|tests?)|rebase|resolve (?:the )?conflicts?)\b/i;

const isBot = (who) => who.type === "Bot" || String(who.login || "").endsWith("[bot]");

/** A comment without the lines it quotes, as plain text. */
export function ownWords(body) {
  return plainText(String(body || "").replace(/^\s{0,3}>.*$/gm, "")).replace(/\s+/g, " ").trim();
}

/** Whether a comment asks the contributor for something. */
export function asksForSomething(body) {
  return ASKS.test(ownWords(body).replace(/https?:\/\/\S+/g, ""));
}

/**
 * Moments in a thread, oldest first:
 * { at: ISO string, kind, who, text, url, asks }.
 * kind: push, comment (yours); assigned; reply, approved, changes (the project's people).
 */
export function threadEvents(user, timeline) {
  const me = String(user).toLowerCase();
  const events = [];
  for (const e of timeline || []) {
    const who = e.user || e.actor || {};
    const login = String(who.login || "");
    const mine = login.toLowerCase() === me;
    const at = toDate(e.event === "committed" ? e.committer && e.committer.date : e.created_at || e.submitted_at);
    if (!at) continue;
    const add = (kind, extra = {}) => events.push({ at: at.toISOString(), kind, who: login, text: "", url: e.html_url || null, asks: false, ...extra });

    if (e.event === "committed" || (e.event === "head_ref_force_pushed" && mine)) add("push", { who: user });
    else if (e.event === "assigned" && String((e.assignee || {}).login || "").toLowerCase() === me) add("assigned", { who: user });
    else if (e.event === "commented" || e.event === "reviewed") {
      if (mine) add("comment");
      else if (!isBot(who) && speaksForProject(e, user)) {
        const state = e.event === "reviewed" ? String(e.state || "").toLowerCase() : "";
        const kind = state === "approved" ? "approved" : state === "changes_requested" ? "changes" : "reply";
        const text = ownWords(e.body);
        if (kind === "reply" && !text && e.event === "commented") continue;
        add(kind, { text: text.length > 280 ? `${text.slice(0, 279).trimEnd()}…` : text, asks: asksForSomething(e.body) });
      }
    }
  }
  return events.sort((a, b) => a.at.localeCompare(b.at));
}

const THEIRS = new Set(["reply", "approved", "changes"]);
const YOURS = new Set(["push", "comment"]);

/** What the project's people said after your last push or comment, newest first. */
export function unanswered(events) {
  const lastMine = events.filter((e) => YOURS.has(e.kind)).at(-1);
  return events.filter((e) => THEIRS.has(e.kind) && (!lastMine || e.at > lastMine.at)).reverse();
}

export function lastReply(events) {
  return events.filter((e) => THEIRS.has(e.kind)).at(-1) || null;
}
