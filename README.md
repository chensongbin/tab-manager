# Tab Manager

Find the tab you need, clear the copies you forgot about, and pick up a project from Chrome’s new tab page.

[简体中文](README.zh-CN.md) · [Install Tab Manager](#install)

## What you can do

### Find a tab without hunting through windows

Type part of a title or URL to search open tabs across Chrome windows and links you’ve saved to Workspaces. Use the arrow keys and Enter to jump to the page.
Press Enter directly to search Google or open a typed web address. Enable browsing history from the search dropdown to find visited pages by title or address.

![Typing a query shows both open tabs and saved Workspace links. Pressing Enter switches to the selected open tab.](docs/demo/search-tabs.gif)

### Close duplicate tabs in one click

See how many copies are open and clear the extras across windows. Cleanup keeps at least one copy and protects pinned tabs, tabs playing audio, tabs in Chrome groups, and tabs opened through a Workspace.

![Close all duplicates removes extra copies, and the remaining tabs stay listed.](docs/demo/remove-duplicates.gif)

### Pick up a project where you left off

Save a project’s docs, tracker, and references in a Workspace. Open the set together in your current window or a separate one. When you’re done, close the Workspace and keep its saved list for next time.

![Opening a Workspace opens its three saved tabs. Closing the Workspace clears the open tabs and keeps the saved links.](docs/demo/reopen-workspace.gif)

## Install

1. Download the extension ZIP from [GitHub Releases](https://github.com/chensongbin/tab-manager/releases/latest) and extract it.
2. Open `chrome://extensions` in desktop Chrome and turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Open a new tab to start.

To update, extract the new release into the same installation folder and click **Reload** on the extension card. Chrome uses the folder path to identify this unpacked extension and its stored workspaces.

If there’s no ZIP listed yet, [build from source](#build-from-source). To return to Tab Manager from any Chrome tab, pin the toolbar button or assign **Back to Tab Manager** a shortcut at `chrome://extensions/shortcuts`.

## Privacy and permissions

Saved workspaces live in `chrome.storage.local`. Open workspace state and unfinished operations use `chrome.storage.session`, which Chrome clears when the browser restarts. The dashboard uses bundled assets and Chrome's favicon cache.

| Permission | Used for |
| --- | --- |
| `tabs` | Read tab titles and URLs for search, grouping, and duplicate detection. |
| `tabGroups` | Identify Chrome tab groups when organizing tabs and protecting grouped tabs from duplicate cleanup. |
| `storage` | Save workspace lists and track operations in the current browser session. |
| `favicon` | Display icons from Chrome's local favicon cache. |
| `history` (optional) | Query Chrome history locally for visited pages. |

## Build from source

Use Node.js 24 and npm.

```sh
npm ci
npm run build
```

Load the resulting `dist/` folder using the installation steps above. See [Contributing](CONTRIBUTING.md) for tests, CI, and releases.

## Interactive UI review

Run `npm run review` to preview the extension with demo data and leave in-page feedback. See [the review guide](CONTRIBUTING.md#interactive-ui-review).

## Credits

The Open tabs layout adapts Zara Zhang's [Tab Out](https://github.com/zarazhangrui/tab-out/tree/2c9b9c5a92d37e2bc1d1f121986f880467e0ef92). The extension bundles DM Sans. See [Tab Out's MIT notice](public/licenses/tab-out-MIT.txt) and [the DM Sans OFL](public/licenses/dm-sans-OFL.txt).
