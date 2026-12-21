// Cloudflare Worker: Telegram-бот (webhook). Ищет предмет по Item ID,
// Icon ID или английскому названию и присылает иконку.
// Есть меню команд, кнопки выбора и просмотр по категориям.
// База вшита в воркер (items.json), на запросе ничего не скачивается.
// Секреты: BOT_TOKEN, WEBHOOK_SECRET.
// Подключить бота и меню команд: открыть /setwebhook?key=WEBHOOK_SECRET
import rows from "./items.json";
import extraRows from "./extras.json"; // записи без иконки/названия

const CDN_URL = "https://cdn.jsdelivr.net/gh/ShahGCreator/icon@main/PNG/";
const PAGE = 10; // предметов на странице
const CAT_PAGE = 12; // категорий на странице

// Выполняется один раз при старте воркера, а не на каждый запрос
const items = rows.map(([id, name, icon, type, rare]) => ({
  id, name, icon, type: type || "Other", rare,
  _name: name.toLowerCase(),
  _icon: icon.toLowerCase(),
}));
const extras = extraRows.map(([id, name, cat, type, rare]) => ({
  id, name, cat, type, rare, _name: name.toLowerCase(),
}));
const byId = new Map(items.map((i) => [i.id, i]));

const catMap = new Map();
for (const it of items) {
  if (!catMap.has(it.type)) catMap.set(it.type, []);
  catMap.get(it.type).push(it);
}
const cats = [...catMap.entries()]
  .sort((a, b) => b[1].length - a[1].length)
  .map(([name, list]) => ({
    name,
    list: list.sort((a, b) => (a._name < b._name ? -1 : a._name > b._name ? 1 : 0)),
  }));

const HELP =
  "Как пользоваться:\n" +
  "• Отправь Item ID (число), Icon ID или название на английском.\n" +
  "• Если найдётся несколько предметов, выбери нужный кнопкой, листай стрелками.\n" +
  "• /categories — просмотр по категориям и поиск внутри категории.";

