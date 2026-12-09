import { createElement } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PullToRefresh } from '@/components/ui/pull-to-refresh'
afterEach(cleanup)
function gesture(element:Element,distance:number){
 fireEvent.touchStart(element,{touches:[{clientY:0}]})
 fireEvent.touchMove(element,{touches:[{clientY:distance}]})
 fireEvent.touchEnd(element)
}
it('refreshes only once while a request is pending and allows the next gesture after completion',async()=>{
 let finish!:()=>void
 const pending=new Promise<void>(resolve=>{finish=resolve})
 const refresh=vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined)
 const view=render(createElement(PullToRefresh,{onRefresh:refresh,children:'Content'}))
 const element=view.container.firstElementChild!
 act(()=>{gesture(element,200);gesture(element,200)})
 expect(refresh).toHaveBeenCalledTimes(1)
 await act(async()=>{finish();await pending})
 await act(async()=>{gesture(element,200)})
 expect(refresh).toHaveBeenCalledTimes(2)
})
it('does not reuse distance from an earlier short gesture',()=>{
 const refresh=vi.fn().mockResolvedValue(undefined)
 const view=render(createElement(PullToRefresh,{onRefresh:refresh,children:'Content'}))
 gesture(view.container.firstElementChild!,100)
 fireEvent.touchStart(view.container.firstElementChild!,{touches:[{clientY:0}]})
 fireEvent.touchEnd(view.container.firstElementChild!)
 expect(refresh).not.toHaveBeenCalled()
})
