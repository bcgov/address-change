import {
  addDaysIso,
  addressChangeFormSchema,
  defaultFormValues,
  type EffectiveDateOption,
  stepFields,
  todayIso,
  toAddressChangeRequest,
  withValidFieldsOnly,
} from '../schema'

const filled = () => ({
  ...defaultFormValues(),
  collectionNoticeAcknowledged: true,
  dateOfBirth: '1990-01-02',
  effectiveDateOption: 'today' as EffectiveDateOption,
  residentialAddress: {
    unit: '',
    streetNumber: '1',
    streetName: 'Main',
    streetType: 'St',
    streetDirection: '',
    locality: 'Victoria',
    region: 'BC',
    postalCode: 'V8V 1A1',
    country: 'Canada',
  },
  mailingSameAsResidential: true,
  notifyIcbc: true,
  icbc: { driversLicenseNumber: '1234567', heightCm: '175', weightKg: '70', securityKeyword: 'k' },
})

describe('addressChangeFormSchema', () => {
  test('accepts a complete form when mailing matches residential', () => {
    expect(addressChangeFormSchema.safeParse(filled()).success).toBe(true)
  })

  test('requires an in-range date when a future date is chosen', () => {
    const future = { ...filled(), effectiveDateOption: 'future' as const }
    const paths = (effectiveDate: string) =>
      addressChangeFormSchema
        .safeParse({ ...future, effectiveDate })
        .error?.issues.map((i) => i.path[0])
    expect(paths('')).toEqual(['effectiveDate'])
    expect(paths(todayIso())).toBeUndefined()
    expect(paths(addDaysIso(-1))).toEqual(['effectiveDate'])
    expect(paths(addDaysIso(31))).toEqual(['effectiveDate'])
    expect(paths(addDaysIso(1))).toBeUndefined()
    expect(paths(addDaysIso(30))).toBeUndefined()
  })

  test('requires the collection notice acknowledgement', () => {
    const result = addressChangeFormSchema.safeParse({
      ...filled(),
      collectionNoticeAcknowledged: false,
    })
    expect(result.error?.issues[0].path).toEqual(['collectionNoticeAcknowledged'])
  })

  test('rejects an invalid postal code', () => {
    const base = filled()
    const result = addressChangeFormSchema.safeParse({
      ...base,
      residentialAddress: { ...base.residentialAddress, postalCode: 'D1D 1D1' },
    })
    expect(result.error?.issues[0]).toMatchObject({
      path: ['residentialAddress', 'postalCode'],
      message: 'Enter a valid postal code, like V8V 1A1',
    })
  })

  test('rejects a new address outside British Columbia', () => {
    const base = filled()
    const result = addressChangeFormSchema.safeParse({
      ...base,
      residentialAddress: { ...base.residentialAddress, region: 'AB' },
    })
    expect(result.error?.issues[0].path).toEqual(['residentialAddress', 'region'])
  })

  test('requires a mailing address when it differs', () => {
    const result = addressChangeFormSchema.safeParse({
      ...filled(),
      mailingSameAsResidential: false,
    })
    expect(result.success).toBe(false)
    expect(result.error?.issues.some((i) => i.path[0] === 'mailingAddress')).toBe(true)
  })

  test('requires an answer to the mailing address question', () => {
    const result = addressChangeFormSchema.safeParse({
      ...filled(),
      mailingSameAsResidential: null,
    })
    expect(result.error?.issues.map((i) => i.path[0])).toEqual(['mailingSameAsResidential'])
  })

  test('requires ICBC details only when ICBC is selected', () => {
    const empty = { driversLicenseNumber: '', heightCm: '', weightKg: '', securityKeyword: '' }
    const withIcbc = addressChangeFormSchema.safeParse({ ...filled(), icbc: empty })
    expect(withIcbc.error?.issues.map((i) => i.path.join('.'))).toEqual([
      'icbc.driversLicenseNumber',
      'icbc.heightCm',
      'icbc.weightKg',
      'icbc.securityKeyword',
    ])
    const withoutIcbc = addressChangeFormSchema.safeParse({
      ...filled(),
      notifyIcbc: false,
      icbc: empty,
    })
    expect(withoutIcbc.success).toBe(true)
  })
})

