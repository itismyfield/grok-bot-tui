import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

for (const key of ['GROK_BOT_GATEWAY_HEADERS', 'GROK_BOT_GATEWAY_URL', 'GROK_BOT_GATEWAY_TOKEN', 'CURSOR_ACCESS_TOKEN']) delete process.env[key];
process.env.GROK_BOT_TEST = '1';
process.env.CURSOR_API_BASE_URL = 'http://127.0.0.1:9';
const { connectGateway, gatewayCall } = await import('../src/client/vendor/gbot/gateway.js');

const PASSWORD = 'fixture-password';
function encrypt(text) {
    const key = crypto.pbkdf2Sync(PASSWORD, 'saltysalt', 1003, 16, 'sha1');
    const cipher = crypto.createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 32));
    return Buffer.concat([Buffer.from('v10'), cipher.update(text, 'utf8'), cipher.final()]).toString('base64');
}

function fixtureHome(extra = {}) {
    const home = mkdtempSync(join(tmpdir(), 'grok-reconnect-'));
    const dir = join(home, 'Library/Application Support/Grok Bot');
    mkdirSync(dir, { recursive: true });
    const descriptor = { baseUrl: 'http://127.0.0.1:9', token: 'desktop-token', headers: { 'x-anyrun-port-token': 'port-token' }, ...extra };
    writeFileSync(join(dir, 'gateway-descriptor.json'), JSON.stringify({ version: 4, entries: { a: { savedAtMs: 1, encrypted: encrypt(JSON.stringify(descriptor)) } } }));
    const accounts = { active: 'acct', accounts: { acct: { 'cursor-access-token': encrypt('access-token') } } };
    writeFileSync(join(dir, 'sand-secrets.json'), JSON.stringify({ 'cursor-accounts': JSON.stringify(accounts) }));
    return home;
}

test('after waking a hibernated pod the retry uses the EnsureSandBox route and its port token', async () => {
    const appSessionOptions = { home: fixtureHome(), platform: 'darwin', getKeychainPassword: () => PASSWORD };
    const session = await connectGateway({ appSessionOptions });
    const seen = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        const path = new URL(url).pathname;
        seen.push(path.endsWith('/EnsureSandBox') ? path : new URL(url).host + path);
        if (path.endsWith('/EnsureSandBox')) {
            return new Response(JSON.stringify({ gatewayUrl: 'http://127.0.0.1:10', gatewayToken: 'fresh-token', gatewayPortToken: 'fresh-port', gatewayHeaders: { 'x-anyrun-network-token': 'net' } }), { status: 200 });
        }
        if (seen.filter((p) => p.endsWith('/api/listAgents')).length === 1) {
            return new Response('', { status: 417, headers: { 'x-anyrun-error-source': 'anyrun-proxy', 'x-anyrun-failure-reason': 'pod_hibernated' } });
        }
        const routed = init.headers['x-anyrun-port-token'] === 'fresh-port' && init.headers.authorization === 'Bearer fresh-token';
        return new Response(routed ? '[]' : 'The request could not be routed', { status: routed ? 200 : 404 });
    };
    try {
        assert.deepEqual(await gatewayCall(session, 'listAgents', {}), []);
        assert.deepEqual(seen, ['127.0.0.1:9/api/listAgents', '/aiserver.v1.GrokBotService/EnsureSandBox', '127.0.0.1:10/api/listAgents']);
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('a saved desktop route past its refresh time is skipped for a fresh EnsureSandBox route', async () => {
    const appSessionOptions = { home: fixtureHome({ authorizationRefreshAtMs: 1000 }), platform: 'darwin', getKeychainPassword: () => PASSWORD, now: () => 2000 };
    const seen = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
        seen.push(new URL(url).pathname);
        return new Response(JSON.stringify({ gatewayUrl: 'http://127.0.0.1:10', gatewayToken: 'fresh-token', gatewayPortToken: 'fresh-port' }), { status: 200 });
    };
    try {
        const session = await connectGateway({ appSessionOptions });
        assert.equal(session.gatewayUrl, 'http://127.0.0.1:10');
        assert.deepEqual(seen, ['/aiserver.v1.GrokBotService/EnsureSandBox']);
    } finally {
        globalThis.fetch = realFetch;
    }
});

test('a saved desktop route before its refresh time is still used', async () => {
    const appSessionOptions = { home: fixtureHome({ authorizationRefreshAtMs: 3000 }), platform: 'darwin', getKeychainPassword: () => PASSWORD, now: () => 2000 };
    const session = await connectGateway({ appSessionOptions });
    assert.equal(session.gatewayUrl, 'http://127.0.0.1:9');
});
