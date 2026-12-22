# Usage guide

[Back to README](../README.md) · [Demo and development](development.md)

## History and comparisons

- Select a commit, then a file in **Changes** to inspect its diff. Scroll down to load older commits. Selecting an old branch reveals its tip; scroll up to load newer history without losing your place. **Back to latest** jumps straight to newest history.
- Click the **search icon** above the commit list (or press **⌘F / Ctrl+F** while focused in the graph) to find full/partial SHAs, author names/emails, or subject/body text in the current history scope. The list stays visible and matching commits are marked. Use **↑/↓** in the search bar, **Shift+Enter / Enter**, or **Shift+F3 / F3** to move to the previous/next match. Search continues into older history as needed; **Esc** closes the bar.
- Select a branch, tag, or commit, then **⌘-click** (macOS) or **Ctrl-click** (Windows/Linux) another to compare snapshots. The first selection is the base; the second is the target. Select one revision to return to its own changes.
- Branch, tag, and graph context menus offer **Compare with current branch** and **Compare with…**; local branches with tracking also offer **Compare with upstream**. The chosen base appears on the left of **base → target**. Use **Swap sides** to reverse the diff or **Clear comparison** to inspect the target alone.

The graph’s **History scope** control selects **All history**, **Current branch**, or **Selected branches**. Select local or remote branches in the tree before choosing **Selected branches**; this captures that set, and **Use selected branches** updates it later. Branch scopes include their reachable ancestors and exclude unrelated refs and stashes. Scrolling, finding older tips, and both commit orders respect the scope. Explicitly locating a commit outside it switches to **All history** and displays a short explanation. A deleted scoped ref offers **Show all history** rather than silently changing the scope.

The tree supports **↑/↓**, **Home/End**, and **←/→** to collapse/expand folders and move to parents or children. Type a name to find a visible row. **Enter/Space** selects a revision or activates a worktree/submodule; **Ctrl/⌘+Space** toggles a revision. **Shift-click** and **Shift+↑/↓** extend a range through visible revisions; **Ctrl/⌘+Shift** adds a range to the existing selection. **Ctrl/⌘+A** selects visible revisions, and **Esc** clears selection. Filtering and collapsing folders preserve selections; the selection indicator reports hidden items. Branches sharing the inspected commit have a subtle marker, separate from explicit selection.

In the graph, **↑/↓**, **Home/End**, and **Page Up/Down** move through loaded commits, scrolling and restoring keyboard focus as rows enter the visible window. Arrow navigation at a loaded-page boundary loads the adjacent page when available. **Shift** extends a commit range; **Ctrl/⌘+Arrow** moves focus without changing selection.

| Tab | Contents |
| --- | --- |
| Changes | Changed files with text or image diffs. |
| Commit | Full message, SHA, author/committer and dates; selectable parents. |
| File Tree | All files at the revision, including unchanged files; select one to preview its contents. |

Image diffs support PNG, JPEG, GIF, WebP, BMP, ICO, AVIF, and SVG. Use **Side by side** or **Overlay** with adjustable opacity, and switch between fitting the image and its actual size. Each version is limited to 10 MiB; dimensions and file size appear beneath the image. Added and deleted images show the available version.

The commit graph’s **…** menu contains **Date order**, which uses commit dates while keeping children above parents, and **Topological order**, which groups parallel development. The workspace remembers your choice. **Show tags** toggles tag labels on the graph and remembers the setting for this tab; tags are visible by default.

Right-click a commit in history to open a separate submenu for each local branch, remote branch, and tag at that commit. Local branch menus offer checkout, rename, delete, sync, comparison, integration, and name copying. Remote branch menus offer tracking checkout, fetch, PR creation, comparison, integration, copying, and deletion from the remote. Remote deletion requires confirmation and refuses if the remote branch changed since the last fetch. Tag menus offer detached checkout, comparison, copying, and deleting the local tag. Hidden graph tag labels still have menus. Open submenus with the mouse or **Right Arrow**; **Left Arrow** returns to the parent menu.

