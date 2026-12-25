# pi-team-work

[English](README.md)

pi-team-work 為 [pi](https://pi.dev) 提供 `team_work` 工具，透過 [ttt（team-toon-tack）](https://github.com/wayne930242/team-toon-tack) 處理 GitHub、GitLab、Linear、Trello 和本機看板的任務。交接留言記在任務上，包含分支、提交、驗證結果和下一步，讓另一個工作階段能從儲存庫的副本接手。

## 安裝

```bash
npm install -g team-toon-tack@^3.21.0
pi install npm:pi-team-work
```

依本文設定請使用 ttt 3.21.0 以上版本。若要建立或使用 Linear 或 Trello 的共用專案設定，請使用 ttt 3.21.1 以上版本。

在專案的工作目錄啟動 pi。用 `setup` 建立 ttt 工作區；若團隊已共用 `.ttt/project.toon`，則只需完成個人設定。

## 操作

- `setup`：選擇任務追蹤來源，確認 `ttt init` 的選項；若團隊已有共用設定，只設定自己的帳號。
- `decline`：記錄這個專案不需要追蹤任務，保留既有工作區。
- `forget`：清除已儲存的追蹤決定，不更動工作區。
- `labels`：列出、新增、編輯或綁定工作區的 GitHub 或 GitLab 標籤。
- `start`：讀取任務和最新交接，認領任務（可納入工單），並回傳建立待辦項目所需的資料。真正要動工時才執行。
- `handoff`：預覽已核對驗證資料的交接留言，確認後才張貼。
- `declare`：預覽並確認工作者的風險申報，不必為此再貼一份交接。`declare` 和 `handoff` 都接受 `risk`，例如 `medium @ <sha40> | scope: 結帳金額 | signals: 兩條付款路由`。請填入完整的提交識別碼。pi-team-work 採用 pi-anchorloop 3.15.0 以上版本的規則：程式碼審查看 `anchorloop` 技能的 **Review** 一節，風險補申報看 `integrating/playbooks/receive-car.md`。申報需要 ttt 3.23.0 以上，它的 `ttt capabilities --toon` 會列出 `risk-declaration`。
- `pickup`：讀取最新申報和交接，比對交接與審查所記錄的提交是否仍是遠端分支的最新提交，不認領任務。它也會回傳建立待辦項目所需的資料，可以先排進清單，之後再認領。
- `comments`：閱讀單則留言全文或列出留言摘要，不會認領任務或張貼留言。
- `attachments`：將任務內文和所有留言的附件下載到本機 pi 代理目錄，不更動任務。
- `claims`：列出你名下停滯的任務，不更動任何一張。詳見[停滯的任務](#停滯的任務)。
- `release`：任務的工作已經交回、又放了一天沒人接手時，把它從 In Progress 移回 Todo。
- `close`：結束獨立任務；若任務屬於工單，合併後由負責寫入該工單的工作副本結單。

`start` 和 `pickup` 會列出最近十則留言，每則附上 ID、作者、時間、字數和首行預覽。
動手前，先讀完最新一次交接後的留言；更早的留言若看來與任務有關，也要打開全文。
用 `team_work action=comments ticket=SKALD-42` 可讀取最新留言（預設為 `comment=last`），指定 `comment=<id>` 則可讀取該則全文。
留言旁的迴紋針數字是附件數量。若 ttt 提供 `attachments` 功能，讀取全文時也會下載附件並列出本機路徑；只要文字可傳入 `download=false`。
舊版 ttt 不下載檔案，工具會改列文字中的網址。
往前翻頁時，將這一頁最舊的留言 ID 填入 `list=true before=<id>`；每頁預設十則，可用 `limit` 調整。

任務留言提到人時，請用對方在看板上的顯示名稱；GitHub 和 GitLab 則用登入名稱。
工作區設有單一使用者且能查到名稱時，`start` 和 `pickup` 會在 `currentUserDisplayName` 回傳這個名稱。
`handoff`、`declare` 和 `close` 的留言若出現「老闆」或「the boss」，工具會拒絕執行，不會預覽或張貼。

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

執行設定、張貼交接留言或風險申報，以及變更標籤前，都會先請你確認。`release` 不需確認，它只在上述條件成立時改一個狀態。權杖值不會顯示；`tokenEnv` 只接受環境變數名稱。對任務追蹤來源的寫入一律透過 ttt；其他外部指令只查詢 Git、追蹤來源、pi-straw-boss 或程式碼託管平台，例如 `pickup`、`claims` 和 `release` 會擷取任務的遠端分支。
