# Smart KS — Free Multi-Platform IPTV Player

Smart KS is a 100% free, 24/7 cloud-paired IPTV media player supporting **Android TV / Box / Fire TV**, **Samsung Tizen**, **LG webOS**, and **any Web Browser**.

## Features
- **QR Code & 6-Char Pairing (`/tv` & `/mylist`)**: Pair any TV in seconds without typing URLs on a remote.
- **Server-Side M3U & Xtream Codes Parser (`/api/m3u`)**: Offloads heavy 20,000+ channel playlists from low-RAM TVs.
- **10-Foot TV Player UI (`/tv`)**: Full D-Pad (`↑`/`↓`) remote support, Live TV / Movies / Series tabs, Favorites, Search, and HLS.js playback.
- **24/7 Download Hub (`/downloads`)**: Ready for GitHub Releases, Samsung USB (`userwidget`), and LG webOS.

## Deploy 24/7 for Free (GitHub + Vercel)
1. Push this repository to your GitHub account.
2. Import the repository at [vercel.com/new](https://vercel.com/new) (Free Hobby tier).
3. Your site, API, pairing portal (`/mylist`), and TV player (`/tv`) are live 24/7!
4. Update `SMART_KS_URL` in `platforms/samsung-tizen/index.html` and `platforms/lg-webos/index.html` with your live URL.

## Local Development
```bash
npm install
npm run dev
```
