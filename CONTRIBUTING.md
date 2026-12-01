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

## Interactive UI review

```sh
npm run review
npm run review -- --empty
```

1. Wait for the review toolbar in the separate Chrome for Testing window to show that the build is synced. Search for `Review guide` to find sample tabs and workspace links.
2. Enter annotation mode, select a control, and describe the change you expect. Press Esc to return to normal interaction.
3. Export the handoff to a local `docs/changes/review-*.md` file.
4. Saving source files rebuilds the extension. Finish or cancel the current annotation to apply the new build. Drafts are kept in `.review/draft.json`.

## Releases

Open a pull request against `main` to run the build and tests. Set matching versions in `package.json`, `package-lock.json`, and `public/manifest.json` when preparing a release. Push a matching tag such as `v0.1.0` from a verified commit. The release workflow runs the tests, validates the extension in Chrome for Testing, and attaches the installable ZIP to GitHub Releases.
