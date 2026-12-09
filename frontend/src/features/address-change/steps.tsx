import type { FC } from 'react'
import { Controller, useController, type Control } from 'react-hook-form'
import { parseDate } from '@internationalized/date'
import {
  Button,
  Calendar,
  InlineAlert,
  Radio,
  RadioGroup,
} from '@bcgov/design-system-react-components'
import AddressFields from '@/components/common/AddressFields'
import CheckboxField from '@/components/common/CheckboxField'
import FormField from '@/components/common/FormField'
import FormSection from '@/components/common/FormSection'
import LoadingPanel from '@/components/common/LoadingPanel'
import type { UserSummary } from '@/auth/claims'
import type { AddressSuggestion } from '@/service/geocoder'
import { COLLECTION_NOTICE } from './collection-notice'
import { formatAddress, formatDate, PARTNER_NAMES, toAddressLike } from './format'
import IcbcLicenceDiagram from './IcbcLicenceDiagram'
import {
  addDaysIso,
  MAX_FUTURE_DAYS,
  resolveEffectiveDate,
  todayIso,
  type AddressChangeFormValues,
} from './schema'

type FormControl = Control<AddressChangeFormValues>

function yesNoValue(value: boolean | null, yes: string, no: string): string {
  if (value === null) return ''
  return value ? yes : no
}

const digitsOnly = (maxLength: number) => (value: string) =>
  value.replace(/\D/g, '').slice(0, maxLength)

