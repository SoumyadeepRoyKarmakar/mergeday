// Sample data for trying Holdfast without a GitHub account. The repositories
// and people are made up. It runs through the real engine with a fake GitHub,
// so what you see is exactly how your own data would be treated.

import { collect } from "../src/collect.js";
import { GitHub } from "../src/github.js";

const H = 3600_000;
const ME = "you";

export async function sampleReport(now = new Date()) {
  const at = (hoursFromNow) => new Date(now.getTime() + hoursFromNow * H).toISOString();
  const repo = (name) => `https://api.github.com/repos/${name}`;
  const thing = (name, number, title, extra = {}) => ({
    number, title, html_url: `https://github.com/${name}/${extra.pull_request ? "pull" : "issues"}/${number}`,
    repository_url: repo(name), state: "open", draft: false, body: "", user: { login: ME },
    created_at: at(-200), updated_at: at(-20), labels: [], ...extra,
  });
  const pr = (merged = null) => ({ pull_request: { merged_at: merged } });

  const openPrs = [
    thing("tidepool-dev/harbor", 412, "Retry failed uploads with backoff", { ...pr(), body: "Closes #398", updated_at: at(-30) }),
    thing("fernwork/atlas-ui", 1187, "Keyboard navigation for the date picker", { ...pr(), draft: true, body: "Fixes #1150", updated_at: at(-5) }),
    thing("quietloop/lantern", 77, "Explain config precedence in the README", { ...pr(), body: "Closes #70", updated_at: at(-260) }),
  ];
  const closedPrs = [
    thing("tidepool-dev/harbor", 377, "Stream large manifests instead of buffering", { ...pr(at(-90)), state: "closed", body: "Closes #360" }),
    thing("fernwork/atlas-ui", 1102, "Fix focus ring contrast in dark mode", { ...pr(at(-400)), state: "closed" }),
  ];
  const issues = [
    thing("tidepool-dev/harbor", 398, "Uploads fail silently on flaky networks"),
    thing("fernwork/atlas-ui", 1150, "Date picker can't be used without a mouse"),
    thing("quietloop/lantern", 70, "Document which config file wins"),
    thing("orbitkit/relay", 233, "Add a dry-run flag to the migrate command", { created_at: at(-80) }),
  ];

  const timelines = {
    "tidepool-dev/harbor#412": [
      { event: "committed", committer: { date: at(-41) } },
      { event: "commented", user: { login: "harbor-bot[bot]", type: "Bot" }, created_at: at(-120),
        body: "Thanks for the PR! Contributors on claimed issues should post an update at least every 2 days.",
        html_url: "https://github.com/tidepool-dev/harbor/pull/412#issuecomment-1" },
    ],
    "tidepool-dev/harbor#398": [{ event: "assigned", assignee: { login: ME }, created_at: at(-150) }],
    "fernwork/atlas-ui#1187": [{ event: "commented", user: { login: ME }, created_at: at(-5) }],
    "fernwork/atlas-ui#1150": [
      { event: "assigned", assignee: { login: ME }, created_at: at(-100) },
      { event: "commented", user: { login: "ines-ro" }, author_association: "MEMBER", created_at: at(-99),
        body: "Assigned to you. Issues inactive for seven days go back to the pool, so leave a note if you get stuck.",
        html_url: "https://github.com/fernwork/atlas-ui/issues/1150#issuecomment-2" },
    ],
    "quietloop/lantern#77": [{ event: "committed", committer: { date: at(-260) } }],
    "quietloop/lantern#70": [{ event: "assigned", assignee: { login: ME }, created_at: at(-300) }],
    "orbitkit/relay#233": [
      { event: "assigned", assignee: { login: ME }, created_at: at(-70) },
      { event: "commented", user: { login: "orbit-helper[bot]", type: "Bot" }, created_at: at(-70),
        body: "This issue is now assigned to you. You will have 4 days to open a pull request, or it returns to the queue.",
        html_url: "https://github.com/orbitkit/relay/issues/233#issuecomment-3" },
    ],
  };

  const fakeFetch = async (url) => {
    const u = new URL(url);
    const reply = (body) => ({ ok: true, status: 200, headers: new Headers({}), json: async () => body });
    if (u.pathname === "/search/issues") {
      const q = u.searchParams.get("q");
      const items = q.includes("assignee") ? issues : q.includes("is:open") ? openPrs : closedPrs;
      return reply({ total_count: items.length, items });
    }
    const m = u.pathname.match(/^\/repos\/([^/]+\/[^/]+)\/issues\/(\d+)\/timeline$/);
    return reply((m && timelines[`${m[1]}#${m[2]}`]) || []);
  };

  const window = {
    label: "Winter of Code",
    start: new Date(now.getTime() - 20 * 24 * H),
    end: new Date(now.getTime() + 70 * 24 * H),
  };
  return collect(new GitHub({ fetchImpl: fakeFetch }), { user: ME, now, window });
}
