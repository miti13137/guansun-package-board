import { chromium } from "playwright-core";
import { readFile, writeFile, rename, unlink } from "node:fs/promises";
import { summarize } from "./households.mjs";

const source = "https://www.kingnetsmart.com.tw/community/postalList.aspx";
const project = "https://sabbmjzhprqiepwnqtvn.supabase.co";
const interval = 60_000;

if (process.argv[2] === "login") {
  const browser = await chromium.launchPersistentContext("profile", {channel:"msedge", headless:false});
  const page = browser.pages()[0] ?? await browser.newPage();
  await page.goto(source);
  await new Promise(resolve => browser.once("close", resolve));
  process.exit(0);
}

// The launcher passes the DPAPI-decrypted key over stdin under the same Windows user.
const parts = [];
for await (const part of process.stdin) parts.push(part);
const key = Buffer.concat(parts).toString().trim();
if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) throw new Error("需要 Supabase 秘密金鑰");

let context;
let lastSuccess = null;
try {
  lastSuccess = JSON.parse(await readFile("status.json", "utf8")).lastSuccess;
} catch {}
async function status(message) {
  await writeFile("status.tmp", JSON.stringify({message, lastSuccess, checkedAt:new Date()}));
  await rename("status.tmp", "status.json");
}
let due = 0;
while (true) {
  const manual = await unlink("sync-now").then(() => true, () => false);
  if (manual || Date.now() >= due) {
    try {
      const households = JSON.parse((await readFile("households.json", "utf8")).replace(/^\uFEFF/, ""));
      if (!Object.keys(households).length) throw new Error("請先建立並核對戶別對照表");
      context ??= await chromium.launchPersistentContext("profile", {channel:"msedge", headless:true});
      const page = context.pages()[0] ?? await context.newPage();
      if (page.url() !== source) await page.goto(source, {timeout: 15000});
      try {
        await page.locator("table.tb-unreceived #body_unreceived").waitFor({state:"attached", timeout:10000});
      } catch {
        throw new Error("智生活登入逾時或未領清單無法開啟，請重新登入");
      }
      const payload = await page.evaluate(async () => {
        const response = await fetch("/ajax/ajax.asmx/postalList_v2", {
          method:"POST", credentials:"same-origin", cache:"no-store",
          headers:{"Content-Type":"application/x-www-form-urlencoded; charset=UTF-8"},
          body:new URLSearchParams({page:"1-all",condition:",,,,,,0-1",funcName:"",sortColumn:""}),
          signal:AbortSignal.timeout(15000)
        });
        if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("json")) {
          throw new Error("智生活連線失敗或登入逾時，請重新登入");
        }
        return response.json();
      });
      const rows = summarize(payload, households);
      const result = await fetch(project + "/rest/v1/rpc/replace_package_snapshot_v2", {
        method:"POST", headers:{apikey:key, "Content-Type":"application/json"},
        body:JSON.stringify({p_rows:rows}), signal:AbortSignal.timeout(15000)
      });
      if (!result.ok) throw new Error("Supabase 同步失敗（HTTP " + result.status + "）");
      lastSuccess = new Date().toISOString();
      await status("同步成功，共 " + rows.reduce((sum, row) => sum + row.package_count, 0) + " 件");
    } catch (error) {
      const message = error.message.match(/智生活[^\n]*|戶別[^\n]*|Supabase[^\n]*/u)?.[0];
      await status(message ?? "同步失敗，請檢查網路及設定。系統將重試");
      if (context) await context.close().catch(() => {});
      context = undefined;
    }
    due = Date.now() + interval;
  }
  await new Promise(resolve => setTimeout(resolve, 1000));
}
