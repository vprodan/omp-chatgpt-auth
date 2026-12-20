# ChatGPT Direct for Oh My Pi

Sign in with ChatGPT from [Oh My Pi](https://github.com/can1357/oh-my-pi) and use models available to your ChatGPT plan. The plugin uses OpenAI’s [Sign in with ChatGPT for open-source apps](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) and the public Responses API. OMP manages the OAuth credentials. No separate OpenAI API key is required.

This is an independent plugin. It adds `openai-chatgpt` alongside OMP’s built-in Codex providers. Each OMP profile supports one ChatGPT account.

## Install from GitHub

With [Oh My Pi](https://github.com/can1357/oh-my-pi) installed, run this command in your terminal. OMP downloads the plugin directly from GitHub and installs it for your user account. No manual clone or build is needed.

```sh
omp plugin install github:vprodan/omp-chatgpt-auth
```

The plugin requires Bun 1.4.4 or newer, OMP 19.8.6 or a compatible 19.x release, and a ChatGPT account eligible to share plan usage.

## Sign in

Restart OMP on the same machine as your browser. Inside OMP, run

```text
/login openai-chatgpt
```

You can also select **OpenAI (ChatGPT Direct · OAuth)** in the top-level `/login` menu. Leave OMP running while you approve access in the browser. The callback expires after five minutes.

Open `/model` and search for `openai-chatgpt`. If your account lists GPT-6.2 Sol, for example, select it with `/model openai-chatgpt/gpt-6.2-sol`. Requests use your ChatGPT plan allowance.

## Manage access

| Command | Behavior |
| --- | --- |
| `/chatgpt-status` | Shows the local account, registration IDs, access-token expiry and scopes granted at sign-in. It does not check live access. |
| `/chatgpt-manage` | Opens this registration in ChatGPT settings. ChatGPT may show the full list if the connection was removed. |
| `/chatgpt-reauthorize` | Requests fresh consent for the saved registration and refreshes the model list after approval. |
| `/logout openai-chatgpt` | Signs out in OMP. The running plugin also requests revocation of the renewable session. Wait for its confirmation or warning. |

[Session revocation](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions) leaves the registered client in place for future sign-ins. To review or remove plan access, use `/chatgpt-manage`. The plugin does not automate ChatGPT’s private management API.

## Storage and privacy

OMP stores the OAuth tokens in its native credential database, normally `~/.omp/agent/agent.db`, and handles refresh and token rotation. **Encryption depends on OMP’s settings and the availability of its OS vault.** Credentials can be stored in plaintext on systems without a usable vault. Protect your OMP profile and its backups. See [SECURITY.md](SECURITY.md).

The plugin stores the host ID, issued client ID and a hash of the account identifier in `omp-chatgpt-auth.json` in the same profile directory. This file contains no tokens. Keeping it after logout lets OMP reuse the registration. Use a separate OMP profile for a different account.

## Troubleshooting

- **Interrupted sign-in** — Retry `/login openai-chatgpt` in the same profile. The plugin saves the client ID after the first valid callback. If the callback never arrived, check ChatGPT settings for a leftover entry.
- **Missing plan permissions** — Use `/chatgpt-reauthorize` and review the consent prompt. If the session expired or was revoked, sign in again.
- **No models listed** — Check `/chatgpt-status`, then run `omp models refresh` in your shell. The plugin lists [models exposed to your account](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference). For models without published limits or OMP metadata it estimates 128,000 context tokens and 16,384 output tokens. Unknown prices display as zero.
- **Unconfirmed revocation** — Open ChatGPT settings to review access. OMP can sign out locally even when the network is unavailable.
- **Upgrading from the Keychain prototype** — If still signed in, log out with the old version before upgrading. Restart OMP and sign in again. This version never reads or deletes the old plugin’s Keychain items. Without the previous registration metadata, a new sign-in can create another connection.

## Development

From a local checkout, run

```sh
bun install --frozen-lockfile
bun run check
bun test
omp plugin link .
```

Restart OMP to load changes. Tests use temporary OMP databases, local HTTP callbacks, simulated browser actions and mocked OpenAI responses. They do not require a ChatGPT account.

## License

[MIT](LICENSE)
