// Prototype de décision, autonome et sans accès à un compte ou à des médias distants.
const styles = [
  { id: 'opale', name: 'Opale', dark: false, palette: ['#1265E8','#BADEFF','#F8FAFE','#17243B'],
    cut: 'Le quotidien sur Mac', font: 'SF Pro pour les titres et les commandes',
    note: 'La barre latérale reste visible. Le bleu signale la sélection et la progression. Les visuels gardent leurs propres couleurs.',
    trade: 'À privilégier si tu passes souvent de la découverte à la bibliothèque et aux téléchargements. Tu peux masquer la barre latérale pour agrandir les affiches.' },
  { id: 'obscura', name: 'Obscura', dark: true, palette: ['#FFBC72','#F5EFDF','#283239','#0C1013'],
    cut: 'Le cinéma en plein cadre', font: 'SF Pro Display en capitales espacées, SF Pro pour les commandes',
    note: 'Une barre de navigation suspendue libère toute la largeur. L’ambre accompagne la lecture et les repères de temps. Le décor se fond dans la fenêtre.',
    trade: 'À privilégier pour regarder un film le soir. Le contraste des textes est à vérifier sur chaque affiche.' },
  { id: 'folio', name: 'Folio', dark: false, palette: ['#B43B24','#F6F2E9','#D5C9B6','#28231F'],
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
document.addEventListener('click',event=>{
  const button=event.target.closest('button[data-cmd]');
  if(button) compare(button.dataset.cmd);
});