Expand **Tags** in the history tree to browse lightweight and annotated tags pointing to commits, grouped by slash-separated names. Tags show newest first using the tagger date for annotated tags and the commit date for lightweight tags; folders sort by their newest tag. The tree filter also searches tags. Right-click **Tags** and choose **New tag…** to create a lightweight local tag at HEAD, or right-click a commit in the graph and choose **New tag…** to tag that commit. Select a tag to reveal its commit, or use its context menu to copy its name or commit hash or choose **Delete local tag…**. Deleting a local tag leaves tags on remotes intact. Tags remain available in the tree when graph tag labels are hidden.

Local and remote labels appear at their commit. A local branch and upstream sharing a tip use one label; hover over its cloud for the full upstream name. Different tips have separate labels. The sidebar’s standalone **HEAD** node appears only when detached.

Right-click **Remotes** and choose **Add remote…**, then enter a name and URL or repository path. Use **Fetch** to load its branches. To remove one, right-click its name and choose **Remove remote…**. Confirmation explains that its local configuration and remote-tracking branches are removed; local branches and the remote repository are kept.

## Push and create a PR

The toolbar’s **Open in** menu lists each remote website, plus **Terminal** to open a VS Code terminal in the repository folder and **Finder** (macOS), **Explorer** (Windows), or **File Manager** (Linux) to reveal that folder. Website entries open the remote repository’s home page using its fetch URL. GitLab, Bitbucket, and Azure Repos remotes show their provider’s name instead. Each remote’s context menu also offers its website.

When GitHub CLI (`gh`) is installed and signed in, **Open in → View PR #… on GitHub** opens the PR associated with the current checkout, including fork branches checked out with `gh pr checkout`. The link updates when you switch branches or refresh. It is omitted when no matching PR is available.

Right-click a local branch and choose **Push and create PR…**, or **Publish to <remote> and create PR…** for a branch without an upstream. After a successful push, Hunkmunk opens the PR form in your browser with the remote branch selected. Finish choosing the target branch and submitting the PR there. These actions are also in the toolbar’s **Push** menu.

Before pushing or publishing, Hunkmunk checks whether the branch references unpublished submodule commits, including nested modules. If any need pushing, **Yes — push submodules first** is selected by default. Press Enter to push them through their own branches and upstreams before the parent, choose **No — push this branch only** to skip them, or press Esc to cancel. A failed submodule push stops the parent push. Submodules without an unambiguous local branch or push destination need to be configured before retrying.

Toolbar, branch, and remote menus use fetched branch state to disable inapplicable actions; hover a disabled action for its reason. **Push** requires unpublished local commits and no upstream commits to integrate. **Pull** stays available for a checked-out branch with a commit and configured upstream, regardless of cached ahead/behind counts or missing tracking refs: it fetches first, then attempts a fast-forward. If the fetched histories diverge, Git reports that a merge or rebase is needed. Explicit **Force push** remains available when needed and still requires its warning confirmation. Publishing requires a local commit and no existing upstream.

Branches checked out with `gh pr checkout` can track a contributor’s repository URL directly. Hunkmunk recognizes this configuration and offers **Push** to the PR’s source branch instead of publishing to another remote. **Pull** also uses that upstream. Without a local tracking ref, Git checks whether a normal push can proceed; ahead/behind counts, force push, and PR creation are unavailable.

PR actions require a supported push destination and commits outside its known default branch. Default branches and fully merged tips do not offer an active PR action. **Push and create PR** also requires a valid normal push. **Create PR** can still be useful when a local checkout is behind: it opens the already-published remote branch, which may have changes ready for review.

**Create PR…** opens the form without pushing for a local branch with an upstream or a remote branch. Links use the remote’s push URL and support GitHub, GitLab (including hosts named `gitlab.*`), Bitbucket Cloud, and Azure Repos. Unsupported remotes report an error before pushing. A remote with multiple push URLs needs a separate remote for the intended PR destination.

## Files, staging, and commits

Folders start expanded in History and Local Changes. Collapse them as needed.

