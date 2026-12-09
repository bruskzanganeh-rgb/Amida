import {webkit,chromium} from '@playwright/test'
async function main(){for(const [name,type] of [['webkit',webkit],['chromium',chromium]] as const){
 const browser=await type.launch({headless:true})
 try{
 const page=await browser.newPage()
 await page.route('http://navigation.test/**',route=>route.fulfill({contentType:'text/html',body:'<p>Local navigation probe</p>'}))
 await page.goto('http://navigation.test/first')
 await page.evaluate(()=>{
  history.pushState({},'','/second')
  const w=window as any;w.events=[]
  w.navigation.addEventListener('navigate',(e:any)=>{if(e.navigationType==='traverse'){e.preventDefault();w.events.push({target:e.destination.url,current:location.pathname})}})
 })
 for(let i=0;i<2;i++){
  await page.evaluate(()=>history.back());await page.waitForTimeout(300)
  console.log(name,i,await page.evaluate(()=>({path:location.pathname,events:(window as any).events,index:(window as any).navigation.currentEntry?.index})))
 }
 }finally{await browser.close()}
}}
main().catch(e=>{console.error(e.message);process.exitCode=1})
