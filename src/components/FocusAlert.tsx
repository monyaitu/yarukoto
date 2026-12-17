import { formatDuration, type TimerEvent } from '../focus';

interface Props {
  events: TimerEvent[];
  /** 次の集中を始める */
  onFocusAgain: () => void;
  onClose: () => void;
}

/** 集中・休憩が終わったときに、画面いっぱいに出すお知らせ */
export default function FocusAlert({ events, onFocusAgain, onClose }: Props) {
  const focusDone = events.find((e) => e.type === 'focusDone');
  const breakDone = events.find((e) => e.type === 'breakDone');
  const recorded = focusDone?.type === 'focusDone' ? focusDone.session : null;
  const breakMinutes = focusDone?.type === 'focusDone' ? focusDone.breakMinutes : 0;

  let title: string;
  let body: string;
  let primary: string;
  let primaryAction: () => void;
  let secondary: string;

  if (breakDone) {
    title = '🔔 休憩おわり';
    body = `「${breakDone.type === 'breakDone' ? breakDone.taskName : ''}」の集中を始めますか？`;
    primary = '▶ 集中を始める';
    primaryAction = onFocusAgain;
    secondary = 'あとで';
  } else if (breakMinutes > 0) {
    title = '🔔 集中おわり！おつかれさまでした';
    body = `${breakMinutes}分休憩しましょう。休憩が終わったらまた知らせます。`;
    primary = 'OK（休憩する）';
    primaryAction = onClose;
    secondary = '';
  } else {
    title = '🔔 集中おわり！おつかれさまでした';
    body = 'もう1回集中しますか？';
    primary = '▶ もう1回集中する';
    primaryAction = onFocusAgain;
    secondary = 'おわる';
  }

  return (
    <div className="alert-overlay" role="alertdialog" aria-modal="true" aria-labelledby="focus-alert-title">
      <div className="alert-box">
        <h2 id="focus-alert-title">{title}</h2>
        {recorded && (
          <p className="alert-recorded">
            「{recorded.taskName}」{formatDuration(recorded.seconds)}を記録しました
          </p>
        )}
        <p>{body}</p>
        <div className="buttons">
          <button type="button" className="primary big" onClick={primaryAction}>
            {primary}
          </button>
          {breakMinutes > 0 && !breakDone && (
            <button type="button" className="big" onClick={onFocusAgain}>
              休憩せずに続ける
            </button>
          )}
          {secondary && (
            <button type="button" className="big" onClick={onClose}>
              {secondary}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
