# 觀日大地電子包裹白板 V4

`supabase/v4.sql` 增設設備授權、平行快照及同步紀錄。既有白板仍讀取原本的資料表。開始時所有 V4 設備都只寫平行快照。部署前先確認正式專案的 V2 RPC、欄位、執行權限、API 暴露範圍與現有同步路徑。

## 首次授權

先用 `node v4/build-bookmark.mjs --bridge > v4-device.html` 產生白板網域的設備授權頁面，再用 `node v4/build-bookmark.mjs --chrome` 產生測試書籤。管理室登入智生活後點測試書籤，在白板網域開啟的小視窗首次建立設備指紋。由管理員登記後，再點一次測試書籤。

```sql
insert into package_v4.devices (label, token_hash)
values ('管理室 Chrome', decode('<設備指紋>', 'hex'))
returning id;
```

每次交班重新登入後，在未領包裹頁面點一次書籤，並保持智生活頁面及設備授權視窗開啟。授權視窗只從開啟它的智生活分頁接收包裹快照。設備碼保存在白板網域，智生活登出時清除自己的站點資料不會清掉設備碼。

設備碼僅具備更新包裹快照的權限，書籤只包含公開 Supabase 專案設定。請使用專用 Chrome 使用者設定檔。能存取該設定檔或以白板網域執行程式碼者，有機會複製設備碼。清除白板網域站點資料或更換設定檔後，需要重新授權。

## 實機驗收與切換

- 從觀日大地帳號登入，核對未領頁面與 V4 平行快照的戶別及件數。
- 在實際 Chrome 驗證新增、領取、真正零件、兩班登出再登入及中斷網路。零件和大幅下降需兩次一致讀取。
- 確認各班登入後皆指向觀日大地。以另一個社區的工作階段進行誤用測試。完成社區身分驗證前維持平行模式。
- 正式切換時，在同一交易設定 `package_v4.settings.live_device` 為已驗收的設備 UUID，並暫停 `service_role` 執行舊版兩個快照函式的權限。V4 的資料庫函式仍以其擁有者身分呼叫舊有交易式更新函式。
- 回復舊版時，先執行以下交易，再重新啟動原同步書籤。舊版快照函式及原白板網址可繼續使用。

```sql
begin;
update package_v4.settings set live_device = null where id;
grant execute on function public.apply_package_snapshot(jsonb) to service_role;
grant execute on function public.replace_package_snapshot_v2(jsonb) to service_role;
commit;
```

```sql
select captured_at, result, live, total
from package_v4.events
order by captured_at desc
limit 30;
```

暫停可將設備 `state` 改為 `paused`。恢復時改回 `active`。撤銷則設定為 `revoked`。更換設備時先建立新的授權並跑平行測試，再於同一個交易中撤銷舊設備並更新正式設備設定。原有同步權杖不參與 V4 授權。
