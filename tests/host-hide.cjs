// Run in a separate macOS Extension Development Host with --extensionTestsPath.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const vscode = require('vscode');
const execute = promisify(execFile);

exports.run = async () => {
  if (process.platform !== 'darwin') return;
  const pid = process.env.VSCODE_PID;
  assert.match(pid ?? '', /^\d+$/);
  const app = `ObjC.import('AppKit'); const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(pid)});`;
  const native = script => execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', app + script], { timeout: 5000 });
  await vscode.commands.executeCommand('hunkmunk.openRepository');
  try {
    await vscode.commands.executeCommand('hunkmunk.hideApplication');
    const { stdout } = await native('app.isHidden;');
    assert.equal(stdout.trim(), 'true', 'Hide hides the VS Code application');
  } finally {
    await native('app.unhide;');
  }
};
