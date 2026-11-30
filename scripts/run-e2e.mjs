import { spawnSync } from 'node:child_process';
import { ensureChromeForTesting } from './chrome-for-testing.mjs';

const binary = ensureChromeForTesting(process.cwd());
console.log('使用 Chrome for Testing:', binary);
const env = { ...process.env, CHROME_FOR_TESTING: binary };
const args = process.argv.slice(2);
const result = spawnSync('npx', ['playwright', 'test', ...args], { stdio: 'inherit', env });
process.exit(result.status ?? 1);
