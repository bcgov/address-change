import { useEffect, useId, useRef, useState } from 'react'
import type { FC, KeyboardEvent } from 'react'
import { TextField } from '@bcgov/design-system-react-components'
import { searchAddresses, type AddressSuggestion } from '@/service/geocoder'

const MIN_QUERY_LENGTH = 3
const DEBOUNCE_MS = 300

type Props = {
  label?: string
  description?: string
  onSelect: (suggestion: AddressSuggestion) => void
}

/** Debounced BC address lookup. Selecting a suggestion reports it; fields stay editable. */
const AddressSearch: FC<Props> = ({
  label = 'Search for a BC address',
  description = 'Start typing a street address, then choose a match to fill in the fields below.',
  onSelect,
}) => {
  const listId = useId()
  const [query, setQuery] = useState('')
  const active = query.trim().length >= MIN_QUERY_LENGTH
  const [results, setResults] = useState<AddressSuggestion[]>([])
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle')

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed.length < MIN_QUERY_LENGTH) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setStatus('loading')
      searchAddresses(trimmed, controller.signal)
        .then((suggestions) => {
          setResults(suggestions)
          setStatus('idle')
        })
        .catch((error: unknown) => {
          if ((error as Error).name === 'AbortError') return
          setResults([])
          setStatus('error')
        })
    }, DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  const choose = (suggestion: AddressSuggestion) => {
    onSelect(suggestion)
    setQuery('')
    setResults([])
  }

  const listRef = useRef<HTMLUListElement>(null)

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(listRef.current?.querySelectorAll('button') ?? [])
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const inInput = (event.target as HTMLElement).tagName === 'INPUT'
    if (event.key === 'ArrowDown' && buttons.length > 0) {
      event.preventDefault()
      buttons[Math.min(index + 1, buttons.length - 1)].focus()
    } else if (event.key === 'ArrowUp' && index >= 0) {
      event.preventDefault()
      if (index === 0) (event.currentTarget.querySelector('input') as HTMLInputElement).focus()
      else buttons[index - 1].focus()
    } else if (event.key === 'Enter' && inInput) {
      // Enter in the search box must not submit the wizard form.
      event.preventDefault()
      if (results.length > 0) choose(results[0])
    } else if (event.key === 'Escape' && (query || results.length > 0)) {
      event.preventDefault()
      setQuery('')
      setResults([])
      ;(event.currentTarget.querySelector('input') as HTMLInputElement).focus()
    }
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: delegates arrow-key navigation to the search input and its result buttons
    <div className="address-search" onKeyDown={onKeyDown}>
      <TextField
        autoComplete="off"
        description={description}
        iconRight={
          <svg
            aria-hidden="true"
            className="address-search-icon"
            fill="none"
            focusable="false"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        }
        label={label}
        onChange={setQuery}
        type="search"
        value={query}
      />
      <div aria-live="polite" className="address-search-status">
        {active && status === 'loading' && 'Searching…'}
        {active &&
          status === 'error' &&
          'Address search is unavailable. Enter the address manually below.'}
        {active &&
          status === 'idle' &&
          results.length === 0 &&
          'No matching addresses found. Enter the address manually below.'}
      </div>
      {active && results.length > 0 && (
        <ul
          aria-label="Address suggestions"
          className="address-search-results"
          id={listId}
          ref={listRef}
        >
          {results.map((suggestion) => (
            <li key={suggestion.label}>
              <button onClick={() => choose(suggestion)} type="button">
                {suggestion.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default AddressSearch
