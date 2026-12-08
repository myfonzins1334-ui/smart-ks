package app.smartks.tv;

import java.io.BufferedReader;
import java.io.StringReader;
import java.net.URL;
import java.net.URLDecoder;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Low-memory streaming M3U / M3U_PLUS / Xtream parser that runs directly on Android TV / Box
 * so playlist fetching & video playback both originate from the user's single home IP.
 */
public final class M3uParser {

    private static final Pattern ATTR_PATTERN =
            Pattern.compile("([a-zA-Z0-9_-]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s,]+))");
    private static final Pattern SEPARATOR_PATTERN =
            Pattern.compile("^[\\s=\\-*#•·_+~<>|]{3,}.*[\\s=\\-*#•·_+~<>|]{3,}$");
    private static final Pattern XTREAM_ROOT_PATTERN =
            Pattern.compile("^/([^/]+)/([^/]+)/(\\d+)(?:\\.ts)?$", Pattern.CASE_INSENSITIVE);
    private static final Pattern XTREAM_LIVE_PATTERN =
            Pattern.compile("^/live/([^/]+)/([^/]+)/(\\d+)(?:\\.(ts|m3u8))?$", Pattern.CASE_INSENSITIVE);

    public static ApiClient.PlaylistResult parseString(String text, int maxChannels) throws Exception {
        try (BufferedReader br = new BufferedReader(new StringReader(text))) {
            return parse(br, maxChannels);
        }
    }

    public static ApiClient.PlaylistResult parse(BufferedReader reader, int maxChannels) throws Exception {
        List<Channel> channels = new ArrayList<>();
        Map<String, Channel> dedupeMap = new LinkedHashMap<>();
        Set<String> groupSet = new LinkedHashSet<>();

        String curName = null;
        String curGroup = "General";
        String curUa = "";
        String curRef = "";

        String rawLine;
        while ((rawLine = reader.readLine()) != null) {
            String line = rawLine.trim();
            if (line.isEmpty()) continue;

            if (line.startsWith("#EXTINF:")) {
                int commaIdx = findUnquotedComma(line, 8);
                String attrPart = commaIdx != -1 ? line.substring(8, commaIdx) : line.substring(8);
                String titlePart = commaIdx != -1 ? line.substring(commaIdx + 1).trim() : "";

                curGroup = "General";
                String tvgName = "";
                Matcher m = ATTR_PATTERN.matcher(attrPart);
                while (m.find()) {
                    String key = m.group(1).toLowerCase(Locale.US);
                    String val = m.group(2) != null ? m.group(2)
                            : (m.group(3) != null ? m.group(3) : m.group(4));
                    if (val == null) continue;
                    val = val.trim();
                    if (val.isEmpty()) continue;
                    if ("group-title".equals(key)) curGroup = val;
                    else if ("tvg-name".equals(key)) tvgName = val;
                }
                curName = !titlePart.isEmpty() ? titlePart : (!tvgName.isEmpty() ? tvgName : "Channel " + (channels.size() + 1));
                curUa = "";
                curRef = "";
                continue;
            }

            if (line.startsWith("#EXTGRP:")) {
                String g = line.substring(8).trim();
                if (!g.isEmpty()) curGroup = g;
                continue;
            }

            if (line.startsWith("#EXTVLCOPT:")) {
                String opt = line.substring(11).trim();
                int eq = opt.indexOf('=');
                if (eq > 0) {
                    String k = opt.substring(0, eq).trim().toLowerCase(Locale.US);
                    String v = opt.substring(eq + 1).trim();
                    if ("http-user-agent".equals(k)) curUa = v;
                    else if ("http-referrer".equals(k) || "http-referer".equals(k)) curRef = v;
                }
                continue;
            }

            if (line.startsWith("#")) continue;

            String lower = line.toLowerCase(Locale.US);
            if (!(lower.startsWith("http://") || lower.startsWith("https://")
                    || lower.startsWith("rtsp://") || lower.startsWith("rtmp://"))) {
                continue;
            }

            String streamUrl = line;
            String ua = curUa;
            String ref = curRef;

            int pipeIdx = line.indexOf('|');
            if (pipeIdx > 0) {
                streamUrl = line.substring(0, pipeIdx).trim();
                String paramStr = line.substring(pipeIdx + 1);
                for (String part : paramStr.split("&")) {
                    int eq = part.indexOf('=');
                    if (eq <= 0) continue;
                    String k = part.substring(0, eq).trim().toLowerCase(Locale.US);
                    String v = safeDecode(part.substring(eq + 1).trim());
                    if ("user-agent".equals(k) && ua.isEmpty()) ua = v;
                    else if (("referer".equals(k) || "referrer".equals(k)) && ref.isEmpty()) ref = v;
                }
            }

            streamUrl = normalizeXtreamLiveUrl(streamUrl);
            String displayName = (curName != null && !curName.isEmpty())
                    ? curName : ("Channel " + (channels.size() + 1));
            String groupName = (curGroup != null && !curGroup.isEmpty()) ? curGroup : "General";

            // Reset per-item metadata immediately
            curName = null;
            curGroup = "General";
            curUa = "";
            curRef = "";

            if (isSeparatorTitle(displayName)) continue;

            groupSet.add(groupName);
            String dedupeKey = groupName.toLowerCase(Locale.US) + "::" + displayName.toLowerCase(Locale.US);
            Channel existing = dedupeMap.get(dedupeKey);
            if (existing != null && !existing.url.equals(streamUrl)) {
                if (existing.backupUrls instanceof ArrayList && existing.backupUrls.size() < 4
                        && !existing.backupUrls.contains(streamUrl)) {
                    existing.backupUrls.add(streamUrl);
                }
                continue;
            }

            List<String> backups = new ArrayList<>(2);
            String alt = deriveXtreamAlternateUrl(streamUrl);
            if (alt != null && !alt.equals(streamUrl)) {
                backups.add(alt);
            }

            Channel ch = new Channel(displayName, streamUrl, backups, groupName, ua, ref);
            channels.add(ch);
            dedupeMap.put(dedupeKey, ch);

            if (channels.size() >= maxChannels) break;
        }

        List<String> sortedGroups = new ArrayList<>(groupSet);
        Collections.sort(sortedGroups, String::compareToIgnoreCase);
        List<String> finalGroups = new ArrayList<>(sortedGroups.size() + 1);
        finalGroups.add("All");
        finalGroups.addAll(sortedGroups);
        return new ApiClient.PlaylistResult(channels, finalGroups);
    }

