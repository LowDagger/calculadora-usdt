import { readFileSync } from 'node:fs';
import { OFFICIAL_COMMUNITY_CHAT_ID } from '../api/telegram-app-handler.mjs';

const CALCUFLOW_BOT_SENDER = 'user8806001707';
const caracasDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Caracas', year: 'numeric', month: '2-digit', day: '2-digit'
});

function messageText(message) {
  if (typeof message?.text === 'string') return message.text;
  if (!Array.isArray(message?.text)) return '';
  return message.text.map(part => typeof part === 'string' ? part : part?.text ?? '').join('');
}

function summarize(exportFile, since) {
  const data = JSON.parse(readFileSync(exportFile, 'utf8').replace(/^\uFEFF/, ''));
  if (`-100${data.id}` !== OFFICIAL_COMMUNITY_CHAT_ID || !Array.isArray(data.messages)) {
    throw new Error('El archivo no es una exportación del grupo oficial de CalcuFlow.');
  }

  const messages = data.messages.filter(entry => entry.type === 'message');
  const byId = new Map(messages.map(message => [message.id, message]));
  const days = new Map();
  let botPosts = 0;
  let memberBotMessages = 0;
  const otherSenders = new Set();

  function isBotWorkflow(message) {
    const text = messageText(message).trim();
    if (/^\/(?:calc(?:ular)?|c|tasas|start|privado|ayuda|bancos)(?:@calcuflowbot)?(?:\s|$)/i.test(text)) {
      return true;
    }
    if (!/^\d+(?:[.,]\d{1,2})?$/.test(text)) return false;
    const parent = byId.get(message.reply_to_message_id);
    return parent?.from_id === CALCUFLOW_BOT_SENDER && messageText(parent).includes('CF-MONTO:');
  }

  for (const message of messages) {
    const timestamp = Number(message.date_unixtime) * 1000;
    if (!Number.isFinite(timestamp) || timestamp <= 0) throw new Error('La exportación contiene una fecha no válida.');
    const date = caracasDate.format(timestamp);
    if (since && date < since) continue;
    const daily = days.get(date) ?? { messages: 0, botWorkflow: 0 };
    daily.messages++;
    if (message.from_id === CALCUFLOW_BOT_SENDER) {
      botPosts++;
      daily.botWorkflow++;
    } else if (isBotWorkflow(message)) {
      memberBotMessages++;
      daily.botWorkflow++;
    } else if (typeof message.from_id === 'string') {
      otherSenders.add(message.from_id);
    }
    days.set(date, daily);
  }

  const daily = [...days.entries()].sort(([left], [right]) => left.localeCompare(right));
  const total = daily.reduce((sum, [, day]) => sum + day.messages, 0);
  const botWorkflow = botPosts + memberBotMessages;
  return {
    firstDay: daily[0]?.[0] ?? null,
    lastDay: daily.at(-1)?.[0] ?? null,
    messages: total,
    botPosts,
    memberBotMessages,
    botWorkflowPercent: total ? Number((botWorkflow * 100 / total).toFixed(1)) : 0,
    otherSenders: otherSenders.size,
    daily: Object.fromEntries(daily)
  };
}

try {
  const [exportFile, since] = process.argv.slice(2);
  if (!exportFile || (since && (!/^\d{4}-\d{2}-\d{2}$/.test(since) ||
    new Date(since).toJSON()?.slice(0, 10) !== since))) {
    throw new Error('Uso: node scripts/summarize-telegram-export.mjs <result.json> [AAAA-MM-DD]');
  }
  console.log(JSON.stringify(summarize(exportFile, since), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
