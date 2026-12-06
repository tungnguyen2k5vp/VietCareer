import type { Profile } from "./contracts";

export type ProfileDraft = { base: Profile; draft: Profile; incoming?: Profile };
const content = ({ id: _id, version: _version, createdAt: _date, ...value }: Profile) => value;
const serialize = (value: unknown) => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a],[b])=>a.localeCompare(b))) : item);
export const sameProfileContent = (a: Profile, b: Profile) => serialize(content(a)) === serialize(content(b));
export const isProfileDirty = (state: ProfileDraft) => !sameProfileContent(state.base, state.draft);

// ponytail: rebase claims as one field; add per-claim resolution when concurrent claim editing is needed.
export function rebaseProfile(base: Profile, draft: Profile, server: Profile): Profile {
  const merged = { ...server };
  for (const key of Object.keys(content(draft)) as (keyof ReturnType<typeof content>)[]) {
    if (serialize(draft[key]) !== serialize(base[key])) Object.assign(merged, { [key]: draft[key] });
  }
  return merged;
}

export function receiveProfile(state: ProfileDraft, server: Profile): ProfileDraft {
  if (server.version <= (state.incoming?.version ?? state.base.version)) return state;
  if (!isProfileDirty(state)) return { base: server, draft: server };
  return { ...state, incoming: server };
}

export function acknowledgeProfile(state: ProfileDraft, submitted: Profile, saved: Profile): ProfileDraft {
  if (state.base.version > saved.version) return state;
  const draft = rebaseProfile(submitted, state.draft, saved);
  const incoming = state.incoming && state.incoming.version > saved.version ? state.incoming : undefined;
  return incoming && sameProfileContent(draft, saved)
    ? { base: incoming, draft: incoming }
    : { base: saved, draft, incoming };
}
