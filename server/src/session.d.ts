import 'express-session';

declare module 'express-session' {
  interface SessionData {
    userId: number;
    characterId: number;
    characterName: string;
    corpId: number | null;
    allianceId: number | null;
    oauthState: string;
  }
}
