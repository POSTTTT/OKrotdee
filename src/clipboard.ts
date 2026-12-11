/**
 * Put text on the clipboard, saying whether it got there. "Copied" is shown
 * only after this is true: shown first, it claimed a copy that had failed.
 */
export async function copyText(
  value: string,
  clipboard: Pick<Clipboard, "writeText"> | undefined = globalThis.navigator?.clipboard,
): Promise<boolean> {
  if (!clipboard) return false;
  try {
    await clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
}
