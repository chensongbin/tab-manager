# Tab Manager

Search open and saved tabs, clean up duplicates, and reopen workspaces from Chrome's new tab page.

[简体中文](README.zh-CN.md)

## Install

1. Download the extension ZIP from [GitHub Releases](https://github.com/chensongbin/tab-manager/releases/latest) and extract it.
2. Open `chrome://extensions` in desktop Chrome and turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Open a new tab to start.

To update, extract the new release into the same installation folder and click **Reload** on the extension card. Chrome uses the folder path to identify this unpacked extension and its stored workspaces.

## What you can do

- **Find tabs across windows.** Search open tabs and saved workspace links by title or URL. Use the arrow keys and Enter to jump to a result.
- **Clear duplicate pages.** Group open tabs by site and clean up extra copies. Deduplication protects pinned tabs, playing tabs, and tabs in workspaces or Chrome tab groups.
- **Save workspaces.** Keep a named list of links and reopen it in the current window or a separate window. Closing a workspace keeps its saved list.
- **Return to the dashboard.** Pin the toolbar button or assign **Back to Tab Manager** a shortcut at `chrome://extensions/shortcuts`.

## Privacy and permissions

Saved workspaces live in `chrome.storage.local`. Open workspace state and unfinished operations use `chrome.storage.session`, which Chrome clears when the browser restarts. The dashboard uses bundled assets and Chrome's favicon cache.

| Permission | Used for |
| --- | --- |
| `tabs` | Read tab titles and URLs for search, grouping, and duplicate detection. |
| `tabGroups` | Identify Chrome tab groups when organizing tabs and protecting grouped tabs from duplicate cleanup. |
| `storage` | Save workspace lists and track operations in the current browser session. |
| `favicon` | Display icons from Chrome's local favicon cache. |

## Build from source

Use Node.js 24 and npm.

```sh
npm ci
npm run build
```

Load the resulting `dist/` folder using the installation steps above. See [Contributing](CONTRIBUTING.md) for tests, CI, and releases.

## 页面交互评审

Run `npm run review` to preview the extension with demo data and leave in-page feedback. See [the review guide](CONTRIBUTING.md#页面交互评审).

## Credits

The Open tabs layout adapts Zara Zhang's [Tab Out](https://github.com/zarazhangrui/tab-out/tree/2c9b9c5a92d37e2bc1d1f121986f880467e0ef92). The extension bundles DM Sans. See [Tab Out's MIT notice](public/licenses/tab-out-MIT.txt) and [the DM Sans OFL](public/licenses/dm-sans-OFL.txt).
