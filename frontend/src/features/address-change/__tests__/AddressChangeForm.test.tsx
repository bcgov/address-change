import { vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthContext, type AuthContextValue } from '@/auth/auth-context'
import AddressChangeForm from '../AddressChangeForm'
import { saveAddressChangeDraft, submitAddressChange } from '../api'

vi.mock('../api', () => ({
  submitAddressChange: vi.fn(),
  saveAddressChangeDraft: vi.fn(),
}))

vi.mock('@/service/geocoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/service/geocoder')>()),
  splitAddress: vi.fn().mockResolvedValue(null),
}))

const auth: AuthContextValue = {
  isLoading: false,
  isAuthenticated: true,
  user: {
    sub: 's',
    displayName: 'Jane Doe',
    firstName: 'Jane',
    lastName: 'Doe',
    email: 'jane@example.com',
    phoneNumber: '250-555-0123',
    birthdate: '1983-10-16',
    bcscAddress: '9 Old Rd',
    currentAddress: {
      addressLineOne: '9 Old Rd',
      addressLineTwo: '',
      locality: 'Sooke',
      region: 'BC',
      postalCode: 'V9Z 0A1',
      country: 'Canada',
    },
  },
  signIn: async () => undefined,
  signOut: async () => undefined,
  getAccessToken: async () => 'token',
}

const renderForm = (props = {}) =>
  render(
    <AuthContext value={auth}>
      <AddressChangeForm {...props} />
    </AuthContext>,
  )

const click = (name: string) => userEvent.click(screen.getByRole('button', { name }))

