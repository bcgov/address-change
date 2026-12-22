import { z } from 'zod'
import type { TokenAddress, UserSummary } from '@/auth/claims'
import { isValidPostalCode } from '@/utils/postal-code'
import { toAddressLike } from './format'

const required = (message: string) => z.string().trim().min(1, message)

const addressSchema = z.object({
  unit: z.string().trim().optional(),
  streetNumber: required('Enter a street number'),
  streetName: required('Enter a street name'),
  streetType: required('Select a street type'),
  streetDirection: z.string().trim().optional(),
  locality: required('Enter a city'),
  region: z.literal('BC', {
    errorMap: () => ({ message: 'Your new address must be in British Columbia' }),
  }),
  postalCode: required('Enter a postal code').refine(isValidPostalCode, {
    message: 'Enter a valid postal code, like V8V 1A1',
  }),
  country: z.literal('Canada'),
})

const inRange = (value: string, min: number, max: number) => {
  const number = Number(value)
  return /^\d+$/.test(value.trim()) && number >= min && number <= max
}

export type EffectiveDateOption = 'today' | 'future' | null

export const MAX_FUTURE_DAYS = 30

/** Local calendar date as YYYY-MM-DD. */
export const toIsoDate = (date: Date): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

export const todayIso = (): string => toIsoDate(new Date())

export const addDaysIso = (days: number): string => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return toIsoDate(date)
}

/** The date sent and shown: today when "Today" is chosen, otherwise the picked date. */
export const resolveEffectiveDate = (values: {
  effectiveDateOption: EffectiveDateOption
  effectiveDate: string
}): string => (values.effectiveDateOption === 'today' ? todayIso() : values.effectiveDate)

const effectiveDateIssues = (option: EffectiveDateOption, date: string): z.IssueData[] => {
  if (option === null) {
    return [
      {
        code: 'custom',
        message: 'Select when this address change should take effect',
        path: ['effectiveDateOption'],
      },
    ]
  }
  if (option === 'future' && (!date || date < todayIso() || date > addDaysIso(MAX_FUTURE_DAYS))) {
    return [
      {
        code: 'custom',
        message: `Select a date within the next ${MAX_FUTURE_DAYS} days`,
        path: ['effectiveDate'],
      },
    ]
  }
  return []
}

const conditionalIssues = (values: {
  effectiveDateOption: EffectiveDateOption
  effectiveDate: string
  mailingSameAsResidential: boolean | null
  mailingAddress: unknown
  notifyIcbc: boolean | null
  icbc: unknown
}): z.IssueData[] => {
  const issues: z.IssueData[] = effectiveDateIssues(
    values.effectiveDateOption,
    values.effectiveDate,
  )
  if (values.notifyIcbc === null) {
    issues.push({
      code: 'custom',
      message: 'Select whether you have a valid BC Driver’s License',
      path: ['notifyIcbc'],
    })
  }
  if (values.mailingSameAsResidential === null) {
    issues.push({
      code: 'custom',
      message: 'Select whether your mailing address is different',
      path: ['mailingSameAsResidential'],
    })
  }
  if (values.mailingSameAsResidential === false) {
    const result = addressSchema.safeParse(values.mailingAddress)
    if (!result.success) {
      for (const issue of result.error.issues) {
        issues.push({ ...issue, path: ['mailingAddress', ...issue.path] })
      }
    }
  }
  if (!values.notifyIcbc) return issues
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  const icbc = (values.icbc ?? {}) as Record<string, unknown>
  const driversLicenseNumber = text(icbc.driversLicenseNumber)
  const heightCm = text(icbc.heightCm)
  const weightKg = text(icbc.weightKg)
  const securityKeyword = text(icbc.securityKeyword)
  const fail = (field: string, message: string) =>
    issues.push({ code: 'custom', message, path: ['icbc', field] })
  if (!/^\d{7,8}$/.test(driversLicenseNumber.trim())) {
    fail('driversLicenseNumber', 'Enter your 7 or 8 digit driver’s licence number')
  }
  if (!inRange(heightCm, 50, 275)) {
    fail('heightCm', 'Enter your height in cm, as shown on your licence')
  }
  if (!inRange(weightKg, 20, 400)) {
    fail('weightKg', 'Enter your weight in kg, as shown on your licence')
  }
  if (!securityKeyword.trim()) fail('securityKeyword', 'Enter your security keyword')
  return issues
}

