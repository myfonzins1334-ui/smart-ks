package app.smartks.tv;

import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.zip.GZIPInputStream;

/**
 * Lightweight zero-dependency HTTP client for Smart KS cloud APIs & APK Auto-Updater.
 */
public final class ApiClient {
    public static final String BASE_URL = "https://smart-ks.vercel.app";

    public static final class PlaylistResult {
        public final List<Channel> channels;
        public final List<String> groups;

        public PlaylistResult(List<Channel> channels, List<String> groups) {
            this.channels = channels;
            this.groups = groups;
        }
    }

    public static final class VersionInfo {
        public final String version;
        public final int versionCode;
        public final String androidApkUrl;
        public final String notes;

        public VersionInfo(String version, int versionCode, String androidApkUrl, String notes) {
            this.version = version;
            this.versionCode = versionCode;
            this.androidApkUrl = androidApkUrl;
            this.notes = notes;
        }
    }

    public interface DownloadProgressListener {
        void onProgress(int percent);
    }

    public static JSONObject registerDevice(String mac) throws Exception {
        JSONObject payload = new JSONObject();
        payload.put("mac", mac);
        return requestJson("POST", BASE_URL + "/api/pair", payload.toString());
    }

    public static JSONObject getDeviceStatus(String mac) throws Exception {
        String encoded = URLEncoder.encode(mac, "UTF-8");
        return requestJson("GET", BASE_URL + "/api/pair?mac=" + encoded, null);
    }

    public static VersionInfo fetchLatestVersion() throws Exception {
        JSONObject res = requestJson("GET", BASE_URL + "/api/version", null);
        JSONObject downloads = res.optJSONObject("downloads");
        String apkUrl = downloads != null ? downloads.optString("android", "") : "";
        String notes = res.optString("notes", "Ultra-low latency streaming & performance improvements.");
        return new VersionInfo(
                res.optString("version", "2.0.10"),
                res.optInt("versionCode", 20010),
                apkUrl,
                notes
        );
    }

