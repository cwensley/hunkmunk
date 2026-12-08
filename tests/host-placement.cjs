// Run via --extensionTestsPath in an isolated VS Code Extension Development Host.
const assert = require('node:assert/strict');
const vscode = require('vscode');

const groups = vscode.window.tabGroups;
const command = (id, ...args) => vscode.commands.executeCommand(id, ...args);
const tab = () => groups.all.flatMap(group => group.tabs).find(item =>
  item.input instanceof vscode.TabInputWebview && item.label === 'Hunkmunk');

async function waitFor(label, condition) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(label + ': ' + JSON.stringify(groups.all.map(g => [g.viewColumn, g.tabs.map(t => t.label)])));
}

exports.run = async () => {
  const document = await vscode.workspace.openTextDocument({ language: 'plaintext' });
  await vscode.window.showTextDocument(document, { preview: false });
  await command('vscode.setEditorLayout', { orientation: 1, groups: [{ size: 0.35 }, { size: 0.65 }] });
  await command('workbench.action.focusSecondEditorGroup');
  await command('hunkmunk.openRepository');
  await waitFor('Open in second group', () => tab()?.isActive && tab().group.viewColumn === 2);
  await new Promise(resolve => setTimeout(resolve, 350));
  const previous = await command('vscode.getEditorLayout');
  await groups.close(tab());
  await waitFor('Split closed', () => !tab() && groups.all.length === 1);
  await command('hunkmunk.openRepository');
  await waitFor('Restore second group', () => tab()?.group.viewColumn === 2);
  const reopened = await command('vscode.getEditorLayout');
  assert.equal(reopened.orientation, previous.orientation);
  assert.ok(Math.abs(reopened.groups[0].size - previous.groups[0].size) < 0.02);

  await command('workbench.action.moveEditorToNewWindow');
  await waitFor('Manual move to floating window', async () =>
    tab()?.isActive && tab().group.viewColumn > 1 && (await command('vscode.getEditorLayout')).groups.length === 1);
  await new Promise(resolve => setTimeout(resolve, 350));
  await groups.close(tab());
  await waitFor('Floating window closed', () => !tab() && groups.all.length === 1);
  await command('hunkmunk.openRepository');
  await waitFor('Reopen floating', async () =>
    tab()?.isActive && tab().group.viewColumn > 1 && (await command('vscode.getEditorLayout')).groups.length === 1);
  // Keep an editor in the floating window while Hunkmunk is closed.
  const floatingColumn = tab().group.viewColumn;
  const other = await vscode.workspace.openTextDocument({ language: 'plaintext' });
  await vscode.window.showTextDocument(other, { viewColumn: floatingColumn, preview: false });
  await groups.close(tab());
  await waitFor('Floating group survives', () => !tab() && groups.all.length === 2);
  await command('workbench.action.switchToMainWindow');
  await command('workbench.action.focusFirstEditorGroup');
  await command('hunkmunk.openRepository');
  await waitFor('Reuse floating group', () => tab()?.group.tabs.some(t => t.input.uri?.toString() === other.uri.toString()) && groups.all.length === 2);
  await command('hunkmunk.resetWindowPreference');
  await waitFor('Return to main group', () => tab()?.group.viewColumn === 1);
  await groups.close(tab());
  await waitFor('Tab closed', () => !tab());
  const otherGroup = groups.all.find(g => g.tabs.some(t => t.input.uri?.toString() === other.uri.toString()));
  await groups.close(otherGroup);
  await waitFor('Only main group remains', () => groups.all.length === 1);
  await command('workbench.action.splitEditorRight');
  await waitFor('Second group active', () => groups.activeTabGroup.viewColumn === 2);
  await command('hunkmunk.openRepository');
  await waitFor('Reset follows active group', () => tab()?.group.viewColumn === 2);
  console.log('Hunkmunk placement passed: split size and orientation, floating reopen, active-group reset.');
};