export const addressChangeFormSchema = z
  .object({
    collectionNoticeAcknowledged: z
      .boolean()
      .refine((value) => value, { message: 'Acknowledge the collection notice to continue' }),
    dateOfBirth: z.string().date('Enter a valid date of birth'),
    effectiveDateOption: z.enum(['today', 'future']).nullable(),
    effectiveDate: z.string(),
    residentialAddress: addressSchema,
    mailingSameAsResidential: z.boolean().nullable(),
    mailingAddress: z.object({
      unit: z.string().optional(),
      streetNumber: z.string(),
      streetName: z.string(),
      streetType: z.string(),
      streetDirection: z.string().optional(),
      locality: z.string(),
      region: z.string(),
      postalCode: z.string(),
      country: z.string(),
    }),
    notifyBcsc: z.boolean(),
    notifyIcbc: z.boolean().nullable(),
    icbc: z.object({
      driversLicenseNumber: z.string(),
      heightCm: z.string(),
      weightKg: z.string(),
      securityKeyword: z.string(),
    }),
  })
  .superRefine((values, ctx) => {
    for (const issue of conditionalIssues(values)) ctx.addIssue(issue)
  })

export type AddressChangeFormValues = z.infer<typeof addressChangeFormSchema>

/** All schema issues; zod skips the conditional checks when a base field fails, so they run separately here. */
function allIssues(values: AddressChangeFormValues): z.ZodIssue[] {
  const result = addressChangeFormSchema.safeParse(values)
  if (result.success) return []
  const extra = conditionalIssues(values).map((issue) => ({
    ...issue,
    message: issue.message ?? '',
    path: issue.path ?? [],
  })) as z.ZodIssue[]
  return [...result.error.issues, ...extra]
}

export const emptyAddress = {
  unit: '',
  streetNumber: '',
  streetName: '',
  streetType: '',
  streetDirection: '',
  locality: '',
  region: 'BC',
  postalCode: '',
  country: 'Canada',
}

export const defaultFormValues = (): AddressChangeFormValues => ({
  collectionNoticeAcknowledged: false,
  dateOfBirth: '',
  effectiveDateOption: null,
  effectiveDate: '',
  residentialAddress: { ...emptyAddress },
  mailingSameAsResidential: null,
  mailingAddress: { ...emptyAddress },
  notifyBcsc: true,
  notifyIcbc: null,
  icbc: { driversLicenseNumber: '', heightCm: '', weightKg: '', securityKeyword: '' },
})

/** Overlays saved draft values on the defaults so older drafts still yield a complete form. */
export function mergeDraftValues(saved: Record<string, unknown>): AddressChangeFormValues {
  const defaults = defaultFormValues()
  const section = <K extends 'residentialAddress' | 'mailingAddress' | 'icbc'>(key: K) => {
    const savedSection = (saved[key] as Record<string, unknown> | undefined) ?? {}
    // Drafts saved before the address was split into parts only have addressLineOne/Two.
    const legacy =
      key !== 'icbc' && typeof savedSection.addressLineOne === 'string' && !savedSection.streetName
        ? { streetName: savedSection.addressLineOne, unit: savedSection.addressLineTwo ?? '' }
        : {}
    return { ...defaults[key], ...legacy, ...savedSection }
  }
  return {
    ...defaults,
    ...(saved as Partial<AddressChangeFormValues>),
    residentialAddress: section('residentialAddress'),
    mailingAddress: section('mailingAddress'),
    icbc: section('icbc'),
    notifyBcsc: true,
  }
}

export type StepFields = readonly (keyof AddressChangeFormValues)[]

/** Fields validated on each page of the mailing address step (the question, then the address). */
export const mailingPageFields: readonly StepFields[] = [
  ['mailingSameAsResidential'],
  ['mailingAddress'],
]

