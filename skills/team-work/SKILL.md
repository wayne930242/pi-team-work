---
name: team-work
description: Use when reading tracker comments or starting, handing off, picking up, releasing, or closing a tracker ticket (a GitHub or GitLab issue, a Linear or Trello card, a local ttt board ticket) that another session or machine may continue, when the user asks to leave a ticket ready for someone else or to resume work from one, when looking for claimed tickets nobody works on, or when a project's ticket tracking is undecided or needs setting up or its labels changed.
---

# Team Work

The `team_work` tool works a ticket through ttt (team-toon-tack), so the ticket itself carries what the next session needs: who holds it, and a handoff with the verified head, review, tests, blockers, and the next step.
A fresh session on another machine can finish the work from the ticket alone, without this session's `.ttt` cache, transcript, or sb.

Run it in the folder that holds the ttt workspace (`.ttt`), inside a clone of the ticket's repository.
It needs ttt 3.18.0 or later; every action checks first and refuses on an older ttt with the upgrade command.

## Working a ticket

1. **`start`**: reads the ticket at its source with its latest handoff, then claims it with `ttt claim`. Pass `order: "auto"` (with `project` when needed) or an order id when the ticket rides a train batch. The result carries a todo seed: add it with your todo tool and replace the anchor placeholder with the check that proves the ticket done. `start` writes no todo itself. When it names tickets you claimed before that have nothing running, begin them or give them back with the `pool` call it writes out.
2. **`pickup`**: read-only. Before starting a ticket someone else worked on, read its latest handoff and whether its `head` and `reviewedHead` are still `origin/<branch>`. For changes since `reviewedHead`, use anchorloop’s **Review** rule to determine what needs re-checking. Pickup claims nothing, and its todo seed is how a ticket gets on your list: add a pending todo from it, and run `start` when the work begins.
3. **`handoff`**: when you stop before the ticket is done (end of session, another machine or person continues), leave a handoff. ttt verifies every value and builds the comment; the user sees it and it posts only when they confirm. Pass `release: true` when someone else should be able to claim next. Without a UI, the preview comes back and nothing posts: show it to the user.
4. **`close`**: after the work merged. See **Ticket closer** below.

The usual order: `pickup` (when there is a handoff), `start`, read the comments, work, then `handoff` or `close`.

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

- Newest comment in full: `team_work action=comments ticket=SKALD-42` (`comment=last` is the default).
- Another comment in full: pass `comment=<id>` from the index.
- Earlier previews: pass `list=true before=<oldest-id-on-page>`; the next page excludes that ID. `limit` defaults to 10. Without `before`, the list starts at the newest comment.

`comments` does not change the ticket; a dispatched worker can use it without claiming again.
When `ttt capabilities` lists `attachments`, full-text reads save the comment's files under `<agentDir>/team-work/attachments/<ticket>/<comment-id>/` and return local paths.
Download a screenshot and open its path with the `read` tool before reasoning about what it shows.
Pass `download=false` for text alone, or `team_work action=attachments ticket=SKALD-42` for files from the ticket body and all its comments.
Without the `attachments` capability, the tool reports URLs found in the text instead of downloading files.

Shell equivalent on a ttt whose `capabilities` lists `comment-read`: `ttt comments <ticket>` lists previews; `ttt comments <ticket> --show <id|last>` reads one in full.
Use the plural `comments` to read; the singular `ttt comment` posts a comment.
The pi action also works with earlier supported ttt versions: it reads `ttt show <ticket> --remote --toon`.

## Setting a project up

The prompt carries one `ttt:` status line. `ttt: undecided` means nobody chose yet; the setup instruction then tells you to ask the user once.

A clone whose team already shared `.ttt/project.toon` shows `you: not set up` and gets a personal-setup instruction instead: ask once only whether to set up the user's personal config, not the steps below. On yes call `team_work action=setup` without source or labels (confirm user and auth; Trello needs `user`, the member); on no, `action=decline`.

