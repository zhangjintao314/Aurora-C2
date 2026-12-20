# Operator Guide

Aurora C2's panel is organized around **Agents**, **Builds** and **Licenses**.
A typical rollout is:

1. Create a customer (global admin) and users for that customer.
2. Create a license (enrollment key) for the customer.
3. Build an agent against that license and download the executable.
4. Deliver and run the executable on the target.
5. Manage the connected agent from its detail page.

## Signing in

Open the panel URL and sign in with your email and password. The panel keeps
the JWT in `localStorage` until it expires; a `401` sends you back to the
login screen.

Roles:

- **viewer** — read-only: can browse agents, files, artifacts and history but
  cannot issue commands, upload files, start proxies or build agents.
- **operator** — everything a viewer can do plus commands, uploads, live
  desktop, proxy and builds.
- **admin** — operator rights plus license and user management. Tenant admins
  are limited to their own customer; only global admins can manage customers
  and read the audit log.

## Dashboard

Shows totals (agents, online agents, commands in the last 24 hours, active
licenses, artifacts, customers), recent agents, and whether the agent
template is available. If `templateAvailable` is false, builds return 503
until `dist\agent-template.exe` is present on the server.

## Licenses

- **Create**: name, max agents, optional expiry (RFC 3339), notes. Global
  admins can assign a customer; tenant admins are forced to their own.
- **Key**: shown to admins with a copy action. The key is a bearer credential:
  anyone who has it can enroll an agent up to the max-agent limit.
- **Binding**: when an agent enrolls it is bound to the license. An agent ID
  cannot move to another license automatically; reimage the endpoint or remove
  the identity file `%APPDATA%\Aurora\Agents\agent-<hash>.id`.
- **Expiry**: expired licenses reject new connections; the server also
  disconnects active agents when a license is revoked.
- **Revoke / Activate**: revoking kicks connected agents immediately. A
  revoked license can be reactivated; expired licenses remain expired until
  the expiry is extended.
- **Delete**: only allowed when no agents are bound. Builds for the license
  are removed from the records (their files remain on disk until cleaned up).

## Builds

The build form requires a name and an active (and unexpired) license. The
`serverUrl` field is optional: when left empty the server uses its configured
`AURORA_PUBLIC_URL`; when provided it must be the public HTTPS/WSS base URL
that targets can reach. If neither is available, the API rejects the build.

Options:

| Field | Effect |
|---|---|
| `name` | Display name; also used for persistence and mutex naming |
| `persist` | Installs an `HKCU\...\Run` entry on agent start (user logon) |
| `startupDelaySec` | Delay before the first connection attempt (0–86400) |
| `heartbeatSec` | Heartbeat interval; values under 5 are replaced by 15 |
| `insecureTls` | Skips TLS verification (development/self-signed only) |
| `tags` | Free-form labels shown on the agent |
| `iconBase64` | Optional `.ico` file (base64 or data URL, ≤ 1 MiB) embedded as the executable icon |

The build appends a sealed configuration trailer to the template and stores
the resulting executable under `<data>/builds`. The panel shows size and
SHA-256 and offers an authenticated download. Only one template is used at a
time; changing the template affects new builds, not existing agents.

## Agent identity and lifecycle

- The agent stores its ID under `%APPDATA%\Aurora\Agents`, keyed by a hash of
  the license key. Deleting the file (or using a new license) creates a new
  agent identity on next start.
- A named mutex (derived from license key + name, or the `mutex` config)
  prevents a second copy from running.
- The agent reconnects with exponential backoff (1 s up to 30 s). A server
  restart or network drop produces an offline → online transition in the
  panel.
- `Disconnect` closes the current WebSocket; the agent reconnects. `Delete`
  removes the agent record; a running agent re-enrolls the next time it
  connects (subject to license limits).
- `agent.exit` stops the process. `agent.uninstall` removes the known
  persistence methods, schedules self-deletion and exits. `agent.update`
  downloads a replacement (requires a reachable URL and SHA-256), verifies it
  and swaps it in after the current process exits.

## Agent detail

### Overview

Shows license/customer, hostname, username, IP, OS/arch/version, PID,
capabilities and timestamps.

### Terminal

Run a single command through `cmd.exe` (default) or Windows PowerShell
(`-NoProfile -NonInteractive`). The timeout is 60 s by default, capped at 10
minutes; the API can pass `timeoutSec`. Output is combined stdout/stderr,
truncated at 4 MiB, and the exit code is reported separately. Quick buttons
run common discovery commands. This is not an interactive PTY.

### Files

