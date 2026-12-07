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

- `sources`: Read the installed ttt's supported sources and features, even before a workspace exists. The installed ttt is the authority; this extension does not add tracker providers.
- `setup`: Choose a tracker and confirm the `ttt init` options; if the team already shared its settings, configure only your own account.
- `decline`: Record that the project does not need ticket tracking; leave any existing workspace intact.
- `forget`: Clear the saved tracking decision without changing the workspace.
- `labels`: List, create, edit, or bind the workspace's GitHub or GitLab labels.
- `start`: Read the ticket and its latest handoff, claim it (optionally into a work order), and return a todo seed.
- `handoff`: Preview an evidence-checked handoff comment and post it after you confirm.
- `declare`: Preview and confirm a worker’s risk declaration without posting another handoff. Pass `risk` here or on `handoff`: `medium @ <sha40> | scope: checkout totals | signals: two payment routes`. Use the full commit ID. Declare again after every new commit; if review widened the feature, describe that change in `scope`. These writes require ttt 3.23.0 or later, which lists `risk-declaration` in `ttt capabilities --toon`.
- `pickup`: Read the latest declaration and handoff, and check its head and reviewed head against the remote branch, without claiming the ticket.
- `close`: Complete a standalone ticket, or close its work order after merge from the checkout that owns the order.

The setup dialog handles GitHub, GitLab, Linear, Trello, and local boards. If a newer ttt advertises another source (for example a future Plane or Forgejo provider), configure it using that ttt's own setup instructions. Ticket actions accept an already-configured source when `ttt capabilities` lists it and the required machine features are present. Its provider ID is retained in the status line and todo seed. This does not claim that current ttt releases support those example services or add their setup, label, or PR APIs here.

## Status and decisions

Pi's footer and the agent prompt show the tracker and target, your account, tickets in progress, and label status where applicable. Without a workspace, the line shows the setup state or saved decision.

Tracking decisions are stored outside the repository in `~/.pi/agent/team-work/projects.json`, or in `team-work/projects.json` under `$PI_CODING_AGENT_DIR` if set.

## Safety

Setup, handoff posts, risk declarations, and label changes require confirmation. Token values are never shown: `tokenEnv` takes only an environment variable name. All tracker writes go through ttt; other external commands only query Git or the tracker, including fetching a branch for `pickup`.
