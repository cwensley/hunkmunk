# Hunkmunk

![Hunkmunk mascot, a chipmunk holding an acorn with a Git branch graph](docs/assets/hunkmunk.svg)

Hunkmunk opens Git history and working changes in a VS Code editor. Select a commit to see its changed files, then select a file to read the diff. Open **Local Changes** to stage edits and commit them. The sidebar lists local branches and groups remote branches by remote. Fetch, pull, and push are available in the repository toolbar. The centered header status shows the active Git operation. Click **Operation log** to open live Git output and the history of operations from this VS Code session.

## Install on another machine

On the build machine, use Node.js 22 or later and run `npm ci` in the project folder. In VS Code, choose **Terminal → Run Task… → Hunkmunk: Package VSIX**. The task downloads the packaging tool on first use, builds Hunkmunk, and writes `hunkmunk-<version>.vsix` in the project root. From a terminal, run `npm run package:vsix` for the same result.

Copy the VSIX to the other machine. In VS Code 1.95 or later, run **Extensions: Install from VSIX…** from the Command Palette and select the file. Open a trusted Git repository and run **Hunkmunk: Open Repository**. The destination machine needs Git 2.28 or later.

## Try the extension with F5

Install Git 2.28 or later and Node.js 20.19 or later. Open this project folder in VS Code 1.95 or later and run `npm ci` in its terminal.

1. In **Run and Debug**, select **Hunkmunk: Try sample repository** and press **F5**.
2. VS Code builds the extension, prepares the sample, and opens a second window. In that window, open the Command Palette and run **Hunkmunk: Open Repository**. The extension uses Git in trusted workspaces.
3. Select **Merge the field checklist** in the graph. Its file tree shows the checklist introduced relative to the first parent. Select the checklist to see its diff. In both History and Local Changes, folders start expanded and can be collapsed.
4. Open **Local Changes**. Select `guide.md` under **Staged** to see the GPS edit, then select it under **Unstaged** to see the weather edit. Double-click the unstaged entry to stage the file and inspect its staged diff. Double-clicking a staged entry unstages the file.
5. Stage the deleted file and the untracked file, or use **Stage all**. Enter `Finish the field notes` in **Commit message**, optionally add a description, and choose **Commit staged changes**. Look for the new commit on `main` in History.

Focus a changed-file list or the commit’s **File Tree** and press **⌘A** on macOS or **Ctrl+A** on Windows and Linux to select every file in that pane, including files in collapsed folders. Use **⌘C** or **Ctrl+C** to copy their paths. In **Local Changes**, right-click a selected file to stage, unstage, or discard the selection as appropriate.

Drag the horizontal divider between **Unstaged changes** and **Staged changes** to resize the lists, or focus it and use the up and down arrow keys. Each list scrolls independently. Hunkmunk restores the divider position when you reopen it in the same workspace.

To amend the current commit, open **Local Changes** and check **Amend last commit**. **Staged changes** shows the full diff the replacement commit would introduce, including changes from the original commit and any additional staged edits. Select a file to review its diff, or unstage it to leave its changes in the working tree. Edit the prefilled message as needed, then choose **Amend commit**. Unchecking the option returns you to your regular commit draft.

In **Unstaged changes**, right-click a file or folder and choose **Discard changes…**. Use **Cmd-click** (Ctrl-click on Windows/Linux) to select several items, or **Shift-click** for a range. With the selection focused, press **Cmd+Shift+D** (Ctrl+Shift+D on Windows/Linux) to discard it. Both actions ask for confirmation. Tracked files return to their staged versions and selected new files are deleted.

Discarding a submodule restores its checkout to the commit staged in its parent and discards unstaged edits and untracked, non-ignored files inside it. A commit switch detaches the submodule’s HEAD. Staged edits inside the submodule are preserved and can keep it listed as modified. If a commit switch would overwrite staged changes, open the submodule to resolve them first.

After switching to a branch that no longer tracks a submodule, its checkout may appear in **Unstaged changes** as an untracked directory. Choose **Discard changes…** to move the entire leftover checkout to Trash, including ignored files and local edits. Hunkmunk verifies that the checkout belongs to the parent repository and preserves its saved Git metadata.

