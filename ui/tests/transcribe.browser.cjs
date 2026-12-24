// Optional smoke test. Run from ui after npm run build with playwright-core on NODE_PATH.
const {chromium}=require('playwright-core')
const fs=require('fs'),assert=require('node:assert/strict'),at=require('@coderline/alphatab')
const expected=[40,45,50,55,59,64,67,69]
function sample(){
 const rate=44100,n=rate*5, data=Buffer.alloc(n*2+44)
 data.write("RIFF");data.writeUInt32LE(n*2+36,4);data.write("WAVEfmt ",8)
 for (const [pos,x] of [[16,16],[24,rate],[28,rate*2],[40,n*2]])data.writeUInt32LE(x,pos)
 for (const [pos,x] of [[20,1],[22,1],[32,2],[34,16]])data.writeUInt16LE(x,pos)
 data.write("data",36)
 expected.forEach((midi,j)=>{
 const hz=440*2**((midi-69)/12)
 for(let i=0;i<rate*0.44;i++){
 const t=i/rate,phase=2*Math.PI*hz*t
 const amp=Math.min(1,t*1000)*Math.exp(-5*t)*Math.min(1,(0.44-t)*50)
 data.writeInt16LE(amp*15000*(Math.sin(phase)+0.42*Math.sin(2*phase)+0.24*Math.sin(3*phase)+0.08*Math.sin(4*phase)),44+(rate*(j+1)/2+i)*2)
 }
 })
 return data
}
;(async()=>{
const server=await (await import('vite')).preview({root:process.cwd(),server:{host:'127.0.0.1'}})
const browser=await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL||'msedge'})
try{
const page=await browser.newPage({viewport:{width:1180,height:830}})
page.on('pageerror',e=>console.error('ERROR',e.message))
page.on('console',e=>{if(e.type()==='error') console.log(e.text().slice(0,170))})
const external=[]
await page.route('**/*',r=>{if(r.request().url().startsWith(server.resolvedUrls.local[0]))return r.continue();external.push(r.request().url().slice(0,60));return r.abort()})
await page.goto(server.resolvedUrls.local[0]+'?app')
await page.click('#transcribe-start',{timeout:5000})
const d=page.locator('#transcribe')
await d.locator('input[type=file]').setInputFiles({name:'Guitar.wav',mimeType:'audio/wav',buffer:sample()})
await d.locator('[data-start]').fill('0.5')
await d.locator('[data-end]').fill('4.5')
const start=Date.now()
await d.locator('[data-run]').click()
await d.locator('[data-stop]').waitFor({state:'hidden',timeout:180000})
console.log('Time',Date.now()-start,'status',await d.locator('[role=status]').innerText(),await d.locator('[data-summary]').textContent())
if(!await d.locator('section').isVisible())throw Error('No results')
const dl=page.waitForEvent('download',{timeout:5000})
await d.locator('[data-export]').click()
const download=await dl
const path=await download.path()
const score=at.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(fs.readFileSync(path)),new at.Settings())
const pitches=score.tracks[0].staves[0].bars.flatMap(b=>b.voices[0].beats.flatMap(e=>e.notes.filter(n=>!n.isTieDestination).map(n=>n.realValue)))
console.log('Detected',pitches,'tempo',score.tempo,'external',external)
assert.deepEqual(pitches,expected)
assert.equal(score.tempo,120)
assert.equal(external.length,0)
} finally {await browser.close();await server.close()}
})().catch(e=>{console.error(e);process.exit(1)})
