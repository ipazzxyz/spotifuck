const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
function lyrics(){
  const nodes={},sent=[]
  const context=vm.createContext({
    $:key=>nodes[key]??={children:[],scrollTo(){}},window:{addEventListener(){}},
    send:(cmd,args)=>sent.push({cmd,...args}),icon(){},esc:s=>s.replaceAll('<','&lt;'),
    current:{title:'A',artist:'B',album:'C',seconds:120.3,path:'/private/file'},
    seek:{value:0},reducedMotion:{matches:true}
  })
  vm.runInContext(fs.readFileSync(__dirname+'/../ui/lyrics.js','utf8'),context)
  return {run:code=>vm.runInContext(code,context),nodes,sent}
}
test('LRC timestamps, offsets, repeated lines, seeking backwards and gaps',()=>{
  const {run}=lyrics()
  run('verses=parseLyrics("[offset:+100]\\n[00:04.25][00:01.5]A\\n[01:00.001]B")')
  assert.equal(run('verses.map(v=>v.ms).join()'),'1400,4150,59901')
  assert.equal(run('highlightVerse(5),activeVerse'),1)
  assert.equal(run('highlightVerse(2),activeVerse'),0)
  assert.equal(run('highlightVerse(0),activeVerse'),-1)
})
test('only metadata sent, stale responses ignored and plain text escaped',()=>{
  const {run,nodes,sent}=lyrics()
  run('loadLyrics();current.title="D";updateLyrics(0)')
  assert.deepEqual(sent[0],{cmd:'lyrics',token:1,track_name:'A',artist_name:'B',album_name:'C',duration:120})
  run('receiveLyrics(2,{plainLyrics:"<test>"});receiveLyrics(1,{plainLyrics:"old"})')
  assert.match(nodes['#lines'].innerHTML,/&lt;test>/)
})
