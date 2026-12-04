import { randomBytes } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { DEFAULT_TRANSCRIPT_LIMIT, HostClientError } from "../client/types.js";

export const DOTS_ID = "dots";
export const DEFAULT_RELAY_BOT = "가붕이";
const ISO_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function isRecord(value) {
    return value != null && typeof value === "object" && !Array.isArray(value);
}

function isLine(rec) {
    return isRecord(rec) && rec.v === 1 && typeof rec.id === "string" && rec.id.length > 0
        && typeof rec.ts === "string" && ISO_TS.test(rec.ts) && typeof rec.from === "string"
        && (rec.role === "assistant" || rec.role === "user") && typeof rec.text === "string";
}

function turnFromLine(rec) {
    const images = (Array.isArray(rec.attachments) ? rec.attachments : [])
        .filter((file) => typeof file?.path === "string" && isAbsolute(file.path))
        .map((file) => ({ path: file.path, alt: basename(file.path), ...(typeof file.mime === "string" ? { mime: file.mime } : {}) }));
    const assistant = rec.role === "assistant";
    return {
        id: rec.id,
        role: rec.role,
        speaker: assistant ? DOTS_ID : "you",
        ...(assistant ? { speakerId: DOTS_ID } : {}),
        text: rec.text,
        timestampMs: Date.parse(rec.ts),
        ...(images.length > 0 ? { images } : {}),
    };
}

/** Turns from dots.jsonl in file order. Malformed lines are skipped; a repeated id keeps the first. */
export function parseDotsFile(content) {
    const seen = new Set();
    const turns = [];
    // Only newline-terminated lines: a trailing segment may still be mid-append over SSH.
    for (const line of content.split("\n").slice(0, -1)) {
        let rec;
        try {
            rec = JSON.parse(line);
        }
        catch {
            continue;
        }
        if (!isLine(rec) || seen.has(rec.id))
            continue;
        seen.add(rec.id);
        turns.push(turnFromLine(rec));
    }
    return turns;
}

/** KST timestamp (`…+09:00`) and relay id `dr-YYYYMMDD-HHMMSS-<4 hex>` for one send. */
export function relayStamp(date = new Date()) {
    const kst = new Date(date.getTime() + 9 * 3600_000).toISOString();
    const day = kst.slice(0, 10);
    const time = kst.slice(11, 19);
    return {
        ts: `${day}T${time}+09:00`,
        id: `dr-${day.replaceAll("-", "")}-${time.replaceAll(":", "")}-${randomBytes(2).toString("hex")}`,
    };
}

/** The dots inbox path: GROK_TUI_DOTS_FILE, else ~/.grokbot/inbox/dots.jsonl. */
export function dotsFile(env = process.env) {
    return env.GROK_TUI_DOTS_FILE?.trim() || join(homedir(), ".grokbot", "inbox", "dots.jsonl");
}

/** The line appended to every relayed prompt so dots answers into the inbox directly. */
export function replyHint(id) {
    return `(답은 맥북에서 \`~/bin/dots-reply ${id}\`에 본문을 stdin으로 넘겨 보내 주세요.)`;
}

/** Appends one v1 record in a single write; a "\n" goes first if a previous writer left a partial line. */
export function appendDotsLine(file, rec) {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    let last = "";
    try {
        last = readFileSync(file, "utf8").slice(-1);
    }
    catch (err) {
        if (err?.code !== "ENOENT")
            throw err;
    }
    const lead = last && last !== "\n" ? "\n" : "";
    appendFileSync(file, `${lead}${JSON.stringify(rec)}\n`, { mode: 0o600 });
}

/**
 * File-backed dots bot. Replies are appended to the JSONL file by Grok Bot over
 * SSH; our prompts are logged there, then relayed through the Grok Bot relay bot.
 */
export class DotsHostClient {
    source = "dots";
    #file;
    #relayBot;
    #relayClient;
    constructor({ file, relayBot = DEFAULT_RELAY_BOT, relayClient }) {
        this.#file = file;
        this.#relayBot = relayBot;
        this.#relayClient = relayClient;
    }
    #check(agentId) {
        if (agentId !== DOTS_ID)
            throw new HostClientError("unknown", `No agent named "${agentId}".`);
    }
    async listAgents() {
        return [{ id: DOTS_ID, name: DOTS_ID, isGroup: false }];
    }
    async getTranscript(agentId, limit = DEFAULT_TRANSCRIPT_LIMIT, _options = {}) {
        this.#check(agentId);
        let content;
        try {
            content = readFileSync(this.#file, "utf8");
        }
        catch (err) {
            if (err?.code === "ENOENT")
                return [];
            throw err;
        }
        return parseDotsFile(content).slice(-limit);
    }
    async hydrateTranscript(_agentId, turns) {
        return turns;
    }
    async sendPrompt(input) {
        this.#check(input.agentId);
        if (input.images?.length)
            throw new HostClientError("unknown", "dots cannot receive images. Remove them with Ctrl+X and send text only.");
        const startedAt = Date.now();
        const { id, ts } = relayStamp();
        appendDotsLine(this.#file, { v: 1, id, ts, from: "me", role: "user", text: input.prompt });
        // The user line stays in the file even if the relay below fails; no retry.
        const kept = `Saved to ${basename(this.#file)} but not delivered.`;
        if (!this.#relayClient)
            throw new HostClientError("unknown", `dots relays through Grok Bot, which is not open. ${kept}`);
        const wanted = this.#relayBot.normalize();
        const bot = (await this.#relayClient.listAgents()).find((row) => row.name.trim().normalize() === wanted || row.id === wanted);
        if (!bot)
            throw new HostClientError("unknown", `Relay bot "${this.#relayBot}" not found in Grok Bot (set GROK_TUI_DOTS_RELAY_BOT). ${kept}`);
        // Aborted before the relay (e.g. during the lookup): skip it and keep the local line.
        if (input.signal?.aborted)
            return { accepted: true, status: "cancelled", elapsedMs: Date.now() - startedAt };
        // No signal: the shared client would interrupt the relay bot's unrelated run on abort.
        const sent = await this.#relayClient.sendPrompt({
            agentId: bot.id,
            prompt: `[dots-relay id=${id}] ${input.prompt}\n\n${replyHint(id)}`,
            wait: false,
        });
        if (sent?.accepted === false || (sent?.status ?? "idle") !== "idle")
            throw new HostClientError("unknown", `Relay bot "${bot.name}" did not accept the message. ${kept}`);
        return { accepted: true, status: "idle", elapsedMs: Date.now() - startedAt };
    }
    async interrupt(_agentId) {
        return { hadActiveRun: false };
    }
}

/** @type {import("./index.js").Provider} */
export const dotsProvider = {
    id: "dots",
    label: "dots",
    async open(options) {
        const env = options.env ?? process.env;
        return new DotsHostClient({
            file: dotsFile(env),
            relayBot: env.GROK_TUI_DOTS_RELAY_BOT?.trim() || DEFAULT_RELAY_BOT,
            relayClient: options.defaultClient,
        });
    },
};
