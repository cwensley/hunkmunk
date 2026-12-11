# Hunkmunk — First official release

Hunkmunk brings Git history, diffs, and everyday repository tasks together in one VS Code editor tab. Review your changes, follow branches through the commit graph, and manage your working copies without leaving your editor.

## Release highlights

- **Explore your history.** Browse an interactive commit graph, search by SHA, author, or message, and scope history to the current branch or selected branches. Inspect complete file trees and compare commits, branches, or tags.
- **Review and commit.** Open directly into Local Changes, review staged and unstaged diffs, stage files individually or in groups, and commit with an optional description. Amend your last commit while reviewing its full replacement diff.
- **See the details.** Review text and image diffs, compare images side by side or with an overlay, adjust context, show whole files, and toggle whitespace and invisible characters.
- **Resolve conflicts.** Work through text conflicts in a three-pane merge editor with an editable result, per-conflict choices, and conflict navigation. Complete or abort merges, and continue, skip, or abort rebases.
- **Manage branches and remotes.** Create, check out, rename, merge, rebase, reset, and delete branches. Fetch, pull, publish, and push; organize branches with pins, sorting, and filters; and use batch actions for eligible branches. Create and delete local tags, and add or remove remotes.
- **Work across repositories.** Create and open linked worktrees, manage stashes, and open submodules in their own Hunkmunk tabs. Inspect submodule commit ranges and file changes, resolve submodule conflicts, and push referenced submodule commits before their parent branch.
- **Connect your workflow.** Open pull request forms for supported Git hosts, follow live Git output in the Operation log, and arrange Hunkmunk in a split or floating window with saved placement. A maximize control hides surrounding panels when you need more room.

Optional **Auto Stash** carries local edits across branch switches and pulls while preserving their staging state. Enable `hunkmunk.autoStash` in VS Code Settings; it is off by default.

## Get started

Requires **VS Code 1.95+**, **Git 2.28+**, and a trusted workspace.

1. Download the `.vsix` attached to this release.
2. In VS Code, run **Extensions: Install from VSIX…** and select the downloaded file.
3. Open a Git repository and run **Hunkmunk: Open Repository** from the Command Palette.

For workflows, shortcuts, and operation details, see the [usage guide](https://github.com/cwensley/hunkmunk/blob/main/docs/guide.md).
