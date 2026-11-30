import { afterEach, vi } from 'vitest'
import { searchAddresses, splitAddress, toSuggestion } from '../geocoder'

describe('toSuggestion', () => {
  test('maps a geocoder feature to address fields', () => {
    expect(
      toSuggestion({
        properties: {
          fullAddress: '1234 Douglas Terr, Port Coquitlam, BC',
          streetAddress: '1234 Douglas Terr',
          localityName: 'Port Coquitlam',
          provinceCode: 'BC',
          unitNumber: 5,
          unitNumberSuffix: 'B',
          civicNumber: 1234,
          civicNumberSuffix: 'A',
          streetName: 'Douglas',
          streetType: 'Terr',
          streetDirection: 'N',
        },
      }),
    ).toEqual({
      label: '1234 Douglas Terr, Port Coquitlam, BC',
      addressLineOne: '1234 Douglas Terr',
      unit: '5B',
      streetNumber: '1234A',
      streetName: 'Douglas',
      streetType: 'Terr',
      streetDirection: 'N',
      locality: 'Port Coquitlam',
      region: 'BC',
      country: 'Canada',
    })
  })

  test('keeps the street parts when the match has no civic number', () => {
    expect(
      toSuggestion({
        properties: {
          streetAddress: 'Douglas St',
          localityName: 'Victoria',
          civicNumber: '',
          streetName: 'Douglas',
          streetType: 'St',
        },
      }),
    ).toMatchObject({ streetNumber: '', streetName: 'Douglas', streetType: 'St', unit: '' })
  })

  test('skips features without a street address', () => {
    expect(toSuggestion({ properties: { fullAddress: 'Victoria, BC' } })).toBeNull()
  })
})

describe('splitAddress', () => {
  afterEach(() => vi.unstubAllGlobals())

  const stubGeocoder = (features: unknown[]) =>
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ features }) }),
    )

  test('splits a token address using the exact geocoder match and its line-two unit', async () => {
    stubGeocoder([
      {
        properties: {
          streetAddress: '1175 Douglas St',
          civicNumber: 1175,
          streetName: 'Douglas',
          streetType: 'St',
          localityName: 'Victoria',
        },
      },
    ])
    expect(
      await splitAddress({
        addressLineOne: '1175 Douglas St',
        addressLineTwo: 'Unit 202',
        locality: 'Victoria',
      }),
    ).toMatchObject({ unit: '202', streetNumber: '1175', streetName: 'Douglas', streetType: 'St' })
  })

  test('returns null when there is no exact match or the lookup fails', async () => {
    stubGeocoder([{ properties: { streetAddress: '1 Other St', streetName: 'Other' } }])
    expect(await splitAddress({ addressLineOne: '1175 Douglas St' })).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await splitAddress({ addressLineOne: '1175 Douglas St' })).toBeNull()
  })
})

describe('searchAddresses', () => {
  afterEach(() => vi.unstubAllGlobals())

  test('queries the geocoder with autocomplete and returns mapped results', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        features: [{ properties: { streetAddress: '1 Main St', localityName: 'Victoria' } }, {}],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const results = await searchAddresses('1 Main')

    expect(String(fetchMock.mock.calls[0][0])).toContain('autoComplete=true')
    expect(String(fetchMock.mock.calls[0][0])).toContain('preferredEncoding=ascii')
    expect(String(fetchMock.mock.calls[0][0])).toContain('addressString=1+Main')
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({ addressLineOne: '1 Main St', region: 'BC' })
  })

  test('throws when the geocoder responds with an error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    await expect(searchAddresses('abc')).rejects.toThrow('500')
  })
})
