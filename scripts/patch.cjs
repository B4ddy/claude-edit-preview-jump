#!/usr/bin/env node
/*
 * Patches the Claude Code VS Code extension's chat edit previews:
 *   - previews show at full height (no 200px cut-off)
 *   - clicking a preview opens the file in the editor at the change: cursor at the
 *     end of what changed, changed lines green until you type, tab pinned. Alt+click keeps the old modal.
 *
 *   node patch.cjs           patch every installed version, report
 *   node patch.cjs --hook    same, quiet; for a SessionStart hook
 *   node patch.cjs --restore put the original files back
 *
 * Extension updates ship fresh files; the SessionStart hook re-patches them.
 * Patches match by shape, not by minified names, and a file is only written
 * when every patch for it applied and the result parses.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MARK = '/*cc-patch:5*/';
// VS Code and its forks each keep extensions in their own folder.
const EXT_ROOTS = ['.vscode', '.vscode-insiders', '.vscode-oss', '.cursor', '.windsurf', '.vscode-server', '.vscode-server-insiders'].map(
  (d) => path.join(os.homedir(), d, 'extensions'),
);
const HOOK = process.argv.includes('--hook');
const RESTORE = process.argv.includes('--restore');

// Runs inside the extension host. Kept as source text and appended to extension.js.
const FLASH_SRC = `
globalThis.__ccFlash = function (ed, loc) {
  try {
    const vs = require('vscode');
    const doc = ed.document;
    const text = doc.getText();
    const crlf = text.includes('\\r\\n');
    let needle = crlf ? loc.searchText.replace(/\\r?\\n/g, '\\r\\n') : loc.searchText;
    let at = needle ? text.indexOf(needle) : -1;
    const exact = at !== -1;
    if (at === -1) {
      // Edited again since: fall back to its longest line that still exists.
      const lines = String(loc.searchText || '').split(/\\r?\\n/).map((l) => l.trim()).filter((l) => l.length > 3);
      lines.sort((a, b) => b.length - a.length);
      for (const l of lines) {
        const j = text.indexOf(l);
        if (j !== -1) { at = j; needle = l; break; }
      }
    }
    if (at === -1) return false;
    // The edit's new text carries unchanged context; narrow to what differs from the old text.
    let from = 0, to = needle.length;
    if (exact && typeof loc.original === 'string') {
      const old = crlf ? loc.original.replace(/\\r?\\n/g, '\\r\\n') : loc.original;
      while (from < to && from < old.length && needle[from] === old[from]) from++;
      let o = old.length;
      while (to > from && o > from && needle[to - 1] === old[o - 1]) { to--; o--; }
      while (to > from && /\\s/.test(needle[to - 1])) to--;
      while (from < to && /\\s/.test(needle[from])) from++;
    }
    const start = doc.positionAt(at + from);
    const end = doc.positionAt(at + to);
    const lastLine = end.character === 0 && end.line > start.line ? end.line - 1 : end.line;
    const range = new vs.Range(start.line, 0, lastLine, doc.lineAt(lastLine).text.length);
    const caret = range.end;
    ed.selection = new vs.Selection(caret, caret);
    const visible = ed.visibleRanges[0];
    const tall = visible && lastLine - start.line > visible.end.line - visible.start.line - 4;
    ed.revealRange(range, tall ? vs.TextEditorRevealType.AtTop : vs.TextEditorRevealType.InCenter);
    const deco = vs.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: new vs.ThemeColor('diffEditor.insertedLineBackground'),
      overviewRulerColor: new vs.ThemeColor('editorOverviewRuler.addedForeground'),
      overviewRulerLane: vs.OverviewRulerLane.Full,
    });
    ed.setDecorations(deco, [range]);
    // Highlight stays until you type in the file.
    const sub = vs.workspace.onDidChangeTextDocument((e) => {
      if (e.document === doc && e.contentChanges.length) { sub.dispose(); deco.dispose(); }
    });
    vs.commands.executeCommand('workbench.action.keepEditor');
    return true;
  } catch (_) {
    return false;
  }
};
`;