    public static String normalizeXtreamLiveUrl(String streamUrl) {
        if (streamUrl == null) return null;
        try {
            URL u = new URL(streamUrl);
            String path = u.getPath();
            String query = (u.getQuery() != null && !u.getQuery().isEmpty()) ? ("?" + u.getQuery()) : "";
            Matcher mLive = XTREAM_LIVE_PATTERN.matcher(path);
            if (mLive.matches() && (mLive.group(4) == null || mLive.group(4).isEmpty())) {
                String origin = u.getProtocol() + "://" + u.getAuthority();
                return origin + "/live/" + mLive.group(1) + "/" + mLive.group(2) + "/" + mLive.group(3) + ".ts" + query;
            }
        } catch (Exception ignored) {
        }
        return streamUrl;
    }

    public static String deriveXtreamUrlForFormat(String rawStreamUrl, int streamFormatMode) {
        String streamUrl = normalizeXtreamLiveUrl(rawStreamUrl);
        // 0 = Auto (keep original/normalized), 1 = Force HLS (.m3u8), 2 = Force MPEG-TS (.ts)
        if (streamFormatMode == 0 || streamUrl == null) return streamUrl;
        try {
            URL u = new URL(streamUrl);
            String origin = u.getProtocol() + "://" + u.getAuthority();
            String path = u.getPath();
            String query = (u.getQuery() != null && !u.getQuery().isEmpty()) ? ("?" + u.getQuery()) : "";

            Matcher mLive = XTREAM_LIVE_PATTERN.matcher(path);
            if (mLive.matches()) {
                String user = mLive.group(1);
                String pass = mLive.group(2);
                String id = mLive.group(3);
                return streamFormatMode == 1
                        ? origin + "/live/" + user + "/" + pass + "/" + id + ".m3u8" + query
                        : origin + "/live/" + user + "/" + pass + "/" + id + ".ts" + query;
            }

            Matcher mRoot = XTREAM_ROOT_PATTERN.matcher(path);
            if (mRoot.matches()) {
                String p1 = mRoot.group(1);
                String low1 = p1.toLowerCase(Locale.US);
                if (!"live".equals(low1) && !"movie".equals(low1) && !"series".equals(low1)) {
                    String pass = mRoot.group(2);
                    String id = mRoot.group(3);
                    return streamFormatMode == 1
                            ? origin + "/live/" + p1 + "/" + pass + "/" + id + ".m3u8" + query
                            : origin + "/" + p1 + "/" + pass + "/" + id + query;
                }
            }
        } catch (Exception ignored) {
        }
        return streamUrl;
    }

    private static String deriveXtreamAlternateUrl(String streamUrl) {
        try {
            URL u = new URL(streamUrl);
            String origin = u.getProtocol() + "://" + u.getAuthority();
            String path = u.getPath();
            String query = (u.getQuery() != null && !u.getQuery().isEmpty()) ? ("?" + u.getQuery()) : "";

            Matcher mRoot = XTREAM_ROOT_PATTERN.matcher(path);
            if (mRoot.matches()) {
                String p1 = mRoot.group(1);
                String low1 = p1.toLowerCase(Locale.US);
                if (!"live".equals(low1) && !"movie".equals(low1) && !"series".equals(low1)) {
                    return origin + "/live/" + p1 + "/" + mRoot.group(2) + "/" + mRoot.group(3) + ".m3u8" + query;
                }
            }

            Matcher mLive = XTREAM_LIVE_PATTERN.matcher(path);
            if (mLive.matches()) {
                String ext = mLive.group(4);
                if ("m3u8".equalsIgnoreCase(ext)) {
                    return origin + "/live/" + mLive.group(1) + "/" + mLive.group(2) + "/" + mLive.group(3) + ".ts" + query;
                }
                return origin + "/live/" + mLive.group(1) + "/" + mLive.group(2) + "/" + mLive.group(3) + ".m3u8" + query;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static boolean isSeparatorTitle(String name) {
        String t = name.trim();
        return !t.isEmpty() && SEPARATOR_PATTERN.matcher(t).matches();
    }

    private static int findUnquotedComma(String s, int start) {
        boolean inQuotes = false;
        char quoteChar = 0;
        for (int i = start; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c == '"' || c == '\'') && (!inQuotes || c == quoteChar)) {
                inQuotes = !inQuotes;
                quoteChar = inQuotes ? c : 0;
            } else if (c == ',' && !inQuotes) {
                return i;
            }
        }
        return -1;
    }

    private static String safeDecode(String value) {
        try {
            return URLDecoder.decode(value, "UTF-8");
        } catch (Exception e) {
            return value;
        }
    }
}
