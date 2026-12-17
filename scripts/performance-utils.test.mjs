import { expect, it } from 'vitest';
import { fixtureBlock, treeRss } from './performance-utils.mjs';

it('includes nested helpers regardless of ps order and excludes independent processes', () => {
  const sample = '  12 11 500\n7 1 2000\n10 7 110\n11 10 220\n13 10 20\n14 7 800';
  expect(treeRss(sample, 10)).toBe(850);
  expect(treeRss(sample, 99)).toBe(0);
  expect(() => treeRss('unavailable', 10)).toThrow('Invalid ps sample');
});

it('makes repeatable decimal MB blocks with a visible per-file marker', () => {
  const block = fixtureBlock('open-1000');
  expect(new TextEncoder().encode(block)).toHaveLength(1_000_000);
  expect(block.startsWith('open-1000 ')).toBe(true);
  expect(block.split('\n')).toHaveLength(10_001);
});