describe('AddressChangeForm step flow', () => {
  beforeEach(() => {
    window.scrollTo = vi.fn()
    vi.mocked(submitAddressChange).mockReset()
    vi.mocked(saveAddressChangeDraft).mockReset().mockResolvedValue({ requestId: 'draft-1' })
  })

  test('continue stays disabled until the collection notice is acknowledged', async () => {
    renderForm()
    expect(screen.getByRole('region', { name: 'Collection notice' })).toBeInTheDocument()
    const next = screen.getByRole('button', { name: 'Continue' })
    expect(next).toBeDisabled()
    await userEvent.click(screen.getByLabelText(/acknowledge the collection notice/))
    expect(next).toBeEnabled()
  })

  test('completed steps in the progress bar navigate back', async () => {
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 3, values: {} } })
    expect(screen.queryByRole('button', { name: /Partner details/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Collection notice' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Your current address' })).not.toBeInTheDocument()
    await click('Move date')
    expect(
      await screen.findByRole('heading', { name: 'When should this address change take effect?' }),
    ).toBeInTheDocument()
  })

  test('hides the progress bar on the collection notice and current address steps', async () => {
    renderForm()
    expect(screen.queryByRole('navigation', { name: 'Progress' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText(/acknowledge the collection notice/))
    await click('Continue')
    expect(await screen.findByText('Jane Doe')).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Progress' })).not.toBeInTheDocument()
  })

  test('shows the current address step with details and saves a draft', async () => {
    renderForm()
    await userEvent.click(screen.getByLabelText(/acknowledge the collection notice/))
    await click('Continue')

    expect(await screen.findByText('Jane Doe')).toBeInTheDocument()
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0 })
    expect(screen.getByText('Confirm the address we have on file.')).toBeInTheDocument()
    for (const label of [
      'Full name',
      'Date of birth',
      'Email',
      'Phone number',
      'Current address',
    ]) {
      expect(screen.getByText(label).tagName).toBe('DT')
    }
    expect(screen.getByText('October 16, 1983')).toBeInTheDocument()
    expect(screen.getByText('250-555-0123')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('jane@example.com')).toBeInTheDocument()
    expect(screen.getByText(/9 Old Rd, Sooke, BC V9Z 0A1/)).toBeInTheDocument()
    expect(saveAddressChangeDraft).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ step: 1 }),
    )

    await click('Back')
    expect(await screen.findByRole('region', { name: 'Collection notice' })).toBeInTheDocument()
  })

  test('blocks continuing and shows an alert when there is no address on file', async () => {
    render(
      <AuthContext value={{ ...auth, user: { ...auth.user!, currentAddress: null } }}>
        <AddressChangeForm initialDraft={{ idempotencyKey: 'k', step: 1, values: {} }} />
      </AuthContext>,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(/Service BC office/)
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
  })

  test('move date step requires an option, and a date for a future move', async () => {
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 2, values: {} } })
    expect(
      await screen.findByRole('heading', { name: 'When should this address change take effect?' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Move date')).toBeInTheDocument()
    expect(
      screen.getByText('Select the date you want your new address to take effect.'),
    ).toBeInTheDocument()

    const next = screen.getByRole('button', { name: 'Continue' })
    expect(next).toBeDisabled()
    expect(
      screen.getByRole('radio', { name: /Update my address effective today \(/ }),
    ).toBeVisible()
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('radio', { name: /Choose a future date/ }))
    expect(await screen.findByRole('grid')).toBeInTheDocument()
    expect(next).toBeDisabled()

    const enabled = within(screen.getByRole('grid'))
      .getAllByRole('button')
      .filter((el) => el.getAttribute('aria-disabled') !== 'true')
    expect(enabled.length).toBeGreaterThan(0)
    expect(enabled.length).toBeLessThanOrEqual(31)
    const cells = enabled
    await userEvent.click(cells[cells.length - 1])
    await waitFor(() => expect(next).toBeEnabled())

    await userEvent.click(screen.getByRole('radio', { name: /Update my address effective today/ }))
    await waitFor(() => expect(next).toBeEnabled())
    expect(screen.queryByRole('grid')).not.toBeInTheDocument()
  })

  test('move date radios are keyboard navigable and the calendar is outside them', async () => {
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 2, values: {} } })
    await screen.findByRole('heading', { name: 'When should this address change take effect?' })

    const today = screen.getByRole('radio', { name: /Update my address effective today/ })
    for (let i = 0; i < 6 && document.activeElement !== today; i++) await userEvent.tab()
    expect(today).toHaveFocus()
    expect(today).toHaveFocus()

    await userEvent.keyboard('{ArrowDown}')
    const future = screen.getByRole('radio', { name: /Choose a future date/ })
    expect(future).toBeChecked()
    expect(future).toHaveFocus()

    const grid = await screen.findByRole('grid')
    expect(grid.closest('label')).toBeNull()
    expect(future.closest('label')).not.toContainElement(grid)
  })

  test('unselected yes/no radio groups are reachable with Tab', async () => {
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 5, values: {} } })
    await screen.findByRole('heading', { name: /driver/i })
    const yes = screen.getByRole('radio', { name: /Yes, I have a valid BC Driver/ })
    for (let i = 0; i < 6 && document.activeElement !== yes; i++) await userEvent.tab()
    expect(yes).toHaveFocus()
  })

  test('disables continue on the address step until required fields are filled', async () => {
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 3, values: {} } })
    expect(
      await screen.findByRole('heading', { name: 'Enter your new residential address' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
    expect(screen.queryByText('Partner details', { selector: 'h3' })).not.toBeInTheDocument()
  })

  test('requires the mailing address when it differs from the residential address', async () => {
    renderForm({
      initialDraft: {
        idempotencyKey: 'k',
        step: 3,
        values: {
          residentialAddress: {
            streetNumber: '1',
            streetName: 'Main',
            streetType: 'St',
            locality: 'Victoria',
            postalCode: 'V8V 1A1',
          },
          mailingAddress: { streetType: 'Rd' },
        },
      },
    })
    const next = await screen.findByRole('button', { name: 'Continue' })
    await waitFor(() => expect(next).toBeEnabled())
    await click('Continue')

    expect(
      await screen.findByRole('heading', { name: 'Do you have a different mailing address?' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('radio', { name: /No, my mailing address is the same/ }),
    ).not.toBeChecked()
    expect(
      screen.getByRole('radio', { name: /Yes, use a different mailing address/ }),
    ).not.toBeChecked()
    expect(next).toBeDisabled()

    await userEvent.click(screen.getByRole('radio', { name: /Yes, use a different/ }))
    await waitFor(() => expect(next).toBeEnabled())
    await click('Continue')

    expect(await screen.findByText('Enter your mailing address')).toBeInTheDocument()
    expect(
      screen.getByRole('searchbox', { name: 'Search for a BC mailing address' }),
    ).toBeInTheDocument()
    expect(next).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Street number/), '2')
    await userEvent.type(screen.getByLabelText(/Street name/), 'Side')
    await userEvent.type(screen.getByLabelText(/City/), 'Sooke')
    await userEvent.type(screen.getByLabelText(/Postal code/), 'V9Z 0A1')
    await waitFor(() => expect(next).toBeEnabled())

    await click('Back')
    expect(
      await screen.findByRole('heading', { name: 'Do you have a different mailing address?' }),
    ).toBeInTheDocument()
  })

  test('walks through every step, then submits and shows the request id', async () => {
    vi.mocked(submitAddressChange).mockResolvedValue({ requestId: 'req-1' })
    const onSubmitted = vi.fn()
    renderForm({
      onSubmitted,
      initialDraft: {
        idempotencyKey: 'k',
        step: 3,
        values: {
          collectionNoticeAcknowledged: true,
          effectiveDateOption: 'today',
          residentialAddress: { streetType: 'St' },
        },
      },
    })

    await userEvent.type(await screen.findByLabelText(/Street number/), '1')
    await userEvent.type(screen.getByLabelText(/Street name/), 'Main')
    await userEvent.type(screen.getByLabelText(/City/), 'Victoria')
    await userEvent.type(screen.getByLabelText(/Postal code/), 'V8V 1A1')
    const province = screen.getAllByLabelText(/Province/)[0]
    expect(province).toBeDisabled()
    expect(province).toHaveValue('British Columbia')
    await click('Continue')

    await userEvent.click(await screen.findByRole('radio', { name: /No, my mailing address/ }))
    await click('Continue')

    await userEvent.click(await screen.findByRole('radio', { name: /^Yes, I have/ }))
    expect(screen.getByRole('radio', { name: /^Yes, I have/ })).toBeChecked()
    expect(screen.queryByText(/Medical Services Plan/)).not.toBeInTheDocument()
    expect(screen.queryByText("Usually your mother's maiden name.")).not.toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()

    await userEvent.type(screen.getByLabelText(/Driver’s licence number/), '12-34x567')
    expect(screen.getByLabelText(/Driver’s licence number/)).toHaveValue('1234567')
    await userEvent.type(screen.getByLabelText(/Height/), '1a7.5cm')
    expect(screen.getByLabelText(/Height/)).toHaveValue('175')
    await userEvent.type(screen.getByLabelText(/Weight/), '70')
    await userEvent.type(screen.getByLabelText(/Security keyword/), 'Smith')
    await click('Continue')

    expect(await screen.findByText('1 Main St, Victoria, BC V8V 1A1')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Review your information' })).toBeInTheDocument()
    expect(screen.getByText(/Check your details before submitting/)).toBeInTheDocument()
    expect(screen.getByText("ICBC driver's license number 1234567")).toBeInTheDocument()
    await click('Continue')

    expect(await screen.findByText('Reference number: req-1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Return home' })).toBeInTheDocument()
    expect(onSubmitted).toHaveBeenCalledWith('req-1')
    const body = vi.mocked(submitAddressChange).mock.calls[0][0]
    expect(body.notificationIntent).toEqual({
      notifyBcsc: true,
      notifyIcbc: true,
      notifyMsp: false,
    })
    expect(body.person).toMatchObject({ driversLicenseNumber: '1234567', heightCm: 175 })
    expect(body.newAddress).toMatchObject({ addressLineOne: '1 Main St', region: 'BC' })
  })

  test('review step lists each section and its Edit link returns to the right step', async () => {
    renderForm({
      initialDraft: {
        idempotencyKey: 'k',
        step: 6,
        values: {
          collectionNoticeAcknowledged: true,
          effectiveDateOption: 'today',
          mailingSameAsResidential: true,
          notifyIcbc: false,
          residentialAddress: {
            streetNumber: '1',
            streetName: 'Main',
            streetType: 'St',
            locality: 'Victoria',
            region: 'BC',
            postalCode: 'V8V 1A1',
            country: 'Canada',
          },
        },
      },
    })

    for (const title of [
      'Personal information',
      'New address',
      'Mailing address',
      'Selected services',
    ]) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument()
    }
    expect(
      screen.queryByRole('heading', { name: 'Additional information' }),
    ).not.toBeInTheDocument()
    expect(screen.getByText('Same as residential address')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^Edit/ })).toHaveLength(3)

    await click('Edit new address')
    expect(await screen.findByLabelText(/Street name/)).toBeInTheDocument()
  })

  test('review step edit links go to the mailing and services steps', async () => {
    renderForm({
      initialDraft: {
        idempotencyKey: 'k',
        step: 6,
        values: { notifyIcbc: true, mailingSameAsResidential: true },
      },
    })
    expect(screen.getAllByRole('button', { name: /^Edit/ })).toHaveLength(4)
    await click('Edit mailing address')
    expect(await screen.findByRole('radio', { name: /No, my mailing address/ })).toBeInTheDocument()
  })

  test('security keyword is masked until shown', async () => {
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 5, values: { notifyIcbc: true } } })
    const keyword = await screen.findByLabelText(/Security keyword/)
    expect(keyword).toHaveAttribute('type', 'password')
    await userEvent.click(screen.getByRole('button', { name: 'Show security keyword' }))
    expect(screen.getByLabelText(/Security keyword/)).toHaveAttribute('type', 'text')
    expect(screen.getByRole('button', { name: 'Hide security keyword' })).toBeInTheDocument()
  })

  test('hides ICBC requirements when ICBC is unchecked', async () => {
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 5, values: { notifyIcbc: true } } })
    expect(await screen.findByLabelText(/Security keyword/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('radio', { name: /^No, I do not have/ }))
    await waitFor(() => expect(screen.queryByLabelText(/Security keyword/)).not.toBeInTheDocument())
  })

  test('Save draft is only offered on steps 2 and 3', async () => {
    renderForm()
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByLabelText(/acknowledge the collection notice/))
    await click('Continue')
    expect(await screen.findByText('Jane Doe')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument()
  })

  test('Save draft saves only valid fields on the current step, stays put and shows the last saved time', async () => {
    const onDraftCreated = vi.fn()
    renderForm({
      onDraftCreated,
      initialDraft: {
        idempotencyKey: 'k',
        step: 3,
        values: {
          collectionNoticeAcknowledged: true,
          residentialAddress: {
            streetNumber: '1',
            streetName: 'Main',
            streetType: 'St',
            locality: 'Victoria',
            postalCode: 'bad',
          },
        },
      },
    })
    await screen.findByRole('heading', { name: 'Enter your new residential address' })
    const saveButton = screen.getByRole('button', { name: 'Save draft' })
    expect(saveButton).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Street name/), ' B')
    await waitFor(() => expect(saveButton).toBeEnabled())
    await userEvent.click(saveButton)

    expect(await screen.findByText(/Last saved at/)).toBeInTheDocument()
    expect(saveButton).toBeDisabled()
    expect(
      screen.getByRole('heading', { name: 'Enter your new residential address' }),
    ).toBeInTheDocument()
    expect(onDraftCreated).not.toHaveBeenCalled()
    const [, payload] = vi.mocked(saveAddressChangeDraft).mock.calls.at(-1) ?? []
    expect(payload?.step).toBe(3)
    expect(payload?.values.residentialAddress).toMatchObject({
      streetName: 'Main B',
      locality: 'Victoria',
      postalCode: '',
    })
  })

  test('Save draft on a new request reports the created draft once', async () => {
    const onDraftCreated = vi.fn()
    renderForm({ onDraftCreated })
    await userEvent.click(screen.getByLabelText(/acknowledge the collection notice/))
    await click('Continue')
    await screen.findByText('Jane Doe')
    expect(onDraftCreated).toHaveBeenCalledTimes(1)
    expect(onDraftCreated).toHaveBeenCalledWith('draft-1')
  })

  test('Save draft shows an error when saving fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 3, values: {} } })
    await userEvent.type(await screen.findByLabelText(/Street name/), 'Main')
    vi.mocked(saveAddressChangeDraft).mockRejectedValue(new Error('down'))
    await click('Save draft')
    expect(await screen.findByText(/could not save your draft/i)).toBeInTheDocument()
    expect(screen.getByText(/could not reach the service/i)).toBeInTheDocument()
  })

  test('Save draft shows the server reason for a failed save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 3, values: {} } })
    await userEvent.type(await screen.findByLabelText(/Street name/), 'Main')
    vi.mocked(saveAddressChangeDraft).mockRejectedValue({
      response: { status: 503, data: { detail: 'Database is busy.' } },
    })
    await click('Save draft')
    expect(await screen.findByText(/Database is busy/)).toBeInTheDocument()
  })

  test('Save draft offers sign in when the session has expired', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderForm({ initialDraft: { idempotencyKey: 'k', step: 3, values: {} } })
    await userEvent.type(await screen.findByLabelText(/Street name/), 'Main')
    vi.mocked(saveAddressChangeDraft).mockRejectedValue({ response: { status: 401 } })
    await click('Save draft')
    expect(await screen.findByText(/session has expired/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument()
  })

  test('shows an error and stays on the step if saving progress fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.mocked(saveAddressChangeDraft).mockRejectedValue(new Error('down'))
    renderForm()
    await userEvent.click(screen.getByLabelText(/acknowledge the collection notice/))
    await click('Continue')
    expect(await screen.findByText(/could not save your progress/)).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Collection notice' })).toBeInTheDocument()
  })
})
