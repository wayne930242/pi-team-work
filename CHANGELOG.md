# Changelog

## 0.11.1

- The tickets in progress are now shown only in pi's footer, no longer in the system prompt. Each time one was started or closed, the prompt changed and the provider read the whole conversation again at full price (365 times in three days on one computer). To see them, an agent calls `team_work` with `action: "list"`.

- 進行中的任務現在只顯示在 pi 的頁尾，不再放進系統提示。以前每開始或結束一張，提示就跟著改變，模型服務便以全價重讀整段對話（一台電腦三天內 365 次）。代理要看時，用 `team_work` 的 `action: "list"`。

## 0.11.0

- `team_work` keeps everyday ticket operations in its description. Use `action: "help"` with an optional `topic` for the details.
- To search all statuses, use `query` without `status`. Use `assignee: "any"` for everyone. The tool now rejects `*` and `all` in these filters.
- `release` now refuses handoff fields instead of discarding them. To pass unfinished work to someone else and give up the claim, use `handoff` with `release: true`.

- `team_work` 的說明保留常用操作。要查細節，請用 `action: "help"`，也可以用 `topic` 指定主題。
- 要搜尋所有狀態的任務，請填 `query`，省略 `status`。要查所有人的任務，請用 `assignee: "any"`。這兩個篩選欄位不再接受 `*` 或 `all`。
- `release` 收到交接欄位時，現在會拒絕執行，不會再略過交接內容。要交接未完成的工作並放棄認領，請用 `handoff` 加上 `release: true`。

## 0.10.1

- On GitLab, closing a single ticket needs ttt 4.4.0, as `comment` does, so that a line such as `/reopen` in the message is refused, not run. A close through a work order does not.
- Error messages no longer show a token that stands before an encoded `@` (`%40`), after a slash in the password, or in the query string of a remote's URL.
- A value after `API key:` or `access key` with a space is refused as a secret. A ticket ID (`token: MP-12345`) and a path that starts with `~/` pass.

- 在 GitLab 上，單張 `close` 和 `comment` 一樣需要 ttt 4.4.0；說明中若有 `/reopen` 這類的行，會拒絕而不會執行。透過工單結案則不需要。
- 遠端網址中的權杖若在編碼過的 `@`（`%40`）之前、密碼的斜線之後，或在查詢字串裡，錯誤訊息現在也不會顯示。
- `API key:` 和 `access key` 這種中間有空格的名稱，後面的值現在也會當成機密拒絕。任務代號（`token: MP-12345`）和以 `~/` 開頭的路徑不受影響。

## 0.10.0

- New actions for everyday steps: `create`, `comment`, `edit`, `show` and `list`. `create` returns a todo seed, or the call that links an existing todo.
- `close` takes several `tickets`, each with its own commit, repository and message or message file, claimed or not. What needs attention is listed first and does not stop the others. The work-order route is unchanged.
- Creating, commenting, editing and closing need no dialog in your own project and work without a UI. A Linear ticket of a team the workspace does not configure, a Trello card outside its synced cards, or a clone without your personal setup still asks; so does `create` under such a parent. Single `close` now asks in those cases as well.
- Text with a credential is refused before anything is posted, in handoffs too: private keys, known token formats, URLs with a password, `Authorization` headers, `NAME_TOKEN=value`, `password: value` in any case, and the values of secret environment variables. The refusal names the rule, not the value.
- Text that holds a handoff or declaration block is refused; only `handoff` and `declare` post one, after you confirm.
- The nickname check refuses “the boss” and 「老闆」 only where they mean a person, so a game's boss can be written about.
- Closing says when the ticket was already done and whether the message was posted. A write cut short says it may have gone through.
- `comments` now takes `commentId`, and `before` or `limit` lists previews; `comment` and `list` still work there.
- The tool description and schema together stay under 5,000 characters.
- A ticket can be named by its Linear issue URL, and one that starts with `-` is refused.
- On GitLab, text with a line that GitLab would run as a quick action, such as `/close`, is refused.
- Error messages from git no longer show the user, password or token of a remote's URL.
- `list`, `close` with `tickets` and label edits need ttt 4.4.0; `create`, `comment` and other edits need 3.22.0, or 4.4.0 on GitLab when they post a `body`.

