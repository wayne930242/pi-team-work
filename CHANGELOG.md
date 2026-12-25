# Changelog

## Unreleased

- New read-only `claims` action: your tickets that stand still. It lists In Progress tickets without an owner or without work for 3 days, In Review tickets with no car, owner or activity for 7 days, and Done tickets whose own checklist has open boxes. A device that did not answer is named and never counts as “no owner”; a long list is asked in batches, oldest claims first. It needs ttt 3.22.0; owners and cars need pi-straw-boss.
- New `release` action: one ticket from In Progress back to Todo, status only, when its work stood in pi-straw-boss's pool for a day and nobody has it. Anything that cannot be read keeps the ticket as it is. It reads again after the write, with a new question to the other devices, and names whoever took the ticket meanwhile. A remote other than origin that does not answer, and from which no branch of the ticket was ever fetched, is named and left out.
- `pickup` returns the todo seed, so a ticket can go on a list without a claim.
- `start` and `pickup` say when and why work was given back to the pool. `start` also names tickets this session claimed before that have no worker and no car, with the call that gives them back; this needs a pi-straw-boss with `owner --here`.
- `start`, `pickup` and `claims` run `ttt sync` once a day per project when ttt lists `work-store`.

- 新增唯讀的 `claims`：列出你名下停滯的任務，包括沒有人在做或 3 天沒有進展的 In Progress、7 天沒有動靜也沒有人負責的 In Review，以及核對清單還有未勾選項目的 Done。需要 ttt 3.22.0；沒有回答的裝置會寫出名稱，不會當成沒有人負責；清單很長時分批詢問，認領最久的優先。負責人與合併列車的資料需要 pi-straw-boss。
- 新增 `release`：工作交回 pi-straw-boss 工作池滿一天仍沒有人接手時，把任務從 In Progress 移回 Todo，只改狀態。有任何資料讀不到，任務就維持原狀。寫入後會再讀一次，也重新詢問其他裝置，寫出是否有人剛好接手。origin 以外的遠端沒有回應，而且從沒擷取過這張任務的分支時，會寫出名稱並略過。
- `pickup` 會回傳建立待辦項目所需的資料，不必認領就能先排進清單。
- `start` 和 `pickup` 會說明工作交回工作池的時間和原因；`start` 也會列出這個工作階段先前認領、但沒有人在做也沒有排進合併列車的任務，並附上交回的指令；這需要 `owner` 支援 `--here` 的 pi-straw-boss。
- ttt 提供 `work-store` 時，`start`、`pickup` 和 `claims` 每天會替每個專案執行一次 `ttt sync`。

## 0.7.0

- With `work-store` and `create-item` (ttt 4.2.0), the shared pool can refuse a claim before `ttt claim`, claim a ticket through `start`, or create a ticket from an existing item without changing its ID.
  Creation omits `-p` only when the source reports `priorities: false`, as GitHub and GitLab do.
- `start` and `pickup` can read `ticket.priority` from `ttt show <id> --remote --toon`, but ttt 4.2.0 does not yet return it.
  Ordinary actions still support ttt 3.18.0 or later.

- ttt 提供 `work-store` 和 `create-item`（4.2.0 版）時，共用工作池可在 `ttt claim` 執行前拒絕認領、透過 `start` 認領任務，或用既有項目建立任務並保留項目 ID。
  只有來源回報 `priorities: false`（如 GitHub 和 GitLab）時，建票才會省略 `-p`。
- `start` 和 `pickup` 可從 `ttt show <id> --remote --toon` 讀取優先序，但 ttt 4.2.0 尚未回傳 `ticket.priority`。
  一般操作仍支援 ttt 3.18.0 以上版本。

## 0.6.1

- The skill and tool texts follow the anchorloop work contract: the re-review after a pickup and the risk re-declaration follow pi-anchorloop 3.15.0 (`Review`, `integrating/playbooks/receive-car.md`), and the ticket closer is the work order's current writer, as anchorloop's Handoff route names. No behaviour change.

## 0.6.0

- `start` and `pickup` show an index of the ticket's 10 newest comments (id, author, time, length, preview, a handoff marker that follows ttt's trust rule, and an attachment count 📎) instead of whole bodies.
- New read-only `comments` action: the latest comment by default, one by `comment` id, or a page with `list: true`, `before` and `limit`. Reading a full comment downloads its attachments through ttt into `<agentDir>/team-work/attachments/<ticket>/<comment-id>/` and returns local paths (`download: false` reads text only). A file that cannot be downloaded is listed with its reason, and the comment text still comes back.
- New read-only `attachments` action: the attachments of the ticket body and every comment.
- Comment reading needs a ttt whose `capabilities` list `comment-read`, and downloads need `attachments` (ttt 3.25.0). With an older ttt the actions read from `ttt show --remote` and list attachment URLs without downloading.

