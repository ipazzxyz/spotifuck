const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm')
const fs=require('node:fs')
const path=require('node:path')
function collection(){
  const node={addEventListener(){},querySelector(){return node}}
  const c=vm.createContext({document:node,IntersectionObserver:class{},icon(){}})
  for(const name of ['app','collection']){
    vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/'+name+'.js'),'utf8'),c)
  }
  vm.runInContext(`
    tracks=all=[{id:'la',artist:'Зима',album:'Live'},{id:'lb',artist:'Лето',album:'Live'},
      {id:'lc',artist:'ЗИМА',album:'Студия'},{id:'ld',artist:'Зима',album:'Live'}]
    byID=Object.fromEntries(all.map(t=>[t.id,t]))
    st={likes:[],lists:[],recent:[]}
    collections()`,c)
  return code=>JSON.parse(vm.runInContext('JSON.stringify('+code+')',c))
}
test('artist albums are scoped by artist, with case-insensitive grouping and no built-in playlists',()=>{
  const read=collection()
  assert.equal(read('lists[groupKey(tracks[0],"artist")].albums.length'),2)
  assert.deepEqual(read('lists[groupKey(tracks[0],"album")].ids'),['la','ld'])
  assert.deepEqual(read('Object.keys(lists).filter(k=>!lists[k].type)'),['liked','local','recent'])
})
test('sort keeps the original playback order intact',()=>{
  const read=collection()
  assert.deepEqual(read('(trackSort="album",sortedTracks(lists.local.ids))'),['lc','la','ld','lb'])
  assert.deepEqual(read('lists.local.ids'),['la','lb','lc','ld'])
})

test('selection follows displayed order and mixed metadata stays empty',()=>{
  const read=collection()
  assert.deepEqual(read(`(displayed=['lb','lc','la','ld'],pickTrack('lc',false,true),pickTrack('ld',true,false),[...selectedTracks])`),['lc','la','ld'])
  assert.deepEqual(read("(pickTrack('la',false,true),[...selectedTracks])"),['lc','ld'])
  assert.equal(read("commonValue(tracks,'artist')"),'')
  assert.equal(read("commonValue(tracks.slice(0,2),'album')"),'Live')
})

