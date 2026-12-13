# 觀日大地電子包裹白板 V4

`supabase/v4.sql` 增設設備授權、平行快照及同步紀錄。既有白板仍讀取原本的資料表。開始時所有 V4 設備都只寫平行快照。部署前先確認正式專案的 V2 RPC、欄位、執行權限、API 暴露範圍與現有同步路徑。

## 首次授權

管理員在可信的環境用 `node -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))'` 生成專用授權碼。以 SHA-256 雜湊設備授權碼的 64 個 UTF-8 字元，將 64 位十六進位的雜湊寫入 SQL。資料庫只需要雜湊值。

```sql
insert into package_v4.devices (label, token_hash)
values ('管理室 Chrome', decode('<SHA-256 雜湊>', 'hex'))
returning id;
```

以 `node v4/build-bookmark.mjs` 產生書籤網址。管理員在指定 Chrome 使用者設定檔登入智生活並開啟未領包裹頁面，點擊書籤並輸入該設備的授權碼。首次成功同步後，設備碼保存在該使用者設定檔的智生活站點儲存空間。每次交班重新登入後，在未領包裹頁面點一次書籤。頁面需保持開啟，背景分頁計時受 Chrome 調度。

設備碼僅具備更新包裹快照的權限，書籤只包含公開 Supabase 專案設定。請使用專用 Chrome 使用者設定檔。能存取該設定檔或以智生活網頁來源執行程式碼者，有機會複製設備碼。清除站點資料或更換設定檔後，需要重新授權。

## 實機驗收與切換

- 從觀日大地帳號登入，核對未領頁面與 V4 平行快照的戶別及件數。
- 在實際 Chrome 驗證新增、領取、真正零件、兩班登出再登入及中斷網路。零件和大幅下降需兩次一致讀取。
- 確認各班登入後皆指向觀日大地。以另一個社區的工作階段進行誤用測試。完成社區身分驗證前維持平行模式。
- 驗收通過後，先停止舊同步程式，再將 `package_v4.settings.live_device` 設為驗收的設備 UUID。正式模式僅允許此一設備更新白板。
- 回復舊版時，將 `package_v4.settings.live_device` 設回 `null`，並重新啟動舊同步。原有白板網址和資料表保持可用。

```sql
select captured_at, result, live, total
from package_v4.events
order by captured_at desc
limit 30;
```

暫停可將設備 `state` 改為 `paused`。恢復時改回 `active`。撤銷則設定為 `revoked`。更換設備時先建立新的授權並跑平行測試，再於同一個交易中撤銷舊設備並更新正式設備設定。原有同步權杖不參與 V4 授權。
