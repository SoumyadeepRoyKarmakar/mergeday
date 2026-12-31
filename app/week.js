// The week ahead as days and nights. Each deadline hangs at its own hour, so
// "tomorrow at 03:00" looks like what it is: something to do before bed.

import { DAY, HOUR, parts, shortDate, shortDateTime, span } from "../src/time.js";
import { LIVE, shortRef } from "../src/desk.js";
import { bullet, esc } from "./ui.js";
import { height, hourOf } from "./sky.js";

const ROW = 42;
const ROWS = 4;
const LAND = 34;
const ARC = 62;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HOURS = [[0, "night"], [3.5, "night"], [6.5, "dawn"], [10, "day"], [14.5, "day"], [18, "dusk"], [21.5, "night"]];

const clock = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

export function drawWeek(host, items, { now = Date.now(), selected = null, animate = false, reach = null } = {}) {
  const W = host.clientWidth;
  if (!W) return;
  const narrow = W < 620;
  const ahead = Math.min(reach || (narrow ? 3 : W < 900 ? 5 : 7), narrow ? 7 : 14);
  const from = now - Math.max(0.6, ahead / 8) * DAY;
  const to = now + ahead * DAY;
  const x = (t) => ((t - from) / (to - from)) * W;
  const live = items.filter((i) => LIVE.includes(i.status));
  const dated = live.filter((i) => i.due && +i.due < to).sort((a, b) => a.due - b.due);
  const later = live.filter((i) => i.due && +i.due >= to).length;
  const open = live.filter((i) => !i.due).length;
  const merged = items.filter((i) => i.state === "merged" && +i.mergedAt > from);

  const note = [];
  if (!dated.length) note.push(`No deadline in the next ${ahead} days.`);
  if (later) note.push(`${later} more ${later === 1 ? "is" : "are"} due after this.`);
  if (open) note.push(`${open} open ${open === 1 ? "thread has" : "threads have"} no stated deadline.`);

  const focused = host.contains(document.activeElement) ? document.activeElement.dataset.select : null;
  host.innerHTML = `<div class="week-sky"><div class="week-chips">${dated.map((i) => {
    const left = i.due - now;
    return `<button type="button" class="chip s-${i.status}" data-select="${esc(i.id)}"${i.id === selected ? ' aria-current="true"' : ""} title="${esc(`${i.dueWhat}, ${shortDateTime(i.due)}`)}">${bullet(i.repo)}<span>${esc(shortRef(i))}</span><b>${esc(left <= 0 ? `${span(-left)} late` : span(left))}</b></button>`;
  }).join("")}</div></div><p class="week-note">${esc(note.join(" "))}</p>`;
  const box = host.firstElementChild;

  // Earlier deadlines hang higher, so no string runs through a later label.
  const placed = [];
  const chips = [...box.querySelectorAll(".chip")];
  let over = 0;
  chips.forEach((el, n) => {
    const at = Math.max(10, x(+dated[n].due));
    const width = el.offsetWidth;
    const left = Math.max(6, Math.min(at - 16, W - width - 6));
    const row = placed.reduce((r, p) => (p.left < left + width + 8 && left < p.left + p.width + 8 ? Math.max(r, p.row + 1) : r), 0);
    if (row >= ROWS) { el.remove(); over++; return; }
    placed.push({ el, at, left, width, row, item: dated[n] });
  });
  if (over) host.lastElementChild.textContent = `${over} more in the list. ${note.join(" ")}`;
  const rows = placed.reduce((r, p) => Math.max(r, p.row + 1), 0);
  const ground = 16 + rows * ROW + ARC + 14;
  const H = ground + LAND;
  const sunY = (t) => ground - Math.max(0, height(hourOf(new Date(t)))) * ARC;
  for (const p of placed) { p.el.style.left = `${p.left}px`; p.el.style.top = `${12 + p.row * ROW}px`; }

  const stops = [];
  const names = [];
  const stars = [];
  const arcs = [];
  const nowX = x(now);
  const midnight = new Date(from);
  midnight.setHours(0, 0, 0, 0);
  const wide = (DAY / (to - from)) * W;
  // The gradient runs over whole days, because stops outside 0 to 1 pile up at the ends.
  const count = Math.ceil((to - +midnight) / DAY);
  const gx = x(+midnight);
  const every = Math.ceil(56 / wide);
  for (let n = 0; +midnight < to; midnight.setDate(midnight.getDate() + 1), n++) {
    const start = +midnight;
    for (const [h, name] of HOURS) stops.push(`<stop class="w-${name}" offset="${((n + h / 24) / count).toFixed(4)}"/>`);
    for (let s = 0; s < 7; s++) {
      const roll = (k) => { const v = Math.sin((n + 1) * 91.7 + s * 37.3 + k * 11.9) * 4375.5; return v - Math.floor(v); };
      stars.push(`<circle cx="${x(start + (roll(1) * 6.4 - 2.2) * HOUR).toFixed(1)}" cy="${(10 + roll(2) * (ground - 34)).toFixed(1)}" r="${(0.6 + roll(3) * 0.8).toFixed(2)}"/>`);
    }
    const a = x(start + 6 * HOUR);
    const b = x(start + 18 * HOUR);
    arcs.push(`M${a} ${ground}${Array.from({ length: 12 }, (_, i) => `L${(a + ((b - a) * (i + 1)) / 12).toFixed(1)} ${(ground - Math.sin(((i + 1) / 12) * Math.PI) * ARC).toFixed(1)}`).join("")}`);
    const mid = x(start + 12 * HOUR);
    const today = midnight.toDateString() === new Date(now).toDateString();
    if (n % every === 0 && mid > 24 && mid < W - 24 && Math.abs(mid - nowX) > 52) names.push(`<text x="${mid}" y="${ground + 22}">${today ? "Today" : `${DAYS[midnight.getDay()]} ${midnight.getDate()}`}</text>`);
  }
  const grad = `<linearGradient id="${host.id}Sky" gradientUnits="userSpaceOnUse" x1="${gx}" x2="${gx + count * wide}">${stops.join("")}</linearGradient>`;
  const hour = hourOf(new Date(now));
  const night = height(hour) < 0;
  const orbY = night ? ground - 14 + height(hour) * 26 : sunY(now);
  const strings = placed.map((p) => {
    const y = sunY(+p.item.due);
    return `<g class="pin s-${p.item.status}${p.item.id === selected ? " on" : ""}"><path d="M${p.at} ${12 + p.row * ROW + 30}V${y}"/><circle cx="${p.at}" cy="${y}" r="5"/></g>`;
  });
  box.insertAdjacentHTML("afterbegin", `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="The next ${ahead} days with ${placed.length} ${placed.length === 1 ? "deadline" : "deadlines"} at their hours."${animate ? ' class="is-new"' : ""}>
    <defs>${grad}</defs><rect width="${W}" height="${H}" fill="url(#${host.id}Sky)"/>
    <g class="w-stars">${stars.join("")}</g><path class="w-arc" d="${arcs.join("")}"/>
    <rect class="w-past" width="${nowX}" height="${ground}"/>
    <path class="w-now" d="M${nowX} 0V${ground}"/><circle class="${night ? "w-moon" : "w-sun"}" cx="${nowX}" cy="${orbY}" r="${night ? 9 : 13}"/>
    <rect class="w-land" y="${ground}" width="${W}" height="${LAND}"/>
    <g class="w-days">${names.join("")}<text class="is-now" x="${Math.max(24, nowX)}" y="${ground + 22}">${clock(new Date(now))}</text></g>
    ${merged.map((i) => `<circle class="w-merge" cx="${x(+i.mergedAt)}" cy="${ground}" r="6"><title>${esc(`${shortRef(i)} merged ${shortDate(i.mergedAt)}`)}</title></circle>`).join("")}
    ${strings.join("")}</svg>`);
  if (focused) box.querySelector(`[data-select="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

export const weekSkeleton = () => `<div class="week-sky week-loading" aria-hidden="true"></div>`;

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
