/** A fit's name with its version, as copies and fittings saved to EVE carry it. */
export const versionedName = (name: string, version: number) => `${name.trim()} v${version}`;

/**
 * The EFT text with its header naming the fit "<name> v<version>", so a
 * copy shows which version it is. Text without an EFT header is unchanged.
 */
export function eftWithVersion(eft: string, name: string, version: number): string {
  const nl = eft.indexOf('\n');
  const first = nl < 0 ? eft : eft.slice(0, nl);
  const head = first.trim();
  const comma = head.indexOf(',');
  if (!head.startsWith('[') || !head.endsWith(']') || comma < 0) return eft;
  return `${head.slice(0, comma)}, ${versionedName(name, version)}]${nl < 0 ? '' : eft.slice(nl)}`;
}
