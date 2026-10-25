/** Keep a delayed confirmation bound to the account/relationship that opened it. */
export async function confirmPrivateAction(
  confirm: () => Promise<boolean>,
  getScope: () => number,
  action: () => void,
): Promise<boolean> {
  const scope = getScope();
  if (!await confirm() || getScope() !== scope) return false;
  action();
  return true;
}
