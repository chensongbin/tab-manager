# Contributing

Use Node.js 24. Install and build with `npm ci` and `npm run build`. Load `dist/` as an unpacked extension in desktop Chrome.

## Checks

```sh
npm run build
npm test
npm run e2e
npm run test:review
```

Build before running tests. Some checks inspect the produced manifest and background bundle. The browser suites use isolated Chrome profiles, and E2E writes its JSON report to `test-results/e2e-results.json`. The browser commands locate or download Chrome for Testing on the first run. Set `CHROME_FOR_TESTING` to use an existing executable.

## Source layout

| Path | Responsibility |
| --- | --- |
| `src/background/` | Manifest V3 service worker and Chrome adapter |
| `src/core/` | Tab, workspace, and storage rules, with an in-memory adapter for tests |
| `src/newtab/` | React new-tab page |
| `src/shared/` | Types and messages exchanged by the page and worker |
| `src/review/` | In-page review tooling for development |
| `tests/` | Unit, Chrome E2E, and review workflow tests |

## 页面交互评审

```sh
npm run review
npm run review -- --empty
```

1. 等独立的 Chrome for Testing 窗口显示「已同步」。用 `Review guide` 可以找到示例标签和 Workspace。
2. 进入「批注模式」，点选控件，填写预期改动并添加批注。用 Esc 返回正常交互。
3. 生成交接单后，到项目的 `docs/changes/review-*.md` 打开记录。交接单和草稿是本地文件。
4. 保存源码后，工具会重新构建。编辑中的批注保存或取消后会应用新构建，草稿保存在 `.review/draft.json`。

## Releases

Open a pull request against `main` to run the build and tests. Set matching versions in `package.json`, `package-lock.json`, and `public/manifest.json` when preparing a release. Push a matching tag such as `v0.1.0` from a verified commit. The release workflow runs the tests, validates the extension in Chrome for Testing, and attaches the installable ZIP to GitHub Releases.
