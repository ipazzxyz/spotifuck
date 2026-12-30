const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname,'../ui/app.js'),'utf8')

function harness(){
  const nodes={},messages=[]
  const document={
    addEventListener(){},
    querySelector(selector){
      return nodes[selector]??={
        querySelector:child=>document.querySelector(selector+' '+child),
        showModal(){this.open=true}, close(){this.open=false},
        matches(){return false},focus(){this.focused=true},select(){}
      }
    }
  }
  const context={
    document,icon(){},IntersectionObserver:class {},
    window:{webkit:{messageHandlers:{player:{postMessage:m=>messages.push(m.cmd)}}}}
  }
  vm.runInNewContext(source,context)
  const press=(key,code,metaKey=false)=>document.onkeydown({
    key,code,metaKey,target:nodes.main,preventDefault(){}
  })
  return {context,nodes,messages,press}
}

test('keyboard help closes the menu and isolates playback keys until dismissed',()=>{
  const {context,nodes,messages,press}=harness()
  press('/','Slash',true)
  assert.equal(nodes['#shortcuts'].open,true)
  assert.equal(nodes['#menu'].hidden,true)
  press('ArrowRight','ArrowRight')
  press(' ','Space')
  assert.deepEqual(messages,[])
  context.action('closeShortcuts')
  press('ArrowRight','ArrowRight')
  assert.deepEqual(messages,['next'])
})

test('help and playlist editor do not stack',()=>{
  const {context,nodes}=harness()
  context.action('create')
  context.showShortcuts()
  assert.ok(!nodes['#shortcuts'].open)
  assert.equal(nodes['#playlistDialog'].open,true)
  context.action('cancel')
  context.action('shortcuts')
  assert.equal(nodes['#shortcuts'].open,true)
})

test('search shortcuts work with a Russian keyboard layout',()=>{
  const {context,nodes,press}=harness()
  context.go=()=>{}
  nodes['#menu'].hidden=true
  for(const [key,code] of [['л','KeyK'],['а','KeyF']]){
    nodes['#query'].focused=false
    press(key,code,true)
    assert.equal(nodes['#query'].focused,true)
  }
})
