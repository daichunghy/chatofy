# Runtime use and lifecycle

## Use a secret in a command

On runtimes that run AgentKit's core PreToolUse hooks, a `${secret:NAME}`
reference is replaced with the stored value just before the tool runs, and
only in three fields: a shell command, a PowerShell command, and a web-fetch
URL. Anywhere else (file contents, prompts, commit messages) it stays literal
text. Confirm the current runtime supports it before relying on it (AgentKit's
runtime support matrix tracks this); Pi, for example, does not resolve
references.

```text
curl -H "Authorization: Bearer ${secret:STRIPE_API_KEY}" https://api.stripe.com/v1/balance
```

What blocks the call instead of running it:

- the ref does not exist, or its name is not `[A-Za-z0-9][A-Za-z0-9_.-]*`;
- in a shell field, the value contains whitespace, quotes, or shell
  metacharacters (PowerShell refuses a few more), because substituting it would
  change the command. Store such a value as a file and point the tool at it, or
  have the program read it from the vault-backed environment instead;
- no grant covers this agent, project, and purpose (`resolve` exits 8). The
  request waits for the user: tell them to run `ak secrets approve` in their own
  terminal (never through an agent shell or Claude Code's `!` prefix),
  choosing once, a TTL, persist, or deny. Then retry the same call. Once covers
  one run only; for a job with several runs, request every scope first, in
  the same form (ordinary or exec) the job will use, and ask for a TTL, as in
  the SKILL.md section on multi-step jobs. With sync on, the request also goes
  to the user's other devices; the user may answer there with
  `ak secrets approvals approve <id> [--ttl DURATION]` or
  `ak secrets approvals deny <id>`. The first answer wins, and a retry picks up
  a remote allow (exit 0) or deny (exit 6).

An agent cannot grant or approve: `ak secrets grant`, `ak secrets approve` and
`ak secrets approvals approve` exit 6 when a coding agent sits above the process. Do not retry them or
look for another route.

### When the program ignores the vault value

`ak secrets run` only sets environment variables. A program that keeps its own
credential store (a CLI login, an `auth.json`, a keychain entry) may prefer
that store, so a stale stored key wins and the vault value is never read.
Nothing in the vault output says so. Suspect this when the program reports a
provider auth error (expired key, unknown user) while the ref's metadata shows
a recent rotation.

- Check whether the program has a stored credential for that provider, using
  the program's own credential listing, before rotating the vault ref.
- Point the program at the variable when its config supports it. OpenCode 1.x
  reads `{env:VAR}` in a project `opencode.json` under
  `provider.<id>.options.apiKey`.
- Otherwise the user refreshes the program's own login in their terminal
  (OpenCode 2.x: `opencode auth login`; its 2.4.1 store also ignored
  `{env:VAR}` in config). Do not delete or rewrite the user's stored
  credentials yourself.

Never write a reference into text that a hook would resolve by accident, such
as a heredoc that builds documentation. Author that text with the file-editing
tools.

## Grants and trust (user-run)

| Command | Purpose |
|---|---|
| `ak secrets grants --json` | List current allows and blocks. |
| `ak secrets grant <REF> --agent <adapter\|sha256:<hex>> [--ttl 30d \| --persist \| --block] [--allow-host <host>]` | Pre-authorize or block an agent; `--agent claude` resolves to the `ak secrets trust claude` pin. Simpler still: let the agent's `ak secrets run` file a request and answer it with `ak secrets approve`. |
| `ak secrets grant <REF> --agent sha256:<hex> --repo` (or `ak secrets approve --repo`) | Opt-in repository-wide grant: covers the same AK project in every git worktree of the repository, including unreviewed branches; an `--allow-host` list on either slot binds both, and an `--exec` program inside one worktree does not carry. Suggest it only when the user keeps approving the same request per worktree. |
| `ak secrets revoke <REF> --agent <adapter\|sha256:<hex>>` | Remove one grant; a name resolves to the current pin, so revoke a grant from before a re-pin by its old fingerprint. |
| `ak secrets revoke <REF> --agent sha256:<hex> --repo` | Remove a repository-wide grant (a plain revoke names only this worktree). |
| `ak secrets revoke --agent sha256:<hex> --all` | Panic button: revoke every grant that agent holds. |
| `ak secrets trust <adapter> [--refresh \| --add] [--path <binary>]` or `ak secrets trust <adapter> --remove <path>` | Show every trusted binary, re-pin after an upgrade (`--refresh` replaces all), trust one more install such as a desktop app's bundled copy (`--add` keeps the others), or stop trusting one of several (`--remove` takes the exact listed path, never the last binary, never with `--path`; its grants stay until `ak secrets revoke --agent sha256:<hex> --all`). Without `--path`, `--refresh` and `--add` pin the binary `PATH` resolves first. Each binary has its own fingerprint and needs its own grant; with more than one fingerprint, `--agent <adapter>` is refused and the grant takes `--agent sha256:<hex>`. On an exit-6 pin refusal, hand the user the exact command, the last `remediation` step (it names the refused caller with `--path`; swap `--refresh` for `--add` when other trusted installs should stay), and say to run it only if they recognize that binary. `--refresh`, `--add` and `--remove` are interactive-only: the user runs them in their own terminal. |

## Rotate

```bash
printf '%s' "$new_value" | ak secrets rotate <REF> --value=- --no-interactive
ak secrets sync now --json
```

Run the pipe from a script, as in [store-and-sync.md](store-and-sync.md).
`rotate` requires the ref to exist and keeps its profile. Rotate at the
provider first, store the new value, sync, then revoke the old credential at the
provider; report each step's outcome, never the value.

After a suspected leak: `ak secrets revoke --agent sha256:<hex> --all` (user),
rotate at the provider, `ak secrets rotate`, then `ak secrets audit --secret <REF>`
to see who used it.

## Delete

`ak secrets delete <REF>` permanently removes the value and its metadata on
this device; with sync enabled, the next `sync now` carries the deletion to the
other devices. Confirm with the user first; it is irreversible.

## Audit

```bash
ak secrets audit --secret <REF> --json
ak secrets audit --decision deny --since 24h --json
```

## Export and backup

```bash
ak secrets export --json                             # metadata inventory, no values
ak secrets export --include-values --out backup.age  # values, age-encrypted, mode 0600
```

`--include-values` requires an `--out` ending in `.age` and prompts; it is a
user-run backup. A file-backend vault can be made recoverable with
`ak secrets recovery init --label <label>` and extra keys via
`ak secrets recovery add`; `ak secrets recovery list` shows labels and
fingerprints, never keys.
