const DEFAULT_GEOCODER_URL = 'https://geocoder.api.gov.bc.ca'
const MAX_RESULTS = 8

export type AddressSuggestion = {
  label: string
  addressLineOne: string
  unit: string
  streetNumber: string
  streetName: string
  streetType: string
  streetDirection: string
  locality: string
  region: string
  country: string
}

type GeocoderFeature = {
  properties?: {
    fullAddress?: string
    streetAddress?: string
    localityName?: string
    provinceCode?: string
    unitNumber?: string | number
    unitNumberSuffix?: string
    civicNumber?: string | number
    civicNumberSuffix?: string
    streetName?: string
    streetType?: string
    streetDirection?: string
  }
}

/** The geocoder returns numbers (e.g. civicNumber) as JSON numbers, so accept both. */
const text = (value: unknown): string => {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value)
  return ''
}

export function toSuggestion(feature: GeocoderFeature): AddressSuggestion | null {
  const props = feature.properties
  const addressLineOne = text(props?.streetAddress)
  if (!props || !addressLineOne) return null
  const locality = text(props.localityName)
  const region = text(props.provinceCode) || 'BC'
  const streetName = text(props.streetName)
  return {
    label: text(props.fullAddress) || [addressLineOne, locality, region].filter(Boolean).join(', '),
    addressLineOne,
    unit: text(props.unitNumber) && text(props.unitNumber) + text(props.unitNumberSuffix),
    streetNumber:
      text(props.civicNumber) && text(props.civicNumber) + text(props.civicNumberSuffix),
    streetName: streetName || addressLineOne,
    streetType: streetName ? text(props.streetType) : '',
    streetDirection: streetName ? text(props.streetDirection) : '',
    locality,
    region,
    country: 'Canada',
  }
}

/** Autocomplete search against the BC Address Geocoder (no API key needed for /addresses). */
export async function searchAddresses(
  query: string,
  signal?: AbortSignal,
): Promise<AddressSuggestion[]> {
  const baseUrl = import.meta.env.VITE_GEOCODER_URL ?? DEFAULT_GEOCODER_URL
  const params = new URLSearchParams({
    addressString: query,
    autoComplete: 'true',
    maxResults: String(MAX_RESULTS),
    echo: 'false',
    preferredEncoding: 'ascii',
  })
  const response = await fetch(`${baseUrl}/addresses.json?${params}`, { signal })
  if (!response.ok) {
    throw new Error(`Address search failed with status ${response.status}`)
  }
  const body = (await response.json()) as { features?: GeocoderFeature[] }
  return (body.features ?? []).flatMap((feature) => toSuggestion(feature) ?? [])
}

const normalize = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()

/** Splits a known single-line address into street parts; null when the geocoder has no exact match. */
export async function splitAddress(address: {
  addressLineOne: string
  addressLineTwo?: string
  locality?: string
  region?: string
}): Promise<AddressSuggestion | null> {
  if (!address.addressLineOne.trim()) return null
  const query = [address.addressLineOne, address.locality, address.region || 'BC']
    .filter(Boolean)
    .join(', ')
  try {
    const match = (await searchAddresses(query)).find(
      (suggestion) => normalize(suggestion.addressLineOne) === normalize(address.addressLineOne),
    )
    if (!match) return null
    // The token keeps the unit on line two (e.g. "Unit 5"); the geocoder match is for the building.
    const unit = (address.addressLineTwo ?? '')
      .replace(/^(unit|suite|apt|apartment|#)\s*/i, '')
      .trim()
    return { ...match, unit: match.unit || unit }
  } catch {
    return null
  }
}
