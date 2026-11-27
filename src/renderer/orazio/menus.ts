/** Right-click menus of the calendar (contract: ../ui/contextMenu.ts). Pure builders: the caller supplies the actions. */
import type { Block, Goal } from '../../shared/types'
import type { MenuEntry, MenuRequest } from '../ui/contextMenu'
import { LENGTHS, lengthMinutes } from './blockActions'
import { dateOf, formatTime, minutesOf } from './dates'
import { COLOUR_NAMES, durationLabel, KIND_LABELS, weekdayLabel } from './format'

export interface BlockOps {
  edit: (block: Block) => void
  duplicate: (blocks: Block[]) => void
  copy: (block: Block) => void
  copyTo: (blocks: Block[], when: 'tomorrow' | 'week') => void
  shift: (blocks: Block[], minutes: number, days: number) => void
  length: (blocks: Block[], minutes: number) => void
  status: (blocks: Block[], status: Block['status']) => void
  goal: (blocks: Block[], goal: string | undefined) => void
  kind: (blocks: Block[], kind: Block['kind']) => void
  feedback: (block: Block) => void
  remove: (blocks: Block[]) => void
}

const sep: MenuEntry = { kind: 'separator' }

/** Plain-text description of a block for "Ask Claudio about this". */
export function describeBlock(block: Block, goals: readonly Goal[]): string {
  const goal = goals.find((g) => g.id === block.goal)
  const day = dateOf(block.start)
  const parts = [
    `Calendar block "${block.title}"`,
    `${weekdayLabel(day)} ${day}`,
    `${formatTime(minutesOf(block.start))} to ${formatTime(minutesOf(block.end))}`,
    `type ${KIND_LABELS[block.kind]}`,
    `status ${block.status}`,
  ]
  if (goal) parts.push(`goal "${goal.title}"`)
  if (block.location) parts.push(`at ${block.location}`)
  return parts.join(', ')
}

function timeSubmenu(blocks: Block[], ops: BlockOps): MenuEntry {
  return {
    kind: 'submenu',
    id: 'time',
    label: blocks.length > 1 ? 'Move' : 'Change time',
    items: [
      { id: 'earlier-15', label: '15 min earlier', onSelect: () => ops.shift(blocks, -15, 0) },
      { id: 'later-15', label: '15 min later', onSelect: () => ops.shift(blocks, 15, 0) },
      { id: 'earlier-60', label: '1 h earlier', onSelect: () => ops.shift(blocks, -60, 0) },
      { id: 'later-60', label: '1 h later', onSelect: () => ops.shift(blocks, 60, 0) },
      sep,
      { id: 'tomorrow', label: 'Tomorrow', onSelect: () => ops.shift(blocks, 0, 1) },
      { id: 'next-week', label: 'Next week', onSelect: () => ops.shift(blocks, 0, 7) },
    ],
  }
}

function statusSubmenu(blocks: Block[], ops: BlockOps): MenuEntry {
  const only = blocks.length === 1 ? blocks[0] : undefined
  const current = only?.status === 'auto-done' ? 'done' : only?.status
  const item = (status: 'planned' | 'done' | 'skipped', label: string): MenuEntry => ({ id: `status-${status}`, label, checked: current === status, onSelect: () => ops.status(blocks, status) })
  return { kind: 'submenu', id: 'status', label: 'Status', items: [item('planned', 'Planned'), item('done', 'Done'), item('skipped', 'Skipped')] }
}

function goalSubmenu(blocks: Block[], goals: readonly Goal[], ops: BlockOps): MenuEntry {
  const only = blocks.length === 1 ? blocks[0] : undefined
  return {
    kind: 'submenu',
    id: 'goal',
    label: 'Goal',
    items: [
      { id: 'goal-none', label: 'None', checked: only !== undefined && only.goal === undefined, onSelect: () => ops.goal(blocks, undefined) },
      ...goals.map((g): MenuEntry => ({ id: `goal-${g.id}`, label: `${g.title} (${COLOUR_NAMES[g.colour] ?? g.colour})`, checked: only?.goal === g.id, onSelect: () => ops.goal(blocks, g.id) })),
    ],
  }
}

/** The Change time entries alone, for the selection bar. */
export function moveMenu(blocks: Block[], ops: BlockOps): MenuRequest {
  const entry = timeSubmenu(blocks, ops)
  return { title: `Move ${blocks.length} blocks`, items: entry.kind === 'submenu' ? entry.items : [] }
}

/** Menu of one block, or the bulk menu when it is part of a multi-selection (`selection` holds every selected block). */
export function blockMenu(block: Block, selection: Block[], goals: readonly Goal[], ops: BlockOps): MenuRequest {
  if (selection.length > 1 && selection.some((b) => b.id === block.id)) {
    return {
      title: `${selection.length} blocks`,
      subject: `${selection.length} selected calendar blocks: ${selection.map((b) => `"${b.title}"`).join(', ')}`,
      items: [
        timeSubmenu(selection, ops),
        statusSubmenu(selection, ops),
        goalSubmenu(selection, goals, ops),
        { id: 'duplicate', label: 'Duplicate', shortcut: 'Ctrl+D', onSelect: () => ops.duplicate(selection) },
        sep,
        { id: 'delete', label: 'Delete', shortcut: 'Del', danger: true, onSelect: () => ops.remove(selection) },
      ],
    }
  }
  const one = [block]
  const minutes = lengthMinutes(block)
  return {
    title: `${block.title}, ${formatTime(minutesOf(block.start))} to ${formatTime(minutesOf(block.end))}`,
    subject: describeBlock(block, goals),
    items: [
      { id: 'edit', label: 'Edit', shortcut: 'Enter', onSelect: () => ops.edit(block) },
      { id: 'duplicate', label: 'Duplicate', shortcut: 'Ctrl+D', onSelect: () => ops.duplicate(one) },
      { id: 'copy', label: 'Copy', shortcut: 'Ctrl+C', onSelect: () => ops.copy(block) },
      {
        kind: 'submenu',
        id: 'copy-to',
        label: 'Copy to',
        items: [
          { id: 'copy-tomorrow', label: 'Tomorrow', onSelect: () => ops.copyTo(one, 'tomorrow') },
          { id: 'copy-week', label: 'Next week', onSelect: () => ops.copyTo(one, 'week') },
        ],
      },
      sep,
      timeSubmenu(one, ops),
      {
        kind: 'submenu',
        id: 'length',
        label: 'Change length',
        items: LENGTHS.map((m): MenuEntry => ({ id: `length-${m}`, label: durationLabel(m), checked: m === minutes, onSelect: () => ops.length(one, m) })),
      },
      statusSubmenu(one, ops),
      goalSubmenu(one, goals, ops),
      {
        kind: 'submenu',
        id: 'kind',
        label: 'Type',
        items: (Object.keys(KIND_LABELS) as Block['kind'][]).map((k): MenuEntry => ({ id: `kind-${k}`, label: KIND_LABELS[k], checked: block.kind === k, onSelect: () => ops.kind(one, k) })),
      },
      { id: 'feedback', label: 'Feedback on this', onSelect: () => ops.feedback(block) },
      sep,
      { id: 'delete', label: 'Delete', shortcut: 'Del', danger: true, onSelect: () => ops.remove(one) },
    ],
  }
}
