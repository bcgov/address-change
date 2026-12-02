type AddressLike = {
  addressLineOne?: string
  addressLineTwo?: string
  locality?: string
  region?: string
  postalCode?: string
  country?: string
}

export const formatAddress = (address: AddressLike | null | undefined): string =>
  address
    ? [
        address.addressLineOne,
        address.addressLineTwo,
        address.locality,
        address.region,
        address.postalCode,
        address.country,
      ]
        .filter(Boolean)
        .join(', ')
    : ''

type StructuredAddress = {
  unit?: string
  streetNumber?: string
  streetName?: string
  streetType?: string
  streetDirection?: string
  locality?: string
  region?: string
  postalCode?: string
  country?: string
}

/** Converts the structured form address into the address-line shape used by the API and display. */
export const toAddressLike = (address: StructuredAddress): AddressLike => ({
  addressLineOne: [
    address.streetNumber,
    address.streetName,
    address.streetType,
    address.streetDirection,
  ]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(' '),
  addressLineTwo: address.unit?.trim() ? `Unit ${address.unit.trim()}` : undefined,
  locality: address.locality,
  region: address.region,
  postalCode: address.postalCode,
  country: address.country,
})

export const PARTNER_NAMES: Record<string, string> = {
  BCSC: 'BC Services Card (BCSC)',
  ICBC: 'BC Drivers License (ICBC)',
  HEALTH: 'Medical Services Plan (MSP)',
}

export const formatDate = (value: string | null | undefined): string => {
  if (!value) return ''
  const date = new Date(value.length === 10 ? `${value}T00:00:00` : value)
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' })
}

/** Formats a timestamp as "Mon DD, YYYY hh:mm AM". */
export const formatDateTime = (value: string | null | undefined): string => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  )
  const period = String(parts.dayPeriod).replace(/[.\s]/g, '').toUpperCase()
  return `${parts.month.replace('.', '')} ${parts.day}, ${parts.year} ${parts.hour}:${parts.minute} ${period}`
}
