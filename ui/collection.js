'use strict'

const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'})
let trackSort='',descending=false
function genres(track){
  const groups=new Map()
  for(const part of (track.tags?.genre||'').split(';')){
    const name=part.trim()
    const key='genre/'+encodeURIComponent(name.normalize().toLowerCase())
    if(name&&!groups.has(key))groups.set(key,name)
  }
  if(!groups.size)groups.set('genre/','Без жанра')
  return groups
}
const nameKey=s=>s.trim().normalize().toLowerCase()
const artistKey=name=>'artist/'+encodeURIComponent(nameKey(name))
let aliasPairs=[],aliasIndex=new Map(),alternateNames=new Map(),creditCache=new WeakMap()
function loadAliases(pairs){
  aliasPairs=pairs
  creditCache=new WeakMap()
  alternateNames=new Map()
  for(const [from,to] of pairs){
    const key=nameKey(to)
    if(!alternateNames.has(key))alternateNames.set(key,[])
    alternateNames.get(key).push(from)
  }
  aliasIndex=new Map(pairs.map(([from,to])=>[nameKey(from),to]))
}
function canonical(name){return aliasIndex.get(nameKey(name))||name.trim()}
function uniqueNames(names){
  const found=new Map()
  for(const name of names){
    const key=nameKey(name)
    if(key&&!found.has(key))found.set(key,name.trim())
  }
  return [...found.values()]
}
function splitNames(value){return uniqueNames((value||'').split(';'))}
function rawArtists(t){
  const parts=(t.artist||'').replace(/\s*[(\[]\s*((?:feat(?:uring)?|ft)\.?\s+.+?)[)\]]/gi,' $1 ').split(/\s+(?:feat(?:uring)?|ft)\.?\s+/i)
  const main=splitNames(parts.shift())
  return {main,featured:splitNames(parts.join(';'))}
}
function credits(t){
  const albumArtist=t.tags?.albumArtist||t.albumArtist
  const cached=creditCache.get(t)
  if(cached&&cached.artist===t.artist&&cached.albumArtist===albumArtist)return cached.value
  const raw=rawArtists(t)
  const main=uniqueNames(raw.main.map(canonical))
  const names=uniqueNames([...main,...raw.featured.map(canonical)])
  const owners=uniqueNames(splitNames(albumArtist).map(canonical))
  const value={names,main,owners:owners.length?owners:main}
  creditCache.set(t,{artist:t.artist,albumArtist,value})
  return value
}
function groupKey(track,type){
  if(type==='genre')return genres(track).keys().next().value
  const {names,owners}=credits(track)
  if(type==='artist')return artistKey(names[0]||'')
  return 'album/'+owners.map(n=>encodeURIComponent(nameKey(n))).join('+')+'/'+encodeURIComponent(nameKey(track.album||''))
}
function artistLinks(t,names=credits(t).names){
  return names.map(n=>`<button class="artistLink" data-a="go:${artistKey(n)}" title="${esc(n)}">${esc(n)}</button>`).join(' · ')
}
function belongsTo(t,key){
  if(key.startsWith('artist/')){
    const c=credits(t)
    return [...c.names,...c.owners].some(n=>artistKey(n)===key)
  }
  return key.startsWith('genre/')?genres(t).has(key):groupKey(t,'album')===key
}
function mergeNames(pairs,from,to){
  const index=new Map(pairs.map(([a,b])=>[nameKey(a),b]))
  const target=index.get(nameKey(to))||to.trim()
  const source=nameKey(from)
  if(!source||!nameKey(target)||source===nameKey(target))return pairs
  const rest=pairs.filter(([a])=>nameKey(a)!==source)
  return [...rest.map(([a,b])=>[a,nameKey(b)===source?target:b]),[from.trim(),target]]
}
function artistTerms(name){
  const key=nameKey(name)
  return [name,...(alternateNames.get(key)||[])]
}
function sortedTracks(ids){
  if(!trackSort)return ids
  const fields={genre:['genre','artist','album'],artist:['artist','album'],album:['album','artist'],title:['title']}[trackSort]
  return [...ids].sort((a,b)=>{
    if(trackSort==='seconds')return (byID[a].seconds-byID[b].seconds)*(descending?-1:1)
    for(const field of fields){
      const diff=field==='artist'?collator.compare(credits(byID[a]).names.join('; '),credits(byID[b]).names.join('; ')):collator.compare(tagValue(byID[a],field),tagValue(byID[b],field))
      if(diff)return descending?-diff:diff
    }
    return 0
  })
}
function columnButton(key,label,name=label){
  const active=key===trackSort&&!!key
  const direction=active?(descending?'по убыванию':'по возрастанию'):''
  return `<button data-a="column:${key}" class="sortColumn ${active?'sorted':''}" title="${name}" aria-label="${name} ${direction}">${label}${active?icon(descending?'down':'up',12):''}</button>`
}
function chooseTrackSort(key){
  descending=Boolean(key&&key===trackSort&&!descending)
  trackSort=key
  renderMain()
  $('[data-a="column:'+key+'"]')?.focus({preventScroll:true})
}
const editor=$('#metadata'),editForm=editor.querySelector('form')
const editSubmit=editor.querySelector('.green')
const selectedTracks=new Set()
let anchorTrack='',searchSelectionTerm=''
function syncSelection(){
  const bar=$('#selectionBar')
  if(!bar)return
  for(const id of selectedTracks)if(!byID[id])selectedTracks.delete(id)
  const complete=selectedTracks.size>=displayed.length&&displayed.every(id=>selectedTracks.has(id))
  for(const toggle of main.querySelectorAll('.selectRows')){
    toggle.setAttribute('aria-checked',complete?'true':selectedTracks.size?'mixed':'false')
    toggle.title=complete?'Снять выделение':'Выбрать все (⌘A)'
    toggle.setAttribute('aria-label',toggle.title)
  }
  bar.hidden=!selectedTracks.size
  bar.querySelector('strong').textContent=count(selectedTracks.size)
  for(const row of main.querySelectorAll('.rows .row[data-a]')){
    const picked=selectedTracks.has(row.dataset.a.slice(6))
    row.classList.toggle('picked',picked)
    row.querySelector('.pickRow').setAttribute('aria-checked',String(picked))
  }
}
function clearSelection(){
  selectedTracks.clear()
  anchorTrack=''
  syncSelection()
}
function selectAllRows(){
  displayed.forEach(id=>selectedTracks.add(id))
  anchorTrack=displayed[0]
  syncSelection()
}
function pickTrack(id,range,add){
  const first=displayed.indexOf(anchorTrack),last=displayed.indexOf(id)
  if(range&&first>=0){
    if(!add)selectedTracks.clear()
    displayed.slice(Math.min(first,last),Math.max(first,last)+1).forEach(k=>selectedTracks.add(k))
  }else{
    if(selectedTracks.has(id))selectedTracks.delete(id)
    else selectedTracks.add(id)
    anchorTrack=id
  }
}
function handleSelection(e){
  const row=e.target.closest('.rows .row[data-a]')
  if(!row)return false
  if(e.metaKey||e.shiftKey||e.target.closest('.pickRow')){
    pickTrack(row.dataset.a.slice(6),e.shiftKey,e.metaKey)
    syncSelection()
    return true
  }
  if(!e.target.closest('button'))clearSelection()
  return false
}

