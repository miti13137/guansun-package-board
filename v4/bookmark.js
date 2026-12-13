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

function inspectUnreceived(document) {
  const tbody = document.querySelector("table.tb-unreceived #body_unreceived");
  const bodyText = document.body.innerText ?? document.body.textContent ?? "";
  const found = bodyText.match(/搜尋結果共計\s*([\d,]+)\s*筆/g);
  const banner = bodyText.match(/([\d,]+)\s*未領取包裹/);
  if (!tbody || !found || found.length !== 1 || !banner) return null;
  const displayed = Number(found[0].replace(/[^\d]/g, ""));
  const total = Number(banner[1].replace(/,/g, ""));
  const table = tbody.closest("table");
  const header = Array.from(table.rows).find(row => row.cells.length > 3 &&
    /收件戶別\s*[/／]\s*收件人/.test(row.cells[3].textContent));
  if (!header || displayed !== total) return null;
  const rows = Array.from(tbody.rows);
  if (total === 0) {
    return rows.every(row => row.cells.length <= 1) ? {addresses:[]} : null;
  }
  if (rows.length !== total || rows.some(row => row.cells.length !== header.cells.length)) return null;
  const addresses = rows.map(row => (row.cells[3].innerText ??
    Array.from(row.cells[3].childNodes, node =>
      node.nodeName === "BR" ? "\n" : node.textContent).join("")).trim()
    .split(/\r?\n/).map(line => line.trim()).find(Boolean));
  return addresses.every(Boolean) ? {addresses} : null;
}


async function runBookmark(project, publicKey) {
  const source = "https://www.kingnetsmart.com.tw/community/postalList.aspx";
  if (location.origin + location.pathname !== source) {
    alert("請先登入智生活並開啟未領包裹頁面。");
    return;
  }

  const instance = "__guansunPackageSyncV4";
  const storageKey = "guansun-package-device-v4";
  if (window[instance]) {
    alert("此頁已啟動 V4 同步。");
    return;
  }

  const verifiedKey = storageKey + "-verified";
  const toHex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  let token = localStorage.getItem(storageKey);
  const showFingerprint = async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    prompt("請只複製下方設備指紋給管理員。授權後再點一次書籤。", toHex(new Uint8Array(digest)));
  };
  if (!token) {
    if (!confirm("首次設定限管理員操作。要為這個 Chrome 設定檔建立 V4 設備授權嗎？")) return;
    token = toHex(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(storageKey, token);
    localStorage.removeItem(verifiedKey);
    await showFingerprint();
    return;
  }

  document.getElementById("guansun-v4-status")?.remove();
  const status = document.createElement("output");
  status.id = "guansun-v4-status";
  status.setAttribute("role", "status");
  status.style.cssText = "position:fixed;bottom:10px;right:10px;z-index:2147483647;background:#16304b;color:white;padding:8px;font:14px sans-serif";
  document.body.append(status);
  window[instance] = true;

  const stop = message => {
    status.textContent = message;
    delete window[instance];
  };

  function checkResponse(response) {
    if (response.redirected || [401, 403].includes(response.status)) {
      throw new Error("login");
    }
    if (!response.ok) throw new Error("network");
  }

  async function readRenderedPage(expectedTotal) {
    const frame = document.createElement("iframe");
    frame.title = "V4 未領包裹清單核對";
    frame.style.cssText = "position:absolute;left:-10000px;width:1100px;height:700px;pointer-events:none";
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.tabIndex = -1;
    frame.src = source;
    document.body.append(frame);
    try {
      const deadline = Date.now() + 8000;
      while (Date.now() < deadline) {
        const current = frame.contentDocument;
        if (current?.URL === source && current.body) {
          const snapshot = inspectUnreceived(current);
          if (snapshot?.addresses.length === expectedTotal) return snapshot;
        }
        await new Promise(resolve => setTimeout(resolve, 400));
      }
      return null;
    } finally {
      frame.remove();
    }
  }

  async function readCurrent() {
    const [page, data] = await Promise.all([
      fetch(source, {cache:"no-store", credentials:"same-origin", signal:AbortSignal.timeout(12000)}),
      fetch("/ajax/ajax.asmx/postalList_v2", {
        method:"POST", credentials:"same-origin", cache:"no-store",
        headers:{"Content-Type":"application/x-www-form-urlencoded; charset=UTF-8"},
        body:new URLSearchParams({page:"1-all", condition:",,,,,,0-1", funcName:"", sortColumn:""}),
        signal:AbortSignal.timeout(12000)
      })
    ]);
    checkResponse(page);
    checkResponse(data);
    if (!data.headers.get("content-type")?.includes("json")) throw new Error("login");

    const payload = await data.json();
    const list = typeof payload?.list === "string" ? JSON.parse(payload.list) : payload?.list;
    if (!Array.isArray(list)) throw new Error("source");
    const fresh = new DOMParser().parseFromString(await page.text(), "text/html");
    fresh.querySelectorAll("script,style,template").forEach(node => node.remove());
    if (fresh.querySelector('input[type="password"]') &&
        !fresh.querySelector("table.tb-unreceived #body_unreceived")) throw new Error("login");
    const staticSnapshot = inspectUnreceived(fresh);
    const snapshot = staticSnapshot?.addresses.length === list.length
      ? staticSnapshot : await readRenderedPage(list.length);
    if (!snapshot) throw new Error("source");
    return {
      package_rows:summarizeAddresses(snapshot.addresses),
      source_total:list.length,
      request_id:crypto.randomUUID()
    };
  }

  async function submit(snapshot) {
    const response = await fetch(project + "/rest/v1/rpc/submit_package_snapshot_v4", {
      method:"POST",
      headers:{apikey:publicKey, "Content-Type":"application/json"},
      body:JSON.stringify({...snapshot, device_token:token}),
      signal:AbortSignal.timeout(12000)
    });
    if (!response.ok) throw new Error("network");
    return response.json();
  }

  async function tick() {
    const started = Date.now();
    try {
      const snapshot = await readCurrent();
      if (location.origin + location.pathname !== source) throw new Error("login");
      const reply = await submit(snapshot);
      if (reply.result === "paused") {
        stop("V4 設備授權已暫停，請聯絡管理員。");
        return;
      }
      if (reply.result === "unauthorized") {
        if (localStorage.getItem(verifiedKey)) {
          localStorage.removeItem(storageKey);
          localStorage.removeItem(verifiedKey);
          stop("V4 設備授權無效，請聯絡管理員。");
        } else {
          stop("V4 設備授權尚未開通。");
          await showFingerprint();
        }
        return;
      }
      if (["accepted", "confirm", "limited"].includes(reply.result)) {
        localStorage.setItem(verifiedKey, "yes");
      }
      const clock = new Date().toLocaleTimeString("zh-TW");
      status.textContent = {
        accepted: (reply.live ? "V4 已同步" : "V4 測試同步") + "　" + clock + "　" + snapshot.source_total + " 件",
        confirm: "V4 等待下一次讀取確認件數",
        limited: "V4 稍後自動同步"
      }[reply.result] ?? "V4 資料驗證失敗，已保留上次資料";
    } catch (error) {
      if (error.message === "login") {
        stop("智生活登入已失效，請重新登入後點擊 V4 書籤。");
        return;
      }
      status.textContent = error.message === "network" ||
        ["TimeoutError", "TypeError"].includes(error.name)
        ? "V4 連線異常，將自動重試"
        : "V4 未能核對完整清單，已保留上次資料";
    }
    setTimeout(tick, Math.max(1000, 60000 - (Date.now() - started)));
  }

  await tick();
}
