import { PropsWithChildren } from 'react'
import { DarkTheme, ThemeProvider } from 'expo-router'

// SeekerLens ships a single, high-contrast dark theme tuned for the Seeker OLED display.
const SeekerDarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: '#070B12',
    card: '#0A0F18',
    border: '#1A2434',
    primary: '#14F195',
    text: '#F5F8FC',
  },
}

export function useAppTheme() {
  return {
    colorScheme: 'dark' as const,
    isDark: true,
    theme: SeekerDarkTheme,
  }
}

export function AppTheme({ children }: PropsWithChildren) {
  return <ThemeProvider value={SeekerDarkTheme}>{children}</ThemeProvider>
}
