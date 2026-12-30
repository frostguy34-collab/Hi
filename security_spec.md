# Security Specification — Anti Code by PS Devs

## 1. Data Invariants
1. User profiles (`/users/{userId}`) contain PII (`email`) and are strictly readable and writable only by the authenticated owner (`request.auth.uid == userId`). No list access is permitted on `/users`.
2. Chat workspaces (`/users/{userId}/chats/{chatId}`) belong exclusively to `userId` (`ownerId == request.auth.uid == userId`). `ownerId`, `id`, and `createdAt` are immutable after creation.
3. Messages (`/users/{userId}/chats/{chatId}/messages/{messageId}`) require the parent chat document to exist and be owned by `request.auth.uid`. Messages cannot contain unbounded arrays (`sources <= 30`, `attachmentNames <= 20`) or arbitrary shadow fields. Raw image bytes are stored locally in IndexedDB, never in Firestore documents.
4. Artifact files (`/users/{userId}/chats/{chatId}/files/{fileId}`) require the parent chat document to exist and be owned by `request.auth.uid`. Size limits prevent denial-of-wallet payloads.
5. All writes require verified email (`request.auth.token.email_verified == true`) and server timestamps (`request.time`).
6. All document IDs match `^[a-zA-Z0-9_\-]+$` and are at most 128 characters.

## 2. The Dirty Dozen Adversarial Payloads
1. **Cross-user profile read**: Authenticated user B attempts `get /users/userA` -> `PERMISSION_DENIED`.
2. **Profile list scraping**: Authenticated user attempts `list /users` -> `PERMISSION_DENIED`.
3. **Shadow field on profile create**: User sends `{ uid, displayName, preferredName, email, createdAt, updatedAt, isAdmin: true }` -> `PERMISSION_DENIED` (`hasOnly` check).
4. **Unverified email write**: User with `email_verified: false` creates a chat -> `PERMISSION_DENIED`.
5. **Owner spoofing on chat create**: User A creates chat with `ownerId: "userB"` -> `PERMISSION_DENIED`.
6. **Immutable owner tampering**: User A updates chat changing `ownerId` -> `PERMISSION_DENIED`.
7. **Forged client timestamp**: User creates chat with `createdAt: 2020-01-01` -> `PERMISSION_DENIED` (`== request.time`).
8. **ID poisoning**: User creates `/users/userA/chats/` with 200-character or space-containing ID -> `PERMISSION_DENIED`.
9. **Orphaned message**: User creates message under nonexistent `chatId` -> `PERMISSION_DENIED` (parent `get()` check).
10. **Oversized message content**: User submits 250,000-character `content` -> `PERMISSION_DENIED`.
11. **Unbounded sources array**: User attaches 35 entries in `sources` -> `PERMISSION_DENIED`.
12. **Value poisoning on file update**: User updates `files/{fileId}` setting `language: 12345` or adding ghost key `exec: true` -> `PERMISSION_DENIED` (`isValidArtifactFile` + `affectedKeys().hasOnly`).
