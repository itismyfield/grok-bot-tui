// dots answers a relayed prompt by appending its reply to the inbox file the TUI reads (no relay bot in between).
import { readFileSync } from "node:fs";
import { appendDotsLine, dotsFile, parseDotsFile, relayStamp } from "./providers/dots.js";

const USAGE = "Usage: dots-reply <relay id> [-m TEXT]   (reads the reply from stdin when -m is omitted)";
const RELAY_ID = /^dr-\d{8}-\d{6}-[0-9a-z]+$/;
const MAX_BYTES = 50 * 1024;

/** Appends dots' reply to `replyTo`; throws when that relay id is not a user line in the file. */
export function appendReply({ file, replyTo, text, now = new Date() }) {
    let content = "";
    try {
        content = readFileSync(file, "utf8");
    }
    catch (err) {
        if (err?.code !== "ENOENT")
            throw err;
    }
    if (!parseDotsFile(content).some((turn) => turn.id === replyTo && turn.role === "user"))
        throw new Error(`relay id ${replyTo} is not in ${file}; copy the id from the [dots-relay id=…] line.`);
    // "dp-" keeps reply ids apart from relay ids ("dr-") stamped in the same second.
    const { id, ts } = relayStamp(now);
    const replyId = id.replace(/^dr-/, "dp-");
    appendDotsLine(file, { v: 1, id: replyId, ts, from: "dots", role: "assistant", text, reply_to: replyTo });
    return replyId;
}

async function readStdin() {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return Buffer.concat(chunks).toString("utf8");
}

export async function main(args, { env = process.env, stdinText } = {}) {
    let replyTo, text;
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === "-m" || arg === "--message") {
            if (args[i + 1] === undefined || text !== undefined) {
                process.stderr.write(`Invalid or repeated option: ${arg}\n${USAGE}\n`);
                return 2;
            }
            text = args[++i];
        }
        else if (replyTo === undefined && RELAY_ID.test(arg)) replyTo = arg;
        else {
            process.stderr.write(`Unexpected argument: ${arg}\n${USAGE}\n`);
            return 2;
        }
    }
    if (!replyTo) {
        process.stderr.write(USAGE + "\n");
        return 2;
    }
    if (text === undefined) text = stdinText ?? (process.stdin.isTTY ? "" : await readStdin());
    text = text.replace(/\s+$/, "");
    if (!text.trim()) {
        process.stderr.write("Empty reply.\n" + USAGE + "\n");
        return 2;
    }
    if (Buffer.byteLength(text) > MAX_BYTES) {
        process.stderr.write(`Reply is over ${MAX_BYTES} bytes; send a shorter reply.\n`);
        return 2;
    }
    try {
        const id = appendReply({ file: dotsFile(env), replyTo, text });
        process.stdout.write(`replied ${id} to ${replyTo}\n`);
        return 0;
    }
    catch (err) {
        process.stderr.write(`${err?.message ?? err}\n`);
        return 3;
    }
}
