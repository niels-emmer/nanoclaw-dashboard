# Security Policy

## Reporting a Vulnerability

We take the security of Nanoclaw Dashboard seriously. If you discover a
security vulnerability, please **do not** open a public GitHub issue.

Instead, report it privately by emailing the maintainers or opening a
[GitHub Security Advisory][gh-advisory] on this repository.

Please include:
- A brief description of the issue
- Steps to reproduce or a proof of concept
- Affected versions (if known)
- Any suggested mitigations

You should receive a response within **48 hours**. If you don't, please
follow up to ensure we received your original message.

We ask that you give us a reasonable window to investigate and release a fix
before public disclosure.

[gh-advisory]: https://github.com/niels-emmer/nanoclaw-dashboard/security/advisories

## Supported Versions

| Version | Supported |
|---------|-----------|
| latest  | yes       |

## Known Security Controls

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the system design and
[THIRD_PARTY.md](./THIRD_PARTY.md) for dependency provenance.

The dashboard is **read-only** and intended for **trusted LAN / VPN**
deployments only. There is no authentication: anyone who can reach the port
can read agent telemetry, recent messages, logs and config markdown. Origin
validation restricts browser access to loopback/private-LAN origins (or the
explicit `NANOCLAW_ALLOWED_ORIGINS` allowlist) and rejects public hostnames
even when `Origin` equals `Host`.

There are **no write endpoints** (GET + WebSocket only) and no secrets in the
frontend bundle. Backup/restore is a host-side CLI (`docs/BACKUP.md`) and is
not exposed over HTTP; the Compose stack mounts nanoclaw read-only and has no
writable volumes. The current threat model is
`docs/threat-models/2026-12-31.md`.

## Governance

This repository follows strict governance principles. Key requirements:

- Threat model every new network surface or data store
- Pin dependencies and commit lockfiles
- Generate SBOMs before releases
- Keep documentation up to date with every change
