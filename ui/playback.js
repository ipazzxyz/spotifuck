'use strict'

const equalizer='<span class="equalizer" role="img" aria-label="Сейчас играет"><i></i><i></i><i></i><i></i></span>'
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)')

function controlsCurrent(action){
  if(action==='toggle')return true
  if(!st.loaded||!current)return false
  const [type,key]=action.split(':')
  if(type==='start')return key===current.id
  const list=lists[key]
  return list?.name===st.queue.name&&list.ids.includes(current.id)
}
function playButton(action,size,cls){
  const active=controlsCurrent(action)
  const playing=active&&st.playing
  const label=playing?'Пауза':action==='toggle'?'Воспроизвести':'Слушать'
  return '<button class="'+cls+(playing?' playing':'')+'" data-play="'+action+'" data-a="'+
    (active?'toggle':action)+'" aria-label="'+label+'" title="'+label+'">'+
    icon('play',size)+icon('pause',size)+'</button>'
}
function updateButtons(){
  for(const button of document.querySelectorAll('[data-play]')){
    const action=button.dataset.play,active=controlsCurrent(action)
    const playing=active&&st.playing
    button.dataset.a=active?'toggle':action
    button.classList.toggle('playing',playing)
    button.title=playing?'Пауза':action==='toggle'?'Воспроизвести':'Слушать'
    button.setAttribute('aria-label',button.title)
  }
}
function updateDuration(){
  seek.max=current?.seconds||1
  seek.disabled=!st.loaded
  $('#duration').textContent=time(current?.seconds||0)
}
function updateRow(id){
  if(!id)return
  const row=main.querySelector('.row[data-a="start:'+CSS.escape(id)+'"]')
  if(!row)return
  const active=st.loaded&&id===current?.id
  row.classList.toggle('current',active)
  const num=row.querySelector('.num')
  if(active&&st.playing){
    if(!num.firstElementChild)num.innerHTML=equalizer
  }else num.textContent=num.dataset.number
}

// The outgoing cover stays visible until the replacement has been decoded.
function swapCover(outgoing,incoming){
  if(!incoming||!outgoing||reducedMotion.matches)return
  const image=incoming.querySelector('img')
  outgoing.classList.add('outgoing')
  outgoing.setAttribute('aria-hidden','true')
  incoming.after(outgoing)
  const fade=()=>{
    if(!outgoing.isConnected)return
    const animation=outgoing.animate([{opacity:1},{opacity:0}],{duration:160,easing:'ease-out'})
    animation.onfinish=()=>outgoing.remove()
  }
  if(image){
    image.onload=fade
    image.onerror=()=>outgoing.remove()
    setTimeout(()=>outgoing.remove(),1500)
  }else fade()
}
function updatePlayback(before,previousId){
  const changed=previousId!==current?.id
  const queueChanged=changed||before.queue.index!==st.queue.index||
    before.queue.name!==st.queue.name||before.queue.ids.length!==st.queue.ids.length||
    before.queue.ids.some((id,i)=>st.queue.ids[i]!==id)
  if(changed||before.playing!==st.playing||before.loaded!==st.loaded||queueChanged){
    if(changed)updateRow(previousId)
    updateRow(current?.id)
    updateButtons()
  }
  if(queueChanged){
    // Leave the visible list in its current order until the next navigation.
    // Reordering history on click would put a different song under the pointer.
    const artChanged=changed&&byID[previousId]?.art!==current?.art
    const oldLarge=detail.querySelector('.art.large'),oldSmall=$('#song .art')
    renderDetail()
    if(changed)renderSong()
    if(artChanged){
      swapCover(oldLarge,detail.querySelector('.art.large'))
      swapCover(oldSmall,$('#song .art'))
    }
    observeArt()
  }
  updateDuration()
}

// Rust reports the device position every 200 ms. Interpolate only up to the
// next expected sample so a stalled output cannot run the timeline forward.
let anchorTime=0,anchorPosition=0,frame=0
function drawPosition(now){
  frame=0
  if(seeking)return
  const running=st?.playing&&!reducedMotion.matches
  const since=running?Math.max(0,(now-anchorTime)/1000):0
  const value=Math.min(Number(seek.max),anchorPosition+Math.min(since,.24))
  seek.value=value
  paint(seek)
  const elapsed=$('#elapsed'),label=time(value)
  if(elapsed.textContent!==label)elapsed.textContent=label
  if(running&&since<.24&&value<Number(seek.max))frame=requestAnimationFrame(drawPosition)
}
function syncPosition(seconds,immediate){
  if(frame)cancelAnimationFrame(frame)
  const previous=Number(seek.value)
  anchorPosition=!immediate&&previous>seconds&&previous-seconds<.08?previous:seconds
  anchorTime=performance.now()
  drawPosition(anchorTime)
}
