# edit-preview-jump

A Claude Code plugin for the **Claude Code VS Code extension**. When Claude edits a file, the chat shows a small preview of the change. Out of the box, clicking it opens a modal diff, and long previews are cut off at 200px.

With this plugin:

- **Click a preview to jump to the change.** The file opens in the editor with the cursor at the end of what changed. The changed lines stay highlighted green until you type, and the tab is pinned.
- **Alt+click** still opens the original modal diff.
- **Previews show at full height**, with no cut-off.

It works in VS Code, VS Code Insiders, VSCodium, Cursor, Windsurf and VS Code Remote.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install edit-preview-jump --marketplace B4ddy/claude-edit-preview-jump
```

Answer `y` to add the marketplace, then pick a scope (user scope makes it work in every project).

From a shell:

```
claude plugin install edit-preview-jump --marketplace B4ddy/claude-edit-preview-jump
```

Then start a new Claude Code session and run **Developer: Reload Window** in VS Code.

**Requires** [Node.js](https://nodejs.org) on your `PATH`.

## How it works

There is no API for this, so the plugin patches the installed extension's files (`extension.js` and `webview/index.js`). A `SessionStart` hook runs `scripts/patch.cjs` at the start of every session:

- An extension update ships fresh files, and the next session patches them again. After that you need one window reload.
- The patches match the code by its shape, not by minified names. Each file is written only when every patch for it applied and the result passes a syntax check.
- If a new extension version no longer fits, the plugin leaves it **unpatched**, so the extension keeps working as shipped. It tells you this once at session start.
- The originals are kept next to the patched files as `*.orig`.

This is an unofficial tweak. It isn't made or supported by Anthropic.

## Uninstall

1. Run `/edit-preview-jump:restore` to put the original extension files back.
2. Run `/plugin uninstall edit-preview-jump`.
3. Reload the VS Code window.

If you uninstall without step 1, the patch stays only until the extension's next update.

## License

MIT
