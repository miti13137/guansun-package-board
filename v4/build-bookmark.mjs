import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const project = html.match(/const PROJECT_URL = ("[^"]+");/)?.[1];
const key = html.match(/const PUBLISHABLE_KEY = ("[^"]+");/)?.[1];
if (!project || !key || !JSON.parse(key).startsWith("sb_publishable_")) {
  throw new Error("Public Supabase configuration was not found");
}

if (process.argv.includes("--bridge")) {
  const template = readFileSync(new URL("./device-bridge.html", import.meta.url), "utf8");
  process.stdout.write(template.replace("__PROJECT__", project).replace("__PUBLIC_KEY__", key));
  process.exit(0);
}

const bridgeUrl = process.env.GUANSUN_V4_BRIDGE_URL ??
  "https://miti13137.github.io/guansun-package-board/v4-device.html";
const source = readFileSync(new URL("./bookmark.js", import.meta.url), "utf8");
const script = `(async()=>{ ${source}\nawait runBookmark(${JSON.stringify(bridgeUrl)}); })().catch(()=>alert("V4 同步無法啟動，請聯絡管理員。"));void 0;`;
const bookmark = "javascript:" + encodeURIComponent(script);
if (process.argv.includes("--chrome")) {
  process.stdout.write(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>觀日大地 V4 測試書籤</TITLE>
<H1>觀日大地 V4 測試書籤</H1>
<DL><p>
  <DT><A HREF="${bookmark}">觀日大地 V4 同步測試</A>
</DL><p>
`);
} else {
  process.stdout.write(bookmark + "\n");
}
