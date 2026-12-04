import { MockHostClient } from "../client/mock.js";

/**
 * Offline in-process demo host (`--mock`, `GROK_TUI_MOCK=1`).
 * @type {import("./index.js").Provider}
 */
export const mockProvider = {
    id: "mock",
    label: "Mock",
    async open(options) {
        return new MockHostClient(options.mockOptions);
    },
};
