import { render } from '@testing-library/react-native';

import { RadarChart } from '../radar-chart';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const values = (list: number[]) => ({ STR: list[0], INT: list[1], DEX: list[2], WIS: list[3], CHA: list[4] });

/** The drawn tree as JSON: a NaN number becomes `null` there, and a NaN inside a path string stays as text. */
async function draw(list: number[], max: number): Promise<string> {
  const tree = await render(<RadarChart values={values(list)} maxValue={max} accent="#fff" fill="#000" gridStroke="#333" />);
  return JSON.stringify(tree.toJSON());
}

const BROKEN = /NaN|Infinity|"c[xy]":null/;

describe('RadarChart drawing guards', () => {
  it('draws no NaN for NaN, infinite or negative levels', async () => {
    for (const list of [[Number.NaN, 1, 1, 1, 1], [Number.POSITIVE_INFINITY, 1, 1, 1, 1], [-4, 1, 1, 1, 1]]) {
      expect(await draw(list, 10)).not.toMatch(BROKEN);
    }
  });

  it('draws no NaN when the scale itself is zero or NaN', async () => {
    for (const max of [0, Number.NaN]) {
      expect(await draw([1, 1, 1, 1, 1], max)).not.toMatch(BROKEN);
    }
  });

  it('keeps a level above the scale on the outer ring, not outside the chart', async () => {
    const json = await draw([99, 1, 1, 1, 1], 10);
    const numbers = [...json.matchAll(/"d":"([^"]*)"/g)].flatMap(match => match[1].match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
    // size 240: centre 120, radius 86, so the topmost point of the outer ring is y = 34. Nothing may sit above it.
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(34 - 1e-6);
    expect(json).not.toMatch(/"cy":-/);
  });

  it('puts a value of 0 at the centre', async () => {
    const json = await draw([0, 0, 0, 0, 0], 10);
    expect(json).toMatch(/"cx":120(\.0+)?,"cy":120(\.0+)?/);
  });
});
