import { createContext, useContext } from 'react';

export interface Org { kind: 'corp' | 'alliance'; id: number }

export interface AuthUser {
  id: number;
  characterId: number;
  characterName: string;
  corpId: number | null;
  allianceId: number | null;
  siteAdmin: boolean;
  /** Orgs whose doctrines this pilot manages. */
  managedOrgs: Org[];
  scopes: string[] | null;
  /** Whether this install can save fits to EVE. */
  canSaveFittings?: boolean;
  /** Every character on the account, the active one first. */
  characters: AccountCharacter[];
}

export interface AccountCharacter {
  characterId: number; name: string; active: boolean;
  /** False when EVE revoked its token: it must sign in again before it counts. */
  linked: boolean;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  logout: async () => {},
});

export const useAuth = () => useContext(AuthContext);
