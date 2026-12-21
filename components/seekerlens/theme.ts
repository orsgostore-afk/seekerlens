import { StyleSheet } from 'react-native'

export const C = {
  bg: '#070B12',
  card: '#101722',
  cardAlt: '#0C121C',
  border: '#1E2A3B',
  text: '#F5F8FC',
  textDim: '#8DA0B8',
  textMute: '#5F7290',
  green: '#14F195',
  purple: '#9945FF',
  amber: '#F5A623',
  red: '#FF5C77',
}

export const gradeColor = (grade: 'SAFE' | 'CAUTION' | 'HIGH_RISK') =>
  grade === 'SAFE' ? C.green : grade === 'CAUTION' ? C.amber : C.red

export const levelColor = (level: 'good' | 'warn' | 'danger') =>
  level === 'good' ? C.green : level === 'warn' ? C.amber : C.red

export const S = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  scroll: { padding: 16, gap: 14, paddingBottom: 40 },
  card: {
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: C.border,
    gap: 8,
  },
  h1: { color: C.text, fontSize: 22, fontWeight: '800', letterSpacing: -0.4 },
  h2: { color: C.text, fontSize: 16, fontWeight: '700' },
  label: { color: C.textDim, fontSize: 12, fontWeight: '600' },
  body: { color: C.text, fontSize: 14 },
  dim: { color: C.textDim, fontSize: 13 },
  mono: { color: C.textDim, fontSize: 11, fontFamily: 'SpaceMono' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  input: {
    backgroundColor: C.cardAlt,
    borderWidth: 1,
    borderColor: C.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: C.text,
    fontSize: 14,
  },
  btnPrimary: {
    backgroundColor: C.green,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimaryText: { color: '#04110B', fontSize: 15, fontWeight: '800' },
  btnGhost: {
    backgroundColor: '#141E2E',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#293B56',
  },
  btnGhostText: { color: C.text, fontSize: 14, fontWeight: '700' },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.cardAlt,
  },
  chipText: { color: C.text, fontSize: 12, fontWeight: '700' },
})
