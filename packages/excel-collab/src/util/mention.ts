import { convertWorksheetKey } from './util';
import { intToColumnName } from './convert';

/** A collaborator that can be mentioned in a comment. */
export type MentionCandidate = {
  name: string;
  clientId?: number;
  directoryId?: string;
  email?: string;
};

/** Live notification published through awareness when a comment mentions someone. */
export type MentionNotice = {
  id: string;
  /** Awareness client ids of the mentioned collaborators. */
  to: number[];
  from: string;
  cell: string;
  text: string;
  /** Timestamp of the comment (sender's clock). */
  time?: number;
};

/** Collaborators whose `@name` appears in the text (longest names first, so `@User 12` ≠ `@User 1`). */
export function findMentions(text: string, candidates: MentionCandidate[]): MentionCandidate[] {
  const sorted = [...candidates].sort((a, b) => b.name.length - a.name.length);
  let rest = text;
  const result: MentionCandidate[] = [];
  for (const candidate of sorted) {
    const token = `@${candidate.name}`;
    if (!rest.includes(token)) continue;
    result.push(candidate);
    rest = rest.split(token).join(' ');
  }
  return result;
}

/** Splits comment text into plain and mention parts for rendering. */
export function splitMentions(
  text: string,
  names: string[],
): Array<{ text: string; mention: boolean }> {
  const tokens = names
    .filter(Boolean)
    .map((name) => `@${name}`)
    .sort((a, b) => b.length - a.length);
  if (tokens.length === 0) return [{ text, mention: false }];
  const pattern = new RegExp(
    `(${tokens.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
  );
  return text
    .split(pattern)
    .filter((part) => part !== '')
    .map((part) => ({ text: part, mention: tokens.includes(part) }));
}

/** New notices in awareness states addressed to `self`; their ids are added to `seen`. */
export function collectMentionNotices(
  states: Map<number, { [key: string]: unknown }>,
  self: number,
  seen: Set<string>,
): MentionNotice[] {
  const result: MentionNotice[] = [];
  for (const [clientId, state] of states) {
    if (clientId === self) continue;
    const notice = state?.mention as MentionNotice | null | undefined;
    if (!notice || !Array.isArray(notice.to) || seen.has(notice.id)) continue;
    seen.add(notice.id);
    if (notice.to.includes(self)) result.push(notice);
  }
  return result;
}

const USER_NAME_KEY = 'excel-collab-user-name';

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/**
 * The host-provided name, or one generated once per browser and remembered, so that comment
 * authors and @mentions keep meaning the same person across sessions.
 */
export function resolveUserName(provided: string | undefined, fallbackPrefix: string): string {
  const name = provided?.trim();
  if (name) return name;
  const store = storage();
  const saved = store?.getItem(USER_NAME_KEY);
  if (saved) return saved;
  const values = new Uint16Array(1);
  let random: number;
  do {
    random = crypto.getRandomValues(values)[0];
  } while (random >= 63000); // 63000 is the largest multiple of 9000 below 2^16.
  const generated = `${fallbackPrefix} ${1000 + (random % 9000)}`;
  store?.setItem(USER_NAME_KEY, generated);
  return generated;
}

/** Name shown for a collaborator: the one it published, else one derived from its client id. */
export function userDisplayName(user: { clientId: number; name?: string }, prefix: string): string {
  return user.name || `${prefix} ${user.clientId}`;
}

const seenKey = (docId: string) => `excel-collab-mentions-seen:${docId}`;

/** When this browser last caught up with mentions in the document (0 = never). */
export function getMentionsSeenAt(docId: string): number {
  return Number(storage()?.getItem(seenKey(docId)) ?? 0) || 0;
}

/** Moves the marker forward only, so a skewed clock cannot make old mentions reappear. */
export function setMentionsSeenAt(docId: string, time: number): void {
  storage()?.setItem(seenKey(docId), String(Math.max(time, getMentionsSeenAt(docId))));
}

export type OfflineMention = { from: string; cell: string; text: string; time: number };

/**
 * Comments that mention `userName`, were written by someone else and are newer than `since`,
 * oldest first. `cells` is keyed like the model (`sheetId_row_col`).
 */
export function collectOfflineMentions(
  cells: Record<string, { comment?: string | CommentLike[] } | undefined>,
  sheetNames: Record<string, string>,
  userName: string,
  since: number,
): OfflineMention[] {
  const result: OfflineMention[] = [];
  if (!userName) return result;
  for (const [key, cell] of Object.entries(cells)) {
    const comment = cell?.comment;
    if (!Array.isArray(comment)) continue;
    const position = convertWorksheetKey(key);
    if (!position) continue;
    for (const item of comment) {
      if (item.time <= since || item.author === userName) continue;
      if (!item.mentions?.includes(userName)) continue;
      result.push({
        from: item.author,
        cell: `${sheetNames[position.sheetId] ?? ''}!${intToColumnName(position.col)}${position.row + 1}`,
        text: item.text,
        time: item.time,
      });
    }
  }
  return result.sort((a, b) => a.time - b.time);
}

type CommentLike = { author: string; text: string; time: number; mentions?: string[] };
