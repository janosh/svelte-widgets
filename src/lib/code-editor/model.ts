import { lower_bound } from '../utils.ts'
import type {
  EditorModel,
  EditorModelInit,
  EditorSelection,
  EditorTransaction,
  EditorUpdate,
  EditorUpdateSource,
  TextEdit,
  TransactOptions,
} from './types.ts'

const BOM = `\uFEFF`
const CHUNK_SIZE = 16 * 1024
const DEFAULT_HISTORY_LIMIT = 8 * 1024 * 1024
const GROUP_INTERVAL_MS = 750
const editor_text = (raw: string): string =>
  (raw.startsWith(BOM) ? raw.slice(BOM.length) : raw).replaceAll(/\r\n?/g, `\n`)
const break_offsets = (text: string): number[] => {
  const offsets: number[] = []
  for (
    let offset = text.indexOf(`\n`);
    offset !== -1;
    offset = text.indexOf(`\n`, offset + 1)
  )
    offsets.push(offset)
  return offsets
}
// === Rope: a treap of text chunks ===
let node_sequence = 0
const priority_for = (sequence: number): number => {
  let mixed = sequence + 0x9e3779b9
  mixed = Math.imul(mixed ^ (mixed >>> 16), 0x21f0aaad)
  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x735a2d97)
  return (mixed ^ (mixed >>> 15)) >>> 0
}
class RopeNode {
  readonly priority = priority_for(++node_sequence)
  text: string
  left: RopeNode | null = null
  right: RopeNode | null = null
  // Totals of the whole subtree
  length: number
  breaks: number
  own_breaks: number
  private cached_offsets: number[] | undefined
  constructor(text: string) {
    this.text = text
    this.length = text.length
    this.own_breaks = break_offsets(text).length
    this.breaks = this.own_breaks
  }
  // Most edited chunks change again before anyone asks for a line in them. Build the
  // offset index only on lookup, then share it across all viewport and cursor queries.
  get newline_offsets(): readonly number[] {
    return (this.cached_offsets ??= break_offsets(this.text))
  }
  update_totals(): this {
    this.length = rope_length(this.left) + this.text.length + rope_length(this.right)
    this.breaks = rope_breaks(this.left) + this.own_breaks + rope_breaks(this.right)
    return this
  }
  // Counts breaks in the changed text only, not the whole chunk
  set_text(text: string, removed: string, inserted: string): void {
    this.text = text
    this.own_breaks += break_offsets(inserted).length - break_offsets(removed).length
    this.cached_offsets = undefined
  }
}
const rope_length = (node: RopeNode | null): number => node?.length ?? 0
const rope_breaks = (node: RopeNode | null): number => node?.breaks ?? 0
const merge = (left: RopeNode | null, right: RopeNode | null): RopeNode | null => {
  if (!left) return right
  if (!right) return left
  if (left.priority <= right.priority) {
    left.right = merge(left.right, right)
    return left.update_totals()
  }
  right.left = merge(left, right.left)
  return right.update_totals()
}
const split = (
  node: RopeNode | null,
  offset: number,
): [RopeNode | null, RopeNode | null] => {
  if (!node) return [null, null]
  const left_length = rope_length(node.left)
  const text_end = left_length + node.text.length
  if (offset <= left_length) {
    const [left, right] = split(node.left, offset)
    node.left = right
    return [left, node.update_totals()]
  }
  if (offset >= text_end) {
    const [left, right] = split(node.right, offset - text_end)
    node.right = left
    return [node.update_totals(), right]
  }
  const [left_tree, right_tree] = [node.left, node.right]
  const within = offset - left_length
  const left_piece = new RopeNode(node.text.slice(0, within))
  const right_piece = new RopeNode(node.text.slice(within))
  return [merge(left_tree, left_piece), merge(right_piece, right_tree)]
}
// The parts of the rope before `from` and after `to`
const cut = (
  root: RopeNode | null,
  from: number,
  to: number,
): [RopeNode | null, RopeNode | null] => {
  const [before, rest] = split(root, from)
  return [before, split(rest, to - from)[1]]
}
const rope_from = (text: string): RopeNode | null => {
  let root: RopeNode | null = null
  for (let offset = 0; offset < text.length; offset += CHUNK_SIZE)
    root = merge(root, new RopeNode(text.slice(offset, offset + CHUNK_SIZE)))
  return root
}
const slice_rope = (node: RopeNode | null, from: number, to: number): string => {
  if (!node || from >= node.length || to <= Math.max(0, from)) return ``
  const text_from = rope_length(node.left)
  const text_to = text_from + node.text.length
  return (
    slice_rope(node.left, from, to) +
    node.text.slice(Math.max(0, from - text_from), Math.max(0, to - text_from)) +
    slice_rope(node.right, from - text_to, to - text_to)
  )
}
// A newline right before `offset` counts: the offset starts the line after it
const breaks_before = (root: RopeNode | null, offset: number): number => {
  let node = root
  let count = 0
  while (node) {
    const text_from = rope_length(node.left)
    const text_to = text_from + node.text.length
    if (offset <= text_from) node = node.left
    else if (offset <= text_to) {
      const { left, newline_offsets } = node
      const is_past = (idx: number) =>
        (newline_offsets[idx] ?? Infinity) >= offset - text_from
      return count + rope_breaks(left) + lower_bound(newline_offsets.length, is_past)
    } else {
      count += rope_breaks(node.left) + node.own_breaks
      offset -= text_to
      node = node.right
    }
  }
  return count
}
const break_offset = (root: RopeNode | null, break_idx: number): number => {
  let node = root
  let base = 0
  let idx = break_idx
  while (node) {
    const own_idx = idx - rope_breaks(node.left)
    const text_from = base + rope_length(node.left)
    if (own_idx < 0) node = node.left
    else if (own_idx < node.own_breaks) {
      const own_offset = node.newline_offsets[own_idx]
      if (own_offset === undefined) break
      return text_from + own_offset
    } else {
      idx = own_idx - node.own_breaks
      base = text_from + node.text.length
      node = node.right
    }
  }
  throw new Error(`No newline ${break_idx} in rope with ${rope_breaks(root)} newlines`)
}
const replace_rope = (
  root: RopeNode | null,
  from: number,
  to: number,
  insert: string,
): RopeNode | null => {
  if (!root) return rope_from(insert)
  const path: RopeNode[] = []
  let node = root
  let start = 0
  while (true) {
    path.push(node)
    const { text } = node
    const text_from = start + rope_length(node.left)
    const text_to = text_from + text.length
    if (to <= text_from && node.left) node = node.left
    else if (from >= text_to && node.right) {
      node = node.right
      start = text_to
    } else if (from < text_from || to > text_to) break
    else {
      const [local_from, local_to] = [from - text_from, to - text_from]
      const next_text = text.slice(0, local_from) + insert + text.slice(local_to)
      if (next_text && next_text.length <= 2 * CHUNK_SIZE) {
        node.set_text(next_text, text.slice(local_from, local_to), insert)
        for (const ancestor of path.toReversed()) ancestor.update_totals()
        return root
      }
      // Rechunk the whole outgrown chunk: cutting it at the edit instead would leave a
      // trail of tiny chunks behind a long run of replacements
      const [before, after] = cut(root, text_from, text_to)
      return merge(merge(before, rope_from(next_text)), after)
    }
  }
  // The range spans chunks: delete it, then insert into a chunk beside the gap
  return replace_rope(merge(...cut(root, from, to)), from, from, insert)
}
// === Undo history ===
interface HistoryRecord {
  forward: readonly TextEdit[]
  inverse: readonly TextEdit[]
  selection_before: EditorSelection
  selection: EditorSelection
  before_state: number
  after_state: number
}
interface HistoryGroup {
  key: string | null
  timestamp: number
  records: HistoryRecord[]
  cost: number
}
const same_selection = (left: EditorSelection, right: EditorSelection): boolean =>
  left.anchor === right.anchor && left.head === right.head
