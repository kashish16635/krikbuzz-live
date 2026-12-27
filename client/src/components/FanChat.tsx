import { Send } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';
import type { AuthUser, ChatMessage } from '../types/match';

interface FanChatProps {
  matchId: string;
  messages: ChatMessage[];
  user: AuthUser | null;
  onRequireAuth(): void;
  onMessageAccepted(msg: ChatMessage): void;
}

export function FanChat({
  matchId,
  messages,
  user,
  onRequireAuth,
  onMessageAccepted,
}: FanChatProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const { message } = await api.postChat(matchId, trimmed);
      setText('');
      onMessageAccepted(message);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError(`Blocked by moderation (422): ${err.message}`);
        } else if (err.status === 429) {
          setError(`Slow down (429): ${err.message}`);
        } else {
          setError(err.message);
        }
      } else {
        setError('Could not send message.');
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-label="Realtime fan chat">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: '0.98rem' }}>Fan Chat</h2>
        <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
          Moderated · 5 msgs / 10s
        </span>
      </div>

      {error && (
        <div className="alert-error" role="alert">
          {error}
        </div>
      )}

      <div className="chat-box" aria-live="polite">
        {messages.length === 0 ? (
          <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', margin: '14px 0' }}>
            No messages yet — cheer for your team!
          </p>
        ) : (
          messages.map((m) => (
            <div className="chat-bubble" key={m.id}>
              <div className="chat-author">
                {m.userName}
                {m.userRole === 'admin' ? ' · Admin' : ''}
              </div>
              <div style={{ fontSize: '0.88rem' }}>{m.text}</div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>

      <form className="input-row" onSubmit={(e) => void handleSubmit(e)}>
        <label htmlFor="fan-chat-input" className="sr-only">
          Fan chat message
        </label>
        <input
          id="fan-chat-input"
          className="text-input"
          type="text"
          maxLength={280}
          placeholder={user ? 'Cheer on the match...' : 'Sign in to chat...'}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="submit"
          className="pill-btn pill-btn-primary"
          disabled={sending}
          aria-label="Send chat message"
        >
          <Send size={15} aria-hidden="true" />
          <span>Send</span>
        </button>
      </form>
    </section>
  );
}
