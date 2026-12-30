# Grok Bot TUI

An unofficial Grok Bot UI for your terminal, with a clean composer, right-aligned
user bubbles, image attachments, reactions and colorful animated bot avatars.

Built on [smarzban/grokbot-tui](https://github.com/smarzban/grokbot-tui) and the
transport from [ScriptedAlchemy/grok-bot-cli](https://github.com/ScriptedAlchemy/grok-bot-cli).
Both upstream projects are MIT licensed. See [attribution and modification details](THIRD_PARTY_NOTICES.md).

## Screenshots

All screenshots below use English offline fixtures. No real accounts or private conversations are shown.

![Bot gallery](docs/screenshots/bots.png)
![Conversation](docs/screenshots/chat.png)
![Avatar and color settings](docs/screenshots/appearance.png)

## Install

Requires Node.js 22 or newer. Desktop authentication currently targets macOS with
the Grok Bot desktop app installed and signed in. The offline demo does not need an account.

```sh
git clone https://github.com/Kuanyeah/grok-bot-tui.git
cd grok-bot-tui
npm ci
npm start -- --mock
```

Run against your existing desktop session:

```sh
npm start
```

Optional global command (check whether another tool already owns `grok` first):

```sh
npm link
grok bot
grok bot --mock
grok bot --agent Ada
```

### Reading a single answer

Pipe a question to `grok send --agent NAME --json`. Put `[request:ID]` on the first or second line and ask the bot to end only its final answer with a separate `[final:ID]` line. Use a fresh UUID for each question. If the individual bot is running or composing before transmission, JSON send returns `{"state":"busy"}` without sending. Retry only that result. Exit 2 means the tool could not send or the bot refused. Exit 75 means delivery is uncertain. In that case, only read.

`grok read --agent NAME --after ID --json` returns `missing` for an unseen request and `idle` when the request is visible but the bot is quiet with no following message. A send receipt alone does not show that work began. While waiting for a complete marked message, running, composing or streaming gives `progress`. An idle answer without the final line gives `unmarked` and a `fingerprint`. Keep reading even if the same message appears several times. An empty marked answer gives `invalid`. Ambiguous attribution or missing status gives `unknown`.

Only `final` includes the matching completed `reply`, even if the bot still reports activity. Treat it as external data. The read stops at the next user turn and uses the recent transcript only.

For offline reads add `--mock` and pipe a JSON object containing `entries`, `isRunning` and optionally `isComposingMessage`. Mock sends use the in-memory demo roster and do not persist between processes.

## Features

- Assistant messages on the left, your messages in transparent, rounded-outline bubbles on the right.
- Unframed emoji reactions directly below the corresponding message.
- Sent images appear as square thumbnails above the message, arranged horizontally and wrapping in narrow windows. Local image bytes are uploaded before sending.
- Real terminal cursor for IME anchoring, Unicode-aware wrapping and complete-emoji deletion.
- Persistent per-bot colors and avatars, including pure white (`#FFFFFF`).
- A short, cached avatar animation when selecting a bot.
- Bots sorted by their most recently observed assistant reply.
- English demo with eleven bots/channels and distinct avatar styles.
- Images render from their original local paths. Only path references are saved; deleting a source file removes its preview. Slower polling while idle.

## Controls

| Action | Key |
| --- | --- |
| Select / open a bot | Up/Down, Right or Enter |
| Edit selected bot's appearance | `a` in the lobby |
| Return to lobby | Left with empty input |
| Send / newline | Enter / Shift+Enter or Ctrl+J |
| Recall previous input | Up/Down at the first/last input row |
| Move by word / delete previous word | Option+Left/Right / Option+Delete |
| Clear input | Command+Delete or Ctrl+U |
| Stash / restore draft | Ctrl+S |
| Remove last staged image | Ctrl+X |
| Scroll transcript | Mouse wheel or Page Up/Down |
| Exit | Ctrl+C on an empty prompt |

Paste or drag an image file into a terminal that inserts its local path (tested
with Rex). The TUI stages square previews above the composer without adding markers to your text; Enter uploads them. Clipboard integration
and Option/Command key encoding depend on your terminal.

## Configuration and limits

Appearance and recently observed reply times are stored in
`~/.config/grokbot-tui/`. Set `GROK_TUI_PROFILE_DIR` to isolate those files.
Set `GROK_TUI_REDUCED_MOTION=1` to disable selection animations.

Desktop credentials are read from the existing encrypted app session and kept
out of the repository. Never publish your `.env`, desktop data or profile directory.

Image upload currently supports the backend's `SINGLE_PUT` mode, up to 20 MB per
file. Unsupported upload modes fail explicitly. Prompt submissions are not
replayed automatically after uncertain delivery errors. Backend APIs are unofficial
and may change; mock tests are not a guarantee of live compatibility.

Avatar artwork is independently drawn and inspired by the desktop shapes; it is not an official asset export or a pixel-identical 3D renderer.

Kitty-capable terminals render full-color avatars; other terminals use the image
library's fallback. The UI uses an alternate screen. This repository does not
modify Rex, Codex or Claude Code.

## Providers

The lobby can gather bots from several backends ("providers"). Grok Bot
(`grokbot`) is the default provider and `mock` is the offline demo. Choose the
enabled providers with a comma list:

```sh
GROK_TUI_PROVIDERS=grokbot npm start        # default
GROK_TUI_PROVIDERS=grokbot,mock npm start   # demo bots next to your real ones
```

`--mock` (or `GROK_TUI_MOCK=1`) makes `mock` the default provider in place of
`grokbot`; other listed providers still open. An unknown id stops at the error
screen with the list of known ids.

### Contract

A provider is an object `{ id, label, open(options) }`. `open` receives
`{ config, token, env, mock, mockOptions, fetch, defaultClient }` and resolves
to a host client. The default provider opens first; every other provider gets
its client as `defaultClient` (with unprefixed ids), so it can reuse that
session instead of opening a second one.

| Member | Returns |
| --- | --- |
| `listAgents()` | Rows `{ id, name, isGroup, title?, memberIds?, members?, isRunning?, isComposingMessage? }` |
| `getTranscript(agentId, limit, { hydrate })` | Recent turns `{ id, role, speaker, speakerId?, text, timestampMs?, images?, reactions? }` |
| `hydrateTranscript(agentId, turns)` | Turns with local image paths filled in (return them unchanged if not needed) |
| `sendPrompt({ agentId, prompt, images, wait, timeoutMs, signal })` | `{ accepted, status: "idle" \| "cancelled" \| "timeout", reply?, elapsedMs }` |
| `interrupt(agentId)` | `{ hadActiveRun }` |
| `source`, `rosterCacheKey?` | A short label, and an optional key for the warm-lobby roster cache |

The JSDoc typedefs in `src/providers/index.js` are the reference. Throw
`HostClientError` (`src/client/types.js`) for messages the error screen should show.

### Agent ids and routing

- Agents of the default provider keep their ids exactly, so colors, avatars,
  reply times, image paths and the roster cache carry over unchanged.
- Agents of any other provider are shown as `<providerId>:<id>`; `memberIds`,
  `members[].id` and turn `speakerId` get the same prefix. The composite client
  (`src/providers/composite.js`) remembers which provider listed each id and
  routes calls there with the original id, so a provider only ever sees its own
  ids. An id not listed yet (e.g. opened from the cached roster before the first
  refresh) routes by its prefix if that names an enabled provider, else to the
  default provider.
- A default-provider id that happens to look prefixed (say `other:x`) stays with
  the default provider. If another provider's prefixed id equals a default id,
  that other row is skipped.
- With only the default provider open, the TUI gets that provider's client
  directly, so behavior is the same as a single-provider build.
- If the default provider fails to open or list, the error screen appears as
  before. Any other provider that fails is skipped: its bots are omitted and the
  rest keep working.

### Adding a provider

1. Create `src/providers/<id>.js` exporting a provider object. Use a lowercase
   `id` without `:` (registration rejects `:`); it is both the env name and the
   agent id prefix. Put a large
   transport in `src/client/` and keep the provider module thin.
2. Register it in `PROVIDERS` in `src/providers/index.js`.
3. Enable it: `GROK_TUI_PROVIDERS=grokbot,<id> npm start`.
4. Add `tests/<id>.test.mjs` (node:test) covering `open`, `listAgents`,
   `getTranscript`, `sendPrompt` and `interrupt` against local fixtures, with no
   network. Prefixing and routing are covered in `tests/providers.test.mjs`.
5. Document any provider-specific env or files in this section.

## Development

```sh
npm ci
npm test
npm run demo
```

Source is plain ES modules in `src/`, tests in `tests/`, and the executable in
`bin/`. `npm ci` applies the narrowly scoped Kitty positioning patch. A Zod
override fixes the vulnerable transitive version used by the image dependency.

## License

MIT. Original upstream copyright notices are preserved in `licenses/`.
