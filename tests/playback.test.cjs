const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname,'../ui/playback.js'),'utf8')

function harness(){
  const controls=['start:a','start:b','listen:mix','toggle'].map(play=>({
    dataset:{play},classList:{toggle(){}},setAttribute(){}
  }))
  const rows={}
  for(const id of ['a','b']){
    const num={dataset:{number:id==='a'?'1':'2'}}
    rows['.row[data-a="start:'+id+'"]']={
      classList:{toggle(_,value){num.active=value}},querySelector:()=>num
    }
  }
  const queue={ids:['a','b'],index:0,name:'Mix'}
  const labels={},updates=[]
  const context={
    st:{playing:true,loaded:true,queue},current:{id:'a',seconds:23},byID:{},
    lists:{mix:{name:'Mix',ids:queue.ids}},
    main:{querySelector:selector=>rows[selector]},detail:{querySelector:()=>null},
    document:{querySelectorAll:()=>controls},CSS:{escape:id=>id},
    seek:{value:0,max:23},seeking:false,paint(){},time:Math.floor,
    $:id=>labels[id]??={},performance:{now:()=>0},matchMedia:()=>({matches:false}),
    requestAnimationFrame:()=>1,cancelAnimationFrame(){},
    renderDetail:()=>updates.push('detail'),renderSong:()=>updates.push('song'),observeArt(){}
  }
  vm.runInNewContext(source,context)
  return {context,controls,updates,nums:Object.values(rows).map(row=>row.querySelector())}
}

test('pause and resume update the active row and preserve both artwork nodes',()=>{
  const {context:c,controls,updates,nums}=harness()
  c.updatePlayback({...c.st,playing:false},'a')
  assert.match(nums[0].innerHTML,/equalizer/)
  assert.equal(controls[0].title,'Пауза')
  assert.equal(controls[2].dataset.a,'toggle')
  c.st.playing=false
  c.updatePlayback({...c.st,playing:true},'a')
  assert.equal(nums[0].textContent,'1')
  assert.equal(controls[3].title,'Воспроизвести')
  assert.deepEqual(updates,[])
})

test('on skip only the new song shows an equalizer and artwork changes once',()=>{
  const {context:c,controls,updates,nums}=harness()
  const before=c.st
  c.current={id:'b',seconds:25}
  c.st={...before,queue:{...before.queue,index:1}}
  c.updatePlayback(before,'a')
  assert.equal(nums[0].active,false)
  assert.equal(nums[0].textContent,'1')
  assert.equal(nums[1].active,true)
  assert.match(nums[1].innerHTML,/equalizer/)
  assert.equal(controls[0].dataset.a,'start:a')
  assert.equal(controls[1].dataset.a,'toggle')
  assert.deepEqual(updates,['detail','song'])
  assert.equal(c.seek.max,25)
})

test('timeline advances between updates, stops on pause, and respects seeking',()=>{
  const {context:c}=harness()
  c.syncPosition(3,true)
  c.drawPosition(100)
  assert.equal(c.seek.value,3.1)
  c.drawPosition(1000)
  assert.equal(c.seek.value,3.24)
  c.st.playing=false
  c.syncPosition(3.2,true)
  c.drawPosition(100)
  assert.equal(c.seek.value,3.2)
  c.seeking=true
  c.seek.value=12
  c.drawPosition(200)
  assert.equal(c.seek.value,12)
  c.seeking=false
  c.syncPosition(0,true)
  assert.equal(c.seek.value,0)
})
