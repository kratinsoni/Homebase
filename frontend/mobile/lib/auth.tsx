import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import { authApi, setAuthToken, setUnauthorizedHandler, type User } from "./api";

const TOKEN_KEY = "homebase_token";

type Status = "loading" | "signedOut" | "signedIn";

type AuthContextValue = {
  status: Status;
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<User | null>(null);

  const logout = useCallback(async () => {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    setAuthToken(null);
    setUser(null);
    setStatus("signedOut");
  }, []);

  const startSession = useCallback(async (token: string) => {
    setAuthToken(token);
    const me = await authApi.me();
    setUser(me);
    setStatus("signedIn");
  }, []);

  // At app start: restore the saved session
  useEffect(() => {
    setUnauthorizedHandler(() => { void logout(); });
    (async () => {
      const token = await SecureStore.getItemAsync(TOKEN_KEY);
      if (!token) return setStatus("signedOut");
      try {
        await startSession(token);
      } catch {
        await logout();
      }
    })();
    return () => setUnauthorizedHandler(null);
  }, [logout, startSession]);

  const login = useCallback(async (email: string, password: string) => {
    const { access_token } = await authApi.login(email, password);
    await SecureStore.setItemAsync(TOKEN_KEY, access_token);
    await startSession(access_token);
  }, [startSession]);

  const register = useCallback(async (email: string, password: string) => {
    await authApi.register(email, password);
    await login(email, password);
  }, [login]);

  return (
    <AuthContext.Provider value={{ status, user, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}