import React, { useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../../store/auth-store';
import { DEV_AUTH_MOCK } from '../../config';
import '../../design-system/tokens.css';
import { ValidationState } from '../../design-system/workflow-states';
import './login.css';

export const LoginScreen: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  /** Set when the password is a temporary one: the person has to choose their own to go on. */
  const [mustChoose, setMustChoose] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [repeatPassword, setRepeatPassword] = useState('');
  /** Set when a code has been sent: the person types it to finish signing in. */
  const [codeSent, setCodeSent] = useState<{ codeId: string; sentTo: string[] } | null>(null);
  const [code, setCode] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [bootstrapInput, setBootstrapInput] = useState('');
  const [advancedTab, setAdvancedTab] = useState<'oidc' | 'bootstrap'>('oidc');
  const [valError, setValError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [invalidField, setInvalidField] = useState<
    'email' | 'password' | 'newPassword' | 'code' | 'oidc' | 'bootstrap' | null
  >(null);
  const [activeAction, setActiveAction] = useState<'password' | 'oidc' | 'bootstrap' | null>(null);
  const busyRef = useRef(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const newPasswordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const oidcRef = useRef<HTMLTextAreaElement>(null);
  const bootstrapRef = useRef<HTMLTextAreaElement>(null);

  const { loginWithPassword, login, bootstrap, isLoading, error, clearError, sessionEnded } =
    useAuthStore();

  const resetFeedback = () => {
    setValError('');
    setInvalidField(null);
    setSuccessMsg('');
    clearError();
  };
  const failValidation = (
    field: 'email' | 'password' | 'newPassword' | 'code' | 'oidc' | 'bootstrap',
    message: string,
  ) => {
    setValError(message);
    setInvalidField(field);
    setSuccessMsg('');
    clearError();
    ({
      email: emailRef,
      password: passwordRef,
      newPassword: newPasswordRef,
      code: codeRef,
      oidc: oidcRef,
      bootstrap: bootstrapRef,
    })[field].current?.focus();
  };

  useEffect(() => {
    if (codeSent) codeRef.current?.focus();
  }, [codeSent]);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current || isLoading) return;
    if (!email.trim() || !password) {
      failValidation(
        !email.trim() ? 'email' : 'password',
        'Email/username and password are required',
      );
      return;
    }
    if (mustChoose) {
      const issue =
        newPassword.length < 8
          ? 'Your new password needs at least 8 characters'
          : newPassword === password
            ? 'Choose a password different from the temporary one'
            : newPassword !== repeatPassword
              ? 'The two new passwords are not the same'
              : '';
      if (issue) {
        failValidation('newPassword', issue);
        return;
      }
    }
    if (codeSent && !/^\d{6}$/.test(code.trim())) {
      failValidation('code', 'Enter the 6 numbers we sent you');
      return;
    }
    resetFeedback();
    busyRef.current = true;
    setActiveAction('password');

    try {
      if (codeSent)
        await loginWithPassword(email, password, undefined, {
          codeId: codeSent.codeId,
          code: code.trim(),
        });
      else if (mustChoose) await loginWithPassword(email, password, newPassword);
      else await loginWithPassword(email, password);
      setPassword('');
      setNewPassword('');
      setRepeatPassword('');
    } catch (problem) {
      const { status, signInCode, message } = (problem ?? {}) as {
        status?: number;
        message?: string;
        signInCode?: { codeId: string; sentTo: string[] };
      };
      if (signInCode) {
        // The new password was just saved, so the code goes in with that one.
        if (mustChoose) setPassword(newPassword);
        setMustChoose(false);
        setNewPassword('');
        setRepeatPassword('');
        setCode('');
        setCodeSent(signInCode);
      } else if (status === 428) setMustChoose(true);
      else if (codeSent && /no longer works/.test(message ?? '')) {
        setCodeSent(null);
        setCode('');
      }
      // 403 means the new password was saved but there is no role yet: start again with it.
      if (status === 403 && mustChoose) {
        setMustChoose(false);
        setPassword('');
        setNewPassword('');
        setRepeatPassword('');
      }
      // Everything else is handled by the store
    } finally {
      busyRef.current = false;
      setActiveAction(null);
    }
  };

  const handleOidcLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current || isLoading) return;
    if (!tokenInput.trim()) {
      failValidation('oidc', 'The sign-in token is needed');
      return;
    }
    resetFeedback();
    busyRef.current = true;
    setActiveAction('oidc');

    try {
      await login(tokenInput);
      setTokenInput('');
    } catch {
      // Handled by store
    } finally {
      busyRef.current = false;
      setActiveAction(null);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current || isLoading) return;
    if (!bootstrapInput.trim()) {
      failValidation('bootstrap', 'Bootstrap Statement JWS is required');
      return;
    }
    resetFeedback();
    busyRef.current = true;
    setActiveAction('bootstrap');

    try {
      await bootstrap(bootstrapInput);
      setSuccessMsg('Done. You can sign in now.');
      setBootstrapInput('');
    } catch {
      // Handled by store
    } finally {
      busyRef.current = false;
      setActiveAction(null);
    }
  };

  return (
    <main className="mn-login mn-login__container">
      <div className="mn-login__shell">
        <section className="mn-login__identity" aria-label="MonieNaija administration">
          <div className="one-login-brand">
            <span>
              MonieNaija <em>One</em>
            </span>
            <small>For MonieNaija staff</small>
          </div>
          <div className="one-login-message">
            <span className="one-login-rule" aria-hidden="true" />
            <p className="one-login-lead">
              One safe place
              <br />
              to run MonieNaija
            </p>
            <ul className="one-login-features">
              <li>
                <span aria-hidden="true">◇</span>Customers and agents
              </li>
              <li>
                <span aria-hidden="true">⇄</span>Transactions and money
              </li>
              <li>
                <span aria-hidden="true">⌑</span>Checks and approvals
              </li>
              <li>
                <span aria-hidden="true">▥</span>Daily figures
              </li>
            </ul>
          </div>
          <div className="one-login-art" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </div>
          <p className="mn-login__identity-note">What you see depends on your role.</p>
        </section>
        <section className="mn-login__card" aria-labelledby="admin-login-title">
          <header className="mn-login__intro">
            <h1 id="admin-login-title">Sign in to your workspace</h1>
            <p>Sign in to your MonieNaija One admin console</p>
          </header>

          {DEV_AUTH_MOCK && (
            <div className="mn-login__dev-banner">
              <span className="mn-login__dev-banner-title">Local development build</span>
              <p className="mn-login__dev-banner-text">
                For a disposable local database, follow the 11-role setup in{' '}
                <code>docs/admin-m2/windows-local-run.md</code>. These logins are only for testing.
              </p>
            </div>
          )}

          {sessionEnded && !valError && (
            <div className="mn-login__error-box" role="alert" id="admin-session-ended">
              <strong>You have been signed out</strong>
              <p>
                To keep your account safe, sign in again. Anything you had not sent was not saved.
              </p>
            </div>
          )}

          {!!valError && invalidField && (
            <ValidationState
              id="admin-login-error"
              issues={[
                {
                  field: {
                    email: 'Email or username',
                    password: 'Password',
                    newPassword: 'New password',
                    code: 'Sign-in code',
                    oidc: 'Sign-in token',
                    bootstrap: 'Bootstrap Statement JWS',
                  }[invalidField],
                  message: valError,
                  fieldId: {
                    email: 'admin-login-email',
                    password: 'admin-login-password',
                    newPassword: 'admin-login-new-password',
                    code: 'admin-login-code',
                    oidc: 'admin-oidc-token',
                    bootstrap: 'admin-bootstrap-token',
                  }[invalidField],
                },
              ]}
            />
          )}

          {!!error && !sessionEnded && !valError && (
            <div className="mn-login__error-box" role="alert" id="admin-login-error">
              {error}
            </div>
          )}

          {!!successMsg && (
            <div className="mn-login__success-box" role="status">
              {successMsg}
            </div>
          )}

          <form onSubmit={handleSignIn} className="mn-login__form">
            <div className="mn-login__input-group">
              <label className="mn-login__label" htmlFor="admin-login-email">
                Email or username
              </label>
              <input
                ref={emailRef}
                id="admin-login-email"
                aria-invalid={invalidField === 'email' || undefined}
                aria-describedby={invalidField === 'email' ? 'admin-login-error' : undefined}
                className="mn-login__input"
                type="text"
                autoComplete="username"
                placeholder={DEV_AUTH_MOCK ? 'super-admin@monienaija.local' : 'Staff email'}
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setMustChoose(false);
                  setCodeSent(null);
                  if (invalidField === 'email') {
                    setInvalidField(null);
                    setValError('');
                  }
                }}
                disabled={isLoading}
              />
            </div>

            <div className="mn-login__input-group">
              <label className="mn-login__label" htmlFor="admin-login-password">
                Password
              </label>
              <div className="one-login-password">
                <input
                  ref={passwordRef}
                  id="admin-login-password"
                  aria-invalid={invalidField === 'password' || undefined}
                  aria-describedby={invalidField === 'password' ? 'admin-login-error' : undefined}
                  className="mn-login__input"
                  type={passwordVisible ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="••••••••••••"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setMustChoose(false);
                    setCodeSent(null);
                    if (invalidField === 'password') {
                      setInvalidField(null);
                      setValError('');
                    }
                  }}
                  disabled={isLoading}
                />
                <button
                  type="button"
                  className="one-login-password-toggle"
                  aria-label={passwordVisible ? 'Hide password' : 'Show password'}
                  aria-pressed={passwordVisible}
                  onClick={() => setPasswordVisible((value) => !value)}
                  disabled={isLoading}
                >
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    aria-hidden="true"
                  >
                    <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                </button>
              </div>
            </div>

            {codeSent && (
              <div className="mn-login__input-group">
                <p role="status">
                  We sent a code to {codeSent.sentTo.join(' and ')}. It works for 10 minutes. If you
                  do not see it, look in your spam folder.
                </p>
                <label className="mn-login__label" htmlFor="admin-login-code">
                  Sign-in code
                </label>
                <input
                  ref={codeRef}
                  id="admin-login-code"
                  aria-invalid={invalidField === 'code' || undefined}
                  aria-describedby={invalidField === 'code' ? 'admin-login-error' : undefined}
                  className="mn-login__input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="6 numbers"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  disabled={isLoading}
                />
                <button
                  type="button"
                  className="mn-login__advanced-toggle"
                  disabled={isLoading}
                  onClick={() => {
                    setCodeSent(null);
                    setCode('');
                    resetFeedback();
                  }}
                >
                  Start again to get a new code
                </button>
              </div>
            )}
            {mustChoose && (
              <>
                <p role="status">
                  That was a temporary password. Choose your own now, and use it from here on.
                </p>
                <div className="mn-login__input-group">
                  <label className="mn-login__label" htmlFor="admin-login-new-password">
                    New password
                  </label>
                  <input
                    ref={newPasswordRef}
                    id="admin-login-new-password"
                    aria-invalid={invalidField === 'newPassword' || undefined}
                    aria-describedby={
                      invalidField === 'newPassword' ? 'admin-login-error' : undefined
                    }
                    className="mn-login__input"
                    type={passwordVisible ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={isLoading}
                  />
                </div>
                <div className="mn-login__input-group">
                  <label className="mn-login__label" htmlFor="admin-login-repeat-password">
                    New password again
                  </label>
                  <input
                    id="admin-login-repeat-password"
                    className="mn-login__input"
                    type={passwordVisible ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={repeatPassword}
                    onChange={(e) => setRepeatPassword(e.target.value)}
                    disabled={isLoading}
                  />
                </div>
              </>
            )}

            <button type="submit" disabled={isLoading} className="mn-login__submit-btn">
              {isLoading
                ? activeAction === 'password'
                  ? 'Signing in...'
                  : 'Please wait...'
                : codeSent
                  ? 'Finish signing in'
                  : mustChoose
                    ? 'Save and sign in'
                    : 'Sign In'}{' '}
              <span aria-hidden="true">→</span>
            </button>
          </form>

          <p className="mn-login__availability">
            Password sign-in works only where it has been switched on.
          </p>
          {DEV_AUTH_MOCK && (
            <div className="mn-login__advanced-section">
              <button
                type="button"
                className="mn-login__advanced-toggle"
                aria-expanded={showAdvanced}
                aria-controls={showAdvanced ? 'admin-advanced-options' : undefined}
                disabled={isLoading}
                onClick={() => {
                  if (showAdvanced) {
                    setTokenInput('');
                    setBootstrapInput('');
                  }
                  resetFeedback();
                  setShowAdvanced((prev) => !prev);
                }}
              >
                {showAdvanced
                  ? '▲ Hide advanced (engineering) options'
                  : '▼ Advanced: OIDC / Bootstrap (engineering only)'}
              </button>

              {showAdvanced && (
                <div id="admin-advanced-options">
                  <p className="mn-login__advanced-note">
                    Local engineering tools. Closing this section or switching tools clears typed
                    assertions.
                  </p>
                  <div
                    className="mn-login__tab-header"
                    role="group"
                    aria-label="Advanced authentication tools"
                  >
                    <button
                      type="button"
                      className={
                        advancedTab === 'oidc'
                          ? 'mn-login__tab-btn mn-login__tab-btn--active'
                          : 'mn-login__tab-btn'
                      }
                      aria-pressed={advancedTab === 'oidc'}
                      disabled={isLoading}
                      onClick={() => {
                        if (advancedTab !== 'oidc') {
                          setTokenInput('');
                          setBootstrapInput('');
                          resetFeedback();
                          setAdvancedTab('oidc');
                        }
                      }}
                    >
                      OIDC Ingress Login
                    </button>
                    <button
                      type="button"
                      className={
                        advancedTab === 'bootstrap'
                          ? 'mn-login__tab-btn mn-login__tab-btn--active'
                          : 'mn-login__tab-btn'
                      }
                      aria-pressed={advancedTab === 'bootstrap'}
                      disabled={isLoading}
                      onClick={() => {
                        if (advancedTab !== 'bootstrap') {
                          setTokenInput('');
                          setBootstrapInput('');
                          resetFeedback();
                          setAdvancedTab('bootstrap');
                        }
                      }}
                    >
                      Bootstrap Authority
                    </button>
                  </div>

                  {advancedTab === 'oidc' ? (
                    <form onSubmit={handleOidcLogin} className="mn-login__form">
                      <div className="mn-login__input-group">
                        <label className="mn-login__label" htmlFor="admin-oidc-token">
                          Signed sign-in token
                        </label>
                        <textarea
                          ref={oidcRef}
                          id="admin-oidc-token"
                          autoComplete="off"
                          spellCheck={false}
                          aria-invalid={invalidField === 'oidc' || undefined}
                          aria-describedby={
                            invalidField === 'oidc' ? 'admin-login-error' : undefined
                          }
                          className="mn-login__textarea"
                          placeholder="eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6Ii4uLg"
                          value={tokenInput}
                          onChange={(e) => {
                            setTokenInput(e.target.value);
                            if (invalidField === 'oidc') {
                              setInvalidField(null);
                              setValError('');
                            }
                          }}
                          disabled={isLoading}
                        />
                      </div>
                      <button type="submit" disabled={isLoading} className="mn-login__submit-btn">
                        {isLoading
                          ? activeAction === 'oidc'
                            ? 'Signing in…'
                            : 'Please wait...'
                          : 'Sign in'}
                      </button>
                    </form>
                  ) : (
                    <form onSubmit={handleBootstrap} className="mn-login__form">
                      <div className="mn-login__input-group">
                        <label className="mn-login__label" htmlFor="admin-bootstrap-token">
                          Finance Admin Bootstrap Statement (JWS)
                        </label>
                        <textarea
                          ref={bootstrapRef}
                          id="admin-bootstrap-token"
                          autoComplete="off"
                          spellCheck={false}
                          aria-invalid={invalidField === 'bootstrap' || undefined}
                          aria-describedby={
                            invalidField === 'bootstrap' ? 'admin-login-error' : undefined
                          }
                          className="mn-login__textarea"
                          placeholder="eyJhbGciOiJSUzI1NiIsImtpZCI6Ii4uLg"
                          value={bootstrapInput}
                          onChange={(e) => {
                            setBootstrapInput(e.target.value);
                            if (invalidField === 'bootstrap') {
                              setInvalidField(null);
                              setValError('');
                            }
                          }}
                          disabled={isLoading}
                        />
                      </div>
                      <button type="submit" disabled={isLoading} className="mn-login__submit-btn">
                        {isLoading
                          ? activeAction === 'bootstrap'
                            ? 'Consuming Statement...'
                            : 'Please wait...'
                          : 'Consume Bootstrap Statement'}
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
};
