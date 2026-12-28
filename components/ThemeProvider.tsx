'use client';

import React, { createContext, useContext, useCallback, useSyncExternalStore } from 'react';

export type ThemeMode = 'light' | 'dark';
export type UiStyle = 'neu' | 'flux';

interface ThemeContextValue {
  theme: ThemeMode;
  isDark: boolean;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
  uiStyle: UiStyle;
  isFlux: boolean;
  setUiStyle: (next: UiStyle) => void;
  toggleUiStyle: () => void;
}

const STORAGE_KEY = 'spindo-neu-theme';
const UI_STORAGE_KEY = 'spindo-ui-style';

const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((cb) => cb());
}

function subscribe(callback: () => void) {
  listeners.add(callback);
  const handleStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      applyThemeToDom(readThemeFromClient());
      callback();
    } else if (e.key === UI_STORAGE_KEY) {
      applyUiStyleToDom(readUiStyleFromClient());
      callback();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', handleStorage);
  }
  return () => {
    listeners.delete(callback);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', handleStorage);
    }
  };
}

function readThemeFromClient(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    const domTheme = document.documentElement.dataset.theme;
    if (domTheme === 'dark' || domTheme === 'light') return domTheme;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function readUiStyleFromClient(): UiStyle {
  if (typeof window === 'undefined') return 'neu';
  try {
    const saved = window.localStorage.getItem(UI_STORAGE_KEY);
    if (saved === 'flux' || saved === 'neu') return saved;
    return document.documentElement.dataset.ui === 'flux' ? 'flux' : 'neu';
  } catch {
    return 'neu';
  }
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'light',
  isDark: false,
  setTheme: () => {},
  toggleTheme: () => {},
  uiStyle: 'neu',
  isFlux: false,
  setUiStyle: () => {},
  toggleUiStyle: () => {},
});

function applyThemeToDom(mode: ThemeMode) {
  const root = document.documentElement;
  root.dataset.theme = mode;
  if (mode === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

function applyUiStyleToDom(style: UiStyle) {
  document.documentElement.dataset.ui = style;
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = useSyncExternalStore<ThemeMode>(
    subscribe,
    readThemeFromClient,
    () => 'light'
  );
  const uiStyle = useSyncExternalStore<UiStyle>(
    subscribe,
    readUiStyleFromClient,
    () => 'neu'
  );

  const setTheme = useCallback((next: ThemeMode) => {
    applyThemeToDom(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore storage quota/privacy mode */
    }
    notifyListeners();
  }, []);

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = readThemeFromClient() === 'dark' ? 'light' : 'dark';
    applyThemeToDom(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
    notifyListeners();
  }, []);

  const setUiStyle = useCallback((next: UiStyle) => {
    applyUiStyleToDom(next);
    try {
      window.localStorage.setItem(UI_STORAGE_KEY, next);
    } catch {
      /* ignore storage quota/privacy mode */
    }
    notifyListeners();
  }, []);

  const toggleUiStyle = useCallback(() => {
    const next: UiStyle = readUiStyleFromClient() === 'flux' ? 'neu' : 'flux';
    applyUiStyleToDom(next);
    try {
      window.localStorage.setItem(UI_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
    notifyListeners();
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isDark: theme === 'dark',
        setTheme,
        toggleTheme,
        uiStyle,
        isFlux: uiStyle === 'flux',
        setUiStyle,
        toggleUiStyle,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
