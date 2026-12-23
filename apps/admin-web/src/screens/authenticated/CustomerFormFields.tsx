import React from 'react';

import { normalizeIsoCountryCode } from '../../../../../src/customer/customer-validation';
import { CountrySelect } from './CountrySelect';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export interface CustomerCountrySelectProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  allowEmpty?: boolean;
  required?: boolean;
  disabled?: boolean;
  showCallingCode?: boolean;
}

export const CustomerCountrySelect: React.FC<CustomerCountrySelectProps> = ({
  id,
  label,
  value,
  onChange,
  error,
  allowEmpty = false,
  required = false,
  disabled = false,
  showCallingCode = false,
}) => {
  const fieldId = text(id) || 'customer-country';
  const fieldLabel = text(label) || 'Country';
  const rawValue = text(value);
  const normalized = rawValue ? normalizeIsoCountryCode(rawValue) : null;
  // An unrecognised country code is never passed through as if it were a selected country.
  const selected = normalized ?? '';
  const invalidCountry = Boolean(rawValue) && normalized === null;
  const message = text(error) || (invalidCountry ? 'Select a valid country.' : '');
  const errorId = `${fieldId}-error`;
  return (
    <div className="cm-country-select-field">
      <label htmlFor={fieldId}>{fieldLabel}</label>
      <CountrySelect
        inputId={fieldId}
        name={fieldId}
        value={selected}
        onChange={onChange}
        required={required}
        clearable={allowEmpty}
        disabled={disabled}
        ariaLabel={fieldLabel}
        ariaDescribedBy={message ? errorId : undefined}
        ariaInvalid={Boolean(message)}
        showCallingCode={showCallingCode}
      />
      {message ? <CustomerFieldError id={errorId} message={message} /> : null}
    </div>
  );
};

export interface CustomerPhoneFieldProps {
  id: string;
  label: string;
  value: string;
  country: string;
  onChange: (value: string) => void;
  onCountryChange: (country: string) => void;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  autoComplete?: string;
  helpText?: string;
}

export const CustomerPhoneField: React.FC<CustomerPhoneFieldProps> = ({
  id,
  label,
  value,
  country,
  onChange,
  onCountryChange,
  error,
  required = false,
  disabled = false,
  autoComplete = 'tel',
  helpText,
}) => {
  const fieldId = text(id) || 'customer-phone';
  const fieldLabel = text(label) || 'Phone number';
  const countryId = `${fieldId}-country`;
  const inputId = `${fieldId}-number`;
  const errorId = `${fieldId}-error`;
  const message = text(error);
  const help = text(helpText);
  return (
    <div className="cm-phone-field">
      <CustomerCountrySelect
        id={countryId}
        label="Phone country"
        value={text(country)}
        onChange={onCountryChange}
        required
        disabled={disabled}
        showCallingCode
      />
      <div className="cm-phone-number-field">
        <label htmlFor={inputId}>
          {fieldLabel}
          {required && <span className="cm-required-indicator">Required</span>}
        </label>
        <input
          id={inputId}
          type="tel"
          value={typeof value === 'string' ? value : ''}
          onChange={(event) => onChange(event.target.value)}
          autoComplete={text(autoComplete) || 'tel'}
          placeholder="Local number or +country code"
          aria-invalid={Boolean(message)}
          aria-describedby={
            [message ? errorId : null, help ? `${fieldId}-help` : null].filter(Boolean).join(' ') ||
            undefined
          }
          aria-required={required}
          disabled={disabled}
        />
        {message ? <CustomerFieldError id={errorId} message={message} /> : null}
        {help ? (
          <small id={`${fieldId}-help`} className="cm-form-help">
            {help}
          </small>
        ) : null}
      </div>
    </div>
  );
};

export interface CustomerFieldErrorProps {
  id: string;
  message?: string;
}

export const CustomerFieldError: React.FC<CustomerFieldErrorProps> = ({ id, message }) => {
  const copy = text(message) || (message ? 'This field needs attention.' : '');
  return copy ? (
    <span id={text(id) || undefined} className="cm-field-error" role="alert">
      {copy}
    </span>
  ) : null;
};
