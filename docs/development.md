# Development and demo

[Back to README](../README.md)

## Build an installable VSIX

Use **Node.js 22+** for packaging (**20.19+** for development).

```sh
npm ci
npm run package:vsix
```

This builds the extension and writes `hunkmunk-<version>.vsix` in the project root. The packaging tool downloads on first use. The equivalent VS Code task is **Terminal → Run Task… → Hunkmunk: Package VSIX**.

Packaging uses `EXTENSION.md` for the extension details shown in VS Code; `README.md` is the repository’s developer overview. The `--readme-path EXTENSION.md` option keeps those audiences separate without modifying either file during the build.

Copy the VSIX to the destination machine and run **Extensions: Install from VSIX…**. Users need VS Code 1.95+, Git 2.28+, and a trusted repository; Node.js is needed only on the build machine.

## Sample repository

Install Git 2.28 or later and Node.js 20.19 or later. Open this project folder in VS Code 1.95 or later and run `npm ci` in its terminal.

1. In **Run and Debug**, select **Hunkmunk: Try sample repository** and press **F5**.
2. VS Code builds the extension, prepares the sample, and opens a second window. In that window, open the Command Palette and run **Hunkmunk: Open Repository**. The extension uses Git in trusted workspaces.
3. Select **Merge the field checklist** in the graph. Its file tree shows the checklist introduced relative to the first parent. Select the checklist to see its diff. In both History and Local Changes, folders start expanded and can be collapsed.
4. Open **Local Changes**. Select `guide.md` under **Staged** to see the GPS edit, then select it under **Unstaged** to see the weather edit. Double-click the unstaged entry to stage the file and inspect its staged diff. Double-clicking a staged entry unstages the file.
5. Stage the deleted file and the untracked file, or use **Stage all**. Enter `Finish the field notes` in **Commit message**, optionally add a description, and choose **Commit staged changes**. Look for the new commit on `main` in History.

### Branch and remote walkthrough

The sample tracks a local bare repository named `origin`. You can complete this walkthrough offline.

1. On `main`, choose **Push** to send your new commit to `origin/main`. Select the commit in History to see both branch labels on it.
2. Expand **Remotes**, right-click **origin** and choose **Fetch origin**. This updates the remote branch list with the latest tip of `origin/feature/checklist`.
3. Expand **Local branches → feature**, right-click **checklist** and choose **Check out feature/checklist**. The toolbar shows the current branch and its upstream. Choose **Pull** to fast-forward to **Add map symbols to the field checklist**. Inspect the new `map key.md` file in that commit.
4. Expand **Remotes → origin → survey**, right-click **river** and choose **Create survey/river tracking origin/survey/river**. A local `survey/river` branch now tracks the remote branch. To return, right-click **main** under **Local branches** and check it out.

To exercise history navigation, focus the branch tree and use arrow keys, Home/End, and type-to-find. Shift-select a range of branches, collapse its folder or filter to one result, and check the hidden-selection count. Clear the filter with Esc; the selection remains. Use a branch’s **Compare with current branch** or **Compare with upstream**, then try **Swap sides** and **Clear comparison**. Select branches and choose **Selected branches** in the graph scope control; browsing another tree item keeps that captured scope unless revealing its commit requires switching to All history. Use Shift+Arrow and Page Up/Down in the graph to check selection and focus across rendered-row boundaries.

### Merge-conflict walkthrough

Run `npm run demo:merge-conflicts`, then select **Hunkmunk: Try merge-conflict walkthrough** in Run and Debug and press **F5**. This opens the latest development build against `.hunkmunk-merge-demo`, separate from the normal sample. Run **Hunkmunk: Open Repository** in that window.

The repository starts on `feature/merge-demo`, with PR setup paused inside `modules/widget`. The saved PR plan is an offline fixture; all remotes are local bare repositories inside this sample's `.git` directory.

