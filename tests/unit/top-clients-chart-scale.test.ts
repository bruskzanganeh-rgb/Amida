import {describe,it,expect} from 'vitest'
import {formatClientChartTick} from '@/components/analytics/top-clients-chart'

describe('client chart scale',()=>{
 it('keeps small amount ticks distinct instead of rounding every tick to zero thousands',()=>{
  const labels=[0,50,100,150,200,250].map(value=>formatClientChartTick(value,'en-US'))
  expect(labels).toEqual(['0','50','100','150','200','250'])
 })
 it('preserves fractional values and local number formatting',()=>{
  expect(formatClientChartTick(0.25,'en-US')).toBe('0.25')
  expect(formatClientChartTick(0.25,'sv-SE')).toBe('0,25')
  expect(formatClientChartTick(1500,'en-US')).toBe('1.5K')
  expect(formatClientChartTick(-1500,'en-US')).toBe('-1.5K')
 })
})
