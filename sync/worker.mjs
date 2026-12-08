import { chromium } from "playwright-core";
import { readFile, writeFile, rename, unlink } from "node:fs/promises";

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


function summarizeAddresses(addresses) {
  const totals = new Map();
  for (const raw of addresses) {
    const address = raw.normalize("NFKC").replace(/\s/g, "");
    const lane = /^(?:新香街)?(356巷(?:2弄)?)(\d+號(?:之\d+)?(?:\d+樓(?:之\d+)?)?)$/.exec(address);
    const building = /^(?:新香街)?(\d+)號(?:之\d+)?(?:\d+樓(?:之\d+)?)?$/.exec(address);
    const number = Number(building?.[1]);
    const knownBuilding = (number >= 302 && number <= 342) ||
      [344, 346, 348, 350, 352, 354].includes(number) ||
      (number >= 358 && number <= 364);
    const area = lane?.[1] ?? (knownBuilding ? "大樓" : null);
    const label = lane?.[2] ?? address.replace(/^新香街/, "");
    if (!area || label.length > 24) {
      throw new Error("有無法辨識的戶別格式，已保留上次白板資料");
    }
    const key = JSON.stringify([area, label]);
    const row = totals.get(key) ?? {area, address_label:label, package_count:0};
    row.package_count++;
    totals.set(key, row);
  }
  return [...totals.values()];
}

function inspectUnreceived() {
  const tbody = document.querySelector("table.tb-unreceived #body_unreceived");
  const found = (document.body.innerText ?? "").match(/搜尋結果共計\s*([\d,]+)\s*筆/g);
  const banner = (document.body.innerText ?? "").match(/([\d,]+)\s*未領取包裹/);
  if (!tbody || !found || found.length !== 1 || !banner) return null;
  const displayed = Number(found[0].replace(/[^\d]/g, ""));
  const total = Number(banner[1].replace(/,/g, ""));
  const table = tbody.closest("table");
  const header = Array.from(table.rows).find(row => row.cells.length > 3 &&
    /收件戶別\s*[/／]\s*收件人/.test(row.cells[3].innerText));
  if (!header || displayed !== total) return null;
  const rows = Array.from(tbody.rows);
  if (total === 0 && rows.every(row => row.cells.length <= 1)) return {addresses:[]};
  if (rows.length !== total || rows.some(row => row.cells.length !== header.cells.length)) return null;
  const addresses = rows.map(row => row.cells[3].innerText.trim()
    .split(/\r?\n/).map(line => line.trim()).find(Boolean));
  return addresses.every(Boolean) ? {addresses} : null;
}

async function readSnapshot(browser) {
  const page = browser.pages()[0] ?? await browser.newPage();
  await page.goto(source, {timeout:15000});
  if (page.url() !== source) throw new Error("智生活已離開包裹頁，請重新登入");
  let handle;
  try {
    handle = await page.waitForFunction(inspectUnreceived, undefined, {timeout:15000});
    const {addresses} = await handle.jsonValue();
    return summarizeAddresses(addresses);
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    throw new Error("智生活清單欄位或筆數無法核對，已保留上次白板資料");
  } finally {
    await handle?.dispose();
  }
}

if (process.argv[2] === "preview") {
  const browser = await chromium.launchPersistentContext("profile", {channel:"msedge", headless:true});
  try {
    const rows = await readSnapshot(browser);
    const total = rows.reduce((sum, row) => sum + row.package_count, 0);
    console.log(JSON.stringify({
      total,
      households:rows.length,
      areas:Object.fromEntries(["356巷","356巷2弄","大樓"].map(area =>
        [area, rows.filter(row => row.area === area).reduce((sum, row) => sum + row.package_count, 0)]
      ))
    }, null, 2));
  } finally {
    await browser.close();
  }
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
      context ??= await chromium.launchPersistentContext("profile", {channel:"msedge", headless:true});
      const rows = await readSnapshot(context);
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
