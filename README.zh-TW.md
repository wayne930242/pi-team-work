# pi-team-work

[English](README.md)

pi-team-work 為 [pi](https://pi.dev) 提供 `team_work` 工具，透過 [ttt（team-toon-tack）](https://github.com/wayne930242/team-toon-tack) 處理 GitHub、GitLab、Linear、Trello、It's a Plan 和本機看板的任務。交接留言記在任務上，包含分支、提交、驗證結果和下一步，讓另一個工作階段能從儲存庫的副本接手。

## 安裝

```bash
npm install -g team-toon-tack@^3.21.0
pi install npm:pi-team-work
```

依本文設定請使用 ttt 3.21.0 以上版本。若要建立或使用 Linear 或 Trello 的共用專案設定，請使用 ttt 3.21.1 以上版本。

在專案的工作目錄啟動 pi。用 `setup` 建立 ttt 工作區；若團隊已共用 `.ttt/project.toon`，則只需完成個人設定。

### It's a Plan

請使用在 `ttt capabilities --toon` 的 `sources` 欄位列出 `itsaplan` 的 ttt 版本。
若要建立新工作區，請呼叫 `team_work action=setup source=itsaplan baseUrl=https://plan.example.com/api project=acme.MKT`，並換成自己的 REST API 根網址和專案識別碼（`<team>.<KEY>`）。
在 pi 的環境中設定 `ITSAPLAN_API_KEY`；若金鑰已存於其他環境變數，請用 `apiKeyEnv` 指定變數名稱。
也可用 `webUrl` 指定任務連結所用的網頁網址，或用 `user` 指定專案成員的電子郵件或使用者名稱。

若團隊已共用 `.ttt/project.toon`，請省略來源、API 根網址和專案識別碼。
設定時會先請你確認檔案中的 API 根網址和專案，ttt 才會傳送 API 金鑰。

## 操作

- `setup`：選擇任務追蹤來源，確認 `ttt init` 的選項；若團隊已有共用設定，只設定自己的帳號。
- `decline`：記錄這個專案不需要追蹤任務，保留既有工作區。
- `forget`：清除已儲存的追蹤決定，不更動工作區。
- `labels`：列出、新增、編輯或綁定工作區的 GitHub 或 GitLab 標籤。
- `start`：讀取任務和最新交接，認領任務（可納入工單），並回傳建立待辦項目所需的資料。
- `handoff`：預覽已核對驗證資料的交接留言，確認後才張貼。
- `declare`：預覽並確認工作者的風險申報，不必為此再貼一份交接。`declare` 和 `handoff` 都接受 `risk`，例如 `medium @ <sha40> | scope: 結帳金額 | signals: 兩條付款路由`。請填入完整的提交識別碼。pi-team-work 採用 pi-anchorloop 3.15.0 以上版本的規則：程式碼審查看 `anchorloop` 技能的 **Review** 一節，風險補申報看 `integrating/playbooks/receive-car.md`。申報需要 ttt 3.23.0 以上，它的 `ttt capabilities --toon` 會列出 `risk-declaration`。
- `pickup`：讀取最新申報和交接，比對交接與審查所記錄的提交是否仍是遠端分支的最新提交，不認領任務。
- `comments`：閱讀單則留言全文或列出留言摘要，不會認領任務或張貼留言。
- `attachments`：將任務內文和所有留言的附件下載到本機 pi 代理目錄，不更動任務。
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

## 安全

執行設定、張貼交接留言或風險申報，以及變更標籤前，都會先請你確認。權杖值不會顯示；`tokenEnv` 和 `apiKeyEnv` 只接受環境變數名稱。對任務追蹤來源的寫入一律透過 ttt；其他外部指令只查詢 Git 或追蹤來源，例如 `pickup` 會擷取遠端分支。
