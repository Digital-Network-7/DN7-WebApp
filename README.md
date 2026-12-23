<p align="center">
  <a href="https://github.com/Digital-Network-7"><img src="https://raw.githubusercontent.com/Digital-Network-7/.github/main/profile/assets/DN7.svg" alt="DN7" width="72" height="72"></a>
</p>
<h1 align="center">DN7 Web App</h1>
<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
</p>

Manage Linux hosts from a browser. This first working slice connects to [DN7 Server](https://github.com/Digital-Network-7/DN7-Server) for account registration, sign-in, sign-out, and a persistent inventory. The desktop and narrow layouts follow the [C2 workbench](https://github.com/Digital-Network-7/DN7-Design/tree/main/designs/DN7-WebApp/02-agent-workspace). Switch between Simplified Chinese and English on the sign-in screen or in the navigation rail.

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

Identity profiles contain metadata only. Never paste a real SSH password or private key into a field. Interactive SSH, SFTP, Agent pairing, and telemetry require additional integrations.

## Session and data handling

The app uses a same-origin HTTP-only session cookie and keeps the CSRF token in memory. Local storage holds only the language preference. A sign-out notifies other open tabs without transmitting credentials. Lists use cursor pagination. Updates and deletes carry the current version in `If-Match`. On conflict, the editor preserves the draft until the user explicitly refreshes or dismisses it. Failed writes are never automatically retried.

The production bundle in `dist/` expects same-origin `/api/v1/` routes over HTTPS. Development and preview servers are local tools. They do not replace a production gateway or enforce server-side permissions.

## Verification

```sh
npm run check
npm test
npm run build
npx playwright install chromium
npm run e2e
```

Unit tests exercise the API boundary and input handling. The browser suite uses test-only HTTP fixtures for errors, mobile layouts, and keyboard navigation. For the live suite, build DN7 Server first and leave both local ports free.

```sh
DN7_LIVE_SERVER=/path/to/dn7-server npm run e2e:live
```

The live suite starts a disposable local server in a new private directory. It creates test accounts, checks accessibility, edits inventory, races two browser tabs, verifies sign-out, and removes the test database on process exit. Set `DN7_BROWSER=chrome` to use an installed Google Chrome in an isolated browser context. The standard CI job runs the self-contained tests.

## Related projects

[DN7 Mini App](https://github.com/Digital-Network-7/DN7-MiniApp) · [DN7 Server](https://github.com/Digital-Network-7/DN7-Server) · [DN7 Relay](https://github.com/Digital-Network-7/DN7-Relay)

[All DN7 projects](https://github.com/Digital-Network-7) · [Questions and suggestions](https://github.com/Digital-Network-7/DN7-WebApp/issues)
