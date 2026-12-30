'use strict'
const hintKeys='asdfghjklqwertyuiopzxcvbnm'
let hintList=[],hintPrefix='',lastG=-Infinity
function clearHints(){
  for(const item of hintList)item.badge.remove()
  hintList=[]
  hintPrefix=''
  lastG=-Infinity
}
function hintCode(i,count){
  let code=''
  do{
    code=hintKeys[i%hintKeys.length]+code
    i=Math.floor(i/hintKeys.length)
    count=Math.ceil(count/hintKeys.length)
  }while(count>1)
  return code
}
function showHints(){
  clearHints()
  const targets=[]
  for(const el of document.querySelectorAll('button:not(:disabled),a[href],summary,input:not([type=file]):not(:disabled),.row[data-a],article[data-a],.tile[data-a]')){
    const r=el.getBoundingClientRect()
    if(!r.width||!r.height||r.bottom<8||r.top>innerHeight-8||r.right<8||r.left>innerWidth-8)continue
    const x=Math.max(1,r.left+Math.min(14,r.width/2)),y=Math.max(1,Math.min(innerHeight-1,r.top+r.height/2))
    if(!el.contains(document.elementFromPoint(x,y)))continue
    targets.push({el,x,y})
  }
  hintList=targets.map(({el,x,y},i)=>{
    const code=hintCode(i,targets.length)
    const badge=document.createElement('kbd')
    badge.className='vimHint'
    badge.textContent=code.toUpperCase()
    badge.style.left=Math.max(0,Math.min(innerWidth-40,x-11))+'px'
    badge.style.top=Math.max(0,y-12)+'px'
    document.body.append(badge)
    return {el,badge,code}
  })
}
function vimCommand(e){
  if(!prefs.vim||e.metaKey||e.ctrlKey||e.altKey||e.isComposing||!menu.hidden||
    e.target.matches('input:not([type=range]),textarea,select,[contenteditable=true]'))return false
  const key=e.code.replace(/^Key/,'').toLowerCase()
  if(hintList.length){
    if(key==='shiftleft'||key==='shiftright'||e.repeat)return true
    hintPrefix+=key
    const matches=hintList.filter(item=>item.code.startsWith(hintPrefix))
    if(!matches.length||matches[0].code===hintPrefix){
      const target=matches[0]?.el
      clearHints()
      if(target?.isConnected){
        target.focus({preventScroll:true})
        if(!target.matches('input'))target.click()
      }
    }else for(const item of hintList)item.badge.hidden=!matches.includes(item)
    return true
  }
  const area=$('#karaoke').hidden?main:$('#lines')
  const previousG=lastG
  lastG=-Infinity
  if(e.shiftKey){
    if(key==='g')area.scrollTop=area.scrollHeight
    else if(key==='h'||key==='l')navigateSwipe(key==='h'?'back':'forward')
    else if(key==='slash')showShortcuts()
    else return false
  }else if(key==='g'){
    if(performance.now()-previousG<700)area.scrollTop=0
    else lastG=performance.now()
  }else if(key==='f')showHints()
  else if(key==='slash'){
    closeLyrics()
    action('focus')
    query.select()
  }else if(['j','k','d','u'].includes(key)){
    const half=area.clientHeight/2
    area.scrollBy({top:{j:76,k:-76,d:half,u:-half}[key],behavior:'instant'})
  }else return false
  return true
}
for(const type of ['resize','blur','pointerdown','scroll'])window.addEventListener(type,clearHints,true)