| Action | Shortcut or control |
| --- | --- |
| Select all files in the focused list or File Tree, including collapsed folders | ⌘A / Ctrl+A |
| Copy selected paths | ⌘C / Ctrl+C |
| Move through visible changed-file rows and preview files | ↑ / ↓; Home / End for first / last row. |
| Expand a folder / enter it; collapse a folder / go to its parent | → / ← |
| Extend the changed-file selection | Shift+↑ / Shift+↓ |
| Toggle individual selections / select a range | ⌘-click / Ctrl-click; Shift-click |
| Stage or unstage a file | Double-click it, or use its context menu. |
| Stage, unstage, or discard selected files | Right-click the selection in Local Changes. |
| Discard the focused unstaged selection | ⌘⇧D / Ctrl+Shift+D; confirmation required. |

Drag the divider between **Unstaged changes** and **Staged changes**, or focus it and use ↑/↓, to resize the independently scrolling lists. Its position is saved per workspace.

Enter a **Commit message**, optionally add a description, and choose **Commit staged changes**.

### Submodule comparisons

Selecting a changed submodule shows its commit range, subjects, authors, branch labels, and the number of commits added or removed. Expand **Commits** to browse the range, or select a file under **Files changed between recorded commits** for its normal diff. The endpoints come from the parent’s selected commits or index; browsing history does not switch the submodule checkout. Uncommitted edits inside the submodule appear in a separate list when inspecting its unstaged change. Nested submodules can be inspected in the same way.

**Open comparison in submodule** opens the same endpoints in the submodule’s own History view. Click a commit subject to inspect that commit. Comparisons remain available for removed or deinitialized modules when their saved Git metadata and objects are present. Missing commits offer **Fetch submodule** for an initialized checkout; viewing a comparison does not automatically fetch or initialize it.

For submodule conflicts, the comparison shows **Current**, **Incoming**, their common ancestor, and whether either side already contains the other. Once the child checkout contains both histories, **Resolved in submodule** shows that resulting commit. Use **Use submodule’s current commit** to stage it as the parent’s resolution.

### Amend

Check **Amend last commit** in Local Changes. The staged list shows the replacement commit’s full diff: the original commit plus new staged edits. Review files, unstage any changes you want left in the working tree, edit the prefilled message, and choose **Amend commit**. Unchecking restores your regular commit draft.

### Discard

**Discard changes…** works on unstaged files, folders, and selections. After confirmation, tracked files return to their staged versions; selected new files are deleted.

For a submodule, discard restores its checkout to the commit staged in the parent and removes unstaged edits and untracked, non-ignored files inside it. Switching its commit detaches HEAD. Staged edits are preserved and may keep it marked modified; if they block the switch, open the submodule to resolve them first.

After switching to a branch without a previously tracked submodule, its leftover checkout may appear as an untracked directory. Discard moves the entire checkout to Trash, **including ignored files and local edits**. Hunkmunk checks that it belongs to the parent and preserves its saved Git metadata.

## Branches and remotes

Use **Repository actions (⋯) → Clean repository…** for a complete working-tree cleanup. Choose the repository alone, also clean initialized submodules recursively, or also initialize missing submodules recursively. Review the confirmation before proceeding.

Cleaning resets staged and tracked files to HEAD and permanently deletes untracked and ignored files and directories, including build output, local configuration, and untracked nested repositories. Submodule cleanup also discards their local edits and checks out the commits recorded by their parents with detached HEADs. Initialization may download missing modules or commits. Branches and stashes are kept. Finish or abort any in-progress Git operation first.

