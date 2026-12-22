// How work turns into size and levels. What the towns are made of is decided in src/plan.rs.

export const xpOfCommit = (add, del) => 20 + Math.min(40, Math.round(Math.sqrt(add + del)))
export const XP = { scout: 1, run: 1, web: 1, build: 4, pass: 8, commit: 20 }
export const levelOf = (xp) => Math.min(99, 1 + Math.floor(Math.sqrt(xp / 40)))
export const xpFor = (level) => (level - 1) ** 2 * 40
/** Building level from lines of code. Each level is roughly double the last. */
export const heightOf = (lines) => (lines <= 0 ? 0 : Math.max(1, Math.min(10, Math.floor(Math.log(lines / 12) / Math.log(2.1)))))
export const RANKS = [[0, 'camp'], [400, 'hamlet'], [2000, 'village'], [8000, 'town'], [30000, 'city'], [120000, 'capital']]
export const rankOf = (lines) => RANKS.filter(([n]) => lines >= n).pop()[1]
