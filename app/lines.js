// The line map: each open thread is a line running towards its deadline, and
// merges join main. Drawn as SVG at the size it's shown, so text stays crisp.

import { DAY, parts, shortDate, shortDateTime, span } from "../src/time.js";
import { LIVE, shortRef } from "../src/desk.js";
import { esc, line } from "./ui.js";

const LANE = 47;
const TOP = 40;
const MAX = 8;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EVENT = { push: "You pushed", comment: "You commented", assigned: "Assigned to you", reply: "replied", approved: "approved", changes: "asked for changes" };

function range(width, now) {
  const [back, ahead] = width < 620 ? [3, 3] : width < 980 ? [5, 5] : [7, 7];
  return { from: now - back * DAY, to: now + ahead * DAY };
}

/** The threads worth a lane: open work with a deadline or something recent, and recent merges. */
export function pickLanes(items, width, now) {
  const { from } = range(width, now);
  const live = items.filter((i) => LIVE.includes(i.status) && ["draft", "open", "claimed"].includes(i.state));
  const moving = live.filter((i) => i.due || i.createdAt > from || i.events.some((e) => +new Date(e.at) > from));
  const merged = items.filter((i) => i.state === "merged" && i.mergedAt > from + DAY / 4);
  const shown = [...moving.slice(0, MAX - Math.min(2, merged.length)), ...merged.slice(0, 2)];
  // Lines that left main earlier sit further from it, so branches rarely cross.
  const start = (i) => Math.max(from, +(i.kind === "issue" && i.assignedAt ? i.assignedAt : i.createdAt));
  const lanes = shown.map((item) => ({ item, start: start(item) }))
    .sort((a, b) => a.start - b.start || (a.item.due ?? 8e15) - (b.item.due ?? 8e15));
  return { lanes, hidden: live.length + merged.length - shown.length };
}

const cut = (text, width) => { const n = Math.max(0, Math.floor(width / 7)); return text.length > n ? `${text.slice(0, Math.max(0, n - 1)).trimEnd()}…` : text; };

