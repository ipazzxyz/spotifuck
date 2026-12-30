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

test('sort button uses the player menu and marks just the current order',()=>{
  const read=collection()
  assert.match(read('trackOrder()'),/aria-haspopup="menu"/)
  assert.doesNotMatch(read('trackOrder()'),/<select/)
  const items=read(`(()=>{let output;globalThis.popup=(anchor,items,kind)=>{output={items,kind}};menu.focus=()=>{};trackSort='artist';openTrackSort(menu);return output})()`)
  assert.equal(items.kind,'sort')
  assert.deepEqual(items.items.slice(1).filter(item=>item[3]).map(item=>item[0]),['order:artist'])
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
