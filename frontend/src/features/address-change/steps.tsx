import type { FC } from 'react'
import { Controller, type Control } from 'react-hook-form'
import { Button, InlineAlert, Radio, RadioGroup } from '@bcgov/design-system-react-components'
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
import type { AddressChangeFormValues } from './schema'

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

export const ReviewInformationStep: FC<{ control: FormControl; user: UserSummary }> = ({
  control,
  user,
}) => (
  <FormSection
    description="Check that the information from your BC Services Card is correct."
    hideTitle
    title="Review your information"
  >
    <dl className="details-list">
      <dt>Name</dt>
      <dd>{user.displayName}</dd>
      {user.birthdate && (
        <>
          <dt>Date of birth</dt>
          <dd>{user.birthdate}</dd>
        </>
      )}
      <dt>Email</dt>
      <dd>{user.email || 'No email on file'}</dd>
      <dt>Current address</dt>
      <dd>{formatAddress(user.currentAddress) || 'No address on file'}</dd>
    </dl>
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
      <div className="field-grid field-grid--three">
        <FormField
          control={control}
          description="The date your new address takes effect."
          isRequired
          label="Effective date"
          name="effectiveDate"
          type="date"
        />
      </div>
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

export const PartnersStep: FC<{ control: FormControl; notifyIcbc: boolean | null }> = ({
  control,
  notifyIcbc,
}) => (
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
          ['Effective date', formatDate(values.effectiveDate)],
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

export const ConfirmationPanel: FC<{ requestId: string; onReturnHome: () => void }> = ({
  requestId,
  onReturnHome,
}) => (
  <div className="app-card centered-card" role="status">
    <h3>Your request has been submitted</h3>
    <p>Your request ID is:</p>
    <p className="request-id">{requestId}</p>
    <p>Keep this ID for your records. You can track progress from the home page.</p>
    <a
      href="/address-change"
      onClick={(event) => {
        event.preventDefault()
        onReturnHome()
      }}
    >
      Return to home
    </a>
  </div>
)
