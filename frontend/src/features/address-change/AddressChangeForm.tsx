import { useEffect, useRef, useState } from 'react'
import type { FC } from 'react'
import { useForm } from 'react-hook-form'
import { AlertBanner, Button } from '@bcgov/design-system-react-components'
import { useAuth } from '@/auth/auth-context'
import { zodResolver } from '@/utils/zod-resolver'
import { splitAddress, type AddressSuggestion } from '@/service/geocoder'
import { submitAddressChange, type AddressChangeRequestBody } from './api'
import {
  addressChangeFormSchema,
  areFieldsValid,
  defaultFormValues,
  mailingPageFields,
  mergeDraftValues,
  stepFields,
  toAddressChangeRequest,
  withValidFieldsOnly,
  type AddressChangeFormValues,
} from './schema'
import LastSaved from './LastSaved'
import StepIndicator from './StepIndicator'
import {
  CollectionNoticeStep,
  SubmissionResultPanel,
  NewAddressStep,
  PartnersStep,
  ReviewInformationStep,
  ReviewSubmitStep,
  SubmittingPanel,
} from './steps'
import { useRequestDraft } from './useRequestDraft'

export const STEP_LABELS = [
  'Collection notice',
  'Your current address',
  'Move date',
  'Residential address',
  'Mailing address',
  'Partner details',
  'Review and submit',
]
const LAST_STEP = STEP_LABELS.length - 1
const MAILING_STEP = 4
const STEP_TITLES = [
  'Collection notice',
  'Your current address',
  'When should this address change take effect?',
  'Enter your new residential address',
  'Do you have a different mailing address?',
  'Do you have a valid BC Driver’s License?',
  'Review your information',
]
const MAILING_ADDRESS_TITLE = 'Enter your mailing address'

type Failure = {
  failedAt: Date
  reason?: string
  canRetry: boolean
  canEdit?: boolean
}

type ProblemBody = {
  detail?: unknown
  message?: unknown
  errors?: Array<{ message?: unknown }>
}

// Reads RFC 9457 problem details (`detail`, `errors[].message`) and NestJS `message` responses.
const problemReason = (data: ProblemBody | undefined): string | undefined => {
  if (!data || typeof data !== 'object') return undefined
  const text = [data.detail, data.message].find(
    (value): value is string => typeof value === 'string' && value.length > 0,
  )
  const fieldMessages = Array.isArray(data.errors)
    ? data.errors.flatMap((e) => (typeof e?.message === 'string' ? [e.message] : []))
    : []
  if (!text) return fieldMessages.length ? fieldMessages.join('; ') : undefined
  return fieldMessages.length ? `${text} (${fieldMessages.join('; ')})` : text
}

export const describeFailure = (err: unknown): Omit<Failure, 'failedAt'> => {
  const response = (err as { response?: { status?: number; data?: ProblemBody } }).response
  const status = response?.status
  const detail = problemReason(response?.data)
  if (!response) {
    return {
      reason: 'We could not reach the service. Check your internet connection and try again.',
      canRetry: true,
    }
  }
  if (status === 401 || status === 403) {
    return {
      reason: 'Your session has expired. Sign in again to continue.',
      canRetry: false,
    }
  }
  if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
    return {
      reason: detail ?? 'Some of your details need correcting.',
      canRetry: false,
      canEdit: true,
    }
  }
  return {
    reason: detail ?? 'Our service is temporarily unavailable.',
    canRetry: true,
  }
}

type SaveError = {
  variant: 'danger' | 'warning'
  heading: string
  reason?: string
  sessionExpired?: boolean
}

const isAuthFailure = (err: unknown) => {
  const status = (err as { response?: { status?: number } }).response?.status
  return status === 401 || status === 403
}

const saveError = (
  err: unknown,
  heading: string,
  variant: SaveError['variant'] = 'danger',
): SaveError => {
  console.error('Draft save failed', err)
  return {
    variant,
    heading,
    reason: describeFailure(err).reason,
    sessionExpired: isAuthFailure(err),
  }
}

