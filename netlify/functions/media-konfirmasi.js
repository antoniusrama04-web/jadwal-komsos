// Netlify Function: konfirmasi Bisa / Tidak bisa oleh petugas Tim Media (tahap 3).
// Petugas hanya boleh mengubah statusnya SENDIRI, dan hanya di kartu & peran tempat
// dia tercatat. Dicek di server, bukan di browser.
// Kalau petugas menekan "Tidak bisa", PJ Media (pjTimMedia) dan semua editor diberi notifikasi.
const admin = require('firebase-admin');
const { kirimNotifikasi } = require('./lib/tokens');

const LABEL_PERAN = {
  videographer: 'Videographer',
  photo1: 'Photographer 1',
  photo2: 'Photographer 2',
  sortir: 'Sortir & Upload Canva',
  edit: 'Edit',
};

if (!admin.apps.length) {
  admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)) });
}
const db = admin.firestore();
const res = (code, obj) => ({ statusCode: code, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });

// Penerima: akun PJ Media (pjTimMedia === true) dan semua akun editor. Orang yang menolak
// sendiri tidak dikirimi (dia sudah tahu).
async function kabarkanPenolakan({ uid, info, alasan, kartuId }) {
  const usersSnap = await db.collection('komsos-users').get();
  const pilih = [];
  usersSnap.forEach((doc) => {
    const u = doc.data() || {};
    if (doc.id !== uid && (u.role === 'editor' || u.pjTimMedia === true)) pilih.push(doc);
  });
  if (pilih.length === 0) return;
  const hasil = await kirimNotifikasi({
    admin,
    messaging: admin.messaging(),
    usersSnap: { forEach: (cb) => pilih.forEach(cb) },
    pesan: {
      notification: {
        title: 'Tidak bisa: ' + info.nama + ' (' + info.peran + ')',
        body: info.kegiatan + ', ' + info.tanggal + '. Alasan: ' + alasan,
      },
      android: { notification: { channelId: 'komsos-pengingat' } },
      webpush: { notification: { requireInteraction: true, tag: 'media-tolak-' + kartuId } },
    },
  });
  console.log('[media-konfirmasi] penolakan', kartuId, JSON.stringify(hasil));
}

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
    let info = null; // dipakai untuk isi notifikasi penolakan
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
      info = { kegiatan: d.kegiatan || '', tanggal: d.tanggal || '', peran: LABEL_PERAN[kode] || kode, nama: orang.nama || user.nama || 'Petugas' };
    });

    // Notifikasi penolakan. Kalau gagal, konfirmasi tetap tersimpan (tidak ikut gagal).
    if (aksi === 'tidak' && info) {
      try { await kabarkanPenolakan({ uid, info, alasan, kartuId }); }
      catch (e) { console.error('[media-konfirmasi] notifikasi penolakan gagal', e.message); }
    }
    return res(200, { ok: true });
  } catch (e) { return res(400, { error: e.message }); }
};
