// Cloudflare Worker: Telegram-бот (webhook). Ищет предмет по Item ID,
// Icon ID или английскому названию и присылает иконку.
// База вшита в воркер (items.json), на запросе ничего не скачивается.
// Секреты: BOT_TOKEN, WEBHOOK_SECRET.
// Подключить бота к Telegram: открыть /setwebhook?key=WEBHOOK_SECRET
import rows from "./items.json";

const CDN_URL = "https://cdn.jsdelivr.net/gh/ShahGCreator/icon@main/PNG/";
const MAX_RESULTS = 3;

// Выполняется один раз при старте воркера, а не на каждый запрос
const items = rows.map(([id, name, icon, type, rare]) => ({
  id, name, icon, type, rare,
  _name: name.toLowerCase(),
  _icon: icon.toLowerCase(),
}));

function search(q) {
  q = q.trim().toLowerCase();
  if (!q) return [];
  if (/^\d+$/.test(q)) return items.filter((i) => i.id === q);

  const exactIcon = items.filter((i) => i._icon === q);
  if (exactIcon.length) return exactIcon;

  const scored = [];
  for (const i of items) {
    let s = 0;
    if (i._name === q) s = 4;
    else if (i._name.startsWith(q)) s = 3;
    else if (i._name.includes(q)) s = 2;
    else if (i._icon.includes(q)) s = 1;
    if (s) scored.push([s, i]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function handle(msg, env) {
  const chat = msg.chat.id;
  const text = msg.text.trim();

  if (text.startsWith("/start")) {
    return tg(env, "sendMessage", {
      chat_id: chat,
      text: "Отправь Item ID, Icon ID или название на английском.",
    });
  }

  const found = search(text);
  if (!found.length) {
    return tg(env, "sendMessage", { chat_id: chat, text: "Ничего не найдено." });
  }

  for (const it of found.slice(0, MAX_RESULTS)) {
    const url = `${CDN_URL}${it.id}.png`;
    const caption = `${it.name}\nID: ${it.id}\nIcon: ${it.icon}\n${it.type} · ${it.rare}`;
    const res = await tg(env, "sendDocument", { chat_id: chat, document: url, caption });
    if (!res.ok) {
      await tg(env, "sendMessage", { chat_id: chat, text: `${caption}\n(иконки в базе нет)` });
    }
  }

  if (found.length > MAX_RESULTS) {
    await tg(env, "sendMessage", {
      chat_id: chat,
      text: `Найдено ещё ${found.length - MAX_RESULTS}. Уточни запрос.`,
    });
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);

    if (req.method === "GET") {
      if (url.pathname === "/setwebhook" && url.searchParams.get("key") === env.WEBHOOK_SECRET) {
        const res = await tg(env, "setWebhook", {
          url: url.origin + "/",
          secret_token: env.WEBHOOK_SECRET,
        });
        return new Response(JSON.stringify(res));
      }
      return new Response("ok");
    }

    if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("forbidden", { status: 403 });
    }
    const update = await req.json();
    if (update.message?.text) ctx.waitUntil(handle(update.message, env));
    return new Response("ok");
  },
};
