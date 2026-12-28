// Run from ui after npm run build with playwright-core on NODE_PATH.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {guitarPro,tunings}=require('../src/transcription.ts')

;(async()=>{
const server=await (await import('vite')).preview({root:process.cwd(),preview:{host:'127.0.0.1'}})
const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge',
  args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
try{
  const page=await browser.newPage({viewport:{width:1100,height:780}})
  page.setDefaultTimeout(12000)
  const errors=[]
  page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
  await page.route('**/*',route=>route.request().url().startsWith(server.resolvedUrls.local[0])?route.continue():route.abort())
  const score=guitarPro([{tick:0,length:2,string:2,fret:3,review:false}],tunings.Standard,120,'Example',8)
  await page.addInitScript(data=>{
    const listeners={}
    let frame=0,play=false,wraps=0,timer
    window.cancelSave=true
    window.parts=[]
    window.streams=[]
    const gum=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=async options=>{
      if(window.deny)throw new DOMException('Test camera denied','NotAllowedError')
      const stream=await gum(options)
      window.streams.push(stream)
      return stream
    }
    window.__JUCE__={backend:{
      addEventListener:(k,f)=>listeners[k]=f,
      emitEvent:(key,msg)=>{
        if(key==='uiReady'){
          listeners.session({app:true,name:'Example.gp',data,libraryId:'demo',loopEnabled:true,loopFromBar:2,loopToBar:2})
          setInterval(()=>listeners.transport({valid:true,pPlaying:play,pPos:2,pSpeed:1,pLoopCount:wraps}),33)
        }
        if(key==='library'&&msg.cmd==='list')listeners.libraryResult({songs:[]})
        if(key==='practice'){
          if(msg.cmd==='play'){play=true;setTimeout(()=>{if(play)wraps++},2400)}
          if(msg.cmd==='stop')play=false
          if(msg.cmd==='seek')window.seek=msg.seconds
        }
        if(key==='takeAudio'){
          clearInterval(timer)
          window.capturing=msg
          if(msg)timer=setInterval(()=>{
            const samples=new Int16Array(3200)
            for(let i=0;i<1600;i++)samples[i*2]=samples[i*2+1]=Math.sin(frame++*2*Math.PI*440/48000)*11000
            listeners.takeAudioData({data:btoa(String.fromCharCode(...new Uint8Array(samples.buffer))),rate:48000,overflow:false})
          },33)
        }
        if(key==='cloudFile'){
          if(msg.cmd==='takeBegin'&&window.cancelSave){
            window.cancelSave=false
            listeners.cloudResult({request:msg.request,cancelled:true})
            return
          }
          if(msg.cmd==='takeChunk')window.parts.push(atob(msg.data))
          if(msg.cmd==='takeFinish')window.size=msg.size
          listeners.cloudResult({request:msg.request})
        }
      }
    }}
  },Buffer.from(score).toString('base64'))
  await page.goto(server.resolvedUrls.local[0]+'?app')
  await page.waitForSelector('#alphatab svg')
  const dialog=page.locator('#playthrough')
  const click=name=>dialog.locator('[data-'+name+']').click()
  await page.evaluate(()=>window.deny=true)
  await page.click('#take')
  await dialog.locator('[data-retry]').waitFor()
  assert(await dialog.locator('[data-start]').isDisabled())
  await page.evaluate(()=>window.deny=false)
  await click('retry')
  await page.waitForFunction(()=>document.querySelector('#playthrough meter').value>0.1)
  console.log('Setup',await dialog.innerText())
  for(const width of [1100,840,640,480]){
    await page.setViewportSize({width,height:740})
    const overflow=await page.evaluate(()=>['#timeline','#playthrough','#playthrough .sources'].map(s=>{
      const e=document.querySelector(s);return e.scrollWidth-e.clientWidth}))
    assert.deepEqual(overflow,[0,0,0],String(width))
    if(process.env.TAKE_SHOT&&width===1100)await page.screenshot({path:'../build/take.png'})
  }
  await page.setViewportSize({width:1100,height:780})
  assert(await dialog.locator('[data-once]').isVisible())
  await click('start')
  await page.waitForSelector('#take-counter')
  await page.click('#take')
  assert.equal(await page.evaluate(()=>window.capturing),false)
  await page.click('#take')
  await click('count')
  await dialog.locator('[data-delay]').fill('120')
  await click('reset-delay')
  assert.equal(await dialog.locator('[data-delay]').inputValue(),'0')
  await dialog.locator('[data-delay]').fill('120')
  await click('start')
  await page.waitForSelector('#playthrough [data-review]')
  await page.waitForFunction(()=>document.querySelector('#playthrough video').readyState>=2)
  assert.equal(await page.evaluate(()=>window.seek),2)
  assert.equal(await page.evaluate(()=>window.capturing||window.streams.some(s=>s.active)),false)
  await dialog.locator('[data-speed]').selectOption('0.75')
  if(process.env.TAKE_SHOT)await page.screenshot({path:'../build/review.png'})
  await click('repeat')
  const metadata=await dialog.locator('video').evaluate(async v=>{
    v.muted=true
    await v.play()
    return [v.duration,v.videoWidth,v.videoHeight,v.playbackRate,v.loop,v.webkitAudioDecodedByteCount]
  })
  console.log('Review',metadata)
  assert.deepEqual(metadata.slice(3,5),[0.75,true])
  await page.waitForFunction(()=>document.querySelector('#playthrough video').webkitAudioDecodedByteCount>0)
  await click('save')
  await page.getByText(/Save canceled/).waitFor()
  await click('save')
  await page.getByText('Video saved.').waitFor()
  const [bytes,size]=await page.evaluate(()=>[window.parts.join('').length,window.size])
  console.log('Saved',size)
  assert(size>1000);assert.equal(bytes,size)
  await click('again')
  await page.waitForFunction(()=>!document.querySelector('[data-delay]').disabled)
  assert.equal(await dialog.locator('[data-delay]').inputValue(),'120')
  await dialog.locator('[data-audio]').selectOption('device')
  await page.waitForFunction(()=>!document.querySelector('#playthrough [data-start]').disabled&&!window.capturing)
  await click('start')
  await page.waitForTimeout(1100)
  await page.click('#take')
  await page.waitForSelector('#playthrough [data-review]')
  await click('close')
  assert.equal(await page.evaluate(()=>window.streams.some(s=>s.active)),false)
  await page.evaluate(()=>{document.body.classList.remove('has-score');document.querySelector('#empty').hidden=false})
  await page.click('#take-home')
  await page.waitForSelector('#playthrough [data-review]')
  await click('close')
  assert.deepEqual(errors,[])
}finally{await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
