import { expect, test } from '@playwright/test'
import { goto } from './helpers.ts'

// Real cascade (happy-dom drops nested CSS): hosts restyle the box through vars instead of
// out-specifying its per-type padding rule
test(`vars override the box's padding and font size and the info type's thin solid border`, async ({
  page,
}) => {
  await goto(page, `/workbench`)
  const box = page.locator(`.status-message.success`).first()
  await expect(box).toBeVisible()
  const read = () =>
    box.evaluate((node) => {
      const { padding, fontSize } = getComputedStyle(node)
      return { padding, fontSize }
    })
  const before = await read()
  expect(before.padding.split(` `)).toHaveLength(2) // 0.5em 1em
  await box.evaluate((node) => {
    const host = node.parentElement?.parentElement
    host?.style.setProperty(`--status-message-padding`, `3px 5px`)
    host?.style.setProperty(`--status-message-font-size`, `11px`)
  })
  expect(await read()).toEqual({ padding: `3px 5px`, fontSize: `11px` })

  // the demo shows a success box: switch its type class to read the info rule
  const info_box = page.locator(`.status-message`)
  await info_box.evaluate((node) => node.classList.replace(`success`, `info`))
  await expect(info_box).toHaveCSS(`border-top`, /^1px solid/u)
  await info_box.evaluate((node) =>
    node.parentElement?.style.setProperty(`--info-border`, `3px dotted red`),
  )
  await expect(info_box).toHaveCSS(`border-top`, `3px dotted rgb(255, 0, 0)`)
})
