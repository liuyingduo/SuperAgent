// 中国传统色 · 用于智能体与项目的标识色
// 明度做了微调，使其在纯黑背景上依旧温润、通透

export interface ChineseColor {
  key: string
  name: string
  hex: string
}

export const PALETTE: ChineseColor[] = [
  { key: 'feicui', name: '翡翠', hex: '#3DE1AD' },
  { key: 'hupo', name: '琥珀', hex: '#D98A3D' },
  { key: 'mulan', name: '木兰', hex: '#D9A6C8' },
  { key: 'jibai', name: '东方既白', hex: '#8BA3C7' },
  { key: 'tianshuibi', name: '天水碧', hex: '#5AA4AE' },
  { key: 'haitang', name: '海棠红', hex: '#DB5A6B' },
  { key: 'tenghuang', name: '藤黄', hex: '#FFB61E' },
  { key: 'dingxiang', name: '丁香', hex: '#CCA4E3' },
  { key: 'qunqing', name: '群青', hex: '#4C8DAE' },
  { key: 'zhuqing', name: '竹青', hex: '#8FAE73' }
]

export const INK = {
  xuan: '#050505', // 玄
  mo: '#0B0B0C', // 墨
  qi: '#141416', // 漆
  shuang: '#E9F1F6', // 霜
  yuebai: '#D6ECF0', // 月白
  jibai: '#8BA3C7' // 东方既白
}

export function colorOf(key?: string): ChineseColor {
  return PALETTE.find((c) => c.key === key) ?? PALETTE[0]
}

export function pickColor(used: string[]): string {
  const free = PALETTE.find((c) => !used.includes(c.key))
  if (free) return free.key
  return PALETTE[used.length % PALETTE.length].key
}
