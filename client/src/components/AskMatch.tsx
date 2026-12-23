import { Mic, MicOff, Send, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';

interface AskMatchProps {
  matchId: string;
}

interface QaTurn {
  id: string;
  question: string;
  answer: string;
  refused: boolean;
  source: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const SAMPLE_QUESTIONS = [
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What is the current score and run rate?',
  'Who hit the most sixes?',
  'What is the weather at the stadium?',
];

export function AskMatch({ matchId }: AskMatchProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState<QaTurn[]>([]);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const speechCtor =
    typeof window !== 'undefined'
      ? (window as unknown as {
          SpeechRecognition?: new () => SpeechRecognitionInstance;
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        }).SpeechRecognition ||
        (window as unknown as {
          webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
        }).webkitSpeechRecognition
      : undefined;

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
    };
  }, []);

  async function submitQuestion(rawQuestion: string) {
    const q = rawQuestion.trim();
    if (!q) return;

    setLoading(true);
    setError(null);
    try {
      const res = await api.askMatch(matchId, q);
      const turn: QaTurn = {
        id: `${Date.now()}`,
        question: q,
        answer: res.answer,
        refused: res.refused,
        source: res.source,
      };
      setTurns((prev) => [turn, ...prev]);
      setQuestion('');

      if (speakReplies && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.answer);
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to ask match right now.');
    } finally {
      setLoading(false);
    }
  }

  function toggleVoiceInput() {
    if (!speechCtor) {
      setError('Voice input requires Chrome or Edge Web Speech API support.');
      return;
    }

    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    setError(null);
    const rec = new speechCtor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    rec.onerror = () => {
      setListening(false);
      setError('Voice recognition could not capture audio.');
    };
    rec.onend = () => {
      setListening(false);
    };

    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  }

  function handleForm(e: FormEvent) {
    e.preventDefault();
    void submitQuestion(question);
  }

  return (
    <section className="card" aria-label="Ask the match AI analyst">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <h2 style={{ margin: 0, fontSize: '1rem' }}>Ask the Match (Grounded AI)</h2>
        <button
          type="button"
          className="pill-btn"
          onClick={() => setSpeakReplies((v) => !v)}
          aria-pressed={speakReplies}
          aria-label="Toggle voice read-aloud for answers"
        >
          {speakReplies ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />}
          <span>{speakReplies ? 'Voice Out On' : 'Voice Out Off'}</span>
        </button>
      </div>

      <p style={{ margin: '0 0 10px', fontSize: '0.82rem', color: 'var(--text-muted)' }}>
        Strictly grounded in persisted deliveries — zero invented numbers, and refuses missing data.
      </p>

      <div className="chip-row">
        {SAMPLE_QUESTIONS.map((sample) => (
          <button
            key={sample}
            type="button"
            className="chip-btn"
            onClick={() => void submitQuestion(sample)}
            disabled={loading}
          >
            {sample}
          </button>
        ))}
      </div>

      {error && (
        <div className="alert-error" role="alert">
          {error}
        </div>
      )}

      <form className="input-row" onSubmit={handleForm} style={{ marginBottom: 12 }}>
        <label htmlFor="ask-match-input" className="sr-only">
          Ask a question about the match
        </label>
        <input
          id="ask-match-input"
          className="text-input"
          type="text"
          placeholder="Ask stats or tap mic..."
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button
          type="button"
          className={`pill-btn ${listening ? 'pill-btn-primary' : ''}`}
          onClick={toggleVoiceInput}
          aria-label={listening ? 'Stop listening' : 'Voice Ask the Match'}
          title="Voice Ask the Match"
        >
          {listening ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
          <span>{listening ? 'Listening...' : 'Voice'}</span>
        </button>
        <button type="submit" className="pill-btn pill-btn-primary" disabled={loading}>
          <Send size={15} aria-hidden="true" />
          <span>{loading ? '...' : 'Ask'}</span>
        </button>
      </form>

      <div className="feed-list">
        {turns.map((t) => (
          <div className="chat-msg" key={t.id}>
            <div style={{ fontSize: '0.8rem', color: 'var(--sky)', fontWeight: 700, marginBottom: 4 }}>
              Q: {t.question}
            </div>
            <div style={{ fontSize: '0.9rem', lineHeight: 1.45 }}>{t.answer}</div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 4 }}>
              Verified source: {t.source} {t.refused ? '· Guardrail Refusal' : '· Grounded'}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
