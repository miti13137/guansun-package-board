export const areas = ["356巷2弄", "356巷", "大樓"];

export function summarize(payload, households) {
  const list = typeof payload?.list === "string" ? JSON.parse(payload.list) : payload?.list;
  if (!Array.isArray(list)) throw new Error("智生活回傳格式異常");
  const counts = new Map();
  const owners = new Map();

  for (const [id, home] of Object.entries(households)) {
    if (!id.trim() || !areas.includes(home?.area) ||
        typeof home.address_label !== "string" ||
        !/^[\p{L}\p{N}\-－之]+$/u.test(home.address_label) ||
        home.address_label.length > 24 || home.address_label.includes("測試")) {
      throw new Error("戶別對照表格式錯誤");
    }
    const key = JSON.stringify([home.area, home.address_label]);
    if (owners.has(key)) throw new Error("戶別對照表出現重複顯示代碼");
    owners.set(key, id);
  }

  for (const parcel of list) {
    const id = typeof parcel?.tablet_id === "string" || Number.isSafeInteger(parcel?.tablet_id)
      ? String(parcel.tablet_id)
      : "";
    if (!id || !Object.hasOwn(households, id)) {
      throw new Error("有未核對的戶別，已保留上一批資料");
    }
    const home = households[id];
    const row = counts.get(id) ?? {area: home.area, address_label: home.address_label, package_count: 0};
    row.package_count++;
    counts.set(id, row);
  }
  return [...counts.values()];
}
