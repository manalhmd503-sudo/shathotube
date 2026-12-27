const CFG = window.SHATHA_CONFIG || {};
const DEMO = !CFG.firebase || !CFG.youtubeKey;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DEFAULT_WORDS = ['موسيقى','موسيقي','اغنية','أغاني','كليب','شيلة','عزف','music','song','remix','lyrics','مكياج','ميكب','makeup','فتاة','فتيات','بنات','نساء'];
// كلمات ثابتة تنطبق على الجميع فوق كلمات المستخدم
const BASE_WORDS = ['بنت','امرأة','المرأة','نساء','حريم','سيدة','سيدات','عروس','فستان','فساتين','عباية','عبايات','أزياء','موضة','ماما','زوجتي','ميك اب','مكياج','تسريحة','بشرتي','فلوق','رقص','girl','woman','women','lady','bride','fashion','beauty','skincare','vlog','dance'];
const blank = () => ({channels:[], words:[...DEFAULT_WORDS], hidden:[], blocked:[], noimg:[], accepted:false, lastVisit:0});
let expiresAt = Infinity, user = null, data = blank(), view = 'feed', feed = null, since = 0, list = {}, db, auth;

const store = {
  get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k,v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const norm = s => String(s||'').toLowerCase().replace(/[\u064B-\u0652\u0640]/g,'').replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي');
const has = (t, words) => { const n = norm(t); return words.some(w => w && n.includes(norm(w))); };
const badText = t => has(t, data.words);
const allowed = v => v.category !== '10' && !data.hidden.includes(v.id) && !data.blocked.includes(v.channelId) && !has(`${v.title} ${v.channel}`, BASE_WORDS) && !badText(`${v.title} ${v.desc} ${v.channel}`);

/* ---------- يوتيوب ---------- */
async function yt(path, params){
  const q = new URLSearchParams({...params, key: CFG.youtubeKey});
  const r = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${q}`);
  const j = await r.json();
  if (!r.ok) throw new Error(/quota/i.test(j.error?.errors?.[0]?.reason) ? 'خلص حد اليوم من يوتيوب، جرب بكرة.' : 'تعذر الاتصال بيوتيوب.');
  return j;
}
// يجيب التصنيف والوصف الكامل عشان نستبعد تصنيف الموسيقى
async function details(ids){
  if (!ids.length) return [];
  const j = await yt('videos', {part:'snippet,status', id: ids.join(',')});
  return j.items.filter(i => i.status.embeddable).map(i => ({
    id:i.id, title:i.snippet.title, desc:i.snippet.description, channel:i.snippet.channelTitle,
    channelId:i.snippet.channelId, date:i.snippet.publishedAt, category:i.snippet.categoryId,
    thumb:i.snippet.thumbnails.medium?.url }));
}
async function channelVideos(c){
  const key = 'sh_c_' + c.id, hit = store.get(key);
  if (hit && Date.now() - hit.at < 30*60e3) return hit.v;
  const j = await yt('playlistItems', {part:'contentDetails', playlistId:c.uploads, maxResults:50});
  const v = await details(j.items.map(i => i.contentDetails.videoId));
  store.set(key, {at:Date.now(), v});
  return v;
}
async function findChannel(input){
  const s = decodeURIComponent(input.trim());
  const id = s.match(/(UC[\w-]{22})/)?.[1];
  const handle = s.match(/@([^\/?\s]+)/)?.[1];
  if (!id && !handle) throw new Error('حط رابط القناة أو معرّفها اللي يبدأ بـ @');
  if (DEMO) return {id: id || 'demo_' + handle, title: handle || 'قناة تجريبية', thumb:'', uploads:''};
  const j = await yt('channels', {part:'snippet,contentDetails', ...(id ? {id} : {forHandle: handle})});
  const c = j.items?.[0];
  if (!c) throw new Error('ما لقيت القناة.');
  return {id:c.id, title:c.snippet.title, thumb:c.snippet.thumbnails.default.url, uploads:c.contentDetails.relatedPlaylists.uploads, at:Date.now()};
}

/* ---------- بيانات تجريبية ---------- */
function demoVideos(channels){
  const t = ['كيف تنظم وقتك في أسبوع الاختبارات','رحلة إلى أعماق البحر','وصفة خبز في البيت','أساسيات التصوير بالجوال','تجربة علمية بسيطة','موسيقى هادئة للمذاكرة'];
  return channels.flatMap((c,i) => t.map((title,k) => ({id:`demo-${c.id}-${k}`, title, desc:'', channel:c.title, channelId:c.id,
    date:new Date(Date.now() - (k*9+i*2+1)*36e5).toISOString(), category:'27', thumb:''})));
}

/* ---------- الحفظ والدخول ---------- */
async function save(){
  if (DEMO) store.set('sh_u_' + user.uid, data);
  else await db.collection('users').doc(user.uid).set(data);
}
async function enter(u){
  user = u; expiresAt = Infinity;
  if (!DEMO) {
    // المشرفة تدخل دائماً، وغيرها لازم اشتراك ساري
    if (!(await db.collection('admins').doc(u.uid).get()).exists) {
      const s = (await db.collection('subs').doc(u.uid).get()).data();
      expiresAt = s ? s.expires.toMillis() : 0;
      if (expiresAt <= Date.now()) return expired();
    }
  }
  const saved = DEMO ? store.get('sh_u_'+u.uid) : (await db.collection('users').doc(u.uid).get()).data();
  data = {...blank(), ...saved};
  // الموافقة إلزامية قبل الاستخدام، حتى مع دخول قوقل
  if (!data.accepted && !$('#agree').checked) { $('#msg').textContent = 'وافق على التنبيه ثم ادخل.'; return leave(); }
  data.accepted = true; since = data.lastVisit; data.lastVisit = Date.now(); await save();
  $('#auth').hidden = true; $('#app').hidden = false; feed = null; go('feed');
}
function expired(){ $('#expired').showModal(); return leave(); }
function leave(){
  if (!DEMO) return auth.signOut();
  store.set('sh_session', null); showAuth();
}
function showAuth(){ user = null; data = blank(); feed = null; $('#view').innerHTML=''; $('#app').hidden = true; $('#auth').hidden = false; closePlayer(); }
async function signIn(){
  const name = $('#email').value.trim(), pass = $('#pass').value;
  // اسم المستخدم بدون @ يتحول لمعرّف داخلي
  const email = name && !name.includes('@') ? name.toLowerCase() + '@user.shathotube.web.app' : name;
  $('#msg').textContent = '';
  if (!$('#agree').checked) return $('#msg').textContent = 'وافق على التنبيه أول.';
  if (!email || pass.length < 6) return $('#msg').textContent = 'اكتب الإيميل وكلمة مرور من ٦ خانات على الأقل.';
  if (DEMO) { const uid = email.toLowerCase(); store.set('sh_session', uid); return enter({uid}); }
  try { await auth.signInWithEmailAndPassword(email, pass); }
  catch { $('#msg').textContent = 'ما تم الدخول. تأكد من اسم المستخدم وكلمة المرور.'; }
}

/* ---------- العرض ---------- */
function cards(videos){
  if (!videos.length) return '<div class="empty">ما فيه مقاطع تنعرض.</div>';
  videos.forEach(v => list[v.id] = v);
  return '<div class="grid">' + videos.map(v => `<article class="card">
    <button class="thumb" data-play="${esc(v.id)}" aria-label="تشغيل ${esc(v.title)}">${v.thumb && !data.noimg.includes(v.channelId) ? `<img loading="lazy" src="${esc(v.thumb)}" alt="">` : ''}
    ${since && Date.parse(v.date) > since ? '<span class="badge">جديد</span>' : ''}</button>
    <div class="body"><h3>${esc(v.title)}</h3><div class="meta">${esc(v.channel)} · ${new Date(v.date).toLocaleDateString('ar-SA-u-ca-gregory')}</div>
    <div class="actions"><button class="ghost" data-hide="${esc(v.id)}">إخفاء المقطع</button><button class="ghost" data-block="${esc(v.channelId)}">حظر القناة</button><button class="ghost" data-noimg="${esc(v.channelId)}">${data.noimg.includes(v.channelId) ? 'رجّع الصور' : 'شيل صور القناة'}</button></div></div></article>`).join('') + '</div>';
}
const hero = (h,p) => `<div class="hero"><h1>${h}</h1><p>${p}</p></div>`;
async function loadFeed(){
  if (feed) return feed;
  let v;
  if (DEMO) v = demoVideos(data.channels);
  else {
    let changed = false;
    for (const [i, c] of data.channels.entries()) if (Date.now() - (c.at || 0) > 25*864e5) {
      data.channels[i] = await findChannel(c.id); changed = true; }
    if (changed) await save();
    v = (await Promise.all(data.channels.map(channelVideos))).flat();
  }
  return feed = v.sort((a,b) => b.date.localeCompare(a.date));
}
async function go(v){
  if (Date.now() >= expiresAt) return expired();
  view = v;
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
  const el = $('#view');
  if (v === 'feed') {
    el.innerHTML = hero('الجديد من قنواتك','الأحدث أول، وبس من القنوات اللي اخترتها.') + '<div id="results"><div class="empty">لحظة...</div></div>';
    if (!data.channels.length) return $('#results').innerHTML = '<div class="empty">ما أضفت قنوات للحين. روح لـ«قنواتي».</div>';
    try { const f = await loadFeed(); if (view === v) $('#results').innerHTML = cards(f.filter(allowed)); }
    catch(e) { if (view === v) $('#results').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  } else if (v === 'search') {
    el.innerHTML = hero('البحث','في قنواتك، أو بحث عام مع الفلتر.') + `<form class="row" id="sform"><input id="q" placeholder="وش تدور؟" required>
      <button value="mine">في قنواتي</button><button value="all" class="peach">بحث عام</button></form>
      <div class="note">البحث العام له حد يومي مشترك. الفلتر ما يضمن خلو المقطع من النساء أو الموسيقى، وإذا طلعت صورة ما تبيها اضغط «شيل صور القناة».</div><div id="results"></div>`;
  } else if (v === 'channels') {
    el.innerHTML = hero('قنواتي','ما يشوفها بالموقع غيرك.') + `<form class="row" id="cform"><input id="curl" dir="ltr" placeholder="https://youtube.com/@channel" required><button>إضافة</button></form><div id="cmsg" role="alert"></div>` +
      (data.channels.map(c => `<div class="chan">${c.thumb && !data.noimg.includes(c.id) ? `<img src="${esc(c.thumb)}" alt="">` : ''}<b>${esc(c.title)}</b><button class="ghost" data-noimg="${esc(c.id)}">${data.noimg.includes(c.id) ? 'رجّع الصور' : 'شيل الصور'}</button><button class="ghost" data-del="${esc(c.id)}">حذف</button></div>`).join('') || '<div class="empty">أضف أول قناة.</div>');
  } else {
    el.innerHTML = hero('الإعدادات','تحكم بالفلتر.') + `<h2>الكلمات المحظورة</h2><p class="meta">كل كلمة مفصولة بفاصلة. أي مقطع فيه واحدة منها ما يطلع.</p>
      <textarea id="words" rows="4">${esc(data.words.join('، '))}</textarea><div class="row"><button id="saveWords">حفظ</button>
      <button class="ghost" id="unhide">إظهار المخفي (${data.hidden.length})</button><button class="ghost" id="unblock">فك حظر القنوات (${data.blocked.length})</button>
      <button class="peach" id="logout">تسجيل خروج</button></div>`;
  }
}
async function search(q, scope){
  const box = $('#results');
  if (badText(q)) return box.innerHTML = '<div class="empty">كلمة البحث من الكلمات المحظورة.</div>';
  box.innerHTML = '<div class="empty">أبحث...</div>';
  try {
    let v;
    if (scope === 'mine') v = (await loadFeed()).filter(x => norm(x.title+' '+x.desc).includes(norm(q)));
    else if (DEMO) v = demoVideos([{id:'pub', title:'قناة عامة تجريبية'}]).filter(x => norm(x.title).includes(norm(q)));
    else {
      const j = await yt('search', {part:'id', q, type:'video', safeSearch:'strict', videoEmbeddable:'true', relevanceLanguage:'ar', maxResults:50});
      v = await details(j.items.map(i => i.id.videoId));
    }
    box.innerHTML = cards(v.filter(allowed));
  } catch(e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

/* ---------- المشغل ---------- */
let ytPlayer;
function play(id){
  $('#player').hidden = false;
  if (DEMO) return $('#frameWrap').innerHTML = '<div class="note">هنا يشتغل المقطع بعد الربط بيوتيوب.</div>';
  $('#frameWrap').innerHTML = '<div id="yt"></div>';
  const make = () => ytPlayer = new YT.Player('yt', {videoId:id, host:'https://www.youtube-nocookie.com',
    playerVars:{rel:0, playsinline:1, autoplay:1},
    events:{onStateChange: e => e.data === 0 && closePlayer()}});   // نقفل عند النهاية عشان ما تطلع اقتراحات
  if (window.YT?.Player) return make();
  window.onYouTubeIframeAPIReady = make;
  const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.append(s);
}
function closePlayer(){ ytPlayer?.destroy?.(); ytPlayer = null; $('#frameWrap').innerHTML=''; $('#player').hidden = true; }

/* ---------- الأحداث ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return;
  const d = b.dataset;
  if (d.v) return go(d.v);
  if (d.play) return play(d.play);
  if (d.hide) { data.hidden.push(d.hide); b.closest('.card').remove(); return save(); }
  if (d.block) { data.blocked.push(d.block); document.querySelectorAll(`[data-block="${CSS.escape(d.block)}"]`).forEach(x => x.closest('.card').remove()); return save(); }
  if (d.noimg) {
    const off = !data.noimg.includes(d.noimg);
    data.noimg = off ? [...data.noimg, d.noimg] : data.noimg.filter(x => x !== d.noimg);
    if (view === 'channels') { await save(); return go('channels'); }
    // نبدّل الصور في مكانها عشان ما تضيع نتائج البحث
    document.querySelectorAll(`[data-noimg="${CSS.escape(d.noimg)}"]`).forEach(x => {
      x.textContent = off ? 'رجّع الصور' : 'شيل صور القناة';
      const t = x.closest('.card').querySelector('.thumb'), v = list[t.dataset.play];
      t.querySelector('img')?.remove();
      if (!off && v.thumb) { const img = document.createElement('img'); img.src = v.thumb; img.alt = ''; t.prepend(img); }
    });
    return save();
  }
  if (d.del) { data.channels = data.channels.filter(c => c.id !== d.del); feed = null; await save(); return go('channels'); }
  if (b.id === 'saveWords') { data.words = $('#words').value.split(/[,،\n]/).map(s => s.trim()).filter(Boolean); await save(); b.textContent = 'تم الحفظ'; }
  if (b.id === 'unhide') { data.hidden = []; await save(); go('settings'); }
  if (b.id === 'unblock') { data.blocked = []; await save(); go('settings'); }
  if (b.id === 'logout') leave();
  if (b.id === 'close') closePlayer();
  if (b.id === 'login') signIn();
});
document.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.id === 'sform') return search($('#q').value.trim(), e.submitter?.value || 'mine');
  if (e.target.id === 'cform') {
    try {
      const c = await findChannel($('#curl').value);
      if (!data.channels.some(x => x.id === c.id)) data.channels.push(c);
      data.blocked = data.blocked.filter(x => x !== c.id); feed = null; await save(); go('channels');
    } catch(err) { $('#cmsg').textContent = err.message; }
  }
});
document.addEventListener('keydown', e => e.key === 'Escape' && closePlayer());

/* ---------- البداية ---------- */
(async () => {
  if (DEMO) {
    $('#demoNote').hidden = false;
    const uid = store.get('sh_session');
    if (uid) { $('#agree').checked = true; return enter({uid}); }
    return showAuth();
  }
  for (const m of ['app','auth','firestore']) await new Promise((ok,no) => {
    const s = document.createElement('script'); s.src = `https://www.gstatic.com/firebasejs/10.12.2/firebase-${m}-compat.js`;
    s.onload = ok; s.onerror = no; document.head.append(s); });
  firebase.initializeApp(CFG.firebase); auth = firebase.auth(); db = firebase.firestore();
  auth.onAuthStateChanged(u => u ? enter(u) : showAuth());
})();
