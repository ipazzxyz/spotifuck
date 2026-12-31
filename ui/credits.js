'use strict'
const creditRoles=['artist','featured','albumArtist','composer','producer','remixer','lyricist','conductor']
function knownNames(){
  const names=[]
  for(const t of tracks){
    for(const field of creditRoles)names.push(...splitNames(tagValue(t,field)))
  }
  for(const pair of aliasPairs)names.push(...pair)
  return uniqueNames(names).sort(collator.compare)
}
function suggestNames(input,options,choose){
  const list=document.createElement('div')
  list.className='creditSuggestions'
  input.after(list)
  let active=-1
  const close=()=>{list.replaceChildren();active=-1}
  function show(){
    close()
    const term=nameKey(input.value)
    if(!term)return
    for(const name of options().filter(n=>nameKey(n).includes(term)).slice(0,5)){
      const button=document.createElement('button')
      button.type='button'
      button.textContent=name
      button.onmousedown=e=>e.preventDefault()
      button.onclick=()=>{choose(name);close()}
      list.append(button)
    }
  }
  input.oninput=show
  input.onfocus=show
  input.onblur=()=>{if(!list.contains(document.activeElement))close()}
  input.addEventListener('keydown',e=>{
    const n=list.childElementCount
    if(!n)return
    if(e.key==='Escape'){e.preventDefault();close()}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      active=(active+(e.key==='ArrowDown'?1:-1)+n)%n
      for(const b of list.children)b.classList.toggle('active',b===list.children[active])
    }
    if(e.key==='Enter'&&active>=0){
      e.preventDefault()
      list.children[active].click()
    }
  })
}
function setupCreditFields(){
  const options=knownNames()
  for(const role of creditRoles){
    const field=editForm.elements.namedItem(role)
    const row=field.parentElement
    const box=document.createElement('div')
    box.className='creditBox'
    const tokens=document.createElement('div')
    const input=document.createElement('input')
    input.setAttribute('aria-label',tagLabels[role])
    input.autocomplete='off'
    input.placeholder=field.placeholder.startsWith('Разные')?field.placeholder:'+ Добавить'
    field.type='hidden'
    field.creditInput=input
    row.append(box)
    box.append(tokens,input)
    let values=splitNames(field.value)
    function paintTokens(){
      tokens.replaceChildren()
      for(const [i,name] of values.entries()){
        const token=document.createElement('button')
        token.type='button'
        token.setAttribute('aria-label','Убрать '+name)
        token.innerHTML='<span>'+esc(name)+'</span>'+icon('close',13)
        token.onclick=e=>{
          e.preventDefault()
          values.splice(i,1)
          commit('')
          input.focus()
        }
        tokens.append(token)
      }
    }
    function commit(value){
      values=uniqueNames([...values,...splitNames(value)])
      field.value=values.join('; ')
      field.oninput()
      input.value=''
      box.querySelector('.creditSuggestions')?.replaceChildren()
      paintTokens()
    }
    field.commitCredit=()=>{if(input.value.trim())commit(input.value)}
    suggestNames(input,()=>options.filter(n=>!values.some(v=>nameKey(n)===nameKey(v))),commit)
    input.addEventListener('keydown',e=>{
      if(e.defaultPrevented||e.isComposing)return
      if(e.key==='Enter'||e.key===';'){e.preventDefault();commit(input.value)}
      else if(e.key==='Backspace'&&!input.value&&values.length){
        e.preventDefault()
        const previous=values.pop()
        commit('')
        input.value=previous
        input.select()
      }
    })
    input.addEventListener('blur',field.commitCredit)
    paintTokens()
  }
}
function finishCreditFields(){
  for(const role of creditRoles)editForm.elements.namedItem(role).commitCredit()
  const field=editForm.elements.namedItem('artist')
  if(field.dataset.initial&&!field.value){
    selectTagTab('main')
    field.creditInput.focus()
    editor.querySelector('[role=alert]').textContent='Укажите основного исполнителя'
    return false
  }
  return true
}
function openAliases(){
  const dialog=$('#aliases')
  const from=$('#aliasFrom'),to=$('#aliasTo')
  const error=$('#aliasError')
  let draft=aliasPairs.slice()
  from.value=''
  to.value=lists[page]?.type==='artist'?lists[page].name:''
  error.textContent=''
  const options=knownNames()
  for(const input of [from,to]){
    input.parentElement.querySelector('.creditSuggestions')?.remove()
    const fresh=input.cloneNode()
    input.replaceWith(fresh)
    suggestNames(fresh,()=>options,name=>{fresh.value=name})
  }
  function draw(){
    const list=$('#aliasList')
    list.replaceChildren()
    for(const [i,[alias,artist]] of draft.entries()){
      const row=document.createElement('div')
      row.innerHTML='<span>'+esc(alias)+' → '+esc(artist)+'</span><button type="button">Разъединить</button>'
      row.querySelector('button').onclick=()=>{draft.splice(i,1);draw()}
      list.append(row)
    }
  }
  draw()
  dialog.querySelector('form').onsubmit=e=>{
    e.preventDefault()
    const a=$('#aliasFrom').value.trim(),b=$('#aliasTo').value.trim()
    if(a||draft.length===aliasPairs.length){
      if(!a||!b||nameKey(a)===nameKey(b)||a.includes(';')||b.includes(';')){
        error.textContent='Укажите два разных имени, по одному в каждом поле'
        return
      }
      const merged=mergeNames(draft,a,b)
      if(merged===draft){error.textContent='Эти имена уже объединены';return}
      draft=merged
    }
    send('aliases',{pairs:draft})
  }
  dialog.showModal()
  $('#aliasFrom').focus()
}
$('#closeAliases').innerHTML=icon('close',18)
$('#closeAliases').onclick=$('#cancelAliases').onclick=()=>$('#aliases').close()
