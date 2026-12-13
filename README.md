# pi-team-work

[繁體中文](README.zh-TW.md)

pi-team-work gives [pi](https://pi.dev) a `team_work` tool for working with GitHub and GitLab issues, Linear, Trello, It's a Plan, and local boards through [ttt (team-toon-tack)](https://github.com/wayne930242/team-toon-tack). A handoff comment on the ticket records the branch, commit, verification, and next step so another session can pick up the work from a clone.

## Install

```bash
npm install -g team-toon-tack@^3.21.0
pi install npm:pi-team-work
```

Use ttt 3.21.0 or later for the setup described here. To create or use shared project settings for Linear or Trello, use ttt 3.21.1 or later.

Run pi in the project checkout. Use `setup` to create a ttt workspace or finish personal setup for a team's shared `.ttt/project.toon`.

### It's a Plan

Use a ttt build that lists `itsaplan` under `sources` in `ttt capabilities --toon`.
For a new workspace, call `team_work action=setup source=itsaplan baseUrl=https://plan.example.com/api project=acme.MKT`, using your instance's REST API root and project ref (`<team>.<KEY>`).
Set `ITSAPLAN_API_KEY` in pi's environment, or use `apiKeyEnv` to name a different variable that already holds the key.
You can also pass `webUrl` for issue links and `user` to select a project member by email or username.

If the team already shared `.ttt/project.toon`, omit the source, API root, and project ref.
Setup asks you to confirm the API root and project from that file before ttt sends the API key.

## Actions

- `setup`: Choose a tracker and confirm the `ttt init` options; if the team already shared its settings, configure only your own account.
- `decline`: Record that the project does not need ticket tracking; leave any existing workspace intact.
- `forget`: Clear the saved tracking decision without changing the workspace.
- `labels`: List, create, edit, or bind the workspace's GitHub or GitLab labels.
- `start`: Read the ticket and its latest handoff, claim it (optionally into a work order), and return a todo seed.
- `handoff`: Preview an evidence-checked handoff comment and post it after you confirm.
- `declare`: Preview and confirm a worker’s risk declaration without posting another handoff. Pass `risk` here or on `handoff`: `medium @ <sha40> | scope: checkout totals | signals: two payment routes`. Use the full commit ID. pi-team-work uses pi-anchorloop ≥3.15.0 for review and risk re-declaration rules. See the `anchorloop` skill’s **Review** rule and `integrating/playbooks/receive-car.md`, respectively. These writes require ttt 3.23.0 or later, which lists `risk-declaration` in `ttt capabilities --toon`.
- `pickup`: Read the latest declaration and handoff, and check its head and reviewed head against the remote branch, without claiming the ticket.
- `comments`: Read a comment in full or list previews, without claiming the ticket or posting anything.
- `attachments`: Download files from the ticket body and all its comments to the local pi agent directory. This does not change the ticket.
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

## Safety

Setup, handoff posts, risk declarations, and label changes require confirmation. Token values are never shown: `tokenEnv` and `apiKeyEnv` take only environment variable names. All tracker writes go through ttt; other external commands only query Git or the tracker, including fetching a branch for `pickup`.
