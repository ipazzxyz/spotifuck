'use strict'

const blockNames={
  shortcuts:'Быстрый доступ',songs:'Музыка',mixes:'Мои плейлисты',recent:'Недавно прослушано',
  cover:'Обложка',next:'Далее',about:'О треке',filters:'Фильтры медиатеки',album:'Столбец «Альбом»',
  library:'Медиатека',right:'Правая панель',compact:'Компактные списки'
}
function popup(anchor,items,kind='context'){
  menu.dataset.kind=kind
  menu.innerHTML=items.map(item=>{
    if(!item)return '<hr>'
    if(typeof item==='string')return '<div class="menuLabel">'+esc(item)+'</div>'
    const [a,img,label,checked]=item
    if(kind==='sort')return `<button role="menuitemradio" aria-checked="${checked}" data-a="${esc(a)}"><span>${esc(label)}</span>${checked?icon('check',17):''}</button>`
    const type=checked===undefined?'role="menuitem"':'role="menuitemcheckbox" aria-checked="'+checked+'"'
    return '<button '+type+' data-a="'+esc(a)+'">'+(img?icon(img,17):'')+'<span>'+esc(label)+'</span>'+
      (checked===undefined?'':'<i class="switch"></i>')+'</button>'
  }).join('')
  menu.hidden=false
  menu.scrollTop=0
  const r=anchor.getBoundingClientRect?anchor.getBoundingClientRect():anchor
  const w=menu.offsetWidth,h=menu.offsetHeight
  const left=kind==='view'||kind==='sort'?r.right-w:r.left
  const y=r.bottom+(r.height?6:1)
  menu.style.left=Math.max(8,Math.min(innerWidth-w-8,left))+'px'
  menu.style.top=Math.max(8,Math.min(innerHeight-h-8,y+h>innerHeight&&r.top>h+8?r.top-h-5:y))+'px'
}
function menuKey(e){
  const buttons=[...menu.querySelectorAll('button')]
  const i=buttons.indexOf(document.activeElement)
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault()
    const forward=e.key==='ArrowDown'
    buttons[i===-1?(forward?0:buttons.length-1):(i+buttons.length+(forward?1:-1))%buttons.length].focus()
    return true
  }
  if(e.key==='Enter'||e.key===' '){
    e.preventDefault()
    if(i!==-1)buttons[i].click()
    return true
  }
  if(e.key==='Tab')menu.hidden=true
  return false
}
function checked(key){
  if(key==='right')return !!panel
  if(key==='compact')return prefs.compact
  return !hidden(key)
}
function viewMenu(anchor){
  const options=keys=>keys.map(k=>['visibility:'+k,'',blockNames[k],checked(k)])
  popup(anchor,[
    'Вид',...options(['library','right','compact','filters','album']),
    null,'Главная',...options(['shortcuts','songs','mixes','recent']),
    null,'Сейчас играет',...options(['cover','next','about']),
    null,['go:settings','settings','Все настройки'],['resetView','reset','Восстановить стандартный вид']
  ],'view')
}
function toggleViewOption(key){
  if(key==='right')togglePanel(panel?'hide':'now')
  else if(key==='library'&&sizes.noLibrary)toggleLibrary()
  else{
    if(key==='compact')prefs.compact=!prefs.compact
    else if(hidden(key))prefs.hidden=prefs.hidden.filter(k=>k!==key)
    else{
      prefs.hidden.push(key)
      if(key==='filters')filter=''
    }
    commitView()
  }
  if(!menu.hidden&&menu.dataset.kind==='view'){
    for(const button of menu.querySelectorAll('[role=menuitemcheckbox]')){
      button.setAttribute('aria-checked',checked(button.dataset.a.split(':')[1]))
    }
  }else if(page!=='settings'&&!checked(key)&&key!=='compact')toast('Скрыто. Вернуть можно в настройках')
}
function trackItems(id,index){
  if(selectedTracks.size>1&&selectedTracks.has(id))return [['editSelected','edit','Изменить метаданные · '+count(selectedTracks.size)],['clearSelection','close','Снять выделение']]
  const q=st.queue
  const upcoming=index>q.index
  const items=[]
  if(index!==undefined&&index!==q.index)items.push(['jump:'+index,'play','Включить'])
  else if(id===current?.id)items.push(['toggle',st.playing?'pause':'play',st.playing?'Пауза':'Включить'])
  else items.push(['start:'+id,'play','Включить'])
  if(upcoming){
    if(index>q.index+1)items.push(['moveNext:'+index+':'+id,'upNext','Играть следующим'])
    items.push(['dequeue:'+index+':'+id,'minus','Убрать из очереди'])
  }else{
    items.push(['upNext:'+id,'upNext','Играть следующим'],['enqueue:'+id,'queue','Добавить в очередь'])
  }
  items.push(null,['like:'+id,st.likes.includes(id)?'check':'add',st.likes.includes(id)?'Убрать из любимых':'Добавить в любимые'],
    ['create:'+id,'plus','Новый плейлист'],
    ...st.lists.map((p,i)=>['membership:'+i+':'+id,p.ids.includes(id)?'close':'plus',(p.ids.includes(id)?'Убрать из «':'Добавить в «')+p.name+'»']))
  if(id.startsWith('l'))items.push(null,...credits(byID[id]).names.map(name=>['go:'+artistKey(name),'person','Перейти к '+name]),['go:'+groupKey(byID[id],'album'),'browse','Перейти к альбому'],['metadata:'+id,'edit','Изменить метаданные'],['forget:'+id,'trash','Убрать из медиатеки'])
  return items
}
function playlistItems(key){
  const l=lists[key],items=[]
  if(page!==key)items.push(['go:'+key,'list','Открыть'])
  if(l.ids.length)items.push(['listen:'+key,'play','Слушать'])
  if(l.type)items.push(['editGroup:'+key,'edit',l.type==='genre'?'Изменить треки жанра':l.type==='artist'?'Изменить все треки исполнителя':'Изменить альбом и обложку'])
  if(key==='local')items.push(['choose','folder','Добавить музыку'])
  if(/^p\d+$/.test(key)){
    items.push(['playlistCover:'+key,'edit','Изменить обложку'],['edit:'+key.slice(1),'edit','Переименовать'],['delete:'+key.slice(1),'trash','Удалить плейлист'])
  }
  return items
}
function visibilityItem(key){
  const on=checked(key)
  return ['visibility:'+key,on?'eyeOff':'eye',(on?'Скрыть':'Показать')+' · '+blockNames[key]]
}
document.oncontextmenu=e=>{
  const target=e.target
  if(!st||dialog.open||keyboardHelp.open||$('#metadata').open||target.closest('input:not([type=range]),.preferences'))return
  e.preventDefault()
  if(menu.contains(target))return
  const hit=target.closest('[data-found]')
  if(hit)return sourceMenu({left:e.clientX,top:e.clientY,bottom:e.clientY},shown[Number(hit.dataset.found)])
  const items=[]
  const track=target.closest('[data-a^="start:"]'),queued=target.closest('[data-a^="jump:"]')
  const group=target.closest('[data-a^="go:"]')
  const block=target.closest('[data-block]')?.dataset.block
  const grip=target.closest('.splitter')
  if(track)items.push(...trackItems(track.dataset.a.split(':')[1]))
  else if(queued){
    const index=Number(queued.dataset.a.split(':')[1])
    items.push(...trackItems(st.queue.ids[index],index))
  }else if(current&&target.closest('#song,.headline,.art.large'))items.push(...trackItems(current.id))
  else if(group&&lists[group.dataset.a.slice(3)])items.push(...playlistItems(group.dataset.a.slice(3)))
  else if(target.closest('.hero,.actions')&&lists[page])items.push(...playlistItems(page))

  const layout=[]
  if(block&&(!target.closest('.homeBlock')||!tab))layout.push(visibilityItem(block))
  if(grip)layout.push(['resetWidth:'+grip.dataset.edge,'reset','Сбросить ширину панели'])
  if(side.contains(target)||grip===grips.left){
    if(!items.length&&!grip)layout.push(['create','plus','Создать плейлист'],['choose','folder','Добавить музыку'])
    layout.push(['collapse','lib',sizes.mini?'Развернуть медиатеку':'Свернуть медиатеку'],visibilityItem('library'),visibilityItem('filters'))
  }
  if(detail.contains(target)||grip===grips.right){
    layout.push([panel==='now'?'queue':'now',panel==='now'?'queue':'now',panel==='now'?'Открыть очередь':'Сейчас играет'],['hide','close','Закрыть панель'])
  }
  if(target.closest('.rows .heading'))layout.push(['column:genre','',trackSort==='genre'?(descending?'По жанру ↑':'По жанру ↓'):'По жанру'],visibilityItem('album'))
  const entries=items.length?items:layout
  if(!entries.length){menu.hidden=true;return}
  popup({left:e.clientX,top:e.clientY,bottom:e.clientY},entries)
}
document.addEventListener('scroll',e=>{
  if(!menu.hidden&&menu.dataset.kind!=='view'&&e.target!==menu&&!menu.contains(e.target))menu.hidden=true
},true)
