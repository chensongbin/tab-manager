import { expect, it } from 'vitest';
import { groupOpenTabs } from '../../src/newtab/openTabs';
import { makeEnv } from './helpers';

it('按 Tab Out 的优先级分组并用干净标题合并同 URL 页面', async () => {
  const { sim, windowId } = makeEnv();
  sim.addTab(windowId, 'https://github.com/', { title: 'GitHub' });
  sim.addTab(windowId, 'https://github.com/example/repo', { title: '(2) Repo README - GitHub' });
  sim.addTab(windowId, 'https://github.com/example/repo', { title: 'Repo README' });
  sim.addTab(windowId, 'https://github.com/example/repo/pull/17', { title: 'Pull request' });
  sim.addTab(windowId, 'http://localhost:3000/docs', { title: 'Local docs' });
  sim.addTab(windowId, 'file:///fixtures/brief.pdf', { title: 'brief.pdf' });
  sim.addTab(windowId, 'chrome://version/');

  const groups = groupOpenTabs(await sim.getTabs());
  expect(groups.map((group) => group.label)).toEqual(['Homepages', 'github', 'localhost', 'Local files']);
  expect(groups[1].tabs).toHaveLength(3);
  expect(groups[1].pages.map(({ title, copies }) => [title, copies.length]))
    .toEqual([['Repo README', 2], ['example/repo PR #17', 1]]);
  expect(groups[2].pages[0].title).toBe('3000 Local docs');
});
