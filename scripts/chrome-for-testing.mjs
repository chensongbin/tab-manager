import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export function ensureChromeForTesting(root) {
  if (process.env.CHROME_FOR_TESTING) return process.env.CHROME_FOR_TESTING;
  const cache = join(root, 'chrome');
  function find() {
    if (!existsSync(cache)) return;
    for (const version of readdirSync(cache, { withFileTypes: true }).reverse()) {
      if (!version.isDirectory()) continue;
      for (const platform of readdirSync(join(cache, version.name))) {
        const dir = join(cache, version.name, platform);
        const binary = join(dir, {
          darwin: 'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
          linux: 'chrome',
          win32: 'chrome.exe',
        }[process.platform] ?? 'chrome');
        if (existsSync(binary)) return binary;
      }
    }
  }
  const existing = find();
  if (existing) return existing;
  console.log('Downloading Chrome for Testing…');
  const result = spawnSync('npx', ['@puppeteer/browsers', 'install', 'chrome@stable'], { cwd: root, stdio: 'inherit' });
  const installed = result.status === 0 ? find() : undefined;
  if (!installed) throw new Error('Chrome for Testing setup failed. Set CHROME_FOR_TESTING to its executable.');
  return installed;
}
