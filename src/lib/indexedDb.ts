import { del, get, keys, set } from 'idb-keyval';
import type { StoredAsset } from '../../shared/types.ts';

const ASSET_PREFIX = 'anticode_asset:';

export async function saveAssetToIDB(asset: StoredAsset): Promise<void> {
  try {
    await set(`${ASSET_PREFIX}${asset.id}`, asset);
  } catch (err) {
    console.warn('Could not persist asset to IndexedDB:', err);
  }
}

export async function getAssetFromIDB(assetId: string): Promise<StoredAsset | undefined> {
  try {
    return await get<StoredAsset>(`${ASSET_PREFIX}${assetId}`);
  } catch {
    return undefined;
  }
}

export async function deleteAssetFromIDB(assetId: string): Promise<void> {
  try {
    await del(`${ASSET_PREFIX}${assetId}`);
  } catch {
    // ignore
  }
}

export async function listAssetsForChatFromIDB(chatId: string): Promise<StoredAsset[]> {
  try {
    const allKeys = await keys();
    const assetKeys = allKeys.filter((k): k is string => typeof k === 'string' && k.startsWith(ASSET_PREFIX));
    const items = await Promise.all(assetKeys.map((k) => get<StoredAsset>(k)));
    return items
      .filter((item): item is StoredAsset => Boolean(item) && item!.chatId === chatId)
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch {
    return [];
  }
}
