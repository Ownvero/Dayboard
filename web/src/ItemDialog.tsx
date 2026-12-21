import { Button } from '@astryxdesign/core/Button';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { useState } from 'react';
import { addDays } from '../../shared/parse.ts';
import { AREA_LABEL, AREAS, type Area, type Habit, type Item } from '../../shared/types.ts';
import { api, clock, length, message, toMinutes } from './lib.ts';

export type Draft = Partial<Item> & { title: string };
const LENGTHS = [15, 30, 45, 60, 90, 120, 180, 240, 360];

export function ItemDialog({ draft, today, habits, onClose, onSaved }: { draft: Draft; today: string; habits: Habit[]; onClose(): void; onSaved(note?: string, undo?: () => Promise<unknown>): void }) {
  const [f, setF] = useState({
    title: draft.title, notes: draft.notes ?? '', area: draft.area ?? ('content' as Area), date: draft.date ?? '',
    time: draft.start_min == null ? '' : clock(draft.start_min), duration: draft.duration_min ?? 60, priority: draft.priority ?? false, habit: draft.habit_id ?? '',
  });
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const set = (p: Partial<typeof f>) => setF((o) => ({ ...o, ...p }));
  const id = draft.id;
  const run = async (fn: () => Promise<unknown>, note?: string, undo?: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); onSaved(note, undo); } catch (e) { setError(message(e)); setBusy(false); }
  };
  const save = () => run(() => {
    const body = {
      title: f.title, notes: f.notes, area: f.area, date: f.date || null, start_min: f.date && f.time ? toMinutes(f.time) : null,
      duration_min: f.duration, priority: f.priority && !!f.date, habit_id: f.habit || null,
    };
    return id ? api(`/items/${id}`, 'PATCH', body) : api('/items', 'POST', body);
  });
  const patch = (body: object, note?: string, undo?: object) => run(() => api(`/items/${id}`, 'PATCH', body), note, undo && (() => api(`/items/${id}`, 'PATCH', undo)));

  return (
    <Dialog isOpen onOpenChange={(o) => { if (!o) onClose(); }} purpose="form" width={460} maxHeight="90dvh">
      <DialogHeader title={id ? 'Edit' : 'New'} onOpenChange={onClose} />
      <form className="form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <TextInput label="What" value={f.title} onChange={(title) => set({ title })} hasAutoFocus={!id} isRequired />
        <div className="pair">
          <label>Area<select value={f.area} onChange={(e) => set({ area: e.target.value as Area })}>{AREAS.map((a) => <option key={a} value={a}>{AREA_LABEL[a]}</option>)}</select></label>
          <label>Length<select value={f.duration} onChange={(e) => set({ duration: Number(e.target.value) })}>
            {[...new Set([...LENGTHS, f.duration])].sort((a, b) => a - b).map((m) => <option key={m} value={m}>{length(m)}</option>)}</select></label>
          <label>Day<input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></label>
          <label>Start<input type="time" value={f.time} disabled={!f.date} onChange={(e) => set({ time: e.target.value })} /></label>
        </div>
        {habits.length > 0 && <label>Counts towards<select value={f.habit} onChange={(e) => set({ habit: e.target.value })}><option value="">No habit</option>{habits.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}</select></label>}
        <label>Notes<textarea rows={3} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        <CheckboxInput label="One of my top 3 that day" value={f.priority} isDisabled={!f.date} onChange={(priority) => set({ priority })} />
        {error && <p className="error" role="alert">{error}</p>}
        <div className="actions">
          <Button label="Save" type="submit" variant="primary" isLoading={busy} isDisabled={!f.title.trim()} />
          {id && draft.status === 'open' && <Button label="Move to tomorrow" onClick={() => void patch({ date: addDays(today, 1), start_min: null }, 'Moved to tomorrow', { date: draft.date, start_min: draft.start_min })} />}
          {id && <Button label="Drop it" variant="ghost" onClick={() => void patch({ status: 'dropped' }, `Dropped ${draft.title}`, { status: draft.status === 'done' ? 'done' : 'open' })} />}
        </div>
      </form>
    </Dialog>
  );
}
