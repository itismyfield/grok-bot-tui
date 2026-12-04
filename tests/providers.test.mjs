import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openComposite } from '../src/providers/composite.js';
import { enabledProviderIds } from '../src/providers/index.js';
import { openHostClient } from '../src/client/factory.js';
import { MockHostClient } from '../src/client/mock.js';
import { HostClientError } from '../src/client/types.js';

// Fake provider recording every call with the id it received.
function fakeProvider(id, agents, calls, { failOpen = false, failList = false } = {}) {
    return {
        id, label: id,
        async open() {
            if (failOpen) throw new HostClientError('host-down', `${id} is down`);
            return {
                source: id, rosterCacheKey: `${id}key`,
                async listAgents() {
                    if (failList) throw new HostClientError('host-down', `${id} list failed`);
                    return agents.map((agent) => ({ ...agent }));
                },
                async getTranscript(agentId, limit, options) {
                    calls.push([id, 'getTranscript', agentId, limit, options]);
                    return [{ id: 't1', role: 'assistant', speaker: 'Bot', speakerId: agentId, text: 'hi' }, { id: 't2', role: 'user', speaker: 'you', text: 'yo' }];
                },
                async hydrateTranscript(agentId, turns) {
                    calls.push([id, 'hydrateTranscript', agentId, turns.map((turn) => turn.speakerId)]);
                    return turns;
                },
                async sendPrompt(input) {
                    calls.push([id, 'sendPrompt', input.agentId, input.prompt, input.wait]);
                    return { accepted: true, status: 'idle', elapsedMs: 0 };
                },
                async interrupt(agentId) {
                    calls.push([id, 'interrupt', agentId]);
                    return { hadActiveRun: true };
                },
            };
        },
    };
}

const MAIN = [{ id: 'uuid-a', name: 'Ada', isGroup: false }];
const DOTS = [
    { id: 'd1', name: 'Dot', isGroup: false },
    { id: 'room', name: 'Room', isGroup: true, memberIds: ['d1'], members: [{ id: 'd1', name: 'Dot' }] },
];

test('enabled providers default to grokbot and --mock swaps grokbot for mock', () => {
    assert.deepEqual(enabledProviderIds({}, false), ['grokbot']);
    assert.deepEqual(enabledProviderIds({ GROK_TUI_PROVIDERS: ' grokbot, Dots ,grokbot' }, false), ['grokbot', 'dots']);
    assert.deepEqual(enabledProviderIds({}, true), ['mock']);
    assert.deepEqual(enabledProviderIds({ GROK_TUI_PROVIDERS: 'grokbot,dots' }, true), ['mock', 'dots']);
});

test('default provider alone is returned unwrapped with unchanged ids', async () => {
    const calls = [];
    const client = await openComposite([fakeProvider('grokbot', MAIN, calls)], 'grokbot', {});
    assert.equal(client.source, 'grokbot');
    assert.equal(client.rosterCacheKey, 'grokbotkey');
    assert.deepEqual((await client.listAgents()).map((agent) => agent.id), ['uuid-a']);
});

test('--mock opens the same MockHostClient as before', async () => {
    const client = await openHostClient({ mock: true, config: {}, env: {} });
    assert(client instanceof MockHostClient);
    const ids = (await client.listAgents()).map((agent) => agent.id);
    assert.deepEqual(ids, (await new MockHostClient().listAgents()).map((agent) => agent.id));
});

test('composite merges rosters and prefixes only non-default agents', async () => {
    const calls = [];
    const client = await openComposite([fakeProvider('grokbot', MAIN, calls), fakeProvider('dots', DOTS, calls)], 'grokbot', {});
    const roster = await client.listAgents();
    assert.deepEqual(roster.map((agent) => agent.id), ['uuid-a', 'dots:d1', 'dots:room']);
    assert.deepEqual(roster[2].memberIds, ['dots:d1']);
    assert.deepEqual(roster[2].members, [{ id: 'dots:d1', name: 'Dot' }]);
    assert.equal(client.rosterCacheKey, 'grokbotkey-dots');
});

test('composite routes by prefix and strips it before calling the provider', async () => {
    const calls = [];
    const client = await openComposite([fakeProvider('grokbot', MAIN, calls), fakeProvider('dots', DOTS, calls)], 'grokbot', {});
    const dotsTurns = await client.getTranscript('dots:d1', 20, { hydrate: false });
    assert.equal(dotsTurns[0].speakerId, 'dots:d1');
    assert.equal(dotsTurns[1].speakerId, undefined);
    await client.hydrateTranscript('dots:d1', dotsTurns);
    await client.sendPrompt({ agentId: 'dots:room', prompt: 'hello', wait: false });
    assert.deepEqual(await client.interrupt('dots:d1'), { hadActiveRun: true });
    const mainTurns = await client.getTranscript('uuid-a', undefined, { hydrate: false });
    assert.equal(mainTurns[0].speakerId, 'uuid-a');
    await client.sendPrompt({ agentId: 'uuid-a', prompt: 'hey' });
    await client.interrupt('uuid-a');
    assert.deepEqual(calls, [
        ['dots', 'getTranscript', 'd1', 20, { hydrate: false }],
        ['dots', 'hydrateTranscript', 'd1', ['d1', undefined]],
        ['dots', 'sendPrompt', 'room', 'hello', false],
        ['dots', 'interrupt', 'd1'],
        ['grokbot', 'getTranscript', 'uuid-a', undefined, { hydrate: false }],
        ['grokbot', 'sendPrompt', 'uuid-a', 'hey', undefined],
        ['grokbot', 'interrupt', 'uuid-a'],
    ]);
});

test('failing secondary provider is omitted and the rest keep working', async () => {
    const calls = [];
    const openFail = await openComposite([fakeProvider('grokbot', MAIN, calls), fakeProvider('dots', DOTS, calls, { failOpen: true })], 'grokbot', {});
    assert.equal(openFail.source, 'grokbot');
    assert.deepEqual((await openFail.listAgents()).map((agent) => agent.id), ['uuid-a']);
    const listFail = await openComposite([fakeProvider('grokbot', MAIN, calls), fakeProvider('dots', DOTS, calls, { failList: true })], 'grokbot', {});
    assert.deepEqual((await listFail.listAgents()).map((agent) => agent.id), ['uuid-a']);
});

test('default provider failures surface as before', async () => {
    await assert.rejects(openComposite([fakeProvider('grokbot', MAIN, [], { failOpen: true }), fakeProvider('dots', DOTS, [])], 'grokbot', {}),
        (err) => err instanceof HostClientError && err.kind === 'host-down' && err.message === 'grokbot is down');
    const client = await openComposite([fakeProvider('grokbot', MAIN, [], { failList: true }), fakeProvider('dots', DOTS, [])], 'grokbot', {});
    await assert.rejects(client.listAgents(), /grokbot list failed/);
});

test('without the default provider every id is prefixed', async () => {
    const client = await openComposite([fakeProvider('dots', DOTS, [])], 'grokbot', {});
    assert.deepEqual((await client.listAgents()).map((agent) => agent.id), ['dots:d1', 'dots:room']);
    await assert.rejects(client.getTranscript('uuid-a'), /No provider for agent "uuid-a"/);
    await assert.rejects(openComposite([fakeProvider('dots', DOTS, [], { failOpen: true })], 'grokbot', {}), /dots is down/);
});

test('unknown provider id is a clear config error', async () => {
    await assert.rejects(openHostClient({ mock: true, config: {}, env: { GROK_TUI_PROVIDERS: 'nope' } }),
        (err) => err instanceof HostClientError && /Unknown provider "nope"/.test(err.message));
});
