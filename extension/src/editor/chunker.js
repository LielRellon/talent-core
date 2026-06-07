// Pure animation planner — produces growing prefixes of `target`, ending exactly at
// `target` byte-for-byte. The on-disk-equals-write invariant (FR-009 / SC-003) is
// enforced by always making the LAST frame === target.

/**
 * @param {string} target
 * @param {{ speed?: number }} opts speed = chars per frame (>= 1)
 * @returns {string[]} ordered prefixes; first is "", last is target
 */
export function planReveal(target, { speed = 8 } = {}) {
  const s = Math.max(1, Math.floor(speed));
  if (!target) return [""];
  const frames = [""];
  for (let i = s; i < target.length; i += s) frames.push(target.slice(0, i));
  frames.push(target); // guarantee terminal equality
  return frames;
}
