# pi-team-work

[English](README.md)

pi-team-work 為 [pi](https://pi.dev) 提供 `team_work` 工具，透過 [ttt（team-toon-tack）](https://github.com/wayne930242/team-toon-tack) 處理 GitHub、GitLab、Linear、Trello、It's a Plan 和本機看板的任務，日常的建立、搜尋、留言、修改和結案都包含在內。交接留言記在任務上，包含分支、提交、驗證結果和下一步，讓另一個工作階段能從儲存庫的副本接手。

## 安裝

```bash
npm install -g team-toon-tack@^4.4.0
pi install npm:pi-team-work
```

依本文設定請使用 ttt 3.21.0 以上版本。若要建立或使用 Linear 或 Trello 的共用專案設定，請使用 ttt 3.21.1 以上版本。

在專案的工作目錄啟動 pi。用 `setup` 建立 ttt 工作區；若團隊已共用 `.ttt/project.toon`，則只需完成個人設定。

### It's a Plan

請使用在 `ttt capabilities --toon` 的 `sources` 欄位列出 `itsaplan` 的 ttt 版本。
若要建立新工作區，請呼叫 `team_work {"action":"setup","options":{"source":"itsaplan","baseUrl":"https://plan.example.com/api","project":"acme.MKT"}}`，並換成自己的 REST API 根網址和專案識別碼（`<team>.<KEY>`）。
在 pi 的環境中設定 `ITSAPLAN_API_KEY`；若金鑰已存於其他環境變數，請用 `apiKeyEnv` 指定變數名稱。
也可用 `webUrl` 指定任務連結所用的網頁網址，或用 `user` 指定專案成員的電子郵件或使用者名稱。

若團隊已共用 `.ttt/project.toon`，請省略來源、API 根網址和專案識別碼。
設定時會先請你確認檔案中的 API 根網址和專案，ttt 才會傳送 API 金鑰。

## 操作

- `setup`：選擇任務追蹤來源，確認 `ttt init` 的選項；若團隊已有共用設定，只設定自己的帳號。
- `decline`：記錄這個專案不需要追蹤任務，保留既有工作區。
- `forget`：清除已儲存的追蹤決定，不更動工作區。
- `labels`：列出、新增、編輯或綁定工作區的 GitHub 或 GitLab 標籤。
- `create`：建立任務，沒有指定時指派給你自己。回覆會附上建立待辦項目所需的資料；若傳入現有待辦的 ID，則會把任務連到那個待辦。
- `comment`：用 `body` 或 `bodyFile` 張貼留言，例如進度說明。
- `edit`：修改任務的標題、描述、標籤或優先序。
- `show`：閱讀單張任務全文，附上最新交接和留言摘要。
- `list`：搜尋任務，可依狀態、標籤、指派對象和優先序篩選，也查得到已結束的任務。
- `next`：找出可以動工的 Todo 任務，不認領。
- `start`：動工時才認領任務，可納入工單。回覆會列出認領前的狀態、已知的優先序、警告、最新交接、留言索引和建立待辦項目所需的資料。標題和網址只列在待辦資料裡。
- `handoff`：預覽已核對驗證資料的交接留言，確認後才張貼。
- `declare`：預覽並確認工作者的風險申報，不必為此再貼一份交接。`declare` 和 `handoff` 都接受 `risk`，例如 `medium @ <sha40> | scope: 結帳金額 | signals: 兩條付款路由`。請填入完整的提交識別碼。pi-team-work 採用 pi-anchorloop 3.15.0 以上版本的規則：程式碼審查看 `anchorloop` 技能的 **Review** 一節，風險補申報看 `integrating/playbooks/receive-car.md`。申報需要 ttt 3.23.0 以上，它的 `ttt capabilities --toon` 會列出 `risk-declaration`。
- `pickup`：讀取最新申報和交接，比對交接與審查所記錄的提交是否仍是遠端分支的最新提交，不認領任務。它也會回傳建立待辦項目所需的資料，可以先排進清單，之後再認領。
- `comments`：閱讀單則留言全文或列出留言摘要，不會認領任務或張貼留言。
- `attachments`：將任務內文和所有留言的附件下載到本機 pi 代理目錄，不更動任務。
- `claims`：列出你名下停滯的任務，不更動任何一張。詳見[停滯的任務](#停滯的任務)。
- `release`：任務的工作已經交回、又放了一天沒人接手時，把它從 In Progress 移回 Todo。
- `close`：結束一張或多張獨立任務；若任務屬於工單，合併後由負責寫入該工單的工作副本結單。

範例見[日常操作](#日常操作)。

把 `setup` 和 `labels` 的欄位放在 `options` 裡，例如 `{"action":"setup","options":{"source":"local","team":"APP"}}` 或 `{"action":"labels","options":{"op":"list"}}`。
完整欄位見 [team-work 技能](skills/team-work/SKILL.md#setting-a-project-up)。

ttt 回傳 `reclaimed: true`，表示這張任務原本就在你名下，狀態已是 In Progress。
這時 `start` 會透過 pi-straw-boss 查本機和其他裝置上有誰在做，查不到時會說明。
請先核對，避免重複動工。

`start` 和 `pickup` 會列出最近十則留言，每則附上 ID、作者、時間、字數和首行預覽。
動手前，先讀完最新一次交接後的留言；更早的留言若看來與任務有關，也要打開全文。
用 `team_work action=comments ticket=SKALD-42` 可讀取最新留言（預設為 `commentId=last`），指定 `commentId=<id>` 則可讀取該則全文。
留言旁的迴紋針數字是附件數量。若 ttt 提供 `attachments` 功能，讀取全文時也會下載附件並列出本機路徑；只要文字可傳入 `download=false`。
舊版 ttt 不下載檔案，工具會改列文字中的網址。
往前翻頁時，將這一頁最舊的留言 ID 填入 `before=<id>`；每頁預設十則，可用 `limit` 調整。只傳 `limit` 會列出最新的幾則。

任務留言提到人時，請用對方在看板上的顯示名稱；GitHub 和 GitLab 則用登入名稱。
工作區設有單一使用者且能查到名稱時，`start` 和 `pickup` 會在 `currentUserDisplayName` 回傳這個名稱。
會張貼文字的操作都先檢查內容。有下列情況就拒絕，不會預覽或張貼：

- 用「老闆」或「the boss」稱呼真人，例如「等老闆確認」。遊戲裡的 boss 不受影響。
- 含有機密：私鑰、常見格式的權杖、帶密碼的網址、`Authorization` 標頭、`NAME_TOKEN=value`、`password: value`（不分大小寫），或名稱像權杖、金鑰、密碼的環境變數值。拒絕訊息只寫出符合哪條規則，不會重複機密內容。`<token>` 這類佔位文字、`op://` 參照，以及密碼與帳號相同的網址可以通過。
- 含有交接或風險申報區塊，因為之後的工作階段會信任這些內容。請改用會先請你確認的 `handoff` 或 `declare`。

## 日常操作

```json
{"action":"create","title":"擲骰漏算修正值","body":"重現步驟：…","label":"bug","todo":12}
{"action":"comment","ticket":"SKALD-42","body":"解析器完成，接著做介面。"}
{"action":"list","query":"地圖標記","status":"Closed","limit":20}
{"action":"close","tickets":[
  {"ticket":"MP-1","commit":"abc1234","repo":"apps/web","message":"修正總額計算。"},
  {"ticket":"MP-2","commit":"def5678","repo":"apps/api","messageFile":"notes/mp-2.md"}]}
```

在工作區設定的專案裡，這些操作不會跳出確認視窗，沒有介面時也能執行。
下列三種情況仍會先問你，沒有介面時就不會張貼：

- Linear 任務所屬的團隊不在工作區的 `config.teams` 裡。已設定團隊的任務都算自己的，包括同事的任務。ttt 4.4.0 以前無法判斷團隊，所以在 Linear 上留言、修改和結案都會先問。`create` 的 `parent` 也依同樣規則先問。
- 工作區沒有同步過的 Trello 卡片，因為它可能屬於別的看板。
- 在你還沒完成個人設定的專案副本裡寫入。

GitHub 和 GitLab 的工作區只能寫入一個儲存庫，其他儲存庫的任務會遭拒。
在 Linear 上可以直接用 issue 網址指定任務；別的 Linear 工作區的網址會遭拒。
在 GitLab 上，行首若是 `/close` 這類快速操作，GitLab 會直接執行，所以含有這種行的文字會遭拒。請把該行縮排，或放進反引號或程式碼區塊。
`comment`、`edit` 和 `close` 的回覆會寫出任務的 ID 和標題。寫入若中途停止，回覆會提醒可能已經生效，並說明怎麼確認。

- `create`：`assignee` 填 ttt 設定裡的使用者代號，或填 `none` 表示不指派。傳入 `todo` 時，回覆會附上把待辦連到任務的指令。
- `edit`：`label` 會取代所有標籤；只要有一個標籤不存在，就不會修改。
- `list`：沒有 `query` 時列出你所有未結束狀態的任務，包括 In Review 和 Backlog；`assignee: "any"` 列出所有人的，`status` 可查已結束的。狀態名稱以追蹤來源為準，例如 Linear 的 Done、GitHub 的 Closed。`label` 可用逗號分隔多個標籤，任務必須全部都有。來源沒有的名稱會回報錯誤，並列出可用的名稱。有 `query` 時會搜尋所有人、所有狀態的任務。文字搜尋支援 Linear、GitHub 和 GitLab。預設列出 20 張。
- `close` 搭配 `tickets`：每張任務各有自己的說明，也可以附上自己的提交和該提交所在的工作目錄，沒有人認領過的任務也能結案。一張失敗不影響其他張，回覆會先列出需要處理的任務。已取消的任務會遭拒；如果工作其實已經完成，請先重新開啟。只有一張任務、但有自己的提交時，也請用 `tickets`。未結束的工單裡的任務會遭拒，請單獨用 `mergedSha` 結案。

`list`、搭配 `tickets` 的 `close` 和標籤修改需要 ttt 4.4.0 以上版本（`ttt capabilities --toon` 會列出 `source-search`、`done-list` 和 `strict-labels`）；`create`、`comment` 和其他修改需要 3.22.0。在 GitLab 上，凡是張貼 `body` 的操作，以及會張貼 `message` 的單張 `close`，都需要 4.4.0（`quick-action-guard`）。版本太舊時，工具會拒絕並寫出需要的版本。

## 找下一張任務

`team_work {"action":"next","limit":10}` 會查目前 ttt 工作區的所有週期。
若要把幾個工作區的任務一起排序，請用 `repos` 傳入資料夾清單，家目錄可寫成 `~`。
每個工作區只查第一個團隊和第一個 Todo 狀態，回覆會列出沒查的團隊和狀態。
同一張任務出現在不同儲存庫時，工具會逐一查證，只列一次。
先查緊急和高優先序，不足時再查中，最後才查低和未設優先序的任務。
優先序相同時，先列較早到期的，沒有期限的排在後面；期限相同就先列較早建立的。
預設列出 10 張。

候選清單只列指派給你或尚未指派的任務，別人的只計數。
Trello 清單看不出成員身分，因此只查尚未指派的卡片。
排在前面卻沒入選的任務會附上原因：子任務尚未結束、有其他任務阻擋、工作區或子模組的遠端有同一任務的分支，或本機 pi-straw-boss 查到有人持有或已排入待辦清單。
即使有人在做母任務，子任務仍可入選，回覆會附上母任務編號及查到的持有人。
工具會查詢所有已設定的遠端分支名稱，不會執行 `git fetch`，未設定遠端和查詢失敗會分開說明。
GitHub 分支名稱若不含完整任務編號，必須有一段以議題號碼加連字號開頭，例如 `42-fix`；工具不會把 `fix/42`、`issue-43` 和 `gh-45-x` 視為對應的任務分支。
若來源沒提供相依資料，回覆會註明缺少哪些欄位；本機看板上相依關係不明的任務不會入選。
查詢失敗或 ttt 回傳的清單不完整時，會列出來源並排除受影響的任務。
未安裝 pi-straw-boss 時，只列候選任務，並註明持有人不明。
整次查詢限時 10 秒，查本機持有人最多 60 次，含母任務。
這項操作不詢問其他裝置，也不認領任務。
`next` 需要 ttt 4.3.0 以上版本，且 `ttt capabilities --toon` 必須列有 `list-fields`。

## 停滯的任務

`team_work action=claims` 需要 ttt 3.22.0 以上版本，工作區也要設定目前使用者。它會列出工作區第一個團隊裡，你名下的這些任務（ttt 每種狀態最多列 500 張）：

| 追蹤來源上的狀態 | 列出的條件 |
| --- | --- |
| In Progress | 沒有人在做；或最新提交已超過 3 天（沒有分支時看最後一則留言），而且 3 天內也沒有人接手 |
| In Review | 沒有人負責、沒有排進合併列車，分支和開啟中的合併請求也已 7 天沒有動靜 |
| 目前週期內的 Done | 任務自己的核對清單還有未勾選的項目 |

- 誰在做、合併列車和工作池的資料來自 [pi-straw-boss](https://www.npmjs.com/package/pi-straw-boss)。沒有安裝時只看時間判斷，清單會註明這一點。
- 分支以名稱中的任務 ID 比對，範圍是目前工作副本的所有遠端，以及子模組的每一份副本。合併請求透過 `gh` 或 `glab` 讀取 origin 的儲存庫，只查專案自己的 origin 所在的主機；「no open request at …」會寫出查的是哪一個儲存庫。
- 由其他裝置持有的任務會分開列出，不算在你的清單裡。讀不到的資料會列在「Not known」之下。
- 沒有回答的裝置會寫出名稱，不會當成「沒有人在做」；這類任務要停滯得夠久才會列出。
- 其他裝置每分鐘只回答幾張任務，清單很長時最多約需五分鐘。認領最久的先問，沒問到的任務會列出來。

`team_work action=release ticket=MP-1` 只改狀態，任務仍然指派給你。
它需要 pi-straw-boss。只要符合下列任一項，或有任何一項讀不到，任務就維持原狀：

- 工作不在工作池裡，或交回還不滿一天
- 有工作階段、合併列車、工作池項目、工單或其他裝置持有這張任務，或持有它的工作階段結束還不滿一天
- 有其他裝置沒有回答，或沒有詢問它：專案沒有和它共用、其中一方沒有給派工信任、它的 pi-straw-boss 太舊，或這裡認不出任務屬於哪個專案
- 任務的分支在 3 天內有新提交
- 任務上有交接留言，而且比工作最後一次認領或交回還新；狀態不是 In Progress；或指派對象不只你一人

遠端沒有回應時，如果它是 origin，或以前從它擷取過這張任務的分支，就算讀不到。
其他遠端會略過，回覆會寫出名稱。

另外有兩個來自 ttt 的限制：

- ttt 無法只在任務沒有變動時才寫入，因此 `release` 寫入後會再讀一次；如果有人剛好接手，會寫出是誰，以及該怎麼做。有其他裝置回答過時，會先等到可以重新詢問它們，最多 15 秒。如果任務正好在那一刻結束，仍會被改回 Todo。
- `ttt status` 不會通知本機的工作紀錄認領已經結束。在 ttt 補上之前，這台電腦的工作池會拒絕用任務 ID 認領，請改為認領交回的那個項目；回覆會寫出它的 ID。

pi-straw-boss 交回過的工作，`start` 和 `pickup` 會說明交回的時間和原因，待辦項目的資料也會附上。
`start` 還會列出這個工作階段先前認領、但沒有人在做也沒有排進合併列車的任務，並附上交回的指令。這項功能需要 `owner` 指令支援 `--here` 的 pi-straw-boss。

## 共用工作池（選用）

`ttt show <id> --remote --toon` 回傳 `ticket.priority` 時，`start` 和 `pickup` 才會顯示優先序；ttt 4.2.0 尚未提供這個欄位。
若要使用 pi-straw-boss 的共用工作池，請安裝支援這項功能的 pi-straw-boss 和 ttt 4.2.0 以上版本（`npm install -g team-toon-tack@^4.2.0`）。
若 `ttt capabilities --toon` 缺少 `work-store` 或 `create-item`，一般的 `team_work` 操作仍可使用；工作池的請求會遭拒，回覆會列出已安裝的 ttt 版本。

若同一台電腦上已有別的工作階段認領任務，無論從 `team_work` 或工作池認領，工作池都能在 `ttt claim` 執行前拒絕請求。
工作池將項目轉成追蹤任務時，`ttt create --item` 會沿用項目的標題和內文，並保留原本的項目 ID，讓已在等候該項目的工作階段繼續追蹤進度。
若工作區只設定一位目前使用者，pi-team-work 會用該使用者的代號指派任務；除非來源回報 `priorities: false`（GitHub 和 GitLab），否則也會傳入工作池的優先序。
認領或建立任務遭拒時，pi-team-work 不會重試。
工作池會從共用的工作紀錄讀取任務狀態，包括任務是否已結束。

## 狀態與追蹤決定

Pi 的頁尾和代理提示會顯示追蹤來源和目標、你的帳號、進行中的任務，以及適用時的標籤狀態。若沒有工作區，則顯示設定狀態或已儲存的決定。

追蹤決定儲存在儲存庫外的 `~/.pi/agent/team-work/projects.json`。若有設定 `$PI_CODING_AGENT_DIR`，則儲存在該目錄下的 `team-work/projects.json`。

ttt 提供 `work-store` 功能時，`start`、`pickup` 和 `claims` 每天會替每個專案執行一次 `ttt sync`，讓工作池知道哪些任務已在別處結束。本機看板不需要同步。

## 安全

執行設定、張貼交接留言或風險申報，以及變更標籤前，都會先請你確認。在自己的專案裡建立、修改、結束任務和留言不需確認，例外情況見[日常操作](#日常操作)。`release` 也不需確認，它只在上述條件成立時改一個狀態。權杖值不會顯示；`tokenEnv` 和 `apiKeyEnv` 只接受環境變數名稱。對任務追蹤來源的寫入一律透過 ttt；其他外部指令只查詢 Git、追蹤來源、pi-straw-boss 或程式碼託管平台，例如 `pickup`、`claims` 和 `release` 會擷取任務的遠端分支。
