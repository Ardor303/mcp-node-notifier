# mcp-node-notifier

**English** · [Deutsch](README.de.md) · [GitHub](https://github.com/Ardor303/mcp-node-notifier)

Desktop notifications for your MCP agent: know when work finishes, when your input is needed, and when a milestone is reached.

<p>
  <img src="assets/icons/success.png" alt="Success" width="64">
  <img src="assets/icons/error.png" alt="Error" width="64">
  <img src="assets/icons/waiting.png" alt="Waiting for input" width="64">
  <img src="assets/icons/info.png" alt="Progress update" width="64">
</p>

- **Four notification types:** success, error, waiting and info.
- **Acknowledge reminders:** click **“Got it”** to stop a repeating reminder.
- **Make it yours:** custom sounds, per-tool playback volume, icons and message templates.
- **Local timers:** reminders run in the MCP process while your agent waits for an answer. No extra model calls, notification service account or API key.

Built with [node-notifier](https://github.com/mikaelbr/node-notifier) and the [Model Context Protocol SDK](https://github.com/modelcontextprotocol/typescript-sdk). Windows is manually verified; macOS and Linux adapters are implemented and still need desktop testing.

## Install

### 1. Install Node.js and npm

Download a supported **LTS version** from [nodejs.org](https://nodejs.org/en/download). Node.js 26 LTS is a suitable starting point.

- **Windows:** run the `.msi` installer. Keep npm and the PATH option enabled, then open a new PowerShell window.
- **macOS:** run the `.pkg` installer and open a new Terminal window.
- **Linux:** select Linux on the download page and follow its installation instructions for your distribution or version manager. Ensure the installed version meets the requirement below.

Verify the installation:

```sh
node --version
npm --version
```

Supported Node.js versions: **22.22.2+ within v22**, **24.15.0+ within v24**, or **v26+**, as required by the installed node-notifier version. See also the [npm installation guide](https://docs.npmjs.com/downloading-and-installing-node-js-and-npm/).

### 2. Download this project and install its dependencies

Use **Code → Download ZIP** on this repository, extract it, and open a terminal in the extracted folder. Alternatively, install [Git](https://git-scm.com/downloads) and clone this repository. Run the following commands from the parent folder where you want the new `mcp-node-notifier` folder to be created:

```sh
git clone https://github.com/Ardor303/mcp-node-notifier.git mcp-node-notifier
cd mcp-node-notifier
```

Then install the dependencies inside the project folder:

```sh
npm ci
```

**This installs node-notifier, the MCP SDK and their dependencies automatically.** You do not need `npm install -g node-notifier` or a separate installation of our MCP package. There is no build step; run it directly from this folder. [`npm ci`](https://docs.npmjs.com/cli/v11/commands/npm-ci/) uses the committed lockfile.

On Windows, if PowerShell blocks `npm.ps1`, use `npm.cmd` in place of `npm` in these commands.

### 3. Linux: add desktop tools

Windows and macOS notification helpers are included with node-notifier. Linux needs `notify-send`; custom MP3 playback also needs `ffplay`. On Debian/Ubuntu:

```sh
sudo apt update
sudo apt install libnotify-bin ffmpeg
```

Other distributions provide these tools through their package managers. For WAV playback, `paplay` is an alternative to `ffplay`. Action buttons require libnotify 0.7.10+ and a notification daemon that supports actions. Run the MCP in your logged-in desktop session.

### 4. Choose a configuration and test it

Copy `config.example.json` to `config.local.json` in the same folder. In PowerShell, Bash or Zsh:

```sh
cp config.example.json config.local.json
node src/cli.js --config config.local.json --check
npm run demo -- --config config.local.json --lang en
```

The example includes the four icons and uses your system notification sound. **No audio file is required.** The demo repeats every 15 seconds until you click **“Got it”**, or stops after two minutes. In Windows Notification Center, expand the notification using the small arrow next to its timestamp to reveal the button.

For German titles and buttons, copy `config.example.de.json` instead and use `--lang de` for the demo. The built-in defaults without a configuration are English. `--check` validates configuration and assets without showing a notification or playing sound.

Test a specific profile from your `config.local.json`, such as `customNotify`:

```sh
npm run demo -- --config config.local.json --lang en --profile customNotify
```

With `--profile`, the demo uses that profile's configured title, icon, audio settings and optional message template. `--lang` only selects the demo message language. The profile must exist in the configuration; built-in names `success`, `error`, `waiting` and `info` also work. During the test, `waiting` repeats every 15 seconds until acknowledged, for up to two minutes. Other kinds display once, and the demo exits automatically after the display/audio preview. Use `--silent` to mute sound. `--center-test` is only for `waiting`: it repeats every two minutes with a three-minute test limit. `--max-minutes 5` changes the maximum test duration.

Each demo invocation starts a separate process using the code in the current repository and reads the selected configuration afresh. No running MCP client or MCP restart is needed.

## Connect your MCP client

Configure a **local STDIO server**. The command is your Node.js executable; the arguments point to `src/cli.js` and your configuration. Use absolute paths. Find Node.js with `(Get-Command node).Source` in PowerShell or `command -v node` on macOS/Linux.

The examples below use **user-level configuration**, so the notifier is available across projects. Complete the installation above first, then expand your client. Adjust the Windows example paths to your installation; on macOS/Linux, use that machine's absolute paths. The server must run in your logged-in desktop session to display notifications there.

When editing an existing client configuration, add the `node-notifier` entry alongside your other servers. The client's configuration launches the process; the separate `config.local.json` contains notification profiles, sounds and icons.

<details>
<summary><strong>Codex — desktop app, CLI and IDE extension</strong></summary>

Add this entry to `~/.codex/config.toml` (on Windows: `%USERPROFILE%\.codex\config.toml`):

```toml
[mcp_servers.node-notifier]
command = "C:/Program Files/nodejs/node.exe"
args = ["D:/mcp-node-notifier/src/cli.js", "--config", "D:/mcp-node-notifier/config.local.json"]
cwd = "D:/mcp-node-notifier"
startup_timeout_sec = 20
tool_timeout_sec = 30
```

Restart the MCP connection or Codex after saving. Use `/mcp` to inspect the connected servers. See the [official OpenAI MCP documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

</details>

<details>
<summary><strong>Claude Desktop</strong></summary>

Edit `claude_desktop_config.json` at the default location for your OS:

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "node-notifier": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": [
        "D:/mcp-node-notifier/src/cli.js",
        "--config",
        "D:/mcp-node-notifier/config.local.json"
      ]
    }
  }
}
```

Fully quit and reopen Claude Desktop after saving. Check the connection in its local MCP server settings. See the [official MCP guide for Claude Desktop](https://modelcontextprotocol.io/docs/develop/connect-local-servers) and [Claude's local MCP help](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

</details>

<details>
<summary><strong>Claude Code</strong></summary>

With the Claude Code CLI installed, run this in PowerShell on Windows:

```powershell
claude mcp add --transport stdio --scope user node-notifier -- "C:/Program Files/nodejs/node.exe" "D:/mcp-node-notifier/src/cli.js" --config "D:/mcp-node-notifier/config.local.json"
claude mcp get node-notifier
```

`--scope user` makes the server available across projects. On macOS/Linux, use the same command with your local executable and repository paths. Restart your Claude Code session and use `/mcp` to check the connection. See the [official Claude Code MCP documentation](https://code.claude.com/docs/en/mcp).

</details>

<details>
<summary><strong>Cursor</strong></summary>

Add the server to `~/.cursor/mcp.json` (on Windows: `%USERPROFILE%\.cursor\mcp.json`):

```json
{
  "mcpServers": {
    "node-notifier": {
      "type": "stdio",
      "command": "C:/Program Files/nodejs/node.exe",
      "args": [
        "D:/mcp-node-notifier/src/cli.js",
        "--config",
        "D:/mcp-node-notifier/config.local.json"
      ]
    }
  }
}
```

Open **Customize** in Cursor and enable `node-notifier`. If the changed configuration has not been picked up, restart Cursor. See the [official Cursor MCP documentation](https://cursor.com/docs/mcp).

</details>

<details>
<summary><strong>VS Code with GitHub Copilot</strong></summary>

For current Copilot sessions, edit `~/.copilot/mcp-config.json` (on Windows: `%USERPROFILE%\.copilot\mcp-config.json`). If `COPILOT_HOME` is set, use `mcp-config.json` in that directory instead. The guided alternative is **MCP: Add Server** in the Command Palette, with **Copilot Global** as the destination.

```json
{
  "mcpServers": {
    "node-notifier": {
      "type": "stdio",
      "command": "C:/Program Files/nodejs/node.exe",
      "args": [
        "D:/mcp-node-notifier/src/cli.js",
        "--config",
        "D:/mcp-node-notifier/config.local.json"
      ],
      "tools": ["*"]
    }
  }
}
```

Use **MCP: List Servers** in your local Copilot session to check the connection. This example uses Copilot's native configuration format; editor-managed `.vscode/mcp.json` files have a different schema. See the [official VS Code MCP configuration reference](https://code.visualstudio.com/docs/agents/reference/mcp-configuration).

</details>

After connecting, ask your agent:

> Use node-notifier's list_notification_profiles tool to show my available profiles. Then send an info notification saying “Connection test successful”.

Other local MCP clients can use the same executable and arguments in their STDIO configuration. A ChatGPT or Claude web chat does not automatically load these local files.

Example instruction for your agent:

> Use node-notifier when you finish, need my input, or reach a milestone I asked about. If you need an answer, remind me every five minutes until I acknowledge it.

This is a tool the agent calls; installing it alone does not add automatic hooks to every agent event.

## Tools

### How the agent discovers the tools

The server describes its tools through MCP itself; the agent does not need to read this README to discover them.

- During initialization, the server advertises its tool capability and supplies usage instructions, including how to use task IDs and stop reminders.
- `tools/list` returns `notify`, `acknowledge_notification`, `list_notifications` and `list_notification_profiles`, each with a description, a JSON Schema for its arguments and behavior annotations. The schemas describe parameter types, required fields and allowed values.
- `tools/call` invokes the selected tool. The server also validates requests, for example requiring `task_id` for waiting notifications.

The current release uses the initialization-based MCP protocol supported by SDK 1.32.2, up to revision **2025-11-25**. It does not yet implement the newer 2026-07-28 protocol. See the corresponding [MCP tool specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) and [initialization specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle). The definitions used at runtime live in [src/server.js](src/server.js).

The client makes these definitions available to the agent. Your instructions still determine when you want notifications; discovery alone does not enable automatic notifications for every event.

### `notify`

- `success`: “Task completed” — a one-time completion notification.
- `error`: “Task failed” — a one-time failure notification.
- `waiting`: “Your input is needed” — an acknowledgement button and optional repeats.
- `info`: “Progress update” — a one-time milestone notification.

Select a built-in profile with `kind`, or any configured profile by its name with `profile`. One of these is required. A named profile supplies its own kind; if you provide both fields, they must agree.

```json
{
  "kind": "waiting",
  "task_id": "chat-123:asset-import",
  "message": "Which of the two import options should I use?",
  "repeat_minutes": 5,
  "repeat_mode": "both"
}
```

Use a stable `task_id` unique to the chat/task. It is required for `waiting`. A new waiting notification for the same task replaces the previous reminder. A `success` or `error` notification with the same task ID stops it too; `info` leaves it running.

Optional settings:

- `profile`: a profile name from `list_notification_profiles`, such as `customNotify`.
- `title`: override the configured profile title.
- `sound: false`: mute this notification.
- `repeat_minutes`: waiting only; `0` disables repeats, otherwise 0.1–1440 minutes. Default: 5 minutes.
- `repeat_mode`: `both`, `notification` or `sound`. The first delivery always shows an acknowledgement button. Sound-only repeats require a custom audio file, nonzero volume and sound enabled.

The tool returns an ID without waiting for playback to finish or for a human click. On Windows, delivery confirmation can take a few seconds. Paused reminders return their scheduling state; a successful history check confirms an entry in Notification Center, not that the user has seen it. Delivery or playback errors appear in `last_error` and `list_notifications`.

### `acknowledge_notification`

```json
{ "id": "the-id-returned-by-notify" }
```

Stops repeats and current custom audio for that notification. The button does the same. Dismissing the banner, letting it time out, or clicking its body does **not** acknowledge it.

**Acknowledgement means “I saw the notification.” It is not an answer or permission for the agent to proceed.**

### `list_notifications`

Call with `{}` to inspect notifications in this MCP connection: state, delivery count, repeat settings, `paused`, `pause_reason` and `last_error`. States include `active`, `sent`, `acknowledged`, `superseded` and `suppressed`. A paused waiting notification stays `active`, with `repeating: false` until it resumes.

### `list_notification_profiles`

Call with `{}` to discover the built-in and custom profiles in the current configuration. Returns their names, kinds, titles and optional descriptions. Use a returned `name` as `notify.profile`. The list reloads from configuration on each call.

## Custom sounds, icons and text

Both example configurations work as supplied. Customize your copy in `config.local.json`.

### Add your own profiles

Profile names and notification types are separate. For example, `customNotify` can be a profile of kind `waiting`. The kind controls behavior: `waiting` supports reminders and an acknowledgement button; `success`, `error` and `info` are one-time notifications.

Both example configurations include this working starter profile. To add one to an existing configuration, add its entry under `profiles`:

```json
{
  "profiles": {
    "customNotify": {
      "kind": "waiting",
      "description": "Questions that need an answer during a long-running task.",
      "title": "Your input is needed for this task",
      "audio": { "volume": 70, "maxSeconds": 8 }
    }
  }
}
```

Keep your existing profile entries. A custom profile inherits the title, icon, audio settings and message template from its configured built-in kind profile (`waiting` here), then applies its own overrides. Audio values also inherit the global defaults. `description` tells the agent when this profile is useful.

For a separate sound, add `"file": "assets/audio/NotifySound.mp3"` inside this profile's `audio` object once that file exists. You can also override `icon` and `messageFile`; all paths remain relative to the configuration file.

The agent can then call `notify` with:

```json
{
  "profile": "customNotify",
  "task_id": "chat-123:asset-import",
  "message": "Which import option should I use?",
  "repeat_minutes": 5
}
```

No separate `kind` argument is needed. Existing calls such as `{"kind":"waiting", ...}` still work.

Names are case-sensitive, start with an ASCII letter, and contain up to 64 letters, digits, underscores or hyphens. Custom names require a `kind` of `success`, `error`, `waiting` or `info`. The four built-in names keep their original kinds. New profiles and settings are read without restarting the server; changing the kind of an active reminder requires a new `notify` call.

### Add your own sound

Place your recording at `assets/audio/NotifySound.mp3`, then change the `audio` section:

```json
{
  "audio": {
    "file": "assets/audio/NotifySound.mp3",
    "volume": 50,
    "maxSeconds": 4
  }
}
```

`NotifySound.mp3` is an optional filename, **not a bundled recording**. Use your own recording or one you may redistribute. Leave `file: null` until the file exists.

- Audio: WAV or MP3, volume **0–100**, playback limit **0.1–60 seconds**. Device/system volume remains the upper bound.
- Custom-file playback silences the native toast sound. `file: null` uses the system sound, whose volume cannot be independently controlled here. `volume: 0` mutes sound.
- Each profile can override `audio`, for example a different file or volume for a waiting notification.

### A different sound for each notification type

The top-level `audio` section supplies defaults. Each entry under `profiles` can override the file, volume and playback limit separately. The agent chooses a built-in profile with `kind`, or a custom one with `profile`; the selected profile determines the sound.

For example, with your own recordings at the paths below:

```json
{
  "audio": { "file": null, "volume": 50, "maxSeconds": 4 },
  "profiles": {
    "success": {
      "audio": { "file": "assets/audio/Success.mp3" }
    },
    "error": {
      "audio": { "file": "assets/audio/Error.mp3", "volume": 75 }
    },
    "waiting": {
      "audio": { "file": "assets/audio/Waiting.mp3", "volume": 70, "maxSeconds": 8 }
    },
    "info": {
      "audio": { "file": "assets/audio/NotifySound.mp3", "volume": 35 }
    }
  }
}
```

This excerpt shows only audio settings. Add the `audio` entries to your existing profiles, keeping their titles and icons. Use paths to files you have actually created; these recordings are not included.

Settings omitted from a profile inherit the top-level audio defaults: in this example, success uses volume 50 and a four-second limit. Set a profile's `audio.file` to `null` to use the system sound, or its `audio.volume` to `0` to mute that type.

Audio is selected through the chosen **profile**, not by passing an arbitrary file path in an individual `notify` call. A call can mute its sound with `sound: false`.

### Icons and message templates

- Included icons: `assets/icons/success.png`, `error.png`, `waiting.png`, `info.png` — transparent 256 × 256 PNGs.
- Replacement icons must be PNG, at most **1024 × 1024** and **200 KiB**. `icon: null` uses the platform default. macOS uses the sending app's icon.
- Profiles support `title`, `icon`, `audio` and optional `messageFile`. A UTF-8 text template may contain `{{message}}` and `{{task}}`; it executes no code.
- Relative paths resolve from the configuration file's folder. You can keep settings and personal assets elsewhere; adjust paths or copy the referenced assets with them.
- Audio, icons and templates reload on each delivery. An existing reminder's interval stays unchanged until a new `notify` call.
- `MCP_NOTIFIER_CONFIG` can supply the configuration path instead of `--config`.

See [asset details](assets/README.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

## Platform behavior and troubleshooting

- **Windows:** SnoreToast supplies native notifications. A persistent callback channel handles acknowledgement clicks after the banner disappears. Expand collapsed notifications to reveal their button. Custom sound uses Windows MediaPlayer through a hidden PowerShell process.
- **macOS:** terminal-notifier supplies notifications/buttons; `afplay` plays custom audio. Allow notification permission when prompted. Custom notification PNGs are not supported.
- **Linux:** notify-send supplies notifications/buttons; `ffplay` or `paplay` plays audio. Button availability, history and closing behavior depend on the desktop daemon. The tool can stop reminders even if the desktop offers no button.

If nothing appears, check the global notification switch, the sender app's notification settings and Do Not Disturb. If there is no sound, check the configured file, volume and output device. A valid `--check` result does not prove desktop delivery.

### Windows delivery and missing notifications

Before playing a custom sound, the tool checks Windows Notification Center for the exact notification. Waiting notifications must also contain the acknowledgement button linked to this MCP connection. Starting the native helper alone does not count as successful delivery.

- With `repeat_mode: "sound"`, an existing notification stays in place. If it has been removed, the next repeat recreates it with its button before playing audio.
- Removing a notification while its custom audio is playing stops that audio when the removal is detected, normally within about a second. Removal does not acknowledge the reminder; the next scheduled repeat can restore it.
- Failed or unconfirmed delivery, a missing button or unavailable notification history prevents custom audio. Waiting reminders retry at their normal interval; inspect `last_error` for the cause.
- Clicking the acknowledgement button still stops the reminder permanently. A click during a delivery check cannot restart its sound or timer.

This check uses the Windows [notification history API](https://learn.microsoft.com/en-us/uwp/api/windows.ui.notifications.toastnotificationhistory.gethistory). Native system sounds remain part of the Windows notification itself. On macOS and Linux, where these adapters have no equivalent history check, sound-only repeats also request a fresh notification; full Windows-style delivery confirmation is not available there. Reported delivery errors stop custom audio on all platforms.

### Windows Do Not Disturb

Windows notification settings are checked about once per second. Turning on **Do Not Disturb**, disabling notifications globally or disabling the sender's notifications stops custom audio and pauses waiting reminders. New waiting notifications are also deferred while these settings block them.

Once notifications are allowed again, each still-active waiting reminder shows a fresh notification with its acknowledgement button, including reminders configured for sound-only repeats. Its normal interval starts again from there; missed repeats are not replayed. Acknowledged, replaced or completed reminders do not resume. No configuration change is needed.

One-time success, error and info messages are sent silently during Do Not Disturb so Windows can retain them in Notification Center. If notifications are disabled, they are reported as `suppressed` and are not replayed later.

Detecting Do Not Disturb requires Windows to expose the [NotificationMode API](https://learn.microsoft.com/en-us/uwp/api/windows.ui.notifications.toastnotificationmanagerforuser.notificationmode). On older Windows versions or when the state cannot be determined, the tool uses the native notification sound instead of custom audio so Windows controls whether it plays. Sound-only reminders also show a notification in this fallback mode. If the status helper fails while reminders are paused, they stay paused until the status can be read again.

**If a notification has disappeared:** ask the agent in the chat that created it to call `list_notifications`, then `acknowledge_notification` with that notification's ID. This also stops paused reminders without needing the button. Restarting that MCP server stops all its reminders.

Timers live in the MCP process, not a separate autostart service. They continue while the agent waits **as long as the client keeps that process running**. Closing the server stops reminders; state does not survive a restart. Different MCP connections have separate state.

## Development

```sh
npm test
npm run check:examples
npm pack --dry-run
```

The automated suite does not play sounds or open notifications. The GitHub Actions workflow is configured for Windows, macOS and Linux across Node.js 22, 24 and 26. Manual desktop testing remains separate.

Demo options: `--silent`, `--lang en|de`, `--center-test` (two-minute repeats, three-minute limit), `--max-minutes 1..15`, `--debug` (Windows event diagnostics).

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md). The package is currently marked private to prevent accidental npm publication; source installation works as described above.

## License

[MIT](LICENSE) for project code and included icons. Dependencies and native helpers retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
