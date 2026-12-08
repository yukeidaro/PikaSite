import { expect, it } from 'vitest'
import { visiblePadding } from './mapFrame'

it('fits inside the visible strip as the viewport and bottom panels resize', () => {
  const canvas = {top:100,bottom:500,height:400,width:360,left:0,right:360}
  const panel = {...canvas,top:300,height:200}
  expect(visiblePadding(canvas,{top:100,bottom:480},[panel])).toEqual({top:32,bottom:232,left:36,right:36})
  expect(visiblePadding(canvas,{top:150,bottom:450},[])).toEqual({top:98,bottom:98,left:36,right:36})
  expect(visiblePadding(canvas,{top:510,bottom:800},[])).toBeUndefined()
})
