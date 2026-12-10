// File naming rules shared by every export and backup (research R-12).
export type StoreKind = 'real' | 'training';

export const TRAINING_FILE_PREFIX = 'TRAINING-';

/** Training-store files always start with TRAINING-, so they can never pass for real data. */
export function exportFileName(kind: StoreKind, baseName: string): string {
  if (kind === 'real' || baseName.startsWith(TRAINING_FILE_PREFIX)) return baseName;
  return `${TRAINING_FILE_PREFIX}${baseName}`;
}