## Try the branch and remote actions

The sample tracks a local bare repository named `origin`. You can complete this walkthrough offline.

1. On `main`, choose **Push** to send your new commit to `origin/main`. Select the commit in History to see both branch labels on it.
2. Expand **Remotes**, right-click **origin** and choose **Fetch origin**. This updates the remote branch list with the latest tip of `origin/feature/checklist`.
3. Expand **Local branches → feature**, right-click **checklist** and choose **Check out feature/checklist**. The toolbar shows the current branch and its upstream. Choose **Pull** to fast-forward to **Add map symbols to the field checklist**. Inspect the new `map key.md` file in that commit.
4. Expand **Remotes → origin → survey**, right-click **river** and choose **Create survey/river tracking origin/survey/river**. A local `survey/river` branch now tracks the remote branch. To return, right-click **main** under **Local branches** and check it out.

Right-click **Remotes** and choose **Fetch All Remotes** to run `git fetch --all`. With multiple remotes, the same action appears in the **Fetch** dropdown.

**Worktrees** appears at the top of the branches tree. Each entry shows its folder and checked-out branch or detached commit. Double-click an entry, or focus it and press Enter, to open that folder in a new VS Code window.

Right-click the **Worktrees** heading and choose **Create Worktree…**. Pick an available local branch or create a new branch from the current commit. Accept the suggested sibling folder or enter the path to a new or empty folder, then press Enter to create the worktree.

Right-click a linked worktree and choose **Delete Worktree…** to review its path and confirm removal. Git deletes the folder, including ignored files, and keeps its local branch. For a missing folder, the action removes its registration. The main, current, and locked worktrees are protected, and Git checks for uncommitted changes before removal.

Scroll down in the commit graph to load older commits automatically. Click a local or remote branch to select its tip in the graph. For an older tip, Hunkmunk loads the surrounding commits. **Back to latest** returns to the newest history.

Choose **Find commit…** above the graph to search across branches by full or partial SHA, author name or email, or text in the commit subject or body. Select a result to reveal it in the graph and inspect its changed files. Choose **Search for more matches…** to continue past the first 50 results.

Click a branch or commit, then **⌘-click** (macOS) or **Ctrl-click** (Windows/Linux) a second branch or commit to compare them in **Changes**. The first selection is the base and the second is the target. The tree lists files that differ between their snapshots, and selecting a file shows its patch in that direction. Click a single revision to return to its own changes.

The tabs at the bottom of History follow the selected commit. **Changes** shows its changed files and diffs. **Commit** shows the full message, SHA, author and committer with dates, and parent commits you can select in the graph. **File Tree** lets you browse all files at that revision, including unchanged files. Expand a folder and select a file to preview its committed contents.

The graph defaults to **Date order**, using commit dates while keeping children above their parents. Choose **Topological order** in the graph header to keep parallel lines of development grouped together. Hunkmunk remembers the order for the workspace.

Local and remote branches appear beside their commit in the graph. When a local branch and its remote upstream share a tip, hover over the cloud on the local label to see the upstream’s full name. When their tips differ, each branch appears at its own commit.

Double-click a local branch to check it out. Double-click a branch under **Remotes** to switch to its local tracking branch, or create and check out a same-named tracking branch if it has none. If several local branches track it, choose one from the menu.

To reset the checked-out branch, right-click a commit, local branch, or remote-tracking branch and choose **Reset … to …**. **Soft** moves the branch pointer and keeps the index and working files. **Mixed** also resets the index to the target, leaving working files available as local changes. **Hard** replaces the index and tracked working files with the target. It can remove untracked files in the way and requires a separate confirmation. You can also select the current tip to unstage changes with Mixed or discard tracked changes with Hard.

Right-click a local branch, remote-tracking branch, or commit and choose **Merge … into …** to merge it into the checked-out branch. Git fast-forwards when possible and creates a merge commit when the histories diverge. If Git stops on conflicts, **Local Changes** shows both versions of each file. **Keep current** takes the checked-out branch’s version. **Accept incoming** takes the version being merged. You can also edit and stage your own resolution. Choose **Complete merge** once all conflicts are resolved, or **Abort merge** to cancel.

