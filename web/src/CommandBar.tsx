import { Button } from '@astryxdesign/core/Button';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { ArrowUp, Mic, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, clock, message, relativeDay } from './lib.ts';

interface Recognition { lang: string; interimResults: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null }
type Speech = new () => Recognition;
const w = window as unknown as { SpeechRecognition?: Speech; webkitSpeechRecognition?: Speech };
const SpeechApi = w.SpeechRecognition ?? w.webkitSpeechRecognition;
interface Turn { role: 'user' | 'assistant'; text: string; actions?: string[] }

export function CommandBar({ ai, today, onChange, notify }: { ai: boolean; today: string; onChange(): void; notify(m: string): void }) {
  const [mode, setMode] = useState<'add' | 'ask'>('add'), [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]), [busy, setBusy] = useState(false), [listening, setListening] = useState(false);
  const input = useRef<HTMLInputElement>(null), rec = useRef<Recognition | null>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); input.current?.focus(); }
    };
    window.addEventListener('keydown', k);
    return () => { window.removeEventListener('keydown', k); rec.current?.stop(); };
  }, []);

  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try {
      if (mode === 'add') {
        const r = await api<{ kind: string; title: string; date: string | null; start_min: number | null }>('/quick-add', 'POST', { text: t });
        const when = r.date ? `${relativeDay(r.date, today)}${r.start_min === null ? '' : ` at ${clock(r.start_min)}`}` : 'your inbox';
        notify(r.kind === 'routine' ? `${r.title} now repeats every week` : `${r.title} added to ${r.kind === 'event' ? `Google Calendar, ${when}` : when}`);
        setText('');
      } else {
        const next: Turn[] = [...turns, { role: 'user', text: t }];
        setTurns(next); setText('');
        try {
          const history = next.slice(-9).map(({ role, text: x }) => ({ role, text: x }));
          const r = await api<{ reply: string; actions: string[] }>('/assistant', 'POST', { turns: history[0]!.role === 'user' ? history : history.slice(1) });
          setTurns([...next, { role: 'assistant', text: r.reply, actions: r.actions }]);
        } catch (e) { setTurns(turns); setText(t); throw e; }
      }
      onChange();
    } catch (e) { notify(message(e)); } finally { setBusy(false); input.current?.focus(); }
  };
  const listen = () => {
    if (listening) { rec.current?.stop(); return; }
    const r = new SpeechApi!();
    rec.current = r; r.lang = navigator.language || 'en-GB'; r.interimResults = true;
    r.onresult = (e) => setText(Array.from(e.results, (x) => x[0]!.transcript).join(' ').trim());
    r.onerror = (e) => { if (e.error !== 'aborted' && e.error !== 'no-speech') notify(e.error === 'not-allowed' ? 'Allow the microphone to talk to your planner' : 'Could not hear that. Your keyboard mic works too.'); };
    r.onend = () => { setListening(false); input.current?.focus(); };
    try { r.start(); setListening(true); } catch { notify('Voice is not available here. Your keyboard mic works too.'); }
  };

  return (
    <section className="command" aria-label="Add or ask">
      {mode === 'ask' && turns.length > 0 && (
        <div className="chat" aria-live="polite">
          <button className="icon-btn" aria-label="Clear conversation" onClick={() => setTurns([])}><X size={16} /></button>
          {turns.map((t, i) => <div key={i} data-role={t.role}><p>{t.text}</p>{!!t.actions?.length && <ul>{t.actions.map((a, j) => <li key={j}>{a}</li>)}</ul>}</div>)}
          {busy && <p className="muted">Checking your plan</p>}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
        {ai && <SegmentedControl label="What this box does" value={mode} onChange={(v) => setMode(v as 'add' | 'ask')}><SegmentedControlItem value="add" label="Add" /><SegmentedControlItem value="ask" label="Ask" /></SegmentedControl>}
        <input ref={input} className="command-input" aria-label={mode === 'add' ? 'Quick add' : 'Ask the assistant'} value={text} maxLength={mode === 'add' ? 300 : 4000} enterKeyHint="send"
          placeholder={listening ? 'Listening' : mode === 'add' ? 'Edit client video Thursday 2pm' : 'Move my edit to tomorrow morning'} onChange={(e) => setText(e.target.value)} />
        {SpeechApi && <button type="button" className="icon-btn" aria-pressed={listening} aria-label={listening ? 'Stop listening' : 'Speak'} onClick={listen}><Mic size={18} /></button>}
        <Button label={mode === 'add' ? 'Add' : 'Send'} type="submit" variant="primary" isIconOnly icon={<ArrowUp size={18} />} isLoading={busy} isDisabled={!text.trim()} />
      </form>
    </section>
  );
}
