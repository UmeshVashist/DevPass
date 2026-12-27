import { useState, useEffect } from 'react';
import {
  Lock,
  Unlock,
  Eye,
  EyeOff,
  ShieldCheck,
  AlertCircle,
  LogOut,
  Mail,
  KeyRound,
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { encryptData, decryptData } from '@/lib/crypto';
import { useClerk, useUser, useSession } from '@clerk/nextjs';
import ThemeToggle from './ThemeToggle';

export default function MasterPasswordModal({
  records,
  onUnlock,
  onResetSuccess,
  isLoadingRecords,
}) {
  const { signOut } = useClerk();
  const { user } = useUser();
  const { session } = useSession();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [infoMessage, setInfoMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Forgot password & OTP states
  const [mode, setMode] = useState('unlock'); // 'unlock' | 'forgot'
  const [forgotStep, setForgotStep] = useState('send'); // 'send' | 'verify'
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [otpAlreadyVerified, setOtpAlreadyVerified] = useState(false);
  const [otpMethod, setOtpMethod] = useState('session'); // 'session' | 'email'
  const [resendCooldown, setResendCooldown] = useState(0);

  const registeredEmail = user?.primaryEmailAddress?.emailAddress || '';

  // Check if we need to set up a new master password (no verifier record exists)
  const verifierRecord = records?.find((r) => r.title === '__MASTER_VERIFIER__');
  const isNewUser = records !== null && !isLoadingRecords && !verifierRecord;

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setTimeout(() => setResendCooldown((c) => c - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendCooldown]);

  const saveRecoveryBackup = (masterPwd) => {
    fetch('/api/passwords/recovery-backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ masterPassword: masterPwd }),
    }).catch(() => {});
  };

  const handleUnlock = async (e) => {
    e.preventDefault();
    if (!password) return;
    setError('');
    setIsSubmitting(true);

    try {
      if (!verifierRecord) {
        throw new Error('Verifier record not found');
      }

      // Attempt to decrypt the verifier token
      const decrypted = decryptData(verifierRecord.password, password);
      if (decrypted === 'VERIFIED') {
        saveRecoveryBackup(password);
        onUnlock(password);
      } else {
        setError('Incorrect Master Password. Please try again.');
      }
    } catch (err) {
      setError('Incorrect Master Password. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setError('');

    if (!password) {
      setError('Master password is required.');
      return;
    }
    if (password.length < 6) {
      setError('Master password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      // Encrypt "VERIFIED" to serve as verification marker
      const encryptedVerifier = encryptData('VERIFIED', password);

      const verifierPayload = {
        id: 'master-verifier-id-' + Math.random().toString(36).substr(2, 9),
        title: '__MASTER_VERIFIER__',
        url: 'https://devpass.security',
        username: 'master-verifier',
        password: encryptedVerifier,
        isFavorite: false,
      };

      const res = await fetch('/api/passwords', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(verifierPayload),
      });

      if (!res.ok) {
        throw new Error('Failed to save verifier record');
      }

      saveRecoveryBackup(password);
      onUnlock(password);
    } catch (err) {
      setError('Failed to configure Master Password. Please check database connection.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenForgot = () => {
    setMode('forgot');
    setForgotStep('send');
    setError('');
    setInfoMessage('');
    setOtpCode('');
    setNewPassword('');
    setConfirmNewPassword('');
    setOtpAlreadyVerified(false);
  };

  const handleBackToUnlock = () => {
    setMode('unlock');
    setForgotStep('send');
    setError('');
    setInfoMessage('');
    setOtpCode('');
    setNewPassword('');
    setConfirmNewPassword('');
    setOtpAlreadyVerified(false);
  };

  const handleSendOtp = async (e) => {
    if (e) e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!session || !user) {
      setError('Clerk session not ready. Please wait a moment or reload.');
      return;
    }

    setIsSubmitting(true);
    try {
      // 1. Try direct Gmail SMTP OTP first (100% reliable inbox delivery)
      const smtpRes = await fetch('/api/passwords/send-otp', {
        method: 'POST',
      });
      const smtpData = await smtpRes.json().catch(() => ({}));

      if (smtpRes.ok && smtpData.success) {
        setOtpMethod('smtp');
        setOtpAlreadyVerified(false);
        setForgotStep('verify');
        setResendCooldown(30);
        setInfoMessage(`6-digit OTP sent to ${smtpData.email || registeredEmail}`);
        return;
      }

      if (smtpData.code !== 'SMTP_NOT_CONFIGURED') {
        setError(smtpData.error || 'Failed to send OTP to your Gmail.');
        return;
      }

      // 2. If SMTP is not configured yet, fall back to Clerk email_code
      const verification = await session.startVerification({ level: 'first_factor' });

      if (verification.status === 'complete') {
        setOtpAlreadyVerified(true);
        setForgotStep('verify');
        setInfoMessage('Your Clerk session is verified. Enter your new Master Password below.');
        return;
      }

      const emailFactor = verification.supportedFirstFactors?.find(
        (f) => f.strategy === 'email_code'
      );
      const emailAddressId = emailFactor?.emailAddressId || user.primaryEmailAddressId;

      if (emailFactor && emailAddressId) {
        const prep = await session.prepareFirstFactorVerification({
          strategy: 'email_code',
          emailAddressId,
        });

        if (prep?.status === 'complete') {
          setOtpAlreadyVerified(true);
          setForgotStep('verify');
          setInfoMessage('Your Clerk session is verified. Enter your new Master Password below.');
          return;
        }

        if (prep?.firstFactorVerification?.status === 'unverified') {
          setOtpMethod('session');
          setOtpAlreadyVerified(false);
          setForgotStep('verify');
          setResendCooldown(30);
          setInfoMessage(`6-digit OTP sent to ${registeredEmail}. Check Inbox & Spam folder.`);
          return;
        }
      }

      setError(smtpData.error || 'Gmail SMTP is not configured in .env.local.');
    } catch (err) {
      console.error('Failed to send OTP:', err);
      const clerkMsg =
        err?.errors?.[0]?.longMessage ||
        err?.errors?.[0]?.message ||
        err?.message ||
        'Failed to send OTP to your registered Gmail.';
      setError(clerkMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtpAndReset = async (e) => {
    e.preventDefault();
    setError('');
    setInfoMessage('');

    if (!otpAlreadyVerified && !otpCode.trim()) {
      setError('Please enter the OTP sent to your Gmail.');
      return;
    }
    if (!newPassword || newPassword.length < 6) {
      setError('New Master Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('New Master Passwords do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      let isClerkVerified = otpAlreadyVerified;

      if (!otpAlreadyVerified && otpMethod !== 'smtp') {
        if (otpMethod === 'email') {
          if (!user?.primaryEmailAddress) {
            throw new Error('Primary email address not found.');
          }
          const attempt = await user.primaryEmailAddress.attemptVerification({
            code: otpCode.trim(),
          });
          if (attempt?.verification?.status !== 'verified') {
            setError('Invalid OTP code. Please check your Gmail and try again.');
            setIsSubmitting(false);
            return;
          }
          isClerkVerified = true;
        } else {
          if (!session) {
            throw new Error('Clerk session expired. Please refresh and try again.');
          }
          const attempt = await session.attemptFirstFactorVerification({
            strategy: 'email_code',
            code: otpCode.trim(),
          });
          if (attempt.status !== 'complete') {
            setError('Invalid or incomplete OTP code. Please check your Gmail and try again.');
            setIsSubmitting(false);
            return;
          }
          isClerkVerified = true;
        }
      }

      const res = await fetch('/api/passwords/reset-master', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newMasterPassword: newPassword,
          otpCode: otpCode.trim(),
          clerkVerified: isClerkVerified,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to reset Master Password.');
      }

      if (onResetSuccess) {
        onResetSuccess(newPassword, data.records, data.preservedCount);
      } else {
        onUnlock(newPassword);
      }
    } catch (err) {
      console.error('OTP verify/reset failed:', err);
      const clerkMsg =
        err?.errors?.[0]?.longMessage ||
        err?.errors?.[0]?.message ||
        err?.message ||
        'OTP verification failed. Please try again.';
      setError(clerkMsg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isForgotMode = !isNewUser && mode === 'forgot';

  return (
    <div className="modal-backdrop">
      <div className="glass-card modal-content" style={{ position: 'relative' }}>
        <div className="glass-glare"></div>

        {/* Top bar with Theme Switcher */}
        <div
          style={{
            position: 'absolute',
            top: '1.25rem',
            right: '1.25rem',
            zIndex: 20,
          }}
        >
          <ThemeToggle size="small" />
        </div>

        <div
          style={{
            textAlign: 'center',
            marginBottom: '1.75rem',
            position: 'relative',
            zIndex: 10,
            paddingTop: '0.5rem',
          }}
        >
          <a
            href={
              process.env.NEXT_PUBLIC_LAUNCHER_URL
                ? `${process.env.NEXT_PUBLIC_LAUNCHER_URL}/dashboard`
                : 'https://devtech.cashms.in/dashboard'
            }
            style={{ textDecoration: 'none', display: 'inline-block', cursor: 'pointer' }}
            title="Go to DevTech Launcher Dashboard"
          >
            <div
              style={{
                display: 'inline-flex',
                padding: '1.1rem',
                borderRadius: '24px',
                background: 'var(--glass-bg)',
                border: '1px solid var(--glass-border-bright)',
                marginBottom: '1rem',
                boxShadow: 'var(--shadow-skeuo-raised)',
                transition: 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
              }}
            >
              <img
                src="https://jxechgirxrbrblyrrqmt.supabase.co/storage/v1/object/public/images/bb5b5ced-6b47-425c-aad2-065017342a96/1784962617063-account-recovery.png"
                alt="DevPass Logo"
                style={{ width: '38px', height: '38px', objectFit: 'contain', display: 'block' }}
              />
            </div>
          </a>
          <h2
            style={{
              fontSize: '1.6rem',
              fontWeight: '800',
              letterSpacing: '-0.025em',
              color: 'var(--text-primary)',
            }}
          >
            {isNewUser
              ? 'Set Master Password'
              : isForgotMode
              ? 'Forgot Master Password'
              : 'Unlock Your Vault'}
          </h2>
          <p
            style={{
              color: 'var(--text-secondary)',
              fontSize: '0.92rem',
              marginTop: '0.5rem',
              padding: '0 0.5rem',
              lineHeight: 1.5,
            }}
          >
            {isNewUser
              ? 'Create a master password to encrypt your database. Make sure to remember it.'
              : isForgotMode
              ? forgotStep === 'send'
                ? 'Verify your identity via OTP sent to your Clerk-registered Gmail to reset your Master Password.'
                : 'Enter the OTP sent to your Gmail and set a new Master Password.'
              : 'Enter your Master Password to decrypt your stored credentials locally.'}
          </p>
        </div>

        {isLoadingRecords ? (
          <div style={{ textAlign: 'center', padding: '2.5rem 0', color: 'var(--text-secondary)' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                border: '3px solid var(--glass-border)',
                borderTopColor: 'var(--accent-primary)',
                borderRadius: '50%',
                margin: '0 auto 1.25rem',
                animation: 'spin 1s linear infinite',
              }}
            ></div>
            <style jsx>{`
              @keyframes spin {
                to {
                  transform: rotate(360deg);
                }
              }
            `}</style>
            <span style={{ fontSize: '0.95rem', fontWeight: '500' }}>
              Connecting to secure vault storage...
            </span>
          </div>
        ) : isForgotMode ? (
          forgotStep === 'send' ? (
            <form onSubmit={handleSendOtp} style={{ position: 'relative', zIndex: 10 }}>
              {error && (
                <div
                  className="glass-card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    padding: '0.85rem 1.1rem',
                    marginBottom: '1.25rem',
                    background: 'rgba(239, 68, 68, 0.12)',
                    borderColor: 'rgba(239, 68, 68, 0.3)',
                    borderRadius: '14px',
                    color: '#ef4444',
                    fontSize: '0.88rem',
                    fontWeight: '500',
                  }}
                >
                  <AlertCircle size={18} style={{ flexShrink: 0 }} />
                  <span>{error}</span>
                </div>
              )}

              <div
                style={{
                  padding: '1rem 1.15rem',
                  borderRadius: '14px',
                  background: 'var(--input-bg)',
                  border: '1px solid var(--glass-border)',
                  boxShadow: 'var(--shadow-skeuo-inset)',
                  marginBottom: '1.5rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    backgroundColor: 'rgba(99, 102, 241, 0.12)',
                    color: 'var(--accent-primary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Mail size={18} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <span
                    style={{
                      display: 'block',
                      fontSize: '0.75rem',
                      fontWeight: '600',
                      color: 'var(--text-muted)',
                      textTransform: 'uppercase',
                      letterSpacing: '0.04em',
                    }}
                  >
                    Clerk Registered Gmail
                  </span>
                  <span
                    style={{
                      display: 'block',
                      fontSize: '0.92rem',
                      fontWeight: '700',
                      color: 'var(--text-primary)',
                      wordBreak: 'break-all',
                    }}
                  >
                    {registeredEmail || 'Loading email...'}
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button
                  type="button"
                  className="btn-raised"
                  onClick={handleBackToUnlock}
                  disabled={isSubmitting}
                  style={{ flex: 1, padding: '0.85rem' }}
                >
                  <ArrowLeft size={18} />
                  <span>Back</span>
                </button>
                <button
                  type="submit"
                  className="btn-raised btn-accent"
                  disabled={isSubmitting || !registeredEmail}
                  style={{ flex: 1.6, padding: '0.85rem' }}
                >
                  {isSubmitting ? (
                    <span>Sending OTP...</span>
                  ) : (
                    <>
                      <Mail size={18} />
                      <span>Send OTP to Gmail</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtpAndReset} style={{ position: 'relative', zIndex: 10 }}>
              {error && (
                <div
                  className="glass-card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    padding: '0.85rem 1.1rem',
                    marginBottom: '1.1rem',
                    background: 'rgba(239, 68, 68, 0.12)',
                    borderColor: 'rgba(239, 68, 68, 0.3)',
                    borderRadius: '14px',
                    color: '#ef4444',
                    fontSize: '0.88rem',
                    fontWeight: '500',
                  }}
                >
                  <AlertCircle size={18} style={{ flexShrink: 0 }} />
                  <span>{error}</span>
                </div>
              )}

              {infoMessage && (
                <div
                  className="glass-card"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.65rem',
                    padding: '0.85rem 1.1rem',
                    marginBottom: '1.1rem',
                    background: 'rgba(16, 185, 129, 0.12)',
                    borderColor: 'rgba(16, 185, 129, 0.3)',
                    borderRadius: '14px',
                    color: 'var(--accent-success)',
                    fontSize: '0.86rem',
                    fontWeight: '600',
                  }}
                >
                  <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
                  <span>{infoMessage}</span>
                </div>
              )}

              {!otpAlreadyVerified && (
                <div style={{ marginBottom: '1.1rem' }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: '0.45rem',
                    }}
                  >
                    <label
                      style={{
                        fontSize: '0.86rem',
                        fontWeight: '600',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      Enter Gmail OTP
                    </label>
                    <button
                      type="button"
                      onClick={() => handleSendOtp()}
                      disabled={resendCooldown > 0 || isSubmitting}
                      style={{
                        background: 'none',
                        border: 'none',
                        color:
                          resendCooldown > 0 ? 'var(--text-muted)' : 'var(--accent-primary)',
                        fontSize: '0.78rem',
                        fontWeight: '700',
                        cursor: resendCooldown > 0 ? 'default' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.25rem',
                      }}
                    >
                      <RefreshCw size={12} />
                      <span>
                        {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                      </span>
                    </button>
                  </div>
                  <div className="inset-input-wrapper">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      className="inset-input"
                      placeholder="Enter 6-digit OTP"
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\s/g, ''))}
                      disabled={isSubmitting}
                      autoFocus
                      style={{ letterSpacing: '0.2em', fontWeight: '700' }}
                    />
                  </div>
                </div>
              )}

              <div style={{ marginBottom: '1.1rem' }}>
                <label
                  style={{
                    display: 'block',
                    fontSize: '0.86rem',
                    fontWeight: '600',
                    color: 'var(--text-secondary)',
                    marginBottom: '0.45rem',
                  }}
                >
                  New Master Password
                </label>
                <div className="inset-input-wrapper">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    className="inset-input"
                    placeholder="Minimum 6 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    disabled={isSubmitting}
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '0.75rem',
                      cursor: 'pointer',
                      color: 'var(--text-secondary)',
                      display: 'flex',
                      alignItems: 'center',
                    }}
                    title={showNewPassword ? 'Hide password' : 'Show password'}
                  >
                    {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </div>

              <div style={{ marginBottom: '1.5rem' }}>
                <label
                  style={{
                    display: 'block',
                    fontSize: '0.86rem',
                    fontWeight: '600',
                    color: 'var(--text-secondary)',
                    marginBottom: '0.45rem',
                  }}
                >
                  Confirm New Master Password
                </label>
                <div className="inset-input-wrapper">
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    className="inset-input"
                    placeholder="Repeat new master password"
                    value={confirmNewPassword}
                    onChange={(e) => setConfirmNewPassword(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '0.75rem' }}>
                <button
                  type="button"
                  className="btn-raised"
                  onClick={handleBackToUnlock}
                  disabled={isSubmitting}
                  style={{ flex: 1, padding: '0.85rem' }}
                >
                  <ArrowLeft size={18} />
                  <span>Back</span>
                </button>
                <button
                  type="submit"
                  className="btn-raised btn-accent"
                  disabled={isSubmitting}
                  style={{ flex: 1.6, padding: '0.85rem' }}
                >
                  {isSubmitting ? (
                    <span>Resetting...</span>
                  ) : (
                    <>
                      <KeyRound size={18} />
                      <span>Verify &amp; Reset</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )
        ) : (
          <form
            onSubmit={isNewUser ? handleCreate : handleUnlock}
            style={{ position: 'relative', zIndex: 10 }}
          >
            {error && (
              <div
                className="glass-card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.65rem',
                  padding: '0.85rem 1.1rem',
                  marginBottom: '1.25rem',
                  background: 'rgba(239, 68, 68, 0.12)',
                  borderColor: 'rgba(239, 68, 68, 0.3)',
                  borderRadius: '14px',
                  color: '#ef4444',
                  fontSize: '0.88rem',
                  fontWeight: '500',
                }}
              >
                <AlertCircle size={18} style={{ flexShrink: 0 }} />
                <span>{error}</span>
              </div>
            )}

            <div style={{ marginBottom: '1.25rem' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginBottom: '0.5rem',
                }}
              >
                <label
                  style={{
                    fontSize: '0.88rem',
                    fontWeight: '600',
                    color: 'var(--text-secondary)',
                  }}
                >
                  Master Password
                </label>
                {!isNewUser && (
                  <button
                    type="button"
                    onClick={handleOpenForgot}
                    disabled={isSubmitting}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      cursor: 'pointer',
                      color: 'var(--accent-primary)',
                      fontSize: '0.82rem',
                      fontWeight: '700',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.3rem',
                    }}
                  >
                    <KeyRound size={13} />
                    <span>Forgot Password?</span>
                  </button>
                )}
              </div>
              <div className="inset-input-wrapper">
                <input
                  type={showPassword ? 'text' : 'password'}
                  className="inset-input"
                  placeholder={isNewUser ? 'Minimum 6 characters' : 'Enter master password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={isSubmitting}
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: '0.75rem',
                    cursor: 'pointer',
                    color: 'var(--text-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                  }}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </div>

            {isNewUser && (
              <div style={{ marginBottom: '1.75rem' }}>
                <label
                  style={{
                    display: 'block',
                    fontSize: '0.88rem',
                    fontWeight: '600',
                    color: 'var(--text-secondary)',
                    marginBottom: '0.5rem',
                  }}
                >
                  Confirm Master Password
                </label>
                <div className="inset-input-wrapper">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="inset-input"
                    placeholder="Repeat master password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    disabled={isSubmitting}
                  />
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1.75rem' }}>
              <button
                type="button"
                className="btn-raised"
                onClick={() => signOut()}
                style={{ flex: 1, padding: '0.85rem' }}
              >
                <LogOut size={18} />
                <span>Log Out</span>
              </button>
              <button
                type="submit"
                className="btn-raised btn-accent"
                disabled={isSubmitting}
                style={{ flex: 1.5, padding: '0.85rem' }}
              >
                {isSubmitting ? (
                  <span>Processing...</span>
                ) : (
                  <>
                    {isNewUser ? <ShieldCheck size={18} /> : <Unlock size={18} />}
                    <span>{isNewUser ? 'Initialize Vault' : 'Unlock Vault'}</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
