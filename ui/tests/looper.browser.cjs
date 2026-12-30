// Run from ui after npm run build with playwright-core on NODE_PATH.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {guitarPro,tunings}=require('../src/transcription.ts')

;(async()=>{
  const server=await (await import('vite')).preview({root:process.cwd(),preview:{host:'127.0.0.1'}})
  const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'})
  try {
    const page=await browser.newPage({viewport:{width:1100,height:780}})
    page.setDefaultTimeout(15000)
    const errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
    await page.route('**/*',route=>route.request().url().startsWith(server.resolvedUrls.local[0])?route.continue():route.abort())
    const score=guitarPro([{tick:0,length:2,string:2,fret:3,review:false}],tunings.Standard,120,'Example',8)
    await page.addInitScript(data=>{
      const listeners={}
      window.ops=[]
      window.emptySession=()=>listeners.session({app:true,name:'',libraryId:'',data:''})
      window.deck={free:false,phase:-1,count:0,position:0,note:'',label:'',layers:[]}
      window.__JUCE__={backend:{
        addEventListener:(k,f)=>listeners[k]=f,
        emitEvent:(key,msg)=>{
          if(key==='uiReady'){
            listeners.session({app:true,name:'Example.gp',data,libraryId:'demo'})
            setInterval(()=>listeners.transport({valid:true,pPlaying:false,pPos:0,pSpeed:1,deck:window.deck,iLvl:.2}),33)
          }
          if(key==='library'&&msg.cmd==='list')listeners.libraryResult({songs:[]})
          if(key==='practice'&&msg.cmd==='looper'){
            window.ops.push(msg)
            if(msg.op==='open')window.deck.free=msg.free
          }
        }
      }}
    },Buffer.from(score).toString('base64'))
    await page.goto(server.resolvedUrls.local[0]+'?app')
    await page.waitForSelector('#alphatab svg')
    const panel=page.locator('#loop-deck')
    const get=name=>panel.locator('[data-'+name+']')
    await page.click('#looper-home')
    await get('from').fill('2')
    await get('to').fill('3')
    await get('speed').fill('75')
    await get('record').click()
    const record=await page.evaluate(()=>window.ops.at(-1))
    assert.equal(record.label,'Bars 2–3 · 75%')
    assert.equal(record.op,'record')
    await page.evaluate(()=>Object.assign(window.deck,{phase:2,count:4}))
    await panel.locator('[data-bar]:text-is("4")').waitFor()
    assert(await get('record').isDisabled())
    await page.keyboard.press('Escape')
    await page.locator('#lp-cue').waitFor()
    await page.click('#looper')
    await page.evaluate(label=>Object.assign(window.deck,{phase:0,count:0,label,position:.6,
      layers:[{name:'Guitar',volume:1,pan:0,peaks:Array(96).fill(.24)}]}),record.label)
    await panel.getByText('Overdub',{exact:true}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.ops.map(o=>o.op)),['open','record'])
    assert.equal(await get('bar').textContent(),'2 / 2')
    if(process.env.LOOPER_SCREENSHOT)await page.screenshot({path:process.env.LOOPER_SCREENSHOT})
    await page.keyboard.press('r')
    assert.deepEqual(await page.evaluate(()=>window.ops.at(-1)),{cmd:'looper',op:'record',free:false,index:-1})
    await get('stop').click()
    await page.evaluate(()=>Object.assign(window.deck,{phase:-1,position:0,layers:[],label:''}))
    await get('close').click()
    await page.waitForFunction(()=>!document.querySelector('#loop-deck').open)
    await page.keyboard.press('Control+Shift+l')
    await get('mode').selectOption('free')
    await get('bpm').fill('120')
    await get('bars').fill('4')
    await get('record').click()
    assert.equal(await page.evaluate(()=>window.ops.at(-1).duration),8)
    await page.setViewportSize({width:680,height:640})
    assert(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth))
    await get('close').click()
    await page.evaluate(()=>window.deck={free:false,phase:-1,count:0,position:0,note:'',label:'Bars 2–3 · 75%',
      layers:[{name:'Test',volume:1,pan:0,peaks:[.1]}]})
    await page.click('#looper-home')
    await get('mode').selectOption('tab')
    await get('speed').fill('50')
    await get('restore').click()
    assert.equal(await get('speed').inputValue(),'75')
    await get('clear').click()
    await page.keyboard.press('Escape')
    assert(await panel.isVisible())
    assert.equal(await page.evaluate(()=>window.ops.some(o=>o.op==='clear')),false)
    await get('close').click()
    await page.evaluate(()=>{
      window.deck.layers=[]
      window.deck.label=''
      window.emptySession()
    })
    await page.click('#looper-home')
    assert.equal(await get('mode').inputValue(),'free')
    assert(await get('mode').locator('option[value=tab]').isDisabled())
    await get('record').click()
    assert(await page.evaluate(()=>window.ops.at(-1).free))
    assert.deepEqual(errors,[])
    console.log('Looper navigation, timing, count-in, return, overdub and free recording passed')
  } finally {await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
