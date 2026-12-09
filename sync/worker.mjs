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

function inspectUnreceived(requireRows) {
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
  if (total === 0) {
    return !requireRows && rows.every(row => row.cells.length <= 1) ? {addresses:[]} : null;
  }
  if (rows.length !== total || rows.some(row => row.cells.length !== header.cells.length)) return null;
  const addresses = rows.map(row => row.cells[3].innerText.trim()
    .split(/\r?\n/).map(line => line.trim()).find(Boolean));
  return addresses.every(Boolean) ? {addresses} : null;
}


async function verifyEmptyList() {
  const response = await fetch("/ajax/ajax.asmx/postalList_v2", {
    method:"POST", credentials:"same-origin", cache:"no-store",
    headers:{"Content-Type":"application/x-www-form-urlencoded; charset=UTF-8"},
    body:new URLSearchParams({page:"1-all", condition:",,,,,,0-1", funcName:"", sortColumn:""}),
    signal:AbortSignal.timeout(10000)
  });
  if (!response.ok || response.redirected || !response.headers.get("content-type")?.includes("json")) {
    return false;
  }
  const payload = await response.json();
  const list = typeof payload.list === "string" ? JSON.parse(payload.list) : payload.list;
  return Array.isArray(list) && list.length === 0;
}

async function readSnapshot(browser) {
  const page = browser.pages()[0] ?? await browser.newPage();
  await page.goto(source, {timeout:15000});
  if (page.url() !== source) throw new Error("智生活已離開包裹頁，請重新登入");
  let handle;
  try {
    handle = await page.waitForFunction(inspectUnreceived, undefined, {timeout:15000});
    let {addresses} = await handle.jsonValue();
    if (addresses.length === 0) {
      const emptyConfirmed = await page.evaluate(verifyEmptyList).catch(() => false);
      if (!emptyConfirmed) {
        await handle.dispose();
        handle = undefined;
        handle = await page.waitForFunction(inspectUnreceived, true, {timeout:15000});
        ({addresses} = await handle.jsonValue());
      }
    }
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

let context;
let lastSuccess = null;
try {
  lastSuccess = JSON.parse(await readFile("status.json", "utf8")).lastSuccess;
} catch {}
async function status(message) {
  await writeFile("status.tmp", JSON.stringify({message, lastSuccess, checkedAt:new Date()}));
  await rename("status.tmp", "status.json");
}
// The launcher passes the DPAPI-decrypted key over stdin under the same Windows user.
await status("正在讀取本機同步設定");
const key = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("等待同步金鑰逾時")), 10000);
  process.stdin.setEncoding("utf8");
  let input = "";
  function finish(error) {
    clearTimeout(timer);
    process.stdin.removeListener("data", read);
    process.stdin.pause();
    if (error) reject(error);
    else resolve(input.split(/\r?\n/, 1)[0].trim());
  }
  function read(part) {
    input += part;
    if (input.length > 1024) finish(new Error("同步金鑰格式錯誤"));
    else if (/\r?\n/.test(input)) finish();
  }
  process.stdin.once("end", () => finish());
  process.stdin.once("error", finish);
  process.stdin.on("data", read);
}).catch(async error => {
  await status(error.message);
  process.exit(1);
});
if (!/^sb_secret_[A-Za-z0-9_-]+$/.test(key)) {
  await status("需要 sb_secret_ 開頭的 Supabase 秘密金鑰");
  process.exit(1);
}

let due = 0;
while (true) {
  const manual = await unlink("sync-now").then(() => true, () => false);
  if (manual || Date.now() >= due) {
    try {
      if (!context) {
        await status("正在開啟專用 Edge 並讀取智生活");
        context = await chromium.launchPersistentContext("profile", {channel:"msedge", headless:true, timeout:20000});
      }
      const rows = await readSnapshot(context);
      if (!lastSuccess) await status("已讀取智生活，正在寫入 Supabase");
      const result = await fetch(project + "/rest/v1/rpc/replace_package_snapshot_v2", {
        method:"POST", headers:{apikey:key, "Content-Type":"application/json"},
        body:JSON.stringify({p_rows:rows}), signal:AbortSignal.timeout(15000)
      });
      if (!result.ok) {
        const failure = await result.json().catch(() => null);
        const code = /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(failure?.code ?? "")
          ? "／" + failure.code
          : "";
        throw new Error("Supabase 同步失敗（HTTP " + result.status + code + "）");
      }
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
