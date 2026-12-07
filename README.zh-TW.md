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

- `sources`：讀取已安裝 ttt 支援的來源與功能，不需要先有工作區。服務支援以該 ttt 為準；本套件不新增 tracker provider。
- `setup`：選擇任務追蹤來源，確認 `ttt init` 的選項；若團隊已有共用設定，只設定自己的帳號。
- `decline`：記錄這個專案不需要追蹤任務，保留既有工作區。
- `forget`：清除已儲存的追蹤決定，不更動工作區。
- `labels`：列出、新增、編輯或綁定工作區的 GitHub 或 GitLab 標籤。
- `start`：讀取任務和最新交接，認領任務（可納入工單），並回傳建立待辦項目所需的資料。
- `handoff`：預覽已核對驗證資料的交接留言，確認後才張貼。
- `declare`：預覽並確認工作者的風險申報，不必為此再貼一份交接。`declare` 和 `handoff` 都接受 `risk`，例如 `medium @ <sha40> | scope: 結帳金額 | signals: 兩條付款路由`。請填入完整的提交識別碼。每次新增提交都要補申報；若審查後擴大功能，請在 `scope` 寫明。申報需要 ttt 3.23.0 以上，它的 `ttt capabilities --toon` 會列出 `risk-declaration`。
- `pickup`：讀取最新申報和交接，比對交接與審查所記錄的提交是否仍是遠端分支的最新提交，不認領任務。
- `close`：結束獨立任務；若任務屬於工單，合併後由負責寫入該工單的工作副本結單。

設定對話框處理 GitHub、GitLab、Linear、Trello 和本機看板。若新版 ttt 宣告支援其他來源（例如未來的 Plane 或 Forgejo provider），請依該 ttt 的說明完成設定。已設定的來源，只要列在 `ttt capabilities` 且具備必要機器介面功能，就能使用任務操作；狀態列與待辦種子會保留它的 provider ID。這不表示目前 ttt 已支援上述範例服務，也不在此新增它們的設定、標籤或 PR API。

## 狀態與追蹤決定

Pi 的頁尾和代理提示會顯示追蹤來源和目標、你的帳號、進行中的任務，以及適用時的標籤狀態。若沒有工作區，則顯示設定狀態或已儲存的決定。

追蹤決定儲存在儲存庫外的 `~/.pi/agent/team-work/projects.json`。若有設定 `$PI_CODING_AGENT_DIR`，則儲存在該目錄下的 `team-work/projects.json`。

## 安全

執行設定、張貼交接留言或風險申報，以及變更標籤前，都會先請你確認。權杖值不會顯示；`tokenEnv` 只接受環境變數名稱。對任務追蹤來源的寫入一律透過 ttt；其他外部指令只查詢 Git 或追蹤來源，例如 `pickup` 會擷取遠端分支。
