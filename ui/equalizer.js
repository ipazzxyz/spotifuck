'use strict'

const eqPresets={
  'Ровный':[0,0,0,0,0,0,0,0,0,0],
  'Больше баса':[6,5,4,2,0,0,0,0,0,0],
  'Меньше баса':[-6,-5,-4,-2,0,0,0,0,0,0],
  'Вокал':[-3,-2,-1,0,1,2,3,2,0,-1],
  'Рок':[4,3,2,0,-2,-1,1,3,3,2],
  'Поп':[0,1,2,2,1,0,1,2,2,0],
  'Электроника':[5,4,2,0,-2,0,1,2,4,3],
  'Джаз':[2,2,1,0,-1,0,1,2,3,2],
  'Классика':[3,2,1,0,-1,-1,0,1,2,3]
}
let eq,eqHz

function loadEqualizer(saved,frequencies){
  eq=saved
  eqHz=frequencies
}

function currentPreset(){
  return Object.keys(eqPresets).find(key=>eqPresets[key].every((v,i)=>eq.gains[i]===v))||'Свой'
}

function changeEqualizer(action,value,preview=false){
  if(action==='toggle')eq.enabled=!eq.enabled
  else if(action==='preset'||action==='reset'){
    const name=action==='reset'?'Ровный':value
    eq.gains=[...(name==='Свой'?eq.custom:eqPresets[name])]
    if(action==='preset')eq.enabled=true
  }else{
    eq.gains[action]=value
    eq.custom=[...eq.gains]
    eq.enabled=true
  }
  drawEqualizer()
  send(preview?'previewEq':'equalizer',{eq})
}

function mountEqualizer(){
  const root=$('#equalizer')
  const labels=eqHz.map(hz=>hz>=1000?hz/1000+'к':String(hz))
  root.innerHTML=`
    <div class="prefRow eqTitle">
      <h2>Эквалайзер</h2>
      <button role="switch" aria-label="Эквалайзер" data-a="eq:toggle"><span></span><i class="switch"></i></button>
    </div>
    <div class="eqCard">
      <div class="prefRow">
        ${modeButton('eq','Пресет эквалайзера')}
        <button data-a="eq:reset" title="Установить 0 дБ для всех полос">${icon('reset',16)}Сбросить</button>
      </div>
      <div class="eqChart">
        <div class="eqScale" aria-hidden="true"><span>+12</span><span>0</span><span>−12</span></div>
        <div class="eqPlot">
          <svg aria-hidden="true" viewBox="0 0 1000 240" preserveAspectRatio="none">
            <defs><linearGradient id="eqTint" x1="0" x2="0" y1="0" y2="1"><stop stop-color="currentColor" stop-opacity=".21"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
            <path class="eqArea" fill="url(#eqTint)"/>
            <path class="eqLine" vector-effect="non-scaling-stroke" fill="none" stroke="currentColor" stroke-width="2.5"/>
          </svg>
          ${labels.map((label,i)=>`<div class="eqBand">
            <output></output>
            <input type="range" min="-12" max="12" step="1" aria-orientation="vertical" aria-label="${eqHz[i]} Гц">
            <span>${label}</span>
          </div>`).join('')}
        </div>
      </div>
    </div>`
  root.querySelectorAll('input').forEach((input,i)=>{
    input.oninput=()=>changeEqualizer(i,Number(input.value),true)
    input.onchange=()=>changeEqualizer(i,Number(input.value))
  })
  drawEqualizer()
}

function drawEqualizer(){
  const root=$('#equalizer')
  const toggle=root.querySelector('[role=switch]')
  toggle.setAttribute('aria-checked',String(eq.enabled))
  toggle.querySelector('span').textContent=eq.enabled?'Вкл.':'Выкл.'
  root.classList.toggle('eqActive',eq.enabled)
  const preset=root.querySelector('[data-mode=eq]')
  preset.value=currentPreset()
  preset.querySelector('span').textContent=preset.value
  root.querySelector('[data-a="eq:reset"]').disabled=eq.gains.every(v=>v===0)
  const levels=eq.gains.map(v=>120-v*10)
  let d='M50 '+levels[0]
  root.querySelectorAll('.eqBand').forEach((band,i)=>{
    const value=eq.gains[i],db=(value>0?'+':'')+value
    const input=band.querySelector('input')
    if(Number(input.value)!==value)input.value=value
    input.setAttribute('aria-valuetext',db+' дБ')
    input.title=eqHz[i]+' Гц · '+db+' дБ'
    band.querySelector('output').textContent=db
    const x=i*100
    if(i)d+=' C'+x+' '+levels[i-1]+' '+x+' '+levels[i]+' '+(x+50)+' '+levels[i]
  })
  root.querySelector('.eqLine').setAttribute('d',d)
  root.querySelector('.eqArea').setAttribute('d',d+' V240 H50Z')
}
