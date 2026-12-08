// Loaded by VS Code's --extensionTestsPath in an Extension Development Host.
const assert = require('node:assert/strict');
const vscode = require('vscode');

exports.run = async () => {
  const extension = vscode.extensions.getExtension('hunkmunk-local.hunkmunk');
  assert.ok(extension, 'Hunkmunk was discovered by the extension host');
  assert.equal(vscode.workspace.workspaceFolders?.[0]?.name, '.hunkmunk-demo');
  await vscode.commands.executeCommand('hunkmunk.openRepository');
  assert.ok(extension.isActive, 'Opening Hunkmunk activated the extension');
  for (let attempt = 0; attempt < 50; attempt++) {
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs);
    if (tabs.some(tab => tab.input instanceof vscode.TabInputWebview && /hunkmunk/i.test(tab.input.viewType))) {
      console.log('Hunkmunk smoke test passed: sample workspace, activation, command and editor tab.');
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail('The Hunkmunk webview did not open');
};
