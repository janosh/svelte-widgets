import { expect, test } from '@playwright/test'
import { goto } from './helpers.ts'

// Real layout, which jsdom can't compute: the overlay's spinner/label row and its cancel button
// both follow --task-status-justify, so neither stays centered while the other moves
test(`overlay label row and button both follow --task-status-justify`, async ({
  page,
}) => {
  await goto(page, `/workbench`)
  const status = page.locator(`.overlay-demo .task-status`)
  await expect(status.getByRole(`status`)).toContainText(`Loading structure`)

  const layout_at = (justify: string) =>
    status.evaluate((root: HTMLElement, value) => {
      root.style.setProperty(`--task-status-justify`, value)
      const row = root.querySelector(`[role="status"]`)
      const button = root.querySelector(`button`)
      if (!row || !button) throw new Error(`overlay row or button missing`)
      const boxes = [...row.children].map((child) => child.getBoundingClientRect())
      // the overlay's single grid column, centered in its box (not the row, which could shrink)
      const root_box = root.getBoundingClientRect()
      const width = Number(getComputedStyle(root).gridTemplateColumns.replace(/px$/, ``))
      const left = root_box.left + (root_box.width - width) / 2
      const edges = (box_left: number, box_right: number) => ({
        mid: (box_left + box_right) / 2,
        right: box_right,
        width: box_right - box_left,
      })
      const button_box = button.getBoundingClientRect()
      return {
        column: edges(left, left + width),
        content: edges(
          Math.min(...boxes.map((box) => box.left)),
          Math.max(...boxes.map((box) => box.right)),
        ),
        button: edges(button_box.left, button_box.right),
      }
    }, justify)

  for (const [justify, edge] of [
    [`center`, `mid`],
    [`end`, `right`],
  ] as const) {
    const { column, content, button } = await layout_at(justify)
    // a short label must leave room in the column, or this test can't tell alignments apart
    expect(column.width).toBeGreaterThan(content.width + 40)
    expect(Math.abs(content[edge] - column[edge]), `${justify} label row`).toBeLessThan(1)
    expect(Math.abs(button[edge] - column[edge]), `${justify} button`).toBeLessThan(1)
  }
})
