import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { setImmediate as tick } from 'node:timers/promises';
import { dotsProvider, parseDotsFile, replyHint } from '../src/providers/dots.js';
import { openHostClient } from '../src/client/factory.js';
import { HostClientError } from '../src/client/types.js';
import { HttpHostClient } from '../src/client/host.js';

function tempFile(t) {
    const dir = mkdtempSync(join(tmpdir(), 'grok-dots-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return join(dir, 'inbox', 'dots.jsonl');
}

function line(id, role, text, extra = {}) {
    return JSON.stringify({ v: 1, id, ts: '2026-12-04T10:00:00+09:00', from: role === 'user' ? 'me' : 'dots', role, text, ...extra });
}

// Fake Grok Bot client that records relayed prompts and what the file held at that moment.
function fakeGrokbot(file, agents = [{ id: 'gb-1', name: '가붕이', isGroup: false }, { id: 'gb-2', name: 'Ada', isGroup: false }], fail) {
    const sent = [];
    return {
        sent,
        source: 'desktop',
        async listAgents() { return agents; },
        async sendPrompt(input) {
            sent.push({ ...input, fileAtSend: readFileSync(file, 'utf8') });
            if (fail) throw new HostClientError('host-down', fail);
            return { accepted: true, status: 'idle', elapsedMs: 1 };
        },
    };
}

function fileLines(file) {
    return readFileSync(file, 'utf8').trim().split('\n').map((row) => JSON.parse(row));
}

test('parses lines in order, skipping malformed ones and repeated ids', () => {
    const turns = parseDotsFile([
        line('a1', 'user', '질문'),
        '{"v":1,"id":"broken"',
        line('a2', 'assistant', 'answer', { reply_to: 'a1', ref: 'x', attachments: [{ path: '/Users/x/.grokbot/inbox/dots-files/p.png', mime: 'image/png' }, { path: 'relative.png' }] }),
        line('a2', 'assistant', 'duplicate loses'),
        JSON.stringify({ v: 2, id: 'v2', ts: '2026-12-04T10:00:00+09:00', from: 'dots', role: 'assistant', text: 'x' }),
        JSON.stringify({ v: 1, id: 'nots', from: 'dots', role: 'assistant', text: 'x' }),
        JSON.stringify({ v: 1, id: 'badts', ts: 'yesterday', from: 'dots', role: 'assistant', text: 'x' }),
        JSON.stringify({ v: 1, id: 'badrole', ts: '2026-12-04T10:00:00+09:00', from: 'dots', role: 'system', text: 'x' }),
        '',
        line('a3', 'user', 'last'),
    ].join('\n') + '\n');
    assert.deepEqual(turns.map((turn) => turn.id), ['a1', 'a2', 'a3']);
    assert.deepEqual(turns[0], { id: 'a1', role: 'user', speaker: 'you', text: '질문', timestampMs: Date.parse('2026-12-04T01:00:00Z') });
    assert.equal(turns[1].text, 'answer');
    assert.equal(turns[1].speakerId, 'dots');
    assert.deepEqual(turns[1].images, [{ path: '/Users/x/.grokbot/inbox/dots-files/p.png', alt: 'p.png', mime: 'image/png' }]);
});

test('transcript reads the file in order, honors limit and tolerates a missing file', async (t) => {
    const file = tempFile(t);
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file } });
    assert.deepEqual(await client.getTranscript('dots'), []);
    assert.deepEqual(await client.listAgents(), [{ id: 'dots', name: 'dots', isGroup: false }]);
    mkdirSync(dirname(file));
    writeFileSync(file, [line('1', 'user', 'one'), line('2', 'assistant', 'two'), line('3', 'user', 'three')].join('\n') + '\n');
    assert.deepEqual((await client.getTranscript('dots')).map((turn) => turn.text), ['one', 'two', 'three']);
    assert.deepEqual((await client.getTranscript('dots', 2, { hydrate: false })).map((turn) => turn.text), ['two', 'three']);
    assert.deepEqual(await client.interrupt('dots'), { hadActiveRun: false });
});

