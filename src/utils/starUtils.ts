/**
 * Shared utilities for star rendering and animation
 */

/**
 * Generate a random number between min and max
 */
export const randomBetween = (min: number, max: number): number =>
  min + Math.random() * (max - min);

/**
 * Starfield configuration constants
 */
export const STARFIELD_CONFIG = {
  SPECIAL_STAR_CHANCE: 0.3,
  STAR_COUNTS: {
    lowEnd: 30,
    mobile: 50,
    desktop: 80
  },
  TARGET_FPS: {
    lowEnd: 20,
    default: 30
  },
  CONSTELLATION: {
    MAX_STARS_TO_SAMPLE: 30,
    SAMPLE_INTERVAL: 3,
    MAX_DISTANCE_RATIO: 0.15,
    STROKE_COLOR: 'rgba(140, 180, 220, 0.15)',
    LINE_WIDTH: 0.5
  },
  COLORS: {
    STAR: '#ffffff'
  }
} as const;
