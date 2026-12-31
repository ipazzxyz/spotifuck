'use strict'

function openSection(key){
  if(!st||dialog.open||keyboardHelp.open||$('#metadata').open)return
  menu.hidden=true
  go(key)
  main.querySelector('h1')?.focus({preventScroll:true})
}

function preferenceRow(label,control,hint=''){
  return `<div class="prefRow"><div>${label}${hint?'<small>'+hint+'</small>':''}</div>${control}</div>`
}
function switchRow(key,hint=''){
  const name=blockNames[key]
  const command='visibility:'+key
  return preferenceRow(name,`<button role="switch" aria-label="${name}" data-a="${command}" data-option="${key}"><i class="switch"></i></button>`,hint)
}
const modes={
  left:[['full','Список'],['mini','Только обложки'],['hidden','Скрыта']],
  right:[['now','Сейчас играет'],['queue','Очередь'],['','Скрыта']],
  theme:[['classic','Классика'],['ocean','Океан'],['plum','Слива'],['amber','Янтарь']]
}
function modeButton(key,label){
  return `<button class="modeButton" aria-label="${label}" aria-haspopup="menu" data-mode="${key}" data-a="mode:${key}"><span></span>${icon('forward',14)}</button>`
}
function syncMode(key,value){
  const button=main.querySelector('[data-mode='+key+']')
  button.value=value
  button.querySelector('span').textContent=modes[key].find(([v])=>v===value)?.[1]||modes[key][0][1]
}
function modeMenu(key,button){
  const choices=key==='eq'?[...Object.keys(eqPresets),'Свой'].map(name=>[name,name]):modes[key]
  popup(button,choices.map(([value,name])=>['pick:'+key+':'+value,'',name,value===button.value]),'sort')
  menu.querySelector('[aria-checked=true]')?.focus({preventScroll:true})
}
function pickMode(key,value){
  if(key==='eq')changeEqualizer('preset',value)
  else if(key==='theme'){prefs.theme=value;commitView()}
  else setPanelMode(key,value)
  main.querySelector('[data-mode='+key+']')?.focus({preventScroll:true})
}
function panelRows(edge,label){
  return preferenceRow(label,modeButton(edge,label))+
    `<div class="prefWidth" data-width="${edge}">
       <input type="range" min="${limits[edge]}" max="${limits.max}" aria-label="${label} — ширина">
       <output></output>${btn('resetWidth:'+edge,'reset','Автоматическая ширина',16)}
     </div>`
}
function settingsContent(){
  return `<div id="equalizer"></div>
    <h2>Плавный переход</h2>
    <p class="prefNote">Пока один трек затихает, следующий плавно набирает громкость. Выберите 0 секунд, чтобы отключить переход.</p>
    <div class="prefWidth crossfade">
      <input id="crossfade" aria-label="Длительность плавного перехода" type="range" min="0" max="12" step="1">
      <output for="crossfade"></output>
    </div>
    <h2>Интерфейс</h2>
    ${preferenceRow('Цветовая схема',modeButton('theme','Цветовая схема'))}
    ${preferenceRow('Трек в строке меню','<button role="switch" aria-label="Трек в строке меню" data-a="tray"><i class="switch"></i></button>','Дополнительное меню с названием трека. Системное управление macOS работает всегда.')}
    ${preferenceRow('Режим Vim','<button role="switch" aria-label="Режим Vim" data-a="vim"><i class="switch"></i></button>','F — подсказки для нажатия, J и K — прокрутка, Shift H и Shift L — назад и вперёд. Все команды в справке ⌘ /')}
    <h2>Панели</h2>
    ${preferenceRow('Плавные переходы','<button role="switch" aria-label="Анимация панелей и страниц" data-a="motion"><i class="switch"></i></button>','Для панелей и страниц. Учитывает настройку macOS «Уменьшение движения».')}
    ${panelRows('left','Медиатека')}
    ${panelRows('right','Правая панель')}
    <p class="prefNote">Ширина панелей подстраивается под размер окна. Двойной щелчок по границе возвращает автоматическую ширину.</p>
    <h2>Списки</h2>
    ${switchRow('compact')}${switchRow('filters')}${switchRow('album')}
    <h2>Главная</h2>
    <p class="prefNote">Разделы на вкладке «Всё»</p>
    ${['shortcuts','songs','mixes','recent'].map(k=>switchRow(k)).join('')}
    <h2>Сейчас играет</h2>
    ${['cover','next','about'].map(k=>switchRow(k)).join('')}
    <div class="prefReset"><button data-a="resetView">${icon('reset',16)}Восстановить стандартный вид</button></div>
    <h2 id="searchOptions">Поиск</h2>
    ${preferenceRow('Онлайн-поиск','<button role="switch" aria-label="Онлайн-поиск" data-a="findSource:offline"><i class="switch"></i></button>','После паузы при вводе запрос отправляется в выбранные каталоги. Для страницы исполнителя используется его имя.')}
    ${Object.entries(typeof sources==='undefined'?{}:sources).map(([key,label])=>preferenceRow(label,`<button role="switch" aria-label="${label}" data-source="${key}" data-a="findSource:${key}"><i class="switch"></i></button>`,{songs:'Фотографии, дискография и популярные треки',mb:'Сведения о записях и ссылки',apple:'Магазин и цены',free:'Записи CC0 с Wikimedia Commons'}[key])).join('')}
    <h2>Загрузки</h2>
    ${preferenceRow('Папка для скачанных записей','<button class="prefAction" data-a="downloadFolder">Выбрать папку</button>','<span id="downloadPath"></span>')}
    <p class="prefNote">Кнопка «Скачать» доступна после проверки лицензии на Wikimedia Commons. Записи CC0 сохраняются в исходном формате и сразу попадают в медиатеку.</p>
    <h2>Исполнители</h2>
    ${preferenceRow('Псевдонимы','<button class="prefAction" data-a="aliases">Объединить исполнителей</button>','Общие страницы, поиск и статистика для разных вариантов имени.')}
    <h2>Музыка на этом Mac</h2>
    <p class="prefNote">При запуске Spotifuck ищет новые треки в этих папках и подпапках. Если убрать папку из списка, файлы и добавленные треки останутся на месте.</p>
    <div id="musicFolders"></div>
    <div class="prefButtons">
      <button class="prefAction" data-a="chooseFolders">${icon('plus',16)}Добавить папку</button>
      <button class="prefAction" data-a="rescan"></button>
    </div>
    ${preferenceRow('Локальные файлы','<button class="prefAction" data-a="choose">Добавить музыку</button>','<span id="collectionSize"></span>')}
    <button class="prefLink" data-a="go:help">Справка Spotifuck ${icon('forward',14)}</button>`
}
function folderRows(folders,scanning){
  return folders.map((path,n)=>`<div class="prefRow musicFolder">
    ${icon('folder',21)}<div><strong>${esc(path.split('/').pop()||path)}</strong><small>${esc(path)}</small></div>
    <button data-a="removeFolder:${n}" title="Убрать из сканирования" aria-label="Убрать ${esc(path)} из сканирования" ${scanning?'disabled':''}>${icon('minus',18)}</button>
  </div>`).join('')||'<small>Папки для сканирования пока не выбраны</small>'
}
function showCrossfade(input,seconds){
  input.value=seconds
  const label=seconds?seconds+' с':'Выкл.'
  input.setAttribute('aria-valuetext',label)
  input.nextElementSibling.textContent=label
  paint(input)
}
function syncPreferences(){
  if(page!=='settings'||!main.querySelector('.settingsPage'))return
  const fade=main.querySelector('#crossfade')
  if(document.activeElement!==fade)showCrossfade(fade,st.crossfade)
  for(const toggle of main.querySelectorAll('[data-option]')){
    const key=toggle.dataset.option
    toggle.setAttribute('aria-checked',String(checked(key)))
  }
  if(typeof discovery!=='undefined'){
    main.querySelector('[data-a="findSource:offline"]').setAttribute('aria-checked',String(!discovery.offline))
    for(const button of main.querySelectorAll('[data-source]')){
      button.disabled=discovery.offline
      button.setAttribute('aria-checked',String(enabled(button.dataset.source)))
    }
  }
  syncMode('left',sizes.noLibrary?'hidden':sizes.mini?'mini':'full')
  syncMode('right',panel)
  syncMode('theme',prefs.theme||'classic')
  main.querySelector('[data-a=motion]').setAttribute('aria-checked',String(!prefs.no_motion))
  main.querySelector('[data-a=tray]').setAttribute('aria-checked',String(prefs.tray))
  main.querySelector('[data-a=vim]').setAttribute('aria-checked',String(prefs.vim))
  for(const edge of ['left','right']){
    const row=main.querySelector('[data-width='+edge+']')
    row.hidden=!sizes[edge]||(edge==='left'&&sizes.mini)
    if(row.hidden)continue
    const input=row.querySelector('input')
    const max=edge==='left'?sizes.maxLeft:sizes.maxRight
    input.max=max
    input.value=sizes[edge]
    input.disabled=max<=limits[edge]
    const fraction=(sizes[edge]-limits[edge])/Math.max(1,max-limits[edge])
    input.style.setProperty('--pos',100*fraction+'%')
    row.querySelector('output').textContent=sizes[edge]+' px'
    row.querySelector('button').disabled=prefs[edge]==null
  }
}

