// Non-interactive send through the same desktop gateway session the TUI uses, for agents and scripts.
import { openGbotHostClient } from "./client/gbot-bridge.js";

const USAGE = "Usage: grok send --agent NAME [-m TEXT]   (reads the message from stdin when -m is omitted)";

export async function sendOnce({ agent, text, open = openGbotHostClient }) {
    const client = await open();
    const wanted = agent.trim().normalize();
    const bot = (await client.listAgents()).find((row) => row.id === agent || row.name?.trim().normalize() === wanted);
    if (!bot) throw new Error(`Grok Bot agent "${agent}" not found.`);
    const sent = await client.sendPrompt({ agentId: bot.id, prompt: text, wait: false });
    if (sent?.accepted === false) throw new Error(`Grok Bot agent "${bot.name}" did not accept the message (${sent.status ?? "refused"}).`);
    return bot;
}

async function readStdin() {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

export async function main(args) {
    const take = (...names) => {
        const i = args.findIndex((a) => names.includes(a));
        return i < 0 ? undefined : args.splice(i, 2)[1];
    };
    const agent = take("--agent");
    let text = take("-m", "--message");
    if (!agent) {
        process.stderr.write(USAGE + "\n");
        return 2;
    }
    if (text === undefined && !process.stdin.isTTY) text = await readStdin();
    if (!text?.trim()) {
        process.stderr.write("Empty message.\n" + USAGE + "\n");
        return 2;
    }
    const bot = await sendOnce({ agent, text: text.replace(/\s+$/, "") });
    process.stdout.write(`sent to ${bot.name}\n`);
    return 0;
}
