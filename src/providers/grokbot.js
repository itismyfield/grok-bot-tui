import { defaultLocalGatewayUrl } from "../config.js";
import { openGbotHostClient } from "../client/gbot-bridge.js";
import { HttpHostClient } from "../client/host.js";

/**
 * Grok Bot. Prefer env token (optional URL, else localhost). Else the macOS
 * Grok Bot desktop session. A URL without a token does not block desktop fallback.
 * @type {import("./index.js").Provider}
 */
export const grokbotProvider = {
    id: "grokbot",
    label: "Grok Bot",
    async open(options) {
        const env = options.env ?? process.env;
        if (options.token) {
            return new HttpHostClient({
                gatewayUrl: options.config.gatewayUrl ?? defaultLocalGatewayUrl(env),
                token: options.token,
                source: "gateway",
                fetch: options.fetch,
            });
        }
        return openGbotHostClient();
    },
};