export const CollectionNoticeStep: FC<{ control: FormControl }> = ({ control }) => (
  <FormSection
    description="Please read how your information will be collected and used."
    hideTitle
    title="Collection notice"
  >
    <div
      aria-label="Collection notice"
      className="collection-notice"
      role="region"
      // Scrollable regions must be keyboard focusable.
      tabIndex={0}
    >
      {COLLECTION_NOTICE.map((section) => (
        <div key={section.heading}>
          <h4>{section.heading}</h4>
          {section.body.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      ))}
    </div>
    <CheckboxField
      control={control}
      label="I have read and acknowledge the collection notice"
      name="collectionNoticeAcknowledged"
    />
  </FormSection>
)

export const ReviewInformationStep: FC<{
  control: FormControl
  user: UserSummary
}> = ({ control, user }) => (
  <FormSection
    description="Confirm the address we have on file."
    hideTitle
    title="Your current address"
  >
    <dl className="profile-details">
      <dt>Full name</dt>
      <dd>{user.displayName}</dd>
      <dt>Date of birth</dt>
      <dd>{user.birthdate ? formatDate(user.birthdate) : '—'}</dd>
      <dt>Email</dt>
      <dd>{user.email || '—'}</dd>
      <dt>Phone number</dt>
      <dd>{user.phoneNumber || '—'}</dd>
      <dt>Current address</dt>
      <dd>{formatAddress(user.currentAddress) || '—'}</dd>
    </dl>
    {!user.currentAddress && (
      <InlineAlert
        description="You must go to a Service BC office to provide an address before you are eligible to use the Address Change Service."
        role="alert"
        variant="danger"
      />
    )}
    {!user.birthdate && (
      <div className="field-grid">
        <FormField
          control={control}
          isRequired
          label="Date of birth"
          name="dateOfBirth"
          type="date"
        />
      </div>
    )}
  </FormSection>
)

const EffectiveDateOptions: FC<{ control: FormControl }> = ({ control }) => {
  const { field: option } = useController({ control, name: 'effectiveDateOption' })
  const { field: date } = useController({ control, name: 'effectiveDate' })
  const todayLabel = new Date().toLocaleDateString('en-US', {
    month: 'long',
    day: '2-digit',
    year: 'numeric',
  })
  return (
    <div className="radio-card-group">
      <RadioGroup
        aria-label="When should this address change take effect?"
        name={option.name}
        onChange={(value) => {
          option.onChange(value)
          date.onChange('')
        }}
        value={option.value ?? ''}
      >
        <Radio value="today">
          <strong>Today</strong>
          <br />
          Update my address effective today ({todayLabel})
        </Radio>
        <Radio value="future">
          <div className="effective-date-option">
            <div>
              <strong>A future date</strong>
              <br />
              Choose a future date (up to 30 days from today).
            </div>
            {option.value === 'future' && (
              <div className="effective-date-calendar">
                <Calendar
                  aria-label="Effective date"
                  maxValue={parseDate(addDaysIso(MAX_FUTURE_DAYS))}
                  minValue={parseDate(todayIso())}
                  onChange={(value) => date.onChange(value ? value.toString() : '')}
                  value={date.value ? parseDate(date.value) : null}
                />
              </div>
            )}
          </div>
        </Radio>
      </RadioGroup>
    </div>
  )
}
export const NewAddressStep: FC<{
  control: FormControl
  page: number
  residentialStreetType: string
  mailingStreetType: string
  residentialStreetDirection: string
  mailingStreetDirection: string
  onResidentialSelected: (suggestion: AddressSuggestion) => void
  onMailingSelected: (suggestion: AddressSuggestion) => void
}> = ({
  control,
  page,
  residentialStreetType,
  mailingStreetType,
  residentialStreetDirection,
  mailingStreetDirection,
  onResidentialSelected,
  onMailingSelected,
}) => {
  if (page === 2) {
    return (
      <>
        <div className="why-asking">
          <h4>Why we are asking</h4>
          <p>
            Some services may send documents by mail, so we need to know if your mailing address is
            different from your residential address.
          </p>
        </div>
        <Controller
          control={control}
          name="mailingSameAsResidential"
          render={({ field }) => (
            <div className="radio-card-group">
              <RadioGroup
                aria-label="Do you have a different mailing address?"
                name={field.name}
                onChange={(value) => field.onChange(value === 'same')}
                value={yesNoValue(field.value, 'same', 'different')}
              >
                <Radio value="same">
                  No, my mailing address is the same as my residential address.
                </Radio>
                <Radio value="different">Yes, use a different mailing address.</Radio>
              </RadioGroup>
            </div>
          )}
        />
      </>
    )
  }
  if (page === 3) {
    return (
      <>
        <p className="app-card-description">
          Enter the mailing address you want services to use for mail.
        </p>
        <AddressFields
          control={control}
          onAddressSelected={onMailingSelected}
          prefix="mailingAddress"
          searchLabel="Search for a BC mailing address"
          streetDirection={mailingStreetDirection}
          streetType={mailingStreetType}
        />
      </>
    )
  }
  if (page === 0) {
    return (
      <>
        <p className="app-card-description">
          Select the date you want your new address to take effect.
        </p>
        <EffectiveDateOptions control={control} />
      </>
    )
  }
  return (
    <>
      <p className="app-card-description">
        Search for your address in B.C. to automatically fill in the details.
      </p>
      <AddressFields
        control={control}
        onAddressSelected={onResidentialSelected}
        prefix="residentialAddress"
        searchLabel="Search for a BC address"
        streetDirection={residentialStreetDirection}
        streetType={residentialStreetType}
      />
    </>
  )
}

export const PartnersStep: FC<{
  control: FormControl
  notifyIcbc: boolean | null
}> = ({ control, notifyIcbc }) => (
  <>
    <FormSection hideTitle title="Partner details">
      <Controller
        control={control}
        name="notifyIcbc"
        render={({ field }) => (
          <div className="radio-card-group">
            <RadioGroup
              aria-label="Do you have a valid BC Driver’s License?"
              name={field.name}
              onChange={(value) => field.onChange(value === 'yes')}
              value={yesNoValue(field.value, 'yes', 'no')}
            >
              <Radio value="yes">Yes, I have a valid BC Driver’s License.</Radio>
              <Radio value="no">No, I do not have a valid BC Driver’s License.</Radio>
            </RadioGroup>
          </div>
        )}
      />
    </FormSection>
    {notifyIcbc === false && (
      <InlineAlert
        description="If you have a BCID photo card, please go to your local ICBC or Service BC office"
        variant="info"
      />
    )}
    {notifyIcbc === true && (
      <FormSection
        description="ICBC needs these details to match your record. Enter them exactly as they appear on your driver’s licence."
        title="ICBC requirements"
      >
        <div className="icbc-requirements">
          <div className="icbc-requirements-fields">
            <FormField
              autoComplete="off"
              control={control}
              format={digitsOnly(8)}
              isRequired
              label="Driver’s licence number"
              name="icbc.driversLicenseNumber"
            />
            <FormField
              control={control}
              description="As shown on your licence, in centimetres."
              format={digitsOnly(3)}
              isRequired
              label="Height"
              name="icbc.heightCm"
              suffix="cm"
            />
            <FormField
              control={control}
              description="As shown on your licence, in kilograms."
              format={digitsOnly(3)}
              isRequired
              label="Weight"
              name="icbc.weightKg"
              suffix="kg"
            />
            <FormField
              autoComplete="off"
              control={control}
              isRequired
              isSecret
              label="Security keyword"
              name="icbc.securityKeyword"
            />
          </div>
          <IcbcLicenceDiagram />
        </div>
      </FormSection>
    )}
  </>
)
type ReviewProps = {
  values: AddressChangeFormValues
  user: UserSummary
  onEdit: (step: number) => void
}

const ReviewSection: FC<{
  title: string
  step: number
  onEdit?: (step: number) => void
  rows: [string, string][]
}> = ({ title, step, onEdit, rows }) => (
  <FormSection title={title}>
    <dl className="details-list">
      {rows.map(([label, value]) => (
        <div className="details-row" key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
    {onEdit && (
      <Button onPress={() => onEdit(step)} size="small" variant="tertiary">
        Change<span className="visually-hidden"> {title.toLowerCase()}</span>
      </Button>
    )}
  </FormSection>
)

export const ReviewSubmitStep: FC<ReviewProps> = ({ values, user, onEdit }) => {
  const partners = [PARTNER_NAMES.BCSC, ...(values.notifyIcbc ? [PARTNER_NAMES.ICBC] : [])].join(
    ', ',
  )
  const dateOfBirth = user.birthdate || values.dateOfBirth
  return (
    <>
      <ReviewSection
        rows={[
          ['Name', user.displayName],
          ['Date of birth', formatDate(dateOfBirth)],
          ['Email', user.email || 'No email on file'],
          ['Current address', formatAddress(user.currentAddress) || 'No address on file'],
        ]}
        step={1}
        title="Your information"
      />
      <ReviewSection
        onEdit={onEdit}
        rows={[
          ['Effective date', formatDate(resolveEffectiveDate(values))],
          ['New residential address', formatAddress(toAddressLike(values.residentialAddress))],
          [
            'Mailing address',
            values.mailingSameAsResidential === false
              ? formatAddress(toAddressLike(values.mailingAddress))
              : 'Same as residential address',
          ],
        ]}
        step={2}
        title="New address"
      />
      <ReviewSection
        onEdit={onEdit}
        rows={[
          ['Services to notify', partners],
          ...(values.notifyIcbc
            ? ([
                ['Driverâ€™s licence number', values.icbc.driversLicenseNumber],
                ['Height', `${values.icbc.heightCm} cm`],
                ['Weight', `${values.icbc.weightKg} kg`],
                ['Security keyword', 'â€¢'.repeat(Math.max(values.icbc.securityKeyword.length, 4))],
              ] as [string, string][])
            : []),
        ]}
        step={5}
        title="Partner details"
      />
    </>
  )
}

export const SubmittingPanel: FC = () => (
  <LoadingPanel
    title="Submitting your requestâ€¦"
    description="Please wait. Do not close this page."
  />
)

const formatSubmittedAt = (date: Date): string =>
  `${date.toLocaleDateString('en-US', { month: 'long', day: '2-digit', year: 'numeric' })} at ${date.toLocaleTimeString(
    'en-US',
    { hour: '2-digit', minute: '2-digit', hour12: true },
  )}`

const CheckCircleIcon: FC = () => (
  <svg
    aria-hidden="true"
    className="result-alert-icon"
    fill="none"
    height="50"
    viewBox="0 0 24 24"
    width="50"
  >
    <circle cx="12" cy="12" r="10.5" stroke="currentColor" strokeWidth="1.5" />
    <path
      d="M7 12.5l3.2 3.2L17 8.8"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.5"
    />
  </svg>
)

const ErrorCircleIcon: FC = () => (
  <svg
    aria-hidden="true"
    className="result-alert-icon result-alert-icon-danger"
    fill="none"
    height="50"
    viewBox="0 0 24 24"
    width="50"
  >
    <circle cx="12" cy="12" r="10.5" stroke="currentColor" strokeWidth="1.5" />
    <path d="M12 7v6" stroke="currentColor" strokeLinecap="round" strokeWidth="1.5" />
    <circle cx="12" cy="16.5" fill="currentColor" r="1" />
  </svg>
)

type SubmissionResultProps = {
  onReturnHome: () => void
  referenceNumber?: string
} & (
  | { status: 'success'; submittedAt: Date }
  | {
      status: 'failed'
      failedAt: Date
      reason?: string
      canRetry?: boolean
      attempts?: number
      onRetry: () => void
      onEdit?: () => void
    }
)

export const SubmissionResultPanel: FC<SubmissionResultProps> = (props) => {
  const { referenceNumber, onReturnHome } = props
  const isSuccess = props.status === 'success'
  const repeatedFailure = props.status === 'failed' && (props.attempts ?? 1) >= 3
  return (
    <div className="step-card">
      <div className="step-card-body">
        <InlineAlert
          customIcon={isSuccess ? <CheckCircleIcon /> : <ErrorCircleIcon />}
          role={isSuccess ? 'status' : 'alert'}
          variant={isSuccess ? 'success' : 'danger'}
        >
          <span className="title result-alert-title">
            {isSuccess ? 'Your request has been received' : 'Your request failed unexpectedly'}
          </span>
          {referenceNumber && <p>Reference number: {referenceNumber}</p>}
          {props.status === 'success' && <p>Submitted on {formatSubmittedAt(props.submittedAt)}</p>}
          {props.status === 'failed' && <p>Failed on {formatSubmittedAt(props.failedAt)}</p>}
          {props.status === 'failed' && props.reason && <p>Reason: {props.reason}</p>}
        </InlineAlert>
        {props.status === 'failed' && (
          <div className="result-next-steps">
            <h4>What happens next?</h4>
            <ul>
              <li>Your information has been saved. Nothing was lost.</li>
              {props.canRetry !== false && (
                <li>
                  {repeatedFailure
                    ? 'Retrying has not worked yet. Please wait a while and try again later.'
                    : 'Select "Retry submission". Retrying is safe and will not create a duplicate request.'}
                </li>
              )}
              {props.onEdit && <li>Select "Edit details" to review and correct your answers.</li>}
              <li>Quote your reference number if you need to follow up about this request.</li>
            </ul>
            <InlineAlert variant="info">
              <strong>Your draft is saved. You can also return home and resume it later.</strong>
            </InlineAlert>
          </div>
        )}
        {props.status === 'success' && (
          <div className="result-next-steps">
            <h4>What happens next?</h4>
            <ul>
              <li>Your request will be sent to our service partners for processing.</li>
              <li>You can check the status of your request on the home page.</li>
            </ul>
            <InlineAlert variant="info">
              <strong>Timing may vary by service partner.</strong>
            </InlineAlert>
          </div>
        )}
      </div>
      <div className="form-actions">
        {props.status === 'success' ? (
          <Button onPress={onReturnHome}>Return home</Button>
        ) : (
          <>
            <Button onPress={onReturnHome} variant="tertiary">
              Return home
            </Button>
            {props.onEdit && (
              <Button onPress={props.onEdit} variant="secondary">
                Edit details
              </Button>
            )}
            {props.canRetry !== false && <Button onPress={props.onRetry}>Retry submission</Button>}
          </>
        )}
      </div>
    </div>
  )
}
