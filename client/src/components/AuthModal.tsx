import { LogOut, UserCheck, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, saveAuthSession } from '../lib/api';
import type { AuthUser } from '../types/match';

interface AuthModalProps {
  open: boolean;
  onClose(): void;
  onSuccess(user: AuthUser): void;
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [alreadyExists, setAlreadyExists] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      setAlreadyExists(false);
      setPassword('');
    }
  }, [open]);

  if (!open) return null;

  function switchMode(next: 'login' | 'signup') {
    setMode(next);
    setError(null);
    setAlreadyExists(false);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setAlreadyExists(false);
    try {
      const result =
        mode === 'signup'
          ? await api.signup({ email, password, name })
          : await api.login({ email, password });

      saveAuthSession(result.token, result.user);
      onSuccess(result.user);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setAlreadyExists(true);
        setError('Account already exists with this email. Please log in instead — do not sign up again.');
      } else {
        setError(err instanceof ApiError ? err.message : 'Authentication failed.');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="modal-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 id="auth-modal-title" style={{ margin: 0, fontSize: '1.1rem' }}>
            {mode === 'login' ? 'Sign In to Krikbuzz Live' : 'Create Fan Account'}
          </h2>
          <button
            type="button"
            className="pill-btn"
            onClick={onClose}
            aria-label="Close sign in dialog"
            style={{ padding: '6px 8px' }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button
            type="button"
            className={`pill-btn ${mode === 'login' ? 'pill-btn-primary' : ''}`}
            onClick={() => switchMode('login')}
          >
            Log In
          </button>
          <button
            type="button"
            className={`pill-btn ${mode === 'signup' ? 'pill-btn-primary' : ''}`}
            onClick={() => switchMode('signup')}
          >
            Sign Up
          </button>
        </div>

        {error && (
          <div className="alert-error" role="alert">
            <div>{error}</div>
            {alreadyExists && (
              <button
                type="button"
                className="pill-btn pill-btn-primary"
                style={{ marginTop: 8, padding: '5px 12px', fontSize: '0.78rem' }}
                onClick={() => switchMode('login')}
              >
                Switch to Log In →
              </button>
            )}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" style={{ display: 'block', fontSize: '0.8rem', marginBottom: 4 }}>
                Name
              </label>
              <input
                id="auth-name"
                className="text-input"
                style={{ width: '100%' }}
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Kashish"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" style={{ display: 'block', fontSize: '0.8rem', marginBottom: 4 }}>
              Email
            </label>
            <input
              id="auth-email"
              className="text-input"
              style={{ width: '100%' }}
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@example.com"
            />
          </div>

          <div>
            <label htmlFor="auth-password" style={{ display: 'block', fontSize: '0.8rem', marginBottom: 4 }}>
              Password
            </label>
            <input
              id="auth-password"
              className="text-input"
              style={{ width: '100%' }}
              type="password"
              minLength={6}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
            />
          </div>

          <button type="submit" className="pill-btn pill-btn-primary" disabled={loading} style={{ justifyContent: 'center', marginTop: 4 }}>
            {loading ? 'Please wait...' : mode === 'login' ? 'Log In' : 'Create Fan Account'}
          </button>
        </form>
      </div>
    </div>
  );
}

interface AccountModalProps {
  open: boolean;
  user: AuthUser | null;
  onClose(): void;
  onConfirmLogout(): void;
}

export function AccountModal({ open, user, onClose, onConfirmLogout }: AccountModalProps) {
  if (!open || !user) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
    >
      <div className="modal-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 id="account-modal-title" style={{ margin: 0, fontSize: '1.08rem', display: 'flex', alignItems: 'center', gap: 8 }}>
            <UserCheck size={18} color="var(--brand)" aria-hidden="true" />
            <span>Account Details</span>
          </h2>
          <button
            type="button"
            className="pill-btn"
            onClick={onClose}
            aria-label="Close account dialog"
            style={{ padding: '6px 8px' }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 8,
            background: 'var(--bg-surface)',
            border: '1px solid var(--border)',
            marginBottom: 16,
            fontSize: '0.88rem',
            lineHeight: 1.6,
          }}
        >
          <div>
            <strong>Name:</strong> {user.name}
          </div>
          <div>
            <strong>Email:</strong> {user.email}
          </div>
          <div>
            <strong>Role:</strong> {user.role === 'admin' ? 'Admin' : 'Fan'}
          </div>
        </div>

        <p style={{ margin: '0 0 14px', fontSize: '0.9rem', fontWeight: 600 }}>
          Are you sure you want to log out?
        </p>

        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="pill-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="pill-btn"
            onClick={() => {
              onConfirmLogout();
              onClose();
            }}
            style={{ background: '#e11d48', color: '#ffffff', borderColor: 'transparent' }}
          >
            <LogOut size={14} aria-hidden="true" />
            <span>Yes, Log Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
