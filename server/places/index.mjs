import regions from './regions.json' with { type: 'json' }
import cities from './cities.json' with { type: 'json' }

// Older IP databases can return numeric Chinese subdivision codes.
// prettier-ignore
const china = {
  11: 'BJ', 12: 'TJ', 13: 'HE', 14: 'SX', 15: 'NM',
  21: 'LN', 22: 'JL', 23: 'HL', 31: 'SH', 32: 'JS', 33: 'ZJ', 34: 'AH', 35: 'FJ', 36: 'JX', 37: 'SD',
  41: 'HA', 42: 'HB', 43: 'HN', 44: 'GD', 45: 'GX', 46: 'HI',
  50: 'CQ', 51: 'SC', 52: 'GZ', 53: 'YN', 54: 'XZ',
  61: 'SN', 62: 'GS', 63: 'QH', 64: 'NX', 65: 'XJ', 71: 'TW', 91: 'HK', 92: 'MO',
}

const normalize = (value) =>
  value
    .normalize('NFD')
    .toLowerCase()
    .replace(/\p{M}/gu, '')
    .replace(/[\s'’-]/g, '')

// This module belongs only to the owner report. Send one translation per
// distinct place in the report, never the whole data set or any IP lookups.
export function placeNames(events) {
  const names = {}
  for (const { country, region, city } of events) {
    if (!country || !region) continue
    const key = country + '-' + region
    const iso = country === 'CN' && Object.hasOwn(china, region) ? 'CN-' + china[region] : key
    const labels = regions[iso]
    if (!labels) continue
    if (!names[key]) {
      const [en, zh, tw, ja, es] = labels
      names[key] = { en, 'zh-CN': zh || en, 'zh-TW': tw || zh || en, ja: ja || en, es: es || en }
    }
    if (!city || !cities[iso] || names[key + '/' + city]) continue
    // Resolve homophones only within the reported province, e.g. Suzhou.
    const spelling = normalize(country === 'CN' ? city.replace(/\s+(shi|city)$/i, '') : city)
    const match = cities[iso][spelling]
    if (Array.isArray(match)) names[key + '/' + city] = { 'zh-CN': match[0], 'zh-TW': match[1] || match[0] }
  }
  return names
}
