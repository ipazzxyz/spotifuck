const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const path = require('node:path')

function harness(width){
  const events={},writes=[]
  const context={
    page:'settings', innerWidth:width, window:{addEventListener(){}},
    main:{addEventListener(key,fn){events[key]=fn},querySelector(){return null}},
    document:{querySelector(){return {classList:{toggle(){},add(){},remove(){}},style:{setProperty(){}},setAttribute(){},getAttribute(){}}}},
    detail:{},menu:{hidden:true},dialog:{},keyboardHelp:{},st:{},tracks:[],
    render(){context.applyView()},renderDetail(){},observeArt(){},icon:k=>k,btn:()=>'',esc:s=>s,
    send(cmd,msg){assert.equal(cmd,'layout');writes.push(msg.layout)},
    appInfo:{version:'0.1.0-beta.1',icon:'png'}
  }
  for(const name of ['layout','menus','settings']){
    context.document.addEventListener=()=>{}
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../ui/'+name+'.js'),'utf8'),context)
  }
  context.restoreView({})
  context.applyView()
  function mode(edge,value){
    context.setPanelMode(edge,value)
    return writes.at(-1)
  }
  return {context,writes,events,mode}
}

test('panel modes keep other hidden sections and stored widths intact',()=>{
  const {context:c,mode}=harness(1400)
  c.restoreView({left:310,right:320,hidden:['songs']})
  c.applyView()
  assert.ok(mode('left','hidden').hidden.includes('library'))
  const collapsed=mode('left','mini')
  assert.equal(collapsed.collapsed,true)
  assert.deepEqual([...collapsed.hidden],['songs'])
  assert.equal(mode('left','full').left,310)
  assert.equal(mode('right','queue').right,320)
  assert.equal(mode('right','').panel,'')
})

test('expanding a hidden library in a narrow window closes the right panel',()=>{
  const {mode}=harness(850)
  mode('left','hidden')
  mode('right','now')
  const result=mode('left','full')
  assert.equal(result.panel,'')
  assert.equal(result.collapsed,false)
})

test('slider changes preview without writing settings on every input event',()=>{
  const {events,writes}=harness(1400)
  const target={matches:()=>true,dataset:{},parentElement:{dataset:{width:'right'}},value:'337'}
  events.input({target})
  assert.equal(writes.length,0)
  events.change({target})
  assert.equal(writes[0].right,337)
})

test('help contains the running version and only supported GitHub destinations',()=>{
  const {context}=harness(1400)
  const html=context.helpContent()
  assert.ok(html.includes(context.appInfo.version))
  const links=[...html.matchAll(/href="([^"]+)"/g)].map(m=>m[1])
  assert.deepEqual(links,['','/releases','/issues'].map(s=>'https://github.com/ipazzxyz/spotifuck'+s))
  const native=fs.readFileSync(path.join(__dirname,'../src/macos.m'),'utf8')
  for(const link of links)assert.ok(native.includes('@"'+link+'"'))
})

test('settings mirror changes made outside the page and show collection time',()=>{
  const {context:c,mode}=harness(1400)
  const nodes={}
  function find(key){
    return nodes[key]??={
      style:{setProperty(){}},
      querySelector:child=>find(key+' '+child),
      setAttribute(attr,value){this[attr]=value}
    }
  }
  const compact=find('compact')
  find('#crossfade').nextElementSibling={}
  c.paint=()=>{}
  c.st.crossfade=3
  compact.dataset={option:'compact'}
  c.main.querySelector=find
  c.main.querySelectorAll=()=>[compact]
  c.main.style={setProperty(){}}
  c.$=find
  c.count=n=>n+' трека'
  c.tracks=[{seconds:3600},{seconds:180}]
  c.renderPreferencesPage()
  assert.equal(find('#collectionSize').textContent,'2 трека · 1 ч 3 мин')
  assert.equal(find('[data-mode=right]').value,'now')
  assert.equal(compact['aria-checked'],'false')
  c.togglePanel('queue')
  assert.equal(find('[data-mode=right]').value,'queue')
  c.toggleViewOption('compact')
  c.syncPreferences()
  assert.equal(compact['aria-checked'],'true')
  mode('left','mini')
  c.syncPreferences()
  assert.equal(find('[data-mode=left]').value,'mini')
  assert.equal(find('[data-width=left]').hidden,true)
})

test('crossfade shows seconds while dragging and saves on release',()=>{
  const {events,context:c}=harness()
  const sent=[]
  c.paint=()=>{}
  c.send=(cmd,msg)=>sent.push([cmd,msg.value])
  const target={id:'crossfade',nextElementSibling:{},setAttribute(){}}
  for(const value of [0,5,12]){
    target.value=String(value)
    events.input({target})
    assert.equal(target.nextElementSibling.textContent,value?value+' с':'Выкл.')
    events.change({target})
  }
  assert.deepEqual(sent,[['crossfade',0],['crossfade',5],['crossfade',12]])
})

test('folder settings expose add, refresh and remove actions and lock during scans',()=>{
  const {context:c}=harness(1400)
  assert.match(c.settingsContent(),/data-a="chooseFolders"/)
  assert.match(c.settingsContent(),/data-a="rescan"/)
  const folders=['/Volumes/Music/Albums']
  assert.match(c.folderRows(folders,false),/data-a="removeFolder:0"/)
  assert.match(c.folderRows(folders,true),/disabled/)
  assert.match(c.folderRows([],false),/пока не выбраны/)
})

test('panel transitions honor preferences, reduced motion and manual resizing',()=>{
  const {context:c}=harness(1400)
  const transitions=[]
  c.transitions=transitions
  vm.runInContext(`
    workspace.animate=(frames)=>{transitions.push(frames);return {cancel(){}}}
    const reducedMotion={matches:false}
    const a={left:300,right:0},b={left:300,right:300}
    slidePanels(a,b)
    prefs.no_motion=true
    slidePanels(b,a)
    prefs.no_motion=false
    reducedMotion.matches=true
    slidePanels(a,b)
    reducedMotion.matches=false
    slidePanels(b,{...b,right:305})
  `,c)
  assert.equal(transitions.length,1)
  assert.match(transitions[0][1].gridTemplateColumns,/8px 300px$/)
})
