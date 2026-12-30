import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { ArtifactFile, AssistantMode, ChatMessage, ChatProject } from '../../shared/types.ts';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testConnection(): Promise<void> {
  if (connectionTested) return;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    // permission-denied is expected on default-deny test doc and confirms online connectivity
  }
}

export function makeSafeId(prefix = 'id'): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${raw.replace(/[^a-zA-Z0-9_\-]/g, '_')}`.slice(0, 120);
}

function toMs(value: unknown): number {
  if (typeof value === 'number') return value;
  if (value && typeof (value as Timestamp).toMillis === 'function') {
    return (value as Timestamp).toMillis();
  }
  return Date.now();
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export interface RemoteUserProfile {
  uid: string;
  displayName: string;
  preferredName: string;
  email: string;
  photoURL?: string;
}

export async function ensureUserProfile(user: User): Promise<RemoteUserProfile> {
  const ref = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  try {
    const snap = await getDoc(ref);
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Creator').slice(0, 100);
    const email = (user.email || '').slice(0, 254);
    const photoURL = (user.photoURL || '').slice(0, 1024);

    if (snap.exists()) {
      const data = snap.data();
      const preferredName = typeof data.preferredName === 'string' ? data.preferredName : '';
      // Sync displayName / photoURL only if changed
      if (data.displayName !== displayName || (photoURL && data.photoURL !== photoURL)) {
        await updateDoc(ref, {
          displayName,
          ...(photoURL ? { photoURL } : {}),
          updatedAt: serverTimestamp(),
        });
      }
      return {
        uid: user.uid,
        displayName,
        preferredName,
        email: String(data.email || email),
        photoURL: photoURL || (typeof data.photoURL === 'string' ? data.photoURL : undefined),
      };
    }

    const payload: Record<string, unknown> = {
      uid: user.uid,
      displayName,
      preferredName: '',
      email,
      ...(photoURL ? { photoURL } : {}),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: user.uid,
      displayName,
      preferredName: '',
      email,
      photoURL: photoURL || undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function savePreferredName(userId: string, preferredName: string): Promise<void> {
  const path = `users/${userId}`;
  try {
    await updateDoc(doc(db, 'users', userId), {
      preferredName: preferredName.trim().slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchUserChats(userId: string): Promise<ChatProject[]> {
  const path = `users/${userId}/chats`;
  try {
    const q = query(
      collection(db, 'users', userId, 'chats'),
      where('ownerId', '==', userId),
      orderBy('updatedAt', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        ownerId: String(data.ownerId || userId),
        title: String(data.title || 'New chat'),
        mode: (data.mode as AssistantMode) || 'standard',
        createdAtMs: toMs(data.createdAt),
        updatedAtMs: toMs(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createOrUpdateRemoteChat(
  userId: string,
  chat: ChatProject,
  isNew: boolean
): Promise<void> {
  const path = `users/${userId}/chats/${chat.id}`;
  const ref = doc(db, 'users', userId, 'chats', chat.id);
  const title = (chat.title || 'New chat').trim().slice(0, 120) || 'New chat';
  try {
    if (isNew) {
      await setDoc(ref, {
        id: chat.id,
        ownerId: userId,
        title,
        mode: chat.mode,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        title,
        mode: chat.mode,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteRemoteChat(userId: string, chatId: string): Promise<void> {
  const path = `users/${userId}/chats/${chatId}`;
  try {
    // Delete child messages and files first to keep DB clean
    const msgsSnap = await getDocs(
      query(collection(db, 'users', userId, 'chats', chatId, 'messages'), where('ownerId', '==', userId), limit(200))
    );
    await Promise.all(msgsSnap.docs.map((d) => deleteDoc(d.ref)));

    const filesSnap = await getDocs(
      query(collection(db, 'users', userId, 'chats', chatId, 'files'), where('ownerId', '==', userId), limit(100))
    );
    await Promise.all(filesSnap.docs.map((d) => deleteDoc(d.ref)));

    await deleteDoc(doc(db, 'users', userId, 'chats', chatId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchChatMessages(userId: string, chatId: string): Promise<ChatMessage[]> {
  const path = `users/${userId}/chats/${chatId}/messages`;
  try {
    const q = query(
      collection(db, 'users', userId, 'chats', chatId, 'messages'),
      where('ownerId', '==', userId),
      orderBy('createdAt', 'asc'),
      limit(150)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        ownerId: String(data.ownerId || userId),
        chatId: String(data.chatId || chatId),
        role: data.role === 'user' ? 'user' : 'assistant',
        content: String(data.content || ''),
        mode: (data.mode as AssistantMode) || 'standard',
        ...(Array.isArray(data.sources) ? { sources: data.sources } : {}),
        ...(data.visualEssence ? { visualEssence: data.visualEssence } : {}),
        ...(data.imageMeta ? { imageMeta: data.imageMeta } : {}),
        ...(Array.isArray(data.attachmentNames) ? { attachmentNames: data.attachmentNames } : {}),
        createdAtMs: toMs(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveRemoteMessage(userId: string, message: ChatMessage): Promise<void> {
  const path = `users/${userId}/chats/${message.chatId}/messages/${message.id}`;
  const ref = doc(db, 'users', userId, 'chats', message.chatId, 'messages', message.id);

  // Enforce blueprint volumetric constraints & omit raw binary images
  const payload: Record<string, unknown> = {
    id: message.id,
    ownerId: userId,
    chatId: message.chatId,
    role: message.role,
    content: (message.content || '').slice(0, 200_000),
    mode: message.mode,
    createdAt: serverTimestamp(),
  };

  if (message.sources && message.sources.length > 0) {
    payload.sources = message.sources.slice(0, 30).map((s) => ({
      url: String(s.url || '').slice(0, 1024),
      ...(s.title ? { title: String(s.title).slice(0, 200) } : {}),
    }));
  }

  if (message.visualEssence) {
    payload.visualEssence = {
      palette: (message.visualEssence.palette || []).slice(0, 12).map((c) => String(c).slice(0, 40)),
      mood: String(message.visualEssence.mood || '').slice(0, 200),
      typography: String(message.visualEssence.typography || '').slice(0, 300),
      sections: (message.visualEssence.sections || []).slice(0, 16).map((s) => String(s).slice(0, 120)),
      summary: String(message.visualEssence.summary || '').slice(0, 1000),
    };
  }

  if (message.imageMeta) {
    payload.imageMeta = {
      assetId: String(message.imageMeta.assetId).slice(0, 128),
      prompt: String(message.imageMeta.prompt || '').slice(0, 2000),
      aspectRatio: message.imageMeta.aspectRatio,
      ...(typeof message.imageMeta.width === 'number' ? { width: Math.min(4096, Math.max(64, Math.round(message.imageMeta.width))) } : {}),
      ...(typeof message.imageMeta.height === 'number' ? { height: Math.min(4096, Math.max(64, Math.round(message.imageMeta.height))) } : {}),
    };
  }

  if (message.attachmentNames && message.attachmentNames.length > 0) {
    payload.attachmentNames = message.attachmentNames.slice(0, 20).map((n) => String(n).slice(0, 160));
  }

  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchChatFiles(userId: string, chatId: string): Promise<ArtifactFile[]> {
  const path = `users/${userId}/chats/${chatId}/files`;
  try {
    const q = query(
      collection(db, 'users', userId, 'chats', chatId, 'files'),
      where('ownerId', '==', userId),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        ownerId: String(data.ownerId || userId),
        chatId: String(data.chatId || chatId),
        name: String(data.name || 'file.txt'),
        language: String(data.language || 'text'),
        content: String(data.content || ''),
        createdAtMs: toMs(data.createdAt),
        updatedAtMs: toMs(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveRemoteFile(userId: string, file: ArtifactFile): Promise<void> {
  const path = `users/${userId}/chats/${file.chatId}/files/${file.id}`;
  const ref = doc(db, 'users', userId, 'chats', file.chatId, 'files', file.id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        name: file.name.slice(0, 128),
        language: file.language.slice(0, 40),
        content: file.content.slice(0, 300_000),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: file.id,
        ownerId: userId,
        chatId: file.chatId,
        name: file.name.slice(0, 128),
        language: file.language.slice(0, 40),
        content: file.content.slice(0, 300_000),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
