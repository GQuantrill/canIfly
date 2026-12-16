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
