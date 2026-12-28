# pi-team-work

[繁體中文](README.zh-TW.md)

pi-team-work gives [pi](https://pi.dev) a `team_work` tool for working with GitHub and GitLab issues, Linear, Trello, It's a Plan, and local boards through [ttt (team-toon-tack)](https://github.com/wayne930242/team-toon-tack). It covers the everyday steps: create, find, comment on, edit and close tickets. A handoff comment on the ticket records the branch, commit, verification, and next step so another session can pick up the work from a clone.

## Install

```bash
npm install -g team-toon-tack@^4.4.0
pi install npm:pi-team-work
```

Use ttt 3.21.0 or later for the setup described here. To create or use shared project settings for Linear or Trello, use ttt 3.21.1 or later.

Run pi in the project checkout. Use `setup` to create a ttt workspace or finish personal setup for a team's shared `.ttt/project.toon`.

### It's a Plan

Use a ttt build that lists `itsaplan` under `sources` in `ttt capabilities --toon`.
For a new workspace, call `team_work {"action":"setup","options":{"source":"itsaplan","baseUrl":"https://plan.example.com/api","project":"acme.MKT"}}`, using your instance's REST API root and project ref (`<team>.<KEY>`).
Set `ITSAPLAN_API_KEY` in pi's environment, or use `apiKeyEnv` to name a different variable that already holds the key.
You can also pass `webUrl` for issue links and `user` to select a project member by email or username.

If the team already shared `.ttt/project.toon`, omit the source, API root, and project ref.
Setup asks you to confirm the API root and project from that file before ttt sends the API key.

## Actions

- `setup`: Choose a tracker and confirm the `ttt init` options; if the team already shared its settings, configure only your own account.
- `decline`: Record that the project does not need ticket tracking; leave any existing workspace intact.
- `forget`: Clear the saved tracking decision without changing the workspace.
- `labels`: List, create, edit, or bind the workspace's GitHub or GitLab labels.
- `create`: Open a ticket, assigned to you unless you name someone else. The reply carries a todo seed, or links the ticket to the todo whose ID you pass.
- `comment`: Post a comment from `body` or `bodyFile`, such as a progress note.
- `edit`: Replace a ticket's title, description, labels or priority.
- `show`: Read one ticket in full, with its latest handoff and comment previews.
- `list`: Search tickets and filter them by status, label, assignee and priority, closed ones included.
- `next`: Find Todo tickets you can start without claiming them.
- `start`: Claim a ticket when work begins, optionally into a work order. The reply gives the status before the claim, priority if known, warnings, latest handoff, comment index and todo seed. The title and URL appear in the seed.
- `handoff`: Preview an evidence-checked handoff comment and post it after you confirm.
- `declare`: Preview and confirm a worker’s risk declaration without posting another handoff. Pass `risk` here or on `handoff`: `medium @ <sha40> | scope: checkout totals | signals: two payment routes`. Use the full commit ID. pi-team-work uses pi-anchorloop ≥3.15.0 for review and risk re-declaration rules. See the `anchorloop` skill’s **Review** rule and `integrating/playbooks/receive-car.md`, respectively. These writes require ttt 3.23.0 or later, which lists `risk-declaration` in `ttt capabilities --toon`.
- `pickup`: Read the latest declaration and handoff, and check its head and reviewed head against the remote branch, without claiming the ticket. It returns the same todo seed, so you can put a ticket on a list and claim it later.
- `comments`: Read a comment in full or list previews, without claiming the ticket or posting anything.
- `attachments`: Download files from the ticket body and all its comments to the local pi agent directory. This does not change the ticket.
- `claims`: List your tickets that stand still, without changing any of them. See [Tickets that stand still](#tickets-that-stand-still).
- `release`: Move one ticket from In Progress back to Todo when its work was given back and nobody took it for a day.
- `close`: Complete one or several standalone tickets, or close its work order after merge from the checkout that owns the order.

See [Everyday steps](#everyday-steps) for examples.

Put `setup` and `labels` fields inside `options`, for example `{"action":"setup","options":{"source":"local","team":"APP"}}` or `{"action":"labels","options":{"op":"list"}}`.
See the [team-work skill](skills/team-work/SKILL.md#setting-a-project-up) for all fields.

When ttt reports `reclaimed: true`, the ticket was already In Progress under your account.
`start` asks pi-straw-boss who is working on it, including on other devices, and reports unknown holders if it cannot tell.
Check before starting the same work twice.

`start` and `pickup` show the newest ten comments, with each ID, author, timestamp, length, and first line.
Before working, read the comments posted since the latest handoff and any older ones that look relevant.
`team_work action=comments ticket=SKALD-42` reads the latest comment (`commentId=last`); pass `commentId=<id>` to read another.
The paperclip count shows which comments have attachments. If ttt advertises `attachments`, reading a comment also downloads its files and returns the local paths; pass `download=false` for text alone.
Without that capability the tool returns URLs from the text instead.
For older previews, use `before=<oldest-id-on-page>`; a page holds 10 unless you pass `limit`, which alone lists the newest.

Name people in ticket comments by their tracker display name (login on GitHub and GitLab).
`start` and `pickup` return `currentUserDisplayName` when the workspace identifies one person.
Every action that posts text checks it first and refuses, before a preview or a post, text that:

- names a person as “the boss” or 「老闆」, as in “the boss approved”; a game's boss is fine.
- holds a credential: a private key, a common token format, a URL with a password, an `Authorization` header, `NAME_TOKEN=value`, `password: value` in any case, or the value of an environment variable named like a token, key or password. The refusal names the rule and never repeats the value. Placeholders such as `<token>`, `op://` references, and a URL whose password is its user name pass.
- holds a handoff or declaration block, which later sessions would trust. Use `handoff` or `declare`, which ask you first.

## Everyday steps

```json
{"action":"create","title":"Dice drop modifiers","body":"Steps: …","label":"bug","todo":12}
{"action":"comment","ticket":"SKALD-42","body":"The parser is done; the UI is next."}
{"action":"list","query":"map marker","status":"Closed","limit":20}
{"action":"close","tickets":[
  {"ticket":"MP-1","commit":"abc1234","repo":"apps/web","message":"Fixed the total."},
  {"ticket":"MP-2","commit":"def5678","repo":"apps/api","messageFile":"notes/mp-2.md"}]}
```

These steps run without a dialog, and without a UI, in the project the workspace is configured for.
Three cases still ask first, and post nothing without a UI:

- a Linear ticket of a team that is not in the workspace's `config.teams`. A ticket in a configured team counts as yours, a colleague's included. Before ttt 4.4.0 the team is unknown, so every Linear comment, edit and close asks. `create` asks the same about its `parent`.
- a Trello card this workspace never synced, which may be on another board.
- any write from a clone where you have not finished your personal setup.

On GitHub and GitLab the workspace writes to one repository, so a ticket of another is refused.
On Linear, an issue URL works as the ticket; one from another Linear workspace is refused.
On GitLab, text with a line that starts with a quick action such as `/close` is refused, since GitLab would run it: indent the line, or put it in backticks or a code fence.
The replies of `comment`, `edit` and `close` name the ticket's ID and title. If a write is cut short, the reply says it may have gone through and how to check.

- `create`: `assignee` is a user key from ttt's config, or `none`. With `todo`, the reply gives the call that links your todo to the ticket.
- `edit`: `label` replaces all labels. An unknown label refuses the edit.
- `list`: without `query` it lists your tickets in every open status, In Review and Backlog included; `assignee: "any"` lists everyone's, and `status` reaches closed ones. Status names are the tracker's own, such as Linear's Done or GitHub's Closed. A ticket needs all the labels in `label`, separated by commas. A name the tracker does not have is an error that lists the names it has. With `query` it searches everyone's tickets in every status. Text search works on Linear, GitHub and GitLab. The default limit is 20.
- `close` with `tickets`: each ticket has its own message, and optionally its own commit and the checkout that holds it. Nobody has to have claimed it. One failure does not stop the others, and the reply first lists what needs attention. A canceled ticket is refused; reopen it first if its work did land. A single ticket with its own commit goes in `tickets` too. A ticket in an open work order is refused; close that one by itself with `mergedSha`.

`list`, `close` with `tickets`, and label edits need ttt 4.4.0 or later (`source-search`, `done-list` and `strict-labels` in `ttt capabilities --toon`); `create`, `comment` and other edits need 3.22.0. On GitLab, every one that posts a `body`, and a single `close` whose `message` is posted, needs 4.4.0 (`quick-action-guard`). An older ttt gets a refusal that names the version.

## Find the next ticket

`team_work {"action":"next","limit":10}` reads all cycles in the current ttt workspace.
Pass `repos` as a list of workspace folders to rank them together (`~` expands to your home folder).
Each workspace contributes its first team and first Todo status.
The reply names other teams and statuses it did not read.
A ticket shared by several repositories appears once, after checks in all of them.
It starts with urgent and high, adds medium if needed, then low and unprioritized tickets.
Within each priority, earlier due dates come first, undated tickets last, and ties go to the oldest ticket.
The default limit is 10.

Only your tickets and unassigned ones qualify.
On Trello, `next` asks for unassigned cards only because the list does not identify card members.
The reply counts other people's tickets and explains nearby exclusions: open children, blockers, a matching remote branch in the workspace or a submodule, or a holder or pending list in pi-straw-boss on this computer.
A child stays eligible if someone holds its parent; the reply names the parent and any holder it finds.
`next` checks branch names on all configured remotes without fetching and reports a missing remote separately from a failed lookup.
On GitHub, a branch without the full ticket ID must have a path segment starting with the issue number and a hyphen, as in `42-fix`; `fix/42`, `issue-43` and `gh-45-x` do not match.
It names missing dependency fields and leaves out local tickets with unknown dependencies.
It also leaves out tickets affected by failed checks or incomplete lists.
Without pi-straw-boss, the reply lists candidates but marks holders as unknown.
The call has 10 seconds and at most 60 local holder checks, including parents.
It does not ask other devices or claim anything.
`next` requires ttt 4.3.0 or later with `list-fields` in `ttt capabilities --toon`.

## Tickets that stand still

`team_work action=claims` needs ttt 3.22.0 or later and a current user in the workspace. It lists these tickets of yours, in the workspace's first team (ttt lists 500 per status at most):

| At the source | Listed when |
| --- | --- |
| In Progress | nobody has it, or its newest commit is over 3 days old (without a branch, its last comment) and nobody took it up within 3 days |
| In Review | it has no owner and no car, and neither its branch nor its open merge request changed for 7 days |
| Done, in the current cycle | its own checklist has open boxes |

- Owners, cars and the pool come from [pi-straw-boss](https://www.npmjs.com/package/pi-straw-boss). Without it, only age decides, and the list says so.
- Branches are matched by the ticket's ID in their name, at every remote of this checkout and in every clone of its submodules. Merge requests are read with `gh` or `glab` in the repository of origin, only on the host of the project's own origin; “no open request at …” names that repository.
- A ticket held on another device is named apart from yours. Whatever could not be read is listed under “Not known”.
- A device that did not say is named, and never counts as “nobody has it”: such a ticket is listed only when it is old enough.
- Other devices answer a few tickets a minute, so a long list takes up to about five minutes. The oldest claims are asked first; the text says which tickets were not asked.

`team_work action=release ticket=MP-1` changes the status and nothing else; the ticket stays assigned to you.
It needs pi-straw-boss, and leaves the ticket alone when any of these holds or cannot be read:

- its work is not in the pool, or came back less than a day ago
- a main, a car, a pool item, a work order or another device has it, or a main that closed within the last day did
- another device did not answer or was not asked: the project is not shared with it, one side lacks dispatch trust, its pi-straw-boss is too old, or the ticket's project is not known here
- a branch of it has a commit from the last 3 days
- it carries a handoff newer than its work's last claim or return, is not In Progress, or is assigned to anyone else

A remote that does not answer counts as unread if it is origin, or if a branch of the ticket was fetched from it before.
Any other is left out, and the reply names it.

Two limits come from ttt:

- It has no write that holds only while the ticket is unchanged. `release` therefore reads again after the write, and names whoever took the ticket meanwhile and what to do. If other devices answered, it first waits until they can be asked anew, up to 15 seconds. A ticket closed in that same moment goes back to Todo.
- `ttt status` does not tell the work store that the claim ended. Until it does, this computer's pool refuses the ticket's ID; claim the item that was given back instead. The reply names it.

When pi-straw-boss gave the work back, `start` and `pickup` say when and why, also in the todo seed.
`start` also names tickets this session claimed before that have no worker and no car, and the call that gives them back. This needs a pi-straw-boss whose `owner` command knows `--here`.

## Shared pool (optional)

`start` and `pickup` display priority only if `ttt show <id> --remote --toon` returns `ticket.priority`; ttt 4.2.0 omits this field.
To use the shared pool in pi-straw-boss, install a compatible version of that extension and ttt 4.2.0 or later (`npm install -g team-toon-tack@^4.2.0`).
If `ttt capabilities --toon` lacks either `work-store` or `create-item`, ordinary `team_work` actions still work, but pool requests return a refusal naming the installed ttt version.

Whether a claim starts in `team_work` or the pool, the pool can refuse it before `ttt claim` runs if another session on this computer holds the ticket.
When the pool promotes an item, `ttt create --item` uses its title and body and keeps the item ID, so existing waits still work.
pi-team-work passes the current user’s key if the workspace identifies one user, and the pool’s priority unless the source reports `priorities: false` (GitHub and GitLab).
It never retries a refused claim or creation.
The pool reads changes, including ticket closures, from the work store.

## Status and decisions

Pi's footer and the agent prompt show the tracker and target, your account, tickets in progress, and label status where applicable. Without a workspace, the line shows the setup state or saved decision.

Tracking decisions are stored outside the repository in `~/.pi/agent/team-work/projects.json`, or in `team-work/projects.json` under `$PI_CODING_AGENT_DIR` if set.

With a ttt that lists `work-store`, `start`, `pickup` and `claims` run `ttt sync` once a day per project, so that the pool learns which tickets were closed elsewhere. A local board needs none.

## Safety

Setup, handoff posts, risk declarations, and label changes require confirmation. Creating, commenting on, editing and closing tickets do not in your own project; see [Everyday steps](#everyday-steps) for the exceptions. Neither does `release`: it changes one status, under the conditions above. Token values are never shown: `tokenEnv` and `apiKeyEnv` take only environment variable names. All tracker writes go through ttt; other external commands only query Git, the tracker, pi-straw-boss or the code host, including fetching the ticket's branches for `pickup`, `claims` and `release`.
