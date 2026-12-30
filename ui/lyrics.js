'use strict'
const karaoke=$('#karaoke'), linesBox=$('#lines'), mic=$('#lyricsButton')
mic.innerHTML=icon('mic',18)
$('.lyricHead button').innerHTML=icon('close',22)
let lyricToken=0, lyricKey='', verses=[], activeVerse=-1
const lyricCache=new Map()
function parseLyrics(text){
  const verses=[]
  const offset=Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1]||0)
  for(const row of text.split(/\r?\n/)){
    const stamps=[...row.matchAll(/\[(\d+):(\d\d)(?:[.:](\d{1,3}))?\]/g)]
    if(!stamps.length)continue
    const last=stamps.at(-1)
    const words=row.slice(last.index+last[0].length).trim()
    for(const [,m,s,f=''] of stamps){
      verses.push({ms:Math.max(0,(Number(m)*60+Number(s))*1000+Number(f.padEnd(3,'0'))-offset),words})
    }
  }
  return verses.sort((a,b)=>a.ms-b.ms)
}
function closeLyrics(){
  if(karaoke.hidden)return
  karaoke.hidden=true
  document.body.classList.remove('singing')
  mic.setAttribute('aria-pressed','false')
  lyricToken++
  lyricKey=''
  send('lyricsScreen',{open:false})
}
function toggleLyrics(){
  if(!karaoke.hidden)return closeLyrics()
  if(!current)return toast('Сначала выберите трек')
  karaoke.hidden=false
  document.body.classList.add('singing')
  mic.setAttribute('aria-pressed','true')
  send('lyricsScreen',{open:true})
  loadLyrics()
}
function lyricIdentity(){
  return JSON.stringify([current.title,current.artist,current.album,current.seconds])
}
function loadLyrics(force=false){
  if(!current)return closeLyrics()
  lyricKey=lyricIdentity()
  const token=++lyricToken
  activeVerse=-1
  verses=[]
  $('#lyricTitle').textContent=current.title
  $('#lyricArtist').textContent=current.artist
  linesBox.scrollTop=0
  if(!force&&lyricCache.has(lyricKey))return receiveLyrics(token,lyricCache.get(lyricKey))
  linesBox.innerHTML='<div class="lyricStatus">Ищем текст в LRCLIB…</div>'
  send('lyrics',{token,track_name:current.title,artist_name:current.artist,album_name:current.album||'',duration:Math.round(current.seconds)})
}
function receiveLyrics(token,record){
  if(token!==lyricToken||karaoke.hidden)return
  if(!record.error){
    if(lyricCache.size>=40)lyricCache.delete(lyricCache.keys().next().value)
    lyricCache.set(lyricKey,record)
  }
  verses=parseLyrics(record.syncedLyrics||'')
  if(!verses.some(v=>v.words))verses=[]
  if(verses.length){
    linesBox.innerHTML=verses.map(v=>'<button data-a="line:'+v.ms+'">'+esc(v.words||'•••')+'</button>').join('')
    highlightVerse(Number(seek.value),true)
  }else if(record.plainLyrics){
    linesBox.innerHTML='<div class="plainLyrics">'+esc(record.plainLyrics)+'</div>'
  }else{
    const msg=record.instrumental?'Инструментальная композиция':record.error==='network'?'Не удалось подключиться к LRCLIB':'Текст не найден'
    linesBox.innerHTML='<div class="lyricStatus">'+msg+(record.instrumental?'':'<button class="white" data-a="retryLyrics">Повторить поиск</button>')+'</div>'
  }
}
function highlightVerse(seconds,instant=false){
  let lo=0,hi=verses.length
  while(lo<hi){
    const mid=(lo+hi)>>1
    if(verses[mid].ms<=seconds*1000)lo=mid+1
    else hi=mid
  }
  if(activeVerse===lo-1&&!instant)return
  linesBox.children[activeVerse]?.classList.remove('live')
  activeVerse=lo-1
  const line=linesBox.children[activeVerse]
  line?.classList.add('live')
  const top=line?line.offsetTop+(line.offsetHeight-linesBox.clientHeight)/2:0
  linesBox.scrollTo({top,behavior:instant||reducedMotion.matches?'instant':'smooth'})
}
function updateLyrics(seconds){
  if(karaoke.hidden)return
  if(!current||lyricKey!==lyricIdentity())return loadLyrics()
  if(verses.length)highlightVerse(seconds)
}
window.addEventListener('resize',()=>{
  if(!karaoke.hidden&&verses.length)highlightVerse(Number(seek.value),true)
})
