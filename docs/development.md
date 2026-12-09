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

### Sample lifecycle and your own repository

The sample lives in the ignored `.hunkmunk-demo/` folder. Its bare remote lives inside its own Git directory. Later launches keep your edits there. If an older sample still has the original branches and no configured remotes, the setup adds the remote and tracking information while preserving staged and unstaged edits. To regenerate the original sample, move the folder aside and run `npm run demo`.

To try your own repository, use **File → Open Folder…** in the Extension Development Host, open your repository, and run **Hunkmunk: Open Repository**. Stage and commit actions apply to the selected repository. Fetch, pull, and push use its configured remotes.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Type-check and bundle the extension host, webview, stylesheet, and source maps under `dist/`. |
| `npm run watch` | Rebuild bundles as source files change. Reload the Development Host window to activate rebuilt code. |
| `npm test` | Run the test suite, including Git operations in temporary repositories. |
| `npm run demo` | Prepare or reuse the disposable sample repository. |

The **Hunkmunk: Build** and **Hunkmunk: Watch** tasks are also available from **Tasks: Run Task**. A second launch configuration, **Hunkmunk: Try current workspace**, opens the extension project itself.

Use **Hunkmunk: Run activation smoke test** in Run and Debug to open the sample in a test host, activate the command, and check that the Hunkmunk editor appears.

On macOS, **Hunkmunk: Test macOS Hide shortcut** verifies that the Hide command hides the test app and restores it afterward. The ⌘H workaround is scoped to Hunkmunk in local macOS workspaces; it uses the main VS Code process ID to hide all its windows.

## Icon source

The editable artwork is `assets/hunkmunk.svg`. After changing it, regenerate the PNG used by the README and VSIX (requires `rsvg-convert`):

```sh
rsvg-convert -w 256 -h 256 docs/assets/hunkmunk.svg -o docs/assets/hunkmunk.png
```
