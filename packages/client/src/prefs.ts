// This player's own choices, kept on this device.
import { DEFAULT_SETTINGS, INKS, STAMPS, sanitizeSettings, type Ink, type Stamp, type TableSettings } from '@daub/rules';

const KEY = 'daub-club';
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') ?? {}; } catch { return {}; } };
const saved = load();

export const prefs = {
  ink: (Object.hasOwn(INKS, saved.ink ?? '') ? saved.ink : null) as Ink | null,
  stamp: (Object.hasOwn(STAMPS, saved.stamp ?? '') ? saved.stamp : 'dot') as Stamp,
  /** The game's own sounds (not voice chat). */
  sound: saved.sound !== false,
  /** Numbers read out loud. */
  caller: saved.caller !== false,
  nicknames: saved.nicknames !== false,
  cameras: saved.cameras !== false,
  /** Size of the camera stands, 60 to 130 percent. */
  size: Math.min(130, Math.max(60, Number(saved.size) || 100)),
  /** The last games this player hosted, for their next table. */
  host: sanitizeSettings({ ...DEFAULT_SETTINGS, ...(saved.host ?? {}), name: '' }) as TableSettings,
};
export type Prefs = typeof prefs;
export function setPrefs(p: Partial<Prefs>) {
  Object.assign(prefs, p);
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private window */ }
}
