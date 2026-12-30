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

test('id wins over a name and duplicate names are rejected', async () => {
    const open = async () => ({
        listAgents: async () => [{ id: 'Twin2', name: 'x' }, { id: 'x', name: 'Twin' }, { id: 'y', name: 'Twin' }],
        sendPrompt: async () => ({ accepted: true }),
    });
    assert.equal((await sendOnce({ agent: 'x', text: 't', open })).id, 'x');
    await assert.rejects(sendOnce({ agent: 'Twin', text: 't', open }), /ambiguous/);
});

test('bad or repeated options exit 2 before sending', async () => {
    const { main } = await import('../src/send.js');
    const write = process.stderr.write;
    process.stderr.write = () => true;
    try {
        assert.equal(await main(['--agent', 'A', '-m']), 2);
        assert.equal(await main(['--agent', 'A', '--bogus', 'x']), 2);
        assert.equal(await main(['--agent', 'A', '-m', 'a', '-m', 'b']), 2);
        assert.equal(await main(['-m', 'hi']), 2);
        assert.equal(await main(['--agent', ' ', '-m', 'hi']), 2);
    } finally {
        process.stderr.write = write;
    }
});

test('tracked send reports busy only before transmission', async () => {
    const send = (status, sendPrompt = assert.fail) => sendOnce({
        agent: 'Ada', text: 'find', tracked: true,
        open: async () => ({ listAgents: async () => [{ id: 'Ada', ...status }], sendPrompt }),
    });
    assert.equal(await send({ isRunning: true }), null);
    assert.equal(await send({ isRunning: false, isComposingMessage: true }), null);
    await assert.rejects(send({ isGroup: true, isRunning: true }), /individual/);
    await assert.rejects(send({}), /idle/);
    assert.equal(await send({ isRunning: false }, async () => { throw Error('busy'); }), undefined);
    await assert.rejects(send({ isRunning: false }, async () => ({ accepted: false, status: 'busy' })), /did not accept/);
});

test('read returns only the matching completed message even while the bot is running', async () => {
    const { spawnSync } = await import('node:child_process');
    const read = (entries, status = {}) => {
        const child = spawnSync(process.execPath, ['bin/grok.js', 'read', '--mock', '--agent', 'Ada', '--after', 'test', '--json'], {
            input: JSON.stringify({ entries, isRunning: false, ...status }), encoding: 'utf8',
        });
        assert.equal(child.status, 0, child.stderr);
        return JSON.parse(child.stdout);
    };
    const question = { role: 'user', content: 'read only\n[request:test]\nfind X' };
    const reply = { role: 'assistant', content: 'result\n[final:test]' };
    const updates = ['searching', 'reading', 'checking', 'writing'].map(content => ({ role: 'assistant', content }));
    const turns = [{ role: 'assistant', content: 'old' }, question, ...updates, reply];
    assert.deepEqual(read(turns), { state: 'final', reply: 'result' });
    assert.deepEqual(read([question]), { state: 'idle' });
    assert.deepEqual(read([question], { isRunning: true }), { state: 'progress' });
    const interim = read(turns.slice(0, -1));
    assert.equal(interim.state, 'unmarked');
    assert.equal(interim.reply, undefined);
    assert.ok(interim.fingerprint);
    assert.deepEqual(read(turns.slice(0, -1)), interim);
    assert.notEqual(read([question, { ...reply, content: 'reading' }]).fingerprint, interim.fingerprint);
    assert.equal(read([question, { ...reply, content: 'result\n[final:te' }]).state, 'unmarked');
    assert.deepEqual(read([...turns, ...updates]), { state: 'final', reply: 'result' });
    assert.deepEqual(read([question, { ...reply, content: '[final:test]' }]), { state: 'invalid' });
    const other = { kind: 'message', fromUser: { name: 'someone' }, content: 'private' };
    assert.deepEqual(read([...turns, other, { ...reply, content: 'private answer' }]), { state: 'final', reply: 'result' });
    assert.deepEqual(read([question, other, reply]), { state: 'unknown' });
    assert.equal(read([question, updates[0], other, reply]).reply, undefined);
    assert.deepEqual(read([question, question, reply]), { state: 'unknown' });
    for (const status of [{ isRunning: true }, { isComposingMessage: true }, { isRunning: null }])
        assert.deepEqual(read(turns, status), { state: 'final', reply: 'result' });
    assert.deepEqual(read([question, { ...reply, streaming: true }]), { state: 'progress' });
    assert.deepEqual(read([reply]), { state: 'missing' });
    assert.deepEqual(read([question, { role: 'user', content: 'private' }, reply]), { state: 'unknown' });
    assert.deepEqual(read([question, { ...reply, content: 'late\n[final:previous]' }]), { state: 'unknown' });
    assert.deepEqual(read([question, { ...reply, fromAgent: {id:'another'} }]), { state: 'unknown' });
    assert.deepEqual(read([question], { isRunning: null }), { state: 'unknown' });
});
