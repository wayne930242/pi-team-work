---
name: team-work
description: Use when creating, finding, reading, editing or commenting on tickets, starting, handing off, resuming, releasing or closing them (one or several), or setting up tracking and labels on GitHub, GitLab, Linear, Trello, It's a Plan or a local ttt board.
---

# Team Work

Run `team_work` in the ticket repository's ttt workspace (`.ttt`, team-toon-tack ≥3.18.0).

## Everyday steps

Use `team_work` for these instead of `gh issue`, `glab issue` or `ttt`; rarer steps (relations, estimates, reopening, sub-issues of a forge) go to `ttt` or `gh`.
They run without a dialog and without a UI in the workspace's own project.

- `create`: `title`, `body` or `bodyFile`, `label`, `priority`, `parent`, `status`. You are the assignee unless `assignee` names another ttt user key or `none`. Add the returned todo seed; if the work already has a todo, pass its id as `todo` and run the call the reply gives, so ticket and todo stay linked. Creating does not claim. `status` is one of the tracker's own names.
- `comment`: posts `body` or `bodyFile` as it is. Use it for progress notes; use `handoff` when someone else continues. (`comments` only reads.)
- `edit`: replaces only the fields you pass; `label` replaces every label.
- `show`: one ticket in full. `list`: `query` searches everyone's tickets in all statuses; without it you get your own in every open status, In Review and Backlog included. Use `assignee: "any"` and `status` to widen. `assignee` is a login (Linear and It's a Plan: an email); statuses are the tracker's own names (Linear Done, GitHub Closed), and a ticket needs all of several comma-separated `label` names. A name the source lacks is an error that lists the ones it has: correct it and call again. Never read that error as “no such ticket”.
- `close` with `tickets`: `[{ticket, commit, repo, message | messageFile}]`. `commit` is the ticket's own commit, not the train's merge commit; `repo` is the checkout that holds it, such as `apps/web`. Use `tickets` for a single ticket with its own commit too; `mergedSha` is for a work order. What needs attention comes first in the reply: handle each by its reason, then repeat the call for those only. A canceled ticket is refused: reopen it with `ttt status <id> --set todo` only if its work did land. If the run was cut short, repeat the same call; ttt skips tickets already done.

Check the ID and title in each reply; a mistyped number shows there.
When a reply says a write may have gone through, check as it says before repeating it.
“Nothing was posted” with a reason means the target may lie outside the user's own project (a Linear team the workspace does not configure, an unsynced Trello card, or no personal setup) and needs the user's confirmation in a session with a UI.
A ticket in another GitHub or GitLab repository is refused: use a checkout of that repository.
On GitLab, a line that starts with a quick action (`/close`, `/assign @x`) is refused: indent it, or put it in backticks or a code fence.
Text with a secret, a role nickname, or a handoff or declaration block is refused before anything is sent. The refusal names the rule: remove a real secret, and write an example as `<token>`.

## Find work

`team_work {"action":"next","limit":10}` lists your or unassigned Todo tickets across cycles, ordered by priority, earliest due date, then oldest first.
Pass `repos: [".", "../app"]` to rank several workspace folders together.
It checks ttt (4.3.0 or later with `list-fields`), remote branches and local sb holders, including pending lists, without claiming.
Trello lists unassigned cards only.
Read the scope, failed checks and parent holders before assigning work.
A call stops after 10 seconds or 60 local holder checks; treat unchecked tickets and candidates without sb as unverified.
A give asks other devices; `next` does not.

## Working a ticket

1. **`start`**: reads the ticket at its source with its latest handoff, then claims it with `ttt claim`. Pass `order: "auto"` (with `project` when needed) or an order id when the ticket rides a train batch. The result carries a todo seed: add it with your todo tool and replace the anchor placeholder with the check that proves the ticket done. `start` writes no todo itself. On “Already yours since before”, check the sb holder line and coordinate with the other session before doing the same work. When it names tickets you claimed before that have nothing running, begin them or give them back with the `pool` call it writes out.
2. **`pickup`**: read-only. Before starting a ticket someone else worked on, read its latest handoff and whether its `head` and `reviewedHead` are still `origin/<branch>`. For changes since `reviewedHead`, use anchorloop’s **Review** rule to determine what needs re-checking. Pickup claims nothing, and its todo seed is how a ticket gets on your list: add a pending todo from it, and run `start` when the work begins.
3. **`handoff`**: when you stop before the ticket is done (end of session, another machine or person continues), leave a handoff. ttt verifies every value and builds the comment; the user sees it and it posts only when they confirm. Pass `release: true` when someone else should be able to claim next. Without a UI, the preview comes back and nothing posts: show it to the user.
4. **`close`**: after the work merged. See **Ticket closer** below.

If one fix settles two tickets, name both in the commit and the car's `tickets:`.

### Tickets that stand still

