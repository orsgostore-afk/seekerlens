import { PortalHost } from '@rn-primitives/portal'
import { useFonts } from 'expo-font'
import { router, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import 'react-native-reanimated'
import { AppProviders } from '@/components/app-providers'
import { useCallback } from 'react'
import * as SplashScreen from 'expo-splash-screen'
import { View } from 'react-native'
import { AppSplashController } from '@/components/app-splash-controller'
import { usePriceAlertWatcher } from '@/hooks/use-price-alerts'

SplashScreen.preventAutoHideAsync()

export default function RootLayout() {
  const [loaded] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
  })

  const onLayoutRootView = useCallback(async () => {
    if (loaded) {
      await SplashScreen.hideAsync()
    }
  }, [loaded])

  if (!loaded) {
    return null
  }

  return (
    <View style={{ flex: 1, backgroundColor: '#070B12' }} onLayout={onLayoutRootView}>
      <AppProviders>
        <AppSplashController />
        <RootNavigator />
        <StatusBar style="light" />
      </AppProviders>
      <PortalHost />
    </View>
  )
}

function RootNavigator() {
  const handleOpenAlertToken = useCallback((mint: string) => {
    router.push({ pathname: '/token/[mint]', params: { mint } })
  }, [])

  usePriceAlertWatcher(handleOpenAlertToken)

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: '#070B12' },
      }}
    >
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="token/[mint]"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen name="+not-found" />
    </Stack>
  )
}
