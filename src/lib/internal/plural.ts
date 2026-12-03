// English plural for the *_LABELS defaults; overrides are functions with their own locale rules
export const plural = (count: number, noun: string) => (count === 1 ? noun : `${noun}s`)