describe('withValidFieldsOnly', () => {
  test('keeps valid leaves of a partly filled address and resets only the invalid ones', () => {
    const values = {
      ...filled(),
      residentialAddress: { ...filled().residentialAddress, postalCode: 'bad' },
    }
    const saved = withValidFieldsOnly(values, stepFields(true)[3])
    expect(saved.residentialAddress.streetName).toBe('Main')
    expect(saved.residentialAddress.locality).toBe('Victoria')
    expect(saved.residentialAddress.postalCode).toBe('')
  })

  test('returns a fully valid form unchanged', () => {
    const values = filled()
    expect(withValidFieldsOnly(values, stepFields(true)[3])).toEqual(values)
  })

  test('ignores invalid fields outside the current step and does not mutate the input', () => {
    const values = { ...filled(), icbc: { ...filled().icbc, heightCm: '' } }
    const saved = withValidFieldsOnly(values, stepFields(true)[3])
    expect(saved.icbc.driversLicenseNumber).toBe('1234567')
    expect(values.icbc.heightCm).toBe('')
  })

  test('resets a whole top-level field when the issue is on the field itself', () => {
    const saved = withValidFieldsOnly(
      { ...filled(), collectionNoticeAcknowledged: false },
      stepFields(true)[0],
    )
    expect(saved.collectionNoticeAcknowledged).toBe(false)
  })

  test('does not throw when a restored draft has non-string ICBC fields', () => {
    const values = {
      ...filled(),
      icbc: {
        driversLicenseNumber: 12345678,
        heightCm: null,
        weightKg: '70',
        securityKeyword: 'k',
      },
    } as unknown as ReturnType<typeof filled>
    const saved = withValidFieldsOnly(values, stepFields(true)[5])
    expect(saved.icbc.weightKg).toBe('70')
    expect(saved.icbc.driversLicenseNumber).toBe('')
  })

  test('still drops an invalid licence number when an unrelated base field is invalid', () => {
    const base = filled()
    const values = {
      ...base,
      residentialAddress: { ...base.residentialAddress, region: 'AB' },
      icbc: { ...base.icbc, driversLicenseNumber: 'bad' },
    }
    const saved = withValidFieldsOnly(values, stepFields(true)[5])
    expect(saved.icbc.driversLicenseNumber).toBe('')
    expect(saved.icbc.heightCm).toBe('175')
  })
})

describe('toAddressChangeRequest', () => {
  const user = {
    sub: 's',
    displayName: 'Jane Doe',
    firstName: 'Jane',
    lastName: 'Doe',
    email: '',
    phoneNumber: '',
    birthdate: '',
    currentAddress: null,
    bcscAddress: '1 Old Rd\nUnit 3',
  }

  test('sends the BC Services Card address as received on the old address', () => {
    const body = toAddressChangeRequest(filled(), user, 'key-1')
    expect(body.oldAddress.bcscAddress).toBe('1 Old Rd\nUnit 3')
  })

  test('omits mailing address when same and includes the idempotency key', () => {
    const body = toAddressChangeRequest(filled(), user, 'key-1')
    expect(body.idempotencyKey).toBe('key-1')
    expect(body.isBillingAddressSame).toBe(true)
    expect(body.mailingAddress).toBeUndefined()
    expect(body.newAddress.addressLineOne).toBe('1 Main St')
    expect(body.newAddress.addressLineTwo).toBeUndefined()
  })

  test('sends the street parts of the new and mailing addresses as separate fields', () => {
    const detailed = {
      ...filled().residentialAddress,
      unit: ' 202 ',
      streetDirection: 'N',
    }
    const body = toAddressChangeRequest(
      {
        ...filled(),
        residentialAddress: detailed,
        mailingSameAsResidential: false,
        mailingAddress: detailed,
      },
      user,
      'k',
    )
    const parts = {
      unitNumber: '202',
      streetNumber: '1',
      streetName: 'Main',
      streetType: 'St',
      streetDirection: 'N',
    }
    expect(body.newAddress).toMatchObject({ ...parts, addressLineOne: '1 Main St N' })
    expect(body.mailingAddress).toMatchObject(parts)
  })

  test('always disables MSP and sends ICBC details only when ICBC is selected', () => {
    const withIcbc = toAddressChangeRequest(filled(), user, 'k')
    expect(withIcbc.notificationIntent).toEqual({
      notifyBcsc: true,
      notifyIcbc: true,
      notifyMsp: false,
    })
    expect(withIcbc.person).toMatchObject({
      driversLicenseNumber: '1234567',
      heightCm: 175,
      weightKg: 70,
      securityKeyword: 'k',
    })
    const without = toAddressChangeRequest({ ...filled(), notifyIcbc: false }, user, 'k')
    expect(without.notificationIntent.notifyIcbc).toBe(false)
    expect(without.person).not.toHaveProperty('driversLicenseNumber')
  })
})