/** Form fields validated when leaving each step. */
export const stepFields = (hasBirthdate: boolean): readonly StepFields[] => [
  ['collectionNoticeAcknowledged'],
  hasBirthdate ? [] : ['dateOfBirth'],
  ['effectiveDateOption', 'effectiveDate'],
  ['residentialAddress'],
  ['mailingSameAsResidential', 'mailingAddress'],
  ['notifyIcbc', 'icbc'],
  [],
]

/** True when no schema issue falls on the given fields, so the step can be left. */
export function areFieldsValid(values: AddressChangeFormValues, names: StepFields): boolean {
  if (names.length === 0) return true
  return !allIssues(values).some((issue) =>
    names.includes(issue.path[0] as keyof AddressChangeFormValues),
  )
}

/** Returns the values with each invalid leaf among `names` reset to its default, so only valid input is kept. */
export function withValidFieldsOnly(
  values: AddressChangeFormValues,
  names: StepFields,
): AddressChangeFormValues {
  const issues = allIssues(values)
  if (issues.length === 0) return values
  const defaults = defaultFormValues() as Record<string, unknown>
  const cleaned = structuredClone(values) as Record<string, unknown>
  for (const issue of issues) {
    const [root, ...rest] = issue.path as string[]
    if (!names.includes(root as keyof AddressChangeFormValues)) continue
    if (rest.length === 0) {
      cleaned[root] = defaults[root]
      continue
    }
    const target = cleaned[root] as Record<string, unknown>
    const fallback = defaults[root] as Record<string, unknown>
    target[rest[0]] = fallback[rest[0]]
  }
  return cleaned as AddressChangeFormValues
}

/** Street parts of an address, as split out by the geocoder. */
type StreetParts = {
  unit: string
  streetNumber: string
  streetName: string
  streetType: string
  streetDirection: string
}

const toApiAddress = (address: Partial<TokenAddress>) => ({
  country: address.country ?? '',
  addressLineOne: address.addressLineOne ?? '',
  addressLineTwo: address.addressLineTwo || undefined,
  locality: address.locality ?? '',
  region: address.region ?? '',
  postalCode: address.postalCode ?? '',
})

const formAddressToApi = (address: AddressChangeFormValues['residentialAddress']) => {
  const part = (value: string | undefined) => value?.trim() || undefined
  return {
    ...toApiAddress(toAddressLike(address)),
    unitNumber: part(address.unit),
    streetNumber: part(address.streetNumber),
    streetName: part(address.streetName),
    streetType: part(address.streetType),
    streetDirection: part(address.streetDirection),
  }
}

/** Maps form state to the POST /api/v1/address-change body. MSP is not offered yet, so it is never notified. */
export function toAddressChangeRequest(
  values: AddressChangeFormValues,
  user: UserSummary,
  idempotencyKey: string,
  oldParts?: Partial<StreetParts> | null,
) {
  const icbc = values.notifyIcbc
    ? {
        driversLicenseNumber: values.icbc.driversLicenseNumber.trim(),
        heightCm: Number(values.icbc.heightCm),
        weightKg: Number(values.icbc.weightKg),
        securityKeyword: values.icbc.securityKeyword.trim(),
      }
    : {}
  return {
    idempotencyKey,
    effectiveDate: resolveEffectiveDate(values),
    isBillingAddressSame: values.mailingSameAsResidential !== false,
    person: {
      firstName: user.firstName,
      lastName: user.lastName,
      dateOfBirth: values.dateOfBirth,
      emailAddress: user.email || undefined,
      ...icbc,
    },
    oldAddress: {
      ...toApiAddress(user.currentAddress ?? {}),
      bcscAddress: user.bcscAddress || undefined,
      unitNumber: oldParts?.unit || undefined,
      streetNumber: oldParts?.streetNumber || undefined,
      streetName: oldParts?.streetName || undefined,
      streetType: oldParts?.streetType || undefined,
      streetDirection: oldParts?.streetDirection || undefined,
    },
    newAddress: formAddressToApi(values.residentialAddress),
    mailingAddress:
      values.mailingSameAsResidential === false
        ? formAddressToApi(values.mailingAddress)
        : undefined,
    notificationIntent: {
      notifyBcsc: values.notifyBcsc,
      notifyIcbc: values.notifyIcbc === true,
      notifyMsp: false,
    },
  }
}
