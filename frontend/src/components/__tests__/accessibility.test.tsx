import { render } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { vi } from 'vitest'
import { axe } from 'vitest-axe'
import AddressSearch from '@/components/common/AddressSearch'
import FormField from '@/components/common/FormField'
import LoadingPanel from '@/components/common/LoadingPanel'
import SelectField from '@/components/common/SelectField'
import NotFound from '@/components/NotFound'
import StepIndicator from '@/features/address-change/StepIndicator'
import { CANADIAN_PROVINCES } from '@/utils/provinces'

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/service/geocoder', () => ({ searchAddresses: vi.fn().mockResolvedValue([]) }))

function FormHarness() {
  const { control } = useForm({ defaultValues: { name: '', region: 'BC', secret: '' } })
  return (
    <form aria-label="Example">
      <FormField control={control} label="Full name" name="name" />
      <FormField control={control} isSecret label="Secret value" name="secret" />
      <SelectField
        control={control}
        label="Province"
        name="region"
        options={[...CANADIAN_PROVINCES]}
      />
    </form>
  )
}

// jsdom cannot compute colour contrast, so that rule is covered by the Playwright scans.
const scan = async (ui: React.ReactElement) => {
  const { container } = render(ui)
  return axe(container, { rules: { 'color-contrast': { enabled: false } } })
}

describe('accessibility (axe)', () => {
  test('NotFound has no violations', async () => {
    expect(await scan(<NotFound />)).toHaveNoViolations()
  })

  test('LoadingPanel has no violations', async () => {
    expect(
      await scan(<LoadingPanel description="One moment" title="Loading" />),
    ).toHaveNoViolations()
  })

  test('StepIndicator has no violations', async () => {
    expect(
      await scan(<StepIndicator current={1} onSelect={vi.fn()} steps={['One', 'Two', 'Three']} />),
    ).toHaveNoViolations()
  })

  test('AddressSearch has no violations', async () => {
    expect(
      await scan(
        <AddressSearch
          description="Start typing"
          label="Search for an address"
          onSelect={vi.fn()}
        />,
      ),
    ).toHaveNoViolations()
  })

  test('form fields have no violations', async () => {
    expect(await scan(<FormHarness />)).toHaveNoViolations()
  })
})
