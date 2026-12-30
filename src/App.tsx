import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  DEFAULT_MAINTENANCE_CONFIG,
  isMaintenanceActive,
  type MaintenanceConfig,
} from '../shared/maintenance.ts';
import type {
  ArtifactFile,
  AspectRatio,
  AssistantMode,
  ChatMessage,
  ChatProject,
  GeneratedImageMeta,
  PendingAttachment,
  ResearchSource,
  StoredAsset,
  VisualEssence,
} from '../shared/types.ts';
import { AmbientBackdrop } from './components/AmbientBackdrop.tsx';
import { ArtifactPanel } from './components/ArtifactPanel.tsx';
import { BrandEmblem } from './components/BrandEmblem.tsx';
import { ChatMessageItem } from './components/ChatMessageItem.tsx';
import { Composer } from './components/Composer.tsx';
import { MaintenanceScreen } from './components/MaintenanceScreen.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { TopBar } from './components/TopBar.tsx';
import { extractArtifactsFromMarkdown, normalizeLanguage } from './lib/artifacts.ts';
import {
  auth,
  createOrUpdateRemoteChat,
  deleteRemoteChat,
  ensureUserProfile,
  fetchChatFiles,
  fetchChatMessages,
  fetchUserChats,
  makeSafeId,
  savePreferredName,
  saveRemoteFile,
  saveRemoteMessage,
  signInWithGoogle,
  signOutUser,
  testConnection,
} from './lib/firebase.ts';
import { cropGeneratedImage, fetchAndCropDirectFallback } from './lib/imageCrop.ts';
import { listAssetsForChatFromIDB, saveAssetToIDB } from './lib/indexedDb.ts';
import { loadGuestState, saveGuestStateDebounced } from './lib/storage.ts';

function getGreeting(name: string): string {
  const hour = new Date().getHours();
  const salutation =
    hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return name.trim() ? `${salutation}, ${name.trim()}` : `${salutation}`;
}

function buildChatTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat';
  return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean;
}

