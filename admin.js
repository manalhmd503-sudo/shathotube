const $ = s => document.querySelector(s);
const cfg = window.SHATHA_CONFIG.firebase;
firebase.initializeApp(cfg);
const auth = firebase.auth(), db = firebase.firestore();
// تطبيق ثانوي: إنشاء الحساب ما يطلّع المشرفة من جلستها
const maker = firebase.initializeApp(cfg, 'maker').auth();
const NAMES = {trial:'تجربة ٣ أيام', month:'شهر', year:'سنة'};
const say = t => $('#msg').textContent = t;
const date = d => d.toLocaleDateString('ar-SA-u-ca-gregory');

function addTo(from, plan){
  const d = new Date(from);
  if (plan === 'trial') { d.setDate(d.getDate() + 3); return d; }
  const day = d.getDate();
  d.setMonth(d.getMonth() + (plan === 'year' ? 12 : 1));
  if (d.getDate() !== day) d.setDate(0);   // مثلاً ٣١ يناير + شهر = آخر فبراير
  return d;
}
async function refresh(){
  const rows = (await db.collection('subs').get()).docs;
  $('#list').replaceChildren(...rows.map(doc => {
    const s = doc.data(), end = s.expires.toDate(), on = end > new Date();
    const el = document.createElement('div'); el.className = 'item';
    const t = document.createElement('p');
    t.textContent = `${s.email} · ${NAMES[s.plan]} · ${on ? 'ينتهي' : 'منتهي من'} ${date(end)}`;
    const bar = document.createElement('div');
    for (const [plan, label] of [['month','+ شهر'], ['year','+ سنة'], ['stop','إيقاف']]) {
      const b = document.createElement('button'); b.textContent = label; if (plan === 'stop') b.className = 'ghost';
      b.onclick = async () => {
        if (plan === 'stop' && !confirm(`إيقاف اشتراك ${s.email}؟`)) return;
        const now = new Date();
        // التجديد قبل الانتهاء يضاف فوق المتبقي، وبعده يبدأ من اليوم
        const change = plan === 'stop' ? {expires: now}
          : {plan, start: now, expires: addTo(end > now ? end : now, plan)};
        try { await doc.ref.update(change); say(''); refresh(); } catch { say('ما تم التعديل.'); }
      };
      bar.append(b);
    }
    el.append(t, bar); return el;
  }));
}
$('#login').onsubmit = async e => {
  e.preventDefault(); say('');
  try { await auth.signInWithEmailAndPassword($('#email').value.trim(), $('#pass').value); }
  catch { say('ما تم الدخول.'); }
};
$('#create').onsubmit = async e => {
  e.preventDefault(); say('');
  const name = $('#nemail').value.trim().toLowerCase(), plan = $('#plan').value;
  if (!name.includes('@') && !/^[a-z0-9._-]{3,30}$/.test(name)) return say('اسم المستخدم: ٣ خانات أو أكثر، حروف إنجليزية وأرقام بدون مسافات.');
  const email = name.includes('@') ? name : name + '@user.shathotube.web.app';
  try {
    await maker.setPersistence(firebase.auth.Auth.Persistence.NONE);
    const {user} = await maker.createUserWithEmailAndPassword(email, $('#npass').value);
    const now = new Date();
    await db.collection('subs').doc(user.uid).set({email: name, plan, start: now, expires: addTo(now, plan)});
    await maker.signOut();
    $('#create').reset(); say('تمت الإضافة والتفعيل.'); refresh();
  } catch (err) {
    say({'auth/email-already-in-use':'الاسم مسجل من قبل. جدديه من قائمة المشتركين.',
         'auth/admin-restricted-operation':'إنشاء الحسابات مقفل من Firebase.'}[err.code] || 'ما تمت الإضافة.');
  }
};
$('#out').onclick = () => auth.signOut();
auth.onAuthStateChanged(async u => {
  const ok = u && (await db.collection('admins').doc(u.uid).get()).exists;
  if (u && !ok) { say('هذا الحساب ما له صلاحية إدارة.'); return auth.signOut(); }
  $('#login').hidden = !!ok; $('#panel').hidden = !ok;
  if (ok) refresh();
});
