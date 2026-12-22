# Changelog

## 0.2.0

### New and improved

- Create a branch from any commit, branch, or tag with **New branch…** in its menu, or choose **New branch and check out…** to switch to it straight away.
- Pointing at the **Worktrees**, **Local branches**, **Remotes**, **Tags**, or **Stashes** heading shows a **+** button to create a worktree, branch (checked out), remote, tag, or stash.

## 0.1.9

### New and improved

- Open the working-tree file in VS Code by right-clicking a file in Local Changes, a commit, a comparison, or the commit file tree, or with **Open file** in the diff header. Right-clicking a diff line opens the file at that line.
- Cherry-pick one or more selected commits onto the checked-out branch from the commit menu, either committing each one or leaving the changes staged with `--no-commit`. Paused cherry-picks show **Continue**, **Skip commit**, and **Abort** controls.
- **Check out and pull from …** in a local branch's menu brings a branch that isn't checked out up to date with its upstream and switches to it in one step. A diverged branch is left unchanged.
- Pull now updates and initializes submodules recursively at the commits recorded by the new checkout, the same as switching branches.
- The diff settings (context lines, whole file, ignore whitespace, and invisible characters) now sit in the diff's title row instead of a row of their own.
- Pulls, branch switches, and tag checkouts keep any submodule that has local work (changed commits, staged or unstaged edits, untracked files, or nested changes) as it is, whether or not Auto Stash is enabled. Clean submodules still update.

### Fixes

- Fixed missing tooltips on the diff settings buttons.
- Fixed pushes asking to push submodule commits that were already published. Only submodules whose recorded commit changes in the commits being pushed are checked, so a submodule that has not been fetched recently no longer triggers the prompt.

## 0.1.6

### New and improved

- Search history inline without leaving the commit graph. Search within the current history scope by full or partial SHA, author name or email, or commit subject and body. Open the search bar with the search icon or **⌘F / Ctrl+F** while focused in the graph, navigate matches with **↑/↓**, **Shift+Enter / Enter**, or **Shift+F3 / F3**, and close it with **Esc**. Matching commits are marked, and search continues into older history as needed.
- Open the current checkout’s GitHub pull request from **Open in → View PR #… on GitHub**, including fork branches checked out with `gh pr checkout`. Requires GitHub CLI (`gh`) to be installed and signed in.
- Push and pull branches that track a contributor’s repository URL directly, without adding a named remote. Ahead/behind counts, force push, and PR creation remain unavailable without a local tracking ref.
- Set, change, or remove a local branch’s tracking reference from its sidebar or graph reference menu. Changing or removing tracking also clears any branch-specific push remote left over from the previous fork.

### Fixes

- Fixed duplicate repository entries and missed refreshes on Windows when Git and VS Code report different path casing or separators.
- Fixed submodule worktree navigation opening Git metadata instead of the checkout folder.
- Refresh now clears stale operation and repository selection errors.
- Fixed false warnings about unpublished historical submodule commits when pushing to a repository URL. Required submodule commits, including nested modules, are still checked.
- Corrected the extension publisher ID to `CurtisWensley` for Marketplace publishing.

## 0.1.5

First official release, with an interactive commit graph, revision comparisons, text and image diffs, staging and commits, merge conflict resolution, branch and remote management, stashes, worktrees, and submodules.

See the [usage guide](https://github.com/cwensley/hunkmunk/blob/main/docs/guide.md) for workflows and operation details.
