'use strict'

const collator=new Intl.Collator('ru',{numeric:true,sensitivity:'base'})
let trackSort=''
function groupKey(track,type){
  const key=s=>encodeURIComponent(s.trim().normalize().toLowerCase())
  const artist=key(track.artist)
  return type==='artist'?'artist/'+artist:'album/'+artist+'/'+key(track.album)
}
function sortedTracks(ids){
  if(!trackSort)return ids
  const fields={artist:['artist','album'],album:['album','artist'],title:['title']}[trackSort]
  return [...ids].sort((a,b)=>{
    for(const field of fields){
      const diff=collator.compare(byID[a][field],byID[b][field])
      if(diff)return diff
    }
    return 0
  })
}
const sortLabels={'':'Исходный порядок',artist:'По исполнителю',album:'По альбому',title:'По названию'}
function trackOrder(){
  return `<div class="trackOrder"><h2>Треки</h2>
    <button data-a="selectAllRows">Выбрать все</button>
    <button data-a="sortTracks" id="trackSort" aria-haspopup="menu" aria-controls="menu" title="Сортировка треков">${sortLabels[trackSort]}${icon('list',17)}</button>
  </div><div id="selectionBar" hidden><button data-a="editSelected"></button><button data-a="clearSelection">Снять выделение</button></div>`
}
function openTrackSort(anchor){
  const options=Object.entries(sortLabels).map(([key,label])=>['order:'+key,'',label,key===trackSort])
  popup(anchor,['Сортировка',...options],'sort')
  menu.querySelector('[aria-checked=true]').focus({preventScroll:true})
}
function chooseTrackSort(key){
  if(key!==trackSort){
    trackSort=key
    renderMain()
  }
  $('#trackSort')?.focus({preventScroll:true})
}

const editor=$('#metadata'),editForm=editor.querySelector('form')
const editSubmit=editor.querySelector('.green')
const selectedTracks=new Set()
let anchorTrack='',searchSelectionTerm=''
function syncSelection(){
  const bar=$('#selectionBar')
  if(!bar)return
  for(const id of selectedTracks)if(!byID[id])selectedTracks.delete(id)
  bar.hidden=!selectedTracks.size
  bar.querySelector('button').textContent='Изменить · '+count(selectedTracks.size)
  for(const row of main.querySelectorAll('.rows .row[data-a]')){
    row.classList.toggle('picked',selectedTracks.has(row.dataset.a.slice(6)))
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
  if(e.metaKey||e.shiftKey){
    pickTrack(row.dataset.a.slice(6),e.shiftKey,e.metaKey)
    syncSelection()
    return true
  }
  if(!e.target.closest('button'))clearSelection()
  return false
}

let editIds=[],newCover='',originalArt=''
const fields=['title','artist','album']
function commonValue(items,key){
  return items.every(t=>t[key]===items[0][key])?items[0][key]:''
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
  for(const name of fields)editForm.elements.namedItem(name).required=false
  $('#editorTitle').textContent='Обложка плейлиста'
  $('#editScope').textContent=lists[key].name
  $('#autoCover').hidden=!st.lists[editPlaylist].art
  originalArt=lists[key].art
  newCover=''
  editor.querySelector('p').textContent=''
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
  $('#editorTitle').textContent=group?.type==='artist'?'Треки исполнителя':group?'Изменить альбом':'Изменить метаданные'
  $('#editScope').textContent=(group?group.name+' · ':'')+count(items.length)+(items.length>1?' · Пустые поля останутся без изменений':'')
  for(const name of fields){
    const input=editForm.elements.namedItem(name)
    input.value=commonValue(items,name)
    input.dataset.initial=input.value
    input.placeholder='Разные значения · Не менять'
    input.required=items.length===1
  }
  originalArt=group?.art||commonValue(items,'art')
  newCover=''
  editor.querySelector('p').textContent=''
  editor.showModal()
  previewCover()
  editForm.elements.namedItem(group?.type||'title').select()
}
$('#coverFile').onchange=async e=>{
  const file=e.target.files[0]
  if(!file)return
  e.target.value=''
  const img=new Image()
  const url=URL.createObjectURL(file)
  editSubmit.disabled=true
  editor.querySelector('p').textContent=''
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
  }catch{editor.querySelector('p').textContent='Не удалось открыть изображение'}
  finally{URL.revokeObjectURL(url);editSubmit.disabled=false}
}
$('#undoCover').onclick=()=>{newCover='';previewCover()}
editForm.onsubmit=e=>{
  e.preventDefault()
  if(editPlaylist!==null){
    if(!newCover){editor.querySelector('p').textContent='Выберите обложку';return}
    return submitEdit('playlistCover',{n:editPlaylist,cover:newCover})
  }
  const changes={}
  for(const name of fields){
    const input=editForm.elements.namedItem(name)
    const value=input.value.trim()
    if(value&&value!==input.dataset.initial)changes[name]=value
  }
  if(newCover)changes.cover=newCover
  if(!Object.keys(changes).length){editor.querySelector('p').textContent='Измените поле или выберите обложку';return}
  const write=editForm.elements.namedItem('write').checked
  submitEdit('metadata',{ids:editIds,...changes,write})
}
function submitEdit(cmd,payload){
  for(const control of editForm.elements)control.disabled=true
  editSubmit.textContent='Сохранение…'
  editor.querySelector('p').textContent=''
  send(cmd,payload)
}
editor.oncancel=e=>{if(editSubmit.disabled)e.preventDefault()}
function finishMetadata(data){
  for(const control of editForm.elements)control.disabled=false
  editSubmit.textContent='Сохранить'
  if(data.editError){
    editor.querySelector('p').textContent=data.editError
    if(data.failed){editIds=data.failed;$('#editScope').textContent='Осталось · '+count(editIds.length)}
  }else{editor.close();clearSelection()}
}
$('#cancelEdit').onclick=()=>editor.close()
