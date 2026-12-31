export * from './bridge';

/** Values the desktop may expose for a field-by-field upstream settings review. */
export interface ImportablePreferences {
  showNerdStats?: boolean;
  automixBars?: 4 | 8 | 16;
  automixSameAlbum?: boolean;
  crossfadeSec?: 0 | 3 | 6 | 9 | 12;
  canvas?: boolean;
  artistArt?: boolean;
  motion?: boolean;
  motionQuality?: 'auto' | 'high' | 'low';
  preferSyllables?: boolean;
  offsetMs?: number;
}
export * from './downloadQueue';
