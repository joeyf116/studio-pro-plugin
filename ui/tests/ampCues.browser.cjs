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
    let rows=[],armed=false,editing='',undo=null
    window.__JUCE__={backend:{
      addEventListener:(key,f)=>listeners[key]=f,
      emitEvent:(key,v)=>{
        if(key==='uiReady'){
          listeners.session({app:true,name:'Cues.gp',data,libraryId:'test',audioOffset:0.25})
          window.sendDevice=info=>listeners.audioInterfaceResult(info)
          window.sendDevice({quantum:true,name:'Quantum ES ASIO',model:'Quantum ES 2',rate:44100,buffer:256,routing:true,control:true,input:'Inst 1',output:'Main L + Main R',channel:1})
          window.position=seconds=>listeners.transport({valid:true,pPos:seconds,pPlaying:false,pSpeed:1})
        }
        if(key==='practice'&&v.cmd==='seek')window.lastSeek=v.seconds
        if(key==='audioInterface')window.deviceCommand=v
        if(key!=='ampCues')return
        const amp='Archetype Nolly X'
        if(['capture','assign','remove','move','save'].includes(v.cmd))undo=rows
        if(['capture','assign','remove'].includes(v.cmd))rows=rows.filter(r=>r.bar!==v.bar)
        if(v.cmd==='capture')rows.push({id:v.name,name:v.name,amp,bar:v.bar})
        if(v.cmd==='assign')rows.push({...rows.find(r=>r.id===v.tone),bar:v.bar})
        if(v.cmd==='move')rows=rows.map(r=>r.bar===v.from?{...r,bar:v.bar}:r)
        if(v.cmd==='edit'){editing=v.tone;armed=false}
        if(v.cmd==='save'){rows=rows.map(r=>r.id===v.tone?{...r,name:v.name}:r);editing=''}
        if(v.cmd==='undo'){rows=undo;undo=null}
        if(v.cmd==='arm'){armed=true;window.grid=v.grid}
        if(v.cmd==='off'){armed=false;editing=''}
        listeners.ampCuesResult({rows,armed,editing,canUndo:!!undo,song:'test',amp})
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
  await page.click('#amp-now')
  const panel=page.locator('#amp-cues')
  for(const [bar,name] of [[1,'Clean'],[4,'Lead']]){
    if(bar>1)await panel.locator('[data-new]').click()
    await panel.locator('#tone-bar').fill(String(bar))
    await panel.locator('[data-tone]').selectOption('')
    await panel.locator('[data-name]').fill(name)
    await panel.locator('[data-add]').click()
  }
  await panel.locator('[data-new]').click()
  await panel.locator('#tone-bar').fill('7')
  await panel.locator('[data-tone]').selectOption('Clean')
  await panel.locator('[data-add]').click()
  await panel.locator('[data-arm]').click()
  assert.deepEqual(await page.evaluate(()=>window.grid.slice(0,2)),[{bar:1,seconds:0},{bar:2,seconds:2}])
  for(const [position,tone] of [[6.24,'Clean'],[6.25,'Lead'],[12.25,'Clean'],[7,'Lead'],[0,'Clean']]){
    await page.evaluate(t=>window.position(t),position)
    assert.equal(await page.locator('#amp-now span').textContent(),tone)
    assert.equal(await panel.locator('.sounding strong').textContent(),tone)
  }
  if(process.env.AMP_SHOT)await page.screenshot({path:'../build/amp-panel.png'})
  const row=bar=>panel.locator('[data-bar="'+bar+'"]')
  await row(1).getByText('Edit').click()
  await panel.locator('[data-rename]').fill('Ambient clean')
  await panel.locator('[data-editor] button[type=submit]').click()
  for(const bar of [1,7])assert.equal(await row(bar).locator('option:checked').textContent(),'Ambient clean')
  await row(7).locator('input').fill('8')
  await row(7).locator('input').press('Enter')
  await row(8).locator('select').selectOption('Lead')
  assert.equal(await row(8).locator('select').inputValue(),'Lead')
  await panel.locator('[data-undo]').click()
  assert.equal(await row(8).locator('select').inputValue(),'Clean')
  await row(8).getByText('×').click()
  await panel.locator('[data-undo]').click()
  assert.equal(await row(8).count(),1)
  if(process.env.AMP_SHOT)await page.screenshot({path:'../build/amp-edit.png'})
  await panel.locator('[data-close]').click()
  assert.equal(await page.locator('#amp-now span').textContent(),'Presets off')
  if(!await page.locator('[aria-controls=practice-panel]').isVisible())await page.click('#sidebar-toggle')
  await page.click('[aria-controls=practice-panel]')
  await page.click('[aria-controls=mixer-panel]')
  assert.equal(await page.isVisible('#flow8-open'),false)
  assert.equal(await page.innerText('#interface-panel [data-device]'),'Quantum ES 2')
  assert.equal(await page.getAttribute('[data-command=input1]','aria-pressed'),'true')
  assert.match(await page.innerText('#interface-panel [data-format]'),/44.1 kHz .*256 samples/)
  for(const command of ['input2','setup','control']){
    await page.click('[data-command='+command+']')
    assert.equal(await page.evaluate(()=>window.deviceCommand),command)
  }
  if(process.env.AMP_SHOT)await page.screenshot({path:'../build/quantum.png'})
  await page.evaluate(()=>window.sendDevice({name:'FLOW ASIO Driver',quantum:false}))
  assert.equal(await page.isVisible('#flow8-open'),true)
  assert.equal(await page.isVisible('[data-command=control]'),false)
  await page.click('[aria-controls=practice-panel]')
  await page.click('#amp-shortcut button')
  await panel.locator('[data-arm]').click()
  await page.keyboard.press('Escape')
  await page.fill('#bar-from','10')
  await page.fill('#bar-to','12')
  await page.press('#bar-to','Enter')
  assert.equal(await page.inputValue('#quick-from'),'10')
  assert.equal(await page.inputValue('#quick-to'),'12')
  await page.click('#sidebar-toggle')
  await page.click('#amp-power')
  assert.equal(await page.locator('#amp-now span').textContent(),'Presets off')
  await page.click('#amp-power')
  assert.equal(await page.getAttribute('#amp-power','aria-pressed'),'true')
  assert.equal(await panel.isVisible(),false)
  for(const width of [1600,1440,1351,1280,1221,1220,1181,1150,1111,1110,1100,1061,981,940,850,760,701,700,681,640,531,480,400]){
    await page.setViewportSize({width,height:780})
    if(process.env.AMP_SHOT && width===1280)await page.screenshot({path:'../build/amp-footer.png'})
    const overflow=await page.locator('#timeline').evaluate(el=>el.scrollWidth-el.clientWidth)
    assert.equal(overflow,0,'timeline at '+width)
    assert(await page.locator('#suites').evaluate(el=>el.scrollWidth<=el.clientWidth),'workspace navigation at '+width)
  }
  assert.deepEqual(errors,[])
  console.log('Cue capture, reuse, playback, seek, loop entry and layout passed')
}finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
