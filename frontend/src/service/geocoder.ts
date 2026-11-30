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
const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : ''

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
