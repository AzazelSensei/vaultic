# Security Policy

vaultic is a credentials vault for AI coding agents. Its job is to keep secret values
out of the agent's context, so security reports are taken seriously.

vaultic is maintained by one person. The maintainer and security contact is
**Abdullah Gökmen ([@AzazelSensei](https://github.com/AzazelSensei))**.

## Supported versions

vaultic has no tagged releases yet. Only the latest state of the `main` branch is supported.

| Version                 | Supported |
|-------------------------|-----------|
| `main` (0.1.x)          | Yes       |
| Older commits and forks | No        |

Fixes land on `main`. Once release tags exist, this table will list the supported versions.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub Private Vulnerability Reporting:

**https://github.com/AzazelSensei/vaultic/security/advisories/new**

Do not open a public issue, pull request, or discussion for a security problem.

A useful report includes:

- the affected component and the commit you tested (for example `packages/broker` at `abc1234`);
- steps to reproduce, as small as possible;
- the impact: what an attacker or a misbehaving agent can do;
- a suggested fix, if you have one.

Never put a real secret value in a report. Use an obviously fake value such as
`sk-test-...` in examples, logs, and screenshots.

## What to expect

This is a single-maintainer project, so responses are best effort. The targets are:

- acknowledgement within **7 days**;
- an initial assessment within **14 days**;
- progress updates while a fix is in work.

There is no guaranteed fix timeline, no bug bounty, and no promise that a CVE will be issued.

## Disclosure

vaultic follows coordinated disclosure:

- The maintainer works with you on the fix and the timing of the announcement.
- When a fix is on `main`, a GitHub Security Advisory is published.
- You are credited in the advisory if you want to be.
- Where it fits, a CVE is requested through GitHub.
- The default disclosure window is **90 days** from the report. It can be extended
  if both sides agree, for example when a fix needs more time.

## Scope

In scope is the code in this repository:

- `packages/broker` (the `vaultic-broker` MCP server)
- `packages/cli` (the `vaultic` CLI)
- `packages/shared` (`@vaultic/shared`)
- `hooks/` (the PreToolUse and SessionStart hooks)
- `skill/vaultic`
- `install.sh`
- `helpers/touchid`
- the example configurations under `deploy/`

A report is most useful when it breaks one of the layers described in the
[Security model](README.md#security-model). Examples:

- the agent or its transcript receives a secret value from the broker (reference model);
- a value is revealed without the required Touch ID or Telegram approval;
- a reveal or secret access is not written to the audit log, or the log can be bypassed;
- the broker returns a value, or falls back silently, while the vault is unreachable
  (fail-closed behaviour);
- a machine identity reaches secrets outside its project scope;
- the fingerprint check misses a case it is documented to catch.

## Out of scope

The [Threat model — honest limits](README.md#threat-model--honest-limits) section documents
known limits. They are not vulnerabilities on their own. The list below summarizes them;
the README is authoritative:

- the fingerprint check is token-based, so a value split across lines or tokens can pass it;
- an unquoted, pattern-less secret that was never fingerprinted can pass both the
  fingerprint and regex layers;
- redaction in `vault_run` is literal-only and misses re-encoded values;
- `vault_run` puts real values in the child process environment, and a child can leak them;
- a grandchild that calls `setsid()` or re-parents to PID 1 escapes the timeout kill, and
  SIGKILL gives the child no chance to scrub secrets from memory;
- the fingerprint store has a multi-process write race;
- agent-vault on the same host as the agent gives no protection, and agent-vault
  keeps serving a cached snapshot (fail-open) when Infisical is down;
- the agent-vault proxy auth token travels in plaintext between agent and broker;
- the PreToolUse hook is fail-open on its own errors, by design;
- host coverage differs between Claude Code and Codex.

Please report one of these only if you can show a bypass that goes beyond what is documented.

Also out of scope:

- Issues in third-party components, such as Infisical CE, Infisical agent-vault, or AI hosts
  like Claude Code and Codex. Report those to the respective projects.
- Vulnerabilities in dependencies, unless you can show an exploitable impact on vaultic.

## Good-faith research

When testing, please:

- test only against your own installation and your own secrets;
- not access other people's instances, data, or secrets;
- not degrade or disrupt services you do not own;
- give the maintainer reasonable time to fix the issue before disclosing it.

If you follow these rules and act in good faith, the maintainer will not pursue legal action
against you for your research and will treat your report as a contribution. This statement
covers only the maintainer of this project. It cannot grant permission on behalf of third
parties, such as Infisical or the AI host vendors.
