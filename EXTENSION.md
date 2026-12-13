# Hunkmunk

Explore Git history, review diffs, and commit changes in one VS Code editor tab. Hunkmunk brings your commit graph, branches, and working files together, with Git actions available where you need them.

## Explore your repository

- **Commit graph:** follow branches and merges, switch between date and topological order, and load older history as you scroll.
- **Search and compare:** find commits by SHA, author, or message; select two commits or branches to compare their snapshots.
- **Inspect any revision:** read file diffs, full commit details, and the complete file tree, including unchanged files.

![Commit history with branches, merges, tags, and a selected file diff](https://raw.githubusercontent.com/cwensley/hunkmunk/main/docs/assets/screenshots/history.png)

## Review and commit changes

- Stage or unstage files individually, in selections, or all at once.
- Review staged and unstaged diffs, discard edits with confirmation, and write commit messages with optional descriptions.
- Amend the last commit while reviewing the replacement commit’s full diff.
- Resolve merge and rebase conflicts, then complete, continue, skip, or abort the operation as appropriate.

![Local changes with staged and unstaged files, a code diff, and a commit message](https://raw.githubusercontent.com/cwensley/hunkmunk/main/docs/assets/screenshots/local-changes.png)

Select two commits or branches to review everything that changed between them.

![Comparison of main and a feature branch with changed files and a code diff](https://raw.githubusercontent.com/cwensley/hunkmunk/main/docs/assets/screenshots/branch-comparison.png)

## Manage branches and working copies

- **Branches and remotes:** create, check out, rename, delete, fetch, pull, push, merge, rebase, and reset. Use batch actions to fast-forward, push, or delete eligible local branches.
- **Branch organization:** pin favorites, sort by name or activity, and see upstream counts, merge status, and worktree checkouts.
- **Stashes:** save staged, unstaged, and untracked files; inspect, apply, pop, rename, or delete entries.
- **Worktrees and submodules:** create, open, and delete linked worktrees; open initialized submodules in separate Hunkmunk tabs.

Filter the repository tree to find items quickly. Follow live Git output in **Operation log**. Move Hunkmunk into a split or floating window; it remembers its workspace placement.

Optional **Auto Stash** carries local edits across branch switches and pulls, preserving their staging state. Enable `hunkmunk.autoStash` in Settings; it defaults to off.

## Get started

Requires **VS Code 1.95+**, **Git 2.28+**, and a trusted workspace.

1. Open a Git repository and run **Hunkmunk: Open Repository** from the Command Palette.
2. Select a commit, then a file to inspect its diff.
3. Open **Local Changes** to stage edits and commit.

Double-click a branch to check it out, or a changed file to stage or unstage it. Right-click items for available actions. **⌘-click / Ctrl-click** a second commit or branch to compare it with your first selection.

[Usage guide](https://github.com/cwensley/hunkmunk/blob/main/docs/guide.md)
