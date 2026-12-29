import AxeBuilder from '@axe-core/playwright'
import { expect, type Page, type TestInfo } from '@playwright/test'

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

/**
 * Scans the current page with axe against WCAG 2.1 A/AA, attaches the full
 * result to the report and fails on any violation. Pass `exclude` selectors
 * only for documented third-party issues, with a ticket reference.
 */
export const expectNoA11yViolations = async (
  page: Page,
  testInfo: TestInfo,
  options: { exclude?: string[] } = {},
) => {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS)
  for (const selector of options.exclude ?? []) builder = builder.exclude(selector)
  const results = await builder.analyze()

  await testInfo.attach('axe-results', {
    body: JSON.stringify(results, null, 2),
    contentType: 'application/json',
  })

  const summary = results.violations.map((violation) => ({
    rule: violation.id,
    impact: violation.impact,
    help: violation.help,
    nodes: violation.nodes.map((node) => node.target.join(' ')),
  }))
  expect(summary, 'axe found WCAG 2.1 A/AA violations').toEqual([])
}
