// Non-interactive send through the same desktop gateway session the TUI uses, for agents and scripts.
import { openGbotHostClient } from "./client/gbot-bridge.js";
import { createHash } from "node:crypto";

const USAGE = "Usage: grok send --agent NAME [-m TEXT] [--json] [--mock] (stdin if no -m)\n       grok read --agent NAME --after ID --json [--mock]";

async function resolveBot(client, agent) {
    const rows = await client.listAgents();
    const wanted = agent.trim().normalize();
    const byName = rows.filter((row) => row.name?.trim().normalize() === wanted);
    const bot = rows.find((row) => row.id === agent) ?? (byName.length === 1 ? byName[0] : undefined);
    if (!bot && byName.length > 1) throw new Error(`Grok Bot agent name "${agent}" is ambiguous; use its id.`);
    if (!bot) throw new Error(`Grok Bot agent "${agent}" not found.`);
    return bot;
}

export async function sendOnce({ agent, text, open = openGbotHostClient, tracked = false }) {
    const client = await open();
    const bot = await resolveBot(client, agent);
    if (tracked && !bot.isGroup && (bot.isRunning || bot.isComposingMessage)) return null;
    if (tracked && (bot.isGroup || bot.isRunning !== false))
        throw new Error("Use an idle individual bot.");
    let sent;
    try {
        sent = await client.sendPrompt({ agentId: bot.id, prompt: text, wait: false });
    } catch (error) {
        if (!tracked) throw error;
        return undefined;
    }
    if (sent?.accepted === false) throw new Error(`Grok Bot agent "${bot.name}" did not accept the message (${sent.status ?? "refused"}).`);
    return bot;
}

async function readStdin() {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

async function readReply(client, agent, after) {
    const bot = await resolveBot(client, agent);
    const turns = await client.getTranscript(bot.id, undefined, { includeStreaming: true });
    const marks = turns.filter(t => t.role === 'user' && t.text.split(/\r?\n/, 2).includes(`[request:${after}]`));
    if (!marks.length) return { state: 'missing' };
    if (marks.length !== 1 || bot.isGroup) return { state: 'unknown' };
    const tail = turns.slice(turns.indexOf(marks[0]) + 1);
    const next = tail.findIndex(t => t.role === 'user');
    if (next === 0) return { state: 'unknown' };
    const messages = next < 0 ? tail : tail.slice(0, next);
    const fromBot = t => t.role === 'assistant' && (!t.speakerId || t.speakerId === bot.id);
    for (const message of messages) {
        if (message.streaming || !fromBot(message)) continue;
        const lines = message.text.trimEnd().split(/\r?\n/);
        if (lines.pop() !== `[final:${after}]`) continue;
        const reply = lines.join('\n').trimEnd();
        return reply.trim() ? { state: 'final', reply } : { state: 'invalid' };
    }
    const last = messages.at(-1);
    if (last?.streaming) return { state: 'progress' };
    if (last && !fromBot(last)) return { state: 'unknown' };
    const current = (await client.listAgents()).find(row => row.id === bot.id);
    if (bot.isRunning || bot.isComposingMessage || current?.isRunning || current?.isComposingMessage)
        return { state: 'progress' };
    if (bot.isRunning !== false || current?.isRunning !== false) return { state: 'unknown' };
    if (!last) return { state: 'idle' };
    const marker = last.text.trimEnd().split(/\r?\n/).at(-1);
    if (/^\[final:[a-zA-Z0-9][a-zA-Z0-9_-]*\]$/.test(marker)) return { state: 'unknown' };
    const fingerprint = createHash('sha256').update(JSON.stringify([after, last.id, last.text])).digest('hex');
    return { state: 'unmarked', fingerprint };
}

async function mockClient(agent, read) {
    const { MockHostClient } = await import('./client/mock.js');
    if (!read) {
        const client = new MockHostClient();
        for (const bot of await client.listAgents()) client.setRunning(bot.id, false);
        return client;
    }
    const { turnsFromHostTranscript } = await import('./client/transcript.js');
    const data = JSON.parse(await readStdin());
    const agents = [{ id: agent, name: agent, isRunning: data.isRunning, isComposingMessage: data.isComposingMessage }];
    return new MockHostClient({ agents, transcripts: { [agent]: turnsFromHostTranscript(data, { includeStreaming: true }) } });
}

export async function main(args, command = 'send') {
    const read = command === 'read';
    let agent, text, after, mock, json;
    for (let i = 0; i < args.length; i++) {
        const flag = args[i], value = args[i + 1];
        if (flag === "--mock" && !mock) { mock = true; continue; }
        if (flag === "--json" && !json) { json = true; continue; }
        if (read && flag === "--after" && !after && /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(value ?? "")) {
            after = value;
            i++;
            continue;
        }
        const known = flag === "--agent" || (!read && (flag === "-m" || flag === "--message"));
        if (!known || value === undefined || (flag === "--agent" && value.startsWith("-")) || (flag === "--agent" ? agent : text) !== undefined) {
            process.stderr.write(`Invalid or repeated option: ${flag}\n${USAGE}\n`);
            return 2;
        }
        if (flag === "--agent") agent = value; else text = value;
        i++;
    }
    const open = mock ? () => mockClient(agent, read) : openGbotHostClient;
    if (read) {
        if (!agent?.trim() || !after || !json) return 2;
        console.log(JSON.stringify(await readReply(await open(), agent, after)));
        return 0;
    }
    if (!agent?.trim()) {
        process.stderr.write(USAGE + "\n");
        return 2;
    }
    if (text === undefined && !process.stdin.isTTY) text = await readStdin();
    if (!text?.trim()) {
        process.stderr.write("Empty message.\n" + USAGE + "\n");
        return 2;
    }
    try {
        const bot = await sendOnce({ agent, text: text.trimEnd(), open, tracked: json });
        if (bot === undefined) return 75;
        console.log(json ? JSON.stringify({ state: bot === null ? 'busy' : 'accepted' }) : `sent to ${bot.name}`);
        return 0;
    } catch (error) {
        if (!json) throw error;
        return 2;
    }
}