- Click a branch to inspect its tip; double-click a local branch to check it out, or open its folder in a new VS Code window if it is already checked out in a worktree. Double-click a remote branch to use its local tracking branch or create a same-named tracking branch. If several locals track it, choose one.
- Right-click a local branch that isn't checked out and choose **Check out and pull from …** to bring it up to date with its upstream and switch to it in one step. If the branch has diverged from its upstream, nothing changes.
- Use the toolbar to fetch, pull, or push. Pull applies to the checkout and requires a fast-forward. A local branch’s context menu can push or publish it without switching your checkout.
- Choose **Force push … (with lease)** in the toolbar’s **Push** menu or a branch’s context menu after rewriting history. Every force push requires a warning confirmation naming the branch and destination. A normal push rejected for non-fast-forward history offers the same confirmation automatically; cancelling leaves the remote unchanged. It updates only that branch’s configured upstream and refuses if the remote tip differs from your last fetched version. Fetch and review remote changes before retrying a rejected force push.
- Right-click a remote to fetch it; **Remotes → Fetch All Remotes** runs `git fetch --all`. With multiple remotes, this also appears in the **Fetch** dropdown.
- **New branch…** creates a branch, and **New branch and check out…** also switches to it. Right-click **Local branches** to start at the current commit, or right-click a commit in the graph, or a local branch, remote branch, or tag in the tree, to start there. Point at **Local branches** and click **+** to create and check out a branch at the current commit in one step.
- The checkout appears first, with its full name and **HEAD** label. **Pin branch / Unpin branch** controls other branches near the top; pins are saved per repository in the workspace.

### Sorting and filtering

**Local branches → Sort branches** offers alphabetical, reverse alphabetical, recently used, and latest commit order. The workspace saves the choice. Recent order follows this worktree’s Git checkout history, including terminal switches; remotes inherit their most recently checked-out tracking branch’s rank. Latest commit uses tip commit dates. Folders and remotes follow their highest-ranked branch.

**Filter tree…** searches worktrees, branches, remotes, stashes, and submodule paths. Stashes match messages, hashes, and references such as `stash@{1}`. Matching folders expand; **Esc** clears the filter and restores the layout. **Show more matches** expands broad results.

### Tracking and branch status

**↑3 ↓2** means three commits ahead of the upstream and two behind. Only nonzero counts appear; hover for the compared upstream. Fetch to refresh remote comparisons.

Hover over a local branch in the tree or graph for its merge status. Hunkmunk checks fetched history against the local `<remote>/HEAD` default branch. Without a remote upstream, it uses `origin` or the sole remote. If that default is unknown, checkout/upstream checks still apply. A separate **⚠** marks a missing configured upstream; fetch with pruning to reconcile remote-tracking references.

| Symbol | Meaning |
| --- | --- |
| ✓ | Merged into the fetched remote default, or into the checkout and eligible for Git’s safe delete. Confirmation explains if force deletion is still needed. |
| ↥ | Upstream contains the tip; the checkout does not. Git permits deleting the local branch. |
| ⑂ | Commits are missing from the upstream, or from the checkout when no upstream is available. Deletion requires force confirmation. |
| ● / ◆ | Checked out here / in another worktree. Switch away there before deletion. |
| ? | Merge status pending or unavailable. |

### Rename, delete, and batch actions

Right-click a local branch in the sidebar or its graph reference menu and choose **Set tracking reference…** or **Change tracking reference…**. Select a fetched remote branch or another local branch to track. The picker also offers **Remove tracking reference** for branches with an upstream, including direct fork URLs created by `gh pr checkout`. Changing or removing tracking clears the branch’s explicit push remote so it cannot keep pointing to the previous fork.

**Rename branch…** preserves the upstream and pin. **Delete branch…** asks for confirmation; an unmerged branch’s prompt names the merge target and warns about losing unique commits. **Force Delete Branch** proceeds despite that warning.

**Select merged branches** selects merged locals under the current filter, including collapsed folders, with no upstream or a missing upstream. It skips branches checked out in any worktree, fetched remote defaults, `init.defaultBranch`, `main`, and `master`. ⌘-click / Ctrl-click adjusts the selection.

Right-click selected branches or **Local branches** for batch actions; each shows its eligible count:

| Action | Effect |
| --- | --- |
| Fast-forward to upstream | Advances behind branches free in every worktree, using locally recorded upstream tips. Fetch first for current remote history. Also available on one eligible branch without switching checkout. |
| Push to upstream | Pushes ahead branches to their configured remote branches. |
| Delete local branches | Lists targets for confirmation and flags force deletions. |
| Copy selected branch names | Copies one name per line. |

## Reset, merge, rebase, and cherry-pick

Right-click a commit, local branch, or remote-tracking branch to target it.

### Reset the checked-out branch

