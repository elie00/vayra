// Prototype de décision, autonome et sans accès à un compte ou à des médias distants.
const styles = [
  { id: 'opale', name: 'Opale', dark: false, palette: ['#0662DB','#BADEFF','#FDFDFE','#191A1E'],
    cut: 'Le quotidien sur Mac', font: 'SF Pro pour les titres et les commandes',
    note: 'La barre latérale reste visible. Le bleu signale la sélection et la progression. Les visuels gardent leurs propres couleurs.',
    trade: 'À privilégier si tu passes souvent de la découverte à la bibliothèque et aux téléchargements. Tu peux masquer la barre latérale pour agrandir les affiches.' },
  { id: 'obscura', name: 'Obscura', dark: true, palette: ['#FFBC72','#F7F5F2','#22252A','#0E1013'],
    cut: 'Le cinéma en plein cadre', font: 'SF Pro Display en capitales espacées, SF Pro pour les commandes',
    note: 'Une barre de navigation suspendue libère toute la largeur. L’ambre accompagne la lecture et les repères de temps. Le décor se fond dans la fenêtre.',
    trade: 'À privilégier pour regarder un film le soir. Le contraste des textes est à vérifier sur chaque affiche.' },
  { id: 'folio', name: 'Folio', dark: false, palette: ['#B33A20','#F8F6EF','#EBE6DA','#28241E'],
    cut: 'La cinémathèque personnelle', font: 'Iowan Old Style pour les titres, SF Pro pour les commandes',
    note: 'Une page en deux parties sépare le récit de la photographie. Les titres à empattements et le vermillon signent la sélection.',
    trade: 'À privilégier pour parcourir une collection. Les icônes de la barre latérale demandent un court apprentissage.' }
];
const films = [
  { name:'Éclipse', year:2026, genre:'Science-fiction', time:'2 h 08', desc:'Au cœur d’une nuit de six mois, une astronaute capte un signal venu de l’autre côté du soleil.', life:'Film', progress:0 },
  { name:'Tokyo, 2 h 17', year:2025, genre:'Thriller', time:'48 min', life:'S1 · E4', left:'18 min', progress:62, desc:'Au dernier métro, une traductrice reconnaît sa propre voix dans un message qui lui est destiné.' },
  { name:'Terre rouge', year:2024, genre:'Western', time:'1 h 53', life:'Film', left:'37 min', progress:67, desc:'Un cavalier revient dans la vallée de son enfance pour retrouver la trace de son frère.' },
  { name:'Sous la surface', year:2026, genre:'Documentaire', time:'52 min', life:'S1 · E2', left:'12 min', progress:77, desc:'Au large des Açores, une équipe d’apnéistes suit la migration des grands cétacés.' },
  { name:'Un été à deux', year:2025, genre:'Romance', time:'1 h 45', life:'Film', left:'66 min', progress:37, desc:'Dans un train qui longe la côte ligure, deux amis se retrouvent pour la première fois depuis dix ans.' }
];
const controls = {
 home:'M3 10.1 12 3l9 7.1V20a1 1 0 0 1-1 1h-5.3v-7H9.3v7H4a1 1 0 0 1-1-1z',
 search:'M16.4 16.4 21 21M18.5 10.8a7.7 7.7 0 1 1-15.4 0 7.7 7.7 0 1 1 15.4 0Z',
 explore:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM16.3 7.7l-2.7 6-5.9 2.6 2.6-5.9z',
 library:'M4 4v16M8 4v16m4-15v15m3-15 5 14',
 down:'M12 3v12m-5-5 5 5 5-5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
 salons:'M14 8a3.75 3.75 0 1 1-7.5 0A3.75 3.75 0 1 1 14 8ZM3 20v-1c0-5.8 14-5.8 14 0v1ZM17 4.8c3.5.4 3.5 6 0 6.4m1 3.5q4 .7 3.8 5',
 saved:'M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16l-7-4.7L5 21z',
 settings:'M5 4v10m0 4v2M12 4v3m0 4v9M19 4v8m0 4v4M7 16a2 2 0 1 1-4 0 2 2 0 1 1 4 0M14 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0M21 14a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 panel:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm4 0v16',
 left:'M14.75 5.5 8.25 12l6.5 6.5',right:'M9.25 5.5 15.75 12l-6.5 6.5',
 check:'m4.5 12 5 5 10-10', plus:'M5 12h14M12 5v14', close:'M6 6l12 12M6 18 18 6',
 play:'M6.4 4.2q0-2 1.8-1l12.1 7.7q1.7 1.1 0 2.2L8.2 20.8q-1.8 1-1.8-1Z',
 pause:'M6 4h4v16H6zM14 4h4v16h-4z',
 info:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM12 11v5m0-9v.4',
 sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4.2 4.2l1.5 1.5m12.6 12.6 1.5 1.5M4.2 19.8l1.5-1.5M18.3 5.7l1.5-1.5',
 moon:'M20 14.8A9 9 0 0 1 9.2 4 8.7 8.7 0 1 0 20 14.8Z',
 size:'M3 9V4h6m6 0h6v5m0 6v5h-6M9 20H3v-5',
 laptop:'M4 17V6q0-2 2-2h12q2 0 2 2v11M2 19h20'
};
const mark = '<svg class="symbol" viewBox="0 0 512 512" aria-hidden="true" fill="currentColor"><path d="M170 74C99 91 62 154 76 225c14 73 85 142 211 207-61-49-105-94-129-137-42-74-37-161 12-221Z"/><path d="M342 74c71 17 108 80 94 151-14 73-85 142-211 207 61-49 105-94 129-137 42-74 37-161-12-221Z"/></svg>';
const wordmark = `<span class="wordmark">${mark}<b>VAYRA</b></span>`;
const dock = `<span class="dock" aria-hidden="true">${mark}</span>`;
const lights = '<div class="lights" aria-hidden="true"><i></i><i></i><i></i></div>';
const profile = '<span class="avatar" aria-hidden="true">M</span>';
function icon(name, size = 20) {
  const full = name === 'play' || name === 'pause';
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${full?'currentColor':'none'}" stroke="${full?'none':'currentColor'}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${controls[name]}"/></svg>`;
}
const el = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const state = {
  theme: Math.max(0, styles.findIndex(s=>s.id===location.hash.slice(1))), page:'home',
  small:query.has('compact'), dark:null, noGlass:false, collapse:false,
  film:0, modal:null, pick:0, watch:new Set([1,3]), downloads:new Set([1,2,4])
};
const pageNames = {home:'Accueil',explore:'Explorer',salons:'Salons',library:'Bibliothèque',saved:'Ma liste',down:'Téléchargements'};
const action = (cmd, label, content, cls='',attr='') => `<button type="button" class="${cls}" data-cmd="${cmd}" title="${label}" aria-label="${label}" ${attr}>${content}</button>`;
const circle = (cmd,label,name,size=19) => action(cmd,label,icon(name,size),'circle');
const tile = (i) => `<span aria-hidden="true" class="art shot-${i}"><span></span></span>`;
const dark = () => state.dark ?? styles[state.theme].dark;
const avatar = () => action('settings','Profil et réglages',profile,'avatar-button');
function nav(ids, mini=false) {
  return ids.map(id=>action(id,pageNames[id],`${icon(id,mini?22:20)}${mini?'':`<span>${pageNames[id]}</span>`}${!mini&&id==='down'?`<small>${state.downloads.size}</small>`:''}`,'navitem',state.page===id?'aria-current="page"':'')).join('');
}
function shellMarkup() {
  const title = pageNames[state.page];
  const search = action('search','Rechercher',icon('search')+'<span>Rechercher</span><kbd>⌘K</kbd>','search');
  const account = action('settings','Profil et réglages',profile+'<span>Manon</span>'+icon('settings',18),'account');
  if (state.theme===0) return `
    <aside class="sidebar">
      <div class="bar">${lights}${circle('collapse','Réduire la barre latérale','panel')}</div>
      ${wordmark}
      <nav aria-label="Navigation">${nav(['home','explore','salons'])}</nav>
      <h3>Personnel</h3><nav aria-label="Personnel">${nav(['library','saved','down'])}</nav>
      ${account}
    </aside>
    <div class="toolbar">${state.collapse?lights+circle('collapse','Afficher la barre latérale','panel'):''}
      <h2>${title}</h2><div class="space"></div>${search}
      ${circle('down','Téléchargements','down')}${circle('settings','Réglages','settings')}</div>`;
  if (state.theme===1) return `<div class="toolbar">
      ${lights}${wordmark}<nav aria-label="Navigation">${nav(['home','explore','library','salons'])}</nav>
      <div class="bar-tools">${circle('search','Rechercher','search')}${circle('down','Téléchargements','down')}${avatar()}</div>
    </div>`;
  return `<aside class="rail">${lights}${mark}
      <nav aria-label="Navigation">${nav(['home','explore','library','saved','down','salons'],true)}</nav>
      <div class="space"></div>${circle('settings','Réglages','settings',22)}${avatar()}</aside>
    <div class="toolbar">${wordmark}<span class="divider"></span><span class="place">${title}</span>
      <div class="space"></div>${search}</div>`;
}
function buttons(i) {
  const saved = state.watch.has(i);
  const title = films[i].progress?'Reprendre':'Lecture';
  return `<div class="actions">
    ${action('play-'+i,title,icon('play',17)+title,'primary')}
    ${action('info-'+i,'Voir la fiche',icon('info',19)+'La fiche','secondary')}
    ${action('save-'+i,saved?'Retirer de ma liste':'Ajouter à ma liste',icon(saved?'check':'plus',21),'round',`aria-pressed="${saved}"`)}
  </div>`;
}
function pager() {
  return `<div class="pager">${circle('previous','Titre précédent','left',17)}
    <div class="pages">${films.map((f,i)=>action('film-'+i,f.name,'<i></i>','',`aria-pressed="${state.film===i}"`)).join('')}</div>
    ${circle('next','Titre suivant','right',17)}</div>`;
}
function hero() {
  const i=state.film, f=films[i];
  const headline = state.theme===2?'Le choix de Vayra':'À la une';
  return `<section class="feature" aria-label="À la une">
    <div class="image">${tile(i)}</div>
    <div class="copy">
      <div class="kicker">${state.theme===2?'<i></i>':mark}${headline}</div>
      <h1 class="${f.name.length>9?'long':''}">${f.name}</h1>
      <div class="meta">${f.year}<i></i>${f.genre}<i></i>${f.time}<b>4K</b></div>
      <p>${f.desc}</p>${buttons(i)}
    </div>
    ${pager()}
  </section>`;
}
function resume() {
  return `<section class="resume"><div class="section-title"><h2>Reprendre la lecture</h2>${action('library','Voir la bibliothèque','Tout voir'+icon('right',14),'text')}</div>
    <div class="films">${films.slice(1).map((f,n)=>card(n+1)).join('')}</div></section>`;
}
function card(i) {
  const f=films[i];
  return action('info-'+i,f.name,`<span class="still">${tile(i)}
    <span class="start">${icon('play',14)}</span>
    ${f.progress?`<span class="progress"><i style="width:${f.progress}%"></i></span>`:''}
    </span><span class="caption"><strong>${f.name}</strong>
      <span>${f.life} · ${f.left?f.left+' restantes':f.genre}</span></span>`,'card');
}

