import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseDotsFile, replyHint } from '../src/providers/dots.js';
import { appendReply, main } from '../src/reply.js';

const USER_ID = 'dr-20261204-230656-82f0';

function inbox(t, content) {
    const dir = mkdtempSync(join(tmpdir(), 'grok-reply-test-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'inbox', 'dots.jsonl');
    if (content !== undefined) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
    }
    return file;
}

const userLine = JSON.stringify({ v: 1, id: USER_ID, ts: '2026-12-04T23:06:56+09:00', from: 'me', role: 'user', text: '질문' }) + '\n';

test('a reply lands as a dots assistant turn tied to the relay id', (t) => {
    const file = inbox(t, userLine);
    const id = appendReply({ file, replyTo: USER_ID, text: '답입니다\n둘째 줄' });
    const turns = parseDotsFile(readFileSync(file, 'utf8'));
    assert.equal(turns.length, 2);
    assert.deepEqual([turns[1].id, turns[1].role, turns[1].speaker, turns[1].text], [id, 'assistant', 'dots', '답입니다\n둘째 줄']);
    const rec = JSON.parse(readFileSync(file, 'utf8').trim().split('\n')[1]);
    assert.equal(rec.reply_to, USER_ID);
    assert.match(id, /^dp-\d{8}-\d{6}-[0-9a-f]{4}$/);
});

test('a partial last line gets a newline before the reply so both stay readable', (t) => {
    const file = inbox(t, userLine + '{"v":1,"id":"half');
    appendReply({ file, replyTo: USER_ID, text: 'ok' });
    assert.deepEqual(parseDotsFile(readFileSync(file, 'utf8')).map((turn) => turn.role), ['user', 'assistant']);
});

test('an unknown relay id is refused and the file is unchanged', (t) => {
    const file = inbox(t, userLine);
    assert.throws(() => appendReply({ file, replyTo: 'dr-20261204-000000-dead', text: 'x' }), /not in/);
    assert.equal(readFileSync(file, 'utf8'), userLine);
});

test('the command takes the reply from stdin and checks its arguments', async (t) => {
    const file = inbox(t, userLine);
    const env = { GROK_TUI_DOTS_FILE: file };
    const quiet = (fn) => { const w = process.stderr.write; process.stderr.write = () => true; const o = process.stdout.write; process.stdout.write = () => true; return fn().finally(() => { process.stderr.write = w; process.stdout.write = o; }); };
    assert.equal(await quiet(() => main([USER_ID], { env, stdinText: '  \n' })), 2);
    assert.equal(await quiet(() => main(['not-an-id'], { env, stdinText: 'x' })), 2);
    assert.equal(await quiet(() => main([], { env, stdinText: 'x' })), 2);
    assert.equal(await quiet(() => main(['dr-20261204-000000-dead'], { env, stdinText: 'x' })), 3);
    assert.equal(await quiet(() => main([USER_ID], { env, stdinText: '답\n' })), 0);
    assert.equal(parseDotsFile(readFileSync(file, 'utf8')).at(-1).text, '답');
});

test('every relayed prompt tells dots how to answer', () => {
    assert.match(replyHint(USER_ID), /~\/bin\/dots-reply dr-20261204-230656-82f0/);
});
