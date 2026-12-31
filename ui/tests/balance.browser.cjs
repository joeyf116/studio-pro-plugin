// From ui after npm run build with playwright-core on NODE_PATH.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
  const server=await (await import('vite')).preview({root:process.cwd(),preview:{host:'127.0.0.1'}})
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'})
  try {
    const page=await browser.newPage()
    page.setDefaultTimeout(15000)
    await page.route('**/*',route=>route.request().url().startsWith(server.resolvedUrls.local[0])?route.continue():route.abort())
    await page.addInitScript(()=>{
      const listeners={}
      window.__JUCE__={backend:{
        addEventListener:(k,f)=>listeners[k]=f,
        emitEvent:key=>{
          if(key!=='uiReady')return
          listeners.session({app:true,name:'',data:'',libraryId:'',hasBackingTrack:true,volume:1})
          setInterval(()=>listeners.transport({valid:true,pPlaying:false,pSpeed:1,pPos:0,
            iLvl:.6,guitarRms:.22,backingLvl:.6,backingRms:.12,mixLvl:1.1}),33)
        }
      }}
    })
    await page.goto(server.resolvedUrls.local[0]+'?app')
    await page.waitForFunction(()=>!document.querySelector('#balance-tools').hidden)
    if(!await page.isVisible('[aria-controls="mixer-panel"]'))await page.click('#sidebar-toggle')
    await page.click('[aria-controls="mixer-panel"]')
    assert(await page.isChecked('#limit-output'))
    await page.uncheck('#limit-output')
    await page.click('#balance')
    await page.waitForSelector('#undo-balance')
    assert.equal(await page.inputValue('#mix-input'),'61')
    assert.equal(await page.inputValue('#mix-master'),'71')
    assert(await page.isChecked('#limit-output'))
    await page.click('#undo-balance')
    assert.equal(await page.inputValue('#mix-input'),'100')
    assert.equal(await page.inputValue('#mix-master'),'100')
    assert(!await page.isChecked('#limit-output'))
    console.log('Seven-second Auto-balance, peak protection, fader updates and undo passed')
  }finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