test('track header exposes sorting and selection without a separate dropdown',()=>{
  const read=collection()
  const header=read("(globalThis.prefs={compact:false},trackSort='artist',rows([]))")
  assert.doesNotMatch(header,/sortTracks|aria-haspopup|<select/)
  assert.match(header,/column:artist" class="sortColumn sorted"/)
  assert.match(header,/data-a="selectAllRows"/)
})

test('all tracks stays pinned through playlist filters, sorting, search and library updates',()=>{
  const read=collection()
  assert.deepEqual(read("(filter='playlist',libraryKeys())"),['liked','local'])
  assert.deepEqual(read("(st.lists=[{name:'А',ids:[]}],collections(),sort=true,libraryKeys())"),['liked','local','p0'])
  assert.deepEqual(read("(libQuery='Локальные файлы',libraryKeys())"),['local'])
  assert.deepEqual(read("(libQuery='Все треки',libraryKeys())"),['local'])
  assert.deepEqual(read("(libQuery=null,filter='artist',libraryKeys().includes('local'))"),false)
  assert.deepEqual(read("(filter='',tracks.pop(),collections(),lists.local.ids)"),['la','lb','lc'])
  assert.deepEqual(read("(tracks.length=0,collections(),filter='playlist',libraryKeys())"),['liked','local','p0'])
})
test('playlists selected on launch and custom artwork overrides the first track',()=>{
  const read=collection()
  assert.deepEqual(read('[filter,tab]'),['playlist','mixes'])
  assert.equal(read("(byID.la.art='first',st.lists=[{ids:['la'],art:'custom'}],collections(),lists.p0.art)"),'custom')
  assert.equal(read("(st.lists[0].art='',collections(),lists.p0.art)"),'first')
})
test('save button reflects membership outside favorites and opens a playlist picker',()=>{
  const read=collection()
  assert.match(read("(st.lists=[{name:'Mix',ids:['la']}],collections(),like('la'))"),/class="checked"/)
  assert.match(read("like('lb')"),/data-a="saveTrack:lb"/)
  assert.deepEqual(read("((popup=(el,items)=>globalThis.choices=items),action('saveTrack:la'),choices.slice(3).map(i=>[i[0],i[3]]))"),[['like:la',false],['membership:0:la',true]])
})
test('genre groups support multiple genres, missing tags and sorting',()=>{
  const read=collection()
  assert.deepEqual(read("(tracks[0].tags={genre:'Rock; Pop; ROCK'},tracks[1].tags={genre:'pop'},filter='genre',collections(),libraryKeys())"),['genre/rock','genre/pop','genre/'])
  assert.deepEqual(read('lists["genre/pop"].ids'),['la','lb'])
  assert.deepEqual(read('lists["genre/rock"].ids'),['la'])
  assert.deepEqual(read('lists["genre/"].ids'),['lc','ld'])
  assert.deepEqual(read("(trackSort='genre',sortedTracks(['la','lb']))"),['lb','la'])
})
test('metadata patch includes only changed fields, including explicit clears',()=>{
  const read=collection()
  assert.deepEqual(read("metadataChanges({elements:{namedItem:key=>({value:key==='genre'?'Rock':'',dataset:{initial:key==='composer'?'A':''}})}})"),{tags:{genre:'Rock',composer:''}})
})
test('footer opens the current album, artist and now playing separately',()=>{
  const read=collection()
  const html=read("(current=tracks[0],renderSong(),$('#song').innerHTML)")
  assert.match(html,/data-a="go:album\//)
  assert.match(html,/data-a="go:artist\//)
  assert.match(html,/data-a="now"/)
})
test('inline playlist rename handles save, cancellation and blank input',()=>{
  const read=collection()
  const calls=read(`(()=>{
    const messages=[]
    globalThis.window={webkit:{messageHandlers:{player:{postMessage:m=>messages.push(m)}}}}
    st.lists=[{name:'Original',ids:[]}]
    page='p0'
    let input
    const button={replaceWith(el){input=el},focus(){}}
    document.createElement=()=>({setAttribute(){},focus(){},select(){},replaceWith(){}})
    for(const [key,value] of [['Escape','Cancelled'],['Enter',' '],['Enter','  Renamed  ']]){
      renamePlaylistHere(button)
      input.value=value
      input.onkeydown({key,stopPropagation(){},preventDefault(){}})
      input.onblur()
    }
    return messages
  })()`)
  assert.deepEqual(calls,[{cmd:'list',name:'Renamed',n:0}])
})
test('metadata tabs separate contributors, details and primary fields',()=>{
  const read=collection()
  assert.deepEqual(read("['genre','album','composer','bpm','comment'].map(tagTab)"),['main','main','credits','extra','extra'])
})
test('system artwork updates on an edit and clears on stop without repeated transfers',()=>{
  const read=collection()
  assert.deepEqual(read(`(()=>{
    const keys=[]
    globalThis.window={webkit:{messageHandlers:{player:{postMessage:m=>keys.push(m.art)}}}}
    current=tracks[0]
    st.loaded=true
    current.art='cover1'
    publishMedia({})
    publishMedia({})
    current.art='cover2'
    publishMedia({})
    st.loaded=false
    publishMedia({})
    return keys
  })()`),['cover1','cover2',''])
})
test('clicking column headers reverses sorting without mutating playlist order',()=>{
  const read=collection()
  assert.deepEqual(read(`(()=>{
    const ids=['la','lb','lc']
    tracks[2].artist="Июнь"
    tracks[0].seconds=130;tracks[1].seconds=90;tracks[2].seconds=5
    renderMain=()=>{}
    document.focus=()=>{}
    chooseTrackSort('seconds')
    const asc=sortedTracks(ids)
    chooseTrackSort('seconds')
    const desc=sortedTracks(ids)
    chooseTrackSort('artist')
    const byArtist=sortedTracks(ids)
    chooseTrackSort('')
    return [asc,desc,byArtist,sortedTracks(ids),ids]
  })()`),[['lc','lb','la'],['la','lb','lc'],['la','lc','lb'],['la','lb','lc'],['la','lb','lc']])
})
test('virtual rows keep one viewport around the visible area and clamp large jumps',()=>{
  const read=collection()
  assert.deepEqual(read('rowRange(10000,0,560,56)'),[0,20])
  assert.deepEqual(read('rowRange(10000,56000,560,56)'),[990,1020])
  assert.deepEqual(read('rowRange(10000,419580,420,42)'),[9980,10000])
  assert.deepEqual(read('rowRange(3,-2000,420,42)'),[0,0])
})

test('row checkbox toggles selection without playing and accepts a shift range',()=>{
  const read=collection()
  assert.deepEqual(read(`(()=>{
    displayed=['la','lb','lc']
    syncSelection=()=>{}
    function click(id,shiftKey=false){
      const target={closest(q){return q==='.pickRow'?this:{dataset:{a:'start:'+id}}}}
      return handleSelection({target,shiftKey})
    }
    const handled=click('la')
    click('lc',true)
    click('lb')
    return [handled,...selectedTracks]
  })()`),[true,'la','lc'])
})

test('multiple artists, guest roles and album ownership stay separate',()=>{
  const read=collection()
  assert.deepEqual(read(`['A feat. B','A ft B','A featuring B','A (feat. B)'].map(artist=>credits({artist}).names)`),Array(4).fill(['A','B']))
  assert.deepEqual(read("credits({artist:'Simon & Garfunkel; X, Y; AC/DC; A x B'}).names"),['Simon & Garfunkel','X, Y','AC/DC','A x B'])
  assert.deepEqual(read(`(()=>{
    tracks[0].artist='A; B feat. C'
    tracks[0].tags={albumArtist:'A'}
    tracks[1].artist='A'
    collections()
    return [lists['album/a/live'].ids,lists['artist/c'].features,lists['artist/b'].ids,lists['artist/c'].albums]
  })()`),[['la','lb'],['la'],['la'],[]])
})
test('alias chains flatten, avoid cycles and deduplicate each collaboration',()=>{
  const read=collection()
  assert.deepEqual(read(`(()=>{
    tracks[0].artist='A feat. B'
    const pairs=mergeNames(mergeNames([],'A','B'),'B','C')
    loadAliases(mergeNames(pairs,'C','A'))
    collections()
    const result=[aliasPairs,lists['artist/c'].ids]
    loadAliases([])
    collections()
    return [...result,lists['artist/b'].ids]
  })()`),[[['A','C'],['B','C']],['la'],['la']])
})
test('batch credit edits retain each track’s guests',()=>{
  const read=collection()
  assert.deepEqual(read(`(()=>{
    tracks[0].artist='A feat. B';tracks[1].artist='A ft. C'
    editIds=['la','lb']
    return metadataChanges({elements:{namedItem:key=>({value:key==='artist'?'D':'',dataset:{initial:key==='artist'?'A':''}})}})
  })()`),{artists:{la:'D feat. B',lb:'D feat. C'}})
})
