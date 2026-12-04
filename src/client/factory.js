import { openProviders } from "../providers/index.js";
/**
 * Open the providers in GROK_TUI_PROVIDERS (default grokbot) as one host
 * client. Mock stays `--mock`, which swaps grokbot for the in-process mock.
 */
export async function openHostClient(options) {
    return openProviders(options);
}
