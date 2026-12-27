import { AlertTriangle, Mic, MicOff, Send, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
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
  'What is the current score and run rate?',
  'Who is the top scorer?',
  'Who has the most wickets?',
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
      setError(err instanceof ApiError ? err.message : 'Unable to reach match analyst.');
    } finally {
      setLoading(false);
    }
  }

  function toggleVoiceInput() {
    if (!speechCtor) {
      setError('Voice input requires Chrome or Edge.');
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
    <section aria-label="Ask the match AI analyst">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <h2 style={{ margin: 0, fontSize: '0.98rem' }}>Ask anything about this match</h2>
        <button
          type="button"
          className="pill-btn"
          onClick={() => setSpeakReplies((v) => !v)}
          aria-pressed={speakReplies}
          aria-label="Toggle voice read-aloud for answers"
        >
          {speakReplies ? <Volume2 size={14} aria-hidden="true" /> : <VolumeX size={14} aria-hidden="true" />}
          <span>{speakReplies ? 'Voice On' : 'Voice'}</span>
        </button>
      </div>

      <p style={{ margin: '0 0 12px', fontSize: '0.82rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
        Answers come straight from recorded deliveries—no guessed stats.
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

      <form className="input-row" onSubmit={handleForm} style={{ marginBottom: 14 }}>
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
          title="Ask by voice"
        >
          {listening ? <MicOff size={15} aria-hidden="true" /> : <Mic size={15} aria-hidden="true" />}
        </button>
        <button type="submit" className="pill-btn pill-btn-primary" disabled={loading}>
          <Send size={15} aria-hidden="true" />
          <span>{loading ? '...' : 'Ask'}</span>
        </button>
      </form>

      {turns.length === 0 ? (
        <p style={{ fontSize: '0.83rem', color: 'var(--text-muted)', marginTop: 12 }}>
          Try any quick question above—including the weather one to see how unrecorded questions are handled.
        </p>
      ) : (
        <div>
          {turns.map((t) => (
            <div className="qa-item" key={t.id}>
              <div style={{ fontSize: '0.82rem', color: 'var(--brand-dark)', fontWeight: 700, marginBottom: 4 }}>
                {t.question}
              </div>
              <div style={{ fontSize: '0.9rem', lineHeight: 1.5 }}>{t.answer}</div>
              <div className={`qa-tag ${t.refused ? 'refused' : ''}`}>
                {t.refused ? (
                  <AlertTriangle size={12} aria-hidden="true" />
                ) : (
                  <ShieldCheck size={12} color="var(--brand)" aria-hidden="true" />
                )}
                <span>{t.refused ? 'Out of match scope' : 'Verified from live ball data'}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
