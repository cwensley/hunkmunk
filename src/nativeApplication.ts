import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const hideScript = `
ObjC.import('AppKit');
function run(args) {
  const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(args[0]));
  if (app.isNil() || !app.hide) throw new Error('Could not hide the VS Code application.');
}
`;

export async function hideApplication(pid = process.env.VSCODE_PID) {
  if (process.platform !== 'darwin') return;
  if (!pid || !/^\d+$/.test(pid) || !Number.isSafeInteger(Number(pid)) || Number(pid) <= 0) {
    throw new Error('Could not identify the VS Code application.');
  }
  // AppKit targets the main app, including all its floating windows. It does not
  // need Accessibility/Automation access or depend on the app's display name.
  await execute('/usr/bin/osascript', ['-l', 'JavaScript', '-e', hideScript, pid], { timeout: 5000 });
}