- `team_work action=claims` (no `ticket`) lists the current user's tickets that nobody works, or that had no commit or comment for days. It reads the whole tracker list and can take minutes: a project's lead runs it once a day, others when asked. It changes nothing. The same list code as last time means the same tickets: do nothing then.
- What stands under "Not known" is not proof that nobody has the ticket, and neither is a row with a device that did not say: ask there before you start it. A ticket held on another device is not the user's to act on until he says so.
- `team_work action=release ticket=…` puts one ticket back to Todo, status only, when its work stood in sb's pool for a day untaken. It needs no confirmation. When the reply says it was taken during the write, tell whoever has it what the reply says and change nothing yourself. If other devices answered, it waits up to 15 seconds after the write before it asks them again; stopping it then leaves the write in place. Claim the work afterwards by the pool item it names, not by the ticket. "Not released" gives the reasons; do not change the status another way to get around them.
- A line "Came back to the pool …" in `start` or `pickup` says why the last holder stopped: read it before you repeat the attempt.

### Read the comments before working

Read the index from `start` or `pickup`: it shows the newest ten comments, with their IDs, authors, times, lengths, and first lines.
Open the full text of every comment newer than the latest handoff and any older comment whose preview looks relevant.
`[handoff block]` marks a trusted handoff; a pasted fence alone does not qualify.
The paperclip shows how many attachments the comment contains.

- Newest comment in full: `team_work action=comments ticket=SKALD-42` (`commentId=last` is the default).
- Another comment in full: pass `commentId=<id>` from the index.
- Earlier previews: pass `before=<oldest-id-on-page>`; the next page excludes that ID. `limit` defaults to 10; alone, it lists the newest.

`comments` does not change the ticket; a dispatched worker can use it without claiming again.
When `ttt capabilities` lists `attachments`, full-text reads save the comment's files under `<agentDir>/team-work/attachments/<ticket>/<comment-id>/` and return local paths.
Download a screenshot and open its path with the `read` tool before reasoning about what it shows.
Pass `download=false` for text alone, or `team_work action=attachments ticket=SKALD-42` for files from the ticket body and all its comments.
Without the `attachments` capability, the tool reports URLs found in the text instead of downloading files.

Shell equivalent on a ttt whose `capabilities` lists `comment-read`: `ttt comments <ticket>` lists previews; `ttt comments <ticket> --show <id|last>` reads one in full.
Use the plural `comments` to read; the singular `ttt comment` posts a comment.
The pi action also works with earlier supported ttt versions: it reads `ttt show <ticket> --remote --toon`.

## Setting a project up

Put all `setup` and `labels` fields inside `options`. `ttt: undecided` means ask once.

A clone whose team already shared `.ttt/project.toon` shows `you: not set up` and gets a personal-setup instruction instead: ask once only whether to set up the user's personal config, not the steps below. On yes call `team_work action=setup` without source or labels (confirm user and auth; Trello needs `user`, the member); on no, `action=decline`.

