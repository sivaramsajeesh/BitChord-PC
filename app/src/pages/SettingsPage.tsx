import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { ChevronRight, Download, Laptop, Monitor, Palette, PlayCircle, Puzzle, Search, User, Users, Video, X } from 'lucide-react';
import { ensureAddonsLoaded, useAddons } from '@/addons/store';
import { config } from '@/config';
import { desktop, type MigrationItemId, type MigrationPreview, type MigrationResult } from '@/desktop';
import { PageHeader } from '@/components/PageHeader';
import { PrefetchLink } from '@/components/PrefetchLink';
import { useParty } from '@/party/useParty';
import { useConnect } from '@/connect/session';
import { useSoftwareUpdate } from '@/shell/softwareUpdate';
import { VersionNotesDialog } from '@/shell/VersionNotesDialog';
import { PreferenceImport } from './PreferenceImport';
import { settingsUi } from './settingsStyles';

export function Glyph({ Icon, color, ink }: { Icon: ComponentType<{ size?: number }>; color: string; ink?: string }) {
  return (
    <span className={settingsUi.integrationIcon} style={{ backgroundColor: color, ...(ink && { color: ink }) }}>
      <Icon size={15} />
    </span>
  );
}

export function LinkRow({ to, icon, title, value }: { to: string; icon?: ReactNode; title: string; value?: string | null }) {
  return (
    <PrefetchLink to={to} className={`${icon ? settingsUi.integration : settingsUi.integrationPlain} ${settingsUi.linkRow}`}>
      {icon}
      <span className={settingsUi.integrationName}>{title}</span>
      <span className={settingsUi.value}>
        {value}
        <ChevronRight size={16} />
      </span>
    </PrefetchLink>
  );
}

/** A grouped card of navigation rows. */
function Card({ children, className = 'mb-4' }: { children: ReactNode; className?: string }) {
  return <section className={`${settingsUi.group} ${className}`.trim()}>{children}</section>;
}

/** Settings -> Addons, with how many are on. */
function AddonsLinkRow() {
  const sources = useAddons((s) => s.sources);
  const loaded = useAddons((s) => s.loaded);
  useEffect(() => void ensureAddonsLoaded(), []);
  const on = sources.filter((s) => s.enabled).length;
  const value = !loaded ? null : sources.length === 0 ? 'None' : on === 1 ? '1 on' : `${on} on`;
  return <LinkRow to="/settings/addons" icon={<Puzzle size={20} />} title="Addons" value={value} />;
}

