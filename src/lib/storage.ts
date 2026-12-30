import type { ArtifactFile, ChatMessage, ChatProject } from '../../shared/types.ts';

const GUEST_STORAGE_KEY = 'anticode_guest_state_v1';

export interface GuestStateSnapshot {
  preferredName: string;
  chats: ChatProject[];
  messagesByChat: Record<string, ChatMessage[]>;
  filesByChat: Record<string, ArtifactFile[]>;
}

const EMPTY_SNAPSHOT: GuestStateSnapshot = {
  preferredName: '',
  chats: [],
  messagesByChat: {},
  filesByChat: {},
};

export function loadGuestState(): GuestStateSnapshot {
  try {
    const raw = localStorage.getItem(GUEST_STORAGE_KEY);
    if (!raw) return EMPTY_SNAPSHOT;
    const parsed = JSON.parse(raw) as Partial<GuestStateSnapshot>;
    return {
      preferredName: typeof parsed.preferredName === 'string' ? parsed.preferredName : '',
      chats: Array.isArray(parsed.chats) ? parsed.chats : [],
      messagesByChat: parsed.messagesByChat && typeof parsed.messagesByChat === 'object' ? parsed.messagesByChat : {},
      filesByChat: parsed.filesByChat && typeof parsed.filesByChat === 'object' ? parsed.filesByChat : {},
    };
  } catch {
    return EMPTY_SNAPSHOT;
  }
}

let saveTimer: number | null = null;

export function saveGuestStateDebounced(snapshot: GuestStateSnapshot, delayMs = 600): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    try {
      // Strip transient local image data URLs before persisting to localStorage
      const compactMessages: Record<string, ChatMessage[]> = {};
      for (const [chatId, msgs] of Object.entries(snapshot.messagesByChat)) {
        compactMessages[chatId] = msgs.map(({ localAttachments: _la, isStreaming: _is, statusLabel: _sl, ...rest }) => rest);
      }
      const payload: GuestStateSnapshot = {
        preferredName: snapshot.preferredName,
        chats: snapshot.chats.slice(0, 40),
        messagesByChat: compactMessages,
        filesByChat: snapshot.filesByChat,
      };
      localStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Handle quota gracefully
    }
  }, delayMs);
}
