import { useMemo, useState, type DragEvent } from 'react';
import { formatHour, formatHours, formatMD, WEEKDAY_LABELS, weekdayOf } from '../dateUtils';
import { canMoveTo, isFrozen, slotKey, type ScheduleContext } from '../scheduler';
import { eventAt, isPast, isWorkDay, slotBlockReason, slotLength } from '../slots';
import { PRIORITY_LABEL, type Placement, type Settings, type Slot, type Task } from '../types';

interface Props {
  days: string[];
  slots: Slot[];
  tasks: Task[];
  placements: Placement[];
  ctx: ScheduleContext;
  onToggleWorkDay: (date: string) => void;
  onMove: (placementId: string, date: string, slotStart: number) => void;
  onTogglePin: (placementId: string) => void;
}

export default function Calendar({ days, slots, tasks, placements, ctx, onToggleWorkDay, onMove, onTogglePin }: Props) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);

  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const byKey = useMemo(() => {
    const m = new Map<string, Placement>();
    for (const p of placements) m.set(slotKey(p.date, p.slotStart), p);
    return m;
  }, [placements]);

  // ドラッグ中 or タップで選択中のブロック
  const movingId = dragId ?? selectedId;
  const canDropHere = (date: string, slot: Slot) =>
    movingId !== null && canMoveTo(placements, movingId, date, slot.start, ctx).ok;

  const handleDrop = (e: DragEvent, date: string, slot: Slot) => {
    e.preventDefault();
    const id = dragId ?? e.dataTransfer.getData('text/plain');
    setDragId(null);
    setHoverKey(null);
    setSelectedId(null);
    if (id) onMove(id, date, slot.start);
  };

  const handleCellClick = (date: string, slot: Slot, occupant: Placement | undefined) => {
    if (!selectedId || occupant) return;
    onMove(selectedId, date, slot.start);
    setSelectedId(null);
  };

  return (
    <section className="card calendar-card">
      <p className="swipe-hint">← 横にスワイプすると2週間分を見られます →</p>
      <div className="calendar-scroll">
        <table className="calendar">
          <thead>
            <tr>
              <th className="corner">枠 \ 日付</th>
              {days.map((d) => {
                const wd = weekdayOf(d);
                const work = isWorkDay(d, ctx.settings, ctx.overrides);
                const isToday = d === ctx.clock.today;
                return (
                  <th key={d} className={`day-head${isToday ? ' today' : ''}${wd === 0 ? ' sun' : wd === 6 ? ' sat' : ''}`}>
                    <button
                      type="button"
                      className={`day-button${work ? ' work' : ''}`}
                      onClick={() => onToggleWorkDay(d)}
                      title="クリックでバイトの日を切り替え"
                    >
                      <span className="day-date">{formatMD(d)}</span>
                      <span className="day-wd">({WEEKDAY_LABELS[wd]})</span>
                      {isToday && <span className="today-label">今日</span>}
                      <span className="work-mark">{work ? '💼 バイト' : '　'}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {slots.map((slot) => (
              <tr key={slot.start}>
                <th className="slot-head">
                  {formatHour(slot.start)}
                </th>
                {days.map((d) => {
                  const key = slotKey(d, slot.start);
                  const p = byKey.get(key);
                  // 上下の枠が同じタスクなら、つながった1本の帯に見せる
                  const prev = byKey.get(slotKey(d, slot.start - (slot.end - slot.start)));
                  const next = byKey.get(slotKey(d, slot.end));
                  const joinTop = !!p && prev?.taskId === p.taskId;
                  const joinBottom = !!p && next?.taskId === p.taskId;
                  const reason = slotBlockReason(d, slot, ctx.settings, ctx.overrides);
                  const past = isPast(d, slot, ctx.clock);
                  const droppable = !p && canDropHere(d, slot);
                  const classes = [
                    'cell',
                    d === ctx.clock.today ? 'today' : '',
                    reason ? 'unavailable' : '',
                    reason === 'lunch' ? 'lunch' : '',
                    reason === 'event' ? 'event' : '',
                    past ? 'past' : '',
                    droppable ? 'droppable' : '',
                    droppable && hoverKey === key ? 'hover' : '',
                    joinTop ? 'join-top' : '',
                    joinBottom ? 'join-bottom' : '',
                  ].join(' ');
                  return (
                    <td
                      key={key}
                      className={classes}
                      onClick={() => handleCellClick(d, slot, p)}
                      onDragOver={(e) => {
                        if (droppable) {
                          e.preventDefault();
                          if (hoverKey !== key) setHoverKey(key);
                        }
                      }}
                      onDragLeave={() => hoverKey === key && setHoverKey(null)}
                      onDrop={(e) => droppable && handleDrop(e, d, slot)}
                    >
                      {p ? (
                        <Block
                          placement={p}
                          task={taskMap.get(p.taskId)}
                          slot={slot}
                          continued={joinTop}
                          frozen={isFrozen(p, ctx)}
                          selected={selectedId === p.id}
                          onDragStart={(e) => {
                            e.dataTransfer.setData('text/plain', p.id);
                            e.dataTransfer.effectAllowed = 'move';
                            setDragId(p.id);
                            setSelectedId(null);
                          }}
                          onDragEnd={() => {
                            setDragId(null);
                            setHoverKey(null);
                          }}
                          onSelect={() => setSelectedId((cur) => (cur === p.id ? null : p.id))}
                          onTogglePin={() => onTogglePin(p.id)}
                        />
                      ) : reason === 'event' ? (
                        <EventLabel date={d} slot={slot} settings={ctx.settings} />
                      ) : reason ? (
                        <span className="cell-label">{reason === 'lunch' ? '🍙 昼休み' : reason === 'work' ? 'バイト' : '使わない'}</span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="legend">
        <span>
          <i className="swatch prio-high" />優先度 高
        </span>
        <span>
          <i className="swatch prio-medium" />中
        </span>
        <span>
          <i className="swatch prio-low" />低
        </span>
        <span>
          <i className="swatch unavailable" />使えない枠
        </span>
        <span>📌 固定（作り直しても動かない）</span>
      </div>
      <p className="hint">
        日付をクリック → バイトの日のオン・オフ。ブロックはドラッグ＆ドロップで移動できます（スマホでは、ブロックをタップしてから移動先をタップ）。
        {selectedId && <strong> 移動先の枠をタップしてください（もう一度ブロックをタップで取り消し）。</strong>}
      </p>
    </section>
  );
}

interface BlockProps {
  placement: Placement;
  task: Task | undefined;
  slot: Slot;
  /** すぐ上の枠も同じタスク（名前は上の枠にだけ出す） */
  continued: boolean;
  frozen: boolean;
  selected: boolean;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
  onSelect: () => void;
  onTogglePin: () => void;
}

function Block({
  placement,
  task,
  slot,
  continued,
  frozen,
  selected,
  onDragStart,
  onDragEnd,
  onSelect,
  onTogglePin,
}: BlockProps) {
  if (!task) return null;
  const partial = placement.hours < slotLength(slot);
  const title = [
    task.name,
    `優先度: ${PRIORITY_LABEL[task.priority]}`,
    `毎日 ${formatHours(task.dailyHours)}時間`,
    task.deadline ? `締め切り: ${task.deadline}` : '',
    task.memo ? `メモ: ${task.memo}` : '',
    placement.pinned ? '固定中' : '',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <div
      className={`block prio-${task.priority}${task.done ? ' done' : ''}${selected ? ' selected' : ''}${frozen ? ' frozen' : ''}${continued ? ' continued' : ''}`}
      draggable={!frozen}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        e.stopPropagation();
        if (!frozen) onSelect();
      }}
      title={title}
    >
      <span className="block-name">{continued ? '' : task.name}</span>
      {partial && <span className="block-hours">{formatHours(placement.hours)}h</span>}
      {!frozen && (
        <button
          type="button"
          className={`pin${placement.pinned ? ' pinned' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin();
          }}
          title={placement.pinned ? '固定を外す' : '固定する'}
          aria-label={placement.pinned ? '固定を外す' : '固定する'}
        >
          📌
        </button>
      )}
    </div>
  );
}

/** 周期的な予定の名前（続いている枠では最初の枠だけに出す） */
function EventLabel({ date, slot, settings }: { date: string; slot: Slot; settings: Settings }) {
  const ev = eventAt(date, slot, settings);
  if (!ev) return null;
  const len = slot.end - slot.start;
  const prev = eventAt(date, { start: slot.start - len, end: slot.start }, settings);
  if (prev?.id === ev.id && slot.start > settings.dayStart) return <span className="cell-label event-cont">〃</span>;
  return <span className="cell-label">🔁 {ev.name}</span>;
}
