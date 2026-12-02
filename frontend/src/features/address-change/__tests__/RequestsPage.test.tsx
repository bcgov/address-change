import { vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RequestsPage from '../RequestsPage'
import {
  deleteAddressChangeDraft,
  deleteOwnAddressChangeData,
  listAddressChangeRequests,
  type AddressChangeSummary,
} from '../api'

const mocks = vi.hoisted(() => ({ resetEnabled: false, navigate: vi.fn() }))

vi.mock('../api', () => ({
  listAddressChangeRequests: vi.fn(),
  deleteAddressChangeDraft: vi.fn(),
  deleteOwnAddressChangeData: vi.fn(),
}))
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }))
vi.mock('@/auth/auth-service', () => ({ isDataResetEnabled: () => mocks.resetEnabled }))

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()

const request = (overrides: Partial<AddressChangeSummary>): AddressChangeSummary => ({
  requestId: 'req-1',
  status: 'DRAFT',
  createdAt: daysAgo(10),
  updatedAt: daysAgo(10),
  submittedAt: null,
  draftStep: 3,
  oldAddress: '1 Old St, Victoria, BC, V8V 1A1',
  newAddress: '2 New Ave, Vancouver, BC, V5K 0A1',
  ...overrides,
})

describe('RequestsPage', () => {
  beforeEach(() => {
    mocks.resetEnabled = false
    mocks.navigate.mockReset()
    vi.mocked(deleteAddressChangeDraft).mockReset().mockResolvedValue(undefined)
    vi.mocked(deleteOwnAddressChangeData)
      .mockReset()
      .mockResolvedValue(undefined as never)
  })

  test('shows an error when the requests cannot be loaded', async () => {
    vi.mocked(listAddressChangeRequests).mockRejectedValue(new Error('down'))
    render(<RequestsPage />)
    expect(
      await screen.findByText(/could not load your address change request/),
    ).toBeInTheDocument()
    expect(screen.queryByText('Start a new address change')).not.toBeInTheDocument()
  })

  test('starts a new request', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([])
    render(<RequestsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Start address change' }))
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/address-change/new' })
  })

  test('continues a draft', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({})])
    render(<RequestsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Continue draft' }))
    expect(mocks.navigate).toHaveBeenCalledWith({
      to: '/address-change/new',
      search: { draft: 'req-1' },
    })
  })

  test.each([
    [0, 'None yet'],
    [1, 'Collection notice'],
    [99, 'Review and submit'],
  ])('shows the last completed step for draft step %i', async (draftStep, label) => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({ draftStep })])
    render(<RequestsPage />)
    expect(await screen.findByText(label)).toBeInTheDocument()
  })

  test('never shows a negative number of days for an old draft', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({ updatedAt: daysAgo(45) })])
    render(<RequestsPage />)
    expect(await screen.findByText('Your draft is saved for the next 0 days.')).toBeInTheDocument()
  })

  test('deletes a draft after confirmation and returns to the start box', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({})])
    render(<RequestsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete draft' }))
    const buttons = await screen.findAllByRole('button', { name: 'Delete draft' })
    await userEvent.click(buttons[buttons.length - 1])
    await waitFor(() => expect(deleteAddressChangeDraft).toHaveBeenCalledWith('req-1'))
    expect(await screen.findByText('Start a new address change')).toBeInTheDocument()
  })

  test('deletes all request data in dev/test after confirmation', async () => {
    mocks.resetEnabled = true
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({ status: 'SUBMITTED' })])
    render(<RequestsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Delete request' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Delete my data' }))
    await waitFor(() => expect(deleteOwnAddressChangeData).toHaveBeenCalled())
    expect(await screen.findByText('Start a new address change')).toBeInTheDocument()
  })

  test('offers to start a new request when none exist', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([])
    render(<RequestsPage />)
    expect(await screen.findByText('Start a new address change')).toBeInTheDocument()
    expect(screen.getByText('This will only take a few minutes.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start address change' })).toBeInTheDocument()
  })

  test('shows the draft with remaining days and actions', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({})])
    render(<RequestsPage />)
    expect(await screen.findByText('Your draft is saved for the next 20 days.')).toBeInTheDocument()
    expect(screen.getByText('Draft')).toBeInTheDocument()
    expect(screen.getByText('Last completed step')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete draft' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Continue draft' })).toBeInTheDocument()
    expect(screen.queryByText('Start a new address change')).not.toBeInTheDocument()
  })

  test('shows an in-progress request with its number and addresses', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([
      request({ status: 'SUBMITTED', submittedAt: daysAgo(1) }),
    ])
    render(<RequestsPage />)
    expect(await screen.findByText("What's happening now?")).toBeInTheDocument()
    expect(screen.getByText('In progress')).toBeInTheDocument()
    expect(screen.getByText('Request number: req-1')).toBeInTheDocument()
    expect(screen.getByText('Old address')).toBeInTheDocument()
    expect(screen.getByText('New address')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Delete request' })).not.toBeInTheDocument()
  })

  test('shows a completed request alongside the start box', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({ status: 'COMPLETED' })])
    render(<RequestsPage />)
    expect(await screen.findByText('Your address change is complete.')).toBeInTheDocument()
    expect(screen.getByText('Completed')).toBeInTheDocument()
    expect(screen.getByText('1 Old St, Victoria, BC, V8V 1A1')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Start address change' })).toBeInTheDocument()
  })

  test('shows a new draft above a completed request without the success alert', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([
      request({ requestId: 'draft-1' }),
      request({ requestId: 'done-1', status: 'COMPLETED' }),
    ])
    render(<RequestsPage />)
    expect(await screen.findByText(/Your draft is saved/)).toBeInTheDocument()
    expect(screen.getByText('Completed')).toBeInTheDocument()
    expect(screen.queryByText('Your address change is complete.')).not.toBeInTheDocument()
  })

  test('shows Delete request only where data reset is enabled', async () => {
    vi.mocked(listAddressChangeRequests).mockResolvedValue([request({ status: 'SUBMITTED' })])
    mocks.resetEnabled = true
    render(<RequestsPage />)
    expect(await screen.findByRole('button', { name: 'Delete request' })).toBeInTheDocument()
  })
})
