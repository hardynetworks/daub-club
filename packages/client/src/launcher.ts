import { getToken } from './auth.js';
import { GAME_ID, LAUNCHER_API } from './config.js';

const get = async <T>(path: string): Promise<T | null> => {
  try {
    const r = await fetch(`${LAUNCHER_API}${path}`, { headers: { authorization: `Bearer ${getToken()}` } });
    return r.ok ? ((await r.json()) as T) : null;
  } catch { return null; }
};

/** The player's shared audio and video settings from the launcher. */
export const sharedSettings = async (): Promise<unknown> => (await get<{ shared?: unknown }>(`/v1/me/settings?game=${GAME_ID}`))?.shared ?? null;
