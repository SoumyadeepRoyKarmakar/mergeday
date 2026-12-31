// Small helpers shared by every view.
import { phone } from "./android.js";
import { shortDate } from "../src/time.js";

export const $ = (id) => document.getElementById(id);
export const motion = () => !document.documentElement.classList.contains("calm") && !matchMedia("(prefers-reduced-motion: reduce)").matches;
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const EASE = "cubic-bezier(.2,.8,.2,1)";

let toastTimer;
/** A short message, with an optional way to take the action back. */
export function toast(text, undo) {
  const t = $("toast");
  t.textContent = text;
  if (undo) {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: "Undo" });
    b.addEventListener("click", () => { t.classList.remove("on"); undo(); });
    t.append(b);
  }
  t.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("on"), undo ? 6000 : 2600);
}

export function download(name, text, type) {
  if (phone) return phone.save(name, text, type);
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

export async function copy(text, done) {
  try {
    if (phone) phone.copy(text); else await navigator.clipboard.writeText(text);
    toast(done);
    return true;
  } catch {
    toast("Copying isn't allowed here. Select the text and copy it by hand.");
    return false;
  }
}

/* Every project keeps one line colour, picked from its name. */
const COLORS = 8;
let lineOf = new Map();
export function assignLines(repos) {
  const taken = new Set();
  lineOf = new Map();
  for (const repo of [...new Set(repos)].sort()) {
    let n = [...repo].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % COLORS;
    if (taken.size < COLORS) while (taken.has(n)) n = (n + 1) % COLORS;
    taken.add(n);
    lineOf.set(repo, n);
  }
}
export const line = (repo) => `l${lineOf.get(repo) ?? 0}`;
let pictures = false;
const PICTURE = 80;
const known = new Map(); // Owner to whether GitHub has a picture for them.
/** Real projects show their owner's GitHub picture. Made-up ones keep a letter. */
export function usePictures(on) { pictures = on; }
const picture = (owner) => (pictures && known.get(owner) !== false
  ? `<img${known.get(owner) ? "" : " hidden"} data-owner="${esc(owner)}" src="https://avatars.githubusercontent.com/${encodeURIComponent(owner)}?s=${PICTURE}" alt="">` : "");
export const bullet = (repo) => {
  const [owner, name] = repo.split("/");
  return `<span class="bullet ${line(repo)}" aria-hidden="true">${esc(name[0].toUpperCase())}${picture(owner)}</span>`;
};
/** A person, or a bot, as a small round picture. */
export const face = (login) => `<span class="face" aria-hidden="true">${esc(login[0].toUpperCase())}${/\[bot\]$/.test(login) ? "" : picture(login)}</span>`;
// For most organisations GitHub answers with one grey placeholder, which ignores
// the size asked for. A coloured letter says more than that.
document.addEventListener("load", ({ target: img }) => {
  if (!img.matches?.("img[data-owner]")) return;
  const real = img.naturalWidth <= PICTURE;
  known.set(img.dataset.owner, real);
  if (real) img.hidden = false; else img.remove();
}, true);
document.addEventListener("error", (e) => { if (e.target.matches?.("img[data-owner]")) e.target.remove(); }, true);

export function ago(date, now = Date.now()) {
  const d = new Date(date);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = (x) => new Date(x).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(d)) / 86400_000);
  return days === 0 ? `${time} today` : days === 1 ? `${time} yesterday` : `${shortDate(d)}, ${time}`;
}
