import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendOnce } from '../src/send.js';

function fakeClient(result = { accepted: true, status: 'queued' }) {
    const sent = [];
    return {
        sent,
        open: async () => ({
            listAgents: async () => [{ id: 'a1', name: 'AgentDesk' }, { id: 'b2', name: '가붕이' }],
            sendPrompt: async (input) => { sent.push(input); return result; },
        }),
    };
}

test('sends to the agent matched by name without waiting', async () => {
    const f = fakeClient();
    const bot = await sendOnce({ agent: '가붕이', text: 'hello', open: f.open });
    assert.equal(bot.id, 'b2');
    assert.deepEqual(f.sent, [{ agentId: 'b2', prompt: 'hello', wait: false }]);
});

test('unknown agent and refused sends are errors', async () => {
    await assert.rejects(sendOnce({ agent: 'nobody', text: 'x', open: fakeClient().open }), /not found/);
    await assert.rejects(sendOnce({ agent: 'AgentDesk', text: 'x', open: fakeClient({ accepted: false, status: 'refused' }).open }), /did not accept/);
});
