const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const path=require('node:path')
const source=fs.readFileSync(path.join(__dirname,'../ui/equalizer.js'),'utf8')

function harness(){
  const nodes={},messages=[]
  const get=key=>nodes[key]??={
    value:'0', classList:{toggle(){}},
    setAttribute(k,v){this[k]=v},
    querySelector:k=>get(key+' '+k),
    querySelectorAll:k=>Array.from({length:10},(_,i)=>get('band'+i+(k==='input'?' input':'')))
  }
  const c={modeButton:()=>'',icon:()=>'', $:get,send(cmd,{eq}){messages.push({cmd,...structuredClone(eq)})}}
  vm.runInNewContext(source,c)
  c.loadEqualizer({enabled:false,gains:Array(10).fill(0),custom:Array(10).fill(0)},[31,62,125,250,500,1000,2000,4000,8000,16000])
  c.mountEqualizer()
  return {c,get,messages,select:get('#equalizer [data-mode=eq]')}
}

test('live drag previews the curve and commits when the slider is released',()=>{
  const {get,messages,select}=harness()
  const input=get('band5 input')
  input.value='6'
  input.oninput()
  assert.equal(messages[0].cmd,'previewEq')
  assert.equal(messages[0].enabled,true)
  assert.equal(get('band5 output').textContent,'+6')
  assert.ok(get('#equalizer .eqLine').d.includes('550 60'))
  input.onchange()
  assert.equal(messages[1].cmd,'equalizer')
  assert.equal(messages[1].gains[5],6)
  assert.equal(select.value,'Свой')
})

test('custom gains survive preset changes, bypass and reset',()=>{
  const {c,messages,select}=harness()
  c.changeEqualizer(2,-4)
  c.changeEqualizer('preset','Рок')
  const rock=messages.at(-1)
  assert.equal(select.value,'Рок')
  c.changeEqualizer('toggle')
  assert.equal(messages.at(-1).enabled,false)
  assert.deepEqual(messages.at(-1).gains,rock.gains)
  c.changeEqualizer('reset')
  assert.ok(messages.at(-1).gains.every(v=>v===0))
  c.changeEqualizer('preset','Свой')
  assert.equal(messages.at(-1).enabled,true)
  assert.equal(messages.at(-1).gains[2],-4)
})
