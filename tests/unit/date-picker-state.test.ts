import React, {useState} from 'react'
import {render,screen,fireEvent,cleanup} from '@testing-library/react'
import {afterEach,it,expect,vi} from 'vitest'
vi.mock('next-intl',()=>({useLocale:()=> 'en',useTranslations:()=> (key:string)=>key}))
import {MultiDayDatePicker} from '@/components/ui/multi-day-date-picker'
afterEach(cleanup)
function Fixture({venueOnly=false,withVenue=false}:{venueOnly?:boolean;withVenue?:boolean}){
 const [texts,setTexts]=useState<Record<string,string>>(venueOnly?{}:{'2026-12-10':'9-12','2026-12-12':'9-12'})
 const [venues,setVenues]=useState<Record<string,string>>(venueOnly||withVenue?{'2026-12-12':'Other hall'}:{})
 return React.createElement(MultiDayDatePicker,{selectedDates:[new Date(2026,11,10),new Date(2026,11,12)],onDatesChange:()=>{},scheduleTexts:texts,onScheduleTextsChange:setTexts,dateVenues:venues,onDateVenuesChange:setVenues})
}
it('lets a musician hide populated times without automatically reopening them',()=>{
 render(React.createElement(Fixture))
 expect(screen.getByDisplayValue('9-12')).toBeTruthy()
 fireEvent.click(screen.getByText('hideTimes'))
 expect(screen.queryByDisplayValue('9-12')).toBeNull()
 expect(screen.getByText('addTimes')).toBeTruthy()
 fireEvent.click(screen.getByText('addTimes'))
 expect(screen.getByDisplayValue('9-12')).toBeTruthy()
})
it('shows saved per-day venue even when no schedule text exists',()=>{
 render(React.createElement(Fixture,{venueOnly:true}))
 expect(screen.getByDisplayValue('Other hall')).toBeTruthy()
})

it('keeps shared times and venue exceptions visible together across schedule modes',()=>{
 render(React.createElement(Fixture,{withVenue:true}))
 expect(screen.getAllByDisplayValue('9-12')).toHaveLength(1)
 expect(screen.getByDisplayValue('Other hall')).toBeTruthy()
 const checkbox=screen.getByRole('checkbox')
 expect(checkbox.getAttribute('aria-checked')).toBe('true')
 fireEvent.click(checkbox)
 expect(screen.getAllByDisplayValue('9-12')).toHaveLength(2)
 expect(screen.getByDisplayValue('Other hall')).toBeTruthy()
 fireEvent.click(checkbox)
 expect(screen.getAllByDisplayValue('9-12')).toHaveLength(1)
 expect(screen.getByDisplayValue('Other hall')).toBeTruthy()
})
