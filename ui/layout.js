'use strict'

// Widths are preferences. A smaller window may constrain them temporarily.
const limits={left:240,right:248,center:392,rail:72,max:560}
function fitPanels(width,prefs,showRight){
  const noLibrary=prefs.hidden.includes('library')
  const room=width-(showRight?32:24)+(noLibrary?8:0)-limits.center
  const autoMini=!noLibrary&&showRight&&room<limits.left+limits.right
  const mini=!noLibrary&&(prefs.collapsed||autoMini)
  const clamp=(n,min,max)=>Math.round(Math.max(min,Math.min(max,n)))
  const leftDefault=width<=1000?245:clamp(width*.22,280,360)
  const rightDefault=clamp(width*.23,286,370)
  const minLeft=noLibrary?0:mini?limits.rail:limits.left
  const right=showRight?clamp(prefs.right??rightDefault,limits.right,Math.min(limits.max,room-minLeft)):0
  const left=noLibrary?0:mini?limits.rail:clamp(prefs.left??leftDefault,limits.left,Math.min(limits.max,room-right))
  const maxLeft=Math.min(limits.max,room-right)
  const maxRight=Math.min(limits.max,room-left)
  return {left,right,mini,autoMini,maxLeft,maxRight,noLibrary}
}
function defaults(){
  return {left:null,right:null,collapsed:false,compact:false,hidden:[],theme:'classic',vim:false,tray:false,no_motion:false}
}
let prefs=defaults(),panel='',sizes,drag
const workspace=document.querySelector('#workspace')
const grips={left:document.querySelector('#leftGrip'),right:document.querySelector('#rightGrip')}
function restoreView(saved){
  prefs={...defaults(),...saved}
  panel=saved.panel??(innerWidth>=1250?'now':'')
}
function hidden(key){return prefs.hidden.includes(key)}
function saveView(){
  send('layout',{layout:{...prefs,panel}})
}
// Target the two permanent footer buttons, never the song or queue links
// that happen to perform the same action.
const panelButtons={
  now:document.querySelector('#nowButton'),
  queue:document.querySelector('#queueButton')
}
for(const [key,button] of Object.entries(panelButtons))button.innerHTML=icon(key,17)
function syncPanelButtons(){
  for(const [key,button] of Object.entries(panelButtons)){
    const selected=panel===key
    button.setAttribute('aria-pressed',String(selected))
    button.title=(selected?'Скрыть':'Показать')+' «'+button.getAttribute('aria-label')+'»'
  }
}
function togglePanel(key){
  panel=key==='hide'||key===panel?'':key
  refreshWidths()
  renderDetail()
  detail.scrollTop=0
  observeArt()
  saveView()
}
let panelTransition=null
function gridTracks(view){
  return `${view.left}px ${view.left?8:0}px minmax(0,1fr) ${view.right?8:0}px ${view.right}px`
}
function slidePanels(before,after){
  if(!before||!workspace.animate)return
  const changed=before.mini!==after.mini||before.noLibrary!==after.noLibrary||!!before.right!==!!after.right
  if(!changed&&before.left===after.left&&before.right===after.right)return
  if(panelTransition){
    panelTransition.onfinish=null
    panelTransition.cancel()
    panelTransition=null
    workspace.classList.remove('sliding','slideRight')
  }
  if(!changed||drag||prefs.no_motion||reducedMotion.matches)return
  workspace.classList.add('sliding')
  workspace.classList.toggle('slideRight',!!before.right||!!after.right)
  panelTransition=workspace.animate([{gridTemplateColumns:gridTracks(before)},{gridTemplateColumns:gridTracks(after)}],
    {duration:230,easing:'cubic-bezier(.22,.75,.22,1)'})
  panelTransition.onfinish=()=>{
    panelTransition=null
    workspace.classList.remove('sliding','slideRight')
    if(!panel)detail.innerHTML=''
    if(page==='home'||page==='mixes')refreshWidths()
  }
}
function applyView(){
  if(document.documentElement)document.documentElement.dataset.theme=prefs.theme||"classic"
  syncPanelButtons()
  const before=sizes
  sizes=fitPanels(innerWidth,prefs,!!panel)
  slidePanels(before,sizes)
  workspace.classList.toggle('open',!!panel)
  workspace.classList.toggle('noLibrary',sizes.noLibrary)
  document.querySelector('#showLibrary').hidden=!sizes.noLibrary
  workspace.classList.toggle('mini',sizes.mini)
  workspace.classList.toggle('compact',prefs.compact)
  for(const key of ['left','right']){
    workspace.style.setProperty('--'+key,sizes[key]+'px')
    const grip=grips[key]
    grip.setAttribute('aria-valuemin',key==='left'?limits.rail:limits.right)
    grip.setAttribute('aria-valuemax',key==='left'?Math.max(limits.rail,sizes.maxLeft):sizes.maxRight)
    grip.setAttribute('aria-valuenow',sizes[key])
  }
  workspace.classList.toggle('noFilters',hidden('filters'))
  workspace.classList.toggle('noAlbum',hidden('album'))
}
function commitView(){
  render()
  saveView()
}
function toggleLibrary(){
  if(sizes.autoMini)panel=''
  prefs.collapsed=!sizes.mini&&!sizes.noLibrary
  prefs.hidden=prefs.hidden.filter(key=>key!=='library')
  commitView()
}
function resetWidth(key){
  prefs[key]=null
  if(key==='left')prefs.collapsed=false
  commitView()
}
function resize(key,width){
  if(key==='left'){
    if(sizes.autoMini){
      if(width<160)return
      panel=''
      render()
    }
    prefs.collapsed=width<160
    if(!prefs.collapsed)prefs.left=Math.round(Math.max(limits.left,Math.min(sizes.maxLeft,width)))
  }else{
    prefs.right=Math.round(Math.max(limits.right,Math.min(sizes.maxRight,width)))
  }
  refreshWidths()
}
function refreshWidths(){
  applyView()
  // Keep the DOM, focus and scroll position stable between grid breakpoints.
  if(page==='home'&&(gridCount!==columnCount()||wideGrid!==(main.clientWidth>945)))renderMain()
  else if(page==='mixes')main.style.setProperty('--cols',columnCount())
  else if(page==='settings')syncPreferences()
}
function endDrag(cancel=false){
  if(!drag)return
  const {grip,id,before,previousPanel}=drag
  drag=null
  grip.classList.remove('dragging')
  document.body.classList.remove('resizing')
  if(grip.hasPointerCapture(id))grip.releasePointerCapture(id)
  if(cancel){prefs=before;panel=previousPanel;render()}
  else saveView()
}
for(const [key,grip] of Object.entries(grips)){
  const direction=key==='left'?1:-1
  grip.onpointerdown=e=>{
    if(!st||e.button!==0||e.ctrlKey||drag)return
    menu.hidden=true
    grip.setPointerCapture(e.pointerId)
    drag={grip,id:e.pointerId,x:e.clientX,width:sizes[key],before:{...prefs},previousPanel:panel}
    document.body.classList.add('resizing')
    grip.classList.add('dragging')
  }
  grip.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return
    resize(key,drag.width+(e.clientX-drag.x)*direction)
  }
  grip.onpointerup=e=>{
    if(drag&&drag.id===e.pointerId){
      if(drag.x!==e.clientX)resize(key,drag.width+(e.clientX-drag.x)*direction)
      endDrag()
    }
  }
  grip.onpointercancel=()=>endDrag(true)
  grip.onlostpointercapture=()=>endDrag()
  grip.ondblclick=()=>resetWidth(key)
  grip.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Enter','Home'].includes(e.key))return
    e.preventDefault()
    e.stopPropagation()
    if(e.key==='Home')return resetWidth(key)
    if(e.key==='Enter')return key==='left'?toggleLibrary():resetWidth(key)
    const delta=direction*(e.key==='ArrowRight'?1:-1)*(e.shiftKey?40:12)
    if(key==='left'&&((sizes.mini&&delta>0)||(!sizes.mini&&sizes.left===limits.left&&delta<0)))return toggleLibrary()
    resize(key,sizes[key]+delta)
    saveView()
  }
}
window.addEventListener('blur',()=>{endDrag();menu.hidden=true})
window.addEventListener('resize',()=>{if(st){menu.hidden=true;refreshWidths()}})
