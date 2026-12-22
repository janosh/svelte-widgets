// Named exports let bundlers drop unused glyphs. `custom` is hand-maintained;
// `generated` comes from scripts/icons-manifest.ts.
export type { IconData } from './icons/types.ts'
export * from './icons/custom.ts'
export * from './icons/generated.ts'