1. In the parent’s **PR setup paused** banner, choose **Open submodule**.
2. Resolve `widget.txt` by choosing either side, or editing it and staging the result. Click **Complete merge** in the submodule.
3. Return to the parent tab and choose **Continue PR setup**, then **Switch and Merge**. Review the message and optional description in the bottom commit form, then click **Commit submodules and continue**. Hunkmunk commits that reference and starts merging `origin/main`.
4. Inspect the other submodules while the parent’s `integration.txt` conflict is open. `modules/clean-update` updates without a conflict, `modules/restore-checkout` restores a missing checkout and updates it, `modules/new-module` is added, and `modules/removed-module` is removed. These appear as real **Staged** modified/added/deleted changes, along with `.gitmodules`. The updated and added submodules should have no extra unstaged modified or missing entries.
   Select each staged submodule to inspect its commit subjects and changed files. Select `support.txt` for the actual file diff, and try **Open comparison in submodule** on an initialized module. The removed module’s comparison uses its retained Git metadata.
5. Resolve the two conflicts in `integration.txt` using the three-pane editor. Try **Use left** for one conflict and **Use right** or both sides for the other; use the arrows or **Alt+Up/Down** to navigate. Choose **Save and stage resolution**, then **Complete merge**. The staged merge changes disappear. Git retains the removed submodule’s files as an untracked directory; inspect them, then use **Discard** on that directory if you want to move it to Trash. Its saved Git metadata is retained.
   The widget and parent merge commits each include a **Conflicts resolved** list in their commit descriptions. The parent list contains `integration.txt`; the clean submodule changes are excluded.
6. Optionally push `feature/merge-demo` and accept **Yes — push submodules first**. These pushes update only the sample’s local remotes.

Re-running the setup preserves your experiment. To explicitly replace the generated walkthrough and start at the first conflict again, run:

```sh
npm run demo:merge-conflicts -- --reset
```

Or, in the Hunkmunk project window, choose **Terminal → Run Task… → Hunkmunk: Reset merge walkthrough**. Refresh Hunkmunk in the demo window afterward.

The reset checks the sample marker and refuses to replace an unrelated directory. The regular `.hunkmunk-demo` sample is unaffected.

### Sample lifecycle and your own repository

The sample lives in the ignored `.hunkmunk-demo/` folder. Its bare remote lives inside its own Git directory. Later launches keep your edits there. If an older sample still has the original branches and no configured remotes, the setup adds the remote and tracking information while preserving staged and unstaged edits. To regenerate the original sample, run **Hunkmunk: Reset demo** from **Terminal → Run Task…**, or `npm run demo:reset`. **Hunkmunk: Reset all demos** resets both samples. Reset tasks replace recognized generated repositories and discard their demo edits and experiment history.

To try your own repository, use **File → Open Folder…** in the Extension Development Host, open your repository, and run **Hunkmunk: Open Repository**. Stage and commit actions apply to the selected repository. Fetch, pull, and push use its configured remotes.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Type-check and bundle the extension host, webview, stylesheet, and source maps under `dist/`. |
| `npm run watch` | Rebuild bundles as source files change. Reload the Development Host window to activate rebuilt code. |
| `npm test` | Run the test suite, including Git operations in temporary repositories. |
| `npm run demo` | Prepare or reuse the disposable sample repository. |
| `npm run demo:reset` | Recreate the regular sample from its initial exercise. |
| `npm run demo:merge-conflicts` | Prepare or reuse the offline submodule-to-parent merge walkthrough. Add `-- --reset` to restart it. |
| `npm run demo:merge-conflicts:reset` | Recreate the merge walkthrough at the first submodule conflict. |

The **Hunkmunk: Build** and **Hunkmunk: Watch** tasks are also available from **Tasks: Run Task**. A second launch configuration, **Hunkmunk: Try current workspace**, opens the extension project itself.

Use **Hunkmunk: Run activation smoke test** in Run and Debug to open the sample in a test host, activate the command, and check that the Hunkmunk editor appears.

On macOS, **Hunkmunk: Test macOS Hide shortcut** verifies that the Hide command hides the test app and restores it afterward. The ⌘H workaround is scoped to Hunkmunk in local macOS workspaces; it uses the main VS Code process ID to hide all its windows.

## Icon source

The editable artwork is `assets/hunkmunk.svg`. After changing it, regenerate the PNG used by the README and VSIX (requires `rsvg-convert`):

```sh
rsvg-convert -w 256 -h 256 docs/assets/hunkmunk.svg -o docs/assets/hunkmunk.png
```
