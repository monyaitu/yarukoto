import { useState, type FormEvent } from 'react';
import { formatHour, formatMD, WEEKDAY_LABELS } from '../dateUtils';
import { newId } from '../scheduler';
import type { RecurringEvent } from '../types';

interface Props {
  events: RecurringEvent[];
  today: string;
  onChange: (events: RecurringEvent[]) => void;
}

// 月曜はじまりで表示
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const hours = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const INTERVAL_LABEL: Record<number, string> = { 1: '毎週', 2: '隔週', 3: '3週ごと', 4: '4週ごと' };

function emptyForm(today: string) {
  return { name: '', weekdays: [] as number[], start: 13, end: 15, intervalWeeks: 1, startDate: today, endDate: '' };
}

export function describeEvent(ev: RecurringEvent): string {
  const days =
    ev.weekdays.length === 7
      ? '毎日'
      : `${ev.intervalWeeks === 1 ? '毎週' : INTERVAL_LABEL[ev.intervalWeeks]} ${WEEK_ORDER.filter((w) => ev.weekdays.includes(w))
          .map((w) => WEEKDAY_LABELS[w])
          .join('・')}`;
  const interval = ev.weekdays.length === 7 && ev.intervalWeeks > 1 ? `（${INTERVAL_LABEL[ev.intervalWeeks]}）` : '';
  return `${days}${interval} ${formatHour(ev.start)}〜${formatHour(ev.end)}`;
}

export default function RecurringEvents({ events, today, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(() => emptyForm(today));
  const [error, setError] = useState('');

  const toggleDay = (w: number) =>
    setForm((f) => ({ ...f, weekdays: f.weekdays.includes(w) ? f.weekdays.filter((x) => x !== w) : [...f.weekdays, w] }));

  const startEdit = (ev: RecurringEvent) => {
    setOpen(true);
    setEditingId(ev.id);
    setError('');
    setForm({
      name: ev.name,
      weekdays: ev.weekdays,
      start: ev.start,
      end: ev.end,
      intervalWeeks: ev.intervalWeeks,
      startDate: ev.startDate,
      endDate: ev.endDate ?? '',
    });
  };

  const reset = () => {
    setEditingId(null);
    setForm(emptyForm(today));
    setError('');
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) return setError('予定の名前を入力してください');
    if (form.weekdays.length === 0) return setError('曜日を1つ以上えらんでください');
    if (form.end <= form.start) return setError('終わりの時刻は、始まりより後にしてください');
    if (form.endDate && form.endDate < form.startDate) return setError('終わりの日は、始まりの日より後にしてください');
    const ev: RecurringEvent = {
      id: editingId ?? newId(),
      name,
      weekdays: [...form.weekdays].sort(),
      start: form.start,
      end: form.end,
      intervalWeeks: form.intervalWeeks,
      startDate: form.startDate || today,
      endDate: form.endDate || null,
    };
    onChange(editingId ? events.map((x) => (x.id === editingId ? ev : x)) : [...events, ev]);
    reset();
  };

  const remove = (ev: RecurringEvent) => {
    if (!window.confirm(`「${ev.name}」を削除しますか？`)) return;
    onChange(events.filter((x) => x.id !== ev.id));
    if (editingId === ev.id) reset();
  };

  return (
    <section className="card recurring">
      <button type="button" className="recurring-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <h2>🔁 定期の予定（{events.length}）</h2>
        <span>{open ? '▲ とじる' : '▼ ひらく'}</span>
      </button>

      {!open && events.length > 0 && (
        <p className="hint recurring-summary">{events.map((ev) => ev.name).join('・')}</p>
      )}

      {open && (
        <>
          <p className="hint">授業や部活など、決まった曜日・時間に入る予定です。この時間にはタスクを入れません。</p>

          {events.length > 0 && (
            <ul className="recurring-list">
              {events.map((ev) => (
                <li key={ev.id} className={editingId === ev.id ? 'editing' : ''}>
                  <div>
                    <strong>{ev.name}</strong>
                    <div className="recurring-when">{describeEvent(ev)}</div>
                    <div className="recurring-range">
                      {formatMD(ev.startDate)}から{ev.endDate ? ` ${formatMD(ev.endDate)}まで` : ''}
                    </div>
                  </div>
                  <div className="buttons">
                    <button type="button" onClick={() => startEdit(ev)}>
                      編集
                    </button>
                    <button type="button" className="danger" onClick={() => remove(ev)}>
                      削除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <form className="recurring-form" onSubmit={submit}>
            <h3>{editingId ? '定期の予定を編集' : '定期の予定を追加'}</h3>
            <label className="field">
              <span>名前</span>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="例：英語の授業" />
            </label>

            <div className="field">
              <span>曜日</span>
              <div className="weekday-checks">
                {WEEK_ORDER.map((w) => (
                  <label key={w} className="chip">
                    <input type="checkbox" checked={form.weekdays.includes(w)} onChange={() => toggleDay(w)} />
                    {WEEKDAY_LABELS[w]}
                  </label>
                ))}
                <button
                  type="button"
                  className="small"
                  onClick={() => setForm({ ...form, weekdays: form.weekdays.length === 7 ? [] : [0, 1, 2, 3, 4, 5, 6] })}
                >
                  {form.weekdays.length === 7 ? 'すべて外す' : '毎日'}
                </button>
              </div>
            </div>

            <div className="field-row">
              <label className="field">
                <span>始まり</span>
                <select
                  value={form.start}
                  onChange={(e) => {
                    const start = Number(e.target.value);
                    setForm({ ...form, start, end: Math.max(form.end, start + 1) });
                  }}
                >
                  {hours(0, 23).map((h) => (
                    <option key={h} value={h}>
                      {formatHour(h)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>終わり</span>
                <select value={form.end} onChange={(e) => setForm({ ...form, end: Number(e.target.value) })}>
                  {hours(form.start + 1, 24).map((h) => (
                    <option key={h} value={h}>
                      {formatHour(h)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>くり返し</span>
                <select
                  value={form.intervalWeeks}
                  onChange={(e) => setForm({ ...form, intervalWeeks: Number(e.target.value) })}
                >
                  {[1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {INTERVAL_LABEL[n]}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="field-row">
              <label className="field">
                <span>始まる日</span>
                <input type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
              </label>
              <label className="field">
                <span>終わる日（任意）</span>
                <input type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
              </label>
            </div>
            {form.intervalWeeks > 1 && (
              <p className="hint">「始まる日」の週から数えて、{INTERVAL_LABEL[form.intervalWeeks]}に入ります。</p>
            )}

            {error && <p className="form-error">{error}</p>}
            <div className="buttons">
              <button type="submit" className="primary">
                {editingId ? '更新する' : '追加する'}
              </button>
              {editingId && (
                <button type="button" onClick={reset}>
                  キャンセル
                </button>
              )}
            </div>
          </form>
        </>
      )}
    </section>
  );
}
