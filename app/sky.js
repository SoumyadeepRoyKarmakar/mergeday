// The time of day, as a sky. The app sits under the one outside your window.

import { $ } from "./ui.js";

export const PHASES = ["dawn", "day", "dusk", "night"];
const NOON = { dawn: 7, day: 12, dusk: 18, night: 23 };
const BAR = { light: { dawn: "#9dbbe6", day: "#7fbcec", dusk: "#a5aede", night: "#0f1a40" }, dark: { dawn: "#16224a", day: "#12305a", dusk: "#1a2050", night: "#070d22" } };

export const hourOf = (d) => d.getHours() + d.getMinutes() / 60;
export const phaseAt = (hour) => (hour < 5.5 || hour >= 20 ? "night" : hour < 8.5 ? "dawn" : hour < 17 ? "day" : "dusk");
/** How high the sun stands: 1 at noon, 0 at six and at six, below that at night. */
export const height = (hour) => -Math.cos((hour / 24) * 2 * Math.PI);

/** Paint the sky for this moment, or for the time of day picked in settings. */
export function paintSky(choice, theme, now = new Date()) {
  const hour = choice ? NOON[choice] : hourOf(now);
  const phase = choice || phaseAt(hour);
  const root = document.documentElement;
  root.dataset.sky = phase;
  const up = height(hour);
  // The sun crosses from left to right by day, the moon by night.
  const across = phase === "night" ? ((hour + 6) % 24) / 12 : (hour - 6) / 12;
  const orb = $("orb");
  orb.style.left = `${82 + Math.min(1, Math.max(0, across)) * 11}%`;
  orb.style.top = `${8 - Math.abs(up) * 4}vh`;
  document.querySelector('meta[name="theme-color"]').content = BAR[theme][phase];
}
