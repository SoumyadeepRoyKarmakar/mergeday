// Share the list: a calendar file of deadlines and a Markdown status.

import { STATUS, STATUS_LABEL } from "./model.js";
import { shortDate, shortDateTime } from "./time.js";

function icsDate(d) {
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function icsText(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
}

/** Fold lines longer than 75 octets, as the calendar format requires. */
function fold(line) {
  const out = [];
  let rest = line;
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 73;
    while (new TextEncoder().encode(rest.slice(0, cut)).length > 73) cut--;
    out.push(rest.slice(0, cut));
    rest = " " + rest.slice(cut);
  }
  out.push(rest);
  return out.join("\r\n");
}

/** An .ics calendar with one event per deadline and a reminder before each. */
export function toICS(report, { remindHours = 6 } = {}) {
  const stamp = icsDate(new Date(report.now));
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Mergeday//Contribution deadlines//EN",
    "CALSCALE:GREGORIAN",
    "X-WR-CALNAME:Mergeday deadlines",
  ];
  for (const item of report.items.filter((i) => i.due && ["overdue", "soon", "todo", "waiting"].includes(i.status))) {
    const start = new Date(item.due);
    const end = new Date(start.getTime() + 15 * 60_000);
    const proof = item.rules[0] ? `\n\n"${item.rules[0].quote}" (${item.rules[0].author})` : "";
    lines.push(
      "BEGIN:VEVENT",
      `UID:${item.id.replace(/[^\w.-]/g, "-")}-${(item.dueWhat || "due").replace(/\W+/g, "-").toLowerCase()}@mergeday`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(start)}`,
      `DTEND:${icsDate(end)}`,
      `SUMMARY:${icsText(`${item.dueWhat || "Due"}: ${item.id}`)}`,
      `DESCRIPTION:${icsText(`${item.title}\n${item.headline}${proof}`)}`,
      `URL:${item.url}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${icsText(`${item.dueWhat || "Due"}: ${item.id}`)}`,
      `TRIGGER:-PT${remindHours}H`,
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** A Markdown status, ready to paste into Discord, Slack or a PR. */
export function toMarkdown(report) {
  const s = report.summary;
  const lines = [`**Contribution status for @${report.user}** (${shortDateTime(report.now)})`, ""];
  const facts = [`${s.open} open PR${s.open === 1 ? "" : "s"} (${s.drafts} draft${s.drafts === 1 ? "" : "s"})`, `${s.merged} merged`];
  if (report.window) facts.push(`${s.counted} count for ${report.window.label || "the window"}`);
  if (s.yourMove) facts.push(`${s.yourMove} need action`);
  lines.push(facts.join(", ") + ".", "");
  for (const status of STATUS) {
    const group = report.items.filter((i) => i.status === status);
    if (!group.length) continue;
    lines.push(`**${STATUS_LABEL[status]}**`);
    for (const item of group) {
      const due = item.due ? ` (by ${shortDate(item.due)})` : "";
      lines.push(`- [${item.id}](${item.url}) ${item.title.replace(/[[\]]/g, "")}: ${item.headline}${due}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim() + "\n";
}

/** Merged pull requests by project, for a README, a report or an application. */
export function mergedMarkdown(items) {
  const merged = items.filter((i) => i.state === "merged").sort((a, b) => b.mergedAt - a.mergedAt);
  const byRepo = new Map();
  for (const item of merged) byRepo.set(item.repo, [...(byRepo.get(item.repo) || []), item]);
  return [...byRepo].map(([repo, list]) =>
    `**${repo}**\n${list.map((i) => `- [${i.title.replace(/[[\]]/g, "")}](${i.url}), merged ${shortDate(i.mergedAt)} ${i.mergedAt.getFullYear()}`).join("\n")}`).join("\n\n") + "\n";
}
