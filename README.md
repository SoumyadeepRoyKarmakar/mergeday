# Holdfast

**Never lose an issue you claimed.**

Open-source projects set deadlines in comments. A bot says *"You will have 6 days to complete it."* A maintainer writes *"a draft PR is due within 24 hours, with an update at least every 2 days, or the issue opens again."* Miss one and the issue goes to someone else, often without a warning.

Holdfast reads the comments on everything you're working on, turns each deadline into a countdown, and shows you the exact sentence it came from, with a link to the comment. No setup per project and no rules to type in: the projects have already written them down.

![Holdfast showing the next deadline, the maintainer's quote and the list of work](docs/screenshot.png)

## What it does

- **Reads deadlines from the projects themselves.** Claim deadlines ("open a PR within 6 days") count from when the issue was assigned to you. Update deadlines ("an update every 2 days", "inactive for 7 days") count from your own last comment or push, not from bot activity. Only maintainers and project bots count as sources, never you or other contributors.
- **Shows its proof.** Every countdown comes with the maintainer's or bot's words, who said it, when, and a link. If a project never stated a deadline, Holdfast says so instead of guessing.
- **One list, sorted by urgency:** overdue, due within a day, your move, waiting on others, done.
- **Catches the quiet mistakes:** a PR that mentions an issue without `Closes #N` (so GitHub won't link it), drafts you forgot to mark ready, a PR nobody has looked at for a week.
- **Event windows, for any program.** Winter of Code, a hackathon, a cohort: set its dates and Holdfast marks which merges land inside them and warns you when a ready PR could be merged too early to count. No event is built in, so it never goes stale.
- **Takes it with you:** download every deadline as a calendar file with reminders, copy a Markdown status for Discord or Slack, or share a setup link that gives a whole cohort the same event dates.

## Private by design

Holdfast is a static page. It runs in your browser and talks to `api.github.com` and nothing else: no account, no server, no analytics. Its content security policy blocks every other connection, and fonts are bundled. Your token, if you add one, is sent only to GitHub, kept for the session unless you choose to remember it, and never put in a shared link.

## Use it

Open `index.html` through any static web server, or run the bundled one:

```bash
node cli/serve.js          # then open http://localhost:4173
```

Enter your GitHub username. That's all. Try **See it with sample data** first to look around without one.

Without a token GitHub allows 60 requests an hour, enough for a handful of PRs. For more, create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with public repositories, read-only, and no other permissions, and paste it into Settings. Holdfast sends conditional requests, so refreshing a page that hasn't changed doesn't count against the limit.

### In the terminal

```bash
node cli/holdfast.js octocat
node cli/holdfast.js octocat --from 2027-01-01 --to 2027-03-30 --label "Winter of Code"
node cli/holdfast.js octocat --markdown          # paste-ready status
node cli/holdfast.js octocat --ics deadlines.ics # calendar file with reminders
```

Set `GITHUB_TOKEN` for the higher limit. Node 18 or newer, no dependencies.

## How it reads deadlines

For each open pull request, the issues it closes, and each issue assigned to you, Holdfast reads the thread's timeline once and looks at comments from the repository's owner, members, collaborators and bots. Sentences are read clause by clause, so one sentence can carry two rules. It understands numbers as digits or words, and hours, days and weeks.

| Comment says | Rule | Clock starts |
|---|---|---|
| "You will have 6 days to complete it" | claim, 6 days | when the issue was assigned to you |
| "Try to open a PR within 6 days" | claim, 6 days | when the issue was assigned to you |
| "an update at least every 2 days" | update, 2 days | your last comment or push |
| "Issues inactive for seven days will be unassigned" | update, 7 days | your last comment or push |

When a thread states the same kind of rule more than once, the strictest one sets the date and the newest statement of it is quoted. Sentences like "the limit is 10 issues" or "I'll review in 2 days" are not deadlines and are ignored; the tests include real maintainer threads to keep it that way.

## Development

```bash
npm test     # node --test, no dependencies
```

- `src/` the engine, shared by the web app and the terminal: GitHub client with an ETag cache, deadline reading, the list, exports.
- `app/` the web app: no build step, plain ES modules.
- `cli/` the terminal command and a small static server.
- `tests/` unit tests, including real issue threads in `tests/fixtures/`.

## License

MIT. Fonts: Bricolage Grotesque and IBM Plex Sans, under the SIL Open Font License (see `app/fonts/OFL.txt`).
