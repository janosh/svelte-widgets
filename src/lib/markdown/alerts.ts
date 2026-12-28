import type { MarkedToken, TokenizerAndRendererExtension } from 'marked'
import { top_level_lists } from './strict.ts'

// GitHub alerts: a top-level blockquote whose first line is only [!NOTE], [!TIP],
// [!IMPORTANT], [!WARNING] or [!CAUTION] renders as GitHub's markdown-alert markup, title
// icon included. Icons are GitHub's octicons (primer/octicons, MIT): info, light-bulb,
// report, alert and stop.
const alert_icons = {
  note: `M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z`,
  tip: `M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z`,
  important: `M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z`,
  warning: `M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z`,
  caution: `M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z`,
} as const
type AlertKind = keyof typeof alert_icons
const is_alert_kind = (kind: unknown): kind is AlertKind =>
  typeof kind === `string` && Object.hasOwn(alert_icons, kind)

// a paragraph's first line holding only a marker, after up to 3 spaces of indentation
const marker_regex = new RegExp(
  `^ {0,3}\\[!(?<kind>${Object.keys(alert_icons).join(`|`)})\\][ \\t]*(?:\\n|$)`,
  `iu`,
)
const quote_prefix = /^ {0,3}>[ \t]?/u

export const alert_extension: TokenizerAndRendererExtension = {
  name: `alert`,
  level: `block`,
  // The whole quote is lexed once by the lexer's own blockquote tokenizer (Svelte
  // bounds, no lazy lines), then the marker is stripped from its first paragraph.
  tokenizer(src, tokens) {
    const { inlineQueue, options } = this.lexer
    // GitHub renders no alerts nested in lists, quotes or other alerts. Compare token lists,
    // not state.top: marked resets that to true after any nested list, even inside an item.
    const top_level = tokens === this.lexer.tokens || top_level_lists.has(tokens)
    if (!top_level || !quote_prefix.test(src)) return undefined
    if (!marker_regex.test(src.replace(quote_prefix, ``))) return undefined
    const quote = options.tokenizer?.blockquote(src)
    const [first, ...rest] = (quote?.tokens ?? []) as MarkedToken[]
    if (!quote || first?.type !== `paragraph`) return quote
    const marker = marker_regex.exec(first.text)
    const first_rest = marker && first.text.slice(marker[0].length)
    const kind = marker?.groups?.kind
    // a quote holding only the marker stays a quote, as on GitHub
    if (!kind || (!first_rest && rest.every(({ type }) => type === `space`))) return quote
    if (first_rest) {
      // also strip it from the paragraph's inline lexing, which always runs after block
      // lexing, so its queue entry is still pending (and near the end)
      const queued = inlineQueue.findLast((entry) => entry.tokens === first.tokens)
      if (!queued)
        throw new Error(`alert marker paragraph missing from marked's inline queue`)
      queued.src = first_rest
      first.text = first_rest
      first.raw = first.raw.slice(first.raw.indexOf(`\n`) + 1)
    }
    return {
      type: `alert`,
      raw: quote.raw,
      kind: kind.toLowerCase(),
      tokens: first_rest ? quote.tokens : rest,
    }
  },
  renderer(token) {
    const { kind } = token
    if (!is_alert_kind(kind)) throw new Error(`unknown alert kind ${String(kind)}`)
    const icon = `<svg class="octicon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="${alert_icons[kind]}"/></svg>`
    const title = `<p class="markdown-alert-title">${icon}${kind.charAt(0).toUpperCase()}${kind.slice(1)}</p>`
    return `<div class="markdown-alert markdown-alert-${kind}">\n${title}\n${this.parser.parse(token.tokens ?? [])}</div>\n`
  },
}