- 新增日常操作 `create`、`comment`、`edit`、`show` 和 `list`。`create` 會回傳建立待辦項目所需的資料，或把任務連到現有待辦的指令。
- `close` 可用 `tickets` 一次結束多張任務，每張各附提交、儲存庫和說明（或說明檔），沒有人認領過的也可以。需要處理的會先列出，不影響其他張。工單的結案方式不變。
- 在自己的專案裡建立、留言、修改和結案都不需確認，沒有介面時也能執行。Linear 任務的團隊不在工作區設定裡、Trello 卡片沒有同步過，或專案副本還沒完成個人設定時，仍會先問你；用 `create` 在這類母任務下建立任務也一樣；單張 `close` 遇到這些情況現在也會問。
- 文字中若有機密，張貼前就會拒絕，交接留言也一樣。檢查範圍包括私鑰、已知格式的權杖、帶密碼的網址、`Authorization` 標頭、`NAME_TOKEN=value`、`password: value`（不分大小寫）和機密環境變數的值。拒絕訊息只寫出規則，不寫出內容。
- 文字中若有交接或風險申報區塊也會拒絕。只有 `handoff` 和 `declare` 能在你確認後張貼這些區塊。
- 「老闆」和「the boss」只有在指真人時才會拒絕，談到遊戲裡的 boss 不受影響。
- 結案時會說明任務是否早已完成、說明有沒有貼出。寫入若中途停止，會提醒可能已經生效。
- `comments` 改用 `commentId` 指定留言，傳入 `before` 或 `limit` 就會列出摘要；原本的 `comment` 和 `list` 仍可使用。
- 工具說明和參數定義合計不超過 5,000 字元。
- 可以用 Linear issue 網址指定任務；以 `-` 開頭的任務代號會遭拒。
- 在 GitLab 上，文字若有會被當成快速操作執行的行（例如 `/close`）就會拒絕。
- git 的錯誤訊息不再顯示遠端網址裡的帳號、密碼或權杖。
- `list`、搭配 `tickets` 的 `close` 和標籤修改需要 ttt 4.4.0；`create`、`comment` 和其他修改需要 3.22.0，在 GitLab 上張貼 `body` 時則需要 4.4.0。

## 0.9.0

- `next` lists available Todo tickets across cycles and workspaces by priority, due date and age. It checks remote branches and local pi-straw-boss holders without claiming anything. Requires ttt 4.3.0 or later with `list-fields`.
- `next` checks shared tickets across repositories, names skipped sources and parent holders, and lists only unassigned Trello cards. A call has 10 seconds and at most 60 local holder checks.
- `start` keeps ttt warnings but no longer repeats the title, URL, next step or pool return outside the todo seed.
- When ttt reports `reclaimed: true`, `start` says the ticket was already yours and reports who pi-straw-boss sees working on it.
- `setup` and `labels` now take their fields in `options`, validated when called. The tool description and schema together stay under 6,600 characters.

- 新增唯讀的 `next`，跨週期和工作區查詢可動工的 Todo 任務，依優先序、期限和建立時間排序。它會查遠端分支和本機 pi-straw-boss 的持有紀錄，不會認領任務。需要 ttt 4.3.0 以上版本的 `list-fields` 功能。
- `next` 會跨儲存庫核對同一張任務，列出沒查的來源和母任務持有人。Trello 只查未指派的卡片。每次限時 10 秒，最多查 60 次本機持有人。
- `start` 保留 ttt 警告，標題、網址、下一步和工作交回紀錄只列在待辦資料裡。
- ttt 回傳 `reclaimed: true` 時，`start` 會提醒你這張任務原本就在你名下，並列出 pi-straw-boss 查到的持有人。
- `setup` 和 `labels` 的欄位改放在 `options`，呼叫時才驗證。工具說明和參數定義合計不超過 6,600 字元。

## 0.8.0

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
