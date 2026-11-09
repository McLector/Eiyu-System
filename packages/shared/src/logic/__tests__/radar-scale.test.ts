import { radarFraction, radarScaleMax } from '../radar-scale';

describe('radarScaleMax', () => {
  it('is 10 for a brand-new hero, so a level-1 point is not at the centre or the edge', () => {
    expect(radarScaleMax([1, 1, 1, 1, 1])).toBe(10);
  });

  it('rounds the highest level up to the next ten', () => {
    expect(radarScaleMax([3, 11, 2, 5, 9])).toBe(20);
    expect(radarScaleMax([10, 4, 4, 4, 4])).toBe(10);
    expect(radarScaleMax([50, 1, 1, 1, 1])).toBe(50);
  });

  it('keeps growing past 50 instead of clipping', () => {
    expect(radarScaleMax([51, 1, 1, 1, 1])).toBe(60);
    expect(radarScaleMax([120, 3, 3, 3, 3])).toBe(120);
  });

  it('guards zero, empty, negative and non-finite input', () => {
    expect(radarScaleMax([0, 0, 0, 0, 0])).toBe(10);
    expect(radarScaleMax([])).toBe(10);
    expect(radarScaleMax([-5, -1])).toBe(10);
    expect(radarScaleMax([Number.NaN, 4])).toBe(10);
    expect(radarScaleMax([Number.POSITIVE_INFINITY, 4])).toBe(10);
  });

  it('ignores a bad value but still uses the good ones', () => {
    expect(radarScaleMax([Number.NaN, 23])).toBe(30);
  });
});

describe('radarFraction', () => {
  it('is the level over the scale', () => {
    expect(radarFraction(5, 10)).toBe(0.5);
    expect(radarFraction(10, 10)).toBe(1);
  });

  it('never leaves 0..1', () => {
    expect(radarFraction(12, 10)).toBe(1);
    expect(radarFraction(-3, 10)).toBe(0);
  });

  it('is 0 for NaN, infinity or a scale that is not positive', () => {
    expect(radarFraction(Number.NaN, 10)).toBe(0);
    expect(radarFraction(Number.POSITIVE_INFINITY, 10)).toBe(0);
    expect(radarFraction(4, 0)).toBe(0);
    expect(radarFraction(4, Number.NaN)).toBe(0);
  });
});