function search(q, pool) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  if (/^\d+$/.test(q)) return pool.filter((i) => i.id === q);

  const exactIcon = pool.filter((i) => i._icon === q);
  if (exactIcon.length) return exactIcon;

  const scored = [];
  for (const i of pool) {
    let s = 0;
    if (i._name === q) s = 4;
    else if (i._name.startsWith(q)) s = 3;
    else if (i._name.includes(q)) s = 2;
    else if (i._icon.includes(q)) s = 1;
    if (s) scored.push([s, i]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

// ─── Telegram ─────────────────────────────────────────────────────────────────
async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

const send = (env, chat, text, markup) =>
  tg(env, "sendMessage", { chat_id: chat, text, ...(markup && { reply_markup: markup }) });

// если есть message_id, правим сообщение на месте, иначе шлём новое
const show = (env, chat, mid, text, markup) =>
  mid
    ? tg(env, "editMessageText", { chat_id: chat, message_id: mid, text, reply_markup: markup })
    : send(env, chat, text, markup);

const cut = (s, n = 48) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const CATS_BTN = [{ text: "📂 Категории", callback_data: "cats:0" }];

async function sendItem(env, chat, it) {
  const url = `${CDN_URL}${it.id}.png`;
  const caption = `${it.name}\nID: ${it.id}\nIcon: ${it.icon}\n${it.type} · ${it.rare}`;
  const res = await tg(env, "sendDocument", { chat_id: chat, document: url, caption });
  if (!res.ok) await send(env, chat, `${caption}\n(иконки в базе нет)`);
}

// Записи без иконки: ищем по ID и по названию, если оно есть
function searchExtras(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  if (/^\d+$/.test(q)) return extras.filter((e) => e.id === q);
  return extras.filter((e) => e._name && e._name.includes(q));
}

const extraInfo = (e) =>
  `${e.name || "(без названия)"}\nID: ${e.id}\nКатегория: ${e.cat || "-"} · Тип: ${e.type} · ${e.rare}`;

async function sendExtra(env, chat, e) {
  // картинка по ID на CDN иногда есть, даже если иконки нет в данных
  const res = await tg(env, "sendDocument", {
    chat_id: chat,
    document: `${CDN_URL}${e.id}.png`,
    caption: extraInfo(e),
  });
  if (!res.ok) await send(env, chat, `${extraInfo(e)}\nПредмет есть в базе, но без иконки.`);
}

// ─── Меню категорий ───────────────────────────────────────────────────────────
function showCats(env, chat, page, mid) {
  const pages = Math.ceil(cats.length / CAT_PAGE);
  page = Math.min(Math.max(page, 0), pages - 1);
  const slice = cats.slice(page * CAT_PAGE, (page + 1) * CAT_PAGE);

  const kb = [];
  for (let i = 0; i < slice.length; i += 2) {
    kb.push(
      slice.slice(i, i + 2).map((c) => ({
        text: cut(`${c.name} (${c.list.length})`, 30),
        callback_data: `c:${cats.indexOf(c)}:0`,
      }))
    );
  }
  const nav = [];
  if (page > 0) nav.push({ text: "◀", callback_data: `cats:${page - 1}` });
  if (page < pages - 1) nav.push({ text: "▶", callback_data: `cats:${page + 1}` });
  if (nav.length) kb.push(nav);

  return show(env, chat, mid, `📂 Категории (стр. ${page + 1}/${pages}):`, { inline_keyboard: kb });
}

function showCat(env, chat, ci, page, mid) {
  const c = cats[ci];
  if (!c) return showCats(env, chat, 0, mid);
  const pages = Math.ceil(c.list.length / PAGE);
  page = Math.min(Math.max(page, 0), pages - 1);

  const kb = c.list
    .slice(page * PAGE, (page + 1) * PAGE)
    .map((it) => [{ text: cut(it.name), callback_data: `i:${it.id}` }]);

  const nav = [];
  if (page > 0) nav.push({ text: "◀", callback_data: `c:${ci}:${page - 1}` });
  nav.push({ text: `${page + 1}/${pages}`, callback_data: `c:${ci}:${page}` });
  if (page < pages - 1) nav.push({ text: "▶", callback_data: `c:${ci}:${page + 1}` });
  kb.push(nav);
  kb.push([{ text: "🔍 Искать здесь", callback_data: `s:${ci}` }, ...CATS_BTN]);

  return show(env, chat, mid, `📂 ${c.name}: ${c.list.length} шт.`, { inline_keyboard: kb });
}

// ─── Обработчики ──────────────────────────────────────────────────────────────
async function onText(msg, env) {
  const chat = msg.chat.id;
  const text = msg.text.trim();
  const cmd = text.startsWith("/") ? text.split(/[\s@]/)[0].toLowerCase() : null;

  if (cmd === "/start" || cmd === "/help") {
    return send(env, chat, HELP, { inline_keyboard: [CATS_BTN] });
  }
  if (cmd === "/categories") return showCats(env, chat, 0);
  if (cmd) return send(env, chat, "Неизвестная команда. Смотри /help");

  // ответ на «🔍 Поиск в категории «X»» ищет только внутри этой категории
  let pool = items;
  let scope = "";
  const m = (msg.reply_to_message?.text || "").match(/^🔍 Поиск в категории «(.+?)»/);
  if (m) {
    const c = cats.find((x) => x.name === m[1]);
    if (c) {
      pool = c.list;
      scope = ` в «${c.name}»`;
    }
  }

  const query = text.replace(/\s+/g, " ").slice(0, 200);
  const found = search(query, pool);
  if (!found.length) {
    const ex = pool === items ? searchExtras(query) : [];
    if (ex.length === 1) return sendExtra(env, chat, ex[0]);
    if (ex.length > 1) {
      const list = ex.slice(0, PAGE).map((e) => `• ${e.id}: ${e.name}`).join("\n");
      return send(env, chat, `Без иконки найдено ${ex.length}:\n${list}`);
    }
    return send(env, chat, `Ничего не найдено${scope}.`, { inline_keyboard: [CATS_BTN] });
  }
  if (found.length === 1) return sendItem(env, chat, found[0]);
  return showResults(env, chat, undefined, query, pool, m && scope ? m[1] : "", 0, found);
}

// Результаты поиска со стрелками. Запрос и категория хранятся в тексте
// сообщения, поэтому по нажатию стрелки их можно прочитать обратно.
function showResults(env, chat, mid, query, pool, catName, page, found) {
  found = found || search(query, pool);
  const pages = Math.max(1, Math.ceil(found.length / PAGE));
  page = Math.min(Math.max(page, 0), pages - 1);

  const kb = found
    .slice(page * PAGE, (page + 1) * PAGE)
    .map((it) => [{ text: cut(`${it.name} (${it.type})`), callback_data: `i:${it.id}` }]);

  if (pages > 1) {
    const nav = [];
    if (page > 0) nav.push({ text: "◀", callback_data: `r:${page - 1}` });
    nav.push({ text: `${page + 1}/${pages}`, callback_data: `r:${page}` });
    if (page < pages - 1) nav.push({ text: "▶", callback_data: `r:${page + 1}` });
    kb.push(nav);
  }

  const text =
    `🔎 ${query}\n` +
    (catName ? `📂 ${catName}\n` : "") +
    `Найдено: ${found.length}, стр. ${page + 1}/${pages}. Выбери:`;
  return show(env, chat, mid, text, { inline_keyboard: kb });
}

async function onCallback(cb, env) {
  await tg(env, "answerCallbackQuery", { callback_query_id: cb.id });
  if (!cb.message) return;
  const chat = cb.message.chat.id;
  const mid = cb.message.message_id;
  const d = cb.data || "";

  if (d.startsWith("i:")) {
    const it = byId.get(d.slice(2));
    if (it) await sendItem(env, chat, it);
  } else if (d.startsWith("r:")) {
    const lines = (cb.message.text || "").split("\n");
    if (!lines[0].startsWith("🔎 ")) return;
    const query = lines[0].slice(3);
    const catLine = lines.find((l) => l.startsWith("📂 "));
    const c = catLine ? cats.find((x) => x.name === catLine.slice(3)) : null;
    await showResults(env, chat, mid, query, c ? c.list : items, c ? c.name : "", parseInt(d.slice(2)) || 0);
  } else if (d.startsWith("cats:")) {
    await showCats(env, chat, parseInt(d.slice(5)) || 0, mid);
  } else if (d.startsWith("c:")) {
    const [, ci, p] = d.split(":");
    await showCat(env, chat, parseInt(ci), parseInt(p) || 0, mid);
  } else if (d.startsWith("s:")) {
    const c = cats[parseInt(d.slice(2))];
    if (c) {
      await send(env, chat, `🔍 Поиск в категории «${c.name}». Ответь на это сообщение названием.`, {
        force_reply: true,
        input_field_placeholder: "Название предмета",
      });
    }
  }
}

// ─── Вход ─────────────────────────────────────────────────────────────────────
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);

    if (req.method === "GET") {
      if (url.pathname === "/setwebhook" && url.searchParams.get("key") === env.WEBHOOK_SECRET) {
        const hook = await tg(env, "setWebhook", {
          url: url.origin + "/",
          secret_token: env.WEBHOOK_SECRET,
          allowed_updates: ["message", "callback_query"],
        });
        const cmds = await tg(env, "setMyCommands", {
          commands: [
            { command: "start", description: "Начать" },
            { command: "help", description: "Как пользоваться" },
            { command: "categories", description: "Категории предметов" },
          ],
        });
        return new Response(JSON.stringify({ webhook: hook, commands: cmds }));
      }
      return new Response("ok");
    }

    if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    const update = await req.json();
    if (update.message?.text) ctx.waitUntil(onText(update.message, env));
    else if (update.callback_query) ctx.waitUntil(onCallback(update.callback_query, env));
    return new Response("ok");
  },
};
