import { useState } from 'react';
import { formatHour, WEEKDAY_LABELS } from '../dateUtils';
import { getSlots } from '../slots';
import { DEFAULT_SETTINGS, type Settings } from '../types';

interface Props {
  settings: Settings;
  overrideCount: number;
  onSave: (s: Settings) => void;
  onClearOverrides: () => void;
  onClose: () => void;
}

const hours = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// 月曜はじまりで表示
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export default function SettingsPanel({ settings, overrideCount, onSave, onClearOverrides, onClose }: Props) {
  const [draft, setDraft] = useState<Settings>(settings);
  const slots = getSlots(draft);

  const update = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));

  const toggleWorkWeekday = (wd: number) =>
    update({
      workWeekdays: draft.workWeekdays.includes(wd)
        ? draft.workWeekdays.filter((x) => x !== wd)
        : [...draft.workWeekdays, wd].sort(),
    });

  const toggleBlocked = (wd: number, start: number) => {
    const key = String(wd);
    const cur = draft.blockedSlots[key] ?? [];
    const next = cur.includes(start) ? cur.filter((s) => s !== start) : [...cur, start];
    update({ blockedSlots: { ...draft.blockedSlots, [key]: next } });
  };

  return (
    <section className="card settings">
      <h2>設定</h2>

      <fieldset>
        <legend>活動時間</legend>
        <div className="field-row">
          <label className="field">
            <span>開始</span>
            <select
              value={draft.dayStart}
              onChange={(e) => {
                const dayStart = Number(e.target.value);
                update({ dayStart, dayEnd: Math.max(draft.dayEnd, dayStart + 1) });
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
            <span>終了</span>
            <select value={draft.dayEnd} onChange={(e) => update({ dayEnd: Number(e.target.value) })}>
              {hours(draft.dayStart + 1, 24).map((h) => (
                <option key={h} value={h}>
                  {formatHour(h)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="hint">
          枠: {slots.map((s) => `${formatHour(s.start)}-${formatHour(s.end)}`).join(' / ')}
          （3時間で割り切れないときは最後の枠が短くなります）
        </p>
      </fieldset>

      <fieldset>
        <legend>バイト</legend>
        <div className="weekday-checks">
          <span>毎週</span>
          {WEEK_ORDER.map((wd) => (
            <label key={wd} className="chip">
              <input type="checkbox" checked={draft.workWeekdays.includes(wd)} onChange={() => toggleWorkWeekday(wd)} />
              {WEEKDAY_LABELS[wd]}
            </label>
          ))}
          <span>曜日はバイト</span>
        </div>
        <label className="field inline">
          <span>バイトの日は</span>
          <select value={draft.workCutoff} onChange={(e) => update({ workCutoff: Number(e.target.value) })}>
            {hours(0, 24).map((h) => (
              <option key={h} value={h}>
                {formatHour(h)}
              </option>
            ))}
          </select>
          <span>以降にかかる枠を使わない</span>
        </label>
        <p className="hint">
          この設定では、バイトの日に使えない枠：
          {slots.filter((s) => s.end > draft.workCutoff).map((s) => `${formatHour(s.start)}-${formatHour(s.end)}`).join(' / ') ||
            'なし'}
        </p>
        {overrideCount > 0 && (
          <p className="hint">
            カレンダーで日付ごとに切り替えた日が {overrideCount} 日あります（曜日の設定より優先されます）。{' '}
            <button type="button" className="link" onClick={onClearOverrides}>
              日付ごとの切り替えをすべて元に戻す
            </button>
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend>使わない枠（授業など）</legend>
        <p className="hint">チェックした枠には、毎週タスクを入れません。</p>
        <div className="blocked-scroll">
          <table className="blocked-table">
            <thead>
              <tr>
                <th />
                {slots.map((s) => (
                  <th key={s.start}>
                    {formatHour(s.start)}-{formatHour(s.end)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {WEEK_ORDER.map((wd) => (
                <tr key={wd}>
                  <th>{WEEKDAY_LABELS[wd]}</th>
                  {slots.map((s) => (
                    <td key={s.start}>
                      <input
                        type="checkbox"
                        checked={(draft.blockedSlots[String(wd)] ?? []).includes(s.start)}
                        onChange={() => toggleBlocked(wd, s.start)}
                        aria-label={`${WEEKDAY_LABELS[wd]}曜 ${formatHour(s.start)} の枠を使わない`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </fieldset>

      <div className="buttons">
        <button type="button" className="primary" onClick={() => onSave(draft)}>
          保存する
        </button>
        <button type="button" onClick={() => setDraft(DEFAULT_SETTINGS)}>
          初期設定に戻す
        </button>
        <button type="button" onClick={onClose}>
          閉じる
        </button>
      </div>
    </section>
  );
}
