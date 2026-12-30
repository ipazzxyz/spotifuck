const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
function setup(){
  const c={window:{addEventListener(){}},prefs:{vim:true},menu:{hidden:true},
    $:()=>({hidden:true}),main:{scrollTop:300,scrollHeight:1400},performance:{now:()=>100}}
  vm.runInNewContext(fs.readFileSync(__dirname+'/../ui/vim.js','utf8'),c)
  return c
}
test('visible targets receive unique fixed-length codes',()=>{
  const c=setup()
  for(const n of [1,26,27,350,677]){
    const codes=Array.from({length:n},(_,i)=>c.hintCode(i,n))
    assert.equal(new Set(codes).size,n)
    assert.equal(new Set(codes.map(k=>k.length)).size,1)
  }
})
test('Vim uses physical keys and respects text input and disabled mode',()=>{
  const c=setup()
  const e={code:'KeyG',key:'п',target:{matches:()=>false}}
  c.vimCommand(e)
  c.vimCommand(e)
  assert.equal(c.main.scrollTop,0)
  c.vimCommand({...e,shiftKey:true})
  assert.equal(c.main.scrollTop,1400)
  assert.equal(c.vimCommand({...e,target:{matches:()=>true}}),false)
  c.prefs.vim=false
  assert.equal(c.vimCommand(e),false)
})