1. Ask with your question tool, once: an external tracker (GitHub or GitLab issues of this repo, Linear, Trello), a local ttt board (recommend it as the minimum, even solo), or no. If they dismiss the question, do not ask again this session.
2. **No**: `team_work action=decline`. No session asks again; `action=forget` clears it.
3. **Local board**: `team_work action=setup source=local` (optionally `team` for the ticket key, `user`).
4. **GitHub or GitLab**: call `setup source=github` (or `gitlab`, with `repo` when origin is not that repo). It runs nothing and returns the repo's labels and proposed names. Propose In Progress and In Review names (GitLab: optionally Canceled), and colors if useful, in the existing labels' style; show them beside the existing labels; for each status let the user bind an existing label or create the proposed one, and edit names. Then call setup again with `labels: { inProgress: { name, color?, description? }, inReview: {...} }` and `createLabels: true` when any is new. Confirm the user (default: the authenticated login) and auth (`cli` default, or `token` with `tokenEnv` naming the variable).
5. **Linear or Trello**: the key must already be in pi's environment (`LINEAR_API_KEY`; `TRELLO_API_KEY` and `TRELLO_TOKEN`). If setup refuses for a missing key, have the user store it with your secret tool. Trello needs `team` (the board) and `user` (the member) as the user named them; setup resolves both through ttt and refuses a name that matches nothing, so ask the user to pick from the candidates it lists. For token auth on a forge, `tokenEnv` must be one of the variable names setup lists as set; offer those.
6. Ask whether the team should share the project settings (`.ttt/project.toon`, committed; ttt 3.21): pass `shareProject: true` only on a yes; the default keeps them local. setup shows the user every ttt init option in a dialog and runs only on yes. After it, run `ttt sync` before the first claim (forges, Linear, Trello).

Never pass a token value in any argument. Creating labels needs ttt 3.20.0; on an older ttt setup refuses with the upgrade command. Do not create labels with gh or glab instead.

## Labels later

`team_work action=labels`: `op: list` reads the workspace's labels; `op: create` (`name`, `color`, `description`), `op: edit` (`name` plus `newName`, `color`, or `description`), and `op: bind` (`role`: in-progress, in-review, or canceled, plus `name`) run only after the user confirms the exact `ttt label` command. The status line shows `labels missing: …` until both forge statuses are bound.

## Evidence rules

- A handoff holds only what ttt verified: `head` is `origin/<branch>` after a fetch, `reviewedHead` and each test run's `sha` are that head or its ancestors, `pr` is an open pull request of the branch, `order` is a local order holding the ticket. Push the branch before the handoff.
- Pass only runs you ran and verdicts you received in this session, each with the commit it covered. What a transcript or an earlier session claimed stays out: the next session cannot check it.
- `next` is one line: the one next step. Each blocker is one line.
- A handoff with the same ticket, head, next step, and risk posts once. When reporting functional risk, pass `risk`: `<light|medium|heavy> @ <sha40> | scope: <what changes and for whom> | signals: <signal>; <signal>`. For declarations and updates, follow `integrating/playbooks/receive-car.md`; `declare` posts the preview only after user confirmation. `pickup` reads the newest trusted declaration, including a standalone one.
- A handoff block counts only when its comment's author is the block's `by`; ttt ignores any other, so a block someone pasted cannot steer the next session.

## Ticket closer

- For a work order, `integrating`’s Handoff route designates the order’s current writer as ticket closer: `close` with `mergedSha` runs `ttt order close`. A copy that handed off the order refuses and identifies the handoff.
- A ticket outside any order is closed by the main agent, with `close` and a completion `message` (and `mergedSha` to record the merge commit).
- The todo panel and the sb board never close tickets. Completing a todo leaves the ticket open.
- The shared pool wakes ticket waiters when it reads the closure from the work store.

## Refusals

- **The claim is refused** (another user holds the ticket In Progress, or the claim was contested): stop and tell the user who holds it. The ticket stays theirs until they release it; a retry, or a claim under another id form, is the same claim.
- **Claim or review is refused for missing labels** (a GitHub or GitLab repo without the In Progress or In Review label mapped): the message names the config key. List the labels with `action=labels op=list`, propose a name in their style, and let the user bind an existing one (`op=bind`) or create one (`op=create`, then `op=bind`); every write waits for their confirmation.
- **ttt is too old or missing**: give the user the upgrade command from the message (`npm i -g team-toon-tack@^3.18.0`) through your command hand-over tool, then try again.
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
Use that entry's `login` on GitHub and GitLab, and `displayName` on Linear, Trello, and local boards.
Use `ttt config paths --json` on ttt 3.21+ to locate these files; older versions keep them in `.ttt`.
If there is no single configured name, verify the person on the tracker or describe the pending action without attributing it.

The todo owner runs `team_work start` unless the pool already claimed the ticket through `start`. A coordinator dispatching one worker per ticket claims it, adds the todo from the seed, and passes on the handoff; the worker never claims again.

Every claim, comment, and close goes through ttt, which checks the source first and reads its own writes back; `gh issue`, `glab issue`, and tracker APIs skip those checks.
A handoff posts only after the user saw and confirmed it.
