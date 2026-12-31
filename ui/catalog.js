'use strict'
const sources={songs:'Deezer',mb:'MusicBrainz',apple:'Apple',free:'Openverse'}
const searchModes={all:'Всё',tracks:'Треки',artists:'Исполнители',albums:'Альбомы',playlists:'Плейлисты',free:'Можно скачать',wishes:'Желаемое'}
let discovery={history:[],artists:[],wishes:[],offline:false,muted:[]}
let searchMode='all',searchTimer,historyTimer,appleTimer,appleAt=0,searchSerial=0
let downloadPath='~/Music/Spotifuck',downloading='',lastQuery=''
let found={term:'',token:0,pending:new Set(),failed:new Set(),links:{}}
let profile=null,shown=[],frozen=null,refreshPending=false
const onlinePages=new Map()
function restoreDiscovery(json){
  try{Object.assign(discovery,JSON.parse(json))}catch{}
}
function saveDiscovery(){send('saveDiscovery',{json:JSON.stringify(discovery)})}
function enabled(key){return !discovery.offline&&!discovery.muted.includes(key)}
function setDownloadFolder(path){
  downloadPath=path
  const label=$('#downloadPath')
  if(label)label.textContent=path
}
function rememberTerm(){
  const term=query.value.trim()
  if(!term||term===discovery.history[0])return
  discovery.history=[term,...discovery.history.filter(v=>v!==term)].slice(0,12)
  saveDiscovery()
}
function adjustSource(key){
  if(key==='offline')discovery.offline=!discovery.offline
  else if(discovery.muted.includes(key))discovery.muted=discovery.muted.filter(v=>v!==key)
  else discovery.muted.push(key)
  clearTimeout(searchTimer)
  clearTimeout(appleTimer)
  found={term:'',token:++searchSerial,pending:new Set(),failed:new Set(),links:{}}
  profile=null
  saveDiscovery()
  syncPreferences()
}
function refreshCatalog(){
  if(!menu.hidden&&menu.dataset.kind==='sources'){refreshPending=true;return}
  refreshPending=false
  if(page==='search'||page.startsWith('online/')||lists[page]?.type==='artist')renderMain()
}
function scheduleSearch(){
  clearTimeout(searchTimer)
  clearTimeout(historyTimer)
  searchMode='all'
  const term=query.value.trim()
  if(term.length<2)return
  historyTimer=setTimeout(()=>{if(page==='search'&&query.value.trim()===term)rememberTerm()},1800)
  if(!discovery.offline)searchTimer=setTimeout(()=>{if(page==='search'&&query.value.trim()===term)unifiedSearch(false)},520)
}
function unifiedSearch(explicit=true){
  clearTimeout(searchTimer)
  const term=query.value.trim()
  if(!term)return
  if(explicit)rememberTerm()
  if(discovery.offline||found.term===term&&(found.pending.size||!explicit&&!found.failed.size))return
  const token=++searchSerial
  const pending=new Set(Object.keys(sources).filter(enabled))
  found={token,term,pending,failed:new Set(),links:{},checking:''}
  clearTimeout(appleTimer)
  const payload={token,term}
  if(pending.has('mb'))send('musicBrainz',payload)
  if(pending.has('free'))send('freeSearch',payload)
  if(pending.has('songs'))send('discover',{...payload,kind:'songs'})
  if(pending.has('apple')){
    const ask=()=>{
      if(found.token!==token)return
      appleAt=Date.now()+3200
      send('catalog',payload)
    }
    if(appleAt>Date.now())appleTimer=setTimeout(ask,appleAt-Date.now())
    else ask()
  }
  refreshCatalog()
}
function acceptResults(token,key,items,failed){
  if(token!==found.token)return
  found.pending.delete(key)
  if(failed)found.failed.add(key)
  found[key]=items
  if(page==='search'&&found.term===query.value.trim())refreshCatalog()
}
function receiveCatalog(token,items,error){acceptResults(token,'apple',items,error)}
function receiveFree(token,items,failed){acceptResults(token,'free',items,failed)}
function receiveMB(token,id,items,failed){
  if(!id)return acceptResults(token,'mb',items,failed)
  if(token!==found.token||found.checking!==id)return
  found.checking=''
  found.links[id]=failed?false:items[0]||null
  toast(failed?'Не удалось проверить ссылку':items.length?'Ссылка найдена в меню трека':'Ссылка на бесплатную загрузку не указана')
  refreshCatalog()
}
function downloadFree(key){
  if(downloading||!found.free?.some(item=>item.id===key))return
  downloading=key
  refreshCatalog()
  send('freeDownload',{key})
}
function finishFree(message){
  downloading=''
  refreshCatalog()
  toast(message)
}

