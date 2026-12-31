import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { extractRules, rulesFromTimeline, speaksForProject, strictest } from "../src/rules.js";

const H = 3600_000;
const kinds = (text) => extractRules(text).map((r) => [r.kind, r.ms / H]);

test("reads claim and update rules the way maintainers and bots write them", () => {
  assert.deepEqual(kinds("You will have 6 days to complete it! 🚀"), [["claim", 144]]);
  assert.deepEqual(kinds("⏳ Try to open a PR within 6 days."), [["claim", 144]]);
  assert.deepEqual(kinds("Please submit your PR within two weeks of being assigned."), [["claim", 336]]);
  assert.deepEqual(kinds("Issues inactive for seven days will be unassigned."), [["update", 168]]);
  assert.deepEqual(kinds("Post an update at least once every 3 days."), [["update", 72]]);
});

test("finds two rules in one sentence and keeps the whole sentence as the quote", () => {
  const rules = extractRules("A draft PR is due within 24 hours, with an update at least every 2 days, or the issue opens again.");
  assert.deepEqual(rules.map((r) => [r.kind, r.ms / H]), [["claim", 24], ["update", 48]]);
  assert.equal(rules[0].quote, "A draft PR is due within 24 hours, with an update at least every 2 days, or the issue opens again.");
});

test("ignores numbers that are not deadlines", () => {
  for (const text of [
    "The limit for active assigned issues per person has been increased to 10 (previously 5).",
    "Thanks! I'll review in 2 days.",
    "Hacktoberfest runs for 31 days.",
    "If you need extra time, just drop a quick progress update here and you can keep going.",
    "Fixed in 3 commits over 2 days.",
  ]) {
    assert.deepEqual(extractRules(text), [], text);
  }
});

test("reads text the way it renders, without Markdown or HTML", () => {
  const rules = extractRules("**Heads up:** <b>open a PR</b> within `5` days.\n\n> quoted: update every 9 days");
  assert.deepEqual(rules.map((r) => [r.kind, r.ms / H]), [["claim", 120], ["update", 216]]);
  assert.equal(rules[0].quote, "Heads up: open a PR within 5 days.");
});

test("only maintainers and bots set rules, never the contributor", () => {
  assert.equal(speaksForProject({ user: { login: "github-actions[bot]", type: "Bot" } }, "me"), true);
  assert.equal(speaksForProject({ user: { login: "owner" }, author_association: "OWNER" }, "me"), true);
  assert.equal(speaksForProject({ user: { login: "helper" }, author_association: "CONTRIBUTOR" }, "me"), false);
  assert.equal(speaksForProject({ user: { login: "Me" }, author_association: "OWNER" }, "me"), false);
});

test("reads the rules from a real maintainer thread with author, date and link", () => {
  const timeline = JSON.parse(fs.readFileSync(new URL("./fixtures/murmury-224.json", import.meta.url)));
  const rules = rulesFromTimeline(timeline, "SoumyadeepRoyKarmakar", "GianlucaBave/murmury#224");
  assert.ok(rules.length >= 4);
  assert.ok(rules.every((r) => r.author === "GianlucaBave"));
  assert.ok(rules.every((r) => r.url && r.url.includes("issuecomment")));
  assert.equal(strictest(rules, "claim").ms, 24 * H);
  assert.equal(strictest(rules, "update").ms, 48 * H);
  // The contributor's own plan repeats the rule; it must not count as a source.
  assert.ok(!rules.some((r) => r.author === "SoumyadeepRoyKarmakar"));
});

test("keeps issue references in quotes and drops heading marks", () => {
  const [rule] = extractRules("## Timing\nThe first push on #233 is due within 24 hours.");
  assert.equal(rule.quote, "The first push on #233 is due within 24 hours.");
});
