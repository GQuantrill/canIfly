import 'express-session';

declare module 'express-session' {
  interface SessionData {
    userId: number;
    characterId: number;
    characterName: string;
    corpId: number | null;
    allianceId: number | null;
    oauthState: string;
    /** Set by /auth/add-character: the account the returning character joins. */
    addToAccount: number;
    /** The account signed in to: the session ends if the character moves to another. */
    accountId: number;
    /** Set by /auth/grant-fittings: the fit page to return to (a checked /fits/<id> path). */
    returnTo: string;
  }
}
