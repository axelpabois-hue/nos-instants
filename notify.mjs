// Lancé toutes les 15 minutes par GitHub Actions.
// Tire au sort l'heure du jour (secrète) et envoie la notification une seule fois.
import admin from 'firebase-admin';

const sa = JSON.parse(process.env.FIREBASE_SA || '{}');
if (!sa.private_key) { console.error('Secret FIREBASE_SA manquant ou invalide.'); process.exit(1); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();

// Date et heure à Paris
const parts = Object.fromEntries(
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date()).map(p => [p.type, p.value])
);
const date = `${parts.year}-${parts.month}-${parts.day}`;
const now = Number(parts.hour) * 60 + Number(parts.minute);

// Heure surprise entre 9h00 et 21h30, imprévisible sans la clé secrète.
function moment(day) {
  let h = 2166136261;
  for (const c of day + (sa.private_key_id || '')) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return 9 * 60 + ((h >>> 0) % (12 * 60 + 31));
}

async function send(title, body) {
  const snap = await db.collection('tokens').get();
  const tokens = snap.docs.map(d => d.id);
  if (!tokens.length) { console.log('Aucun appareil inscrit aux notifications.'); return; }
  const res = await admin.messaging().sendEachForMulticast({
    tokens,
    data: { title, body },
    webpush: { headers: { Urgency: 'high', TTL: '3600' } }
  });
  console.log(`Notification envoyée à ${res.successCount}/${tokens.length} appareil(s).`);
  const dead = ['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'];
  await Promise.all(res.responses.map((r, i) => {
    if (r.error) console.log('Échec :', r.error.code);
    return r.error && dead.includes(r.error.code) ? db.collection('tokens').doc(tokens[i]).delete() : null;
  }));
}

if (process.env.TEST === 'true') {
  await send('Nos instants (test)', 'Les notifications marchent !');
  process.exit(0);
}

// On ne publie pas l'heure prévue dans les journaux : le dépôt est public.
if (now < moment(date) || now > 23 * 60) { console.log('Pas encore l\'heure.'); process.exit(0); }

const ref = db.collection('days').doc(date);
const fire = await db.runTransaction(async t => {
  const s = await t.get(ref);
  if (s.exists && s.data().sentAt) return false;
  t.set(ref, { sentAt: Date.now() }, { merge: true });
  return true;
});
if (fire) await send('⚡ C\'est l\'heure !', '3 minutes pour montrer ce que tu fais.');
else console.log('Déjà envoyée aujourd\'hui.');
process.exit(0);