test('send appends the user line first, then relays the exact prompt to 가붕이', async (t) => {
    const file = tempFile(t);
    const grokbot = fakeGrokbot(file);
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: grokbot });
    const before = Date.now();
    const result = await client.sendPrompt({ agentId: 'dots', prompt: '안녕 dots', wait: false });
    assert.equal(result.accepted, true);
    const [rec] = fileLines(file);
    assert.deepEqual(Object.keys(rec), ['v', 'id', 'ts', 'from', 'role', 'text']);
    assert.equal(rec.v, 1);
    assert.equal(rec.from, 'me');
    assert.equal(rec.role, 'user');
    assert.equal(rec.text, '안녕 dots');
    assert(readFileSync(file, 'utf8').endsWith('}\n'));
    assert.match(rec.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/);
    assert(Math.abs(Date.parse(rec.ts) - before) < 5000);
    assert.match(rec.id, /^dr-\d{8}-\d{6}-[0-9a-f]{4}$/);
    assert.equal(rec.id.slice(3, 18), rec.ts.slice(0, 19).replace(/[-:]/g, '').replace('T', '-'));
    assert.equal(grokbot.sent.length, 1);
    assert.equal(grokbot.sent[0].agentId, 'gb-1');
    assert.equal(grokbot.sent[0].prompt, `[dots-relay id=${rec.id}] 안녕 dots\n\n${replyHint(rec.id)}`);
    assert.equal(grokbot.sent[0].wait, false);
    assert(grokbot.sent[0].fileAtSend.includes(rec.id));
    const other = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file, GROK_TUI_DOTS_RELAY_BOT: 'Ada' }, defaultClient: grokbot });
    await other.sendPrompt({ agentId: 'dots', prompt: 'via Ada' });
    assert.equal(grokbot.sent[1].agentId, 'gb-2');
});

test('missing relay bot or failed relay surfaces an error and keeps the user line', async (t) => {
    const file = tempFile(t);
    const noBot = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: fakeGrokbot(file, [{ id: 'gb-2', name: 'Ada', isGroup: false }]) });
    await assert.rejects(noBot.sendPrompt({ agentId: 'dots', prompt: 'lost?' }),
        (err) => err instanceof HostClientError && /Relay bot "가붕이" not found/.test(err.message));
    const failing = fakeGrokbot(file, undefined, 'gateway down');
    const broken = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: failing });
    await assert.rejects(broken.sendPrompt({ agentId: 'dots', prompt: 'again' }), /gateway down/);
    assert.equal(failing.sent.length, 1);
    assert.deepEqual(fileLines(file).map((rec) => rec.text), ['lost?', 'again']);
});

test('a trailing line without its newline is ignored until the newline arrives', async (t) => {
    const file = tempFile(t);
    mkdirSync(dirname(file));
    writeFileSync(file, line('p1', 'user', 'done') + '\n' + line('p2', 'assistant', 'still writing'));
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file } });
    assert.deepEqual((await client.getTranscript('dots')).map((turn) => turn.id), ['p1']);
    appendFileSync(file, '\n');
    assert.deepEqual((await client.getTranscript('dots')).map((turn) => turn.id), ['p1', 'p2']);
});

test('aborting a dots send never interrupts the shared relay bot', async (t) => {
    const file = tempFile(t);
    const methods = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    // Real HttpHostClient over a fake fetch: it interrupts on abort only if given the signal.
    const grokbot = new HttpHostClient({ gatewayUrl: 'http://127.0.0.1:9', token: 'fixture', fetch: async (url) => {
        const method = String(url).split('/api/')[1];
        methods.push(method);
        if (method === 'listAgents') return Response.json({ agents: [{ id: 'gb-1', name: '가붕이' }] });
        if (method === 'sendPrompt') { await gate; return Response.json({ accepted: true }); }
        return Response.json({ hadActiveRun: true });
    } });
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: grokbot });
    const controller = new AbortController();
    const sending = client.sendPrompt({ agentId: 'dots', prompt: 'long task', wait: false, signal: controller.signal });
    while (!methods.includes('sendPrompt')) await tick();
    controller.abort();
    release();
    assert.equal((await sending).status, 'idle');
    await tick();
    assert.deepEqual(methods, ['listAgents', 'sendPrompt']);
});

