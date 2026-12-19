// Netlify Function: konfirmasi Bisa / Tidak bisa oleh petugas Tim Media (tahap 3).
// Petugas hanya boleh mengubah statusnya SENDIRI, dan hanya di kartu & peran tempat
// dia tercatat. Dicek di server, bukan di browser.
const admin = require('firebase-admin');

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
    const user = (await db.collection('komsos-users').doc(uid).get()).data() || {};
    if (!user.petugasId) return res(403, { error: 'Akunmu belum terhubung ke data petugas.' });

    const body = JSON.parse(event.body || '{}');
    const aksi = body.aksi;
    const alasan = String(body.alasan || '').trim().slice(0, 200);
    if (aksi !== 'bisa' && aksi !== 'tidak') return res(400, { error: 'Aksi tidak dikenal.' });
    if (aksi === 'tidak' && !alasan) return res(400, { error: 'Alasan wajib diisi.' });
    const kartuId = String(body.kartuId || '');
    const kode = String(body.kode || '');
    if (!kartuId || !kode) return res(400, { error: 'Data kartu tidak lengkap.' });

    const ref = db.collection('komsos-media').doc(kartuId);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error('Kartu tidak ditemukan.');
      const d = snap.data();
      const peran = (d.peran || []).find((x) => x.kode === kode);
      const orang = peran && (peran.petugas || []).find((x) => x.id === user.petugasId);
      if (!orang) throw new Error('Kamu tidak tercatat di peran ini.');
      orang.status = aksi === 'bisa' ? 'terkonfirmasi' : 'ditolak';
      orang.alasan = aksi === 'tidak' ? alasan : '';
      tx.update(ref, { peran: d.peran });
    });
    return res(200, { ok: true });
  } catch (e) { return res(400, { error: e.message }); }
};