| Mode | Effect |
| --- | --- |
| Soft | Moves the branch pointer; keeps index and working files. |
| Mixed | Also resets the index; keeps working files as local changes. |
| Hard | Replaces index and tracked working files; may remove obstructing untracked files. Requires separate confirmation. |

Resetting to the current tip can unstage changes with Mixed or discard tracked changes with Hard.

### Merge

Right-click a local or remote branch in the tree or graph and choose **Resolve merge conflicts…** to prepare that branch for a PR merge. When GitHub CLI (`gh`) is installed and signed in, Hunkmunk looks up the branch's PR and selects its target branch automatically. Otherwise, choose the branch to merge in. Review the plan, then choose **Switch and Merge**: Hunkmunk fetches the involved remotes, switches to the selected branch (creating a tracking checkout if needed), fast-forwards its upstream, updates clean submodules, and starts the merge. Divergent local/upstream history requires review rather than an automatic reset.

For merge-down PRs with submodule setup instructions, the plan also names each submodule's source and destination branches. Hunkmunk prepares those submodule merges first. If one conflicts, it opens that submodule and pauses the parent setup. Complete the submodule merge, return to the parent, and choose **Continue PR setup**. The pending plan survives reloads. Once the submodule merges are complete, the normal bottom commit form opens with the generated message and an optional multiline description. Edit the fields and choose **Commit submodules and continue**, or leave the message blank to use the generated one. **Cancel setup** stops before the parent commit. Your regular commit draft is kept separate. Hunkmunk commits only the updated submodule references, leaving unrelated staged files out of that commit, and merges the PR's target branch. Setup does not push; use the usual Push action afterward.

**Merge … into …** merges into the checkout: fast-forward when possible, otherwise a merge commit. On conflicts, Local Changes shows both versions. Edit and stage a resolution, or choose a whole-file resolution below. Finish with **Complete merge**, or cancel with **Abort merge**.

Text conflicts open in three aligned panes: **Current (left)**, an editable **Merged result**, and **Incoming (right)**. Scrolling a pane scrolls the others. Each conflict has **Use left** and **Use right** toggles; select both to keep left followed by right, or edit the result directly. Uncontested changes are already combined in all three panes. Use **Previous conflict** / **Next conflict** (or **Alt+Up** / **Alt+Down** while in a pane) to move between conflicts. Once every conflict is resolved, choose **Save and stage resolution**. Edits stay in the view until saved and survive switching files within the window. If the file changes on disk, copy any draft edits you need and choose **Reload file** before saving. Binary, symlink, oversized, and submodule conflicts retain their existing whole-file/editor controls.

Merging synchronizes clean submodules to their recorded commits, including when other files have conflicts. Only changed gitlinks need an update, and intentionally modified or unresolved submodules are left alone. Completing or aborting the merge synchronizes the remaining clean checkouts too. A submodule conflict offers **Open submodule** to perform its branch merge and **Use submodule’s current commit** to stage that merge back in the parent; **Keep current** and **Accept incoming** also update the clean checkout to the chosen commit.

### Rebase

**Rebase … onto …** replays the checkout on the target; confirm the branch names before starting. On conflicts, Local Changes opens automatically. Select a conflict to compare versions, then choose a whole-file resolution or **Open file in editor**, save edits, and **Stage edited file as resolved**.

| Conflict action | Merge | Rebase |
| --- | --- | --- |
| Keep current | Checked-out branch’s version. | New base, including already replayed commits. |
| Accept incoming | Version being merged. | Version from the commit being replayed. |

Whole-file choices stage the resolution, including deletions. After resolving all rebase conflicts, choose **Continue rebase**. **Skip commit** drops the current commit; **Abort rebase** restores the original tip. Reopening Hunkmunk resumes the paused worktree operation.

### Cherry-pick

Right-click a commit, or one of several selected commits, and choose **Cherry-pick … onto …** to apply them to the checked-out branch, oldest first. Choose **Commit** to create a new commit for each, or **No commit** (`--no-commit`) to leave the changes staged for you to commit yourself. Merge commits can't be cherry-picked.

