// Run from ui after npm run build with playwright-core on NODE_PATH.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {guitarPro,tunings}=require('../src/transcription.ts')
;(async()=>{
const server=await (await import('vite')).preview({root:process.cwd(),preview:{host:'127.0.0.1'}})
const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'})
try{
  const page=await browser.newPage({viewport:{width:1460,height:860}})
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  page.setDefaultTimeout(6000)
  const gp=guitarPro([{tick:0,length:2,string:2,fret:4,review:false}],tunings.Standard,120,'Cues',40)
  await page.addInitScript(data=>{
    const listeners={}
    let rows=[],armed=false
    window.__JUCE__={backend:{
      addEventListener:(key,f)=>listeners[key]=f,
      emitEvent:(key,v)=>{
        if(key==='uiReady'){
          listeners.session({app:true,name:'Cues.gp',data,libraryId:'test',audioOffset:0.25})
          window.position=seconds=>listeners.transport({valid:true,pPos:seconds,pPlaying:false,pSpeed:1})
        }
        if(key==='practice'&&v.cmd==='seek')window.lastSeek=v.seconds
        if(key!=='ampCues')return
        const amp='Archetype Nolly X'
        if(v.cmd==='capture')rows.push({id:v.name,name:v.name,amp,bar:v.bar})
        if(v.cmd==='assign')rows.push({...rows.find(r=>r.id===v.tone),bar:v.bar})
        if(v.cmd==='arm'){armed=true;window.grid=v.grid}
        if(v.cmd==='off')armed=false
        listeners.ampCuesResult({rows,armed,song:'test',amp})
      }
    }}
  },Buffer.from(gp).toString('base64'))
  await page.goto(server.resolvedUrls.local[0]+'?app')
  await page.waitForSelector('#alphatab svg')
  await page.fill('#quick-from','4')
  await page.fill('#quick-to','7')
  await page.press('#quick-to','Enter')
  assert.equal(await page.inputValue('#bar-from'),'4')
  assert.equal(await page.inputValue('#bar-to'),'7')
  assert.equal(await page.evaluate(()=>window.lastSeek),6.25)
  await page.fill('#quick-to','2')
  await page.click('#loop-toggle')
  assert.equal(await page.inputValue('#bar-to'),'7')
  await page.fill('#quick-to','8')
  await page.click('#loop-toggle')
  assert.equal(await page.inputValue('#bar-to'),'8')
  await page.click('#loop-toggle')
  assert.equal(await page.getAttribute('#loop-toggle','aria-pressed'),'false')
  if(!await page.locator('[aria-controls=practice-panel]').isVisible())await page.click('#sidebar-toggle')
  await page.click('[aria-controls=practice-panel]')
  await page.click('#amp-cues summary')
  const panel=page.locator('#amp-cues')
  for(const [bar,name] of [[1,'Clean'],[4,'Lead']]){
    await panel.locator('#tone-bar').fill(String(bar))
    await panel.locator('[data-name]').fill(name)
    await panel.locator('[data-add]').click()
  }
  await panel.locator('#tone-bar').fill('7')
  await panel.locator('[data-tone]').selectOption('Clean')
  await panel.locator('[data-add]').click()
  await panel.locator('[data-arm]').click()
  assert.deepEqual(await page.evaluate(()=>window.grid.slice(0,2)),[{bar:1,seconds:0},{bar:2,seconds:2}])
  for(const [position,tone] of [[6.24,'Clean'],[6.25,'Lead'],[12.25,'Clean'],[7,'Lead'],[0,'Clean']]){
    await page.evaluate(t=>window.position(t),position)
    assert.equal(await panel.locator('[data-state]').textContent(),tone)
  }
  if(process.env.AMP_SHOT)await page.screenshot({path:'../build/amp-panel.png'})
  await panel.locator('[data-arm]').click()
  await page.fill('#bar-from','10')
  await page.fill('#bar-to','12')
  await page.press('#bar-to','Enter')
  assert.equal(await page.inputValue('#quick-from'),'10')
  assert.equal(await page.inputValue('#quick-to'),'12')
  await page.click('#sidebar-toggle')
  for(const width of [1440,1150,1100,850,760,640,480]){
    await page.setViewportSize({width,height:780})
    const overflow=await page.locator('#timeline').evaluate(el=>el.scrollWidth-el.clientWidth)
    assert.equal(overflow,0,'timeline at '+width)
  }
  assert.deepEqual(errors,[])
  console.log('Cue capture, reuse, playback, seek, loop entry and layout passed')
}finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
