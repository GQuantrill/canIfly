// The ESI scopes a login asks for. Each one must also be ticked on the EVE
// developer application, or every login fails with invalid_scope.
export const SCOPE = {
  skills:     'esi-skills.read_skills.v1',
  skillQueue: 'esi-skills.read_skillqueue.v1',
  /** Only with EVE_SAVE_FITTINGS, and only for pilots who asked for it. */
  writeFittings: 'esi-fittings.write_fittings.v1',
} as const;

export const LOGIN_SCOPES: readonly string[] = [SCOPE.skills, SCOPE.skillQueue];

// The scopes an EVE access token carries (its `scp` claim). null when the
// token can't be read, which callers treat as "unknown".
export function scopesFromAccessToken(token: string): string[] | null {
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as { scp?: string | string[] };
    if (claims.scp == null) return [];
    return Array.isArray(claims.scp) ? claims.scp : [claims.scp];
  } catch {
    return null;
  }
}
