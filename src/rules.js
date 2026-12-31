// Find the deadlines that maintainers and their bots write into issue and
// pull request comments, and keep the exact sentence each one came from.
//
// Two kinds of rule matter to a contributor:
//   claim  - after an issue is assigned, a pull request must exist within N
//            ("You will have 6 days to complete it", "a draft PR is due within 24 hours")
//   update - an open claim or pull request needs a visible update every N
//            ("an update at least every 2 days", "inactive for 7 days will be unassigned")

import { DAY, HOUR } from "./time.js";

const WORD_NUMBERS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, twenty: 20, thirty: 30,
};
const NUM = `(\\d{1,3}|${Object.keys(WORD_NUMBERS).join("|")})`;
const UNIT = "(hours?|hrs?|h|days?|d|weeks?|wks?)";
const DURATION = new RegExp(`\\b${NUM}[\\s-]*${UNIT}\\b`, "i");

const UPDATE_HINT = /\b(update|updates|updated|progress|activity|active|inactive|inactivity|respond|response)\b/i;
const EVERY = /\bevery\b|\bat least once\b|\bno (?:activity|update|response|progress)\b|\binactiv/i;
const CLAIM_HINT = /\b(pr|prs|pull request|pull requests|draft|push|complete|completed|finish|submit|submitted|open|raise|create|start)\b/i;
const WITHIN = /\bwithin\b|\bto (?:complete|finish|submit|open|raise)\b|\bhave\b|\bis due\b|\bdue in\b/i;

function durationMs(text) {
  const match = text.match(DURATION);
  if (!match) return null;
  const raw = match[1].toLowerCase();
  const n = /^\d+$/.test(raw) ? Number(raw) : WORD_NUMBERS[raw];
  if (!n || n > 365) return null;
  const unit = match[2].toLowerCase();
  if (unit.startsWith("h")) return n * HOUR;
  if (unit.startsWith("w")) return n * 7 * DAY;
  return n * DAY;
}

/** Strip Markdown and HTML so sentences read the way they render. */
export function plainText(markdown) {
  return String(markdown || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/[ \t]+/g, " ");
}

function sentences(text) {
  return plainText(text)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);
}

// A sentence can carry two rules ("a draft PR is due within 24 hours, with an
// update at least every 2 days"), so rules are read clause by clause.
function clauses(sentence) {
  return sentence
    .split(/;|,|\s+(?:and|with|then|or|plus)\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

function classify(clause, sentence) {
  const ms = durationMs(clause);
  if (!ms) return null;
  if (UPDATE_HINT.test(clause) && EVERY.test(clause)) return { kind: "update", ms };
  if (/\binactiv\w*\s+for\b|\bno (?:activity|update|response|progress)\b.*\bfor\b/i.test(clause)) {
    return { kind: "update", ms };
  }
  const context = CLAIM_HINT.test(clause) ? clause : sentence;
  if (CLAIM_HINT.test(context) && WITHIN.test(clause) && !UPDATE_HINT.test(clause)) {
    return { kind: "claim", ms };
  }
  return null;
}

/**
 * Every deadline in a piece of text, each with the full sentence it came from.
 * Returns [{ kind: "claim" | "update", ms, quote }].
 */
export function extractRules(text) {
  const found = [];
  for (const sentence of sentences(text)) {
    for (const clause of clauses(sentence)) {
      const rule = classify(clause, sentence);
      if (rule && !found.some((f) => f.kind === rule.kind && f.ms === rule.ms && f.quote === sentence)) {
        found.push({ ...rule, quote: sentence });
      }
    }
  }
  return found;
}

const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

/** Whether a comment speaks for the project: a maintainer or one of its bots. */
export function speaksForProject(comment, user) {
  const who = comment.user || comment.actor || {};
  const login = String(who.login || "");
  if (login.toLowerCase() === String(user || "").toLowerCase()) return false;
  if (who.type === "Bot" || login.endsWith("[bot]")) return true;
  return TRUSTED.has(comment.author_association);
}

/**
 * Rules stated by the project in a thread's timeline. Each rule keeps who said
 * it, when, and a link, so the app can show it as proof.
 */
export function rulesFromTimeline(timeline, user, threadRef) {
  const rules = [];
  for (const entry of timeline || []) {
    const isComment = entry.event === "commented" || entry.event === "reviewed";
    if (!isComment || !entry.body || !speaksForProject(entry, user)) continue;
    for (const rule of extractRules(entry.body)) {
      rules.push({
        ...rule,
        author: (entry.user || entry.actor || {}).login || "unknown",
        at: entry.created_at || entry.submitted_at || null,
        url: entry.html_url || null,
        thread: threadRef,
      });
    }
  }
  return rules;
}

/** The strictest rule of a kind: the shortest time wins. */
export function strictest(rules, kind) {
  return rules
    .filter((r) => r.kind === kind)
    .reduce((best, r) => (!best || r.ms < best.ms ? r : best), null);
}