function fit() {
  const box=el('canvas'), frame=el('frame');
  const pad=query.has('capture')?48:Math.min(50,box.clientWidth*.055);
  const scale=Math.min((box.clientWidth-pad)/frame.offsetWidth,(box.clientHeight-pad)/frame.offsetHeight,1);
  frame.style.setProperty('--scale',Math.max(.1,scale));
}

function renderBench(s) {
  document.body.dataset.look=s.id;
  document.title=`VAYRA · ${s.name} pour macOS`;
  el('directions').innerHTML=styles.map((v,n)=>action('theme-'+n,v.name+' ('+(n+1)+')',
    `<i style="--sw:${v.palette[0]}"></i>${v.name}`,'',`aria-pressed="${n===state.theme}"`)).join('');
  el('tools').innerHTML=[
    action('dark',dark()?'Passer en mode clair':'Passer en mode sombre',icon(dark()?'sun':'moon',18),'',`aria-pressed="${dark()}"`),
    action('small',state.small?'Agrandir à 1 280 × 800':'Réduire à 960 × 600',icon(state.small?'size':'laptop',19),'',`aria-pressed="${state.small}"`),
    action('guide','Identité visuelle et raccourcis',icon('info',19))
  ].join('');
  const swatches=s.palette.map(hex=>`<i style="--sw:${hex}" title="${hex}"></i>`).join('');
  el('notes').innerHTML=`${dock}<div class="description"><strong>${s.name} · ${s.cut}</strong><p>${s.note}</p></div>
    <div class="space"></div><div class="swatches">${swatches}</div>${action('guide','Voir les détails','Voir les détails')}`;
}

