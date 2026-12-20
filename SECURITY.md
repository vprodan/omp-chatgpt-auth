# Security

## Report a vulnerability

Please contact [the maintainer](https://github.com/vprodan) privately. If available, use [GitHub private vulnerability reporting](https://github.com/vprodan/omp-chatgpt-auth/security/advisories/new). Include the plugin, OMP and Bun versions, operating system, impact, and steps using synthetic credentials. Only the latest release is maintained.

Do not post credentials, authorization or callback URLs, account identifiers, raw HTTP captures, or your OMP profile in public issues. Redact email addresses, client IDs and host IDs from screenshots and status output.

## Trust boundaries

- The plugin runs inside OMP. Install only trusted extensions and protect the profile directory, database, and backups. OMP decides whether to encrypt credentials at rest. Check its `auth.encrypt` setting and OS vault availability before using shared or headless systems.
- The browser redirects to a short-lived listener on `127.0.0.1`. Sign-in uses PKCE, random state and nonce values, and verifies the ID token against OpenAI’s keys.
- Model discovery and inference send credentials to the public OpenAI API. Model requests include prompts, attachments and tool output supplied by OMP. The plugin sets `store: false` for Responses API requests.
- OMP can retain disabled credential records after logout. The plugin requests remote revocation when it observes an explicit logout in a running session. Removing the plugin, deleting files, or terminating OMP is not a reliable way to revoke a session.
- If credentials may have leaked, review the connection in ChatGPT security settings and remove access. Contact OpenAI Support if the relevant controls are unavailable.
