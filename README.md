# Mergeday

**Your pull requests have deadlines. See them coming.**

Open-source projects set deadlines in comments. A bot says *"You will have 6 days to complete it."* A maintainer writes *"a draft PR is due within 24 hours, with an update at least every 2 days, or the issue opens again."* Miss one and the issue goes to someone else, often without a warning.

Mergeday reads the comments on everything you're working on and draws your week as days and nights, with every deadline at its own hour in your time zone. Each deadline comes with the exact sentence it came from and a link to the comment. No setup per project and no rules to type in: the projects have already written them down.

![Mergeday showing the day's most pressing deadline, the week as days and nights, and the list of work](docs/screenshot.png)

## What it does

**Every morning**

- **Says what matters in one sentence:** "Post an update on harbor #412 by 08:51 today."
- **Shows what changed since you last looked:** who replied, approved or asked for changes, what was merged, and what was assigned to you.
- **Knows whose move it is.** When a maintainer asks for changes or puts a question to you, the pull request moves to *Your move* until you push or answer. An approval is shown too.

**While you work**

- **Drafts the comment.** Progress, asking for review, asking for more time, or giving an issue back. Fill in the blanks, copy it, and Mergeday opens the thread for you to paste it. It can't write to GitHub.
- **Snooze** what you can't move today. It comes back in the morning, at a time you choose, or sooner if a deadline gets close or someone replies.
- **Notes to self** on any thread, kept in your browser.
- **Works from the keyboard.** `Ctrl K` or `/` finds any thread or command, `J` and `K` move, `U` writes an update, `O` opens GitHub, `Z` snoozes until tomorrow, `R` refreshes, `1` and `2` switch views.
- **Reminds you** before a deadline while it's open: three days, a day, three hours or an hour ahead, with quiet hours if you want them. It also shows the next one in the tab's title. The calendar file covers the rest.

**Behind it**

- **Reads deadlines from the projects themselves.** Claim deadlines ("open a PR within 6 days") count from when the issue was assigned to you. Update deadlines ("an update every 2 days", "inactive for 7 days") count from your own last comment or push. Only maintainers and project bots count as sources. If a project never stated a deadline, Mergeday says so instead of guessing.
- **Catches the quiet mistakes:** a PR that mentions an issue without `Closes #N` (so GitHub won't link it), drafts you forgot to mark ready, a PR nobody has looked at for a week.
- **Keeps your merged work** on a calendar, each merge a small sun on its day, and by month, with how long each took, ready to copy as Markdown for a report or an application. It covers about the last four months.
- **Event windows, for any program.** Winter of Code, a hackathon, a cohort: set its dates and, if you like, a goal, and Mergeday marks which merges land inside them and warns you when a ready PR could be merged too early to count.
- **Takes it with you:** every deadline as a calendar file with reminders, a Markdown status for Discord or Slack, or a setup link that gives a whole cohort the same event dates. A backup file moves your settings, notes and snoozes to another browser.

## Private by design

Mergeday is a static page. It runs in your browser and talks only to GitHub (`api.github.com`, and its avatar images): no account, no server, no analytics. Its content security policy blocks every other connection, and fonts are bundled. The last list, your notes and your snoozes stay in this browser, so it opens at once and still opens offline. Your token, if you add one, is sent only to GitHub, kept for the session unless you choose to remember it, and never put in a shared link.

## Use it

Open `index.html` through any static web server, or run the bundled one:

```bash
node cli/serve.js          # then open http://localhost:4173
```

Enter your GitHub username. That's all. Choose **Open the sample** first to look around without one. In Chrome or Edge you can install it from the address bar and keep it in its own window.

Without a token GitHub allows 60 requests an hour, enough for a handful of PRs. For more, create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with public repositories, read-only, and no other permissions, and paste it into Settings. Mergeday sends conditional requests, so refreshing a page that hasn't changed doesn't count against the limit.

### In the terminal

```bash
node cli/mergeday.js octocat
node cli/mergeday.js octocat --from 2027-01-01 --to 2027-03-30 --label "Winter of Code"
node cli/mergeday.js octocat --markdown          # paste-ready status
node cli/mergeday.js octocat --ics deadlines.ics # calendar file with reminders
```

Set `GITHUB_TOKEN` for the higher limit. Node 18 or newer, no dependencies.

### On Android

```sh
npm run apk
```

This builds `dist/mergeday.apk` for Android 10 and later. It needs a JDK and the Android 35 SDK, which Android Studio installs, and downloads nothing else. Reminders also arrive when the app is closed, based on the last time it read GitHub.

It's signed with your Android debug key, which is fine for your own phone. To give it to others, set `MERGEDAY_KEYSTORE` to a release key and keep that key safe: updates only install when they're signed with the same one.

## How it reads deadlines

For each open pull request, the issues it closes, and each issue assigned to you, Mergeday reads the thread's timeline once and looks at comments from the repository's owner, members, collaborators and bots. Sentences are read clause by clause, so one sentence can carry two rules. It understands numbers as digits or words, and hours, days and weeks.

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
- `app/` the web app: no build step, plain ES modules. `sky.js` paints the time of day, `week.js` draws the week, `views.js` holds the HTML, `app.js` the behaviour.
- `cli/` the terminal command and a small static server.
- `tests/` unit tests, including real issue threads in `tests/fixtures/`.

## Coming from Holdfast

Mergeday used to be called Holdfast. Open it at the same address and your settings and token carry over. The terminal command is now `cli/mergeday.js`.

## License

MIT. Font: Sofia Sans, under the SIL Open Font License (see `app/fonts/OFL.txt`).
