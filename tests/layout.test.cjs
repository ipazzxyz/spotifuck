const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')
const source = fs.readFileSync(path.join(__dirname, '../ui/layout.js'), 'utf8')

// Exercise the event handlers with a minimal stand-in for the three grid elements.
function harness(width=1450){
  function element(){
    return {
      classList:{toggle(){},add(){},remove(){}},style:{setProperty(){}},
      setAttribute(k,v){this[k]=v},getAttribute(k){return this[k]},
      setPointerCapture(id){this.id=id},
      hasPointerCapture(id){return this.id===id},
      releasePointerCapture(){delete this.id}
    }
  }
  const elements={},saved=[]
  const context={
    st:{},page:'local',menu:{},innerWidth:width,window:{addEventListener(){}},
    icon:key=>key,detail:{scrollTop:0},renderDetail(){},observeArt(){},
    document:{body:element(),querySelector:s=>elements[s]??=element()},
    send(cmd,msg){assert.equal(cmd,'layout');saved.push(msg.layout)},
    render(){context.applyView()}
  }
  vm.runInNewContext(source,context)
  context.restoreView({})
  context.applyView()
  return {...context,elements,left:elements['#leftGrip'],right:elements['#rightGrip'],saved}
}
const event=x=>({button:0,pointerId:1,clientX:x})
const width=grip=>grip['aria-valuenow']
test('drag either divider, persist only on release, reset by double-click',()=>{
  const {left,right,saved}=harness()
  for(const [grip,sign] of [[left,1],[right,-1]]){
    const initial=width(grip),writes=saved.length
    grip.onpointerdown(event(400))
    grip.onpointermove(event(430))
    assert.equal(width(grip),initial+sign*30)
    assert.equal(saved.length,writes)
    grip.onpointerup(event(450))
    assert.equal(width(grip),initial+sign*50)
    assert.equal(saved.length,writes+1)
    assert.equal(grip.id,undefined)
    grip.ondblclick()
    assert.equal(width(grip),initial)
  }
})
test('right-click, interrupted drag and cancellation preserve settings',()=>{
  const {left,saved,endDrag}=harness()
  const original=width(left)
  left.onpointerdown({...event(350),button:2})
  assert.equal(left.id,undefined)
  left.onpointerdown(event(350))
  left.onpointermove(event(100))
  assert.equal(width(left),72)
  endDrag(true)
  assert.equal(width(left),original)
  assert.equal(saved.length,0)
})
test('small windows restore the library when the rail is pulled open',()=>{
  const {left,saved,restoreView,applyView}=harness(850)
  restoreView({panel:'now'})
  applyView()
  assert.equal(width(left),72)
  left.onpointerdown(event(80))
  left.onpointerup(event(310))
  assert.equal(width(left),302)
  assert.equal(saved.at(-1).panel,'')
})
test('layout keeps the main area usable across window sizes',()=>{
  const {fitPanels}=harness()
  for(let width=850;width<=2000;width+=7){
    for(const hidden of [[],['library']])for(const collapsed of [true,false])for(const show of [true,false]){
      const prefs={left:560,right:560,collapsed,hidden}
      const {left,right}=fitPanels(width,prefs,show)
      assert.ok(width-left-right-16-(left?8:0)-(right?8:0)>=392)
      if(hidden.length)assert.equal(left,0)
      if(!show)assert.equal(right,0)
      assert.equal(prefs.left,560)
      assert.equal(prefs.right,560)
    }
  }
})

test('now playing and queue each reflect only their own panel, including after reload',()=>{
  const {elements,saved,restoreView,applyView,togglePanel,detail}=harness()
  function expectPanel(name){
    assert.equal(elements['#nowButton']['aria-pressed'],String(name==='now'))
    assert.equal(elements['#queueButton']['aria-pressed'],String(name==='queue'))
  }
  expectPanel('now')
  for(const [command,next] of [
    ['now',''],['now','now'],['queue','queue'],['now','now'],['hide',''],
    ['queue','queue'],['queue',''],['now','now']
  ]){
    detail.scrollTop=240
    togglePanel(command)
    expectPanel(next)
    assert.equal(detail.scrollTop,0)
    assert.equal(saved.at(-1).panel,next)
    restoreView(saved.at(-1))
    applyView()
    expectPanel(next)
  }
})