const latin='qwertyuiop[]asdfghjkl;\'zxcvbnm,.',russian='йцукенгшщзхъфывапролджэячсмитьбю'
const roman=Object.fromEntries([...'абвгдеёжзийклмнопрстуфхцчшщъыьэюя'].map((c,i)=>[c,'a b v g d e e zh z i y k l m n o p r s t u f h ts ch sh sch - y - e yu ya'.split(' ')[i].replace('-','')]))
const norm=s=>String(s||'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const translit=s=>[...s].map(c=>roman[c]??c).join('')
const layoutSwap=s=>[...s].map(c=>russian.includes(c)?latin[russian.indexOf(c)]:latin.includes(c)?russian[latin.indexOf(c)]:c).join('')
function near(a,b){
  if(a.length<4||Math.abs(a.length-b.length)>1)return false
  let i=0
  while(i<a.length&&a[i]===b[i])i++
  if(a.length===b.length)return a.slice(i+1)===b.slice(i+1)||a[i]===b[i+1]&&a[i+1]===b[i]&&a.slice(i+2)===b.slice(i+2)
  return a.length>b.length?a.slice(i+1)===b.slice(i):a.slice(i)===b.slice(i+1)
}
function matcher(term){
  const q=term.toLowerCase()
  const variants=[...new Set([norm(q),norm(layoutSwap(q)),norm(translit(q))])].filter(Boolean)
  const words=variants.map(v=>v.split(' '))
  return text=>{
    const value=norm(text)
    if(!value)return 0
    const converted=translit(value)
    for(let i=0;i<variants.length;i++){
      const v=variants[i]
      for(const field of converted===value?[value]:[value,converted]){
        if(v===field)return 100-i
        if(field.startsWith(v))return 88-i
        if(field.includes(v))return 75-i
        if(words[i].every(w=>field.includes(w)))return 65-i
      }
    }
    const parts=converted.split(' ')
    return words.some(group=>group.every(w=>converted.includes(w)||parts.some(p=>near(w,p))))?42:0
  }
}
function songKey(t){return credits(t).names.map(n=>norm(n)).join(';')+'|'+norm(t.title)}
function sameEdition(a,b){
  return songKey(a)===songKey(b)&&norm(a.version)===norm(b.version)&&
    (!a.album||!b.album||norm(a.album)===norm(b.album))&&
    (!a.duration||!b.duration||Math.abs(a.duration-b.duration)<2500)
}
function mergeSongs(local,remote){
  const result=[],buckets=new Map()
  for(const item of [...local,...remote]){
    const key=songKey(item)
    const group=buckets.get(key)||[]
    const match=group.find(t=>sameEdition(t,item)&&!(t.local&&item.local)&&!(t.free&&item.free&&t.free!==item.free))
    if(match){
      for(const [field,value] of Object.entries(item))if(!match[field]&&value)match[field]=value
    }else{
      const row={...item}
      group.push(row)
      buckets.set(key,group)
      result.push(row)
    }
  }
  return result
}
function localSong(t){return {title:t.title,artist:credits(t).names.join('; '),albumArtist:credits(t).owners.join('; '),album:t.album,art:t.art,local:t.id,duration:t.seconds*1000}}
function remoteSongs(){
  const imported=new Map(tracks.filter(t=>t.tags?.commonsId).map(t=>[t.tags.commonsId,t]))
  return [
    ...(found.songs||[]),
    ...(found.apple||[]).map(t=>({...t,apple:t.url})),
    ...(found.mb||[]).map(t=>({...t,mb:t.id})),
    ...(found.free||[]).map(t=>({...t,...(imported.has(t.id)?localSong(imported.get(t.id)):{}),free:t.id}))
  ]
}
function savedWish(t){return discovery.wishes.some(v=>sameEdition(v,t))}
function toggleWish(t){
  if(savedWish(t))discovery.wishes=discovery.wishes.filter(v=>!sameEdition(v,t))
  else discovery.wishes.unshift({title:t.title,artist:t.artist,album:t.album,version:t.version,duration:t.duration})
  saveDiscovery()
  renderMain()
}

function photo(url,art,round=false){
  if(enabled('songs')&&/^https:\/\/cdn-images\.dzcdn\.net\/images\/(album|artist)\//.test(url))
    return `<div class="art ${round?'round':''}"><img alt="" loading="lazy" referrerpolicy="no-referrer" src="${esc(url)}"></div>`
  return cover(art,round?'round':'')
}
function localGroup(t,type){
  if(!t.artist||type==='album'&&!t.album)return ''
  const key=groupKey(t,type)
  return lists[key]?key:''
}
function openGroup(t,type){
  if(!t)return
  const local=localGroup(t,type)
  if(local)return go(local)
  const id=type==='artist'?t.artistID:t.albumID
  const name=type==='artist'?t.artist:t.album
  if(!name)return
  if(!enabled('songs')||!id&&type==='album')return submitTerm(type==='artist'?t.artist:[t.artist,t.album].filter(Boolean).join(' '))
  const key='online/'+type+'/'+(id||encodeURIComponent(name))
  onlinePages.set(key,{...t,type})
  go(key)
}
function rememberArtist(t){
  if(!t.artist)return
  const entry={artist:t.artist,photo:t.photo,artistID:t.artistID,art:t.art}
  discovery.artists=[entry,...discovery.artists.filter(v=>norm(v.artist)!==norm(t.artist))].slice(0,8)
  saveDiscovery()
}
function groupCard(t,type){
  const n=shown.push(t)-1,artist=type==='artist',name=artist?t.artist:t.album
  return `<article data-a="findGroup:${n}:${type}" title="${esc(name)}">
    <div class="picture">${photo(artist?t.photo:t.cover,t.art,artist)}</div>
    <b>${esc(name)}</b><small>${artist?'Исполнитель':esc([t.year?.slice(0,4),t.artist].filter(Boolean).join(' · '))}</small>
  </article>`
}
function groupCards(items,type){
  return '<div class="cards findCards">'+items.map(t=>groupCard(t,type)).join('')+'</div>'
}
function primaryAction(t,n){
  if(t.local)return playButton('start:'+t.local,18,'findPlay')
  if(t.free)return `<button class="findDownload" data-a="freeDownload:${t.free}" title="${esc(t.format.toUpperCase())} · ${(t.size/1e6).toFixed(1)} МБ · CC0" ${downloading?'disabled':''}>${icon('download',16)}${downloading===t.free?'Загрузка…':'Скачать'}</button>`
  if(t.apple||t.link||t.mb)return `<button class="findOpen" data-a="findOpen:${n}">${t.buy&&t.apple?'Купить':'Открыть'} ${icon('external',14)}</button>`
  return btn('findWish:'+n,'heart',savedWish(t)?'Убрать из желаемого':'В желаемое',18,savedWish(t)?'on':'')
}
function songLine(t){
  const n=shown.push(t)-1
  const action=t.local?'start:'+t.local:'findOpen:'+n
  const label=t.local?'В медиатеке':t.free?'Доступно для скачивания':''
  return `<div class="foundSong ${t.local?'owned':''}" data-found="${n}" ${t.local?'data-a="start:'+t.local+'"':''}>
    <button class="findThumb" data-a="${action}" title="${label||'Открыть'}">${photo(t.cover,t.art)}</button>
    <div class="findText"><b><button data-a="${action}">${esc(t.title)}</button></b>
    <small>${t.local&&byID[t.local]?artistLinks(byID[t.local]):`<button data-a="findGroup:${n}:artist">${esc(t.artist||'Неизвестный исполнитель')}</button>`}${t.album?` · <button data-a="findGroup:${n}:album">${esc(t.album)}</button>`:''}</small></div>
    ${t.local?like(t.local,17):''}${primaryAction(t,n)}${btn('findMore:'+n,'more','Ещё',18)}
  </div>`
}
function bestCard(t,type){
  const n=shown.push(t)-1,artist=type==='artist',name=artist?t.artist:t.title
  const a=artist?'findGroup:'+n+':artist':t.local?'start:'+t.local:'findOpen:'+n
  return `<div class="bestHit" data-found="${n}">
    <button data-a="${a}" class="hitName">${photo(artist?t.photo:t.cover,t.art,artist)}
    <strong>${esc(name)}</strong><small>${artist?'Исполнитель':'Трек · '+esc(t.artist)}</small></button>
    ${artist?'':primaryAction(t,n)}${btn('findMore:'+n,'more','Ещё',19,'hitMenu')}
  </div>`
}
function uniqueGroups(candidates,type){
  const map=new Map()
  for(const t of candidates){
    if(!t.artist||type==='album'&&!t.album)continue
    const key=norm(t.artist)+(type==='album'?'|'+norm(t.album):'')
    if(!map.has(key))map.set(key,{...t})
    else{
      const first=map.get(key)
      for(const field of ['photo','artistID','albumID','cover','art'])if(!first[field]&&t[field])first[field]=t[field]
    }
  }
  return [...map.values()]
}
function resultsFor(term){
  const match=matcher(term)
  const local=[]
  for(const t of all){
    const c=credits(t)
    const people=uniqueNames([...c.names,...c.owners]).flatMap(artistTerms)
    const score=Math.max(match(t.title),match(t.artist),...people.map(n=>match(n)),
      match([...people,t.title,t.album,t.tags?.genre,t.tags?.composer,t.tags?.producer,t.tags?.remixer,t.tags?.lyricist].join(' ')))
    if(score)local.push({...localSong(t),score})
  }
  const online=term===found.term&&!discovery.offline?remoteSongs():[]
  const merged=mergeSongs(local,online)
  for(const t of merged)t.score=t.score||Math.max(match(t.title),match(t.artist),match(t.album))
  merged.sort((a,b)=>(b.score+(b.local?18:0))-(a.score+(a.local?18:0)))
  const artistScore=t=>Math.max(...artistTerms(t.artist).map(n=>match(n)))
  const people=merged.flatMap(t=>{
    const c=credits(byID[t.local]||t)
    return uniqueNames([...c.names,...c.owners]).map(artist=>({artist,art:t.art,photo:t.photo,artistID:t.artistID}))
  })
  const artists=uniqueGroups(people,'artist').sort((a,b)=>artistScore(b)-artistScore(a))
  const albums=uniqueGroups(merged.map(t=>({...t,artist:credits(byID[t.local]||t).owners.join('; ')})),'album').sort((a,b)=>match(b.album)-match(a.album))
  const playlists=playlistKeys().filter(k=>match(lists[k].name))
  return {merged,artists,albums,playlists,match}
}
function startSearchPage(){
  const recent=discovery.history.map((term,i)=>chip('findRecent:'+i,esc(term),false)).join('')
  const genres=Object.keys(lists).filter(k=>lists[k].type==='genre'&&k!=='genre/').sort((a,b)=>lists[b].ids.length-lists[a].ids.length)
  const favorites=new Set([...st.likes,...st.recent])
  const affinity=new Map()
  for(const id of favorites){
    const t=byID[id]
    if(!t)continue
    for(const k of [...credits(t).names.map(artistKey),...knownGenres(t)])affinity.set(k,(affinity.get(k)||0)+1)
  }
  const picks=all.filter(t=>!favorites.has(t.id)).map(t=>({t,score:Math.max(0,...credits(t).names.map(n=>affinity.get(artistKey(n))||0))*2+[...knownGenres(t)].reduce((s,k)=>s+(affinity.get(k)||0),0)}))
    .sort((a,b)=>b.score-a.score).slice(0,gridCount).map(v=>v.t.id)
  displayed=picks.length?picks:st.recent.slice(0,gridCount)
  return (recent?title('Недавние запросы','findClear','Очистить')+'<div class="chips findHistory">'+recent+'</div>':'')+
    (discovery.artists.length?title('Недавние исполнители')+groupCards(discovery.artists,'artist'):'')+
    (displayed.length?title('Для вас')+cards(displayed):'')+
    (genres.length?title('Жанры')+'<div class="genreGrid">'+genres.map((k,i)=>`<button data-a="go:${k}" style="--hue:${i*67%360}">${esc(lists[k].name)}${cover(lists[k].art)}</button>`).join('')+'</div>':'')+
    (!displayed.length&&!recent&&!discovery.artists.length?empty('Найдите трек или исполнителя'):'')
}
function knownGenres(t){return [...genres(t).keys()].filter(k=>k!=='genre/')}
function searchContent(){
  shown=[]
  const term=query.value.trim()
  const labels=Object.entries(searchModes).filter(([k])=>term||k==='all'||k==='wishes')
  const head=`<div class="findTabs chips">${labels.map(([k,v])=>chip('findTab:'+k,v,k===searchMode)).join('')}${btn('findOptions','more','Источники поиска')}</div>`
  if(searchMode==='wishes'){
    displayed=[]
    const wishes=discovery.wishes.filter(t=>!term||matcher(term)(t.artist+' '+t.title))
    return head+title('Желаемое')+(wishes.map(t=>`<div class="foundSong">${cover('')}<button class="findText" data-a="findAgain:${shown.push(t)-1}"><b>${esc(t.title)}</b><small>${esc(t.artist)}</small></button>${btn('findWish:'+(shown.length-1),'close','Убрать из желаемого')}</div>`).join('')||'<p>Добавляйте записи в желаемое через меню «…».</p>')
  }
  if(!term)return head+startSearchPage()
  const {merged,artists,albums,playlists,match}=resultsFor(term)
  const songs=searchMode==='free'?merged.filter(t=>t.free&&!t.local):merged
  displayed=songs.filter(t=>t.local).map(t=>t.local)
  const allMode=searchMode==='all'
  const section=(k,content)=>title(searchModes[k],allMode?'findTab:'+k:'')+content
  const limited=items=>allMode?items.slice(0,gridCount):items
  let body=''
  if(allMode&&songs.length){
    const artist=artists[0]&&match(artists[0].artist)>=88&&match(artists[0].artist)>match(songs[0].title)
    const best=artist?artists[0]:songs[0]
    body=`<div class="findTop"><div>${title('Лучший результат')}${bestCard(best,artist?'artist':'track')}</div>
      <div>${section('tracks',songs.slice(0,4).map(songLine).join(''))}</div></div>`
  }
  if(searchMode==='tracks'||searchMode==='free')body=songs.map(songLine).join('')
  if((allMode||searchMode==='artists')&&artists.length)body+=section('artists',groupCards(limited(artists),'artist'))
  if((allMode||searchMode==='albums')&&albums.length)body+=section('albums',groupCards(limited(albums),'album'))
  if((allMode||searchMode==='playlists')&&playlists.length)body+=section('playlists',cards(limited(playlists),true))
  const active=found.term===term
  const loading=!discovery.offline&&Object.keys(sources).some(enabled)&&(active?found.pending.size:term.length>=2)
  const status=loading?'Ищем…':active&&found.failed.size?'Часть результатов недоступна':''
  return head+(status?`<small class="findStatus" role="status">${status}</small>`:'')+
    (body||(!loading?'<h3 class="findEmpty">Совпадений нет</h3>':''))+
    (active&&!loading&&found.failed.size?'<button class="prefLink" data-a="catalog">Повторить поиск</button>':'')
}

function requestProfile(t,type){
  if(!enabled('songs'))return
  const key=page
  if(profile?.page===key)return
  profile={page:key,token:++searchSerial,t,type,loading:new Set(),failed:false}
  if(type==='album')profileRequest('album',t.albumID)
  else if(t.artistID)loadArtist(t)
  else profileRequest('artist',t.artist)
}
function profileRequest(kind,value){
  profile.loading.add(kind)
  send('discover',{kind,term:String(value),token:profile.token})
}
function loadArtist(artist){
  Object.assign(profile.t,{artistID:artist.artistID,photo:artist.photo})
  profileRequest('top',artist.artistID)
  profileRequest('albums',artist.artistID)
}
function receiveDiscovery(token,kind,items,failed){
  if(kind==='songs')return acceptResults(token,kind,items,failed)
  if(!profile||token!==profile.token||profile.page!==page)return
  profile.loading.delete(kind)
  profile.failed||=failed
  if(kind==='artist'){
    const exact=items.find(a=>norm(a.artist)===norm(profile.t.artist))
    if(exact)loadArtist(exact)
  }else profile[kind]=items
  refreshCatalog()
}
function profileContent(t,type,local=false){
  if(!enabled('songs'))return local?'':'<p>Онлайн-поиск выключен в настройках.</p>'
  requestProfile(t,type)
  const p=profile
  const artist=type==='artist'
  const own=all.filter(v=>belongsTo(v,artistKey(canonical(t.artist))))
  const rows=(artist?p.top:p.album)||[]
  const tracks=rows.map(row=>{
    const same=own.find(v=>sameEdition(localSong(v),row))||own.find(v=>songKey(v)===songKey(row)&&Math.abs(v.seconds*1000-row.duration)<2000)
    return same?{...row,...localSong(same)}:row
  })
  if(!local)displayed=tracks.filter(t=>t.local).map(t=>t.local)
  const albums=(p.albums||[]).filter(a=>!localGroup(a,'album'))
  return (!local?`<div class="hero">${photo(artist?p.t.photo:t.cover,t.art,artist)}
    <div><span>${artist?'Исполнитель':'Альбом'}</span><h1 class="long">${esc(artist?t.artist:t.album)}</h1>
    ${!artist?`<button class="artistLink" data-a="findGroup:${shown.push(t)-1}:artist">${esc(t.artist)}</button>`:''}</div></div>`:'')+
    (tracks.length?title(artist?'Популярное':'Треки')+tracks.map(songLine).join(''):'')+
    (albums.length?title(local?'Другие релизы':'Дискография')+groupCards(albums.map(a=>({...a,artist:t.artist,artistID:p.t.artistID})),'album'):'')+
    (p.loading.size?'<small>Ищем записи…</small>':p.failed?'<button class="prefLink" data-a="findRetry">Повторить загрузку</button>':
      !local&&!tracks.length&&!albums.length?'<p>Записей пока нет.</p>':'')
}
function submitTerm(term){
  query.value=term
  searchMode='all'
  go('search')
  unifiedSearch()
}
if(typeof MutationObserver!=='undefined'){
  new MutationObserver(()=>{
    if(menu.hidden&&refreshPending)refreshCatalog()
  }).observe(menu,{attributes:true,attributeFilter:['hidden']})
}
function sourceMenu(anchor,t){
  frozen=t?{...t}:null
  const items=[]
  if(t?.local)items.push(...trackItems(t.local),null)
  if(t&&!t.local)items.push(['findWish:menu','heart',savedWish(t)?'Убрать из желаемого':'В желаемое'])
  if(t?.free&&!t.local)items.push(['freeDownload:'+t.free,'download','Скачать · CC0'])
  if(t?.free)items.push(['commonsPage:'+t.free,'external','Wikimedia Commons · CC0'])
  if(t?.apple)items.push(['findApple','external','Apple Music'])
  if(t?.link)items.push(['findDeezer','external','Deezer'])
  if(t?.mb){
    items.push(['recordingPage:'+t.mb,'external','MusicBrainz'])
    const host=found.links[t.mb]
    if(host)items.push(['recordingLink:'+t.mb,'external','Скачать на сайте · '+host])
    else if(host!==null)items.push(['findCheck','download','Проверить бесплатную загрузку'])
  }
  if(t||query.value.trim())items.push(['findBand','external','Искать на Bandcamp'],['findJam','external','Искать на Jamendo'])
  items.push(['findSettings','settings','Настройки поиска'])
  popup(anchor,items,'sources')
}
function discoveryAction(cmd,arg,other,el){
  const t=arg==='menu'?frozen:shown[Number(arg)]
  if(page==='search'&&query.value.trim()&&!['findClear','findRecent','findTab'].includes(cmd))rememberTerm()
  switch(cmd){
    case 'findSettings':go('settings');$('#searchOptions').scrollIntoView();break
    case 'findTab':searchMode=arg;clearSelection();renderMain();main.scrollTop=0;break
    case 'findClear':discovery.history=[];discovery.artists=[];saveDiscovery();renderMain();break
    case 'findRecent':submitTerm(discovery.history[Number(arg)]);break
    case 'findAgain':submitTerm(t.artist+' '+t.title);break
    case 'findRetry':profile=null;renderMain();break
    case 'findGroup':if(other==='artist')rememberArtist(t);openGroup(t,other);break
    case 'findWish':toggleWish(t);break
    case 'findOpen':
      if(t.free&&!t.local)downloadFree(t.free)
      else if(t.apple||t.link)send('openStore',{url:t.apple||t.link})
      else if(t.mb)send('recordingPage',{recording:t.mb})
      else toggleWish(t)
      break
    case 'findMore':sourceMenu(el,t);break
    case 'findOptions':sourceMenu(el,null);break
    case 'findApple':send('openStore',{url:frozen.apple});break
    case 'findDeezer':send('openStore',{url:frozen.link});break
    case 'findBand':case 'findJam':send(cmd==='findBand'?'openStore':'jamendo',{term:frozen?frozen.artist+' '+frozen.title:query.value.trim()});break
    case 'findSource':adjustSource(arg);break
    case 'findCheck':
      if(found.checking){toast('Проверка уже идёт');break}
      found.checking=frozen.mb
      send('musicBrainz',{recording:frozen.mb,token:found.token})
      toast('Проверяем ссылки…')
      break
  }
}
