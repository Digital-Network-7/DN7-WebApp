<p align="center">
  <a href="https://github.com/Digital-Network-7"><img src="https://raw.githubusercontent.com/Digital-Network-7/.github/main/profile/assets/DN7.svg" alt="DN7" width="72" height="72"></a>
</p>
<h1 align="center">DN7 Web App</h1>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

Manage Linux hosts from a browser. The workbench connects to [DN7 Server](https://github.com/Digital-Network-7/DN7-Server) for account registration, sign-in, sign-out, and a persistent inventory. The desktop and narrow layouts follow the [C2 workbench](https://github.com/Digital-Network-7/DN7-Design/tree/main/designs/DN7-WebApp/02-agent-workspace). Switch between Simplified Chinese and English on the sign-in screen or in the navigation rail.

In [verified local enrollment](https://github.com/Digital-Network-7/DN7-Server/blob/main/docs/enrollment.md), choose only the part before `@dn7.cn`, verify an external email, then set a password. **Account → Manage username** shows the yearly allowance, protected address and exact release warning. People with an assigned MiniApp name can skip the first prompt. Hosted registration remains closed.

After changing your username on another device, you can keep this tab open. Opening or refreshing your account, inbox, MiniApp connection or auxiliary email checks the current login. If the address changed, the workbench verifies the username and its revision before updating all four views. Returning to this tab also checks for changes. A delayed reply cannot restore an older address.

When registration is unconfirmed, the sign-in page shows the requested email. Enter the password you just chose to check the account. The browser never retries registration or signs in automatically after an uncertain result. An explicitly expired verification grant requires a new email code.

In the same private mode, **Account → MiniApp connection** links an existing address. Confirm your password, enter the first code in your own MiniApp, review the full address there and enter its approval code and a fresh authenticator or verified email code in the original browser. Both sides use one window of at most two minutes. A successful link signs out all sessions. Sign in again to the same account. The hosted build has no binding entry.

In a private build with mailbox protection enabled, **Account → Change auxiliary email** supports loss of access to the old address. Enter the new external email, current password and a fresh authenticator code. Submit the emailed code and one unused recovery code. After the delivery service accepts the warning to the old address, wait 72 hours. Refresh the request and complete a second verification within the next 24 hours. You can cancel during the wait. The spent recovery code stays spent. Only final confirmation changes the address and ends all logins. If the response is lost, check the status and the security notices before doing anything else.

## Open the workbench

Use Node.js 24.17 or later in the 24.x series and npm. Start DN7 Server on `127.0.0.1:18700` with the allowed origin `http://localhost:5173`, following its own storage and account instructions. Then run these commands from this repository.

```sh
npm ci --ignore-scripts
npm run dev
```

Open [localhost:5173](http://localhost:5173) in a current browser. Keep the hostname and port unchanged. The local Vite server checks the Host header and sends only `/api/` requests to DN7 Server. For HTTPS during local development, supply a trusted localhost certificate and its private key in PEM format via the `DN7_WEB_TLS_CERT` and `DN7_WEB_TLS_KEY` file paths. Keep both files outside the repository, and change the Server origin to `https://localhost:5173`.

1. Register an account. The password must be 12–128 UTF-8 bytes.
2. In **Identities**, create an SSH profile with a username and authentication method.
3. In **Devices**, add a hostname or bare IP, select the identity, and set the group and tags. Use ⌘K or Ctrl+K to search. An IPv6 host is stored without brackets.
4. Follow the identity link to see all devices that reference it. Unlink an identity before deleting it.

If an identity was linked while the list was loading, the device editor may show **Linked identity not loaded**. Saving other changes preserves the original link. Cancel and refresh to inspect it, or explicitly select **No identity** to unlink.

If a device or identity creation is unconfirmed, the form keeps your entries visible and prevents resubmission. Choose **Refresh and check list** to close the form and review saved details. A matching name alone cannot confirm the result. You can deliberately create a separate record with the same name.

Identity profiles contain metadata only. Never paste a real SSH password or private key into a field. SSH and file tasks have independent permissions. Agent enrollment alone does not grant either.

## Account and personal plans

Select your initials to check your current plan, its effective dates, bandwidth and scheduling. The read-only comparison uses the signed-in server's monthly and annual prices in CNY. It never requests payment or accepts administrative changes.

The benefits summary and plan comparison show only the labels for each plan. The rates and ranks in parentheses below are for reference. This display change leaves actual bandwidth, scheduling order, data allowances and usage accounting unchanged.

| Plan  | Bandwidth             | Scheduling        |
| ----- | --------------------- | ----------------- |
| Free  | High speed (10 Mbps)  | Standard (third)  |
| Pro   | Ultra speed (30 Mbps) | Priority (second) |
| Ultra | Ultra speed (30 Mbps) | Priority (first)  |

The account view reads `GET /api/v1/account/membership` and checks the same session again before rendering a snapshot. While open, it refreshes at plan or month boundaries, on returning to the tab and once per minute while visible. The workspace badge shows the last verified plan. Signing out remains available if this endpoint is offline or missing.

Usage follows UTC calendar months, independently of plan dates. If metering is off or the month has no records, there are no figures to show. When the server cannot establish the current month, both the month and usage are unavailable.

If a membership check crosses a UTC month boundary, the browser requests one fresh snapshot. A newer month in history also triggers a check. If the two reporting months still differ, history stays hidden until you retry or refresh.

The account view shows confirmed uploads, downloads and high-speed consumption. Reserved capacity may include bytes from closed tasks awaiting verification. These reservations stay separate from consumption. Open the byte breakdown for exact integer counts behind the binary units.

Expand **Usage history** to load the last six months, including the current UTC month, or switch to twelve. `GET /api/v1/account/usage?limit=6` is read only on request. The chart compares confirmed upload plus download across the selected months. An empty month has no evidence and stays distinct from a measured zero. Select a month for exact byte counts. Frozen bytes are part of outstanding reservations and are never added to consumption.

Historical data remains readable when metering is off. An unavailable history endpoint does not prevent viewing the current plan or signing out. The view checks the signed-in session again before showing a response and drops the history when the page is hidden.

The meter compares confirmed high-speed consumption with the current plan only when that plan has a positive allowance. After a downgrade, consumption may exceed the new allowance. The view preserves the full usage figures and flags the excess. When a plan limits speed after the allowance runs out, the comparison shows “Speed limited” without the rate. Missing allowances and overage limits stay unspecified.

## Private networks

If an expiry review falls during a rejected duplicate-name creation, the page refreshes the inventory once and preserves the name error. The write is never repeated. An unknown write result still requires an explicit refresh.

Use the network icon in the local workspace for [private network configuration](https://github.com/Digital-Network-7/DN7-Server/blob/main/docs/networks.md). Choose a fixed region at creation. Free allows one mainland network. Pro and Ultra allow two and five across both regions. The network limit is independent of device count.

Check expiry notices and use **Retention order** to preview immediate changes and the effect of a downgrade. The Server checks the region before applying the chosen order. Frozen configurations are retained without using a slot. If another tab changes a network or a write cannot be confirmed, refresh before trying again. The hosted API has no network editor. Device admission and traffic forwarding are still disabled.

Open **Requests** to select an installation with confirmed standby. Check its name and Agent ID before submitting. Server checks the region. Refresh to see whether Relay has acknowledged the change. A receipt confirms the notice only. You can withdraw a request after the network freezes or the device disconnects.

When requests span multiple pages, the picker checks up to 128 online installations against Server's list of unrequested devices and the current standby report. Older Servers or a changed list may prevent selection. Refresh or withdraw an existing request without loading every page.

While Device requests is visible, it checks membership at expiry and at least every five minutes. Restoring the tab or going back online also refreshes requests. Review your selection again after a refresh. A failed submission is never retried automatically.

## Personal inbox

For a [local inbox on Server](https://github.com/Digital-Network-7/DN7-Server/blob/main/docs/mail.md), sign in with a verified DN7 address and open **Personal inbox** in the sidebar or Account. Add the key to a time-based authenticator, verify a fresh code, then store all ten recovery codes offline. Enter the separate confirmation string within ten minutes. Replacing the set immediately cancels old codes and inbox unlocks.

An unlock applies to the current login for up to ten minutes. **Lock inbox** ends it without signing out. Leaving the tab clears the reader. Returning from an authenticator requires a fresh session check. A second browser must unlock separately.

- Search the sender or subject and filter by local calendar day. **All mail**, **Starred** and **Unread** include the inbox and archive. Spam and trash have their own views.
- Selecting a folder, including the current folder, clears the keyword and both dates. Refreshing or changing pages restores the last applied filters and discards unsubmitted edits.
- If the current results page becomes empty, the reader returns to the first page with the same filters.
- Read plain text in blocks. Attachment names, sizes and quarantine state are visible. No remote content loads. Sending, public email receipt and attachment downloads are disabled.
- Older subjects and quarantined filenames may contain a leading or trailing byte-order mark. The reader hides these marks and uses a placeholder for an empty subject or a filename that becomes empty, a single dot or two dots. Storage checks use the original UTF-8 bytes.
- Restore from trash to the previous folder. Permanent removal requires a password, an unused authenticator code and a final confirmation. If the response is lost, use **Check result** for that operation. Retained messages still count towards storage.
- The current workspace remembers one unresolved removal in memory across folder changes, inbox refreshes, locking and reopening. After unlocking, check that operation before starting another removal. If only verification was sent, you can discard it. Once final confirmation has been sent, checks are read-only. Reloading the entire page or signing out clears the reference.

Run the private browser tests with a matching Server binary. The ephemeral test adapter handles only synthetic messages.

```sh
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:enrollment
```

## Account security

Open your initials and choose **Account security**. The current browser login appears separately from other logins, even when membership data is unavailable. Browser and platform labels are estimates. Compare the UTC issue and expiry times and the short ID before deciding. Matching prefixes expand automatically. **Load more logins** reads the next 25 or fewer entries. Refresh from the first page if the list changes or a cursor expires.

- **Revoke** asks you to confirm a single other login. The current login has no revoke button.
- **Sign out other logins** requires your current password and retains this login. It also covers logins on pages you have not loaded.
- **Change password** requires the current password and two identical copies of a different new password. Use 12–128 UTF-8 bytes. Spaces and character sequences are preserved. A confirmed change signs out all browsers, including this one.

Affected terminal and file grants end. Save staged downloads before signing out. Check the remote file before retrying any upload with an uncertain result. Paired Agents remain linked.

The [security client](src/account/logins.ts) checks the signed-in session on every page and before a write. Password fields clear before submission. The client never stores passwords or places them in a URL. If the response is lost, refresh the list or sign in again to verify the outcome. No action is automatically repeated. The [isolated browser tests](tests/security.spec.ts) cover these flows using synthetic accounts.

## SSH host key review

When an operator requires your approval, select the linked device and open **Review fingerprint**. The SSH fingerprint comes from the operator’s configuration. DN7 has made no live observation for this review. Confirm the exact host and port, SSH identity and **entire** `SHA256:` fingerprint with an administrator through an independent trusted channel. If the configuration changed, compare both entries and verify the reason. Cancel if anything differs.

A decision applies to that configuration only. **Trust configuration** refreshes the device and checks terminal and file permissions separately. Start **Connect** or **SFTP** yourself. **Revoke trust** invalidates the device’s terminal sessions and file tasks. An upload may already have committed. Check the remote file before retrying if its outcome is uncertain.

The [client](src/hostkeys/api.ts) reads `GET /api/v1/host-keys/{device_id}` for the selected SSH device. For a device with no review observed in the current session, a strictly identified `404 not_found` permits the existing operator-managed flow to continue through its own authorization checks. A missing previously observed review, malformed response or obsolete version blocks new launches. A decision sends the reviewed target using `PUT`, CSRF and the strong `If-Match` version. If the response is lost or another update wins, use **Refresh device** to review the state. DN7 never resubmits the decision automatically.

The [browser suite](tests/hostkeys.files.spec.ts) uses isolated in-memory responses for these checks. Run it with `npm run e2e:files` in the verification section.

## SSH terminal

To enable the connection button, set `VITE_DN7_RELAY_ALLOWLIST` at build time to a comma-separated list of exact terminal URLs such as `wss://relay.example.invalid/ws/v1/terminal`. Keep the WebApp hostname separate from every relay. Both sides need TLS. An empty list leaves the device and identity catalog available. The workbench checks the account's [session capabilities](src/terminal/useBindings.ts) against the independent list, selected device, SSH identity, and their current revisions.

Each new tab requests a distinct grant. Only after the assigned Relay acknowledges the request, session, terminal size, and output window does [xterm.js](https://xtermjs.org/) accept keyboard input. Resizes are sent in character cells. Output is acknowledged after rendering, in raw bytes. Disconnected tabs never resend input. The browser keeps terminal contents and tickets only in memory.

Each tab limits bursts to 64 KiB and sends frames of at most 32 KiB. The [stream](src/terminal/stream.ts) checks the browser buffer and keeps byte counts for roughly one to two seconds after each send. Keys, pastes and reviewed snippets share the limit. When an entry would exceed it, the browser rejects that whole entry and pauses input, including Return. Check the remote line before choosing **Resume input**. Use a smaller paste or review the snippet again. Resuming sends nothing.

V1 acknowledges output only. SSH writes can still stall after the browser buffer drains. If the Relay closes a session because data backed up or an operation timed out, check the remote state before reconnecting or repeating any command.

The [terminal](tests/contract-v1.json), [Agent](tests/agent-v1.json), [file task](tests/transfer-v1.json) and [host key](tests/host-keys-v1.json) fixtures preserve the original JSON text, including malformed examples. Run `npm run sync:core -- ../DN7-Core` to regenerate them from the exact commit verified by the [sync script](scripts/sync-core.mjs).

Opening or selecting a terminal normally focuses it. If you switch to search or another local control while connecting or reconnecting, your typing stays there when SSH becomes ready. Click the terminal surface to return to remote input.

Repeated connections receive distinct tab numbers. On a narrow screen, the active session stays visible in a separate, scrollable tab row. A touch bar provides Escape, Tab, arrows and Ctrl+C after the terminal is ready.

After a normal exit or interruption, **Reconnect** checks the original device and identity versions against fresh permissions and rechecks the signed-in account. Switching away during this check cancels the request. Success opens a new tab with its own grant and empty input history. The earlier terminal remains available for reading. Revoked, denied, uncertain or mismatched connections cannot use this shortcut.

## Personal snippets

Use **Snippets** on the left to search, edit or remove your own entries. The server stores readable text. Keep credentials and sensitive material out of the library. Each account can save up to 500 entries, each with a name of 1–80 characters and one nonblank line of at most 2048 UTF-8 bytes. Control characters, hard line breaks, formatting controls and default-ignorable Unicode characters are rejected.

To paste, open **Paste snippet** inside the connected terminal. Choose **Review**, check the host, identity and complete text, then confirm. The client verifies the saved version and account, preserves spaces and sends the exact text once to that same session. It sends no Return key. Programs running in the terminal may still react immediately to input. A review expires after 30 seconds, when the page is hidden or when the terminal closes. No automatic execution, retry, placeholder expansion or broadcast is available.

## SFTP files

Build with `VITE_DN7_TRANSFER_ALLOWLIST` set to the approved HTTPS origins, separated by commas. Use canonical origins such as `https://files.example.invalid:17445` without a trailing slash, path or parameters. Give file relays a hostname separate from the workbench. File access defaults to disabled. The [Core V1 contract](https://github.com/Digital-Network-7/DN7-Core/tree/main/contracts/transfer/v1) requires Server to authorize the exact device, identity, revisions and operation. This build setting can only narrow those permissions.

Select **SFTP** on the device or the folder icon in its terminal. The panel becomes a drawer on narrow screens. Closing a terminal or minimizing the panel leaves authorized file tasks running. Return to the queue from the navigation rail. Removing a binding or changing a device revision stops affected jobs. Task history is in memory. Save staged files and copy any unresolved task IDs before leaving the page.

- Browse only the assigned root. Links cannot be followed. Without list access, enter an exact relative path. Names preserve UTF-8 and literal percent signs on the remote side.
- Choose a local file, review the destination and confirm creation. Uploads never overwrite existing entries. Progress counts bytes confirmed by Server. Refresh the folder to see new files.
- In browsers with a native save picker, downloads stream to a temporary writer. Publication requires exact length, end of stream and remote success. Other browsers share a 32 MiB staging budget across tasks. Choose **Save a copy** once verified. Browsers can sanitize local filenames.
- If a file's size changed since browsing or the available space is insufficient, no copy is saved. Server can still confirm delivery within the device limit. Once the task ends, refresh the folder or free staging space before trying again.
- **Verifying download** keeps the temporary copy through brief interruptions. The client makes at most five read-only checks over 20 seconds. It stops on cancellation or an invalid response. Without matching success, the temporary copy is discarded. Later status checks cannot publish discarded bytes.
- After an interruption, use **Verify status**. The client does not replay writes. An uncertain commit may have created a file. Keep the task ID and check the destination before any further upload. A cleanup notice refers to a possible remote temporary entry.
- If cancellation could not be confirmed, use **Verify status**. **Retry cancellation** becomes available only after Server confirms the task is still pending or streaming. Each retry requires a user action and never restarts the local transfer.
- If Server reports an uncertain upload and you have download permission, start a separate download of the same path to inspect its contents. The original ID and upload protection remain in place. A successful read cannot establish which upload created the file.
- A clear rejection before creation lets you dismiss the task and start again. If no ticket arrived and the original status lookup found no task, **Verify status** still only reads. Choose **Check and block late creation** to ask Server to return the existing task or prevent the original request from creating one later. This sends the same intent and key to `POST /api/v1/transfers/reconcile`, without requesting a new ticket. A missing response, conflict or unsupported endpoint leaves the result unknown and the path reserved. Wait for confirmation before retrying.

The data request sends a single-use bearer ticket only to the approved origin, with browser credentials omitted and redirects disabled. Keep transfer credentials, paths and bodies out of logs. The [browser suite](tests/transfer.files.spec.ts) uses isolated HTTP fixtures and real browser file streams, including checks that a short response preserves the original local file.

## Pair an Agent

Adding and replacing an installation share the pairing-code retry timer. A pause on pairing leaves revocation available. Revocation has its own timer. Closing a dialog preserves the timer and never resubmits a request.

Resource alerts label the reading that triggered the alert. For an active CPU alert, the latest device report is shown separately. A missing CPU reading keeps the alert open until Server confirms recovery or closes it for another reason.

An account can keep more Agent devices than one listener has active slots. The workspace loads up to 128 at a time. Select **Next page** to continue and **First page** to restart. Search covers the current Agent batch and your SSH hosts. Private network requests also check for eligible online devices outside the current batch.

If a later page becomes empty, for example after another device revokes its last binding, the workspace checks the first page once. Only an empty first page confirms that no Agents remain. If the check fails, refresh the list or select **First page**.

With [DN7 Agent](https://github.com/Digital-Network-7/DN7-Agent/tree/main/tools/local) and Server enrollment enabled, select **Add device → Agent device**. Start pairing on the target device and enter its eight-digit code in the browser. Compare the full pairing ID and device name on both screens. Check the acknowledgment only when they match. Confirmation uses a separate, expiring challenge. Closing the dialog discards it.

Select the device in the same tree as your SSH hosts. A visible workbench refreshes the Agent list approximately every 30 seconds. When the Agent reports Linux measurements, the device panel shows CPU load, memory, root filesystem usage, and network bit rates. Missing metrics stay unavailable. A failed refresh clears the live indicators. Pairing does not grant terminal access.

Expand **History and alerts** on an Agent to load recording settings. On Linux start that installation with local metrics enabled, then confirm recording in the browser. The owner can change CPU, memory and root disk thresholds or stop recording. Server keeps samples and closed alerts for seven days. While recording is enabled, active alerts refresh about every 30 seconds even on older pages. Refreshing or changing the chart interval keeps the closed-alert cursor. Select **Back to latest** to return to the newest entries. The chart, keyboard slider and interval table cover one hour, one day or one week. Gaps stay blank. Host traffic counts comparable intervals only and shows their measured duration separately from plan usage. Records and consent stay with the installation. A replacement starts with history off.

An online Agent has registered with Server. **Standby confirmed** additionally requires a fresh `GET /api/v1/agent/routes` result for the same device and installation under the current account. Switching accounts, hiding the page, a mismatched binding or a failed check clears that indication. Standby is read-only. It exposes no node selector and grants no SSH or file access.

**Replace** identifies the exact installation that will be revoked. The replacement keeps the device ID and receives a new Agent ID. The new installation shows **Checking** until the directory verifies its status. **Revoke binding** remains available for existing offline devices even if new enrollment has been disabled.

When Server confirms revocation or replacement, the workspace immediately removes the old installation’s controls, online and standby indicators, metrics and monitoring panel. A failed directory refresh leaves a confirmed revocation in effect. If the operation itself is unconfirmed, refresh the list and verify the binding before trying again. The browser never resends a revocation automatically.

## Session and data handling

The app uses an HTTP-only session cookie scoped to the API host and keeps the CSRF token in memory. Local storage holds only the language preference. A sign-out notifies other open tabs without transmitting credentials. Lists use cursor pagination. Updates and deletes carry the current version in `If-Match`. On conflict, the editor preserves the draft until the user explicitly refreshes or dismisses it. Failed writes are never automatically retried.

## Production build for v0.5

Local development and preview use same-origin `/api/v1/` by default. To publish `dist/` at `https://app.dn7.cn`, build with the following command.

```sh
VITE_DN7_API_ORIGIN=https://api.dn7.cn npm run build
```

Only pages at `https://app.dn7.cn` can use this build to send credentialed API requests directly to `https://api.dn7.cn/api/v1/`. Redirects are blocked. Other nonempty API origins fail the build. Production sign-in requires an existing account. Disable public registration on the server as well. Builds without this setting refuse API requests on the production app origin.

Use a `Secure`, `HttpOnly` cookie with no `Domain` attribute. The API must allow credentials only for the exact app origin, handle CORS preflights for `GET`, `POST`, `PUT` and `DELETE`, permit `Accept`, `Content-Type`, `X-CSRF-Token`, `If-Match`, `Idempotency-Key` and `X-Ticket-Generation`, and expose `ETag`. If deploying CSP, include the API origin and enabled relay endpoints in `connect-src`. Relay traffic uses separate allowlists and tickets. Keep relay hostnames distinct from both the API and the web app.

## Verification

```sh
npm run check
npm test
npm run build
npx playwright install chromium firefox
npm run e2e
DN7_BROWSER=firefox npm run e2e
npm run e2e:files
DN7_BROWSER=firefox npm run e2e:files
```

Unit tests exercise the API boundary and input handling. The browser suite uses test-only HTTP fixtures for errors, mobile layouts, and keyboard navigation. For the live suite, build DN7 Server first and leave both local ports free.

```sh
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:live
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:enrollment
```

The live suite requires the membership and snippets endpoints. It starts a disposable local server in a new private directory. It creates test accounts, checks accessibility, edits inventory, races two browser tabs, verifies sign-out, and removes the test database on process exit. Set `DN7_BROWSER=chrome` to use an installed Google Chrome in an isolated browser context. The standard CI job runs the self-contained tests in Chromium and Firefox, including verification of the browser's Origin header. Both engines also support `e2e:live`. The SSH checks below use Chromium's temporary certificate pins.

## Test a real PTY

Install Python 3, OpenSSH, OpenSSL, and Chromium. Build the independent test binaries in a sibling [DN7 Relay](https://github.com/Digital-Network-7/DN7-Relay) checkout. The browser test starts a temporary, loopback-only SSH server with a fixed command set and two independent terminals.

```sh
DN7_RELAY_BIN_DIR=../DN7-Relay/target/debug \
DN7_OPENSSH_FIXTURE=../DN7-Relay/tools/lab/openssh.py npm run e2e:terminal
```

The test runner pins the two disposable public keys in a new browser process. It never changes the system trust store. [The test proxy](tools/terminal-lab.mjs) validates the private API root and forwards only allowed session requests. The lab token remains in Node. To connect manually to a running Relay fixture started with `--web`, provide its private directory as `DN7_WEB_LAB_DIR` to `npm run dev:lab`. Keep that directory outside the WebApp checkout. The production build checks that test credentials and the lab entry point are excluded. Preserve `third-party-notices.md` when serving the bundle.

## Full workspace check

Build the local DN7 Server and the Relay test tools, including the signer. Use an unprivileged account and keep the default loopback ports free. The standard production build runs on a temporary HTTPS origin with its own pinned certificate. A new test account signs in through the normal UI, opens an approved device, sends terminal input, resizes the PTY and changes the device revision. The suite checks that the browser sends no session headers to the Relay, the active connection is revoked, access disappears and sign-out clears the workbench. A second, narrow browser tab cancels a session before delivery of the real grant, then checks that a stale device selection cannot open a deleted host.

```sh
DN7_LIVE_SERVER=../DN7-Server/target/debug/dn7-server \
DN7_RELAY_BIN_DIR=../DN7-Relay/target/debug npm run e2e:workspace
```

Override `DN7_INTEGRATED_FIXTURE` to select a different location for Relay's `tools/lab/integrated.py`. The runner removes private credentials and the test build on exit. The local screenshot in `test-results/workspace.png` can include the operating system username. Keep it private.

## Test multiple terminal tabs

Use the same workspace fixture and environment variables, including file support for the narrow toolbar test. Set `DN7_TEST_IDLE=1` to keep the first real SSH session idle for one minute and check that the browser answers Relay probes without reconnecting or consuming payload credit. Run `npm run e2e:tabs` and repeat with `DN7_BROWSER=firefox` and NSS configured as below. The [test](tools/verify-tabs.mjs) verifies cumulative acknowledgments while one session produces 1 MiB in the background, UTF-8 and touch controls in the foreground, keyboard-sized viewports, canceled reconnects, independent grants and revocation. It keeps counters in memory and discards payloads.

## Test an explicit paste

Use the [workspace fixture](tools/workspace-fixture.mjs) and the same environment variables as above. Run `npm run e2e:snippets`, then repeat with `DN7_BROWSER=firefox` and NSS configured as below. The [test](tools/verify-snippets.mjs) opens a restricted PTY and checks cancellation, exact bytes, separate keyboard execution and revocation during confirmation. Only synthetic text is used.

## Test SFTP over OpenSSH

Use the same local build paths as the workspace check. The [Relay fixture](https://github.com/Digital-Network-7/DN7-Relay/tree/main/tools/lab) must support `--files` and the local OpenSSH installation must provide `sftp-server`. The runner starts an isolated account, file root and two Relay roles. Run the engines one at a time with the fixed loopback ports available.

```sh
export DN7_LIVE_SERVER=../DN7-Server/target/debug/dn7-server
export DN7_RELAY_BIN_DIR=../DN7-Relay/target/debug
npm run e2e:files-live
DN7_BROWSER=firefox npm run e2e:files-live
```

Chromium pins the temporary public keys in the test process. Firefox uses Mozilla NSS `certutil` from the PATH or `DN7_NSS_CERTUTIL`. The [runner](tools/workspace-fixture.mjs) imports only fixture roots into a new temporary Firefox profile and removes the profile on exit. Neither engine changes system trust.

The [live suite](tools/verify-files.mjs) opens SSH and SFTP together, verifies UTF-8 names, compares uploaded and downloaded bytes, checks empty files and rejects a stale tab's attempt to overwrite a file. It pauses a PUT before redemption to verify cancellation and checks that SSH tab closure preserves file access. Headless runs exercise the browser download manager with the desktop picker disabled. The separate browser suite uses the origin-private file system to verify streaming writes and discard interrupted downloads. Local screenshots under `test-results/files-*.png` mask the test login and host account.

### Check metered traffic

Use the same isolated environment as the file test, plus a Relay fixture with `--files --metered`, its `lab-meter` binary and a Server build with `--metering-dir`. Run `npm run e2e:usage` and repeat with `DN7_BROWSER=firefox`.

The [metering test](tools/verify-usage.mjs) starts with an empty month. It counts binary PTY payloads, uploads a file, downloads it and compares every byte. It reads the account page after the PTY exits and again after the transfer. Both snapshots must match the observed traffic, confirmed high-speed bytes and released reservations. The six- and twelve-month histories must match those totals and leave every earlier month blank. The tiny allowance and overage speed in this fixture are test values only.

### Check SSH host key decisions

Use the metered test environment with the [Server review option](https://github.com/Digital-Network-7/DN7-Server/blob/3b55d1f90dde8b152de7ce9f72a14bb639e17f2aaee6f65b863a606f87c8793e/docs/host-keys.md) and a Relay test fixture supporting `--host-keys`. Run `npm run e2e:host-keys` and repeat with `DN7_BROWSER=firefox`. The [production build exercise](tools/verify-host-keys.mjs) compares the displayed fingerprint against the disposable OpenSSH host, confirms the decision, reloads the page and checks that no ticket was requested. It then opens a real PTY, withdraws trust while connected, confirms closure and requires a new decision for a byte-checked SFTP download. A second page pauses a reconnect. Revoking and reapproving the same key on the first page must still stop that retry before a ticket is requested.

### Check browser login retirement

Use the same metered environment with a [Server that supports account security](https://github.com/Digital-Network-7/DN7-Server/blob/e2791c1b9a1e8fd2f68ed12df8229bc9de69944c349572c73193708057488dbf/docs/api.md#browser-logins-and-password-changes). Run `npm run e2e:logins` and repeat with `DN7_BROWSER=firefox`. The [live test](tools/verify-logins.mjs) signs in with two independent browser profiles, opens a PTY in each and verifies that individual and bulk revocation leave the initiating terminal usable. Changing the password ends both sessions. The owner signs in with the new password, opens the original device and downloads a known file over SFTP.

### Continuous integration

A separate Linux job [builds pinned public revisions](scripts/ci-stack.sh) of Server and Relay, checks their Core locks and builds with frozen Cargo dependencies. The [browser checks](scripts/ci-browser.sh) build the preview bundle and run the live account, workspace, multi-tab, snippet, file, traffic accounting, host key and login management suites against short-lived loopback services. Firefox uses an isolated NSS profile. No browser credentials, screenshots, terminal output or trace archives are published. Reproduce failures locally with the same two revisions and the commands above.

## Test Agent replacement and revocation

Follow the [Agent build instructions](https://github.com/Digital-Network-7/DN7-Agent/tree/main/tools/local) for `dn7-agent-local` and the `provision` example. Use a Unix host, Python 3.9 or newer, a Server build with `--agent-dir`, and free loopback ports 5173, 18444, and 18700. Run the following after building the WebApp.

```sh
DN7_LIVE_SERVER=../DN7-Server/target/debug/dn7-server \
DN7_AGENT_BIN_DIR=../DN7-Agent/target/debug npm run e2e:agent
```

The suite starts two temporary foreground installations and a private database. It transfers each short code through a private pipe, verifies the full ID and name in the browser, confirms replacement and checks retirement after each revocation. Use `DN7_BROWSER=firefox` to repeat the flow with Firefox. The default suite leaves host metrics off and verifies the owner cannot enable history without local sampling. On an isolated Linux test runner, set `DN7_TEST_AGENT_METRICS=1` to explicitly enable the second installation’s real metrics. The browser confirms consent, waits for a recorded heartbeat, opens the week view, then stops recording. This mode suppresses screenshots. The browser tests cover synthetic telemetry from [Core Agent V1](tests/agent-v1.json), including missing and malformed values.

For the standby check, add `DN7_ROUTE_RELAY=../DN7-Relay/target/debug/dn7-relay` to the same command. Use local builds with `--routes` support on Agent and its provisioner, `--routes-dir` on Server and `--local-routes` on Relay. Keep ports 17446, 18446 and 19092 free. The suite verifies the first Agent can be online before Relay starts, confirms standby on the replacement, checks a separate account sees no routes and verifies revocation on a mobile viewport.

Set `DN7_TEST_NETWORKS=1` alongside the standby option and reserve loopback port 18448 to check the dedicated network receiver. The same suite tests delayed receipts, withdrawal and manual recovery when the browser loses a reply after the Server commits.

## Related projects

[DN7 Mini App](https://github.com/Digital-Network-7/DN7-MiniApp) · [DN7 Server](https://github.com/Digital-Network-7/DN7-Server) · [DN7 Relay](https://github.com/Digital-Network-7/DN7-Relay)

[All DN7 projects](https://github.com/Digital-Network-7) · [Questions and suggestions](https://github.com/Digital-Network-7/DN7-WebApp/issues)
