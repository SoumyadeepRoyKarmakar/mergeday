#!/usr/bin/env node
// Holdfast in the terminal: node cli/holdfast.js <username> [options]

import fs from "node:fs";
import { collect } from "../src/collect.js";
import { GitHub, GitHubError } from "../src/github.js";
import { STATUS, STATUS_LABEL } from "../src/model.js";
import { toICS, toMarkdown } from "../src/export.js";
import { dayEnd, dayStart, shortDateTime, span } from "../src/time.js";

const HELP = `Usage: holdfast <github-username> [options]

Every pull request and claimed issue you have open, with the deadlines each
project set in its comments.

Options
  --from YYYY-MM-DD    first day merges count for an event
  --to YYYY-MM-DD      last day merges count
  --label NAME         the event's name (default "your event")
  --ignore OWNER/REPO  leave a repository out (repeat for more)
  --markdown           print a Markdown status instead of the list
  --json               print the full result as JSON
  --ics FILE           also write every deadline to a calendar file
  -h, --help           show this help

Set GITHUB_TOKEN (read-only, public repositories) to raise GitHub's limit
from 60 to 5,000 requests an hour.`;

function parse(argv) {
  const opts = { ignore: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--from") opts.from = next();
    else if (a === "--to") opts.to = next();
    else if (a === "--label") opts.label = next();
    else if (a === "--ignore") opts.ignore.push(next());
    else if (a === "--markdown") opts.markdown = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--ics") opts.ics = next();
    else if (a.startsWith("-")) throw new Error(`Unknown option ${a}`);
    else if (!opts.user) opts.user = a.replace(/^@/, "");
    else throw new Error(`Unexpected argument ${a}`);
  }
  return opts;
}

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const TONE = { overdue: "31;1", soon: "33;1", todo: "34;1", waiting: "36", done: "32", info: "90" };

async function main() {
  let opts;
  try { opts = parse(process.argv.slice(2)); } catch (e) { console.error(`error: ${e.message}\n\n${HELP}`); return 2; }
  if (opts.help || !opts.user) { console.log(HELP); return opts.help ? 0 : 2; }

  let window = null;
  if (opts.from || opts.to) {
    const start = dayStart(opts.from || "");
    const end = dayEnd(opts.to || "");
    if (!start || !end || end < start) { console.error("error: give --from and --to as YYYY-MM-DD, with --to on or after --from"); return 2; }
    window = { start, end, label: opts.label || "your event" };
  }

  const github = new GitHub({ token: process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "" });
  let report;
  try {
    report = await collect(github, {
      user: opts.user, window, ignore: opts.ignore,
      onProgress: ({ phase, done, total }) => {
        if (process.stderr.isTTY && phase === "threads") process.stderr.write(`\rReading threads ${done}/${total}…`);
      },
    });
    if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
  } catch (e) {
    if (process.stderr.isTTY) process.stderr.write("\r\x1b[K");
    if (e instanceof GitHubError) { console.error(`error: ${e.message}`); return 1; }
    throw e;
  }

  if (opts.ics) fs.writeFileSync(opts.ics, toICS(report));
  if (opts.json) { console.log(JSON.stringify(report, null, 2)); return 0; }
  if (opts.markdown) { process.stdout.write(toMarkdown(report)); return 0; }

  const s = report.summary;
  console.log(paint("1", `Holdfast for @${report.user}`) + paint("90", `  ${shortDateTime(report.now)}`));
  const facts = [`${s.yourMove} need your move`, `${s.open} open PRs`];
  if (window) facts.push(`${s.counted} merges count for ${window.label}`);
  console.log(facts.join(", "));
  if (report.next) {
    const left = report.next.due - Date.now();
    console.log(`\nNext: ${report.next.dueWhat} on ${report.next.id}, ${left <= 0 ? `${span(-left)} late` : `in ${span(left)}`} (${shortDateTime(report.next.due)})`);
  }
  for (const w of report.warnings) console.log(paint("33", `! ${w}`));
  for (const status of STATUS) {
    const items = report.items.filter((i) => i.status === status);
    if (!items.length) continue;
    console.log(`\n${paint(TONE[status], STATUS_LABEL[status])}`);
    for (const item of items) {
      const due = item.due && !["done", "info"].includes(status) ? paint("90", `  by ${shortDateTime(item.due)}`) : "";
      console.log(`  ${item.id}  ${item.headline}${due}`);
      const rule = item.rules[0];
      if (rule && ["overdue", "soon", "todo"].includes(status)) console.log(paint("90", `    "${rule.quote}" (${rule.author})`));
    }
  }
  if (opts.ics) console.log(`\nDeadlines written to ${opts.ics}`);
  return 0;
}

main().then((code) => process.exit(code), (e) => { console.error(e); process.exit(1); });