export type InitialDraft = {
  requestId?: string
  idempotencyKey: string
  step: number
  values: Record<string, unknown>
}

type Props = {
  initialDraft?: InitialDraft
  onDraftCreated?: (requestId: string) => void
  onSubmitted?: (requestId: string) => void
  onReturnHome?: () => void
  onCancel?: () => void
}

const AddressChangeForm: FC<Props> = ({
  initialDraft,
  onDraftCreated,
  onSubmitted,
  onReturnHome,
  onCancel,
}) => {
  const { user, signIn } = useAuth()
  const draft = useRequestDraft(initialDraft?.idempotencyKey)
  const draftAnnouncedRef = useRef(Boolean(initialDraft))
  const [step, setStep] = useState(() => Math.min(Math.max(initialDraft?.step ?? 0, 0), LAST_STEP))
  const [addressPage, setAddressPage] = useState(0)
  const [phase, setPhase] = useState<'editing' | 'submitting' | 'done' | 'failed'>('editing')
  const [requestId, setRequestId] = useState('')
  const [submittedAt, setSubmittedAt] = useState(() => new Date())
  const [failure, setFailure] = useState<Failure>({
    failedAt: new Date(),
    canRetry: true,
  })
  const [failureCount, setFailureCount] = useState(0)
  const draftIdRef = useRef(initialDraft?.requestId)
  const requestBodyRef = useRef<AddressChangeRequestBody | null>(null)
  const [error, setError] = useState<SaveError | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null)
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const { control, handleSubmit, watch, setValue, getValues, trigger, formState } =
    useForm<AddressChangeFormValues>({
      resolver: zodResolver(addressChangeFormSchema),
      mode: 'onChange',
      defaultValues: {
        ...(initialDraft ? mergeDraftValues(initialDraft.values) : defaultFormValues()),
        ...(user?.birthdate ? { dateOfBirth: user.birthdate } : {}),
      },
    })
  const mailingSame = watch('mailingSameAsResidential')
  const notifyIcbc = watch('notifyIcbc')
  const acknowledged = watch('collectionNoticeAcknowledged')
  const currentValues = watch()

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when the step or phase changes
  useEffect(() => {
    window.scrollTo({ top: 0 })
    headingRef.current?.focus({ preventScroll: true })
  }, [step, phase])

  // biome-ignore lint/correctness/useExhaustiveDependencies: capture the loaded draft once on mount
  useEffect(() => {
    if (initialDraft) setSavedSnapshot(JSON.stringify(getValues()))
  }, [])

  if (!user) return null
  const fields = stepFields(Boolean(user.birthdate))

  const fillAddress = (prefix: 'residentialAddress' | 'mailingAddress') => {
    return (suggestion: AddressSuggestion) => {
      const options = {
        shouldDirty: true,
        shouldValidate: formState.isSubmitted,
      }
      setValue(`${prefix}.unit`, suggestion.unit, options)
      setValue(`${prefix}.streetNumber`, suggestion.streetNumber, options)
      setValue(`${prefix}.streetName`, suggestion.streetName, options)
      setValue(`${prefix}.streetType`, suggestion.streetType, options)
      setValue(`${prefix}.streetDirection`, suggestion.streetDirection, options)
      setValue(`${prefix}.locality`, suggestion.locality, options)
      setValue(`${prefix}.postalCode`, '', options)
      setValue(`${prefix}.region`, 'BC', options)
      setValue(`${prefix}.country`, suggestion.country, options)
    }
  }

  const goTo = async (
    target: number,
    { blockOnFailure, page = 0 }: { blockOnFailure: boolean; page?: number },
  ) => {
    setError(null)
    setIsSaving(true)
    const snapshot = JSON.stringify(getValues())
    try {
      const savedId = await draft.save(target, getValues())
      draftIdRef.current = savedId
      setSavedSnapshot(snapshot)
      setLastSavedAt(new Date())
      if (!draftAnnouncedRef.current) {
        draftAnnouncedRef.current = true
        onDraftCreated?.(savedId)
      }
      setAddressPage(page)
      setStep(target)
    } catch (err) {
      if (blockOnFailure) {
        setError(saveError(err, 'We could not save your progress.'))
      } else {
        setError(saveError(err, 'Your last changes were not saved.', 'warning'))
        setAddressPage(page)
        setStep(target)
      }
    } finally {
      setIsSaving(false)
    }
  }

  const pageFields = step === MAILING_STEP ? mailingPageFields[addressPage] : fields[step]
  const lastMailingPage = mailingSame === false ? 1 : 0

  const next = async () => {
    const valid = pageFields.length === 0 || (await trigger([...pageFields]))
    if (!valid) return
    if (step === MAILING_STEP && addressPage < lastMailingPage) {
      await goTo(step, { blockOnFailure: true, page: addressPage + 1 })
    } else {
      await goTo(step + 1, { blockOnFailure: true })
    }
  }

  const back = () => {
    if (step === MAILING_STEP && addressPage > 0) {
      void goTo(step, { blockOnFailure: false, page: addressPage - 1 })
    } else if (step === MAILING_STEP + 1) {
      void goTo(MAILING_STEP, { blockOnFailure: false, page: lastMailingPage })
    } else {
      void goTo(step - 1, { blockOnFailure: false })
    }
  }

  const saveDraft = async () => {
    setError(null)
    setIsSaving(true)
    const values = getValues()
    const snapshot = JSON.stringify(values)
    try {
      const savedId = await draft.save(step, withValidFieldsOnly(values, fields[step]))
      draftIdRef.current = savedId
      setSavedSnapshot(snapshot)
      setLastSavedAt(new Date())
      if (!draftAnnouncedRef.current) {
        draftAnnouncedRef.current = true
        onDraftCreated?.(savedId)
      }
    } catch (err) {
      setError(saveError(err, 'We could not save your draft.'))
    } finally {
      setIsSaving(false)
    }
  }

  const firstInvalidStep = (errors: Record<string, unknown>) =>
    fields.findIndex((names) => names.some((name) => name in errors))

  // Retries resend the body built for the first attempt so a lookup failure can't alter the
  // payload; it is rebuilt only after the user returns to editing.
  const sendRequest = async (buildBody: () => Promise<AddressChangeRequestBody>) => {
    setError(null)
    setPhase('submitting')
    try {
      if (!requestBodyRef.current) requestBodyRef.current = await buildBody()
      const ack = await submitAddressChange(requestBodyRef.current)
      setRequestId(ack.requestId)
      setSubmittedAt(new Date())
      setPhase('done')
      onSubmitted?.(ack.requestId)
    } catch (err) {
      setFailure({ ...describeFailure(err), failedAt: new Date() })
      setFailureCount((count) => count + 1)
      setPhase('failed')
    }
  }

  const retry = () => {
    const body = requestBodyRef.current
    if (body) void sendRequest(async () => body)
  }

  const submit = handleSubmit(
    async (values) => {
      requestBodyRef.current = null
      await sendRequest(async () => {
        const oldParts = user.currentAddress ? await splitAddress(user.currentAddress) : null
        return toAddressChangeRequest(values, user, draft.idempotencyKey, oldParts)
      })
    },
    (errors) => {
      const target = firstInvalidStep(errors as Record<string, unknown>)
      if (target >= 0 && target !== step) {
        setAddressPage(
          target === MAILING_STEP
            ? Math.max(
                mailingPageFields.findIndex((names) => names.some((name) => name in errors)),
                0,
              )
            : 0,
        )
        setStep(target)
      }
    },
  )

  if (phase === 'submitting') return <SubmittingPanel />
  if (phase === 'failed') {
    return (
      <SubmissionResultPanel
        attempts={failureCount}
        canRetry={failure.canRetry}
        failedAt={failure.failedAt}
        onEdit={
          failure.canEdit
            ? () => {
                requestBodyRef.current = null
                setPhase('editing')
              }
            : undefined
        }
        onRetry={retry}
        onReturnHome={() => onReturnHome?.()}
        reason={failure.reason}
        referenceNumber={draftIdRef.current}
        status="failed"
      />
    )
  }
  if (phase === 'done') {
    return (
      <SubmissionResultPanel
        onReturnHome={() => onReturnHome?.()}
        referenceNumber={requestId}
        status="success"
        submittedAt={submittedAt}
      />
    )
  }

  const onFormSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (isSaving) return
    if (step === LAST_STEP) void submit()
    else if (step !== 0 || acknowledged) void next()
  }

  return (
    <form aria-label="Address change request" noValidate onSubmit={onFormSubmit}>
      {step > 1 && (
        <StepIndicator
          current={step - 2}
          isDisabled={isSaving}
          onSelect={(target) => void goTo(target + 2, { blockOnFailure: false })}
          steps={STEP_LABELS.slice(2)}
        />
      )}
      <div className="step-card">
        <div className="step-card-body">
          <h3 className="step-heading" ref={headingRef} tabIndex={-1}>
            {step === MAILING_STEP && addressPage === 1 ? MAILING_ADDRESS_TITLE : STEP_TITLES[step]}
          </h3>

          {step === 0 && <CollectionNoticeStep control={control} />}
          {step === 1 && <ReviewInformationStep control={control} user={user} />}
          {step >= 2 && step <= MAILING_STEP && (
            <NewAddressStep
              control={control}
              mailingStreetDirection={currentValues.mailingAddress.streetDirection}
              mailingStreetType={currentValues.mailingAddress.streetType}
              residentialStreetDirection={currentValues.residentialAddress.streetDirection}
              onMailingSelected={fillAddress('mailingAddress')}
              onResidentialSelected={fillAddress('residentialAddress')}
              page={step === MAILING_STEP ? step - 2 + addressPage : step - 2}
              residentialStreetType={currentValues.residentialAddress.streetType}
            />
          )}
          {step === 5 && <PartnersStep control={control} notifyIcbc={notifyIcbc} />}
          {step === 6 && (
            <ReviewSubmitStep
              onEdit={(target) => void goTo(target, { blockOnFailure: false })}
              user={user}
              values={getValues()}
            />
          )}

          {error && (
            <div className="form-alert" role="alert">
              <AlertBanner onClose={() => setError(null)} variant={error.variant}>
                <strong>{error.heading}</strong> {error.reason ?? 'Please try again.'}
                {error.sessionExpired && (
                  <>
                    {' '}
                    <button className="link-button" onClick={() => void signIn()} type="button">
                      Sign in
                    </button>
                  </>
                )}
              </AlertBanner>
            </div>
          )}
        </div>

        <div className="form-actions">
          {step > 0 && (
            <div className="form-actions-start">
              <Button isDisabled={isSaving} onPress={back} variant="tertiary">
                Back
              </Button>
              {step > 1 && <LastSaved savedAt={lastSavedAt} />}
            </div>
          )}
          {onCancel && step === 0 && (
            <Button onPress={onCancel} variant="tertiary">
              Cancel
            </Button>
          )}
          {step < LAST_STEP ? (
            <>
              {step > 1 && (
                <Button
                  isDisabled={isSaving || JSON.stringify(currentValues) === savedSnapshot}
                  onPress={() => void saveDraft()}
                  variant="secondary"
                >
                  Save draft
                </Button>
              )}
              <Button
                isDisabled={
                  isSaving ||
                  !areFieldsValid(currentValues, pageFields) ||
                  (step === 1 && !user.currentAddress)
                }
                onPress={() => void next()}
              >
                Continue
              </Button>
            </>
          ) : (
            <Button isDisabled={isSaving} type="submit">
              Continue
            </Button>
          )}
        </div>
      </div>
    </form>
  )
}

export default AddressChangeForm
