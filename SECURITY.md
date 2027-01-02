# Security Policy

## Supported Versions

| Version | Supported |
| --- | --- |
| Latest `0.2.x` release on the pinned Blood toolchain (`workspace.blood`) | ✓ |

## Reporting a Vulnerability

Use [GitHub's Private Vulnerability Reporting](https://github.com/tonymcgarry/bloodtest/security/advisories/new) rather than a public issue. Include:
- `bloodtest` version
- Blood version
- OS and architecture
- Reproduction steps (with secrets redacted)

## Operational Security Boundaries

- **Chromium sandbox:** use `--no-sandbox` or `BLOODTEST_NO_SANDBOX=1` only against trusted targets in restricted containers.
- **Secret redaction limits:** `BLOODTEST_SECRETS` masks listed strings of at least 4 characters and standard password, token, and card fields. It does not detect arbitrary unlabelled text or secrets rendered in canvas or images.
- **Visual provider privacy:** `BLOODTEST_VISION` sends masked requirement text and masked PNG screenshots to the configured CLI or API.
- **Local fixtures and suites:** local fixture servers and test suites execute unsandboxed local code.