// Edits are sequential (each in the coordinates left by the previous one), so an offset
// inside a replaced range lands after its replacement and later offsets shift once.
const map_offset = (offset: number, edits: readonly TextEdit[]): number => {
  for (const { from, to, insert } of edits) {
    if (offset <= from) break
    offset = offset <= to ? from + insert.length : offset + insert.length - (to - from)
  }
  return offset
}
const map_selection = (
  { anchor, head }: EditorSelection,
  edits: readonly TextEdit[],
): EditorSelection => ({
  anchor: map_offset(anchor, edits),
  head: map_offset(head, edits),
})
// One edit doing what two adjacent typed ones did, with the text it deleted
const merge_typed_edits = (
  { forward: [left], inverse: [left_inverse] }: HistoryRecord,
  { forward: [right], inverse: [right_inverse] }: HistoryRecord,
  key: string,
): [TextEdit, string] | null => {
  if (!left || !right || !left_inverse || !right_inverse) return null
  const [left_deleted, right_deleted] = [left_inverse.insert, right_inverse.insert]
  const left_end = left.from + left.insert.length
  if (key === `insert`)
    return left.from === left.to && right.from === right.to && right.from === left_end
      ? [{ ...left, insert: left.insert + right.insert }, ``]
      : null
  if (key.startsWith(`composition-`))
    return right.from === left.from && right.to === left_end
      ? [{ ...left, insert: right.insert }, left_deleted]
      : null
  if (left.insert || right.insert) return null
  if (key === `backspace` && right.to === left.from)
    return [{ ...left, from: right.from }, right_deleted + left_deleted]
  if (key === `delete` && right.from === left.from)
    return [
      { ...left, to: left.to + right.to - right.from },
      left_deleted + right_deleted,
    ]
  return null
}
const merge_typed_records = (
  previous: HistoryRecord,
  next: HistoryRecord,
  key: string,
): boolean => {
  if (previous.forward.length !== 1 || next.forward.length !== 1) return false
  const merged = merge_typed_edits(previous, next, key)
  if (!merged) return false
  const [edit, deleted] = merged
  previous.forward = [edit]
  previous.inverse = [
    { from: edit.from, to: edit.from + edit.insert.length, insert: deleted },
  ]
  previous.selection = next.selection
  previous.after_state = next.after_state
  return true
}
export const create_editor_model = (init: EditorModelInit): EditorModel => {
  const had_bom = init.text.startsWith(BOM)
  let root = rope_from(editor_text(init.text))
  // Preserve the majority line ending so mixed files do not get a whole-file diff on save.
  // Normalization removes one code unit per CRLF and the optional BOM.
  const crlf_count = init.text.length - rope_length(root) - Number(had_bom)
  const eol = crlf_count * 2 > rope_breaks(root) ? `crlf` : `lf`
  const history_limit = init.history_limit_chars ?? DEFAULT_HISTORY_LIMIT
  if (!Number.isInteger(history_limit) || history_limit < 0)
    throw new Error(`Invalid history_limit_chars=${history_limit}`)
  let selection: EditorSelection = Object.freeze({ anchor: 0, head: 0 })
  let revision = 0
  let next_state = 0
  let state = 0
  let saved_state = 0
  let history_chars = 0
  let history: HistoryGroup[] = []
  let redo_groups: HistoryGroup[] = []
  let listeners: ((update: EditorUpdate) => void)[] = []
  const break_history_group = (): void => {
    const latest = history.at(-1)
    if (latest) latest.key = null
  }
  const validate_offset = (
    value: unknown,
    label: string,
    length = rope_length(root),
  ): void => {
    if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > length)
      throw new Error(`Invalid ${label}=${String(value)} for length ${length}`)
  }
  // Frozen, so updates, transactions and undo records can all share the one object
  const validate_selection = (
    next: EditorSelection,
    length?: number,
  ): EditorSelection => {
    validate_offset(next?.anchor, `selection anchor`, length)
    validate_offset(next?.head, `selection head`, length)
    return Object.freeze({ anchor: next.anchor, head: next.head })
  }
  const notify = (transaction?: EditorTransaction): void => {
    for (const listener of listeners)
      listener({ revision, selection, dirty: state !== saved_state, transaction })
  }
  const validate_edits = (edits: readonly TextEdit[]): number => {
    let length = rope_length(root)
    let previous_end = 0
    for (const [edit_idx, { from, to, insert }] of edits.entries()) {
      if (
        typeof insert !== `string` ||
        insert.includes(`\r`) ||
        !Number.isInteger(from) ||
        !Number.isInteger(to) ||
        from < previous_end ||
        to < from ||
        to > length
      )
        throw new Error(
          `Invalid edit ${edit_idx}: from=${from}, to=${to}, insert=${JSON.stringify(insert)}, previous_end=${previous_end}, length=${length}`,
        )
      length += insert.length - (to - from)
      previous_end = from + insert.length
    }
    return length
  }
  // Records the edits undoing this transaction in `inverse`, when given
  const apply = (
    edits: readonly TextEdit[],
    next_selection: EditorSelection,
    source: EditorUpdateSource,
    target_state: number,
    inverse?: TextEdit[],
  ): EditorTransaction => {
    const final_length = validate_edits(edits)
    const selection_before = selection
    selection = validate_selection(next_selection, final_length)
    let undo_delta = 0
    for (const { from, to, insert } of edits) {
      if (inverse) {
        const deleted = slice_rope(root, from, to)
        const undo_from = from + undo_delta
        inverse.push({ from: undo_from, to: undo_from + insert.length, insert: deleted })
        undo_delta += deleted.length - insert.length
      }
      root = replace_rope(root, from, to, insert)
    }
    revision += 1
    state = target_state
    return Object.freeze({
      base_revision: revision - 1,
      revision,
      edits: Object.freeze(edits.map((edit) => Object.freeze({ ...edit }))),
      selection_before,
      selection,
      source,
    })
  }
  const trim_history = (): void => {
    while (history.length > 1 && history_chars > history_limit)
      history_chars -= history.shift()?.cost ?? 0
  }
  const transact = (
    edits: readonly TextEdit[],
    options: TransactOptions = {},
  ): EditorTransaction => {
    if (edits.length === 0)
      throw new Error(`Editor transactions require at least one edit`)
    const add_to_history = options.add_to_history !== false
    const timestamp = options.timestamp ?? performance.now()
    if (add_to_history && !Number.isFinite(timestamp))
      throw new Error(`Invalid history timestamp=${timestamp}`)
    const before_state = state
    const inverse: TextEdit[] = []
    const transaction = apply(
      edits,
      options.selection ?? map_selection(selection, edits),
      options.source ?? `external`,
      next_state + 1,
      add_to_history ? inverse : undefined,
    )
    next_state += 1
    redo_groups = []
    if (add_to_history) {
      const record: HistoryRecord = {
        forward: transaction.edits,
        inverse,
        selection_before: transaction.selection_before,
        selection,
        before_state,
        after_state: state,
      }
      let cost = 0
      for (const { insert } of [...edits, ...inverse]) cost += insert.length
      const key = options.history_group ?? null
      const previous = history.at(-1)
      const previous_record = previous?.records.at(-1)
      const elapsed = timestamp - (previous?.timestamp ?? timestamp)
      if (
        key !== null &&
        previous?.key === key &&
        previous_record &&
        elapsed >= 0 &&
        (elapsed <= GROUP_INTERVAL_MS || key.startsWith(`composition-`)) &&
        same_selection(previous_record.selection, record.selection_before)
      ) {
        if (!merge_typed_records(previous_record, record, key))
          previous.records.push(record)
        previous.timestamp = timestamp
        previous.cost += cost
      } else history.push({ key, timestamp, records: [record], cost })
      history_chars += cost
      trim_history()
    } else {
      history = []
      history_chars = 0
    }
    notify(transaction)
    return transaction
  }
  const replay = (direction: `undo` | `redo`): boolean => {
    const undoing = direction === `undo`
    const group = (undoing ? history : redo_groups).pop()
    if (!group) return false
    // Later typing may join neither the replayed group nor the one before it
    group.key = null
    break_history_group()
    if (undoing) history_chars -= group.cost
    for (const record of undoing ? group.records.toReversed() : group.records)
      notify(
        undoing
          ? apply(record.inverse, record.selection_before, direction, record.before_state)
          : apply(record.forward, record.selection, direction, record.after_state),
      )
    if (undoing) redo_groups.push(group)
    else {
      history.push(group)
      history_chars += group.cost
      trim_history()
    }
    return true
  }
  const model: EditorModel = {
    uri: init.uri,
    get revision() {
      return revision
    },
    get length() {
      return rope_length(root)
    },
    get line_count() {
      return rope_breaks(root) + 1
    },
    get selection() {
      return selection
    },
    get dirty() {
      return state !== saved_state
    },
    eol,
    had_bom,
    slice: (from = 0, to = rope_length(root)) => {
      validate_offset(from, `slice from`)
      validate_offset(to, `slice to`)
      if (to < from)
        throw new Error(`Invalid slice from=${from}, to=${to}, length=${model.length}`)
      return slice_rope(root, from, to)
    },
    line: (line_idx) => {
      const { line_count } = model
      if (!Number.isInteger(line_idx) || line_idx < 0 || line_idx >= line_count)
        throw new Error(`Invalid line ${line_idx} for ${line_count} lines`)
      const from = line_idx === 0 ? 0 : break_offset(root, line_idx - 1) + 1
      const to = line_idx + 1 < line_count ? break_offset(root, line_idx) : model.length
      return { line_idx, from, to, text: slice_rope(root, from, to) }
    },
    line_at: (offset) => {
      validate_offset(offset, `offset`)
      return model.line(breaks_before(root, offset))
    },
    text: () => slice_rope(root, 0, model.length),
    disk_text: () => {
      const text = slice_rope(root, 0, model.length)
      return `${had_bom ? BOM : ``}${eol === `crlf` ? text.replaceAll(`\n`, `\r\n`) : text}`
    },
    transact,
    set_selection: (next) => {
      const valid = validate_selection(next)
      if (same_selection(selection, valid)) return
      break_history_group()
      selection = valid
      notify()
    },
    undo: () => replay(`undo`),
    redo: () => replay(`redo`),
    checkpoint: () => {
      break_history_group()
      return state
    },
    mark_saved: (state_id = state) => {
      if (!Number.isInteger(state_id) || state_id < 0 || state_id > next_state)
        throw new Error(`Invalid state_id=${state_id}; latest state is ${next_state}`)
      // Typing may not merge into the saved text's group; an older id leaves the
      // current group alone, so a save finishing mid-word doesn't split its undo step.
      if (state_id === state) break_history_group()
      const was_dirty = state !== saved_state
      saved_state = state_id
      if ((state !== saved_state) !== was_dirty) notify()
    },
    subscribe: (listener) => {
      const subscription = (update: EditorUpdate): void => listener(update)
      listeners.push(subscription)
      return () =>
        void (listeners = listeners.filter((candidate) => candidate !== subscription))
    },
  }
  return model
}
