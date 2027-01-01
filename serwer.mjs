// Łączy TikTok LIVE z grą. Lokalnie: node serwer.mjs twoj_nick
// Na Render: nick w zmiennej środowiskowej TIKTOK_NICK
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { WebSocketServer, WebSocket } from 'ws';
import { TikTokLiveConnection, WebcastEvent } from 'tiktok-live-connector';

const nick = (process.argv[2] || process.env.TIKTOK_NICK || '').replace('@', '').trim();
if (!nick) { console.log('Podaj nick: node serwer.mjs twoj_nick (albo ustaw TIKTOK_NICK)'); process.exit(1); }
const PORT = process.env.PORT || 8787;
const HOST = process.env.PORT ? '0.0.0.0' : '127.0.0.1'; // Render ustawia PORT

const serwer = http.createServer(async (req, res) => {
  if (req.url.startsWith('/img?')) { // zdjęcia profilowe dla gry 3D (tylko z serwerów TikToka)
    try {
      const u = new URL(new URLSearchParams(req.url.slice(5)).get('u'));
      if (u.protocol !== 'https:' || !/\.(tiktokcdn|tiktokcdn-us|tiktokcdn-eu)\.com$/.test(u.hostname)) throw new Error('adres');
      const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(5000) });
      const typ = r.headers.get('content-type') || '';
      if (!r.ok || !typ.startsWith('image/')) throw new Error('obraz');
      res.writeHead(200, { 'Content-Type': typ, 'Cache-Control': 'max-age=3600' });
      return res.end(Buffer.from(await r.arrayBuffer()));
    } catch { res.writeHead(404); return res.end(); }
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(await readFile(new URL(req.url.startsWith('/3d') ? './strzelanka.html' : './roboty.html', import.meta.url)));
});
const wss = new WebSocketServer({ server: serwer });
serwer.listen(PORT, HOST, () => console.log(`Gra działa na porcie ${PORT}`));

let pokoj = ''; // ID bieżącego live, żeby gra wiedziała, kiedy zerować ranking
wss.on('connection', k => { if (pokoj) k.send(JSON.stringify({ typ: 'live', pokoj })); });
const wyslij = m => { for (const k of wss.clients) if (k.readyState === WebSocket.OPEN) k.send(JSON.stringify(m)); };
const gracz = u => ({
  id: u?.displayId || u?.uniqueId,
  nazwa: u?.nickname,
  zdjecie: u?.avatarThumb?.urlList?.[0] || u?.profilePicture?.url?.[0]
});

const live = new TikTokLiveConnection(nick, { processInitialData: false });
live.on(WebcastEvent.CHAT, d => {
  const tekst = d.content ?? d.comment;
  console.log('czat:', gracz(d.user).id, tekst);
  wyslij({ typ: 'czat', ...gracz(d.user), tekst });
});
live.on(WebcastEvent.LIKE, d => wyslij({ typ: 'lajki', ...gracz(d.user), ile: Number(d.count ?? d.likeCount) || 1 }));
live.on(WebcastEvent.GIFT, d => {
  const roza = String(d.giftId) === '5655' || d.gift?.name === 'Rose';
  const seria = (d.gift?.type ?? d.giftType) === 1 && !d.repeatEnd; // czekamy na koniec serii
  if (roza && !seria) wyslij({ typ: 'roza', ...gracz(d.user), ile: Number(d.repeatCount) || 1 });
  const nazwaPrezentu = d.gift?.name || d.giftName;
  const serduszko = String(d.giftId) === '5487' || nazwaPrezentu === 'Finger Heart';
  if (serduszko && !seria) wyslij({ typ: 'tarcza', ...gracz(d.user), ile: Number(d.repeatCount) || 1 });
  const paczek = String(d.giftId) === '5879' || nazwaPrezentu === 'Doughnut';
  const panda = /^panda$/i.test(nazwaPrezentu || '');
  if ((paczek || panda) && !seria) wyslij({ typ: paczek ? 'paczek' : 'panda', ...gracz(d.user), ile: Number(d.repeatCount) || 1 });
  if (!roza && !serduszko && !paczek && !panda && !seria) wyslij({ typ: 'prezent', ...gracz(d.user), ile: Number(d.repeatCount) || 1, monety: Number(d.gift?.diamondCount ?? d.diamondCount) || 1 });
});

let czeka = false;
function ponow() { if (czeka) return; czeka = true; setTimeout(() => { czeka = false; polacz(); }, 30000); }
async function polacz() {
  try { const s = await live.connect(); pokoj = String(s?.roomId || ''); if (pokoj) wyslij({ typ: 'live', pokoj }); console.log('Połączono z live @' + nick); }
  catch (e) { console.log('Nie połączono (czy live już trwa?). Ponawiam za 30 s.', e.message); ponow(); }
}
live.on('disconnected', () => { console.log('Rozłączono z live.'); ponow(); });
live.on('error', e => console.log('Błąd:', e?.info || e?.message || e));
polacz();
