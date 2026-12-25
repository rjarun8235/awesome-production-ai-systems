# Security

## Report a vulnerability

Use the [private report form](https://github.com/rjarun8235/awesome-production-ai-systems/security/advisories/new). Please do not open a public issue for something that can be exploited. Say what an attacker can do, and include the steps or a script that shows it.

This project has one maintainer, so there is no guaranteed response time. Only the latest version on `main` is supported.

## What counts

| Report privately | Open a normal issue |
|---|---|
| A way past the guardrails or the approval step in a blueprint | A guide that recommends something unsafe |
| Leaked credentials, or a secret in the git history | A dependency alert with no way to reach it from this code |
| Script injection in the explorer site | A prompt that makes a mock model say something odd |
| A workflow that lets a pull request run with write access | |

## Before you use a blueprint

The blueprints teach a design. They are small on purpose, so they are not a finished product. Read the blueprint's README, including what it leaves out, and the failure modes in the matching guide before you put one in front of users.
