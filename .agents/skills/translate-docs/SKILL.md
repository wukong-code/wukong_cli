---
name: translate-docs
description: Prepare an explicitly requested translation of Wukong documentation while keeping public repositories English-only.
---

# Translate documentation

English is the publication language of the public CLI and distribution repositories. Chinese documentation lives in a separate private workspace. Do not generate Chinese source, previews, navigation, translated examples or build output inside a public repository.

## Workflow

1. Establish the source, version, audience and destination. For a Chinese file, verify the destination is private and outside the public asset tree. If a private checkout is unavailable, provide a chat draft or ask for the destination.
2. Use the corresponding release notes, CLI help or technical contract. Check the actual implementation before correcting a conflicting statement. Preserve the distinction between stable, preview and proposed behavior.
3. Translate the prose. Preserve commands, code blocks, identifiers, paths, result codes and technical names such as MCP, ACP, OAuth and JSON. Match section order and entry counts for release notes. Use the original publication date.
4. Use readable narrative prose in Chinese and sentence case in English. Keep Chinese text separated from embedded English words and inline code. Match the target's established terminology.
5. Adjust links for the destination. Never link public documentation to private files. Review public examples for private endpoints, credentials, account names and operational data. Use neutral examples such as `example.test` and `YOUR_API_KEY`.
6. Check the diff, links and documentation boundaries in each affected repository. Only approved English material may be copied from a private source into a public repository. A translation request does not itself authorize publication.
