import type { NetworkConfig, NetworkPreset, StopConditionType } from './types'

export const NETWORK_PRESETS: Record<
  Exclude<NetworkPreset, 'custom'>,
  Omit<NetworkConfig, 'jitterEnabled' | 'jitterPercent' | 'jitterIntervalMs'> & {
    label: string
    shortLabel: string
  }
> = {
  none: {
    preset: 'none',
    label: '无限制 (本地直连)',
    shortLabel: '无限制',
    latencyMs: 0,
    downloadKbps: 0,
    uploadKbps: 0
  },
  '4g': {
    preset: '4g',
    label: '标准 4G (40ms · 12Mbps)',
    shortLabel: '4G',
    latencyMs: 40,
    downloadKbps: 12000,
    uploadKbps: 4000
  },
  'fast-3g': {
    preset: 'fast-3g',
    label: '弱网 Fast 3G (150ms · 1.6Mbps)',
    shortLabel: 'Fast 3G',
    latencyMs: 150,
    downloadKbps: 1600,
    uploadKbps: 750
  },
  'slow-3g': {
    preset: 'slow-3g',
    label: '极弱网 Slow 3G (400ms · 400Kbps)',
    shortLabel: 'Slow 3G',
    latencyMs: 400,
    downloadKbps: 400,
    uploadKbps: 200
  }
}

export const STOP_CONDITION_OPTIONS: Array<{
  type: StopConditionType
  label: string
  shortLabel: string
  hint: string
}> = [
  { type: 'fcp', label: 'FCP 首次内容绘制', shortLabel: 'FCP', hint: '浏览器首次绘制文本/图片' },
  { type: 'lcp', label: 'LCP 最大内容绘制', shortLabel: 'LCP', hint: '首屏最大元素首次渲染' },
  { type: 'ttfb', label: 'TTFB 首字节到达', shortLabel: 'TTFB', hint: '收到主文档首个响应字节' },
  { type: 'dcl', label: 'DOMContentLoaded', shortLabel: 'DCL', hint: 'HTML 解析与同步脚本完成' },
  { type: 'load', label: 'Load 完全加载', shortLabel: 'Load', hint: '页面及所有子资源加载完成' },
  { type: 'selector', label: '指定元素出现', shortLabel: '元素出现', hint: '匹配 CSS 选择器出现/可见' },
  { type: 'expression', label: '自定义 JS 表达式', shortLabel: 'JS 条件', hint: '表达式返回 truthy 时停止' }
]

export const QUICK_HEADER_TEMPLATES: Array<{
  label: string
  key: string
  value: string
}> = [
  { label: 'x-tt-env (泳道)', key: 'x-tt-env', value: 'ppe_' },
  { label: 'x-use-ppe', key: 'x-use-ppe', value: '1' },
  { label: 'x-use-boe', key: 'x-use-boe', value: '1' },
  { label: 'Cookie', key: 'Cookie', value: '' },
  { label: 'Cache-Control: no-cache', key: 'Cache-Control', value: 'no-cache' }
]
