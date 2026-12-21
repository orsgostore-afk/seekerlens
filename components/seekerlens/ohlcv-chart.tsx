import React, { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Svg, { Defs, LinearGradient, Line, Path, Circle, Stop } from 'react-native-svg'
import { formatCompactNumber, formatUsdPrice, OhlcvCandle } from '@/services/coingecko-service'

export function OhlcvChart({
  candles,
  timeframe,
  volume24hUsd,
  onChangeTimeframe,
}: {
  candles: OhlcvCandle[]
  timeframe: 'minute' | 'hour' | 'day'
  volume24hUsd?: number
  onChangeTimeframe: (tf: 'minute' | 'hour' | 'day') => void
}) {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null)

  const width = 320
  const height = 132
  const padX = 8
  const padY = 14

  if (!candles || candles.length < 2) {
    return (
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <Text style={styles.title}>DEX Pool OHLCV</Text>
          <TimeframeTabs timeframe={timeframe} onChange={onChangeTimeframe} />
        </View>
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>No recent OHLCV candles returned for this pool interval.</Text>
        </View>
      </View>
    )
  }

  const closes = candles.map((c) => c.close)
  const minVal = Math.min(...closes)
  const maxVal = Math.max(...closes)
  const range = Math.max(maxVal - minVal, minVal * 0.001, 1e-12)

  const first = closes[0]
  const last = closes[closes.length - 1]
  const pctChange = first > 0 ? ((last - first) / first) * 100 : 0
  const isPositive = pctChange >= 0
  const strokeColor = isPositive ? '#14F195' : '#FF5C77'

  const points = candles.map((c, idx) => {
    const x = padX + (idx / (candles.length - 1)) * (width - padX * 2)
    const y = height - padY - ((c.close - minVal) / range) * (height - padY * 2)
    return { x, y, candle: c }
  })

  const lineD = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ')
  const areaD = `${lineD} L ${points[points.length - 1].x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`

  const activePoint =
    selectedIdx != null && points[selectedIdx] ? points[selectedIdx] : points[points.length - 1]

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Pool Price Action (OHLCV)</Text>
          <View style={styles.statRow}>
            <Text style={styles.activePrice}>{formatUsdPrice(activePoint.candle.close)}</Text>
            <Text style={[styles.pctBadge, { color: strokeColor }]}>
              {isPositive ? '+' : ''}
              {pctChange.toFixed(2)}%
            </Text>
          </View>
        </View>
        <TimeframeTabs timeframe={timeframe} onChange={onChangeTimeframe} />
      </View>

      <View style={styles.svgWrap}>
        <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
          <Defs>
            <LinearGradient id="ohlcvGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={strokeColor} stopOpacity="0.34" />
              <Stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
            </LinearGradient>
          </Defs>
          <Line
            x1={padX}
            y1={height / 2}
            x2={width - padX}
            y2={height / 2}
            stroke="rgba(255,255,255,0.07)"
            strokeDasharray="4,4"
          />
          <Path d={areaD} fill="url(#ohlcvGrad)" />
          <Path d={lineD} stroke={strokeColor} strokeWidth={2.4} fill="none" />
          <Circle cx={activePoint.x} cy={activePoint.y} r={4.5} fill={strokeColor} />
        </Svg>

        {/* Invisible touch columns for finger scrubbing on phone */}
        <View style={styles.scrubOverlay}>
          {points.map((_, idx) => (
            <Pressable
              key={idx}
              style={styles.scrubCol}
              onPressIn={() => setSelectedIdx(idx)}
              onPressOut={() => setSelectedIdx(null)}
            />
          ))}
        </View>
      </View>

      <View style={styles.footerRow}>
        <Text style={styles.footerText}>Low {formatUsdPrice(minVal)}</Text>
        {typeof volume24hUsd === 'number' && volume24hUsd > 0 ? (
          <Text style={styles.footerText}>24h vol ${formatCompactNumber(volume24hUsd)}</Text>
        ) : (
          <Text style={styles.footerText}>{candles.length} intervals</Text>
        )}
        <Text style={styles.footerText}>High {formatUsdPrice(maxVal)}</Text>
      </View>
    </View>
  )
}

function TimeframeTabs({
  timeframe,
  onChange,
}: {
  timeframe: 'minute' | 'hour' | 'day'
  onChange: (tf: 'minute' | 'hour' | 'day') => void
}) {
  const opts: { key: 'minute' | 'hour' | 'day'; label: string }[] = [
    { key: 'minute', label: '15M' },
    { key: 'hour', label: '1H' },
    { key: 'day', label: '1D' },
  ]
  return (
    <View style={styles.tfGroup}>
      {opts.map((o) => {
        const active = timeframe === o.key
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            style={[styles.tfBtn, active && styles.tfBtnActive]}
          >
            <Text style={[styles.tfText, active && styles.tfTextActive]}>{o.label}</Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#101722',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#1E2A3B',
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    color: '#8DA0B8',
    fontSize: 12,
    fontWeight: '600',
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 2,
  },
  activePrice: {
    color: '#F5F8FC',
    fontSize: 17,
    fontWeight: '700',
  },
  pctBadge: {
    fontSize: 13,
    fontWeight: '700',
  },
  tfGroup: {
    flexDirection: 'row',
    backgroundColor: '#0A0F17',
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: '#1E2A3B',
  },
  tfBtn: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
  },
  tfBtnActive: {
    backgroundColor: '#1D2B3F',
  },
  tfText: {
    color: '#7C8FA8',
    fontSize: 11,
    fontWeight: '700',
  },
  tfTextActive: {
    color: '#14F195',
  },
  svgWrap: {
    position: 'relative',
    height: 132,
  },
  scrubOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
  },
  scrubCol: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  footerText: {
    color: '#7C8FA8',
    fontSize: 11,
  },
  emptyBox: {
    height: 84,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    color: '#6E819A',
    fontSize: 12,
  },
})