When committing, conflicts pause the cherry-pick like a rebase: resolve them in Local Changes and choose **Continue cherry-pick**, **Skip commit**, or **Abort cherry-pick**. With **No commit**, Hunkmunk stops at the first conflicting commit and leaves its conflicts to resolve, with no operation in progress; a message lists any later commits that weren't applied.

### Auto Stash

Enable **Hunkmunk: Auto Stash** (`hunkmunk.autoStash`, off by default) to carry staged, unstaged, and untracked edits across Hunkmunk branch switches and pulls, restoring staging state afterward. Branch switches and pulls update and initialize submodules recursively at the commits recorded by the new checkout. Submodules that were already modified (including changed commits, staged or unstaged edits, untracked files, or nested changes) keep their checkout and contents, with or without Auto Stash; clean siblings still update. Each submodule has its own working tree and stash. Merges/rebases use Git’s native autostash for tracked edits.

Restoration is attempted even if switching or pulling fails. If restoration conflicts, the error identifies the saved stash and whether the Git action completed. Resolve in Local Changes; inspect saved edits with `git stash show -u -p <stash-hash>`.

## Stashes

- Create with the **+** that appears when you point at **Stashes**, or **New stash…** in Local Changes. Enter an optional name and press Enter to save staged, unstaged, and untracked files in this worktree.
- Entries are newest first, drawn on graph side branches joining their base commits. Click one to inspect Changes, including saved untracked files; Commit and File Tree also work.
- **Apply** keeps the entry; **Pop** removes it after successful restoration. Both restore staging state; conflicts retain the stash.
- **Rename stash…** moves it to the top. **Delete stash…** confirms before dropping it. Linked worktrees share the list and apply entries to their own files.

## Worktrees and submodules

**Worktrees** heads the tree. Entries show their folder and branch/detached commit. Double-click, or focus and press Enter, to open a folder in a new VS Code window.

- **Create Worktree…** on the heading: choose an available local branch or create one from the current commit, then accept the sibling folder or enter a new/empty folder path.
- **Delete Worktree…** on a linked entry: review and confirm its path. Git removes its folder, **including ignored files**, but keeps its branch. Missing folders have their registration removed. Main, current, and locked worktrees are protected; Git checks for uncommitted changes.

**Submodules** appears below Remotes, grouped by path, with folder expansion saved per repository. Double-click an initialized submodule to open a separate Hunkmunk tab. Submodule context menus in the sidebar, changed-file lists, and File Tree offer **Open Submodule** for that tab and **Open in New Window** to open its folder in a new VS Code window. File Tree’s submodule preview also has these buttons. Both open the current local checkout, including when viewing an older commit. Uninitialized or unavailable submodules cannot be opened.

## Window placement and operation output

On macOS, **⌘H** hides VS Code while Hunkmunk has focus in a local workspace.

Drag the tab into a split or floating window; **Hunkmunk: Open Repository** remembers its placement per workspace. Submodules remember their own placement. Reopening restores a collapsed two-group split’s direction and proportions.

To preserve a floating window’s exact bounds, leave it open when quitting VS Code, or keep another tab there while Hunkmunk is closed. Closing the window itself means VS Code chooses the replacement window’s bounds.

Right-click the tab and choose **Use Active Editor Group by Default**, or run that command from the Command Palette, to clear saved placement and use the main window’s active group.

The centered header shows progress while Git is working and stays blank when idle. Errors and warnings appear there; choose **Details** to read full messages or dismiss them. **Operation log** opens live Git output and this VS Code session’s operation history. **Shift+F10** opens a focused item’s context menu; commit and file rows include hash/path copying and inspection actions.

### Diff display options

The diff toolbar offers **−** and **+** to decrease or increase context by three lines, **Show whole file** to include all unchanged lines around changes, **Ignore whitespace** to hide whitespace-only differences, and **Show invisibles** to mark spaces (·), tabs (→), and line endings (↵/␍). Turning off whole-file mode restores your context count. These settings stay selected when switching files and are restored with the tab. Large diffs remain subject to the 512 KiB preview limit and can be expanded with **Show more lines**.