test('a relay that is not accepted surfaces an error and keeps the user line', async (t) => {
    const file = tempFile(t);
    const grokbot = fakeGrokbot(file);
    grokbot.sendPrompt = async () => ({ accepted: false, status: 'idle', elapsedMs: 0 });
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: grokbot });
    await assert.rejects(client.sendPrompt({ agentId: 'dots', prompt: 'refused' }),
        (err) => err instanceof HostClientError && /did not accept/.test(err.message) && /but not delivered/.test(err.message));
    assert.deepEqual(fileLines(file).map((rec) => rec.text), ['refused']);
});

test('our append never glues onto a partial line left by another writer', async (t) => {
    const file = tempFile(t);
    mkdirSync(dirname(file));
    writeFileSync(file, line('w1', 'assistant', 'cut off'));
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: fakeGrokbot(file) });
    await client.sendPrompt({ agentId: 'dots', prompt: 'first' });
    await client.sendPrompt({ agentId: 'dots', prompt: 'second' });
    const content = readFileSync(file, 'utf8');
    assert(!content.includes('\n\n'));
    assert.deepEqual(fileLines(file).map((rec) => rec.text), ['cut off', 'first', 'second']);
    assert.deepEqual(parseDotsFile(content).map((turn) => turn.text), ['cut off', 'first', 'second']);
});

test('abort during the relay bot lookup skips the relay and keeps the user line', async (t) => {
    const file = tempFile(t);
    const grokbot = fakeGrokbot(file);
    const controller = new AbortController();
    const list = grokbot.listAgents;
    grokbot.listAgents = async () => { controller.abort(); return list(); };
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: grokbot });
    const result = await client.sendPrompt({ agentId: 'dots', prompt: 'never mind', wait: false, signal: controller.signal });
    assert.equal(result.accepted, true);
    assert.equal(result.status, 'cancelled');
    assert.equal(grokbot.sent.length, 0);
    assert.deepEqual(fileLines(file).map((rec) => rec.text), ['never mind']);
});

test('image attachments are rejected before anything is written', async (t) => {
    const file = tempFile(t);
    const grokbot = fakeGrokbot(file);
    const client = await dotsProvider.open({ env: { GROK_TUI_DOTS_FILE: file }, defaultClient: grokbot });
    await assert.rejects(client.sendPrompt({ agentId: 'dots', prompt: 'pic', images: [{ path: '/tmp/a.png' }] }), /cannot receive images/);
    assert.throws(() => readFileSync(file), { code: 'ENOENT' });
    assert.equal(grokbot.sent.length, 0);
});

test('composite exposes dots as dots:dots and relays through the default client', async (t) => {
    const file = tempFile(t);
    const env = { GROK_TUI_PROVIDERS: 'mock,dots', GROK_TUI_DOTS_FILE: file };
    const mockOptions = { agents: [{ id: 'relay-1', name: '가붕이', isGroup: false }], transcripts: {}, replyDelayMs: 0 };
    const client = await openHostClient({ mock: true, config: {}, env, mockOptions });
    assert.deepEqual((await client.listAgents()).map((agent) => agent.id), ['relay-1', 'dots:dots']);
    mkdirSync(dirname(file));
    writeFileSync(file, line('r1', 'assistant', 'hello from dots') + '\n');
    const [turn] = await client.getTranscript('dots:dots', undefined, { hydrate: false });
    assert.equal(turn.text, 'hello from dots');
    assert.equal(turn.speakerId, 'dots:dots');
    await client.sendPrompt({ agentId: 'dots:dots', prompt: 'hi', wait: false });
    const relayId = fileLines(file).at(-1).id;
    const relayed = await client.getTranscript('relay-1');
    assert.equal(relayed.at(-1).text, `[dots-relay id=${relayId}] hi\n\n${replyHint(relayId)}`);
});
