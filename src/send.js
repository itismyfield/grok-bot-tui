// Non-interactive send through the same desktop gateway session the TUI uses, for agents and scripts.
import { openGbotHostClient } from "./client/gbot-bridge.js";

const USAGE = "Usage: grok send --agent NAME [-m TEXT]   (reads the message from stdin when -m is omitted)";

export async function sendOnce({ agent, text, open = openGbotHostClient }) {
    const client = await open();
    const rows = await client.listAgents();
    const wanted = agent.trim().normalize();
    const byName = rows.filter((row) => row.name?.trim().normalize() === wanted);
    const bot = rows.find((row) => row.id === agent) ?? (byName.length === 1 ? byName[0] : undefined);
    if (!bot && byName.length > 1) throw new Error(`Grok Bot agent name "${agent}" is ambiguous; use its id.`);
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
    let agent, text;
    for (let i = 0; i < args.length; i++) {
        const flag = args[i], value = args[i + 1];
        const known = flag === "--agent" || flag === "-m" || flag === "--message";
        if (!known || value === undefined || (flag === "--agent" && value.startsWith("-")) || (flag === "--agent" ? agent : text) !== undefined) {
            process.stderr.write(`Invalid or repeated option: ${flag}\n${USAGE}\n`);
            return 2;
        }
        if (flag === "--agent") agent = value; else text = value;
        i++;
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
    const bot = await sendOnce({ agent, text: text.replace(/\s+$/, "") });
    process.stdout.write(`sent to ${bot.name}\n`);
    return 0;
}
