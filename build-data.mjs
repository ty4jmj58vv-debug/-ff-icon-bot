// Собирает компактный items.json из открытой базы
// https://github.com/KingofGames02/Free-Fire-Items-Library (папка Data/live)
// Запуск: node build-data.mjs   (Node 18+, без зависимостей)
import { writeFileSync } from "node:fs";

const BASE =
  "https://raw.githubusercontent.com/KingofGames02/Free-Fire-Items-Library/main/Data/live/";

async function get(file) {
  const r = await fetch(BASE + file);
  if (!r.ok) throw new Error(`${file}: HTTP ${r.status}`);
  return r;
}

const items = await (await get("FF_ItemsData.json")).json();
const locIds = await (await get("FF_LocId.json")).json();
const lines = (await (await get("loc_en.txt")).text()).split("\n");

// ключ названия -> номер строки (с единицы) в loc_en.txt
const row = new Map(locIds.map((l) => [l.Id, l.Row]));
const tr = (key) => {
  const r = row.get(key);
  return r && r <= lines.length ? lines[r - 1].trim() : "";
};

// [id, name, icon, category, rare]
const out = [];
for (const i of items) {
  const name = tr(i.Name) || i.Name || "";
  if (!name || !i.Icon) continue;
  out.push([String(i.Id), name, i.Icon, i.Category || i.Type || "", i.Rare || ""]);
}

if (out.length < 1000) throw new Error("слишком мало предметов: " + out.length);
writeFileSync("items.json", JSON.stringify(out));
console.log(`Готово: ${out.length} из ${items.length} предметов`);
