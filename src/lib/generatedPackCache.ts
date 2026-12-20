import { GeneratedDraftProposal } from '../domain/types';

const STORAGE_PREFIX = 'simple_seller_generated_pack_v1:';

export function loadGeneratedPack(ownerId: string, itemId: string): GeneratedDraftProposal | null {
  if (typeof window === 'undefined' || !ownerId || !itemId) return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${ownerId}:${itemId}`);
    if (!raw) return null;
    return JSON.parse(raw) as GeneratedDraftProposal;
  } catch {
    return null;
  }
}

export function saveGeneratedPack(
  ownerId: string,
  itemId: string,
  proposal: GeneratedDraftProposal,
): void {
  if (typeof window === 'undefined' || !ownerId || !itemId) return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${ownerId}:${itemId}`, JSON.stringify(proposal));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearGeneratedPack(ownerId: string, itemId: string): void {
  if (typeof window === 'undefined' || !ownerId || !itemId) return;
  try {
    window.localStorage.removeItem(`${STORAGE_PREFIX}${ownerId}:${itemId}`);
  } catch {
    // Ignore
  }
}
