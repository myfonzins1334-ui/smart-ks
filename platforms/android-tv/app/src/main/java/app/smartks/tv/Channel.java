package app.smartks.tv;

import java.util.Collections;
import java.util.List;

public final class Channel {
    public final String name;
    public final String url;
    public final List<String> backupUrls;
    public final String group;
    public final String userAgent;
    public final String referer;

    public Channel(String name, String url, List<String> backupUrls, String group, String userAgent, String referer) {
        this.name = name;
        this.url = url;
        this.backupUrls = backupUrls != null ? backupUrls : Collections.emptyList();
        this.group = group;
        this.userAgent = userAgent;
        this.referer = referer;
    }
}