Browse a path on the target (defaults to `C:\`). Directories can be entered
and navigated upward. A file's **Download** asks the agent to stream it to the
server; when the artifact appears it can be downloaded from the panel.
**Upload** sends a file to a target path (limit 64 MiB per upload). Each
artifact records the command ID, kind, name, size and SHA-256.

Large files are chunked (256 KiB) and verified by size and SHA-256 on both
sides. Artifact files are stored under `<data>/artifacts/<agentId>/` with the
transfer ID prefix; names are sanitized.

### Desktop

Opens a live session. The client displays JPEG frames in a canvas and sends
pointer/keyboard events:

- Mouse moves/clicks/wheel are sent with normalized coordinates (0..1) and
  applied to the primary display.
- Key down/up events use Windows virtual-key codes; a text box sends arbitrary
  Unicode text via `SendInput`.
- Closing the tab or pressing **Stop** ends the session and stops capture.

The stream defaults to 2 fps at quality 55. Capture happens on the agent's
interactive desktop; lockscreen/UAC-secure desktops are not captured.

### Screen

One-shot screenshot at quality 20–90; stores an image artifact and previews it.

### Processes

Process enumeration uses `tasklist` when permitted and falls back to the
Toolhelp snapshot API. **Kill** terminates the selected PID (the agent refuses
to kill itself). Session/memory columns are filled only in the tasklist path.

### Keylogger

Start/stop the low-level keyboard hook. Events are batched and sent about once
per second (or every 100 keys), stored in `keylogs`, pushed to the panel via
the operator WebSocket, and can be cleared. Each event records the virtual
key, key name, decoded text (where applicable), foreground window title and
timestamp. Injected events (including text sent from the desktop tab) may also
be captured.

### Clipboard

Read or replace the clipboard text (Unicode). Non-text clipboard contents are
not handled.

### Credentials

Runs `cred.gather` and shows results with reveal/copy controls, plus warnings.
Sources:

- Chromium-family login databases (Chrome, Edge, Brave, Chromium, Vivaldi):
  origins, usernames, decrypted passwords.
- Chromium cookies: hosts, names, values.
- Wi-Fi profiles exported with `netsh wlan export ... key=clear`.

Credentials are only as available as the logged-in user's access. Chromium
v20 app-bound encryption and Firefox/NSS stores are not supported and appear
as warnings. Output is capped at 3,000 entries.

### Proxy

Two listener modes share one per-agent slot:

- **Reverse SOCKS5**: **Start SOCKS5 proxy** allocates a listener from the
  configured port range and shows the bind address and port. Configure any
  SOCKS5 client to use it (no authentication).
- **TCP port forward**: fill in the remote host and port reachable from the
  agent, optionally a specific local port (blank/0 = automatic), then
  **Start forward**. Connections to the listener port are dialed by the agent
  at the fixed target.

The active listener's bind address, port, protocol and target (for a forward)
are displayed with a copy action. **Stop** closes the listener and any active
tunnels. Active tunnels are also closed if the agent disconnects or the
server restarts. In the default compose stack the port range is only published
on the server's loopback; forward ports from your workstation with SSH if
needed.

### Persistence

Install or remove one of:

| Method | Effect |
|---|---|
| `run` | `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` value |
| `startup` | Copies the current executable to the user's Startup folder |
| `schtask` | Scheduled task at logon (`/SC ONLOGON`) |
| `watchdog` | Minute-level scheduled task that relaunches the agent if it is not running |

The name defaults to the agent name. Removing persistence is best-effort and
reports failures. Service persistence is not supported because the agent does
not implement the Windows Service Control Manager protocol.

### Injection

- **Shellcode**: paste base64 or hex (whitespace, `0x` prefixes accepted). The
  panel converts it to base64 and sends it with the target PID (`0` runs in
  the agent process). Remote injection uses `VirtualAllocEx`,
  `WriteProcessMemory` and `CreateRemoteThread`; the thread runs with the
  target process's architecture and privileges.
- **DLL**: inject by target PID and a DLL path present on the target using
  `LoadLibraryW` in a remote thread.

These will generally be blocked or flagged by modern EDR; validate in a lab.

### UAC

Launches an elevated command through `fodhelper.exe` or
`computerdefaults.exe` by temporarily registering a per-user `ms-settings`
shell-open command. Use an absolute command line; the command is removed from
the registry after the elevated binary starts.

### Audio

Records from the default Windows capture device via MCI for 1–60 seconds and
returns a WAV artifact. No capture device or no MCI support yields an error.

### Webcam

Captures one JPEG frame from a DirectShow device by invoking `ffmpeg` on the
target. `ffmpeg` must be installed and on PATH; otherwise the command reports
that it is unavailable. Device indices follow ffmpeg's enumeration order.

### Environment

Reports BIOS/hardware strings and flags common VM signatures (VMware,
VirtualBox/VBox, QEMU, Xen, Parallels, Bochs, KVM, Hyper-V-style generic
strings). This is a heuristic, not a security boundary.

### Commands

Chronological command history with type, status, arguments, output/error and
result payload, useful for auditing what was run.

### Lifecycle

The **Lifecycle** tab exposes three operator actions:

- **Update agent binary**: supply an HTTP(S) URL and the exact SHA-256 digest.
  The agent downloads up to 100 MiB, verifies the digest, stages the file and
  schedules a copy over its own executable followed by a restart.
- **Exit agent process**: terminate the running agent. Installed persistence
  may start it again.
- **Uninstall agent**: remove the default-named run/startup/schtask/watchdog
  mechanisms, schedule self-deletion and exit. Custom-named persistence entries
  should be removed explicitly in the Persistence tab first.

## Dashboard events and toasts

The panel opens `/api/ws/ops` after login and auto-reconnects. It receives
agent online/offline transitions, command updates, keylog batches, new
artifacts and notices. If the event socket drops, pages still work through
REST refresh actions.

## Account

Change your password (current + new, minimum 8 characters) and sign out. The
initial admin password comes from `AURORA_ADMIN_PASSWORD` only on first start.

## Data handling

- Command output, arguments, results, keylogs, artifacts and audit records are
  stored in PostgreSQL or the data volume. Treat the server, database volume
  and backups as sensitive.
- Delete artifacts and keylogs from the panel when they are no longer needed.
- The reverse SOCKS5 listeners and live sessions are not logged except through
  command/agent activity; the agent's own logs go to
  `%LOCALAPPDATA%\Aurora\agent.log` unless run with `-debug`.