function render() {
  const s=styles[state.theme], frame=el('frame');
  renderBench(s);
  frame.className=['frame',s.id,dark()&&'dark',state.small&&'compact',state.collapse&&'collapsed',state.noGlass&&'opaque'].filter(Boolean).join(' ');
  frame.dataset.page=state.page;
  const content=state.page==='home'?hero()+resume():secondaryView();
  frame.innerHTML=`<div class="window" ${state.modal?'inert':''}>${shellMarkup()}<main class="view">${content}</main></div>${state.modal?overlay():''}`;
  fit();
}

if(query.has('capture')) document.body.dataset.capture='';
new ResizeObserver(fit).observe(el('canvas'));
render();


function switchTheme(index) {
  state.theme=index;
  // Conserver l’écran et les actions en cours, y compris au clavier.
  try { history.replaceState(null,'','#'+styles[index].id); }
  catch { location.hash=styles[index].id; }
  render();
}
window.addEventListener('hashchange',()=>{
  const n=styles.findIndex(s=>s.id===location.hash.slice(1));
  if(n!==-1 && state.theme!==n) switchTheme(n);
});
function compare(cmd) {
  if(cmd.startsWith('theme-')) return switchTheme(Number(cmd.slice(6)));
  if(cmd==='small') state.small=!state.small;
  else if(cmd==='dark') state.dark=!dark();
  else if(cmd==='collapse') state.collapse=!state.collapse;
  else if(cmd.startsWith('film-')) state.film=Number(cmd.slice(5));
  else if(cmd==='previous'||cmd==='next') state.film=(state.film+(cmd==='next'?1:-1)+films.length)%films.length;
  else return false;
  render();
}