/** Settings -> Connect to Phone, under Listen Together as on the phone. */
function ConnectLinkRow() {
  const snapshot = useConnect((s) => s.snapshot);
  const connected = snapshot?.devices.filter((d) => d.connected) ?? [];
  const value = !snapshot?.enabled
    ? 'Off'
    : connected.length
      ? `Connected to ${connected.map((d) => d.name).join(', ')}`
      : 'Play on your phone over Wi-Fi, hotspot or USB';
  return <LinkRow to="/settings/connect" icon={<Laptop size={20} />} title="Connect to Phone" value={value} />;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Opt-in, copy-only upstream import card (shown only on fork builds when upstream data is detected). */
function MigrationCard({ hidden }: { hidden: boolean }) {
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<MigrationItemId>>(() => new Set());
  const [copying, setCopying] = useState(false);
  const copyInFlight = useRef(false);
  const [report, setReport] = useState<{ result: MigrationResult; labels: Map<MigrationItemId, string> } | null>(null);
  const result = report?.result;
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const api = desktop?.migration;
    if (!config.desktop || !api) return;
    let alive = true;
    void api.preview().then((next) => {
      if (!alive) return;
      // Never reselect successful copies or opt users into new items on refresh.
      const incomplete = new Set(result?.items
        .filter((item) => item.status === 'partial' || item.status === 'failed')
        .map((item) => item.id));
      const choices = next.items.filter((item) => {
        if (item.preferences) return false;
        if (result) return incomplete.has(item.id) && (item.kind === 'directory' || !item.existsInTarget);
        return item.selectedByDefault && !item.existsInTarget;
      });
      setSelected(new Set(choices.map((item) => item.id)));
      setPreview(next);
    }).catch((err: unknown) => {
      if (alive) setPreviewError(err instanceof Error ? err.message : 'Preview unavailable');
    });
    return () => {
      alive = false;
    };
  }, [result, retry]);

  if (hidden || !config.desktop || !desktop?.migration || (!preview?.available && !result && !previewError)) return null;

  const preferences = preview?.items.find((item) => item.id === 'settings')?.preferences;
  const files = preview?.items.filter((item) => !item.preferences) ?? [];

  const toggle = (id: MigrationItemId) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runCopy = async () => {
    const api = desktop?.migration;
    if (!api || !preview?.available || copyInFlight.current || selected.size === 0) return;
    // Two clicks can arrive before React renders the disabled button.
    copyInFlight.current = true;
    setCopying(true);
    setError(null);
    try {
      const ids = files.filter((item) => selected.has(item.id)).map((item) => item.id);
      const outcome = await api.copy(ids);
      setPreview(null);
      // The refreshed preview may no longer include the copied items.
      setReport({ result: outcome, labels: new Map(preview.items.map((item) => [item.id, item.label])) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Migration failed');
    } finally {
      copyInFlight.current = false;
      setCopying(false);
    }
  };

  return (
    <section className={`${settingsUi.group} mb-4 p-4`}>
      <h2 className="type-subhead-emphasized text-primary">Import from Upstream BitChord</h2>
      <p className="mt-1 type-footnote text-secondary">
        Your upstream files stay in place. Existing files are skipped when copying.
      </p>
      {result && !preview && !previewError && (
        <p role="status" className="mt-3 type-footnote text-secondary">Refreshing import preview…</p>
      )}
      {previewError && (
        <div role="alert" className="mt-3 type-footnote text-destructive">
          Couldn’t load the import preview. {previewError}{' '}
          <button type="button" className="underline" onClick={() => {
            setPreviewError(null);
            setRetry((value) => value + 1);
          }}>
            Retry preview
          </button>
        </div>
      )}
      {preferences && <PreferenceImport source={preferences} />}
      {preview?.available && files.length > 0 && (
        <>
          <ul className="mt-3 flex flex-col gap-2.5">
            {files.map((item) => (
              <li key={item.id} className="flex items-start gap-2.5">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 accent-key"
                  checked={selected.has(item.id)}
                  aria-label={item.label}
                  disabled={copying || (item.existsInTarget && item.kind === 'file')}
                  onChange={() => toggle(item.id)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="type-subhead text-primary">{item.label}</span>
                    <span className="type-caption-1 text-secondary">
                      {item.kind === 'directory'
                        ? `${item.fileCount} ${item.fileCount === 1 ? 'file' : 'files'} · ${formatBytes(item.sizeBytes)}`
                        : formatBytes(item.sizeBytes)}
                    </span>
                    {item.existsInTarget && (
                      <span className="type-caption-1 text-tertiary">
                        {item.kind === 'directory' ? 'Only missing files will be copied' : 'Already exists (will skip)'}
                      </span>
                    )}
                  </div>
                  <p className="break-all type-caption-1 text-tertiary">
                    {item.sourcePath} → {item.destPath}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="rounded-pill bg-key px-4 py-1.5 type-subhead-emphasized text-white disabled:opacity-40"
              disabled={copying || selected.size === 0}
              onClick={() => void runCopy()}
            >
              {copying ? 'Copying…' : 'Copy Selected'}
            </button>
            {error && <span role="alert" className="type-footnote text-destructive">{error}</span>}
          </div>
        </>
      )}
      {result && (
        <div role="status" className="mt-3 border-t border-quinary pt-3">
          <p className="type-caption-1 text-secondary">
            Result: {result.summary.copied} copied, {result.summary.skippedExisting} skipped, {result.summary.partial} partial,{' '}
            {result.summary.missing} missing, {result.summary.failed} failed
          </p>
          <ul className="mt-1.5 flex flex-col gap-1">
            {result.items.map((item) => (
              <li key={item.id} className="type-caption-1 text-primary">
                <span className="font-medium">{report.labels.get(item.id) ?? item.id}</span>:{' '}
                {item.status === 'skipped-existing' ? 'skipped (already exists)' : item.status}
                {item.copiedFiles + item.skippedFiles + item.failedFiles > 0 &&
                  ` (${item.copiedFiles} copied, ${item.skippedFiles} skipped, ${item.failedFiles} failed)`}
                {item.errors.length > 0 && (
                  <span className="block text-destructive">{item.errors.join('; ')}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview?.available && preview.excluded.length > 0 && (
        <div className="mt-3 border-t border-quinary pt-3">
          <h3 className="type-caption-1 font-medium text-secondary">Excluded (never copied)</h3>
          <ul className="mt-1.5 flex flex-col gap-1">
            {preview.excluded.map((entry) => (
              <li key={entry.label} className="type-caption-1 text-tertiary">
                <span className="text-secondary">{entry.label}</span> — {entry.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const DESKTOP_DETAIL = desktop?.platform === 'darwin' ? 'Menu bar' : 'System tray';
const DEVELOPER_HREF = 'https://github.com/kushagrasinghx';
const DESKTOP_DEVELOPER_HREF = 'https://github.com/TeamBitChord/BitChord-PC/graphs/contributors';
const COLOPHON_LINKS = [
  { label: 'GitHub', href: 'https://github.com/TeamBitChord/BitChord-PC' },
  { label: 'Developer', href: desktop || config.desktop ? DESKTOP_DEVELOPER_HREF : DEVELOPER_HREF },
  { label: 'Discord', href: 'https://discord.gg/pDdKfrdHY6' },
  { label: 'Website', href: 'https://bitchord.kushagrasingh.in/' },
] as const;

/** Main settings page, mirroring the Android SettingsSheet layout. */
export default function SettingsPage() {
  const party = useParty();
  // The desktop app's own version (from the main process); null on the web.
  const appVersion = useSoftwareUpdate()?.currentVersion ?? null;
  const [notesOpen, setNotesOpen] = useState(false);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const match = (title: string) => !q || title.toLowerCase().includes(q);
  const accountMatch = match('Accounts') || match('Account & Integrations');
  const listenTogetherMatch = match('Listen Together');
  const addonsMatch = config.desktop && (match('Addons') || match('Sources'));
  const desktopMatch = config.desktop && (match('Desktop') || match('Tray') || match('Menu Bar'));
  const playbackMatch =
    match('Playback') || (config.desktop && (match('Bit-Perfect') || match('Bit Perfect') || match('DAC') || match('WASAPI')));
  const generalMatch =
    addonsMatch ||
    desktopMatch ||
    playbackMatch ||
    ['Downloads', 'Content Preference', 'Appearance'].some((title) => match(title));
  const connectMatch = config.desktop && match('Connect to Phone');
  const anyMatch = accountMatch || listenTogetherMatch || connectMatch || generalMatch;

  return (
    <div className={settingsUi.centered}>
      <PageHeader title="Settings" />
      <div className={settingsUi.body}>
        <div className="relative mb-3">
          <form className="relative flex items-center" role="search" onSubmit={(e) => e.preventDefault()}>
            <Search size={15} strokeWidth={2.4} className="pointer-events-none absolute left-2.5 text-secondary" aria-hidden="true" />
            <input
              className="h-[38px] w-full rounded-pill border border-search-border bg-page pt-1.5 pr-[30px] pb-[5px] pl-7 type-body text-primary placeholder:text-tertiary [&::-webkit-search-cancel-button]:hidden"
              type="search"
              value={query}
              placeholder="Search settings"
              aria-label="Search settings"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setQuery(e.currentTarget.value)}
            />
            {query && (
              <button
                type="button"
                className="absolute right-[9px] grid size-4 place-items-center rounded-full bg-tertiary text-page"
                aria-label="Clear"
                onClick={() => setQuery('')}
              >
                <X size={12} strokeWidth={3} />
              </button>
            )}
          </form>
        </div>

        {/* Accounts */}
        {(accountMatch || listenTogetherMatch || connectMatch) && (
          <>
            <h2 className={settingsUi.sectionHeaderFirst}>Accounts</h2>
            <Card>
              {accountMatch && (
                <LinkRow to="/settings/account" icon={<User size={20} />} title="Account & Integrations" value="YouTube Music, Spotify, Discord and more" />
              )}
              {listenTogetherMatch && (
                <LinkRow to="/settings/listen-together" icon={<Users size={20} />} title="Listen Together" value={party.code ? `In party ${party.code}` : 'Listen in sync with friends'} />
              )}
              {connectMatch && <ConnectLinkRow />}
            </Card>
          </>
        )}

        {/* General settings */}
        {generalMatch && (
          <Card>
            {addonsMatch && <AddonsLinkRow />}
            {match('Downloads') && (
              <LinkRow to="/settings/downloads" icon={<Download size={20} />} title="Downloads" value="Offline playback" />
            )}
            {playbackMatch && (
              <LinkRow to="/settings/playback" icon={<PlayCircle size={20} />} title="Playback" value="Autoplay, crossfade, Automix, Karaoke" />
            )}
            {match('Content Preference') && (
              <LinkRow to="/settings/content" icon={<Video size={20} />} title="Content Preference" value="Music-only playback" />
            )}
            {match('Appearance') && (
              <LinkRow to="/settings/appearance" icon={<Palette size={20} />} title="Appearance" value="Theme and artwork" />
            )}
            {desktopMatch && (
              <LinkRow to="/settings/desktop" icon={<Monitor size={20} />} title="Desktop" value={DESKTOP_DETAIL} />
            )}
          </Card>
        )}

        {q && !anyMatch && (
          <p className="py-10 text-center type-body text-secondary">No settings match “{query.trim()}”</p>
        )}

        <MigrationCard hidden={!!q} />

        {!q && (
          <footer className="mt-6 mb-2 text-center type-caption-1 leading-[18px] text-secondary">
            <p className="flex flex-wrap items-center justify-center gap-x-2">
              {appVersion ? (
                <button
                  type="button"
                  onClick={() => setNotesOpen(true)}
                  className="cursor-pointer rounded-xs transition-colors hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
                  title="What’s new in this version"
                >
                  BitChord Desktop v{appVersion}
                </button>
              ) : (
                <span>BitChord Desktop</span>
              )}
              {COLOPHON_LINKS.map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-key underline"
                  onClick={(e) => {
                    if (desktop?.openExternal) {
                      e.preventDefault();
                      desktop.openExternal(link.href);
                    }
                  }}
                >
                  {link.label}
                </a>
              ))}
            </p>
            <p>~YouTube Music &amp; Listen Together Backend</p>
          </footer>
        )}
      </div>
      {notesOpen && appVersion && <VersionNotesDialog version={appVersion} onClose={() => setNotesOpen(false)} />}
    </div>
  );
}
