// Run after npm run build from ui with playwright-core on NODE_PATH.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
;(async()=>{
  const server=await (await import('vite')).preview({root:process.cwd(),preview:{host:'127.0.0.1'}})
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'})
  try{
    const page=await browser.newPage({viewport:{width:1080,height:820}})
    page.setDefaultTimeout(12000)
    const errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    await page.route('**/*',route=>route.request().url().startsWith(server.resolvedUrls.local[0])?route.continue():route.abort())
    await page.addInitScript(()=>{
      const listeners={}
      window.events=[]
      window.deck={free:true,phase:-1,count:0,position:0,note:'',label:'',layers:[]}
      window.__JUCE__={backend:{
        addEventListener:(k,f)=>listeners[k]=f,
        emitEvent:(key,msg)=>{
          if(key==='uiReady'){
            listeners.session({app:true,name:'',libraryId:'',data:''})
            setInterval(()=>listeners.transport({valid:true,pPlaying:false,pPos:0,pSpeed:1,deck:window.deck,metroStep:window.step??-1}),33)
          }
          if(key==='practice'&&msg.cmd==='metronome')window.events.push(msg)
        }
      }}
    })
    await page.goto(server.resolvedUrls.local[0]+'?app')
    const metro=page.locator('#metro-page'), deck=page.locator('#loop-deck')
    const get=k=>metro.locator('[data-'+k+']')
    const last=()=>page.evaluate(()=>window.events.at(-1))
    await page.click('#metro-home')
    await get('bpm').fill('126')
    await page.keyboard.press('Enter')
    await metro.getByRole('button',{name:'Triplets'}).click()
    await get('sound').selectOption('1')
    await get('gap').selectOption('3')
    await get('beatrow').locator('button').last().click()
    await get('start').click()
    assert.equal((await last()).bpm,126)
    assert.equal((await last()).sound,1)
    assert.equal((await last()).division,3)
    assert.equal((await last()).accents[3],0)
    await page.evaluate(()=>window.step=1021)
    await metro.locator('button.current i.current').waitFor()
    if(process.env.METRO_SHOT)await page.screenshot({path:'../build/metro180.png'})
    await page.evaluate(()=>window.step=3000)
    await metro.getByText('Silent bar · Bar 4').waitFor()
    await metro.locator('[data-suite="1"]').click()
    assert.equal((await last()).running,false)
    assert(await deck.isVisible())
    await page.evaluate(()=>window.deck.phase=3)
    await deck.getByText('Recording',{exact:true}).waitFor()
    await deck.locator('[data-suite="2"]').click()
    assert(await get('start').isDisabled())
    await page.evaluate(()=>window.deck.phase=-1)
    await page.keyboard.press('Alt+1')
    assert(!await metro.isVisible())
    await page.keyboard.press('Alt+3')
    await get('start').click()
    await page.keyboard.press('Space')
    assert.equal((await last()).running,false)
    await page.keyboard.press('Escape')
    await page.reload()
    await page.click('#metro-home')
    assert.equal(await get('bpm').inputValue(),'126')
    assert.equal(await get('sound').inputValue(),'1')
    await get('beats').selectOption('12')
    await page.setViewportSize({width:650,height:560})
    await page.evaluate(()=>document.documentElement.dataset.theme='dark')
    await page.waitForTimeout(200)
    assert(await metro.evaluate(el=>el.scrollWidth<=el.clientWidth))
    if(process.env.METRO_SHOT)await page.screenshot({path:'../build/metro180small.png'})
    assert.deepEqual(errors,[])
    console.log('Metronome navigation, settings, pulse, gap, loop protection and keyboard passed')
  }finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