function setPanelMode(edge,mode){
  if(edge==='right'){
    if(panel!==mode)togglePanel(mode||'hide')
    return
  }
  prefs.hidden=prefs.hidden.filter(k=>k!=='library')
  if(mode==='hidden')prefs.hidden.push('library')
  prefs.collapsed=mode==='mini'
  if(mode==='full'&&fitPanels(innerWidth,prefs,!!panel).autoMini)panel=''
  commitView()
}
main.addEventListener('change',e=>{
  if(e.target.id==='crossfade'){
    st.crossfade=Number(e.target.value)
    send('crossfade',{value:st.crossfade})
    return
  }
  if(e.target.matches('.prefWidth input'))saveView()
})
main.addEventListener('input',e=>{
  if(e.target.id==='crossfade')return showCrossfade(e.target,Number(e.target.value))
  if(e.target.matches('.prefWidth input'))resize(e.target.parentElement.dataset.width,Number(e.target.value))
})

function helpContent(){
  const repo='https://github.com/ipazzxyz/spotifuck'
  const link=(path,label)=>`<a href="${repo}${path}">${label}${icon('external',16)}</a>`
  return `<div class="aboutApp">
      <img width="84" height="84" alt="" src="data:image/png;base64,${appInfo.icon}">
      <div><h2>Spotifuck</h2><small>Версия ${esc(appInfo.version)} · macOS</small></div>
    </div>
    <p>Spotifuck собирает музыку из папок на вашем Mac в одну медиатеку. Здесь можно искать альбомы, создавать плейлисты и слушать треки без интернета, подписки и аккаунта.</p>
    <p>Перетащите треки на плейлист или в очередь. Чтобы поменять порядок в плейлисте, выберите «Исходный порядок».</p>
    <p>Микрофон открывает текст песни. Нажмите на подсвечиваемую строку для перемотки. В этом режиме LRCLIB получает название трека, исполнителя, альбом и длительность. Аудиофайлы остаются на Mac.</p>
    <div class="prefButtons">
      <button class="green" data-a="choose">Добавить музыку</button>
      <button class="prefAction" data-a="shortcuts">${icon('keyboard',18)}Сочетания клавиш</button>
    </div>
    <h2>Частые вопросы</h2>
    <details><summary>Как поменять обложку или исправить теги?</summary>
      <p>Откройте альбом или исполнителя и нажмите на обложку. Для отдельных треков удерживайте ⌘ при выборе или используйте Shift для диапазона. Затем нажмите «Изменить».</p>
      <p>Меняются только заполненные вами поля. У исполнителя новая обложка заменит обложки всех его треков. Запись в сами файлы включается отдельно.</p></details>
    <details><summary>Как настроить эквалайзер?</summary>
      <p>Откройте настройки и выберите пресет или потяните точки графика. Слева находятся низкие частоты, справа — высокие. Регулировка включает обработку сразу. Выключатель позволяет сравнить звучание с оригиналом.</p>
      <p>Последняя ручная настройка доступна в списке пресетов как «Свой». Сброс выравнивает все полосы и сохраняет вашу кривую в этом списке.</p>
      <button class="prefLink" data-a="go:settings">Открыть настройки ${icon('forward',14)}</button></details>
    <details><summary>Как добавить свою коллекцию?</summary>
      <p>Перетащите папку из Finder в окно плеера. Spotifuck прочитает и вложенные папки. Повторный импорт пропустит уже знакомые пути. Для регулярной проверки добавьте папки в настройках в разделе «Музыка на этом Mac».</p>
      <p>Поддерживаются MP3, FLAC, WAV, M4A (AAC и ALAC), Ogg Vorbis и AIFF без DRM.</p></details>
    <details><summary>Можно ли подключить Spotify?</summary>
      <p>Spotifuck — независимый плеер для локальных файлов. Подключить аккаунт Spotify или импортировать музыку из его каталога нельзя.</p></details>
    <details><summary>Где хранятся музыка и плейлисты?</summary>
      <p>Музыка остаётся в исходных папках. Если файл переместился, уберите старую запись из медиатеки и добавьте его заново.</p>
      <p>Плейлисты, избранное, настройки и миниатюры обложек хранятся в <code>~/Library/Application Support/Spotifuck/</code></p></details>
    <details><summary>Как вернуть скрытую панель?</summary>
      <p>В настройках выберите режим медиатеки или правой панели. Кнопка «Восстановить стандартный вид» сбросит оформление, сохранив вашу музыку и плейлисты.</p>
      <button class="prefLink" data-a="go:settings">Открыть настройки ${icon('forward',14)}</button></details>
    <h2>Проект на GitHub</h2>
    <p class="prefNote">Ссылки открываются в браузере. Для просмотра нужен доступ к репозиторию.</p>
    <div class="projectLinks">${link('','ipazzxyz/spotifuck')}${link('/releases','Версии и обновления')}${link('/issues','Сообщить об ошибке или предложить идею')}</div>`
}