const PATCHES = {
  'webview/index.js': [
    ['full-height previews', /([\w$]+)=Math\.min\(200,([\w$]+)\+20\)/, '$1=Math.min(1e5,$2+20)'],
    [
      'expose the file opener',
      /(\b[\w$]*[oO]pener)=\{open:\(([\w$]+),([\w$]+)\)=>\{let ([\w$]+)=this\.comms\.connection\.value;/,
      '$1=globalThis.__ccOpener={open:($2,$3)=>{let $4=this.comms.connection.value;',
    ],
    [
      'click opens the editor',
      // Newer builds pass extra props after filePath (e.g. isOpenCall); keep them for the modal.
      /let ([\w$]+)=\(\)=>\{([\w$]+)\(\{original:([\w$]+),modified:([\w$]+),filePath:([\w$]+)((?:,[\w$]+:[\w$]+)*)\}\)\}/,
      'let $1=()=>{let O=globalThis.__ccOpener,V=globalThis.event;if(O&&$5&&!(V&&V.altKey)){O.open($5,{searchText:$4,original:$3,flash:!0});return}$2({original:$3,modified:$4,filePath:$5$6})}',
    ],
    ['button label', /"Click to expand"/g, '"Open in editor · Alt+click: preview"'],
  ],
  'extension.js': [
    [
      'flash hook in openFile',
      /showTextDocument\(([\w$]+),([\w$]+)\)\.then\(\(([\w$]+)\)=>\{if\(([\w$]+)\?\.searchText\)\{/,
      'showTextDocument($1,$2).then(($3)=>{if($4?.flash&&globalThis.__ccFlash?.($3,$4))return;if($4?.searchText){',
    ],
  ],
};

function installs() {
  return EXT_ROOTS.flatMap((root) => {
    try {
      return fs
        .readdirSync(root)
        .filter((n) => n.startsWith('anthropic.claude-code-'))
        .map((n) => path.join(root, n));
    } catch (_) {
      return [];
    }
  });
}

function parses(src) {
  const tmp = path.join(os.tmpdir(), `cc-patch-check-${process.pid}.js`);
  fs.writeFileSync(tmp, src);
  const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8' });
  fs.rmSync(tmp, { force: true });
  return r.status === 0;
}

function patchFile(file, patches) {
  const orig = file + '.orig';
  const current = fs.readFileSync(file, 'utf8');
  if (current.includes(MARK)) return { state: 'already' };
  // Start from the pristine copy so older patch versions get replaced, not stacked.
  if (!fs.existsSync(orig)) fs.writeFileSync(orig, current);
  let src = fs.readFileSync(orig, 'utf8');
  const failed = [];
  for (const [name, re, to] of patches) {
    const hits = src.match(re);
    if (!hits || (!re.global && src.split(re).length !== 2 + countGroups(re))) {
      failed.push(name);
      continue;
    }
    src = src.replace(re, to);
  }
  if (failed.length) return { state: 'failed', failed };
  if (file.endsWith('extension.js')) src += '\n' + FLASH_SRC;
  src += '\n' + MARK + '\n';
  if (!parses(src)) return { state: 'failed', failed: ['syntax check'] };
  fs.writeFileSync(file + '.tmp', src);
  fs.renameSync(file + '.tmp', file);
  return { state: 'patched' };
}

// String#split with a regex also returns capture groups; account for them when checking uniqueness.
function countGroups(re) {
  return new RegExp(re.source + '|').exec('').length - 1;
}

function restore(dir) {
  for (const rel of Object.keys(PATCHES)) {
    const file = path.join(dir, rel);
    if (fs.existsSync(file + '.orig')) fs.copyFileSync(file + '.orig', file);
  }
}

function main() {
  const dirs = installs();
  if (RESTORE) {
    dirs.forEach(restore);
    console.log(`Restored ${dirs.length} install(s). Reload the window.`);
    return;
  }
  const report = [];
  let changed = false;
  for (const dir of dirs) {
    const v = path.basename(dir).replace('anthropic.claude-code-', '');
    const results = Object.entries(PATCHES).map(([rel, p]) => [rel, patchFile(path.join(dir, rel), p)]);
    if (results.some(([, r]) => r.state === 'failed')) {
      // Never leave one half patched: the webview patch alone would break the click.
      restore(dir);
      const why = results.filter(([, r]) => r.failed).map(([rel, r]) => `${rel}: ${r.failed.join(', ')}`);
      report.push(`Claude extension ${v}: preview patch no longer fits (${why.join('; ')}). Left it unpatched.`);
      changed = true;
    } else if (results.some(([, r]) => r.state === 'patched')) {
      report.push(`Claude extension ${v} patched (full-height previews, click opens the editor). Reload the window to use it.`);
      changed = true;
    } else if (!HOOK) {
      report.push(`Claude extension ${v}: already patched.`);
    }
  }
  if (!dirs.length && !HOOK) report.push(`No Claude extension found in ${EXT_ROOTS.join(', ')}.`);
  if (HOOK) {
    if (changed) process.stdout.write(JSON.stringify({ systemMessage: report.join('\n') }));
  } else {
    console.log(report.join('\n'));
  }
}

try {
  main();
} catch (err) {
  if (!HOOK) throw err;
}
process.exitCode = 0;
