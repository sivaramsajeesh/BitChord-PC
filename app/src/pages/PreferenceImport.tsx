import { useState } from 'react';
import type { ImportablePreferences } from '@bitchord/shared';
import { useAppleSettings } from '@/data/apple/motionArt';
import { useSpotifySettings } from '@/data/spotify/canvas';
import { useLyricsSettings } from '@/lyrics/settings';
import { isRemote, usePlayer } from '@/state/player';

interface Change {
  label: string;
  description: string;
  matches: (undo: boolean) => boolean;
  apply: (undo: boolean) => void;
}

function describe(value: boolean | string | number) {
  return typeof value === 'boolean' ? (value ? 'On' : 'Off') : String(value);
}

// Use the same persistent stores as the normal settings controls. Copying a JSON
// file alone loses to the renderer's startup defaults and debounced config writes.
function differences(source: ImportablePreferences) {
  const changes: Change[] = [];
  function offer<T extends boolean | string | number>(
    label: string, next: T | undefined, read: () => T, write: (value: T) => void, unit = '',
  ) {
    if (next === undefined) return;
    const before = read();
    if (before === next) return;
    changes.push({
      label,
      description: `${describe(before)}${unit} → ${describe(next)}${unit}`,
      matches: (undo) => read() === (undo ? next : before),
      apply: (undo) => write(undo ? before : next),
    });
  }

  const player = usePlayer.getState;
  const apple = useAppleSettings.getState;
  const spotify = useSpotifySettings.getState;
  const lyrics = useLyricsSettings.getState;
  offer('Playback statistics', source.showNerdStats, () => player().showNerdStats, player().setShowNerdStats);
  offer('Automix blend length', source.automixBars, () => player().automixBars, player().setAutomixBars, ' bars');
  offer('Automix within albums', source.automixSameAlbum, () => player().automixSameAlbum, player().setAutomixSameAlbum);
  // setCrossfade also disables Automix. Never change that preference implicitly.
  if (!player().automix) {
    offer('Crossfade', source.crossfadeSec, () => player().automix ? -1 : player().crossfadeSec, player().setCrossfade, ' s');
  }
  offer('Spotify Canvas', source.canvas, () => spotify().canvas, spotify().setCanvas);
  offer('Artist artwork', source.artistArt, () => apple().artistArt, apple().setArtistArt);
  offer('Animated artwork', source.motion, () => apple().motion, apple().setMotion);
  offer('Motion quality', source.motionQuality, () => apple().motionQuality, apple().setMotionQuality);
  offer('Syllable timing', source.preferSyllables, () => lyrics().preferSyllables, lyrics().setPreferSyllables);
  offer('Lyrics offset', source.offsetMs, () => lyrics().offsetMs, lyrics().setOffsetMs, ' ms');
  return changes;
}

export function PreferenceImport({ source }: { source: ImportablePreferences }) {
  const [choices, setChoices] = useState<Change[] | null>(null);
  const [previous, setPrevious] = useState<Change[]>([]);
  const [selected, setSelected] = useState<Set<Change>>(new Set());
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  function apply(changes: Change[], undo: boolean) {
    if (!changes.length) return;
    setMessage('');
    if (isRemote()) {
      setError('Switch playback back to this computer before changing settings.');
      return;
    }
    if (!changes.every((change) => change.matches(undo))) {
      setError('Your settings changed. Review them again before importing.');
      setChoices(null);
      if (undo) setPrevious([]);
      return;
    }
    const attempted: Change[] = [];
    try {
      for (const change of changes) {
        // Some stores update memory before local storage can report an error.
        attempted.push(change);
        change.apply(undo);
      }
    } catch {
      let restored = true;
      for (const change of attempted.reverse()) {
        try {
          change.apply(!undo);
        } catch {
          restored = false;
        }
      }
      setError(restored ? 'Couldn’t save settings. Previous values restored.' : 'Couldn’t save all settings. Check your storage and review your preferences.');
      return;
    }
    setPrevious(undo ? [] : changes);
    setError('');
    setChoices(null);
    setMessage(undo ? 'Settings import undone.' : 'Selected settings imported.');
  }

  const action = 'text-key type-footnote font-medium disabled:opacity-40';
  return (
    <div className="mt-3 border-t border-quinary pt-3">
      <h3 className="type-subhead-emphasized text-primary">App settings</h3>
      <p className="mt-1 type-footnote text-secondary">
        Review supported preferences from upstream. Only the settings you select will change here.
      </p>
      {choices && (
        <div className="mt-2 flex flex-col gap-2">
          {choices.length === 0 && <p className="type-footnote">No supported settings differ.</p>}
          {choices.map((change) => (
            <label key={change.label} className="flex items-center gap-2 type-footnote">
              <input type="checkbox" className="accent-key" aria-label={change.label}
                checked={selected.has(change)}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(change);
                  else next.delete(change);
                  setSelected(next);
                }}
              />
              {change.label}
              <span className="ml-auto text-secondary">{change.description}</span>
            </label>
          ))}
        </div>
      )}
      <div className="mt-2 flex gap-4">
        {choices ? (
          <>
            <button type="button" className={action} disabled={!selected.size}
              onClick={() => apply([...selected], false)}>Import selected settings</button>
            <button type="button" className={action} onClick={() => {
              setChoices(null);
              setError('');
            }}>Cancel</button>
          </>
        ) : (
          <>
            <button type="button" className={action} onClick={() => {
              setSelected(new Set());
              setChoices(differences(source));
              setMessage('');
              setError('');
            }}>Review settings</button>
            {previous.length > 0 && <button type="button" className={action} onClick={() => apply(previous, true)}>Undo import</button>}
          </>
        )}
      </div>
      {message && <p role="status" className="mt-2 type-footnote text-secondary">{message}</p>}
      {error && <p role="alert" className="mt-2 type-footnote text-destructive">{error}</p>}
    </div>
  );
}
