package app.smartks.tv;

public final class Channel {
    public final String name;
    public final String url;
    public final String group;
    public final String userAgent;
    public final String referer;

    public Channel(String name, String url, String group, String userAgent, String referer) {
        this.name = name;
        this.url = url;
        this.group = group;
        this.userAgent = userAgent;
        this.referer = referer;
    }
}
