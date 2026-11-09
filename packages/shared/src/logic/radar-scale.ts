/** The smallest scale the stat radar uses, so a brand-new hero (all level 1) is a small shape, not a full one. */
export const RADAR_MIN_SCALE = 10;

/**
 * The outer edge of the stat radar, shared by mobile and web: the highest level rounded up to the next ten, never
 * below 10. It grows with the data (there is no level cap), so no point is ever drawn outside the chart. Values that
 * are not finite or are below zero are ignored.
 */
export function radarScaleMax(levels: readonly number[]): number {
  let highest = 0;
  for (const level of levels) {
    if (Number.isFinite(level) && level > highest) highest = level;
  }
  return Math.max(RADAR_MIN_SCALE, Math.ceil(highest / 10) * 10);
}

/** How far out a level sits, from 0 (the centre) to 1 (the edge). Anything unusable counts as 0. */
export function radarFraction(level: number, max: number): number {
  if (!Number.isFinite(level) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.min(1, Math.max(0, level / max));
}
