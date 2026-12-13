import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const project = html.match(/const PROJECT_URL = ("[^"]+");/)?.[1];
const key = html.match(/const PUBLISHABLE_KEY = ("[^"]+");/)?.[1];
if (!project || !key || !JSON.parse(key).startsWith("sb_publishable_")) {
  throw new Error("Public Supabase configuration was not found");
}

const source = readFileSync(new URL("./bookmark.js", import.meta.url), "utf8");
const script = `(async()=>{ ${source}\nawait runBookmark(${project}, ${key}); })().catch(()=>alert("V4 同步無法啟動，請聯絡管理員。"));void 0;`;
process.stdout.write("javascript:" + encodeURIComponent(script) + "\n");