## 0.5.2

- Tracker text names people by their tracker name. `start` and `pickup` return the current user's name from the ttt workspace (Linear, Trello and local boards: display name; GitHub and GitLab: login), and `handoff`, `declare` and `close` refuse free text containing 「老闆」 or "the boss" before the preview, suggesting the name when known.

## 0.5.1

- The skill now says who runs `start` when a coordinator dispatches one worker per ticket: whoever owns the ticket's todo. The coordinator starts each ticket, adds the todo from the seed, and passes the handoff in the worker's brief; the worker neither runs `start` nor claims again.

## 0.5.0

- `handoff` accepts the worker’s `risk`; `declare` previews a replacement declaration and posts it only after confirmation. Both require ttt’s `risk-declaration` capability (ttt 3.23.0). `pickup` shows the latest declaration even without a handoff.

## 0.4.0

- The status line reads ttt 3.21's layout, where personal `config.toon` and `local.toon` live in the user config folder and the repo's `.ttt/` keeps `project.toon` (when shared), `cache.toon`, and `cycle.toon`. It asks `ttt config paths --json` where the files are, only when `ttt --version` reports 3.21 or later, and at most once per folder. It asks again only when the workspace, the ttt binary, `TOON_DIR`, `TTT_CONFIG_HOME`, or the layout in `.ttt` or your personal folder changes, or after a setup ran; never every turn. A shared `project.toon` gives the source, target, and team; your `local.toon` gives the user. An older ttt or a legacy `.ttt/` layout is read as before.
- setup shows where your personal settings go and whether project settings are shared, and passes `--share-project` or `--no-share-project` (ttt 3.21). Settings stay local unless you set `shareProject: true`; an already shared project stays shared.
- In a clone whose team shared `.ttt/project.toon`, the agent offers only your personal setup. setup then runs ttt's personal init with your user and auth plus the shared target for ttt's pin, and passes no label, key, or share flag. The confirmation names the target and the host your credentials go to. A shared Linear team or Trello board needs ttt 3.21.1, and so does a Linear or Trello setup with `shareProject: true`; such a Linear setup needs `team`. setup reads `project.toon` once and decides from that reading, then reads it again just before ttt runs: a file that appeared, changed, or went while you confirmed stops the run.
- The local board key in setup's confirmation now matches what ttt makes: the first three letters of the folder name, an existing board's key, or the key you named.
- setup's overwrite check (`--force`) looks at your personal config wherever ttt keeps it. Its git check requires every ttt file inside the checkout to be ignored, `.ttt/project.toon` too unless the project is shared.
- setup reads ttt's features from `ttt --version`, never from `init --help`, which loads `.env` and prepares Linear OAuth. Every value is trimmed and checked first, then passed as a single `--flag=value`. The decision record keeps the workspace and personal folders that ttt reports.

## 0.3.0

- In a project with no ttt workspace and no recorded decision, the agent asks you once whether you want ticket tracking: GitHub or GitLab issues, Linear, Trello, a local ttt board, or none. Your answer is stored per project in `~/.pi/agent/team-work/projects.json`, outside the repository, and later sessions don't ask again. Subagents and non-interactive runs are never asked.
- New `team_work action=setup` runs `ttt init` non-interactively once you confirm the options it shows (source, repo, user, labels, auth). On GitHub and GitLab it first lists the repo's labels and proposes new names in their style, so you can bind existing labels or create new ones. Creating labels uses `ttt init --create-labels` and needs ttt 3.20.0. No argument ever holds a token value. `tokenEnv` must name a variable that is set, and input that looks like a token or equals a credential's value is refused without being echoed. The workspace is where ttt puts it (`$TOON_DIR` or `$LINEAR_TOON_DIR`, resolved against the session folder, or `.ttt`). The confirmation shows its absolute path, and every later ttt call uses the same path. For Trello, setup resolves the board and member through ttt 3.20.0 first, refuses a name that matches nothing, and runs init by the confirmed ids.
- New `action=decline` and `action=forget` record a "no" or clear the decision.
- New `action=labels` lists, creates, edits, and binds forge labels through `ttt label` (ttt 3.20.0). Every write waits for your confirmation.
- Each run's system prompt, and pi's footer, carry one ttt status line, such as `ttt: github owner/repo · you: login · in progress: 2 (KEY-1, KEY-2) · labels ok`. It is read from the local `.ttt/` files alone, with no network call and no ttt run, and every value taken from those files is encoded and capped before it reaches the prompt.
- `ticket` is now required only for the ticket actions: start, handoff, pickup, and close.

## 0.2.0

- `team_work start` now includes the ticket ID and, when available, the tracker in the todo seed’s `metadata`. Tools can identify ticket-bound todos without parsing their titles.
