import type { Control, FieldValues, Path } from 'react-hook-form'
import { InlineAlert, TextField } from '@bcgov/design-system-react-components'
import AddressSearch from './AddressSearch'
import FormField from './FormField'
import SelectField from './SelectField'
import { formatPostalCode } from '@/utils/postal-code'
import type { AddressSuggestion } from '@/service/geocoder'

const STREET_TYPES = [
  'Ave',
  'Bay',
  'Blvd',
  'Cir',
  'Cl',
  'Cres',
  'Crt',
  'Dr',
  'Hwy',
  'Lane',
  'Pkwy',
  'Pl',
  'Rd',
  'Row',
  'Sq',
  'St',
  'Terr',
  'Trail',
  'Way',
].map((value) => ({ value, label: value }))

const STREET_DIRECTIONS = [
  { value: '', label: 'None' },
  ...['N', 'S', 'E', 'W', 'NE', 'NW', 'SE', 'SW'].map((value) => ({ value, label: value })),
]

type Props<T extends FieldValues> = {
  control: Control<T>
  /** Form path of the address object, e.g. `residentialAddress`. */
  prefix: string
  /** Label of the autocomplete search input. */
  searchLabel: string
  /** Current street type, kept selectable even when it is not in the standard list. */
  streetType?: string
  streetDirection?: string
  onAddressSelected: (suggestion: AddressSuggestion) => void
}

/** BC address page body: search, then editable address details bound to `${prefix}.{field}`. */
export default function AddressFields<T extends FieldValues>({
  control,
  prefix,
  searchLabel,
  streetType,
  streetDirection,
  onAddressSelected,
}: Props<T>) {
  const path = (field: string) => `${prefix}.${field}` as Path<T>
  const typeOptions =
    streetType && !STREET_TYPES.some((option) => option.value === streetType)
      ? [...STREET_TYPES, { value: streetType, label: streetType }]
      : STREET_TYPES
  const directionOptions =
    streetDirection && !STREET_DIRECTIONS.some((option) => option.value === streetDirection)
      ? [...STREET_DIRECTIONS, { value: streetDirection, label: streetDirection }]
      : STREET_DIRECTIONS
  return (
    <div className="address-page">
      <InlineAlert variant="info">
        <div>
          <span className="title" id="alert-title" style={{ fontWeight: 700 }}>
            Start typing your address and select it from the list. You can review and make changes
            before continuing. Suggested tips:
          </span>
        </div>
        <ul>
          <li>Use the civic address (house number and street name)</li>
        </ul>
      </InlineAlert>
      <AddressSearch description="" label={searchLabel} onSelect={onAddressSelected} />
      <hr className="address-divider" />
      <h4 className="address-details-heading">Address details</h4>
      <p className="app-card-description">
        Review the address details. Update any information if needed.
      </p>
      <div className="field-grid field-grid--three">
        <FormField control={control} label="Unit/suite (optional)" name={path('unit')} />
        <FormField
          autoComplete="off"
          control={control}
          isRequired
          label="Street number"
          name={path('streetNumber')}
        />
        <FormField
          autoComplete="address-line1"
          control={control}
          isRequired
          label="Street name"
          name={path('streetName')}
        />
      </div>
      <div className="field-grid field-grid--two">
        <SelectField
          control={control}
          isRequired
          label="Street type"
          name={path('streetType')}
          options={typeOptions}
        />
        <SelectField
          control={control}
          label="Street direction (optional)"
          name={path('streetDirection')}
          options={directionOptions}
        />
      </div>
      <div className="field-grid field-grid--three">
        <FormField
          autoComplete="address-level2"
          control={control}
          isRequired
          label="City"
          name={path('locality')}
        />
        <FormField
          autoComplete="postal-code"
          control={control}
          format={formatPostalCode}
          isRequired
          label="Postal code"
          name={path('postalCode')}
        />
        <TextField isDisabled label="Province" value="British Columbia" />
      </div>
    </div>
  )
}