function renderPreferencesPage(){
  const settings=page==='settings'
  main.style.setProperty('--color',settings?'#202020':'#15362b')
  // Keep the focused control and expanded answers during player updates.
  if(!main.querySelector('.'+page+'Page')){
    main.innerHTML=`<div class="preferences ${page}Page">
      <div class="prefHead"><h1 tabindex="-1">${settings?'Настройки':'Справка'}</h1>
      <button class="prefAction" data-a="go:${settings?'help':'settings'}">${icon(settings?'help':'settings',16)}${settings?'Справка':'Настройки'}</button></div>
      ${settings?settingsContent():helpContent()}
    </div>`
    if(settings)mountEqualizer()
  }
  if(settings){
    syncPreferences()
    $('#downloadPath').textContent=typeof downloadPath==='string'?downloadPath:'~/Music/Spotifuck'
    const folders=st.folders||[]
    $('#musicFolders').innerHTML=folderRows(folders,st.scanning)
    $('[data-a=chooseFolders]').disabled=!!st.scanning
    const refresh=$('[data-a=rescan]')
    refresh.disabled=!!st.scanning||!folders.length
    refresh.innerHTML=icon('reset',16)+(st.scanning?'Сканирование…':'Обновить медиатеку')
    const minutes=Math.floor(tracks.reduce((total,t)=>total+t.seconds,0)/60)
    const duration=(minutes>=60?Math.floor(minutes/60)+' ч ':'')+minutes%60+' мин'
    $('#collectionSize').textContent=count(tracks.length)+(minutes?' · '+duration:'')
  }
}
