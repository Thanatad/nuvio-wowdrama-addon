# WOW-Drama Addon สำหรับ Nuvio / Stremio

[English](README.md) | **[ไทย](README.th.md)**

Addon ที่ใช้โปรโตคอล Stremio สำหรับดึงรายการซีรี่ย์จาก
[`wow-drama.com`](https://wow-drama.com) มาเล่นใน **Nuvio** หรือ **Stremio**
ตัว addon จะ scrape หน้าเว็บสาธารณะ แปลง player embed เป็น HLS และ proxy
playlist/segment พร้อมใส่ header ที่ CDN ต้นทางต้องการให้

> ⚠️ **ข้อจำกัดความรับผิดชอบ** — ซีรี่ย์และวิดีโอทั้งหมดเป็นลิขสิทธิ์ของ
> เจ้าของสิทธิ์ โปรเจกต์นี้เป็นตัวอย่างเชิงเทคนิค ไม่ได้โฮสต์หรือเก็บวิดีโอ
> ไม่ได้ bypass DRM และไม่มีความเกี่ยวข้องกับ `wow-drama.com`
> ผู้ใช้งานต้องรับผิดชอบการใช้งานและปฏิบัติตามกฎหมาย/ข้อกำหนดของเว็บต้นทางเอง

## ความสามารถ

- **Catalog** — มาใหม่, ซีรี่ย์จีน, ซีรี่ย์เกาหลี, ซีรี่ย์ญี่ปุ่น, ละครไทย
- **ค้นหา** — ค้นหาซีรี่ย์จากช่องค้นหาของ Nuvio/Stremio ได้
- **ข้อมูลซีรี่ย์** — ชื่อ, ปก, เรื่องย่อ, ปี, หมวดหมู่ และรายการตอน
- **รวมเวอร์ชัน** — กลุ่มตอนพากย์ไทยและซับไทยถูกรวมเป็น Season เดียว
  โดยแสดงพากย์ไทยก่อน
- **Fallback ตัวเล่น** — ใช้ตัวเล่นหลักก่อน และจะลอง HD ให้อัตโนมัติ
  เฉพาะเมื่อตัวเล่นหลักล้มเหลว
- **Proxy ที่เข้าใจ HLS** — rewrite URI ทั้ง variant, segment, key, init map
  และ media tag ไม่ใช่แค่บรรทัด playlist ธรรมดา
- **ปรับ segment อัตโนมัติ** — ตัด header PNG ออกจาก MPEG-TS
  แต่ส่ง fMP4, key และไฟล์ไบนารีอื่นผ่านไปโดยไม่ตัดข้อมูล
- **รองรับ Range** — ส่งต่อ `Range` และคืน `206` พร้อม `Content-Range`
- **Catalog เร็ว** — cache แบบ stale-while-revalidate พร้อม prewarm
  เบื้องหลัง หน้าเว็บต้นทางช้าแค่ไหนหมวดหมู่ก็ไม่หาย
- **Cache แบบจำกัดขนาด** — LRU + TTL และกำหนดจำนวน entry สูงสุดได้
- **พร้อมใช้กับ Docker**

## หลักการทำงาน

```text
Nuvio / Stremio
  │  GET /manifest.json
  │  GET /catalog/series/wd-latest.json
  │  GET /meta/series/wd:<base64-slug>.json
  │  GET /stream/series/wd:<base64-slug>:<epId[,epId...]>.json
  ▼
Addon (Node.js + Express)
  ├─ scrape หน้า category / search          → รายการซีรี่ย์
  ├─ scrape หน้า series                     → ข้อมูล, ตอน, nonce
  ├─ POST /wp-admin/admin-ajax.php          → player embed URL
  ├─ GET  /api/v2/stream/<id>               → config ของ player
  ├─ POST /api/tokenplay                    → token สำหรับเล่น
  ├─ GET  /proxy.m3u8?u=...&r=...           → playlist + Referer
  └─ GET  /segment?u=...&r=...              → media segment (ถ้าเปิด)
```

เว็บต้นทางคืน embed URL จากผู้ให้บริการ 2 เจ้า:

- `getplay-cdn.com` — media playlist (`index.m3u8`)
- `ok-hd.com` — master playlist (`playerlist.m3u8`)

Playlist ต้องมี `Referer` จากหน้า embed ไม่งั้นจะได้ `403`
ส่วน segment เป็น MPEG-TS ที่มี header PNG ต่ออยู่ข้างหน้า
player ส่วนใหญ่จะข้าม header นี้ได้เอง ถ้า player ที่ใช้เล่นไม่ได้
ให้เปิด `PROXY_SEGMENTS=1`

## สิ่งที่ต้องมี

- Node.js **18 ขึ้นไป**
- npm
- การเชื่อมต่ออินเทอร์เน็ตไปยัง `wow-drama.com` และ CDN ของ player
- แอป Nuvio หรือ Stremio

## เริ่มใช้งาน

```bash
git clone https://github.com/Thanatad/nuvio-wowdrama-addon.git
cd nuvio-wowdrama-addon
npm install
cp .env.example .env   # ไม่บังคับ — ตัว addon โหลด .env ให้อัตโนมัติ
npm start
```

addon จะเริ่มที่ `http://localhost:3000`

เปิด URL ต่อไปนี้เพื่อตรวจสอบ:

- Manifest: <http://localhost:3000/manifest.json>
- Catalog: <http://localhost:3000/catalog/series/wd-latest.json>
- Health: <http://localhost:3000/health>

## ติดตั้งใน Nuvio / Stremio

1. รัน addon ในเครื่องที่แอปเข้าถึงได้:
   - วง LAN เดียวกัน: `http://<LAN-IP>:3000/manifest.json`
   - เซิร์ฟเวอร์สาธารณะ: `https://addon.example.com/manifest.json`
2. เปิด **Nuvio → Addons → Add addon** (หรือ **Stremio → Addons**)
3. วาง URL ของ `manifest.json`
4. เปิดหน้า Discover/Catalog จะเห็น 5 หมวด:
   มาใหม่, ซีรี่ย์จีน, ซีรี่ย์เกาหลี, ซีรี่ย์ญี่ปุ่น และละครไทย

> เมื่ออัปเดต addon ให้ลบ addon เดิมออกแล้วเพิ่มใหม่ในแอป
> เพื่อล้าง metadata และ stream URL ที่ cache ไว้

## ตั้งค่า

คัดลอก `.env.example` เป็น `.env` แล้วแก้ค่า ตัว addon โหลดไฟล์นี้ผ่าน
`dotenv` ให้อัตโนมัติ

| ตัวแปร | ค่าเริ่มต้น | ความหมาย |
|---|---|---|
| `PORT` | `3000` | พอร์ตของ addon |
| `PUBLIC_URL` | มาจาก request | URL สาธารณะ เช่น `https://addon.example.com` ควรตั้งเมื่ออยู่หลัง reverse proxy |
| `PROXY_SEGMENTS` | ปิด | ตั้งเป็น `1` เพื่อ proxy ทุก segment เปลือง bandwidth มากขึ้น แต่ช่วย player ที่ข้าม header PNG ไม่ได้ |
| `CACHE_MAX` | `500` | จำนวน cache entry สูงสุดในหน่วยความจำ entry ที่หมดอายุหรือถูกใช้น้อยสุดจะถูกไล่ออก |
| `UPSTREAM_TIMEOUT_MS` | `45000` | เวลารอเว็บต้นทางสูงสุดต่อคำขอ เพราะเว็บใช้เวลาสร้างหน้าได้ 20-30 วินาที |
| `CACHE_TTL_MS` | `600000` | อายุข้อมูล catalog/meta ที่ถือว่า fresh (10 นาที) |
| `CACHE_STALE_MS` | `604800000` | ระยะเวลาที่เสิร์ฟข้อมูลเก่าระหว่าง refresh (7 วัน) |
| `WARM_INTERVAL_MS` | `300000` | รอบ prewarm/refresh catalog เบื้องหลัง `0` = ปิด |
| `UA` | Chrome UA | User-Agent ที่ใช้ยิงเว็บต้นทาง |

## Docker

```bash
docker build -t wowdrama-addon .
docker run -d --name wowdrama \
  -p 3000:3000 \
  -e PUBLIC_URL=https://addon.example.com \
  wowdrama-addon
```

### Reverse proxy (Caddy)

```caddyfile
addon.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

แนะนำให้ตั้ง `PUBLIC_URL` เป็นโดเมนจริง เพราะ URL ของ playlist และ segment
proxy ถูกสร้างจากค่านี้

## รันเป็น systemd service (Linux)

มีตัวอย่าง unit อยู่ใน [`deploy/wow-drama.service`](deploy/wow-drama.service)
แก้ `User` และ `WorkingDirectory` ให้ตรงกับเครื่องของคุณ แล้วรัน:

```bash
sudo cp deploy/wow-drama.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now wow-drama
sudo journalctl -u wow-drama -f
```

unit นี้จำกัดหน่วยความจำไว้ 512 MB ซึ่งเพียงพอสำหรับ cache ของ catalog
ถ้าโปรเซสถูกฆ่าเพราะหน่วยความจำเต็ม cache จะหายไป
และคำขอแรกหลังรีสตาร์ทจะช้าอีกครั้ง

## API endpoints

| Endpoint | ใช้ทำอะไร |
|---|---|
| `GET /manifest.json` | manifest ของ addon |
| `GET /catalog/series/:id.json` | catalog แบบไม่แบ่งหน้า |
| `GET /catalog/series/:id/skip=:n.json` | catalog แบบแบ่งหน้า |
| `GET /catalog/series/:id/search=:q.json` | ค้นหา |
| `GET /meta/series/:id.json` | ข้อมูลซีรี่ย์และรายการตอน |
| `GET /stream/series/:id.json` | stream ที่เล่นได้ของตอนนั้น |
| `GET /proxy.m3u8?u=...&r=...` | proxy playlist |
| `GET /segment?u=...&r=...` | proxy media segment |
| `GET /health` | health check |

ID ถูกเข้ารหัสด้วย base64url:

- ซีรี่ย์: `wd:<base64url(slug)>`
- ตอน: `wd:<base64url(slug)>:<epId>`
- ตอนที่รวมเวอร์ชัน: `wd:<base64url(slug)>:<epId1>,<epId2>`

รูปแบบสุดท้ายทำให้ตอนเดียวมีทั้งพากย์ไทยและซับไทย โดยไม่ต้องสร้าง Season 2

## โครงสร้างโปรเจกต์

```text
nuvio-wowdrama-addon/
├─ server.js              # Express routes, cache, playlist/segment proxy
├─ lib/
│  ├─ manifest.js         # manifest.json + PAGE_SIZE
│  ├─ wow.js              # scraper: catalog / series / player URL
│  ├─ resolver.js         # getplay / ok-hd embed → m3u8
│  ├─ http.js             # fetch helpers + browser-like headers
│  ├─ hls.js              # rewrite playlist และ URI ใน tag
│  ├─ segment.js          # ปรับ TS/PNG/fMP4/key
│  └─ ids.js              # แปลง slug ↔ addon ID (base64url)
├─ test/
│  ├─ smoke.mjs           # smoke test แบบ end-to-end
│  └─ cache.test.mjs      # unit test ของ cache
├─ deploy/
│  └─ wow-drama.service   # ตัวอย่าง systemd unit
├─ Dockerfile
├─ .env.example
└─ package.json
```

## ทดสอบ

เริ่ม server ก่อน แล้วรัน:

```bash
node test/smoke.mjs
```

ถ้าต้องการทดสอบกับ host อื่น:

```bash
BASE=http://192.168.1.10:3000 node test/smoke.mjs
```

smoke test นี้เรียกเว็บต้นทางจริง จึงต้องมีอินเทอร์เน็ต
และอาจพังได้ถ้า `wow-drama.com` เปลี่ยน HTML หรือ player API

## ทำไมโหลดครั้งแรกช้า?

`wow-drama.com` ถูกให้บริการผ่าน Cloudflare ด้วย `cache-control: no-cache`
และ `cf-cache-status: DYNAMIC` ทุกคำขอ HTML จึงวิ่งไปที่ origin ตรง ๆ
และใช้เวลาตั้งแต่ 0.5 วินาทีไปจนถึง 25 วินาที เมื่อ Nuvio โหลด 5 หมวดพร้อมกัน
บางคำขอจึง timeout และหมวดหมู่ดูเหมือนมาไม่ครบ

addon แก้ฝั่งเราแบบนี้:

- prewarm catalog ตอนเริ่มทำงาน และ refresh ทุก 5 นาที
- cache แบบ stale-while-revalidate ตอบข้อมูลล่าสุดทันที
  แล้วค่อยไปดึงข้อมูลใหม่เบื้องหลัง
- คำขอไปเว็บต้นทาง timeout 45 วินาที และ retry หนึ่งครั้งเมื่อเน็ตสะดุด

คำขอแรกหลังเพิ่งเริ่มระบบอาจยังช้าอยู่ แต่เมื่อ prewarm เบื้องหลังเสร็จ
catalog และ metadata จะตอบทันที นี่เป็นการชดเชยความช้าของเว็บต้นทาง
ซึ่ง addon ไปแก้ที่ต้นทางไม่ได้

## หมายเหตุ / ข้อจำกัด

- **Playlist ต้องมี Referer** จึงต้อง proxy ผ่าน addon
- **Token มีอายุประมาณ 1 ชั่วโมง** ถ้าเปิดค้างไว้นานแล้วเล่นต่อไม่ได้
  ให้เปิดตอนนั้นใหม่
- **Segment เป็น TS ที่มี header PNG** — HLS.js และ ExoPlayer/Media3
  มักข้ามได้เอง ถ้า player ที่ใช้เล่นไม่ได้ให้เปิด `PROXY_SEGMENTS=1`
- **เว็บต้นทางอาจเปลี่ยนโครงสร้าง** — selector อยู่ใน `lib/wow.js`
  ส่วน API ของ player อยู่ใน `lib/resolver.js`
- addon นี้ไม่โฮสต์วิดีโอและไม่ bypass DRM เป็นเพียงตัว scrape
  และจัดรูปแบบลิงก์สาธารณะเท่านั้น

## เพิ่มหมวดหมู่

เพิ่มรายการใน `CATALOGS` ที่ `lib/wow.js` และเพิ่ม `catalog(...)`
ใน `lib/manifest.js` โดย `id` ต้องขึ้นต้นด้วย `wd-`
และ `path` ต้องเป็น path ของ category บนเว็บต้นทาง

## License

โปรเจกต์นี้ยังไม่ได้ประกาศ license อย่างเป็นทางการ โค้ดเผยแพร่เพื่อการศึกษา
และการใช้งานส่วนตัว ส่วนซีรี่ย์และวิดีโอยังเป็นลิขสิทธิ์ของเจ้าของสิทธิ์
