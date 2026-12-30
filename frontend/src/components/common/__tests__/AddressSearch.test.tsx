import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'
import AddressSearch from '@/components/common/AddressSearch'
import { searchAddresses } from '@/service/geocoder'

vi.mock('@/service/geocoder', () => ({ searchAddresses: vi.fn() }))

const suggestion = {
  label: '123 Main St, Victoria, BC',
  addressLineOne: '123 Main St',
  unit: '',
  streetNumber: '123',
  streetName: 'Main',
  streetType: 'St',
  streetDirection: '',
  locality: 'Victoria',
  region: 'BC',
  country: 'CA',
}

const type = async (value: string) => {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value } })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(350)
  })
}

describe('AddressSearch', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.mocked(searchAddresses).mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  test('does not search for short queries', async () => {
    render(<AddressSearch onSelect={vi.fn()} />)
    await type('12')
    expect(searchAddresses).not.toHaveBeenCalled()
  })

  test('reports the selected suggestion and clears the list', async () => {
    vi.mocked(searchAddresses).mockResolvedValue([suggestion])
    const onSelect = vi.fn()
    render(<AddressSearch onSelect={onSelect} />)
    await type('123 Main')

    fireEvent.click(screen.getByRole('button', { name: suggestion.label }))
    expect(onSelect).toHaveBeenCalledWith(suggestion)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  test('shows a message when nothing matches', async () => {
    vi.mocked(searchAddresses).mockResolvedValue([])
    render(<AddressSearch onSelect={vi.fn()} />)
    await type('nowhere')
    expect(screen.getByText(/No matching addresses found/)).toBeInTheDocument()
  })

  test('shows an error message when the lookup fails', async () => {
    vi.mocked(searchAddresses).mockRejectedValue(new Error('boom'))
    render(<AddressSearch onSelect={vi.fn()} />)
    await type('123 Main')
    expect(screen.getByText(/Address search is unavailable/)).toBeInTheDocument()
  })

  describe('keyboard', () => {
    const second = { ...suggestion, label: '456 Oak Ave, Victoria, BC' }

    test('Enter selects the first suggestion without submitting the form', async () => {
      vi.mocked(searchAddresses).mockResolvedValue([suggestion, second])
      const onSelect = vi.fn()
      const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault())
      render(
        <form onSubmit={onSubmit}>
          <AddressSearch onSelect={onSelect} />
        </form>,
      )
      await type('123 Main')

      const input = screen.getByRole('searchbox')
      const notPrevented = fireEvent.keyDown(input, { key: 'Enter' })
      expect(notPrevented).toBe(false)
      expect(onSelect).toHaveBeenCalledWith(suggestion)
      expect(onSubmit).not.toHaveBeenCalled()
    })

    test('Enter without suggestions does nothing but is not submitted', async () => {
      vi.mocked(searchAddresses).mockResolvedValue([])
      const onSelect = vi.fn()
      render(<AddressSearch onSelect={onSelect} />)
      await type('nowhere')

      expect(fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' })).toBe(false)
      expect(onSelect).not.toHaveBeenCalled()
    })

    test('arrow keys move focus between the input and suggestions', async () => {
      vi.mocked(searchAddresses).mockResolvedValue([suggestion, second])
      render(<AddressSearch onSelect={vi.fn()} />)
      await type('123 Main')

      const input = screen.getByRole('searchbox')
      const first = screen.getByRole('button', { name: suggestion.label })
      const last = screen.getByRole('button', { name: second.label })

      fireEvent.keyDown(input, { key: 'ArrowDown' })
      expect(first).toHaveFocus()
      fireEvent.keyDown(first, { key: 'ArrowDown' })
      expect(last).toHaveFocus()
      fireEvent.keyDown(last, { key: 'ArrowDown' })
      expect(last).toHaveFocus()
      fireEvent.keyDown(last, { key: 'ArrowUp' })
      expect(first).toHaveFocus()
      fireEvent.keyDown(first, { key: 'ArrowUp' })
      expect(input).toHaveFocus()
    })

    test('Escape clears the search and returns focus to the input', async () => {
      vi.mocked(searchAddresses).mockResolvedValue([suggestion])
      render(<AddressSearch onSelect={vi.fn()} />)
      await type('123 Main')

      const button = screen.getByRole('button', { name: suggestion.label })
      button.focus()
      fireEvent.keyDown(button, { key: 'Escape' })
      expect(screen.queryByRole('list')).not.toBeInTheDocument()
      expect(screen.getByRole('searchbox')).toHaveValue('')
      expect(screen.getByRole('searchbox')).toHaveFocus()
    })
  })

  test('ignores aborted lookups', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
    vi.mocked(searchAddresses).mockRejectedValue(abort)
    render(<AddressSearch onSelect={vi.fn()} />)
    await type('123 Main')
    expect(screen.queryByText(/Address search is unavailable/)).not.toBeInTheDocument()
  })
})