function secondaryView() {
  const page=state.page;
  const collection=page==='saved'?state.watch:page==='down'?state.downloads:null;
  const ids=collection?[...collection]:films.map((_,i)=>i);
  const title={
    library:'Tous mes titres', explore:'Les choix de la semaine', salons:'Soirée entre amis',
    saved:'À regarder plus tard', down:'Disponibles hors ligne'
  }[page];
  const links=nav(['library','saved','down']);
  const header=`<div class="section-title"><h1>${title}</h1>
    ${['library','saved','down'].includes(page)?`<nav>${links}</nav>`:action('search','Rechercher',icon('search')+' Rechercher','text')}</div>`;
  if(page==='salons') return `<section class="collection">${header}
    <p>Choisis un titre pour prévisualiser le salon. Les participants de cette maquette sont fictifs.</p>
    <div class="films">${ids.map(i=>action('room-'+i,films[i].name,`<span class="still">${tile(i)}</span><strong>${films[i].name}</strong>`,'card')).join('')}</div></section>`;
  if(!ids.length) return `<section class="collection">${header}<div class="empty">${icon(page,36)}
    <p>${page==='saved'?'Ta liste est vide.':'Aucun titre téléchargé.'}</p>${action('explore','Explorer','Explorer les films','text')}</div></section>`;
  if(page==='down') return `<section class="collection">${header}${ids.map(i=>{
    const f=films[i];
    return `<div class="line">${action('info-'+i,f.name,`<span class="still">${tile(i)}</span>
      <span class="caption"><strong>${f.name}</strong><span>${f.life} · ${f.time}</span></span>`,'summary')}
      <span class="space"></span>${action('play-'+i,'Reprendre '+f.name,icon('play',15)+(f.progress?'Reprendre':'Lecture'),'pill')}
      ${circle('offline-'+i,'Retirer des téléchargements','close',16)}</div>`;
  }).join('')}</section>`;
  return `<section class="collection">${header}<div class="films">${ids.map(card).join('')}</div></section>`;
}

