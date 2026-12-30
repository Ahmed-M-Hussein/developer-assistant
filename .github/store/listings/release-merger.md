# Release Merger

Draft Microsoft Store listing. Store ID `9PP91ZHDB8SB`.

## Description

Requires Git for Windows, installed separately and available on PATH.

Release Merger merges a list of Git branches into your release branch, one after another, and stops when a conflict needs you.

Choose a repository and a release branch, then add the branches to merge. Pick them from the repository or paste a list. Put them in the order you want and start the run. Each branch shows whether it is merged, already up to date, in conflict or skipped.

When a branch conflicts, the run pauses and lists the files. Resolve them in your editor and continue, skip the branch, or stop the run. Visual Studio Code opens the files for you if it is installed.

Release Merger works in your local repository. It checks for uncommitted changes before it starts, and it never pushes. You review the result and push it when you are ready.

OPTIONAL AI CONFLICT RESOLUTION
This app can use live generative AI. If you add your own Claude or OpenAI API key, AI can propose a resolution for conflicted files. Review its changes before you continue, or turn on automatic merging to commit them without stopping. AI is off until you add a key. The conflicted files are sent to the provider you choose, and that provider may charge you. AI can make mistakes, so check the merged code before you release it. To report a problem with AI output, select Report AI output in AI settings.

YOUR DATA
There are no accounts and no tracking. API keys are encrypted on your computer.

## Short description

Merge a list of Git branches into a release branch, in order. The run pauses on conflicts so you can resolve them and continue. Requires Git for Windows.

## Product features

- Merge many branches into one release branch in a single run
- Pick branches from the repository or paste a list
- Reorder the queue before you start
- Pause on conflicts, then continue, skip the branch or stop
- See the status of every branch and a log of each step
- Optional AI conflict resolution with your own Claude or OpenAI key
- Never pushes: you review the result first

## Search terms

- git merge
- release branch
- merge conflicts
- branch manager
- developer tools

## Screenshots

1. `release-merger-1-plan.png`: Line up your branches and see the order they will merge.
2. `release-merger-2-conflict.png`: The run pauses on a conflict and shows the files to resolve.
3. `release-merger-3-complete.png`: Every branch merged, with its result.
4. `release-merger-4-add-branches.png`: Add several branches at once.

## Properties

- **Category:** Developer tools
- **Additional system requirements:** Git for Windows. An internet connection for fetching from remotes and for AI.
- **Generative AI:** declare live generative AI in Partner Center (policy 11.16). Users report output with **Report AI output** in AI settings.

## Notes for certification

> Install Git for Windows first. The app needs a local Git repository with a release branch and at least one other branch, and no uncommitted changes. Choose the repository, enter the release branch, add a branch and select Start merge. No account is needed. The AI feature is optional and needs the user's own API key. To report AI output, select AI in the title bar, then Report AI output. "Copy branch & open NitroHub Queue" opens a separate, optional app and is not needed for testing.
>
> The app uses runFullTrust because it is a packaged Electron desktop (Win32) app. It also runs the user's installed Git on repositories the user selects.