Right-click a local branch, remote-tracking branch, or commit and choose **Rebase … onto …** to replay the checked-out branch on that target. Confirm the branch names before starting.

If Git stops on a conflict, Hunkmunk opens **Local Changes**. Select a file under **Conflicts** to compare its two versions. **Keep current** takes the version on the new base, including commits already replayed. **Accept incoming** takes the version from the commit being replayed. Each choice resolves and stages the whole file, including a deletion when that side deleted it. To combine edits, choose **Open file in editor**, edit and save it, then choose **Stage edited file as resolved**. Once all conflicts are resolved, choose **Continue rebase**. **Skip commit** drops the current commit and **Abort rebase** restores the original branch tip. Reopening Hunkmunk picks up a paused rebase in that worktree.

To carry local edits across a Hunkmunk branch switch or pull, enable **Hunkmunk: Auto Stash** (`hunkmunk.autoStash`) in VS Code Settings. It defaults to off. Hunkmunk temporarily stashes staged edits, unstaged edits, and untracked files in the active repository, then reapplies them with their staging state. Each submodule has its own working tree and stash. For merges and rebases, this setting enables Git’s native autostash for tracked edits.

If the switch or pull fails, Hunkmunk still attempts to restore your edits. If reapplying conflicts, the error identifies the saved stash and whether the Git action completed. Check **Local Changes** for conflicts and inspect the saved edits with `git stash show -u -p <stash-hash>`.

In **Local branches**, **↑3 ↓2** means the branch is three commits ahead of its upstream and two behind. Hover over the counts to see which upstream Git compared. Only nonzero counts appear. For remote upstreams, fetch to update the comparison.

The checked-out branch appears first under **Local branches** with its full name and a **HEAD** label. Right-click a branch and choose **Pin branch** to keep it near the top when you switch branches. Hunkmunk remembers pins for each repository in the workspace. Choose **Unpin branch** to remove a pin.

Right-click **Local branches** and use the **Sort branches** choices to set alphabetical, reverse alphabetical, recently used, or latest commit order. **Recently used** follows this worktree’s Git checkout history, including switches made from the terminal. Remote branches inherit the most recent checkout of a local branch that tracks them. **Latest commit** uses the commit date at each branch tip. Folders and remotes follow their highest-ranked branch. The sort preference is saved for the workspace.

Choose **New branch…** from the same menu to create a local branch at the current commit. Double-click the new branch when you want to check it out.

**Select merged branches** selects merged local branches under the current tree filter, including branches inside collapsed folders, when they have no upstream or their upstream is gone. It skips branches checked out in any worktree, each fetched remote’s default branch, the configured `init.defaultBranch`, and the conventional names `main` and `master`. Cmd-click (Ctrl-click on Windows/Linux) to add or remove individual branches.

With multiple branches selected, right-click any selected branch or **Local branches**. Each action shows how many branches it applies to. **Fast-forward to upstream** advances branches that are behind their locally recorded upstream and free in every worktree. Fetch first to include the latest remote commits. **Push to upstream** pushes branches that are ahead of their configured remote branch. **Delete local branches** lists the branches for confirmation and flags any that need force deletion. **Copy selected branch names** copies one name per line.

To fast-forward one eligible local branch, right-click it and choose **Fast-forward to** followed by its upstream name. Your current checkout stays in place.

Expand **Stashes** to see Git’s stash list, newest first. Each stash appears on a side branch that joins the commit it was saved from. Click a stash to jump to its graph row and open **Changes**. Select a changed file to see its diff, including any untracked files saved in the stash. The **Commit** and **File Tree** tabs work for stashes too. To create a stash, click **+** beside **Stashes** or **New stash…** in the **Local Changes** toolbar. Enter an optional name and press **Enter** to save staged, unstaged, and untracked files in this worktree.

Right-click a stash to **Apply** it and keep the entry, or **Pop** it to remove the entry after its changes have been restored. Both actions restore the saved staging state. A conflict keeps the stash available. **Rename stash…** moves the renamed entry to the top of Git’s list. **Delete stash…** asks for confirmation before dropping it. Linked worktrees share the list and apply entries to their own working files.