const simplify=text=>text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
function results(value='') {
  return films.map((f,i)=>{
    if(!simplify(f.name+' '+f.genre+' '+f.year).includes(simplify(value))) return '';
    return action('info-'+i,f.name,`<span class="still">${tile(i)}</span><span class="caption"><strong>${f.name}</strong>
      <span>${f.genre} · ${f.year}</span></span><span class="space"></span>${icon('right',14)}`,'summary');
  }).join('') || '<p>Aucun titre trouvé. Essaie un autre titre ou un genre.</p>';
}
function toggle(cmd,text,active) {
  return action(cmd,text,`${text}<span class="switch"></span>`,'pref',`role="switch" aria-checked="${active}"`);
}
function details(i) {
  const f=films[i], saved=state.watch.has(i), local=state.downloads.has(i);
  const room=state.modal==='room';
  return `<div class="sheet-art">${tile(i)}</div><div class="sheet-body">
    <div class="meta">${room?'Salon privé · 3 participants':f.life+' · '+f.genre+' · '+f.year+' · '+f.time}</div>
    <h2>${f.name}</h2><p>${room?'Manon, Léa et Simon sont prêts à regarder le film ensemble.':f.desc}</p>
    <div class="actions">
      ${action('play-'+i,'Lecture',icon('play',16)+(room?'Démarrer la séance':f.progress?'Reprendre':'Lecture'),'main-action')}
      ${action('save-'+i,saved?'Retirer de ma liste':'Ajouter à ma liste',icon(saved?'check':'plus',18)+'Ma liste','pill',`aria-pressed="${saved}"`)}
      ${action('offline-'+i,local?'Retirer des téléchargements':'Télécharger',icon(local?'check':'down',18)+(local?'Téléchargé':'Télécharger'),'pill',`aria-pressed="${local}"`)}
    </div></div>`;
}
function overlay() {
  const i=state.pick, f=films[i];
  let title=f.name, content;
  switch(state.modal) {
    case 'search':
      title='Rechercher';
      content=`<label class="field">${icon('search',22)}<input id="query" type="search" aria-label="Rechercher" placeholder="Titre, genre ou année" autocomplete="off"></label>
        <div id="results" aria-live="polite">${results(state.term)}</div>`;
      break;
    case 'settings':
      title='Apparence';
      content=`<div class="sheet-body"><div class="account">${profile}Manon</div><h2>Apparence</h2>
      ${toggle('dark','Mode sombre',dark())}${toggle('glass','Réduire la transparence',state.noGlass)}
      ${action('reset','Reprendre le style proposé','Reprendre le style proposé','text')}
      <p>Les préférences de cette maquette sont temporaires.</p></div>`;
      break;
    case 'play':
      content=`${tile(i)}<div class="film-strip"><div class="kicker">Aperçu du lecteur · Image fixe</div>
        <h2>${f.name}</h2><div class="scrub">${circle('pause',state.paused?'Lecture':'Pause',state.paused?'play':'pause')}
        <input aria-label="Position de lecture" type="range" min="0" max="100" value="${state.position}">
        <span>${f.time}</span></div></div>`;
      break;
    default: content=details(i);
  }
  return `<div class="shade"><section class="sheet sheet-${state.modal}" role="dialog" aria-label="${title}">
    ${content}${circle('close','Fermer','close',16)}</section></div>`;
}

