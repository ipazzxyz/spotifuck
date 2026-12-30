'use strict'
const $=q=>document.querySelector(q), main=$('main'), side=$('#library'), detail=$('#detail')
const query=$('#query'), seek=$('#seek'), volume=$('#volume'), menu=$('#menu')
const dialog=$('#playlistDialog'), keyboardHelp=$('#shortcuts')
const esc=x=>String(x??'').replace(/[<>&"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const time=s=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`
const send=(cmd,args={})=>window.webkit.messageHandlers.player.postMessage({cmd,...args})
const count=n=>`${n} ${n%100>=11&&n%100<=14?'треков':n%10===1?'трек':n%10>=2&&n%10<=4?'трека':'треков'}`
const btn=(a,img,title,size=18,cls='')=>`<button data-a="${a}" title="${esc(title)}" aria-label="${esc(title)}" class="${cls}">${icon(img,size)}</button>`
const chip=(a,label,on)=>`<button class="chip ${on?'selected':''}" data-a="${a}">${label}</button>`
const title=(name,a='',more='Показать все')=>`<div class="section"><h2>${esc(name)}</h2>${a?`<button data-a="${a}">${more}</button>`:''}</div>`
let st, appInfo={}, tracks=[], all=[], byID={}, lists={}, current, page='home', previous=[], future=[]
let filter='playlist', tab='mixes', sort=false, libQuery=null, wideGrid=false
let displayed=[], lastVolume=.65, seeking=false, toastTimer, submitDialog, gridCount=5
function toast(text){
  $('#toast').textContent=text; $('#toast').hidden=false
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3200)
}
const artCache=new Map(), requested=new Set()
const visibleArt=new IntersectionObserver(entries=>{
  for(const entry of entries){
    if(!entry.isIntersecting)continue
    const img=entry.target,key=img.dataset.art
    if(artCache.has(key))img.src=artCache.get(key)
    else if(!requested.has(key)){
      requested.add(key)
      send('art',{key})
    }
    visibleArt.unobserve(img)
  }
},{rootMargin:'200px'})
function observeArt(){
  visibleArt.disconnect()
  document.querySelectorAll('img[data-art]:not([src])').forEach(img=>visibleArt.observe(img))
}
function navigateSwipe(cmd){
  if(!st||document.querySelector('dialog[open]')||!$('#karaoke').hidden||drag||trackDrag)return
  menu.hidden=true
  action(cmd)
}
let mediaSignature=''
function publishMedia(data){
  const media={loaded:st.loaded,playing:st.playing,title:current?.title||'',artist:current?.artist||'',album:current?.album||'',duration:current?.seconds||0}
  const signature=JSON.stringify(media)
  if(signature!==mediaSignature||['seek','jump','play','prev','next','tick'].includes(data.playback)){
    mediaSignature=signature
    send('media',{...media,position:data.position||0})
  }
}
function receive(data){
  if(data.key){
    const src='data:image/jpeg;base64,'+data.image
    requested.delete(data.key)
    if(artCache.size>=200)artCache.delete(artCache.keys().next().value)
    artCache.set(data.key,src)
    document.querySelectorAll('img[data-art="'+data.key+'"]').forEach(img=>img.src=src)
    return
  }
  if(data.editError||data.edited||data.playlistEdited!==undefined)finishMetadata(data)
  if(data.message)toast(data.message)
  if(data.layout)restoreView(data.layout)
  if(data.appInfo)appInfo=data.appInfo
  if(data.eq)loadEqualizer(data.eq,data.frequencies)
  if(data.tracks){
    tracks=data.tracks
    all=tracks;byID=Object.fromEntries(all.map(t=>[t.id,t]))
  }
  if(data.state){
    const before=st,previousId=current?.id,wasScanning=st?.scanning
    st=data.state
    {
      const visible=id=>byID[id]
      st.likes=st.likes.filter(visible);st.recent=st.recent.filter(visible)
      for(const list of st.lists)list.ids=list.ids.filter(visible)
    }
    if(data.edited&&lists[page]?.ids.includes(data.edited)&&lists[page].type&&!lists[page].ids.some(id=>byID[id]&&groupKey(byID[id],lists[page].type)===page)){
      page=groupKey(byID[data.edited],lists[page].type)
    }
    current=byID[st.queue.ids[st.queue.index]]
    publishMedia(data)
    if(before&&data.playback)updatePlayback(before,previousId)
    else if(data.created!==undefined)go('p'+data.created)
    else if(wasScanning&&!st.scanning&&tracks.length)go('local')
    else render()
  }
  if(!seeking&&data.position!==undefined){
    syncPosition(data.position,!!data.state)
    if(typeof updateLyrics==='function')updateLyrics(data.position)
  }
}
function paint(input){input.style.setProperty('--pos',100*input.value/input.max+'%')}
function cover(art,cls=''){
  const wrap=(content,extra='',style='')=>`<div class="art ${cls} ${extra}" style="${style}">${content}</div>`
  if(art==='liked')return wrap(icon('heart',24),'liked')
  if(art==='local')return wrap(icon('folder',24),'local')
  if(/^l[a-f0-9]{16}\.jpg$/.test(art))return wrap('<img data-art="'+art+'" alt="">')
  if(/^[0-8]$/.test(art))return wrap('','atlas',`background-position:${[.35,50,99.65][art%3]}% ${[.35,50,99.65][Math.floor(art/3)]}%`)
  return wrap(icon('note',24),'blank')
}
const savedTracks=new Set()
function collections(){
  savedTracks.clear()
  for(const id of st.likes)savedTracks.add(id)
  for(const list of st.lists)for(const id of list.ids)savedTracks.add(id)
  lists={
    liked:{name:'Любимые треки',art:'liked',ids:[...st.likes].reverse(),color:'#51389c'},
    local:{name:'Все треки',art:'local',ids:tracks.map(t=>t.id),color:'#19543a'},
  }
  st.lists.forEach((p,i)=>lists['p'+i]={...p,art:p.art||byID[p.ids[0]]?.art})
  for(const t of tracks){
    const artist=groupKey(t,'artist'),album=groupKey(t,'album')
    lists[artist]??={name:t.artist,type:'artist',albums:[],ids:[]}
    if(!lists[album]){
      lists[album]={name:t.album,type:'album',artist,ids:[]}
      lists[artist].albums.push(album)
    }
    for(const key of [artist,album]){
      lists[key].ids.push(t.id)
      lists[key].art||=t.art
    }
  }
  lists.recent={ids:st.recent,name:'Недавно прослушано',art:byID[st.recent[0]]?.art}
}
function go(next,history=true){
  clearSelection()
  if(history&&next!==page){previous.push(page);future=[]}
  page=next;if(page!=='search')query.value=''
  tab='';render();main.scrollTop=0
}
function render(){
  collections()
  if(!lists[page]&&!['home','search','mixes','settings','help'].includes(page))page='home'
  for(const [a,i] of Object.entries({back:'back',forward:'forward',home:'home',focus:'focus',browse:query.value?'close':'browse',fullscreen:'fullscreen',mute:st.volume?'volume':'mute'})){
    const b=$(`header [data-a="${a}"],.extras [data-a="${a}"]`)
    b.innerHTML=icon(i,({home:26,focus:25,browse:23,back:23,forward:23})[a]||17,a==='home'&&page==='home')
    if(a==='back'||a==='forward')b.disabled=!(a==='back'?previous:future).length
  }
  $('header .white').innerHTML=icon('upload',16)+(st.scanning?'Импорт…':'Добавить музыку')
  $('header .profile').innerHTML=icon('person',19,true)
  $('.viewButton').innerHTML=icon('layout',21)
  $('#showLibrary').innerHTML=icon('lib',21)
  applyView()
  renderSide();renderMain();renderDetail();renderPlayer();observeArt()
}
function playlistKeys(){
  return ['liked','local',...Object.keys(lists).filter(k=>/^p\d+$/.test(k))]
}
function matchesList(key,term){
  return lists[key].name.toLowerCase().includes(term)||(key==='local'&&'локальные файлы'.includes(term))
}
function libraryKeys(){
  const grouped=filter==='artist'||filter==='album'
  let keys=grouped?Object.keys(lists).filter(k=>lists[k].type===filter):playlistKeys()
  if(sort){
    const pinned=grouped?[]:keys.splice(0,2)
    keys=pinned.concat(keys.sort((a,b)=>collator.compare(lists[a].name,lists[b].name)))
  }
  return libQuery?keys.filter(k=>matchesList(k,libQuery.trim().toLowerCase())):keys
}
function renderSide(){
  const old=side.querySelector('.scroll')?.scrollTop||0
  const keys=libraryKeys()
  side.innerHTML=`<div class="libtitle"><button data-a="collapse" title="Свернуть или раскрыть медиатеку">${icon('lib',24)}<strong>Моя медиатека</strong></button>
    ${btn('create','plus','Создать плейлист',20,'circle')}</div>
    <div class="chips">${[['playlist','Плейлисты'],['artist','Исполнители'],['album','Альбомы']].map(([k,v])=>chip('filter:'+k,v,k===filter)).join('')}</div>
    <div class="libtools">${btn('libsearch',libQuery!==null?'close':'focus','Поиск в медиатеке',17)}
    ${libQuery!==null?`<input placeholder="Поиск в медиатеке" value="${esc(libQuery)}">`:`<button data-a="sort">${sort?'По алфавиту':'Недавние'} ${icon('list',17)}</button>`}</div>
    <div class="scroll">${keys.map(k=>{
      const l=lists[k],pin=['liked','local'].includes(k)
      return `<button class="entry ${page===k?'active':''}" data-a="go:${k}" title="${esc(l.name)}">
      ${cover(l.art,l.type==='artist'?'round':'')}<span><b>${esc(l.name)}</b><small>${pin?icon('pin',14):''}${l.type==='artist'?'Исполнитель':l.type==='album'?'Альбом · '+esc(lists[l.artist].name):k==='local'?'Локальные файлы':'Плейлист'} • ${count(l.ids.length)}</small></span></button>`
    }).join('')||'<small class="nothing">Ничего не найдено</small>'}</div>`
  side.querySelector('.scroll').scrollTop=old;observeArt()
}
function like(id,size=18){
  const on=savedTracks.has(id)
  return btn('saveTrack:'+id,on?'check':'add','Добавить в плейлист',size,on?'checked':'')
}
function playOverlay(action){
  return playButton(action,23,'green overlay')
}
function tiles(keys){
  return `<div class="tiles">${keys.map(k=>`<div class="tile" data-a="go:${k}">${cover(lists[k].art)}<b>${esc(lists[k].name)}</b>${playOverlay('listen:'+k)}</div>`).join('')}</div>`
}
function cards(keys,groups=false){
  return `<div class="cards">${keys.map(k=>{
    const item=groups?lists[k]:byID[k],name=groups?item.name:item.title
    const action=groups?'go:'+k:'start:'+k
    const hint=groups?[...new Set(item.ids.map(id=>byID[id]?.artist))].join(', '):item.artist
    return `<article data-a="${action}" title="${esc(name)}">
      <div class="picture">${cover(item.art)}${playOverlay(groups?'listen:'+k:action)}</div>
      <b>${esc(name)}</b><small>${esc(hint)}</small>
    </article>`
  }).join('')}</div>`
}
function empty(text,action='choose',label='Добавить музыку'){
  return `<div class="empty">${icon('note',46)}<h2>${text}</h2><button class="white" data-a="${action}">${label}</button></div>`
}
function columnCount(){return Math.max(2,Math.floor((main.clientWidth-32)/150))}
function homeBlock(key,html){
  if(!html||(!tab&&hidden(key)))return ''
  return '<div class="homeBlock" data-block="'+key+'">'+html+'</div>'
}
function renderMain(){
  const scroll=main.scrollTop
  const playlists=playlistKeys(),mixes=playlists.slice(2)
  gridCount=columnCount()
  wideGrid=main.clientWidth>945
  main.style.setProperty('--cols',gridCount)
  main.style.setProperty('--color',page==='home'?'#332765':lists[page]?.color||'#333')
  if(page==='settings'||page==='help'){
    displayed=[]
    renderPreferencesPage()
  }else if(page==='home'){
    displayed=all.map(t=>t.id)
    const shortcuts=playlists.slice(0,wideGrid?6:4)
    const blocks=[
      tab==='mixes'?tiles(['liked','local']):!tab&&homeBlock('shortcuts',tiles(shortcuts)),
      tab!=='mixes'&&all.length&&homeBlock('songs',title('Ваша музыка','go:local')+cards(tab?displayed:displayed.slice(0,gridCount))),
      tab!=='songs'&&mixes.length&&homeBlock('mixes',title('Мои плейлисты','go:mixes')+cards(tab?mixes:mixes.slice(0,gridCount),true)),
      !tab&&st.recent.length&&homeBlock('recent',title('Недавно прослушано','go:recent')+cards(st.recent.slice(0,gridCount)))
    ].filter(Boolean).join('')
    main.innerHTML=`<div class="homeview"><div class="chips">${chip('tab:','Всё',!tab)}${chip('tab:songs','Музыка',tab==='songs')}${chip('tab:mixes','Плейлисты',tab==='mixes')}</div>
    ${blocks}
    ${!all.length?empty('Добавьте локальную музыку'):!mixes.length&&tab==='mixes'?empty('Создайте первый плейлист','create','Создать плейлист'):!blocks?empty('Все разделы скрыты','view','Настроить вид'):''}</div>`
  }else if(page==='mixes'){
    main.innerHTML=title('Плейлисты')+cards(playlists,true)
  }else if(page==='search'){
    if(searchSelectionTerm!==query.value){clearSelection();searchSelectionTerm=query.value}
    const term=query.value.trim().toLowerCase()
    displayed=all.filter(t=>[t.title,t.artist,t.album].some(s=>s.toLowerCase().includes(term))).map(t=>t.id)
    displayed=sortedTracks(displayed)
    const matches=playlists.filter(k=>matchesList(k,term))
    main.innerHTML=title(term?'Результаты поиска':'Поиск')+(!term||matches.length?tiles(matches):'')+
      (displayed.length?trackOrder()+rows(displayed):empty(term?'Треки не найдены':'Добавьте локальную музыку'))
  }else{
    const l=lists[page]
    displayed=sortedTracks(l.ids)
    const isUser=/^p\d+$/.test(page)
    const type=l.type==='artist'?'Исполнитель':l.type==='album'?'Альбом':page==='local'?'На этом Mac':'Плейлист'
    const minutes=Math.floor(l.ids.reduce((s,id)=>s+(byID[id]?.seconds||0),0)/60)
    const albums=l.albums?.slice().sort((a,b)=>lists[a].name.localeCompare(lists[b].name,'ru',{numeric:true}))
    const heroArt=cover(l.art,l.type==='artist'?'round':'')
    main.innerHTML=`<div class="hero">${l.type||isUser?`<button class="editHero" title="${isUser?'Изменить обложку плейлиста':'Изменить метаданные и обложку'}" data-a="${isUser?'playlistCover':'editGroup'}:${page}">${heroArt}${icon('edit',26)}</button>`:heroArt}<div><span>${type}</span>
    <h1 class="${l.name.length>14?'long':''}">${esc(l.name)}</h1><span>${l.artist?`<button class="artistLink" data-a="go:${l.artist}">${esc(lists[l.artist].name)}</button> • `:''}${count(l.ids.length)}${minutes?' • '+minutes+' мин.':''}</span></div></div>
    <div class="actions">${l.ids.length?playOverlay('listen:'+page)+btn('shuffle','shuffle','Перемешать',25,st.shuffle?'on':''):''}
    ${l.type?btn('editGroup:'+page,'edit',l.type==='artist'?'Изменить все треки исполнителя':'Изменить альбом и обложку',24):''}
    ${page==='local'?btn('choose','add','Добавить музыку',30):''}
    ${isUser?btn('edit:'+page.slice(1),'edit','Переименовать',23)+btn('delete:'+page.slice(1),'trash','Удалить плейлист',23):''}</div>
    ${albums?title('Альбомы')+cards(albums,true):''}
    ${l.ids.length?trackOrder()+rows(displayed):page==='local'?empty('Выберите файлы или папку'):empty(page==='liked'?'Здесь будут ваши любимые треки':'Добавляйте треки через меню «…»','go:local','Перейти к трекам')}`
  }
  main.scrollTop=scroll;observeArt();syncSelection()
}
function rows(ids){
  return `<div class="rows"><div class="row heading"><span>#</span><span>Название</span><span class="album">Альбом</span><span></span>${icon('clock',16)}</div>
  ${ids.map((id,i)=>{
    const t=byID[id], active=st.loaded&&current?.id===id
    return `<div class="row ${active?'current':''}" data-a="start:${id}"><div class="num" data-number="${i+1}">${active&&st.playing?equalizer:i+1}</div>
    <div class="identity">${cover(t.art)}<span><b>${esc(t.title)}</b><small><button class="artistLink" data-a="go:${groupKey(t,'artist')}">${esc(t.artist)}</button></small></span></div>
    <button class="album artistLink" data-a="go:${groupKey(t,'album')}">${esc(t.album)}</button>${like(id,17)}<time>${time(t.seconds)}</time>${btn('more:'+id,'more','Ещё',16)}</div>`
  }).join('')}</div>`
}
function renderDetail(){
  const q=st.queue, next=q.ids.slice(q.index+1), t=current
  const queueItem=(id,n)=>`<button data-a="jump:${n}" class="entry ${n===q.index?'current':''}">${cover(byID[id].art)}<span><b>${esc(byID[id].title)}</b><small>${esc(byID[id].artist)}</small></span></button>`
  if(!panel){detail.innerHTML='';return}
  const top=`<div class="detailTitle"><strong>${panel==='queue'?'Очередь':esc(q.name||'Сейчас играет')}</strong>${btn('hide','close','Закрыть',16,'circle')}</div>`
  if(!t){detail.innerHTML=top+empty('Нет треков');return}
  if(panel==='queue'){
    detail.innerHTML=top+`<h3>Сейчас играет</h3>${queueItem(t.id,q.index)}<h3>Далее</h3>${next.map((id,i)=>queueItem(id,q.index+1+i)).join('')||'<small>В очереди больше нет треков</small>'}`
  }else{
    detail.innerHTML=top+(hidden('cover')?'':'<div data-block="cover">'+cover(t.art,'large')+'</div>')+
    `<div class="headline"><div><h2>${esc(t.title)}</h2><small>${esc(t.artist)}</small></div>${like(t.id,22)}${btn('more:'+t.id,'more','Ещё')}</div>
    ${next.length&&!hidden('next')?`<section data-block="next">${title('Далее','queue','Очередь')}${queueItem(next[0],q.index+1)}</section>`:''}
    <section data-block="about" ${hidden('about')?'hidden':''}><h3>О треке</h3><small>Альбом</small><b>${esc(t.album)}</b>
    <small>Источник</small><b title="${esc(t.path)}">${esc(t.path.split('/').pop())}</b></section>`
  }
}
function renderSong(){
  const t=current
  $('#song').innerHTML=t?`<button class="identity" data-a="now">${cover(t.art)}<span><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></span></button>${like(t.id)}`:''
}
function renderPlayer(){
  renderSong()
  $('#controls').innerHTML=btn('shuffle','shuffle','В случайном порядке',18,st.shuffle?'on':'')+
    btn('prev','prev','Предыдущий')+playButton('toggle',18,'play')+
    btn('next','next','Следующий')+btn('repeat','repeat',['Включить повтор','Повторять один трек','Выключить повтор'][st.repeat],18,st.repeat===2?'on one':st.repeat?'on':'')
  updateDuration()
  if(document.activeElement!==volume)volume.value=st.volume
  paint(volume)
}
keyboardHelp.querySelector('button').innerHTML=icon('close',17)
function showShortcuts(){
  if(dialog.open||keyboardHelp.open||$('#metadata').open)return
  menu.hidden=true
  keyboardHelp.showModal()
}
function ask(title,value,callback){
  dialog.querySelector('h2').textContent=title
  const input=dialog.querySelector('input')
  input.hidden=value===null; input.value=value||'';input.required=!input.hidden
  dialog.querySelector('.green').textContent=input.hidden?'Удалить':'Сохранить'
  submitDialog=callback;dialog.showModal()
  if(!input.hidden)input.select()
}
dialog.querySelector('form').onsubmit=e=>{
  e.preventDefault();const input=dialog.querySelector('input')
  if(!input.hidden&&!input.value.trim())return
  dialog.close();submitDialog(input.value)
}
function start(ids,id,name){
  if(ids.length)send('play',{ids,id,name})
  else toast('В этом списке пока нет треков')
}
function action(key,el){
  const [cmd,arg='',other]=key.split(':'),n=Number(arg)
  switch(cmd){
    case 'go':go(arg);break
    case 'home':go('home');break
    case 'back':if(previous.length){future.push(page);go(previous.pop(),false)}break
    case 'forward':if(future.length){previous.push(page);go(future.pop(),false)}break
    case 'focus':query.focus();go('search');break
    case 'browse':if(query.value){query.value='';go('search')}else go('mixes');break
    case 'collapse':toggleLibrary();break
    case 'view':viewMenu($('.viewButton'));break
    case 'mode':modeMenu(arg,el);break
    case 'pick':pickMode(arg,other);break
    case 'vim':prefs.vim=!prefs.vim;syncPreferences();saveView();break
    case 'eq':changeEqualizer(arg);break
    case 'resetView':restoreView(defaults());commitView();toast('Стандартный вид восстановлен');break
    case 'resetWidth':resetWidth(arg);break
    case 'visibility':toggleViewOption(arg);break
    case 'upNext':send(cmd,{id:arg});break
    case 'dequeue':case 'moveNext':send(cmd,{n,id:other});break
    case 'sortTracks':openTrackSort(el);break
    case 'order':chooseTrackSort(arg);break
    case 'sort':sort=!sort;renderSide();break
    case 'filter':filter=arg===filter?'':arg;renderSide();break
    case 'libsearch':libQuery=libQuery===null?'':null;renderSide();side.querySelector('input')?.focus();break
    case 'tab':tab=arg;renderMain();break
    case 'queue':case 'now':case 'hide':togglePanel(cmd);break
    case 'start':if(current?.id===arg&&st.loaded)send('toggle')
      else start(el?.closest('[data-block="recent"]')&&st.recent.includes(arg)?st.recent:displayed.includes(arg)?displayed:[arg],arg,lists[page]?.name||(page==='search'?'Поиск':'Ваша музыка'))
      break
    case 'listen':{
      const l=lists[arg]
      if(!l.ids.length){go(arg);break}
      const ids=page===arg?displayed:l.ids
      const i=st.shuffle?Math.floor(Math.random()*ids.length):0
      start(ids,ids[i],l.name);break
    }
    case 'saveTrack':popup(el,['Добавить в плейлист',['create:'+arg,'plus','Новый плейлист'],null,
      ['like:'+arg,st.likes.includes(arg)?'check':'add','Любимые треки',st.likes.includes(arg)],
      ...st.lists.map((p,i)=>['membership:'+i+':'+arg,p.ids.includes(arg)?'check':'add',p.name,p.ids.includes(arg)])],'save');break
    case 'lyrics':toggleLyrics();break
    case 'retryLyrics':loadLyrics(true);break
    case 'line':if(st.loaded)send('seek',{value:n/1000});break
    case 'like':case 'enqueue':case 'forget':send(cmd,{id:arg});break
    case 'jump':send(cmd,{n});break
    case 'more':popup(el,trackItems(arg));break
    case 'membership':send(cmd,{n,id:other});break
    case 'shortcuts':showShortcuts();break
    case 'closeShortcuts':keyboardHelp.close();break
    case 'metadata':editMetadata([arg]);break
    case 'playlistCover':editPlaylistCover(arg);break
    case 'editGroup':editMetadata(lists[arg].ids,lists[arg]);break
    case 'editSelected':editMetadata([...selectedTracks]);break
    case 'selectAllRows':selectAllRows();break
    case 'clearSelection':clearSelection();break
    case 'settings':popup(el,[
      ['go:settings','settings','Настройки'],
      ['go:help','help','Справка'],
      ['shortcuts','keyboard','Сочетания клавиш'],
      null,
      ['choose','folder','Добавить файлы или папки'],
      ['go:recent','clock','Недавно прослушано']
    ]);break
    case 'create':ask('Новый плейлист','',name=>send('list',{name,id:arg}));break
    case 'edit':ask('Изменить название',st.lists[n].name,name=>send('list',{name,n}));break
    case 'delete':ask('Удалить плейлист «'+st.lists[n].name+'»?',null,()=>{go('home');send('dropList',{n})});break
    case 'cancel':dialog.close();break
    case 'mute':if(st.volume)lastVolume=st.volume;volume.blur();send('volume',{value:st.volume?0:lastVolume});break
    default:send(cmd)
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-a]')
  if(menu.contains(e.target)&&!el)return
  if(!menu.hidden&&!menu.contains(e.target)){
    const reopen=el?.dataset.a==='view'&&menu.dataset.kind!=='view'
    menu.hidden=true
    if(!reopen&&!el?.matches('[data-a=now],[data-a=queue],[data-a=hide]'))return
  }
  const keepOpen=el?.dataset.a.startsWith('visibility:')&&menu.dataset.kind==='view'&&menu.contains(el)
  if(!keepOpen)menu.hidden=true
  if(handleSelection(e))return
  if(el)action(el.dataset.a,el)
})
document.onkeydown=e=>{
  if(dialog.open||keyboardHelp.open||$('#metadata').open)return
  if(typeof vimCommand==='function'&&vimCommand(e)){e.preventDefault();return}
  if(e.metaKey&&e.code==='Slash'){e.preventDefault();showShortcuts();return}
  if(e.key==='Escape'){
    if(menu.hidden&&document.body?.classList.contains('singing')){e.preventDefault();toggleLyrics();return}
    if(menu.hidden)clearSelection()
    else if(menu.dataset.kind==='sort')($('#trackSort')||main.querySelector('[data-mode="'+menu.querySelector('[data-a^="pick:"]')?.dataset.a.split(':')[1]+'"]'))?.focus({preventScroll:true})
    menu.hidden=true;endDrag(true);return
  }
  if(menu.hidden&&e.target.dataset?.mode&&['ArrowDown','ArrowUp'].includes(e.key)){
    e.preventDefault();modeMenu(e.target.dataset.mode,e.target);return
  }
  if(menu.hidden&&e.target.id==='trackSort'&&['ArrowDown','ArrowUp'].includes(e.key)){
    e.preventDefault();openTrackSort(e.target);return
  }
  if(!menu.hidden&&menuKey(e))return
  if(e.metaKey&&e.code==='KeyB'){e.preventDefault();menu.hidden=true;toggleLibrary();return}
  if(e.metaKey&&e.code==='Comma'){e.preventDefault();openSection('settings');return}
  if(e.metaKey&&['KeyK','KeyF'].includes(e.code)){e.preventDefault();action('focus');query.select();return}
  if(e.target.matches('input:not([type=range]),select,.preferences input'))return
  if(e.metaKey&&e.code==='KeyA'&&main.querySelector('.rows')){e.preventDefault();selectAllRows();return}
  if(e.key===' '&&e.target.matches('.preferences button,.preferences summary,.trackOrder button,#selectionBar button'))return
  if(e.key===' '&&e.target.matches('button[aria-controls=detail]:focus-visible'))return
  const cmd={' ':'toggle',ArrowLeft:'prev',ArrowRight:'next'}[e.key]
  if(cmd){e.preventDefault();send(cmd)}
}
query.oninput=()=>{if(page!=='search')go('search');else render();main.scrollTop=0}
side.oninput=e=>{
  libQuery=e.target.value;renderSide()
  const input=side.querySelector('input');input.focus();input.setSelectionRange(libQuery.length,libQuery.length)
}
seek.oninput=()=>{seeking=true;paint(seek);$('#elapsed').textContent=time(Number(seek.value))}
seek.onpointercancel=()=>{seeking=false}
seek.onchange=()=>{seeking=false;send('seek',{value:Number(seek.value)})}
volume.oninput=()=>{paint(volume);send('previewVolume',{value:Number(volume.value)})}
volume.onchange=()=>{send('volume',{value:Number(volume.value)})}