    public static File downloadFile(String urlStr, File destFile, DownloadProgressListener listener) throws Exception {
        String current = urlStr;
        for (int hops = 0; hops < 5; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(25000);
            conn.setRequestProperty("User-Agent", "SmartKS-Android/2.0.10");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new Exception("Empty redirect");
                current = loc;
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new Exception("Download HTTP " + code);
            }
            String lenHeader = conn.getHeaderField("Content-Length");
            long totalBytes = -1;
            if (lenHeader != null) {
                try {
                    totalBytes = Long.parseLong(lenHeader.trim());
                } catch (Exception ignored) {
                }
            }
            long receivedBytes = 0;
            int lastPct = -1;
            try (InputStream is = conn.getInputStream();
                 FileOutputStream fos = new FileOutputStream(destFile)) {
                byte[] buf = new byte[16384];
                int n;
                while ((n = is.read(buf)) != -1) {
                    fos.write(buf, 0, n);
                    receivedBytes += n;
                    if (listener != null && totalBytes > 0) {
                        int pct = (int) Math.min(100, (receivedBytes * 100L) / totalBytes);
                        if (pct != lastPct) {
                            lastPct = pct;
                            listener.onProgress(pct);
                        }
                    }
                }
                if (listener != null) listener.onProgress(100);
            } finally {
                conn.disconnect();
            }
            return destFile;
        }
        throw new Exception("Too many redirects");
    }

    public static PlaylistResult fetchPublicPack(String packId) throws Exception {
        String encoded = URLEncoder.encode(packId, "UTF-8");
        JSONObject res = requestJson("GET", BASE_URL + "/api/public?pack=" + encoded, null);
        return parsePlaylistJson(res);
    }

    /**
     * Direct Home-IP Playlist Fetcher (Smart-IPTV-grade architecture):
     * Downloads and streams-parses M3U / M3U_PLUS / Xtream directly from the TV's own IP
     * so providers never see a datacenter/cloud IP mismatch. Falls back to cloud /api/m3u only if needed.
     */
    public static PlaylistResult fetchParsedPlaylist(JSONObject playlistConfig) throws Exception {
        String sourceType = playlistConfig.optString("sourceType", "m3u_url");

        // 1. Direct M3U text stored inline (supports gzip-compressed "gz:" uploads from /mylist)
        if ("m3u_text".equals(sourceType)) {
            String text = playlistConfig.optString("m3uText", "");
            if (!text.trim().isEmpty()) {
                if (text.startsWith("gz:")) {
                    byte[] compressed = Base64.decode(text.substring(3).trim(), Base64.DEFAULT);
                    try (GZIPInputStream gis = new GZIPInputStream(new java.io.ByteArrayInputStream(compressed));
                         BufferedReader br = new BufferedReader(new InputStreamReader(gis, StandardCharsets.UTF_8), 32768)) {
                        return M3uParser.parse(br, 25000);
                    }
                }
                return M3uParser.parseString(text, 25000);
            }
        }

        // 2. Build direct M3U / Xtream URL and fetch directly from the TV/Box's own home IP
        String directUrl = "";
        if ("xtream".equals(sourceType)) {
            String host = playlistConfig.optString("xtreamHost", "").trim().replaceAll("/+$", "");
            String user = playlistConfig.optString("xtreamUser", "").trim();
            String pass = playlistConfig.optString("xtreamPass", "").trim();
            if (!host.isEmpty() && !user.isEmpty()) {
                if (!host.toLowerCase().startsWith("http://") && !host.toLowerCase().startsWith("https://")) {
                    host = "http://" + host;
                }
                directUrl = host + "/get.php?username=" + URLEncoder.encode(user, "UTF-8")
                        + "&password=" + URLEncoder.encode(pass, "UTF-8")
                        + "&type=m3u_plus&output=m3u8";
            }
        } else {
            directUrl = playlistConfig.optString("m3uUrl", "").trim();
        }

        if (directUrl.toLowerCase().startsWith("http://") || directUrl.toLowerCase().startsWith("https://")) {
            // Auto-upgrade Xtream get.php?...&type=m3u -> type=m3u_plus for full categories & logos
            String upgraded = upgradeM3uToPlus(directUrl);
            if (upgraded != null) {
                try {
                    PlaylistResult res = fetchDirectWithRetry(upgraded);
                    if (!res.channels.isEmpty()) return res;
                } catch (Exception upErr) {
                    propagateProviderRejectIfHard(upErr);
                }
            }
            try {
                PlaylistResult res = fetchDirectWithRetry(directUrl);
                if (!res.channels.isEmpty()) return res;
            } catch (Exception directErr) {
                propagateProviderRejectIfHard(directErr);
            }
        }

        // 3. Cloud fallback (/api/m3u)
        JSONObject body = new JSONObject();
        body.put("sourceType", sourceType);
        if (playlistConfig.has("m3uUrl")) body.put("m3uUrl", playlistConfig.optString("m3uUrl"));
        if (playlistConfig.has("m3uText")) body.put("m3uText", playlistConfig.optString("m3uText"));
        if (playlistConfig.has("xtreamHost")) body.put("xtreamHost", playlistConfig.optString("xtreamHost"));
        if (playlistConfig.has("xtreamUser")) body.put("xtreamUser", playlistConfig.optString("xtreamUser"));
        if (playlistConfig.has("xtreamPass")) body.put("xtreamPass", playlistConfig.optString("xtreamPass"));
        body.put("maxChannels", 25000);

        JSONObject res = requestJson("POST", BASE_URL + "/api/m3u", body.toString());
        return parsePlaylistJson(res);
    }

    private static String upgradeM3uToPlus(String rawUrl) {
        String lower = rawUrl.toLowerCase(Locale.US);
        if (!lower.contains("get.php")) return null;
        String upgraded = rawUrl;
        boolean changed = false;
        if (!lower.contains("type=m3u_plus")) {
            if (lower.contains("type=m3u&")) {
                upgraded = upgraded.replaceFirst("(?i)type=m3u&", "type=m3u_plus&");
                changed = true;
            } else if (lower.endsWith("type=m3u")) {
                upgraded = upgraded.substring(0, upgraded.length() - 8) + "type=m3u_plus";
                changed = true;
            } else if (!lower.contains("type=")) {
                upgraded += (upgraded.contains("?") ? "&" : "?") + "type=m3u_plus";
                changed = true;
            }
        }
        if (!upgraded.toLowerCase(Locale.US).contains("output=")) {
            upgraded += (upgraded.contains("?") ? "&" : "?") + "output=ts";
            changed = true;
        }
        return changed ? upgraded : null;
    }

    private static PlaylistResult fetchDirectWithRetry(String urlStr) throws Exception {
        try {
            return fetchAndParseDirectM3u(urlStr);
        } catch (Exception err) {
            String msg = err.getMessage() != null ? err.getMessage() : "";
            if (msg.contains("Direct M3U HTTP 458") || msg.contains("Direct M3U HTTP 459")) {
                try {
                    Thread.sleep(700L);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
                return fetchAndParseDirectM3u(urlStr);
            }
            throw err;
        }
    }

    private static void propagateProviderRejectIfHard(Exception err) throws Exception {
        String msg = err.getMessage() != null ? err.getMessage() : "";
        if (msg.contains("Direct M3U HTTP 458") || msg.contains("Direct M3U HTTP 459")) {
            throw new Exception("Provider blocked connection (" + msg + "). Single-connection lines require closing streams on other apps/IPs.");
        }
        if (msg.contains("Direct M3U HTTP 511") || msg.contains("Direct M3U HTTP 512")) {
            throw new Exception("Provider CDN shield rejected playlist (" + msg + "). Check credentials/URL parameters or active connections.");
        }
        if (msg.contains("Direct M3U HTTP 401") || msg.contains("Direct M3U HTTP 403") || msg.contains("Direct M3U HTTP 404")) {
            throw new Exception("Provider rejected playlist (" + msg + "). Check credentials or expiration.");
        }
    }

    private static PlaylistResult fetchAndParseDirectM3u(String urlStr) throws Exception {
        String current = urlStr;
        for (int hops = 0; hops < 6; hops++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(25000);
            conn.setRequestProperty("User-Agent", "IPTVSmartersPro");
            conn.setRequestProperty("Accept", "*/*");
            conn.setRequestProperty("Accept-Encoding", "gzip");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) throw new Exception("Empty redirect");
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            if (code != 200) {
                conn.disconnect();
                throw new Exception("Direct M3U HTTP " + code);
            }
            InputStream rawStream = conn.getInputStream();
            if ("gzip".equalsIgnoreCase(conn.getContentEncoding())) {
                rawStream = new GZIPInputStream(rawStream);
            }
            try (BufferedReader br = new BufferedReader(
                    new InputStreamReader(rawStream, StandardCharsets.UTF_8), 32768)) {
                return M3uParser.parse(br, 25000);
            } finally {
                conn.disconnect();
            }
        }
        throw new Exception("Too many redirects");
    }

    private static PlaylistResult parsePlaylistJson(JSONObject res) throws Exception {
        JSONArray chArr = res.optJSONArray("channels");
        JSONArray grpArr = res.optJSONArray("groups");

        List<Channel> channels = new ArrayList<>(chArr != null ? chArr.length() : 0);
        if (chArr != null) {
            for (int i = 0; i < chArr.length(); i++) {
                JSONObject o = chArr.getJSONObject(i);
                JSONArray bArr = o.optJSONArray("backupUrls");
                List<String> backups = new ArrayList<>();
                if (bArr != null) {
                    for (int b = 0; b < bArr.length(); b++) {
                        String bu = bArr.optString(b, "");
                        if (!bu.isEmpty()) backups.add(bu);
                    }
                }
                channels.add(new Channel(
                        o.optString("name", "Channel " + (i + 1)),
                        o.optString("url", ""),
                        backups,
                        o.optString("group", "General"),
                        o.optString("userAgent", ""),
                        o.optString("referer", "")
                ));
            }
        }

        List<String> groups = new ArrayList<>();
        groups.add("All");
        if (grpArr != null) {
            for (int i = 0; i < grpArr.length(); i++) {
                String g = grpArr.optString(i, "");
                if (!g.isEmpty()) groups.add(g);
            }
        }

        return new PlaylistResult(channels, groups);
    }

    private static JSONObject requestJson(String method, String urlStr, String jsonBody) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        try {
            conn.setRequestMethod(method);
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(15000);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "SmartKS-Android/2.0.10");

            if (jsonBody != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json; charset=UTF-8");
                byte[] bytes = jsonBody.getBytes(StandardCharsets.UTF_8);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(bytes);
                }
            }

            int code = conn.getResponseCode();
            InputStream stream = (code >= 200 && code < 300) ? conn.getInputStream() : conn.getErrorStream();
            StringBuilder sb = new StringBuilder();
            if (stream != null) {
                try (BufferedReader br = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    String line;
                    while ((line = br.readLine()) != null) {
                        sb.append(line);
                    }
                }
            }

            if (code < 200 || code >= 300) {
                throw new Exception("HTTP " + code + ": " + sb);
            }
            return new JSONObject(sb.toString());
        } finally {
            conn.disconnect();
        }
    }
}
