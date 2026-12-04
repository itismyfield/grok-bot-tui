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
(`grokbot`) is the default provider; `mock` is the offline demo and `dots` is
a file-backed bot (see [the dots example](#example-dots)). Choose the enabled
providers with a comma list:

```sh
GROK_TUI_PROVIDERS=grokbot npm start        # default
GROK_TUI_PROVIDERS=grokbot,dots npm start   # add dots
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
- A default-provider id that happens to look prefixed (say `dots:x`) stays with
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

### Example: dots

`dots` (`src/providers/dots.js`, tests in `tests/dots.test.mjs`) is a
ChatGPT-based bot reached through Grok Bot. It shows up as one bot, `dots`
(agent id `dots:dots`). Enable it with `GROK_TUI_PROVIDERS=grokbot,dots`.

The transcript is the append-only file `~/.grokbot/inbox/dots.jsonl`
(`GROK_TUI_DOTS_FILE` overrides). Grok Bot appends replies to it over SSH and
the TUI appends your prompts. Each line is one UTF-8 JSON object:

| Field | Required | Value |
| --- | --- | --- |
| `v` | yes | `1` |
| `id` | yes | Unique line id; a repeated id is ignored (first wins) |
| `ts` | yes | ISO-8601 in KST, e.g. `2026-12-04T15:30:12+09:00` |
| `from` | yes | `"dots"` for replies, `"me"` for lines this TUI sends |
| `role` | yes | `"assistant"` or `"user"` |
| `text` | yes | Message text |
| `reply_to` | no | Relay id this reply answers |
| `ref` | no | Free-form reference |
| `attachments` | no | `[{ "path": "/Users/…/.grokbot/inbox/dots-files/<name>", "mime": "image/png" }]`, shown as images |

Only newline-terminated lines are read, so a line the writer is still
appending appears once its newline lands. Malformed lines are skipped. The
chat's normal polling re-reads the file, so new replies appear without a file
watcher. The TUI writes each line, newline included, in a single append, and
starts it with a newline if the file does not already end with one.

Sending a prompt:

1. Create a relay id `dr-YYYYMMDD-HHMMSS-<4 hex>` (KST).
2. Append `{"v":1,"id":<relay id>,"ts":<KST ISO>,"from":"me","role":"user","text":<text>}`.
3. Send `[dots-relay id=<relay id>] <text>` to the Grok Bot bot named `가붕이`
   (`GROK_TUI_DOTS_RELAY_BOT` overrides) through the open Grok Bot client,
   without waiting for a reply. The answer arrives later as a `from: "dots"` line.
   Ctrl+C before this step (e.g. during the `가붕이` lookup) skips the relay and
   keeps the line. Once the relay send starts, Ctrl+C does not cancel it, because
   cancelling would interrupt whatever `가붕이` is running.

If the relay bot is missing, the send fails or the relay is not accepted, the
error is shown and the user line stays in the file; nothing is retried. Image
attachments are rejected.
`interrupt` does nothing.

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
