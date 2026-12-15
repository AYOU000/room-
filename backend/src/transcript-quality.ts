/** Punctuation/symbol-only output contains no lexical speech, in any script. */
export function hasSpeechText(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}