function guide() {
  const s=styles[state.theme], element=el('guide');
  element.innerHTML=`${circle('dismiss','Fermer','close',16)}<header>${dock}<div><h2 id="guide-title">${s.name}</h2>${s.cut}</div></header>
    <p>${s.trade}</p>
    <div class="chips">${s.palette.map(color=>`<span><i style="background:${color}"></i>${color}</span>`).join('')}</div>
    <p>${s.font}.</p>
    <hr><p><strong>Comparer les trois propositions</strong></p>
    <dl><dt>Choisir une identité</dt><dd>1 &nbsp; 2 &nbsp; 3</dd>
    <dt>Changer de film à l’accueil</dt><dd>← &nbsp; →</dd><dt>Rechercher</dt><dd>⌘ K</dd>
    <dt>Revenir en arrière</dt><dd>Échap</dd></dl>
    <p class="fine">Fenêtre de ${state.small?'960 × 600':'1 280 × 800'} points. Le verre, les téléchargements et le lecteur sont simulés. Tout reste dans cette page.</p>`;
  element.showModal();
}
function handle(cmd) {
  if(cmd==='guide') return guide();
  if(cmd==='dismiss') return el('guide').close();
  const [kind,number]=cmd.split('-'), index=Number(number);
  const focus=document.activeElement, input=el('query');
  const queryFocus=focus===input;
  const offset=input?.selectionStart;
  const wasOpen=state.modal;
  const scroll=document.querySelector('.view').scrollTop;
  if(compare(cmd)===false) {
    if(Object.hasOwn(pageNames,cmd)) {
      state.page=cmd;
      state.modal=null;
    } else if(['info','room','play','settings','search'].includes(kind)) {
      state.modal=kind;
      if(Number.isInteger(index)) state.pick=index;
      if(kind==='play') {
        state.position=films[index].progress;
        state.paused=false;
      }
    } else if(kind==='save'||kind==='offline') {
      const set=kind==='save'?state.watch:state.downloads;
      if(!set.delete(index)) set.add(index);
    } else if(cmd==='glass') state.noGlass=!state.noGlass;
    else if(cmd==='reset') { state.dark=null; state.noGlass=false; }
    else if(cmd==='pause') state.paused=!state.paused;
    else if(cmd==='close') state.modal=null;
    else return;
    render();
  }
  if(!Object.hasOwn(pageNames,cmd)) document.querySelector('.view').scrollTop=scroll;
  if(!wasOpen && state.modal) state.returnTo=cmd;
  const destination=wasOpen&&!state.modal?state.returnTo:cmd;
  const frame=el('frame');
  const target=state.modal&&frame.querySelector('.sheet [data-cmd="'+destination+'"]');
  const search=el('query');
  if(search) {
    search.value=state.term||'';
    if(cmd==='search'||queryFocus) {
      search.focus({preventScroll:true});
      if(queryFocus) search.setSelectionRange(offset,offset);
      return;
    }
  }
  const button=target||Array.from(document.querySelectorAll('[data-cmd="'+destination+'"]'))
    .find(item=>item.getClientRects().length&&!item.closest('[inert]'));
  const fallback=frame.querySelector('.sheet [data-cmd="close"]')||frame.querySelector('[aria-current]');
  (button||fallback)?.focus({preventScroll:true});
}
document.addEventListener('click',event=>{
  const button=event.target.closest('button[data-cmd]');
  if(button) handle(button.dataset.cmd);
  else if(event.target.classList.contains('shade')) handle('close');
});
document.addEventListener('input',event=>{
  if(event.target.id==='query') {
    state.term=event.target.value;
    el('results').innerHTML=results(state.term);
  }
  if(event.target.type==='range') state.position=event.target.value;
});
document.addEventListener('keydown',event=>{
  if(el('guide').open) return;
  const key=event.key;
  if(key==='Escape') {
    event.preventDefault();
    if(state.modal) handle('close');
    else if(state.page!=='home') handle('home');
  } else if((event.metaKey||event.ctrlKey)&&key.toLowerCase()==='k') {
    event.preventDefault();
    handle('search');
  } else if(event.target.id==='query'&&key==='Enter') {
    event.preventDefault();
    el('results').querySelector('button')?.click();
  } else if(event.target.tagName!=='INPUT'&&!event.metaKey&&!event.ctrlKey&&!event.altKey) {
    if(/^[123]$/.test(key)) handle('theme-'+(Number(key)-1));
    if(!state.modal&&state.page==='home'&&['ArrowLeft','ArrowRight'].includes(key)) {
      event.preventDefault();
      handle(key==='ArrowLeft'?'previous':'next');
    }
  }
});