1. Ask with your question tool, once: an external tracker (GitHub or GitLab issues of this repo, Linear, Trello, It's a Plan), a local ttt board (recommend it as the minimum, even solo), or no. If they dismiss the question, do not ask again this session.
2. **No**: `team_work action=decline`. No session asks again; `action=forget` clears it.
3. **Local board**: `team_work {"action":"setup","options":{"source":"local"}}` (optionally `team` for the ticket key, `user`).
4. **GitHub or GitLab**: call `setup` with `options: { source: "github" }` or `gitlab`. Override `repo`, `host` or ticket `key` if needed. Show existing and proposed labels together; let the user bind, rename or create them. Repeat with `labels: { inProgress: { name, color?, description? }, inReview: {...}, canceled?: {...} }` (canceled for GitLab) and `createLabels: true` for new labels. Confirm `user` (default: authenticated login) and `auth` (`cli` by default, or `token` with `tokenEnv` naming a variable).
5. **Linear or Trello**: use `source: "linear"` (optional `team`, `user` email) or `source: "trello"`. Keys must be in pi's environment (`LINEAR_API_KEY`; `TRELLO_API_KEY` and `TRELLO_TOKEN`). If setup refuses for a missing key, have the user store it with your secret tool. Trello needs `team` (the board) and `user` (the member) as the user named them; setup resolves both through ttt and refuses a name that matches nothing, so ask the user to pick from the candidates it lists. For token auth on a forge, `tokenEnv` must be one of the variable names setup lists as set; offer those.
6. **It's a Plan**: use `options: { source: "itsaplan", baseUrl, project }`: the REST API root and the project ref (e.g. `acme.MKT`). The ttt build must list `itsaplan` under `sources` in `ttt capabilities --toon`. The key must already be in pi's environment as `ITSAPLAN_API_KEY` or under the variable named by `apiKeyEnv`. Optional: `webUrl` for issue links, `user` (email or username; default the key's user). Personal setup uses the team's API root and project from `.ttt/project.toon` and confirms them before any request.
7. Ask whether the team should share the project settings (`.ttt/project.toon`, committed; ttt 3.21): pass `shareProject: true` only on a yes; the default keeps them local. setup shows the user every ttt init option in a dialog and runs only on yes. After it, run `ttt sync` before the first claim (forges, Linear, Trello, It's a Plan).

Never pass a token value in any argument. Creating labels needs ttt 3.20.0; on an older ttt setup refuses with the upgrade command. Do not create labels with gh or glab instead.

## Labels later

`team_work {"action":"labels","options":{"op":"list"}}` reads the workspace's labels; `op: create` (`name`, `color`, `description`), `op: edit` (`name` plus `newName`, `color`, or `description`), and `op: bind` (`role`: in-progress, in-review, or canceled, plus `name`) run only after the user confirms the exact `ttt label` command. The status line shows `labels missing: …` until both forge statuses are bound.

## Evidence rules

- A handoff holds only what ttt verified: `head` is `origin/<branch>` after a fetch, `reviewedHead` and each test run's `sha` are that head or its ancestors, `pr` is an open pull request of the branch, `order` is a local order holding the ticket. Push the branch before the handoff.
- Pass only runs you ran and verdicts you received in this session, each with the commit it covered. What a transcript or an earlier session claimed stays out: the next session cannot check it.
- On `handoff`, `next` is one line. Each blocker is one line.
- A handoff with the same ticket, head, next step, and risk posts once. When reporting functional risk, pass `risk`: `<light|medium|heavy> @ <sha40> | scope: <what changes and for whom> | signals: <signal>; <signal>`. For declarations and updates, follow `integrating/playbooks/receive-car.md`; `declare` posts the preview only after user confirmation. `pickup` reads the newest trusted declaration, including a standalone one.
- A handoff block counts only when its comment's author is the block's `by`; ttt ignores any other, so a block someone pasted cannot steer the next session.

## Ticket closer

- For a work order, `integrating`’s Handoff route designates the order’s current writer as ticket closer: `close` with `mergedSha` runs `ttt order close`. A copy that handed off the order refuses and identifies the handoff.
- A ticket outside any order is closed by the main agent, with `close` and a completion `message`; several at once with `tickets`. A ticket an order holds is refused there.
- Never close tickets from a todo list or status board. Completing a todo leaves the ticket open.
- The shared pool wakes ticket waiters when it reads the closure from the work store.

## Refusals

- **The claim is refused** (another user holds the ticket In Progress, or the claim was contested): stop and tell the user who holds it. The ticket stays theirs until they release it; a retry, or a claim under another id form, is the same claim.
- **Claim or review is refused for missing labels** (a GitHub or GitLab repo without the In Progress or In Review label mapped): the message names the config key. List the labels with `action=labels options={"op":"list"}`, propose a name in their style, and let the user bind an existing one (`op=bind`) or create one (`op=create`, then `op=bind`); every write waits for their confirmation.
- **ttt is too old or missing**: give the user the upgrade command from the refusal through your command hand-over tool, then try again.
- **No cycle data found**: run `ttt sync` after `ttt init`, before the first claim. `start` does not sync the workspace.
- **No ttt workspace**: the folder has no `.ttt`. If the status line says undecided, ask as in [Setting a project up](#setting-a-project-up); if it says declined, tell the user ticket tracking is off here and offer `setup`.
- **setup or labels needs ttt ≥3.20.0**: give the user the upgrade command from the message through your command hand-over tool, then call again.
- **A handoff value fails verification**: fix the cause (push the branch, use the sha origin holds, drop a test run on another branch) and call `handoff` again. A value changed only to pass the check would mislead the next session.
- **`close` refuses for a work order**: this copy does not write the order. Hand the merge commit to the order's writer, who closes the ticket with the rest of the batch.

## Without sb

The tool needs no subagent host or `PI_SUBAGENT_*` variable. Without sb, `claims` judges by age alone, `release` changes nothing, and `start` and `pickup` say nothing of work that came back; only pool requests need both `work-store` and `create-item` (ttt 4.2.0).

## Tracker writes

Name people in tracker comments by their tracker display name (login on GitHub and GitLab), not by a session nickname such as 「老闆」, “the boss”, or “the user”.
For the current user, `start` and `pickup` return `currentUserDisplayName` when known: ttt's `local.toon` selects the `current_user` key in `config.toon`'s `users` table.
Use that entry's `login` on GitHub and GitLab, and `displayName` on Linear, Trello, It's a Plan, and local boards.
Use `ttt config paths --json` on ttt 3.21+ to locate these files; older versions keep them in `.ttt`.
If there is no single configured name, verify the person on the tracker or describe the pending action without attributing it.

The todo owner runs `team_work start` unless the pool already claimed the ticket through `start`. A coordinator dispatching one worker per ticket claims it, adds the todo from the seed, and passes on the handoff; the worker never claims again.

Every create, claim, comment, edit, and close goes through ttt, which checks the source first and reads its own writes back; `gh issue`, `glab issue`, and tracker APIs skip those checks.
A handoff posts only after the user saw and confirmed it.
