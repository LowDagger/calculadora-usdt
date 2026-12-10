import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelegramHandler } from '../api/telegram.mjs';
import { OFFICIAL_COMMUNITY_CHAT_ID } from '../api/telegram-app-handler.mjs';

const group = { id: Number(OFFICIAL_COMMUNITY_CHAT_ID), type: 'supergroup' };
const admin = { id: 12345, is_bot: false };
const privateChat = { id: admin.id, type: 'private' };
const admins = [
  { status: 'creator', user: admin },
  { status: 'administrator', user: { id: 12346, is_bot: false } },
  { status: 'administrator', user: { id: 999, is_bot: true } }
];

function createHarness(apiResults = {}) {
  const calls = [];
  const handler = createTelegramHandler({
    getEnv: () => ({ TELEGRAM_BOT_TOKEN: '999:test_token' }),
    logger: { info() {}, error() {} },
    fetchImpl: async (url, init) => {
      const method = new URL(url).pathname.split('/').at(-1);
      calls.push({ method, payload: JSON.parse(init.body) });
      return Response.json({ ok: true, result: apiResults[method] ?? true });
    }
  });
  return {
    calls,
    async update(update) {
      const response = await handler.fetch(new Request('https://example.test/api/telegram', {
        method: 'POST',
        body: JSON.stringify(update)
      }));
      assert.equal(response.status, 200);
      return response.json();
    }
  };
}

function message(text, chat = group, from = admin) {
  return { message_id: 7, chat, from, text };
}

test('group calculation, help and rate commands send only links without querying rates', async () => {
  for (const command of ['/calc', '/calc@calcuflowbot 500 bdv', '/tasas', '/ayuda', '/privado']) {
    const { calls, update } = createHarness();
    assert.equal((await update({ message: message(command) })).status, 'group_discussion_link_sent');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, 'sendMessage');
    assert.equal(calls[0].payload.reply_to_message_id, 7);
    assert.deepEqual(calls[0].payload.reply_markup.inline_keyboard[0].map(button => button.url), [
      'https://t.me/calcuflowbot?startapp',
      'https://t.me/calcuflowbot?start=calc'
    ]);
  }
});

test('old group panels only acknowledge the person who taps and never send or edit the group card', async () => {
  for (const data of ['new', 'rates', 'banks', 'custom:bdv|u:12345', 'amount:bdv:100|u:12345']) {
    const { calls, update } = createHarness();
    const result = await update({
      callback_query: { id: 'tap', data, from: admin, message: message('', group) }
    });
    assert.equal(result.status, 'group_discussion_callback');
    assert.deepEqual(calls.map(call => call.method), ['answerCallbackQuery']);
  }
});

test('discussion, legacy amount replies, edited commands and commands for other bots make no requests', async () => {
  const { calls, update } = createHarness();
  const oldPrompt = {
    message_id: 8,
    text: 'Escribe el monto en USD\nCF-MONTO:bdv:9:12345',
    from: { id: 999, is_bot: true, username: 'calcuflowbot' }
  };
  assert.equal((await update({ message: message('¿Qué banco les funcionó?') })).status, 'ignored_group_conversation');
  assert.equal((await update({ message: { ...message('375'), reply_to_message: oldPrompt } })).status,
    'ignored_group_conversation');
  assert.equal((await update({ edited_message: message('/calc') })).status, 'ignored_group_edit');
  assert.equal((await update({ message: message('/calc@otro_bot') })).status, 'ignored_other_bot_command');
  assert.deepEqual(calls, []);
});

test('private summary checks current Telegram admins before sending only aggregate counts', async () => {
  const { calls, update } = createHarness({ getChatAdministrators: admins, getChatMemberCount: 123 });
  assert.equal((await update({ message: message('/resumen', privateChat) })).status, 'group_summary_sent');
  assert.deepEqual(calls.map(call => call.method), ['getChatAdministrators', 'getChatMemberCount', 'sendMessage']);
  assert.equal(String(calls[0].payload.chat_id), OFFICIAL_COMMUNITY_CHAT_ID);
  assert.equal(String(calls[1].payload.chat_id), OFFICIAL_COMMUNITY_CHAT_ID);
  assert.equal(calls[2].payload.chat_id, admin.id);
  assert.match(calls[2].payload.text, /Miembros: 123\nAdministradores \(sin bots\): 2/);
  assert.doesNotMatch(calls[2].payload.text, /12345|12346/);
});

test('public, unauthorized, mismatched, and unverifiable requests disclose no summary', async () => {
  const { calls, update } = createHarness({ getChatAdministrators: admins });
  assert.equal((await update({ message: message('/resumen') })).status, 'ignored_public_group_summary');
  const visitor = { id: 23456, is_bot: false };
  const visitorChat = { id: visitor.id, type: 'private' };
  assert.equal((await update({ message: message('/resumen', visitorChat, admin) })).status,
    'ignored_group_summary_sender');
  assert.equal((await update({ message: message('/resumen', visitorChat, visitor) })).status,
    'ignored_group_summary_non_admin');
  assert.deepEqual(calls.map(call => call.method), ['getChatAdministrators']);

  const invalid = createHarness({ getChatAdministrators: {} });
  assert.equal((await invalid.update({ message: message('/resumen', privateChat) })).status,
    'group_summary_unavailable');
  assert.deepEqual(invalid.calls.map(call => call.method), ['getChatAdministrators']);
});
