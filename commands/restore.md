---
description: Put the Claude Code VS Code extension's original files back (undo edit-preview-jump)
allowed-tools: Bash(node:*)
---

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/patch.cjs" --restore` and report its output. Then tell the user to reload the VS Code window, and that the plugin's SessionStart hook patches the extension again next session unless they uninstall the plugin first with `/plugin uninstall edit-preview-jump`.
