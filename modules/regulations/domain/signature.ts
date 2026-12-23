// Who signs a decision on the corpus (as long as a user's displayName) and why, already trimmed.
export const isSignature = (text: string): boolean => text.length >= 1 && text.length <= 200;
export const isNote = (text: string): boolean => text.length >= 1 && text.length <= 500;
