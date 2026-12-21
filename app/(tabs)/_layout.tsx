import { Tabs } from 'expo-router'
import React from 'react'
import MaterialIcons from '@expo/vector-icons/MaterialIcons'
import { C } from '@/components/seekerlens/theme'

export default function TabLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: C.green,
        tabBarInactiveTintColor: C.textMute,
        tabBarStyle: { backgroundColor: '#0A0F18', borderTopColor: '#1A2434' },
      }}
    >
      <Tabs.Screen name="index" options={{ href: null }} />
      <Tabs.Screen
        name="scan"
        options={{
          title: 'Scan',
          tabBarIcon: ({ color }) => <MaterialIcons size={26} name="qr-code-scanner" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="radar"
        options={{
          title: 'Radar',
          tabBarIcon: ({ color }) => <MaterialIcons size={26} name="radar" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="pay"
        options={{
          title: 'Pay POS',
          tabBarIcon: ({ color }) => <MaterialIcons size={26} name="point-of-sale" color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Seeker ID',
          tabBarIcon: ({ color }) => <MaterialIcons size={26} name="verified-user" color={color as string} />,
        }}
      />
    </Tabs>
  )
}
