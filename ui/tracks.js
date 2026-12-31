'use strict'
// Pointer gestures stay inside WebKit. File drops from Finder belong to AppKit.
let trackDrag=null
function trackTarget(el,y){
  const list=el.closest('[data-a="go:liked"],[data-a^="go:p"]')
  if(list){
    const key=list.dataset.a.slice(3)
    if(key==='liked')return {el:list,target:'liked'}
    if(/^p\d+$/.test(key))return {el:list,target:'playlist',n:Number(key.slice(1))}
  }
  const track=el.closest('.rows .row[data-a]')
  if(track&&!trackSort&&/^p\d+$/.test(page)){
    const r=track.getBoundingClientRect(),after=y>r.top+r.height/2
    return {el:track,target:'reorder',n:Number(page.slice(1)),anchor:track.dataset.a.slice(6),edge:after?'below':'above'}
  }
  const queue=el.closest('#queueButton')||(panel==='queue'&&el.closest('#detail'))
  if(!queue)return
  const row=el.closest('[data-a^="jump:"]')
  if(!row)return {el:queue,target:'queue'}
  const index=Number(row.dataset.a.slice(5)),r=row.getBoundingClientRect()
  const after=index===st.queue.index||y>r.top+r.height/2
  return {el:row,target:'queue',n:index+Number(after),edge:after?'below':'above'}
}
document.addEventListener('pointerdown',e=>{
  if(e.button||e.ctrlKey||e.shiftKey||e.metaKey||!e.isPrimary)return
  const el=e.target.closest('.row[data-a],.foundSong[data-a],article[data-a^="start:"],[data-a^="jump:"],#song .identity')
  if(!el||e.target.closest('button')?.matches('.row button,article button'))return
  const [cmd,arg]=(el.dataset.a||'now').split(':')
  const id=cmd==='jump'?st.queue.ids[Number(arg)]:cmd==='now'?current?.id:arg
  if(!byID[id])return
  const ids=cmd==='start'&&selectedTracks.has(id)?displayed.filter(k=>selectedTracks.has(k)):[id]
  trackDrag={x:e.clientX,y:e.clientY,pointer:e.pointerId,ids,from:cmd==='jump'&&Number(arg)>st.queue.index?Number(arg):undefined}
})
document.addEventListener('dragstart',e=>{if(trackDrag)e.preventDefault()})
document.addEventListener('pointermove',e=>{
  const d=trackDrag
  if(!d||e.pointerId!==d.pointer)return
  if(!d.badge){
    if(Math.hypot(e.clientX-d.x,e.clientY-d.y)<6)return
    d.badge=document.createElement('div')
    d.badge.id='trackBadge'
    d.badge.textContent=d.ids.length>1?count(d.ids.length):byID[d.ids[0]].title
    document.body.append(d.badge)
    document.body.setPointerCapture(e.pointerId)
    document.body.classList.add('movingTracks')
  }
  d.badge.style.transform='translate('+(e.clientX+12)+'px,'+(e.clientY+12)+'px)'
  d.drop?.el.removeAttribute('data-drop')
  const hit=document.elementFromPoint(e.clientX,e.clientY)
  d.drop=hit&&trackTarget(hit,e.clientY)
  if(d.drop)d.drop.el.dataset.drop=d.drop.edge||'into'
  const scroll=hit?.closest('#library .scroll,#detail,main')
  if(scroll){
    const r=scroll.getBoundingClientRect()
    scroll.scrollTop+=e.clientY<r.top+32?-16:e.clientY>r.bottom-32?16:0
  }
})
function stopTrackDrag(commit){
  const d=trackDrag
  trackDrag=null
  if(!d?.badge)return
  d.badge.remove()
  document.body.classList.remove('movingTracks')
  d.drop?.el.removeAttribute('data-drop')
  if(commit&&d.drop){
    const {target,n,anchor,edge}=d.drop
    send('dropTracks',{target,n:n??null,ids:d.ids,from:d.from??null,anchor:anchor??null,after:edge==='below'})
  }
}
document.addEventListener('pointerup',e=>{if(e.pointerId===trackDrag?.pointer)stopTrackDrag(true)})
document.addEventListener('pointercancel',()=>stopTrackDrag(false))
window.addEventListener('blur',()=>stopTrackDrag(false))
document.addEventListener('keydown',e=>{if(e.key==='Escape')stopTrackDrag(false)})