export function drawLines(host, items, { now = Date.now(), selected = null, animate = false } = {}) {
  const W = host.clientWidth;
  if (!W) return;
  const { lanes, hidden } = pickLanes(items, W, now);
  host.hidden = !lanes.length;
  if (!lanes.length) { host.innerHTML = ""; return; }

  const { from, to } = range(W, now);
  const x = (t) => ((t - from) / (to - from)) * W;
  const trunk = TOP + lanes.length * LANE + 22;
  const H = trunk + 26;
  const nowX = x(now);
  const days = [];
  const out = [];

  // Days
  const day = new Date(from);
  day.setHours(24, 0, 0, 0);
  const step = W / ((to - from) / DAY);
  for (; day < to; day.setDate(day.getDate() + 1)) {
    const dx = x(+day);
    const weekend = [0, 6].includes(day.getDay());
    if (weekend) days.push(`<rect class="weekend" x="${dx}" y="28" width="${Math.min(step, W - dx)}" height="${trunk - 28}"/>`);
    const today = day.toDateString() === new Date(now).toDateString();
    if (dx + step / 2 < W && Math.abs(dx + step / 2 - nowX) > 56) days.push(`<text class="day${today ? " today" : ""}" x="${dx + step / 2}" y="18" text-anchor="middle">${DAYS[day.getDay()]} ${day.getDate()}</text>`);
    days.push(`<path class="tick" d="M${dx} 28V${trunk}"/>`);
  }
  out.push(`<path class="now-line" d="M${nowX} 26V${trunk}"/>`);
  out.push(`<path class="trunk" d="M0 ${trunk}H${W}"/><text class="trunk-name" x="2" y="${trunk + 20}">main</text>`);

  const hits = [];
  const stops = [];
  lanes.forEach(({ item, start }, n) => {
    const y = TOP + n * LANE + 32;
    const branches = start > from;
    const sx = branches ? x(start) : 0;
    const merged = item.state === "merged";
    const endX = merged ? x(+item.mergedAt) : nowX;
    const bend = Math.min(14, Math.max(2, (endX - sx) / 2));
    const head = branches ? `M${sx} ${trunk}V${y + bend}Q${sx} ${y} ${sx + bend} ${y}` : `M0 ${y}`;
    const tail = merged ? `H${endX - bend}Q${endX} ${y} ${endX} ${y + bend}V${trunk}` : `H${endX}`;
    const g = [];
    g.push(`<path class="casing" d="${head}${tail}"/><path class="rail" pathLength="1" d="${head}${tail}"/>`);
    let labelEnd = merged ? endX : nowX;

    if (branches) g.push(`<circle class="join" cx="${sx}" cy="${trunk}" r="4"/>`);
    if (merged) {
      stops.push(`<circle class="stop-merge" cx="${endX}" cy="${trunk}" r="7"/>`);
      g.push(`<text class="due merged after" x="${endX + 12}" y="${y + 5}">Merged ${esc(shortDate(item.mergedAt))}</text>`);
    } else if (item.due) {
      const dx = x(+item.due);
      const left = item.due - now;
      if (left <= 0) {
        const ox = Math.max(8, dx);
        g.push(`<path class="late" d="M${ox} ${y}H${nowX}"/><circle class="terminus is-overdue" cx="${ox}" cy="${y}" r="8"/>`);
        g.push(`<text class="due overdue after" x="${nowX + 12}" y="${y + 5}">${esc(span(-left))} late</text>`);
      } else {
        const beyond = dx > W - 14;
        const ex = beyond ? W - 12 : dx;
        g.push(`<path class="ahead${item.status === "soon" ? " soon" : ""}" d="M${nowX} ${y}H${ex}"/>`);
        g.push(beyond
          ? `<path class="onward" d="M${ex - 6} ${y - 7}l8 7-8 7"/>`
          : `<circle class="terminus is-${item.status}" cx="${ex}" cy="${y}" r="8"/>`);
        const inline = !beyond && ex + 100 < W;
        g.push(`<text class="due ${item.status} after" x="${inline ? ex + 15 : W - 2}" y="${inline ? y + 5 : y - 15}"${inline ? "" : ` text-anchor="end"`}>${esc(span(left))}</text>`);
        labelEnd = inline ? ex : W - 74;
      }
    } else g.push(`<path class="buffer" d="M${nowX} ${y - 8}V${y + 8}"><title>No deadline stated</title></path>`);

    // What happened on the way
    let lastX = -99;
    for (const e of item.events) {
      const t = +new Date(e.at);
      if (t < from || t > now) continue;
      const ex = x(t);
      if (ex - lastX < 11 || Math.abs(ex - sx) < 9 || (merged && ex > endX - 9) || nowX - ex < 9) continue;
      lastX = ex;
      const theirs = ["reply", "approved", "changes"].includes(e.kind);
      const title = `<title>${esc(theirs ? `${e.who} ${EVENT[e.kind]}` : EVENT[e.kind])}, ${esc(shortDateTime(e.at))}</title>`;
      g.push(theirs
        ? `<path class="theirs" d="M${ex} ${y - 8}l8 8-8 8-8-8z">${title}</path>`
        : `<circle class="mine" cx="${ex}" cy="${y}" r="4">${title}</circle>`);
    }

    // Titles always start in sight and get as much room as the lane leaves.
    const lx = Math.min(sx + (branches ? 12 : 2), W * .55);
    const name = shortRef(item);
    const room = Math.max(labelEnd, W * .7) - lx - name.length * 8 - 14;
    g.push(`<text class="name" x="${lx}" y="${y - 14}"><tspan class="ref">${esc(name)}</tspan>${room > 60 ? `<tspan class="what" dx="8">${esc(cut(item.title, room))}</tspan>` : ""}</text>`);
    out.push(`<g class="lane ${line(item.repo)}" data-lane="${esc(item.id)}">${g.join("")}</g>`);
    hits.push(`<rect class="hit${selected === item.id ? " on" : ""}" data-select="${esc(item.id)}" x="0" y="${y - 30}" width="${W}" height="${LANE}"/>`);
  });

  const time = new Date(now);
  const clock = `${String(time.getHours()).padStart(2, "0")}:${String(time.getMinutes()).padStart(2, "0")}`;
  const flag = `<g class="now"><rect x="${nowX - 27}" y="3" width="54" height="22" rx="3"/><text x="${nowX}" y="18.5" text-anchor="middle">${clock}</text></g>`;

  host.innerHTML = `<svg class="map${animate ? " drawing" : ""}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Line map of ${lanes.length} threads over the days around now. The list below has the same information.">
    ${days.join("")}${hits.join("")}${out.join("")}${stops.join("")}${flag}</svg>
    <p class="key"><span><i class="k-mine"></i>your push or comment</span><span><i class="k-theirs"></i>maintainer</span><span><i class="k-end"></i>deadline</span><span><i class="k-none"></i>none stated</span>${hidden > 0 ? `<span>${hidden} quieter ${hidden === 1 ? "one" : "ones"} in the list</span>` : ""}</p>`;
}

/** The same map while loading: grey lines with a light running along them. */
export const linesSkeleton = () => `<div class="map-skeleton" aria-hidden="true">${[72, 54, 88, 46].map((w, i) => `<i class="w${w} n${i}"></i>`).join("")}<b></b></div>`;

/* ---------- Rolling countdown ---------- */

const digits = (s) => [...s].map((c) => `<span class="digit"><span>${c}</span></span>`).join("");
const two = (n) => String(n).padStart(2, "0");

function units(ms) {
  const p = parts(ms);
  return p.days
    ? [["d", String(p.days), p.days === 1 ? "day" : "days"], ["h", two(p.hours), "h"], ["m", two(p.minutes), "m"]]
    : [["h", String(p.hours), "h"], ["m", two(p.minutes), "m"], ["s", two(p.seconds), "s"]];
}
export const countdownHTML = (ms) => units(ms).map(([k, v, label]) => `<span class="unit"><span data-k="${k}">${digits(v)}</span><span class="lbl">${label}</span></span>`).join("");

export function updateCountdown(el, ms, animate) {
  const want = units(ms);
  if ([...el.querySelectorAll("[data-k]")].map((e) => e.dataset.k).join() !== want.map((u) => u[0]).join()) { el.innerHTML = countdownHTML(ms); return; }
  for (const [k, text] of want) {
    const box = el.querySelector(`[data-k="${k}"]`);
    const current = [...box.children];
    if (current.length !== text.length) { box.innerHTML = digits(text); continue; }
    [...text].forEach((c, i) => {
      if (current[i].textContent === c) return;
      current[i].innerHTML = `<span>${c}</span>`;
      if (animate) current[i].firstElementChild.animate([{ transform: "translateY(-30%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 240, easing: "cubic-bezier(.2,.8,.2,1)" });
    });
  }
}
