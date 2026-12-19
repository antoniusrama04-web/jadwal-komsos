// Netlify Function: kirim notifikasi "kamu ditugaskan" ke petugas yang BARU
// ditugaskan di kartu Tim Media (tahap 3). Hanya PJ (editor) atau PJ Tim Media yang
// boleh memanggil. Memakai lib/tokens.js yang sama dengan notifikasi lain (satu
// orang = satu perangkat, tidak dobel).
const admin = require('firebase-admin');
const { kirimNotifikasi } = require('./lib/tokens');

if (!admin.apps.length) {
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
}
const db = admin.firestore();
const res = (code, obj) => ({ statusCode: code, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return res(405, { error: 'Metode tidak didukung.' });
  let uid;
  try {
    const t = (event.headers.authorization || event.headers.Authorization || '').replace(/^Bearer /, '');
    uid = (await admin.auth().verifyIdToken(t)).uid;
  } catch (e) { return res(401, { error: 'Sesi login tidak valid. Login ulang.' }); }

  try {
    const caller = (await db.collection('komsos-users').doc(uid).get()).data() || {};
    if (!(caller.role === 'editor' || caller.pjTimMedia === true)) {
      return res(403, { error: 'Hanya PJ yang boleh mengirim notifikasi tugas dokumentasi.' });
    }
    const body = JSON.parse(event.body || '{}');
    const kartuId = String(body.kartuId || '');
    const ids = new Set((Array.isArray(body.petugasIds) ? body.petugasIds : [])
      .filter((x) => typeof x === 'string').slice(0, 20));
    if (!kartuId || ids.size === 0) return res(200, { terkirim: 0, pesan: 'Tidak ada yang perlu diberi tahu.' });

    const kartu = (await db.collection('komsos-media').doc(kartuId).get()).data();
    if (!kartu) return res(404, { error: 'Kartu tidak ditemukan.' });

    const usersSnap = await db.collection('komsos-users').get();
    const pilih = [];
    usersSnap.forEach((doc) => { if (ids.has((doc.data() || {}).petugasId)) pilih.push(doc); });
    if (pilih.length === 0) return res(200, { terkirim: 0, pesan: 'Belum ada akun yang terhubung ke petugas tersebut.' });

    const hasil = await kirimNotifikasi({
      admin,
      messaging: admin.messaging(),
      usersSnap: { forEach: (cb) => pilih.forEach(cb) },
      pesan: {
        notification: {
          title: 'Tugas dokumentasi: ' + (kartu.kegiatan || ''),
          body: 'Kamu ditugaskan pada ' + (kartu.tanggal || '') + '. Buka Tim Media untuk konfirmasi Bisa atau Tidak bisa.',
        },
        android: { notification: { channelId: 'komsos-pengingat' } },
        webpush: { notification: { requireInteraction: true, tag: 'media-' + kartuId } },
      },
    });
    console.log('[media-notif]', kartuId, JSON.stringify(hasil));
    return res(200, hasil);
  } catch (e) { return res(500, { error: e.message }); }
};