let editIds=[],newCover='',originalArt=''
const tagLabels={
  title:'Название',artist:'Основные исполнители',featured:'При участии',album:'Альбом',albumArtist:'Исполнитель альбома',
  genre:'Жанры',date:'Дата выпуска',track:'Номер трека',tracks:'Всего треков',disc:'Номер диска',discs:'Всего дисков',
  producer:'Продюсеры',remixer:'Авторы ремикса',composer:'Композиторы',lyricist:'Автор текста',conductor:'Дирижёр',label:'Лейбл',bpm:'Темп (BPM)',isrc:'ISRC',
  copyright:'Авторские права',comment:'Комментарий'
}
const fields=Object.keys(tagLabels)
const requiredTags=['title','artist','album']
function tagValue(track,key){
  if(key==='artist'||key==='featured')return rawArtists(track)[key==='artist'?'main':'featured'].join('; ')
  return track[key]??track.tags?.[key]??''
}
function commonValue(items,key){
  const first=tagValue(items[0],key)
  return items.every(t=>tagValue(t,key)===first)?first:''
}
function tagTab(name){
  if(['producer','remixer','composer','lyricist','conductor','label','copyright'].includes(name))return 'credits'
  if(['track','tracks','disc','discs','bpm','comment','isrc'].includes(name))return 'extra'
  return 'main'
}
function selectTagTab(tab){
  for(const button of editor.querySelectorAll('[data-tag]')){
    const selected=button.dataset.tag===tab
    button.classList.toggle('selected',selected)
    button.setAttribute('aria-pressed',String(selected))
  }
  for(const row of editor.querySelectorAll('[data-tag-row]'))row.hidden=row.dataset.tagRow!==tab
  $('#tagGrid').hidden=tab==='file'
  $('#fileInfo').hidden=tab!=='file'
}
$('#tagTabs').onclick=e=>{
  const button=e.target.closest('[data-tag]')
  if(button)selectTagTab(button.dataset.tag)
}
function renderTagTable(items){
  $('#tagGrid').innerHTML=fields.map(name=>{
    const digits=['track','tracks','disc','discs','bpm'].includes(name)
    const control=name==='comment'?'<textarea name="comment" rows="3"></textarea>':
      `<input name="${name}" ${digits?'type="number" min="1" step="1"':''}>`
    return `<label data-tag-row="${tagTab(name)}" class="field-${name}"><span>${tagLabels[name]}</span>${control}</label>`
  }).join('')
  for(const name of fields){
    const input=editForm.elements.namedItem(name)
    const first=tagValue(items[0],name)
    const mixed=items.some(t=>tagValue(t,name)!==first)
    input.value=mixed?'':first
    input.dataset.initial=input.value
    input.placeholder=mixed?'Разные значения · Не менять':name==='genre'?'Через точку с запятой':name==='date'?'ГГГГ или ГГГГ-ММ-ДД':'—'
    input.required=requiredTags.includes(name)&&!mixed
    input.oninvalid=()=>selectTagTab(tagTab(editForm.querySelector(':invalid')?.name||name))
    input.oninput=()=>input.parentElement.classList.toggle('changed',input.value.trim()!==input.dataset.initial)
  }
  setupCreditFields()
  selectTagTab('main')
  $('#fileInfo div').innerHTML=items.map(t=>{
    const tags=t.tags||{}
    const info=[time(t.seconds),tags.rate&&tags.rate+' Гц',tags.depth&&tags.depth+' бит',tags.bitrate&&tags.bitrate+' кбит/с',tags.channels&&'Каналов — '+tags.channels]
    return '<p>'+esc(t.path)+'<small>'+esc(info.filter(Boolean).join(' · '))+'</small></p>'
  }).join('')
}
function metadataChanges(form){
  const changes={},tags={}
  for(const name of fields){
    const input=form.elements.namedItem(name)
    const value=input.value.trim()
    if(value===input.dataset.initial)continue
    if(requiredTags.includes(name))changes[name]=value
    else tags[name]=value
  }
  if('featured' in tags||'artist' in changes){
    changes.artists={}
    for(const id of editIds){
      const t=byID[id]
      const main=changes.artist??tagValue(t,'artist')
      const guest=tags.featured??tagValue(t,'featured')
      changes.artists[id]=main+(guest?' feat. '+guest:'')
    }
    delete changes.artist
    delete tags.featured
  }
  if(Object.keys(tags).length)changes.tags=tags
  return changes
}
function previewCover(){
  $('#coverPreview').innerHTML=newCover?'<img alt="" src="data:image/jpeg;base64,'+newCover+'">':cover(originalArt)
  $('#undoCover').hidden=!newCover
  observeArt()
}
let editPlaylist=null
function editPlaylistCover(key){
  editPlaylist=Number(key.slice(1))
  editForm.reset()
  editor.classList.add('playlistCoverMode')
  $('#tagGrid').replaceChildren();$('#fileInfo div').replaceChildren()
  $('#editorTitle').textContent='Обложка плейлиста'
  $('#editScope').textContent=lists[key].name
  $('#autoCover').hidden=!st.lists[editPlaylist].art
  originalArt=lists[key].art
  newCover=''
  editor.querySelector('[role=alert]').textContent=''
  editor.showModal()
  previewCover()
}
$('#autoCover').onclick=()=>{
  if(!editSubmit.disabled)submitEdit('playlistCover',{n:editPlaylist,reset:true})
}
function editMetadata(ids,group){
  editIds=[...new Set(ids)].filter(id=>byID[id])
  if(!editIds.length)return
  editPlaylist=null
  editor.classList.remove('playlistCoverMode')
  $('#autoCover').hidden=true
  const items=editIds.map(id=>byID[id])
  editForm.reset()
  $('#editorTitle').textContent=group?.type==='genre'?'Треки жанра':group?.type==='artist'?'Треки исполнителя':group?'Изменить альбом':'Изменить метаданные'
  $('#editScope').textContent=(group?group.name+' · ':'')+count(items.length)+(items.length>1?' · Обновятся только изменённые поля':'')
  renderTagTable(items)
  originalArt=group?.art||commonValue(items,'art')
  newCover=''
  editor.querySelector('[role=alert]').textContent=''
  editor.showModal()
  previewCover()
  const first=editForm.elements.namedItem(group?.type||'title')
  const focus=first.creditInput||first
  focus.focus({preventScroll:true});focus.select();$('#tagGrid').scrollTop=0;editor.scrollTop=0
}
$('#coverFile').onchange=async e=>{
  const file=e.target.files[0]
  if(!file)return
  e.target.value=''
  const img=new Image()
  const url=URL.createObjectURL(file)
  editSubmit.disabled=true
  editor.querySelector('[role=alert]').textContent=''
  try{
    img.src=url
    await img.decode()
    const canvas=document.createElement('canvas')
    const ratio=Math.min(1,1200/Math.max(img.width,img.height))
    canvas.width=Math.max(1,Math.round(img.width*ratio))
    canvas.height=Math.max(1,Math.round(img.height*ratio))
    canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height)
    newCover=canvas.toDataURL('image/jpeg',.92).split(',')[1]
    previewCover()
  }catch{editor.querySelector('[role=alert]').textContent='Не удалось открыть изображение'}
  finally{URL.revokeObjectURL(url);editSubmit.disabled=false}
}
$('#undoCover').onclick=()=>{newCover='';previewCover()}
editForm.onsubmit=e=>{
  e.preventDefault()
  if(editPlaylist!==null){
    if(!newCover){editor.querySelector('[role=alert]').textContent='Выберите обложку';return}
    return submitEdit('playlistCover',{n:editPlaylist,cover:newCover})
  }
  if(!finishCreditFields())return
  const changes=metadataChanges(editForm)
  if(newCover)changes.cover=newCover
  if(!Object.keys(changes).length){editor.querySelector('[role=alert]').textContent='Измените поле или выберите обложку';return}
  const write=editForm.elements.namedItem('write').checked
  submitEdit('metadata',{ids:editIds,...changes,write})
}
function submitEdit(cmd,payload){
  for(const control of editForm.elements)control.disabled=true
  editSubmit.textContent='Сохранение…'
  editor.querySelector('[role=alert]').textContent=''
  send(cmd,payload)
}
editor.oncancel=e=>{if(editSubmit.disabled)e.preventDefault()}
function finishMetadata(data){
  for(const control of editForm.elements)control.disabled=false
  editSubmit.textContent='Сохранить'
  if(data.editError){
    editor.querySelector('[role=alert]').textContent=data.editError
    if(data.failed){editIds=data.failed;$('#editScope').textContent='Осталось · '+count(editIds.length)}
  }else{editor.close();clearSelection()}
}
$('#cancelEdit').innerHTML=icon('close',20)
$('#cancelEdit').onclick=()=>editor.close()
