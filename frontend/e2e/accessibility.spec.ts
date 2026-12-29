import { expect, test } from '@playwright/test'
import { expectNoA11yViolations } from './utils/axe'

// Only public pages are scanned here: authenticated pages need a BC Services Card login.
const PUBLIC_PAGES = [
  { name: 'Home', path: '/' },
  { name: 'About', path: '/about' },
  { name: 'Login', path: '/login' },
  { name: 'Not found', path: '/this-page-does-not-exist' },
]

test.describe('Accessibility @a11y', () => {
  for (const { name, path } of PUBLIC_PAGES) {
    test(`${name} page has no WCAG 2.1 AA violations`, async ({ page }, testInfo) => {
      await page.goto(path)
      await expect(page.getByRole('main')).toBeVisible()
      await expectNoA11yViolations(page, testInfo)
    })
  }

  test('page has a language, title and a single main landmark', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('html')).toHaveAttribute('lang', /^en/)
    await expect(page).toHaveTitle(/.+/)
    await expect(page.getByRole('main')).toHaveCount(1)
  })

  test('skip link is the first tab stop and moves focus to main content', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByRole('main')).toBeVisible()
    await page.keyboard.press('Tab')
    const skipLink = page.getByRole('link', { name: 'Skip to main content' })
    await expect(skipLink).toBeFocused()
    await expect(skipLink).toBeVisible()

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#main-content$/)
  })

  test('the primary action is reachable with the keyboard', async ({ page }) => {
    await page.goto('/')
    const start = page.getByRole('button', { name: 'Start address change' })

    for (let presses = 0; presses < 30; presses++) {
      await page.keyboard.press('Tab')
      if (await start.evaluate((el) => el === document.activeElement)) break
    }
    await expect(start).toBeFocused()
  })

  test('content reflows at 320px without horizontal scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/')
    await expect(page.getByRole('main')).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow, 'horizontal overflow in px').toBeLessThanOrEqual(0)
  })

  test('interactive elements meet the 24px minimum target size', async ({ page }) => {
    await page.goto('/')
    const controls = page.locator('main').getByRole('button')
    for (const control of await controls.all()) {
      const box = await control.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(24)
      expect(box?.height).toBeGreaterThanOrEqual(24)
    }
  })

  test('renders without errors in forced-colors and reduced-motion modes', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Start address change' })).toBeVisible()
    await expect(page.getByRole('heading', { level: 2 })).toBeVisible()
  })
})
