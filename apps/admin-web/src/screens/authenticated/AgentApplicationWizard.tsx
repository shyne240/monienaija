import React, { useEffect, useRef, useState } from 'react';

import { plainWords } from '../../utils/plain-words';

export interface AgentWizardForm {
  applicantReference: string;
  agentClassId: string;
  businessName: string;
  contactEmail: string;
  contactPersonName: string;
  contactPhone: string;
  businessAddress: string;
  city: string;
  state: string;
  registrationNumber: string;
  kycDocumentReference: string;
  notes: string;
  classInformation: Record<string, string>;
  documentEvidence: Record<string, string>;
}

const STEPS = ['Business', 'Contact person', 'Shop address', 'Documents', 'Check and submit'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE = /^(?:\+?234|0)?[789]\d{9}$/;
const STATES =
  'Abia,Adamawa,Akwa Ibom,Anambra,Bauchi,Bayelsa,Benue,Borno,Cross River,Delta,Ebonyi,Edo,Ekiti,Enugu,FCT Abuja,Gombe,Imo,Jigawa,Kaduna,Kano,Katsina,Kebbi,Kogi,Kwara,Lagos,Nasarawa,Niger,Ogun,Ondo,Osun,Oyo,Plateau,Rivers,Sokoto,Taraba,Yobe,Zamfara'.split(
    ',',
  );
const words = (key: string) => plainWords(key.replace(/[\s-]+/g, '_').toUpperCase());

/** What is still missing or wrong on one step, in the words staff see. */
export function agentStepProblem(
  step: number,
  form: AgentWizardForm,
  requiredInfo: string[],
  requiredDocs: string[],
): string {
  const filled = (value: string | undefined) => Boolean(value?.trim());
  if (step === 0) {
    if (!filled(form.businessName)) return 'Enter the business name.';
    if (!filled(form.agentClassId)) return 'Choose the agent class.';
  }
  if (step === 1) {
    if (!filled(form.contactPersonName)) return 'Enter the owner’s full name.';
    if (!PHONE.test(form.contactPhone.replace(/[\s()-]/g, '')))
      return 'Enter a Nigerian mobile number, for example 0803 123 4567.';
    if (!EMAIL.test(form.contactEmail.trim())) return 'Enter an email address.';
  }
  if (step === 2 && !filled(form.businessAddress)) return 'Enter the shop address.';
  if (step === 3) {
    if (!filled(form.kycDocumentReference)) return 'Enter the ID document number.';
    const info = requiredInfo.find((key) => !filled(form.classInformation[key]));
    if (info) return `Enter ${words(info).toLowerCase()}.`;
    const doc = requiredDocs.find((key) => !filled(form.documentEvidence[key]));
    if (doc) return `Enter the ${words(doc).toLowerCase()} number.`;
  }
  return '';
}

interface Props {
  form: AgentWizardForm;
  onChange: (change: Partial<AgentWizardForm>) => void;
  classes: Array<{ id: string; name: string; code: string }>;
  classesLoading: boolean;
  requiredInfo: string[];
  requiredDocs: string[];
  /** Reference of the saved draft being edited, or null before the first save. */
  savedReference: string | null;
  busy: boolean;
  locked: boolean;
  error: string;
  confirmingExit: boolean;
  onSave: () => void;
  onSubmit: (event: React.FormEvent) => void;
  onClose: () => void;
  onKeepEditing: () => void;
  onDiscard: () => void;
}

/** Registering an agent, one short step at a time: the same shape as registering a customer. */
export const AgentApplicationWizard: React.FC<Props> = ({
  form,
  onChange,
  classes,
  classesLoading,
  requiredInfo,
  requiredDocs,
  savedReference,
  busy,
  locked,
  error,
  confirmingExit,
  onSave,
  onSubmit,
  onClose,
  onKeepEditing,
  onDiscard,
}) => {
  const [step, setStep] = useState(0);
  const [problem, setProblem] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const chosenClass = classes.find((item) => item.id === form.agentClassId);

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0 });
  }, [step]);

  const goTo = (next: number) => {
    setProblem('');
    setStep(next);
  };
  const next = () => {
    const found = agentStepProblem(step, form, requiredInfo, requiredDocs);
    if (found) setProblem(found);
    else goTo(step + 1);
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (step < STEPS.length - 1) {
      next();
      return;
    }
    for (let index = 0; index < STEPS.length - 1; index += 1) {
      const found = agentStepProblem(index, form, requiredInfo, requiredDocs);
      if (found) {
        setStep(index);
        setProblem(found);
        return;
      }
    }
    onSubmit(event);
  };

  const field = (
    label: string,
    key: Exclude<keyof AgentWizardForm, 'classInformation' | 'documentEvidence'>,
    options: {
      optional?: boolean;
      type?: string;
      placeholder?: string;
      hint?: string;
      wide?: boolean;
      list?: string;
    } = {},
  ) => (
    <label className={options.wide ? 'agent-wizard__wide' : undefined}>
      {label}
      {options.optional ? <span className="cm-optional-indicator">Optional</span> : null}
      <input
        type={options.type ?? 'text'}
        value={form[key]}
        maxLength={320}
        placeholder={options.placeholder}
        list={options.list}
        aria-required={!options.optional}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
      {options.hint ? <small className="agent-wizard__hint">{options.hint}</small> : null}
    </label>
  );
  const evidence = (group: 'classInformation' | 'documentEvidence', key: string, suffix = '') => (
    <label key={`${group}-${key}`}>
      {words(key)}
      {suffix}
      <input
        value={form[group][key] ?? ''}
        aria-required
        onChange={(event) => onChange({ [group]: { ...form[group], [key]: event.target.value } })}
      />
    </label>
  );
  const answers: Array<[string, number, string]> = [
    ['Business name', 0, form.businessName],
    ['Agent class', 0, chosenClass?.name ?? ''],
    ['CAC number', 0, form.registrationNumber],
    ['Owner', 1, form.contactPersonName],
    ['Phone number', 1, form.contactPhone],
    ['Email', 1, form.contactEmail],
    [
      'Shop address',
      2,
      [form.businessAddress, form.city, form.state].filter((part) => part.trim()).join(', '),
    ],
    ['ID document number', 3, form.kycDocumentReference],
    ...requiredInfo.map((key): [string, number, string] => [
      words(key),
      3,
      form.classInformation[key] ?? '',
    ]),
    ...requiredDocs.map((key): [string, number, string] => [
      `${words(key)} number`,
      3,
      form.documentEvidence[key] ?? '',
    ]),
    ['Notes', 3, form.notes],
  ];

  return (
    <section
      className="cm-create-panel cm-registration-wizard agent-wizard"
      aria-label="Register an agent"
    >
      <div className="cm-wizard-heading">
        <div>
          <p className="cm-360-crumbs">Agents / Register an agent · {STEPS[step]}</p>
          <h2 ref={heading} tabIndex={-1}>
            Register an agent · {STEPS[step]}
          </h2>
          <p>Another staff member approves the application before the agent can work.</p>
        </div>
        <button
          type="button"
          className="cm-button cm-button-secondary"
          disabled={busy}
          onClick={onClose}
        >
          Close
        </button>
      </div>
      <ol className="cm-wizard-stepper" aria-label="Registration progress">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={index === step ? 'is-active' : index < step ? 'is-visited' : ''}
            aria-current={index === step ? 'step' : undefined}
          >
            <span>{index < step ? '✓' : index + 1}</span>
            <small>{label}</small>
          </li>
        ))}
      </ol>
      {error ? (
        <div className="cm-error cm-wizard-message" role="alert">
          {error}
        </div>
      ) : null}
      {confirmingExit ? (
        <div className="cm-registration-exit" role="group" aria-label="Leave registration">
          <strong>Leave without saving?</strong>
          <p>What you typed since the last save will be lost.</p>
          <div className="cm-actions-row">
            <button type="button" className="cm-button cm-button-primary" onClick={onKeepEditing}>
              Keep editing
            </button>
            <button type="button" className="cm-button cm-button-secondary" onClick={onDiscard}>
              Leave
            </button>
          </div>
        </div>
      ) : null}
      <div className="cm-wizard-split">
        <aside className="cm-card cm-draft-context" aria-label="This application">
          <h3>This application</h3>
          <dl className="cm-detail-grid">
            <div>
              <dt>Business</dt>
              <dd>{form.businessName || 'Not entered yet'}</dd>
            </div>
            <div>
              <dt>Agent code</dt>
              <dd>{form.applicantReference || 'Given when saved'}</dd>
            </div>
            <div>
              <dt>Saved</dt>
              <dd>{savedReference ? 'Yes, as a draft' : 'Not yet'}</dd>
            </div>
          </dl>
        </aside>
        <fieldset className="cm-wizard-content" disabled={busy || confirmingExit}>
          <form className="cm-wizard-form" noValidate onSubmit={submit} aria-label="Agent details">
            <h3>{STEPS[step]}</h3>
            <div className="cm-wizard-field-grid" hidden={step !== 0}>
              {field('Business name', 'businessName', {
                wide: true,
                placeholder: 'The name on the shop',
              })}
              <label>
                Agent class
                <select
                  value={form.agentClassId}
                  aria-required
                  onChange={(event) => onChange({ agentClassId: event.target.value })}
                >
                  <option value="">
                    {classesLoading ? 'Loading classes…' : 'Choose an agent class'}
                  </option>
                  {classes.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                <small className="agent-wizard__hint">
                  {!classesLoading && classes.length === 0
                    ? 'There are no active agent classes yet. Create one under Agent classes first.'
                    : 'The class sets the services, fees and limits this agent gets.'}
                </small>
              </label>
              {field('CAC number', 'registrationNumber', {
                optional: true,
                placeholder: 'For example RC123456',
              })}
            </div>
            <div className="cm-wizard-field-grid" hidden={step !== 1}>
              {field('Owner’s full name', 'contactPersonName', { wide: true })}
              {field('Phone number', 'contactPhone', {
                type: 'tel',
                placeholder: '0803 123 4567',
              })}
              {field('Email', 'contactEmail', { type: 'email', placeholder: 'name@example.com' })}
            </div>
            <div className="cm-wizard-field-grid" hidden={step !== 2}>
              {field('Shop address', 'businessAddress', {
                wide: true,
                placeholder: 'Number and street',
              })}
              {field('Town or city', 'city', { optional: true })}
              {field('State', 'state', { optional: true, list: 'agent-wizard-states' })}
              <datalist id="agent-wizard-states">
                {STATES.map((state) => (
                  <option key={state} value={state} />
                ))}
              </datalist>
            </div>
            <div className="cm-wizard-field-grid" hidden={step !== 3}>
              {field('ID document number', 'kycDocumentReference', {
                wide: true,
                hint: 'The number on the owner’s ID card, passport or licence that you checked.',
              })}
              {requiredInfo.map((key) => evidence('classInformation', key))}
              {requiredDocs.map((key) => evidence('documentEvidence', key, ' number'))}
              {field('Notes', 'notes', { optional: true, wide: true })}
            </div>
            <dl className="agent-wizard__check" hidden={step !== 4}>
              {answers
                .filter(([, , value]) => value.trim())
                .map(([label, from, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                    <button type="button" onClick={() => goTo(from)} aria-label={`Change ${label}`}>
                      Change
                    </button>
                  </div>
                ))}
            </dl>
            {problem ? (
              <p className="cm-error" role="alert">
                {problem}
              </p>
            ) : null}
            <div className="cm-actions-row">
              {step > 0 ? (
                <button
                  type="button"
                  className="cm-button cm-button-secondary"
                  onClick={() => goTo(step - 1)}
                >
                  Back
                </button>
              ) : null}
              <button
                type="button"
                className="cm-button cm-button-secondary"
                disabled={locked}
                onClick={() => {
                  const missing = agentStepProblem(0, form, [], []);
                  if (missing) {
                    goTo(0);
                    setProblem(missing);
                  } else onSave();
                }}
              >
                {busy ? 'Saving…' : 'Save draft'}
              </button>
              <button type="submit" className="cm-button cm-button-primary" disabled={locked}>
                {step < STEPS.length - 1
                  ? 'Continue'
                  : busy
                    ? 'Submitting…'
                    : 'Submit for approval'}
              </button>
            </div>
          </form>
        </fieldset>
      </div>
    </section>
  );
};
