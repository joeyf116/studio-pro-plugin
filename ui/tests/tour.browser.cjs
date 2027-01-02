// From ui after npm run build with playwright-core on NODE_PATH.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
  const server=await (await import('vite')).preview({root:process.cwd(),preview:{host:'127.0.0.1'}})
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'})
  try {
    const page=await browser.newPage({viewport:{width:1100,height:740}})
    const errors=[]
    page.setDefaultTimeout(10000)
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    await page.route('**/*',r=>r.request().url().startsWith(server.resolvedUrls.local[0])?r.continue():r.abort())
    await page.addInitScript(()=>{
      const listeners={}
      window.requests=[]
      window.replay=()=>listeners.showTour(true)
      window.__JUCE__={backend:{
        addEventListener:(k,f)=>listeners[k]=f,
        emitEvent:(key,msg)=>{
          if(key==='uiReady')listeners.session({app:!location.search.includes('plugin'),firstLaunch:!location.search.includes('returning'),name:'',data:''})
          if(key==='library'&&msg.cmd==='list')listeners.libraryResult({songs:[]})
          if(key==='openFile'||key==='viewSettings'||(key==='practice'&&['play','seek','speed','looper'].includes(msg.cmd)))
            window.requests.push(key)
        }
      }}
    })
    const url=server.resolvedUrls.local[0]
    const tour=page.locator('#welcome-tour'), get=name=>tour.locator('[data-'+name+']')
    await page.goto(url+'?app')
    await tour.waitFor()
    assert.equal(await get('count').textContent(),'1 of 7')
    await page.evaluate(()=>window.requests=[])
    if(process.env.TOUR_SHOT)await page.screenshot({path:'../build/welcome190.png'})
    await get('next').click()
    await page.keyboard.press('ArrowRight')
    await get('from').selectOption('6')
    assert.equal(await get('to').inputValue(),'6')
    await get('to').selectOption('3')
    assert.equal(await get('from').inputValue(),'3')
    await get('from').selectOption('1')
    await get('speed').selectOption('50%')
    if(process.env.TOUR_SHOT)await page.screenshot({path:'../build/loop190.png'})
    assert.deepEqual(await page.evaluate(()=>window.requests),[])
    await get('back').click()
    assert.equal(await get('count').textContent(),'2 of 7')
    await page.keyboard.press('Escape')
    await page.reload()
    await page.waitForSelector('#tour-home')
    assert(!await tour.isVisible())
    await page.click('#help')
    await page.click('#tour-replay')
    await get('skip').click()
    await page.evaluate(()=>window.replay())
    await page.setViewportSize({width:380,height:430})
    await page.evaluate(()=>document.documentElement.dataset.theme='dark')
    for(let i=0;i<6;i++){
      assert(await tour.locator('.tour-card').evaluate(card=>card.scrollWidth<=card.clientWidth))
      await get('next').click()
    }
    await get('metro').click()
    await page.waitForSelector('#metro-page[open]')
    await page.keyboard.press('Escape')
    await page.setViewportSize({width:1000,height:700})
    for(const action of ['looper','library','open','next']){
      await page.click('#tour-home')
      for(let i=0;i<6;i++)await get('next').click()
      await get(action).click()
      assert(!await tour.isVisible())
      if(action==='looper'||action==='library'){
        await page.waitForSelector(action==='looper'?'#loop-deck[open]':'#song-library[open]')
        await page.keyboard.press('Escape')
      }
      if(action==='open')assert((await page.evaluate(()=>window.requests)).includes('openFile'))
    }
    await page.evaluate(()=>localStorage.clear())
    await page.goto(url+'?returning')
    await page.waitForSelector('#tour-home')
    assert(!await tour.isVisible())
    await page.goto(url+'?plugin')
    await page.waitForSelector('#empty-open')
    assert(!await tour.isVisible()&&!await page.isVisible('#tour-home'))
    assert.deepEqual(errors,[])
    console.log('First run, sandbox, skip, replay, compact layout, shortcuts, exits, upgrade and VST3 passed')
  }finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