export default function App() {
  // Maintenance gate
  const [maintenance, setMaintenance] = useState<MaintenanceConfig>(DEFAULT_MAINTENANCE_CONFIG);

  // Auth & profile
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [preferredName, setPreferredName] = useState<string>(() => loadGuestState().preferredName);
  const canUseCloud = Boolean(user && user.emailVerified);

  // Workspace state
  const [chats, setChats] = useState<ChatProject[]>(() => loadGuestState().chats);
  const [messagesByChat, setMessagesByChat] = useState<Record<string, ChatMessage[]>>(
    () => loadGuestState().messagesByChat
  );
  const [filesByChat, setFilesByChat] = useState<Record<string, ArtifactFile[]>>(
    () => loadGuestState().filesByChat
  );
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [assets, setAssets] = useState<StoredAsset[]>([]);

  // UI state
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [artifactOpen, setArtifactOpen] = useState(false);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);

  // Composer state
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<AssistantMode>('standard');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('1:1');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [ambientVoice, setAmbientVoice] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const deltaBufRef = useRef('');
  const streamTargetRef = useRef<{ chatId: string; messageId: string } | null>(null);
  const ambientVoiceRef = useRef(ambientVoice);
  ambientVoiceRef.current = ambientVoice;

  const activeChat = useMemo(
    () => chats.find((c) => c.id === activeChatId) || null,
    [chats, activeChatId]
  );

  const activeMessages = useMemo(
    () => (activeChatId ? messagesByChat[activeChatId] || [] : []),
    [messagesByChat, activeChatId]
  );

  const activeFiles = useMemo(
    () => (activeChatId ? filesByChat[activeChatId] || [] : []),
    [filesByChat, activeChatId]
  );

  // 1. Capture-phase guards: block right-click context menu & Ctrl+U / Cmd+U view-source
  useEffect(() => {
    const blockContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };
    const blockViewSource = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && key === 'u') {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('contextmenu', blockContextMenu, { capture: true });
    window.addEventListener('keydown', blockViewSource, { capture: true });
    return () => {
      window.removeEventListener('contextmenu', blockContextMenu, { capture: true });
      window.removeEventListener('keydown', blockViewSource, { capture: true });
    };
  }, []);

  // 2. Check server health & scheduled maintenance flag on mount
  const checkHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as {
        maintenance?: { active?: boolean; enabled?: boolean; reopenAt?: string | null; message?: string };
      };
      if (data.maintenance) {
        setMaintenance({
          enabled: Boolean(data.maintenance.enabled),
          reopenAt: data.maintenance.reopenAt ?? null,
          message: data.maintenance.message || DEFAULT_MAINTENANCE_CONFIG.message,
        });
      }
    } catch {
      // Offline or transient network error — keep cached studio usable
    }
  }, []);

  useEffect(() => {
    void checkHealth();
  }, [checkHealth]);

  // 3. Firebase startup connection test & Auth listener
  useEffect(() => {
    void testConnection();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (nextUser && nextUser.emailVerified) {
        try {
          const profile = await ensureUserProfile(nextUser);
          setPreferredName(profile.preferredName || '');
          const remoteChats = await fetchUserChats(nextUser.uid);
          setChats(remoteChats);
          setMessagesByChat({});
          setFilesByChat({});
          setActiveChatId(null);
          setArtifactOpen(false);
        } catch (err) {
          console.error('Failed to hydrate user data:', err);
        }
      } else {
        const guest = loadGuestState();
        setPreferredName(guest.preferredName || '');
        setChats(guest.chats);
        setMessagesByChat(guest.messagesByChat);
        setFilesByChat(guest.filesByChat);
        setActiveChatId(null);
        setArtifactOpen(false);
      }
    });
    return () => unsub();
  }, []);

  // 4. Persist chats locally via debounced localStorage when signed out or awaiting email verification
  useEffect(() => {
    if (!authReady || canUseCloud) return;
    saveGuestStateDebounced({
      preferredName,
      chats,
      messagesByChat,
      filesByChat,
    });
  }, [authReady, canUseCloud, preferredName, chats, messagesByChat, filesByChat]);

  // 5. Load IndexedDB assets whenever active chat changes
  useEffect(() => {
    if (!activeChatId) {
      setAssets([]);
      return;
    }
    let active = true;
    void listAssetsForChatFromIDB(activeChatId).then((list) => {
      if (active) setAssets(list);
    });
    return () => {
      active = false;
    };
  }, [activeChatId]);

  // Smooth scroll to latest message while chatting
  useEffect(() => {
    if (activeMessages.length > 0) {
      scrollEndRef.current?.scrollIntoView({ behavior: isGenerating ? 'auto' : 'smooth' });
    }
  }, [activeMessages.length, isGenerating]);

  // Clean up any pending RAF, timer, or audio on unmount
  useEffect(() => {
    return () => {
      if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      abortControllerRef.current?.abort();
      audioElRef.current?.pause();
      window.speechSynthesis?.cancel();
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    window.speechSynthesis?.cancel();
    setSpeakingMessageId(null);
  }, []);

  const speakText = useCallback(
    async (text: string, messageId: string) => {
      if (speakingMessageId === messageId) {
        stopSpeaking();
        return;
      }
      stopSpeaking();
      setSpeakingMessageId(messageId);

      try {
        const res = await fetch('/api/voice/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text }),
        });
        if (res.status === 503) {
          const m = (await res.json()) as { maintenance?: boolean; reopenAt?: string | null; message?: string };
          if (m.maintenance) {
            setMaintenance({
              enabled: true,
              reopenAt: m.reopenAt ?? null,
              message: m.message || DEFAULT_MAINTENANCE_CONFIG.message,
            });
          }
          setSpeakingMessageId(null);
          return;
        }
        if (res.ok) {
          const data = (await res.json()) as { audioBase64?: string; mimeType?: string };
          if (data.audioBase64) {
            const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
            audioElRef.current = audio;
            audio.onended = () => setSpeakingMessageId(null);
            audio.onerror = () => setSpeakingMessageId(null);
            await audio.play();
            return;
          }
        }
      } catch {
        // Fallback to browser SpeechSynthesis below
      }

      try {
        if ('speechSynthesis' in window) {
          const plain = text
            .replace(/```[\s\S]*?```/g, ' Code block omitted. ')
            .replace(/[#*_`>]+/g, ' ')
            .trim()
            .slice(0, 900);
          const utter = new SpeechSynthesisUtterance(plain);
          utter.onend = () => setSpeakingMessageId(null);
          utter.onerror = () => setSpeakingMessageId(null);
          window.speechSynthesis.speak(utter);
          return;
        }
      } catch {
        // ignore
      }
      setSpeakingMessageId(null);
    },
    [speakingMessageId, stopSpeaking]
  );

  const handleSignIn = useCallback(async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error('Google Sign-In failed:', err);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const handleSignOut = useCallback(async () => {
    stopSpeaking();
    abortControllerRef.current?.abort();
    await signOutUser();
  }, [stopSpeaking]);

  const handleSavePreferredName = useCallback(
    (name: string) => {
      setPreferredName(name);
      if (canUseCloud && user) {
        void savePreferredName(user.uid, name).catch((err) => console.error(err));
      }
    },
    [canUseCloud, user]
  );

  const handleNewChat = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsGenerating(false);
    setActiveChatId(null);
    setActiveFileId(null);
    setArtifactOpen(false);
    setDraft('');
    setPendingAttachments([]);
  }, []);

  const handleSelectChat = useCallback(
    async (chatId: string) => {
      abortControllerRef.current?.abort();
      setIsGenerating(false);
      setActiveChatId(chatId);
      setActiveFileId(null);

      if (canUseCloud && user) {
        try {
          const [msgs, fls] = await Promise.all([
            fetchChatMessages(user.uid, chatId),
            fetchChatFiles(user.uid, chatId),
          ]);
          setMessagesByChat((prev) => ({ ...prev, [chatId]: msgs }));
          setFilesByChat((prev) => ({ ...prev, [chatId]: fls }));
          if (fls.length > 0) {
            setActiveFileId(fls[0].id);
          } else {
            setArtifactOpen(false);
          }
        } catch (err) {
          console.error('Could not load chat:', err);
        }
      } else {
        const fls = filesByChat[chatId] || [];
        if (fls.length > 0) {
          setActiveFileId(fls[0].id);
        } else {
          setArtifactOpen(false);
        }
      }
    },
    [canUseCloud, user, filesByChat]
  );

  const handleDeleteChat = useCallback(
    async (chatId: string) => {
      setChats((prev) => prev.filter((c) => c.id !== chatId));
      setMessagesByChat((prev) => {
        const copy = { ...prev };
        delete copy[chatId];
        return copy;
      });
      setFilesByChat((prev) => {
        const copy = { ...prev };
        delete copy[chatId];
        return copy;
      });
      if (activeChatId === chatId) {
        setActiveChatId(null);
        setArtifactOpen(false);
        setActiveFileId(null);
      }
      if (canUseCloud && user) {
        try {
          await deleteRemoteChat(user.uid, chatId);
        } catch (err) {
          console.error('Delete chat failed:', err);
        }
      }
    },
    [activeChatId, canUseCloud, user]
  );

  const flushRafDelta = useCallback(() => {
    rafRef.current = null;
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const target = streamTargetRef.current;
    const chunk = deltaBufRef.current;
    if (!target || !chunk) return;
    deltaBufRef.current = '';
    setMessagesByChat((prev) => {
      const list = prev[target.chatId];
      if (!list) return prev;
      return {
        ...prev,
        [target.chatId]: list.map((m) =>
          m.id === target.messageId ? { ...m, content: m.content + chunk } : m
        ),
      };
    });
  }, []);

  // Throttle streaming markdown commits to ~55ms + RAF so typing, scrolling, and animations stay locked at 60fps
  const scheduleDelta = useCallback(
    (chatId: string, messageId: string, text: string) => {
      streamTargetRef.current = { chatId, messageId };
      deltaBufRef.current += text;
      if (flushTimerRef.current === null && rafRef.current === null) {
        flushTimerRef.current = window.setTimeout(() => {
          flushTimerRef.current = null;
          rafRef.current = requestAnimationFrame(flushRafDelta);
        }, 55);
      }
    },
    [flushRafDelta]
  );

  const handleOpenCodeInPanel = useCallback(
    (filename: string, language: string, code: string) => {
      const chatId = activeChatId || makeSafeId('chat');
      const now = Date.now();
      const normLang = normalizeLanguage(language);
      setFilesByChat((prev) => {
        const existing = prev[chatId] || [];
        const match = existing.find((f) => f.name === filename);
        if (match) {
          const updated = existing.map((f) =>
            f.id === match.id ? { ...f, content: code, language: normLang, updatedAtMs: now } : f
          );
          setActiveFileId(match.id);
          return { ...prev, [chatId]: updated };
        }
        const created: ArtifactFile = {
          id: makeSafeId('file'),
          chatId,
          name: filename.slice(0, 120),
          language: normLang,
          content: code,
          createdAtMs: now,
          updatedAtMs: now,
        };
        setActiveFileId(created.id);
        return { ...prev, [chatId]: [...existing, created] };
      });
      setArtifactOpen(true);
    },
    [activeChatId]
  );

  const handleUpdateFileContent = useCallback(
    (fileId: string, content: string) => {
      if (!activeChatId) return;
      const now = Date.now();
      let updatedFile: ArtifactFile | null = null;
      setFilesByChat((prev) => {
        const list = prev[activeChatId] || [];
        return {
          ...prev,
          [activeChatId]: list.map((f) => {
            if (f.id === fileId) {
              updatedFile = { ...f, content, updatedAtMs: now };
              return updatedFile;
            }
            return f;
          }),
        };
      });
      if (canUseCloud && user && updatedFile) {
        void saveRemoteFile(user.uid, updatedFile).catch((err) => console.error(err));
      }
    },
    [activeChatId, canUseCloud, user]
  );

  const sendMessage = useCallback(
    async (overridePrompt?: string, overrideMode?: AssistantMode, overrideRatio?: AspectRatio) => {
      const promptText = (overridePrompt !== undefined ? overridePrompt : draft).trim();
      const useMode = overrideMode || mode;
      const useRatio = overrideRatio || aspectRatio;
      const attachmentsToSend = overridePrompt !== undefined ? [] : pendingAttachments;

      if (!promptText && attachmentsToSend.length === 0) return;
      if (isGenerating) return;

      stopSpeaking();
      const now = Date.now();
      let chatId = activeChatId;
      let isNewChat = false;

      if (!chatId) {
        chatId = makeSafeId('chat');
        isNewChat = true;
        const newChat: ChatProject = {
          id: chatId,
          ownerId: user?.uid,
          title: buildChatTitle(promptText || attachmentsToSend[0]?.name || 'New chat'),
          mode: useMode,
          createdAtMs: now,
          updatedAtMs: now,
        };
        setChats((prev) => [newChat, ...prev]);
        setActiveChatId(chatId);
        if (canUseCloud && user) {
          void createOrUpdateRemoteChat(user.uid, newChat, true).catch((err) => console.error(err));
        }
      } else {
        setChats((prev) =>
          prev
            .map((c) => (c.id === chatId ? { ...c, mode: useMode, updatedAtMs: now } : c))
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
        );
      }

      // Save user-uploaded images locally into IndexedDB for asset gallery/preview injection
      for (const att of attachmentsToSend) {
        if (att.kind === 'image' && att.dataUrl) {
          const assetId = att.assetId || makeSafeId('asset');
          const stored: StoredAsset = {
            id: assetId,
            chatId,
            name: att.name,
            kind: 'uploaded',
            mimeType: att.mimeType,
            dataUrl: att.dataUrl,
            createdAtMs: now,
          };
          void saveAssetToIDB(stored).then(() => {
            setAssets((prev) => [stored, ...prev.filter((a) => a.id !== stored.id)]);
          });
        }
      }

      const userMessage: ChatMessage = {
        id: makeSafeId('msg'),
        ownerId: user?.uid,
        chatId,
        role: 'user',
        content: promptText || 'Attached item(s)',
        mode: useMode,
        attachmentNames: attachmentsToSend.map((a) => a.name),
        localAttachments: attachmentsToSend,
        createdAtMs: now,
      };

      const assistantMsgId = makeSafeId('msg');
      const placeholderLabel =
        useMode === 'image'
          ? 'Creating image…'
          : useMode === 'research'
          ? 'Searching…'
          : 'Thinking…';

      const assistantMessage: ChatMessage = {
        id: assistantMsgId,
        ownerId: user?.uid,
        chatId,
        role: 'assistant',
        content: '',
        mode: useMode,
        isStreaming: true,
        statusLabel: placeholderLabel,
        createdAtMs: now + 1,
      };

      const priorHistory = (messagesByChat[chatId] || [])
        .filter((m) => m.content && !m.imageMeta) // Exclude generated image metadata from unrelated follow-up chat payloads
        .slice(-24)
        .map((m) => ({ role: m.role, content: m.content }));

      setMessagesByChat((prev) => ({
        ...prev,
        [chatId!]: [...(prev[chatId!] || []), userMessage, assistantMessage],
      }));

      if (overridePrompt === undefined) {
        setDraft('');
        setPendingAttachments([]);
      }
      setIsGenerating(true);

      if (canUseCloud && user) {
        void saveRemoteMessage(user.uid, userMessage).catch((err) => console.error(err));
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;

      let accumulatedText = '';
      let finalSources: ResearchSource[] | undefined;
      let finalEssence: VisualEssence | undefined;
      let finalImageMeta: GeneratedImageMeta | undefined;

      try {
        const response = await fetch('/api/chat-stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: promptText,
            mode: useMode,
            imageMode: useMode === 'image',
            aspectRatio: useRatio,
            history: priorHistory,
            preferredName,
            attachments: attachmentsToSend.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              kind: a.kind,
              ...(a.kind === 'image' && a.dataUrl ? { dataUrl: a.dataUrl } : {}),
              ...(a.kind === 'file' && a.textContent ? { textContent: a.textContent } : {}),
            })),
          }),
          signal: controller.signal,
        });

        if (response.status === 503) {
          const data = (await response.json()) as {
            maintenance?: boolean;
            reopenAt?: string | null;
            message?: string;
          };
          if (data.maintenance) {
            setMaintenance({
              enabled: true,
              reopenAt: data.reopenAt ?? null,
              message: data.message || DEFAULT_MAINTENANCE_CONFIG.message,
            });
            return;
          }
        }

        if (!response.ok || !response.body) {
          throw new Error(`Request failed (${response.status}).`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const blocks = buffer.split('\n\n');
          buffer = blocks.pop() ?? '';

          for (const block of blocks) {
            const lines = block.split('\n');
            let eventName = 'message';
            let dataRaw = '';
            for (const line of lines) {
              if (line.startsWith(':')) continue; // keepalive ping
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
            }
            if (!dataRaw) continue;
            let payload: Record<string, unknown>;
            try {
              payload = JSON.parse(dataRaw) as Record<string, unknown>;
            } catch {
              continue;
            }

            if (eventName === 'status' && typeof payload.label === 'string') {
              setMessagesByChat((prev) => ({
                ...prev,
                [chatId!]: (prev[chatId!] || []).map((m) =>
                  m.id === assistantMsgId ? { ...m, statusLabel: payload.label as string } : m
                ),
              }));
            } else if (eventName === 'delta' && typeof payload.text === 'string') {
              accumulatedText += payload.text;
              scheduleDelta(chatId, assistantMsgId, payload.text);
            } else if (eventName === 'sources' && Array.isArray(payload.sources)) {
              finalSources = payload.sources as ResearchSource[];
              setMessagesByChat((prev) => ({
                ...prev,
                [chatId!]: (prev[chatId!] || []).map((m) =>
                  m.id === assistantMsgId ? { ...m, sources: finalSources } : m
                ),
              }));
            } else if (eventName === 'visual_essence' && payload.essence) {
              finalEssence = payload.essence as VisualEssence;
              setMessagesByChat((prev) => ({
                ...prev,
                [chatId!]: (prev[chatId!] || []).map((m) =>
                  m.id === assistantMsgId ? { ...m, visualEssence: finalEssence } : m
                ),
              }));
            } else if (eventName === 'image') {
              const imgPrompt = String(payload.prompt || promptText);
              const imgRatio = (payload.aspectRatio as AspectRatio) || useRatio;
              let cropped: { dataUrl: string; width: number; height: number };

              if (typeof payload.dataUrl === 'string') {
                cropped = await cropGeneratedImage(payload.dataUrl);
              } else if (typeof payload.fallbackDirectUrl === 'string') {
                cropped = await fetchAndCropDirectFallback(payload.fallbackDirectUrl);
              } else {
                throw new Error('No image returned.');
              }

              const assetId = makeSafeId('gen');
              const stored: StoredAsset = {
                id: assetId,
                chatId,
                name: `${imgPrompt.slice(0, 36)}.png`,
                kind: 'generated',
                mimeType: 'image/png',
                dataUrl: cropped.dataUrl,
                prompt: imgPrompt,
                aspectRatio: imgRatio,
                createdAtMs: Date.now(),
              };
              await saveAssetToIDB(stored);
              setAssets((prev) => [stored, ...prev]);

              finalImageMeta = {
                assetId,
                prompt: imgPrompt,
                aspectRatio: imgRatio,
                width: cropped.width,
                height: cropped.height,
              };
              accumulatedText = '';

              setMessagesByChat((prev) => ({
                ...prev,
                [chatId!]: (prev[chatId!] || []).map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, imageMeta: finalImageMeta, isStreaming: false, statusLabel: undefined }
                    : m
                ),
              }));
            } else if (eventName === 'error') {
              const errMsg = typeof payload.error === 'string' ? payload.error : 'Generation interrupted.';
              accumulatedText = accumulatedText || errMsg;
              setMessagesByChat((prev) => ({
                ...prev,
                [chatId!]: (prev[chatId!] || []).map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: accumulatedText, isStreaming: false, statusLabel: undefined }
                    : m
                ),
              }));
            }
          }
        }
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          const message =
            err instanceof Error ? err.message : 'Unable to complete that request right now.';
          accumulatedText = accumulatedText || message;
        }
      } finally {
        if (flushTimerRef.current !== null) {
          window.clearTimeout(flushTimerRef.current);
          flushTimerRef.current = null;
        }
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
        }
        flushRafDelta();
        setIsGenerating(false);
        abortControllerRef.current = null;

        // Finalize assistant message cleanly
        setMessagesByChat((prev) => ({
          ...prev,
          [chatId!]: (prev[chatId!] || []).map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: accumulatedText || m.content,
                  isStreaming: false,
                  statusLabel: undefined,
                  ...(finalSources ? { sources: finalSources } : {}),
                  ...(finalEssence ? { visualEssence: finalEssence } : {}),
                  ...(finalImageMeta ? { imageMeta: finalImageMeta } : {}),
                }
              : m
          ),
        }));

        // Extract runnable artifacts from assistant Markdown into Live Studio panel
        if (accumulatedText) {
          const currentFiles = filesByChat[chatId!] || [];
          const extracted = extractArtifactsFromMarkdown(accumulatedText, chatId!, currentFiles);
          if (extracted.length > 0) {
            setFilesByChat((prev) => {
              const byName = new Map((prev[chatId!] || []).map((f) => [f.name, f]));
              for (const f of extracted) byName.set(f.name, f);
              return { ...prev, [chatId!]: Array.from(byName.values()) };
            });
            const preferredPreview =
              extracted.find((f) => f.language === 'html') || extracted[0];
            setActiveFileId(preferredPreview.id);
            setArtifactOpen(true);

            if (canUseCloud && user) {
              for (const f of extracted) {
                void saveRemoteFile(user.uid, f).catch((err) => console.error(err));
              }
            }
          }
        }

        // Persist finalized assistant message to Firestore (no raw binary image bytes)
        if (canUseCloud && user && (accumulatedText || finalImageMeta)) {
          const finalized: ChatMessage = {
            id: assistantMsgId,
            ownerId: user.uid,
            chatId: chatId!,
            role: 'assistant',
            content: accumulatedText,
            mode: useMode,
            ...(finalSources ? { sources: finalSources } : {}),
            ...(finalEssence ? { visualEssence: finalEssence } : {}),
            ...(finalImageMeta ? { imageMeta: finalImageMeta } : {}),
            createdAtMs: Date.now(),
          };
          void saveRemoteMessage(user.uid, finalized).catch((err) => console.error(err));
          if (!isNewChat) {
            const targetChat = chats.find((c) => c.id === chatId);
            if (targetChat) {
              void createOrUpdateRemoteChat(user.uid, targetChat, false).catch(() => {});
            }
          }
        }

        // Hands-free ambient voice mode: speak reply aloud
        if (ambientVoiceRef.current && accumulatedText && !finalImageMeta) {
          void speakText(accumulatedText, assistantMsgId);
        }
      }
    },
    [
      activeChatId,
      aspectRatio,
      canUseCloud,
      chats,
      draft,
      filesByChat,
      flushRafDelta,
      isGenerating,
      messagesByChat,
      mode,
      pendingAttachments,
      preferredName,
      scheduleDelta,
      speakText,
      stopSpeaking,
      user,
    ]
  );

  const handleStop = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsGenerating(false);
  }, []);

  const handleRetryImage = useCallback(
    (meta: GeneratedImageMeta) => {
      void sendMessage(meta.prompt, 'image', meta.aspectRatio);
    },
    [sendMessage]
  );

  const handleAskAiToFix = useCallback(
    (errorSummary: string, file: ArtifactFile) => {
      const fixPrompt = `The live preview of \`${file.name}\` threw the following runtime error(s):\n\n\`\`\`\n${errorSummary}\n\`\`\`\n\nPlease fix the bug and return the complete corrected \`${file.name}\` file.`;
      void sendMessage(fixPrompt, 'standard');
    },
    [sendMessage]
  );

  const handleCopyMessage = useCallback((id: string, text: string) => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedMessageId(id);
      window.setTimeout(() => setCopiedMessageId(null), 1500);
    });
  }, []);

  const handleTranscriptReady = useCallback(
    (text: string) => {
      if (ambientVoiceRef.current) {
        void sendMessage(text);
      } else {
        setDraft((prev) => (prev ? `${prev} ${text}` : text));
      }
    },
    [sendMessage]
  );

  const handleToggleSidebar = useCallback(() => setSidebarOpen((v) => !v), []);
  const handleCloseMobileSidebar = useCallback(() => setSidebarOpen(false), []);
  const handleToggleArtifact = useCallback(() => setArtifactOpen((v) => !v), []);
  const handleCloseArtifact = useCallback(() => setArtifactOpen(false), []);
  const handleAddAttachment = useCallback(
    (att: PendingAttachment) => setPendingAttachments((prev) => [...prev, att]),
    []
  );
  const handleRemoveAttachment = useCallback(
    (id: string) => setPendingAttachments((prev) => prev.filter((a) => a.id !== id)),
    []
  );
  const handleToggleAmbientVoice = useCallback(() => setAmbientVoice((v) => !v), []);
  const handleSubmitDraft = useCallback(() => {
    void sendMessage();
  }, [sendMessage]);
  const handleSelectChatStable = useCallback((id: string) => void handleSelectChat(id), [handleSelectChat]);
  const handleDeleteChatStable = useCallback((id: string) => void handleDeleteChat(id), [handleDeleteChat]);
  const handleSignInStable = useCallback(() => void handleSignIn(), [handleSignIn]);
  const handleSignOutStable = useCallback(() => void handleSignOut(), [handleSignOut]);
  const handleSpeakStable = useCallback((text: string, id: string) => void speakText(text, id), [speakText]);

  // If scheduled maintenance is active, display sage countdown screen
  if (isMaintenanceActive(maintenance)) {
    return (
      <MaintenanceScreen
        reopenAt={maintenance.reopenAt}
        message={maintenance.message}
        onReopen={() => {
          setMaintenance((prev) => ({ ...prev, enabled: false }));
          void checkHealth();
        }}
      />
    );
  }

  const isWelcome = !activeChatId || activeMessages.length === 0;

  return (
    <div className="relative flex h-dvh w-full overflow-hidden text-[#172033]">
      <AmbientBackdrop />

      <Sidebar
        open={sidebarOpen}
        onCloseMobile={handleCloseMobileSidebar}
        chats={chats}
        activeChatId={activeChatId}
        onSelectChat={handleSelectChatStable}
        onNewChat={handleNewChat}
        onDeleteChat={handleDeleteChatStable}
        preferredName={preferredName}
        onSavePreferredName={handleSavePreferredName}
        isSignedIn={Boolean(user)}
      />

      <div className="relative z-10 flex min-w-0 flex-1 flex-col">
        <TopBar
          chatTitle={activeChat?.title || 'Anti Code by PS Devs'}
          sidebarOpen={sidebarOpen}
          onToggleSidebar={handleToggleSidebar}
          onNewChat={handleNewChat}
          hasArtifacts={activeFiles.length > 0}
          artifactOpen={artifactOpen}
          onToggleArtifact={handleToggleArtifact}
          user={user}
          preferredName={preferredName}
          onSignIn={handleSignInStable}
          onSignOut={handleSignOutStable}
          signingIn={signingIn}
        />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Chat / Welcome viewport */}
          <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
            {isWelcome ? (
              <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-4 py-10 sm:px-6">
                <div className="flex w-full max-w-[720px] flex-col items-center text-center">
                  <BrandEmblem size={64} />
                  <p className="mt-4 text-xs font-medium tracking-wide text-[#526058]">
                    Anti Code by PS Devs
                  </p>
                  <h2 className="mt-2 text-balance text-3xl font-semibold tracking-tight text-[#172033] sm:text-4xl">
                    {getGreeting(preferredName)}
                  </h2>
                  <p className="mt-2 max-w-md text-sm text-[#526058]">
                    Drop a prompt, image, or code — we&apos;ll cook something fast and clean.
                  </p>

                  <div className="mt-8 w-full text-left">
                    <Composer
                      centered
                      autoFocus
                      value={draft}
                      onChange={setDraft}
                      onSubmit={handleSubmitDraft}
                      onStop={handleStop}
                      isGenerating={isGenerating}
                      mode={mode}
                      onModeChange={setMode}
                      aspectRatio={aspectRatio}
                      onAspectRatioChange={setAspectRatio}
                      attachments={pendingAttachments}
                      onAddAttachment={handleAddAttachment}
                      onRemoveAttachment={handleRemoveAttachment}
                      ambientVoice={ambientVoice}
                      onToggleAmbientVoice={handleToggleAmbientVoice}
                      onTranscriptReady={handleTranscriptReady}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
                  <div className="mx-auto max-w-[820px] space-y-6">
                    {activeMessages.map((msg) => (
                      <ChatMessageItem
                        key={msg.id}
                        message={msg}
                        isGenerating={isGenerating}
                        isCopied={copiedMessageId === msg.id}
                        isSpeaking={speakingMessageId === msg.id}
                        onCopy={handleCopyMessage}
                        onSpeak={handleSpeakStable}
                        onRetryImage={handleRetryImage}
                        onOpenInPanel={handleOpenCodeInPanel}
                      />
                    ))}
                    <div ref={scrollEndRef} />
                  </div>
                </div>

                {/* Sticky bottom composer */}
                <div className="shrink-0 px-4 pb-4 pt-2 sm:px-6">
                  <Composer
                    value={draft}
                    onChange={setDraft}
                    onSubmit={handleSubmitDraft}
                    onStop={handleStop}
                    isGenerating={isGenerating}
                    mode={mode}
                    onModeChange={setMode}
                    aspectRatio={aspectRatio}
                    onAspectRatioChange={setAspectRatio}
                    attachments={pendingAttachments}
                    onAddAttachment={handleAddAttachment}
                    onRemoveAttachment={handleRemoveAttachment}
                    ambientVoice={ambientVoice}
                    onToggleAmbientVoice={handleToggleAmbientVoice}
                    onTranscriptReady={handleTranscriptReady}
                  />
                </div>
              </>
            )}
          </main>

          {/* Split-screen Live Artifact Panel */}
          <ArtifactPanel
            open={artifactOpen}
            onClose={handleCloseArtifact}
            files={activeFiles}
            activeFileId={activeFileId}
            onSelectFile={setActiveFileId}
            onUpdateFileContent={handleUpdateFileContent}
            assets={assets}
            onAskAiToFix={handleAskAiToFix}
          />
        </div>
      </div>

      <OfflineIndicator />
    </div>
  );
}
