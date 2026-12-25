# pi-team-work

[繁體中文](README.zh-TW.md)

pi-team-work gives [pi](https://pi.dev) a `team_work` tool for working with GitHub and GitLab issues, Linear, Trello, and local boards through [ttt (team-toon-tack)](https://github.com/wayne930242/team-toon-tack). A handoff comment on the ticket records the branch, commit, verification, and next step so another session can pick up the work from a clone.

## Install

```bash
npm install -g team-toon-tack@^3.21.0
pi install npm:pi-team-work
```

Use ttt 3.21.0 or later for the setup described here. To create or use shared project settings for Linear or Trello, use ttt 3.21.1 or later.

Run pi in the project checkout. Use `setup` to create a ttt workspace or finish personal setup for a team's shared `.ttt/project.toon`.

## Actions

- `setup`: Choose a tracker and confirm the `ttt init` options; if the team already shared its settings, configure only your own account.
- `decline`: Record that the project does not need ticket tracking; leave any existing workspace intact.
- `forget`: Clear the saved tracking decision without changing the workspace.
- `labels`: List, create, edit, or bind the workspace's GitHub or GitLab labels.
- `start`: Read the ticket and its latest handoff, claim it (optionally into a work order), and return a todo seed. Run it when the work begins.
- `handoff`: Preview an evidence-checked handoff comment and post it after you confirm.
- `declare`: Preview and confirm a worker’s risk declaration without posting another handoff. Pass `risk` here or on `handoff`: `medium @ <sha40> | scope: checkout totals | signals: two payment routes`. Use the full commit ID. pi-team-work uses pi-anchorloop ≥3.15.0 for review and risk re-declaration rules. See the `anchorloop` skill’s **Review** rule and `integrating/playbooks/receive-car.md`, respectively. These writes require ttt 3.23.0 or later, which lists `risk-declaration` in `ttt capabilities --toon`.
- `pickup`: Read the latest declaration and handoff, and check its head and reviewed head against the remote branch, without claiming the ticket. It returns the same todo seed, so you can put a ticket on a list and claim it later.
- `comments`: Read a comment in full or list previews, without claiming the ticket or posting anything.
- `attachments`: Download files from the ticket body and all its comments to the local pi agent directory. This does not change the ticket.
- `claims`: List your tickets that stand still, without changing any of them. See [Tickets that stand still](#tickets-that-stand-still).
- `release`: Move one ticket from In Progress back to Todo when its work was given back and nobody took it for a day.
- `close`: Complete a standalone ticket, or close its work order after merge from the checkout that owns the order.

`start` and `pickup` show the newest ten comments, with each ID, author, timestamp, length, and first line.
Before working, read the comments posted since the latest handoff and any older ones that look relevant.
`team_work action=comments ticket=SKALD-42` reads the latest comment (`comment=last`); pass `comment=<id>` to read another.
The paperclip count shows which comments have attachments. If ttt advertises `attachments`, reading a comment also downloads its files and returns the local paths; pass `download=false` for text alone.
Without that capability the tool returns URLs from the text instead.
For older previews, use `list=true before=<oldest-id-on-page>`; `limit` defaults to 10.

Name people in ticket comments by their tracker display name (login on GitHub and GitLab).
`start` and `pickup` return `currentUserDisplayName` when the workspace identifies one person.
`handoff`, `declare`, and `close` reject text containing “the boss” or 「老闆」 before previewing or posting it.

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

Setup, handoff posts, risk declarations, and label changes require confirmation. `release` does not: it changes one status, under the conditions above. Token values are never shown: `tokenEnv` takes only an environment variable name. All tracker writes go through ttt; other external commands only query Git, the tracker, pi-straw-boss or the code host, including fetching the ticket's branches for `pickup`, `claims` and `release`.
