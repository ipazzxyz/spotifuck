const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const path=require('node:path')
const node={querySelector(){return node},addEventListener(){}}
const c=vm.createContext({icon(){},document:node,$:()=>node})
for(const name of ['collection','stats']){
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/'+name+'.js'),'utf8'),c)
}
const songs={a:{title:'A',artist:'Artist',album:'Live',genre:'Rap; Pop'},b:{title:'B',artist:'artist',album:'Live',genre:'Pop'}}
const history={songs,days:{20261225:{a:{ms:60000,plays:1}},20261226:{b:{ms:20000,plays:0}},20270101:{a:{ms:45000,plays:1}}}}
test('rolling week crosses the year boundary without overlapping the previous week',()=>{
  const r=c.summarize(history,{},20270101,7,0)
  assert.equal(r.from,20261226)
  assert.equal(r.bins.size,7)
  assert.equal(r.ms,65000)
  assert.equal(r.active,2)
  assert.equal(r.plays,1)
  assert.equal(r.peak,20270101)
  assert.equal(r.artists.length,1)
  assert.equal(r.albums.length,1)
  assert.equal(r.genres[0].name,'Pop')
  assert.equal(c.summarize(history,{},20270101,7,1).ms,60000)
})
test('all time keeps removed songs and respects metadata edits',()=>{
  const r=c.summarize(history,{a:{...songs.a,title:'Edited'}},20270101,0,0)
  assert.equal(r.tracks[0].name,'Edited')
  assert.equal(r.ms,125000)
  assert.equal(r.bins.size,2)
  assert.equal(c.shiftDay(20240301,-1),20240229)
  assert.equal(c.summarize({days:{}},{},20270101,30,0).ms,0)
})

test('guest artists share credit without doubling the total or counting an alias twice',()=>{
  c.loadAliases([['Alias','B']])
  const r=c.summarize({songs:{a:{artist:'A feat. Alias; B',title:'Live',album:'Stage'}},days:{20260101:{a:{ms:36000,plays:1}}}}, {},20260101,7,0)
  assert.equal(r.ms,36000)
  assert.equal(r.plays,1)
  assert.equal(r.artists.length,2)
  assert.equal(r.artists[1].plays,1)
  assert.equal(r.artists[1].name,'B')
})
