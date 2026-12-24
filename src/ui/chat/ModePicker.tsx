import { MODE_INFO, MODES, SHEETY, stayingGentle, type HasMode, type Mode } from '../../domain/modes';
import { EMBLEMS } from '../../assets/artManifest';
import { ROLE_ART } from '../format';

/** Who they are talking to. Every word is on show, since the four names mean nothing until you have met them. */
export function ModePicker({ now, onPick }: { now: HasMode; onPick: (mode: Mode | undefined) => void }) {
  const gentle = stayingGentle(now);
  return (
    <>
    {gentle ? <p>{gentle}</p> : null}
    <div className="cs-mode-picker" role="group" aria-label="How I talk to you">
      <button type="button" className={`cs-mode-card ${now.mode ? '' : 'is-on'}`} aria-pressed={!now.mode} onClick={() => onPick(undefined)}>
        <img src={EMBLEMS.scrollLogo} alt="" />
        <span><strong>{SHEETY.name}</strong>{SHEETY.does}</span>
      </button>
      {MODES.map((m) => {
        const { name, does, when } = MODE_INFO[m];
        const on = now.mode === m;
        return (
          <button key={m} type="button" className={`cs-mode-card ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => onPick(m)}>
            <img src={ROLE_ART[name]} alt="" />
            <span><strong>{name}</strong>{does}<small>Good for: {when[0].toLowerCase() + when.slice(1)}</small></span>
          </button>
        );
      })}
    </div>
    </>
  );
}
