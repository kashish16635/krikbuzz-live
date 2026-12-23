import { X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, ApiError, saveAuthSession } from '../lib/api';
import type { AuthUser } from '../types/match';

interface AuthModalProps {
  open: boolean;
  onClose(): void;
  onSuccess(user: AuthUser): void;
}

export function AuthModal({ open, onClose, onSuccess }: AuthModalProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result =
        mode === 'signup'
          ? await api.signup({ email, password, name })
          : await api.login({ email, password });

      saveAuthSession(result.token, result.user);
      onSuccess(result.user);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Authentication failed.');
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
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <h2 id="auth-modal-title" style={{ margin: 0, fontSize: '1.1rem' }}>
            {mode === 'signup' ? 'Join Krikbuzz Live' : 'Welcome Back'}
          </h2>
          <button
            type="button"
            className="pill-btn"
            onClick={onClose}
            aria-label="Close sign in dialog"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, marginBottom: 14 }}>
          <button
            type="button"
            className={`pill-btn ${mode === 'signup' ? 'pill-btn-primary' : ''}`}
            onClick={() => setMode('signup')}
          >
            Sign Up
          </button>
          <button
            type="button"
            className={`pill-btn ${mode === 'login' ? 'pill-btn-primary' : ''}`}
            onClick={() => setMode('login')}
          >
            Log In
          </button>
        </div>

        {error && <div className="alert-error">{error}</div>}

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
            {loading ? 'Please wait...' : mode === 'signup' ? 'Create Fan Account' : 'Log In'}
          </button>
        </form>
      </div>
    </div>
  );
}
