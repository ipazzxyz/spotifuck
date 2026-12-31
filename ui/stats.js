'use strict'
const periods={7:'Неделя',30:'Месяц',365:'Год',0:'Всё время'}
let listening=null,period=7,periodOffset=0,story=0,statsError=false
function dayKey(date){
  return date.getFullYear()*10000+(date.getMonth()+1)*100+date.getDate()
}
function dateFromKey(key){
  return new Date(Math.floor(key/10000),Math.floor(key/100)%100-1,key%100,12)
}
function shiftDay(day,delta){
  const d=dateFromKey(day)
  d.setDate(d.getDate()+delta)
  return dayKey(d)
}
function dateLabel(day){
  return dateFromKey(day).toLocaleDateString('ru',{day:'numeric',month:'short',year:'numeric'})
}
function heardTime(ms){
  const minutes=Math.floor(ms/60000)
  if(!minutes)return Math.floor(ms/1000)+' сек'
  return (minutes>=60?Math.floor(minutes/60)+' ч ':'')+minutes%60+' мин'
}
function summarize(history,library,today,span,offset){
  const days=Object.keys(history.days).map(Number).sort((a,b)=>a-b)
  const end=shiftDay(today,-span*offset)
  const first=days[0]||today
  const from=span?shiftDay(end,1-span):Math.min(first,end)
  const groups={tracks:new Map(),artists:new Map(),albums:new Map(),genres:new Map()}
  const bins=new Map()
  const monthly=!span||span>31
  const bin=d=>monthly?Math.floor(d/100)*100+1:d
  for(let day=bin(from);day<=end;){
    bins.set(day,0)
    const d=dateFromKey(day)
    if(monthly)d.setMonth(d.getMonth()+1)
    else d.setDate(d.getDate()+1)
    day=dayKey(d)
  }
  let ms=0,plays=0,active=0,best=0,peak
  function add(map,key,name,id,total){
    if(!map.has(key))map.set(key,{key,name,id,ms:0,plays:0})
    const item=map.get(key)
    item.ms+=total.ms
    item.plays+=total.plays
    if(!library[item.id]&&library[id])item.id=id
  }
  for(const day of days){
    if(day<from||day>end)continue
    let daily=0
    for(const [id,total] of Object.entries(history.days[day])){
      const t=library[id]||history.songs[id]
      if(!t)continue
      daily+=total.ms
      plays+=total.plays
      add(groups.tracks,id,t.title,id,total)
      for(const name of credits(t).names)add(groups.artists,artistKey(name),name,id,total)
      add(groups.albums,groupKey(t,'album'),t.album,id,total)
      for(const [key,name] of genres(t.tags?t:{tags:{genre:t.genre}})){
        if(key!=='genre/')add(groups.genres,key,name,id,total)
      }
    }
    if(daily)active++
    if(daily>best){best=daily;peak=day}
    ms+=daily
    bins.set(bin(day),bins.get(bin(day))+daily)
  }
  const ranks={}
  for(const [type,items] of Object.entries(groups)){
    ranks[type]=[...items.values()].sort((a,b)=>b.ms-a.ms||b.plays-a.plays)
  }
  return {ms,plays,active,peak,best,from,end,first,bins,monthly,...ranks}
}
let lastStatsUpdate=0
function refreshListening(playback){
  if(playback||performance.now()-lastStatsUpdate>=30000){
    lastStatsUpdate=performance.now()
    send('stats')
  }
}
function receiveStats(data){
  lastStatsUpdate=performance.now()
  listening=data.stats
  statsError=data.statsError
  if(page==='stats')renderMain()
}
function statsAction(action,value){
  if(action==='play'){start(displayed,displayed[0],'Мой топ');return}
  if(action==='refresh'){send('stats');return}
  if(action==='period'){period=Number(value);periodOffset=0}
  if(action==='move')periodOffset=Math.max(0,periodOffset+Number(value))
  story=action==='story'?Number(value):0
  renderMain()
  if(action!=='story')main.scrollTop=0
}
function recap(r){
  const slides=[['Время с музыкой',heardTime(r.ms),'Дней с музыкой · '+r.active,r.tracks[0]]]
  for(const [type,label] of [['artists','Исполнитель № 1'],['tracks','Трек № 1'],['albums','Альбом № 1'],['genres','Жанр № 1']]){
    const item=r[type][0]
    if(!item)continue
    const artist=credits(byID[item.id]||listening.songs[item.id]).names.join(' · ')
    slides.push([label,item.name,(['tracks','albums'].includes(type)?artist+' · ':'')+heardTime(item.ms),item])
  }
  slides.push(['Самый музыкальный день',dateLabel(r.peak),heardTime(r.best),null])
  story=Math.min(story,slides.length-1)
  const [label,name,caption,item]=slides[story]
  const art=byID[item?.id]?.art
  return `<section class="recap tone${story%3}">
    <div class="storySteps">${slides.map(([label],i)=>`<button title="${label}" aria-label="${label}" data-a="stats:story:${i}" class="${i===story?'active':''}"></button>`).join('')}</div>
    <div class="recapBody"><div><strong>${label}</strong><h2>${esc(name)}</h2><p>${esc(caption)}</p></div>
    ${art?cover(art):'<div class="record"></div>'}</div>
    <div class="recapFoot">${displayed.length?'<button class="playTop" data-a="stats:play">'+icon('play',15)+'Слушать топ</button>':''}
    ${btn('stats:story:'+((story+slides.length-1)%slides.length),'back','Предыдущая карточка')}
    ${btn('stats:story:'+((story+1)%slides.length),'forward','Следующая карточка')}</div></section>`
}
function statsChart(r){
  const max=Math.max(...r.bins.values(),1)
  const format=d=>dateFromKey(d).toLocaleDateString('ru',r.monthly?{month:'short',year:'2-digit'}:{day:'numeric',month:'short'})
  const bars=[...r.bins].map(([d,ms])=>`<i title="${format(d)} · ${heardTime(ms)}" style="height:${ms?Math.max(4,100*ms/max):2}%"></i>`).join('')
  return `<h2>По ${r.monthly?'месяцам':'дням'}</h2><div class="listenChart">${bars}</div><div class="listenAxis"><span>${format(r.from)}</span><span>${format(r.end)}</span></div>`
}
function statsRanking(items,title,songs=false){
  if(!items.length)return ''
  return '<section><h2>'+title+'</h2>'+items.slice(0,5).map(({name,id,key,ms},i)=>{
    const t=byID[id]
    const action=songs?t&&'start:'+id:lists[key]&&'go:'+key
    return `<button class="rankItem" ${action?'data-a="'+esc(action)+'"':'disabled'}><span>${i+1}</span>${cover(t?.art)}<span><b>${esc(name)}</b>${songs?'<small>'+esc(credits(t||listening.songs[id]).names.join(' · '))+'</small>':''}</span><time>${heardTime(ms)}</time></button>`
  }).join('')+'</section>'
}
function statsContent(){
  if(!listening)return '<h2>Загружаем статистику…</h2>'
  const r=summarize(listening,byID,dayKey(new Date()),period,periodOffset)
  displayed=r.tracks.filter(item=>byID[item.id]).slice(0,50).map(item=>item.id)
  const nav=`<div class="statsTitle"><h1>Мои итоги</h1>${btn('stats:refresh','reset','Обновить статистику')}</div>
  <div class="statsTabs">${[7,30,365,0].map(n=>chip('stats:period:'+n,periods[n],period===n)).join('')}</div>
  <div class="statsDates"><button title="Предыдущий период" data-a="stats:move:1" ${!period||r.first>=r.from?'disabled':''}>${icon('back',15)}</button>
  ${dateLabel(r.from)} — ${dateLabel(r.end)}
  <button title="Следующий период" data-a="stats:move:-1" ${!periodOffset?'disabled':''}>${icon('forward',15)}</button></div>`
  return '<div class="listening">'+nav+(statsError?'<p role="alert">Не удалось прочитать или сохранить статистику на этом Mac.</p>':'')+
    (r.ms?recap(r)+`<div class="listenNumbers">${[[r.plays,'Прослушивания'],[r.tracks.length,'Треки'],[r.artists.length,'Исполнители']].map(([n,label])=>'<div><strong>'+n+'</strong>'+label+'</div>').join('')}</div>`+
      statsChart(r)+'<div class="rankGrid">'+statsRanking(r.tracks,'Топ треков',true)+statsRanking(r.artists,'Исполнители')+statsRanking(r.albums,'Альбомы')+statsRanking(r.genres,'Жанры')+'</div>':
      empty('За этот период пока нет прослушиваний','go:local','Выбрать музыку'))+
    '<p class="statsNote">Топы по времени прослушивания. Один запуск засчитывается после 30 секунд или половины трека, если он короче минуты. История хранится на этом Mac.</p></div>'
}