Type in **Filter tree…** to search worktrees, branches, remotes, stashes, and submodule paths. Find a stash by its message, hash, or reference such as `stash@{1}`. Matching folders expand while you search. Press **Esc** in the field to clear it and restore your previous layout. For broad searches, choose **Show more matches** to see additional results.

The same menu offers **Rename branch…** and **Delete branch…**. Renaming keeps the branch’s upstream and pin. For a merged branch, confirm **Delete Branch**. For an unmerged branch, the confirmation names the merge target and warns that commits unique to the branch may be lost. Choose **Force Delete Branch** to proceed.

Hover over a local branch in the tree or graph to see whether its tip is included in the remote’s default branch (for example, `origin/main`). Hunkmunk reads the local `<remote>/HEAD` reference and uses fetched history. For branches without a remote upstream, it checks `origin` or the sole configured remote. If the default is unknown, the checkout and upstream checks still apply. A separate **⚠** means its configured upstream reference is missing locally. Fetch with pruning to reconcile remote-tracking references with the server.

| Symbol | Local branch status |
| --- | --- |
| ✓ | Merged into the fetched remote default branch, or merged into the checkout and eligible for Git’s safe delete. The confirmation explains when Git still requires force deletion. |
| ↥ | Its upstream contains its tip, but the current checkout does not. Git permits deleting the local branch. |
| ⑂ | Has commits missing from the upstream, or from the current checkout when there is no available upstream. Deletion requires **Force Delete Branch** confirmation. |
| ● / ◆ | Checked out here or in another worktree. Switch away there before deleting. |
| ? | Merge status is pending or unavailable. |

You can open a focused item's context menu with **Shift+F10**. A local branch’s menu lets you push or publish that branch while keeping your current checkout. Pull applies to the checked-out branch and requires a fast-forward. Commit rows and file rows also have context menus for copying a hash or path and inspecting changes.

The sample lives in the ignored `.hunkmunk-demo/` folder. Its bare remote lives inside its own Git directory. Later launches keep your edits there. If an older sample still has the original branches and no configured remotes, the setup adds the remote and tracking information while preserving staged and unstaged edits. To regenerate the original sample, move the folder aside and run `npm run demo`.

To try your own repository, use **File → Open Folder…** in the Extension Development Host, open your repository, and run **Hunkmunk: Open Repository**. Stage and commit actions apply to the selected repository. Fetch, pull, and push use its configured remotes.

Repositories with submodules show a **Submodules** section below **Remotes** in the history tree. Expand folders to browse submodules by path. Hunkmunk remembers which folders are open for each repository. Double-click an initialized submodule to open its history and local changes in a separate Hunkmunk tab. In **Staged changes** or **Unstaged changes**, right-click a submodule and choose **Open Submodule** to open or focus the same tab. Uninitialized submodules appear dimmed.

## Window and editor group

Move the Hunkmunk tab to a split editor group or drag it into a floating window. **Hunkmunk: Open Repository** remembers that placement for the workspace. Submodule tabs remember their own placement. When a two-group split collapses after you close the tab, reopening Hunkmunk restores the split direction and proportions.

To keep a floating window’s exact size and screen position, leave it open when quitting VS Code, or keep another tab in it while Hunkmunk is closed. If you close the floating window itself, Hunkmunk opens a new floating window and VS Code chooses its bounds.

Right-click the Hunkmunk tab and choose **Use Active Editor Group by Default** to clear its saved placement and return to the main window’s active editor group. You can also run that command from the Command Palette.

## Development

| Command | Purpose |
| --- | --- |
| `npm run build` | Type-check and bundle the extension host, webview, stylesheet, and source maps under `dist/`. |
| `npm run watch` | Rebuild bundles as source files change. Reload the Development Host window to activate rebuilt code. |
| `npm test` | Run the test suite, including Git operations in temporary repositories. |
| `npm run demo` | Prepare or reuse the disposable sample repository. |

The **Hunkmunk: Build** and **Hunkmunk: Watch** tasks are also available from **Tasks: Run Task**. A second launch configuration, **Hunkmunk: Try current workspace**, opens the extension project itself.

Use **Hunkmunk: Run activation smoke test** in Run and Debug to open the sample in a test host, activate the command, and check that the Hunkmunk editor appears.
