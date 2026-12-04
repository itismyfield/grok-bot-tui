import { HostClientError } from "../client/types.js";
import { openComposite } from "./composite.js";
import { dotsProvider } from "./dots.js";
import { grokbotProvider } from "./grokbot.js";
import { mockProvider } from "./mock.js";

/**
 * Provider contract. A provider opens one host client; the TUI only ever sees
 * host clients, so a new backend plugs in by adding one Provider module.
 *
 * @typedef {object} Provider
 * @property {string} id  Lowercase, no ":". Used in GROK_TUI_PROVIDERS and as the agent id prefix.
 * @property {string} label  Human-readable name.
 * @property {(options: OpenOptions) => Promise<HostClient>} open  Throw (ideally HostClientError) when unavailable.
 *
 * @typedef {object} OpenOptions
 * @property {object} config  From readConfig() (gatewayUrl, defaultAgent, mock, ...).
 * @property {string} [token]  GROKBOT_GATEWAY_TOKEN, if set. Never log it.
 * @property {Record<string, string | undefined>} env
 * @property {boolean} [mock]  `--mock` flag.
 * @property {object} [mockOptions]  MockHostClient options (tests).
 * @property {typeof fetch} [fetch]  Transport override (tests).
 * @property {HostClient} [defaultClient]  Non-default providers only: the already-open default
 *   client (unprefixed ids), e.g. to relay prompts through Grok Bot without a second session.
 *
 * @typedef {object} HostClient
 * @property {string} source  Where bots come from, e.g. "desktop", "gateway", "mock".
 * @property {string} [rosterCacheKey]  Disk roster cache key; omit to skip the warm-lobby cache.
 * @property {() => Promise<AgentRow[]>} listAgents
 * @property {(agentId: string, limit?: number, options?: { hydrate?: boolean }) => Promise<Turn[]>} getTranscript
 * @property {(agentId: string, turns: Turn[]) => Promise<Turn[]>} hydrateTranscript
 * @property {(input: SendInput) => Promise<SendResult>} sendPrompt
 * @property {(agentId: string) => Promise<{ hadActiveRun: boolean }>} interrupt
 *
 * @typedef {object} AgentRow
 * @property {string} id
 * @property {string} name
 * @property {boolean} isGroup
 * @property {string} [title]
 * @property {string[]} [memberIds]
 * @property {{ id: string, name: string }[]} [members]
 * @property {boolean} [isRunning]
 * @property {boolean} [isComposingMessage]
 *
 * @typedef {object} Turn
 * @property {string} id
 * @property {"user" | "assistant"} role
 * @property {string} speaker
 * @property {string} [speakerId]  Agent id of the author.
 * @property {string} text
 * @property {number} [timestampMs]
 * @property {object[]} [images]
 * @property {object[]} [reactions]
 *
 * @typedef {object} SendInput
 * @property {string} agentId
 * @property {string} prompt
 * @property {{ path: string }[]} [images]
 * @property {boolean} [wait]
 * @property {number} [timeoutMs]
 * @property {AbortSignal} [signal]
 *
 * @typedef {object} SendResult
 * @property {boolean} accepted
 * @property {"idle" | "cancelled" | "timeout"} status
 * @property {string} [reply]
 * @property {number} elapsedMs
 */

/** Throws on a provider id containing ":", which would make composite ids ambiguous. */
export function checkProviderIds(providers) {
    for (const provider of providers) {
        if (typeof provider.id !== "string" || !provider.id || provider.id.includes(":"))
            throw new Error(`Invalid provider id "${provider.id}": use a non-empty id without ":".`);
    }
    return providers;
}

/** @type {Provider[]} Register new providers here. */
export const PROVIDERS = checkProviderIds([grokbotProvider, mockProvider, dotsProvider]);

export const PROVIDERS_ENV_KEY = "GROK_TUI_PROVIDERS";

/** Enabled provider ids in env order. `--mock` swaps grokbot for the mock. */
export function enabledProviderIds(env, mock) {
    const listed = (env[PROVIDERS_ENV_KEY] ?? "")
        .split(",")
        .map((id) => id.trim().toLowerCase())
        .filter(Boolean);
    const ids = listed.length > 0 ? listed : [grokbotProvider.id];
    return [...new Set(mock ? [mockProvider.id, ...ids.filter((id) => id !== grokbotProvider.id)] : ids)];
}

/** Open the enabled providers as one host client (see composite.js for ids). */
export async function openProviders(options) {
    const env = options.env ?? process.env;
    const mock = Boolean(options.mock || options.config.mock);
    const providers = enabledProviderIds(env, mock).map((id) => {
        const provider = PROVIDERS.find((row) => row.id === id);
        if (!provider) {
            const known = PROVIDERS.map((row) => row.id).join(", ");
            throw new HostClientError("unknown", `Unknown provider "${id}" in ${PROVIDERS_ENV_KEY} (known: ${known}).`);
        }
        return provider;
    });
    const defaultId = mock ? mockProvider.id : grokbotProvider.id;
    return openComposite(providers, defaultId, { ...options, env });
}
