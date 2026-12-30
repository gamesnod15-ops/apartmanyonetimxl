# Apartman Yönetim

Aidat, arıza, kargo, duyuru, anket ve toplantı takibi için Next.js PWA. Veriler PostgreSQL'de tutulur.

## Ortam değişkenleri

| Ad | Açıklama |
| --- | --- |
| `DATABASE_URL` veya `POSTGRES_URL` | PostgreSQL bağlantısı. Vercel'de Neon ya da Supabase bağlandığında otomatik eklenir. |
| `SETUP_CODE` | İlk yönetici hesabını açmak için gereken gizli kod. |

Tablolar uygulama ilk açıldığında kendiliğinden oluşur. Ardından `/kurulum` sayfasından ilk yönetici hesabı açılır. Yönetici oluşunca bu sayfa kapanır.

## Yerelde çalıştırma

```bash
npm install
export DATABASE_URL=postgres://postgres@localhost:5432/apartman
npm run db:seed   # isteğe bağlı: örnek veriler (yalnızca yerel ve boş veritabanında çalışır)
npm run dev
```

Örnek hesaplar: `ahmet@apartman.com` ve `yonetim@apartman.com`, şifre `1234`.

## Yapı

- `app/api`: oturum, veri okuma ve işlem uçları
- `app/lib/server/actions.ts`: tüm işlemler ve yetki kontrolleri
- `app/lib/server/state.ts`: kullanıcının görebileceği veriler
- `app/lib/server/schema.ts`: veritabanı tabloları
- `app/lib/store.tsx`: arayüzün kullandığı istemci tarafı
