package app.smartks.tv;

import android.annotation.SuppressLint;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.widget.Button;
import android.widget.TextView;
import android.widget.Toast;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends AppCompatActivity {

    private static final String PREFS = "smartks_prefs";
    private static final String KEY_MAC = "device_mac";

    private PlayerView playerView;
    private ExoPlayer player;
    private View pairingScreen;
    private View sidebarPanel;
    private View nowPlayingBanner;
    private TextView tvMacAddress;
    private TextView tvSidebarMac;
    private TextView tvPairingStatus;
    private TextView tvGroupHeader;
    private TextView tvChannelCount;
    private TextView tvNowGroup;
    private TextView tvNowTitle;
    private TextView tvPlayerStatus;
    private RecyclerView rvChannels;
    private ChannelAdapter adapter;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    private String deviceMac;
    private List<Channel> allChannels = Collections.emptyList();
    private List<Channel> filteredChannels = Collections.emptyList();
    private List<String> groups = Collections.singletonList("All");
    private int currentGroupIdx = 0;
    private int currentChannelIdx = -1;
    private boolean pollingActive = false;
    private long lastBackPress = 0;

    private final Runnable hideBannerRunnable = () -> {
        if (nowPlayingBanner != null) nowPlayingBanner.setVisibility(View.GONE);
    };

    private final Runnable pollRunnable = new Runnable() {
        @Override
        public void run() {
            if (!pollingActive) return;
            checkServerPlaylist(false);
            mainHandler.postDelayed(this, 4500);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        playerView = findViewById(R.id.playerView);
        pairingScreen = findViewById(R.id.pairingScreen);
        sidebarPanel = findViewById(R.id.sidebarPanel);
        nowPlayingBanner = findViewById(R.id.nowPlayingBanner);
        tvMacAddress = findViewById(R.id.tvMacAddress);
        tvSidebarMac = findViewById(R.id.tvSidebarMac);
        tvPairingStatus = findViewById(R.id.tvPairingStatus);
        tvGroupHeader = findViewById(R.id.tvGroupHeader);
        tvChannelCount = findViewById(R.id.tvChannelCount);
        tvNowGroup = findViewById(R.id.tvNowGroup);
        tvNowTitle = findViewById(R.id.tvNowTitle);
        tvPlayerStatus = findViewById(R.id.tvPlayerStatus);
        rvChannels = findViewById(R.id.rvChannels);

        Button btnReload = findViewById(R.id.btnReload);
        Button btnDemo = findViewById(R.id.btnDemo);

        deviceMac = getOrCreatePersistentMac();
        tvMacAddress.setText(deviceMac);
        tvSidebarMac.setText(deviceMac);

        rvChannels.setLayoutManager(new LinearLayoutManager(this));
        rvChannels.setHasFixedSize(true);
        rvChannels.setItemViewCacheSize(10);
        adapter = new ChannelAdapter((pos, ch) -> {
            playChannel(pos);
            sidebarPanel.setVisibility(View.GONE);
        });
        rvChannels.setAdapter(adapter);

        btnReload.setOnClickListener(v -> checkServerPlaylist(true));
        btnDemo.setOnClickListener(v -> loadPublicDemo());
        playerView.setOnClickListener(v -> {
            if (pairingScreen.getVisibility() != View.VISIBLE) {
                sidebarPanel.setVisibility(
                        sidebarPanel.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE
                );
            }
        });

        initPlayer();
        registerAndSync();
    }

    @SuppressLint("HardwareIds")
    private String getOrCreatePersistentMac() {
        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        String saved = sp.getString(KEY_MAC, null);
        if (saved != null && saved.length() == 17) {
            return saved;
        }
        String seed = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
        if (seed == null || seed.isEmpty()) {
            seed = UUID.randomUUID().toString();
        }
        String mac;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] hash = md.digest(seed.getBytes());
            mac = String.format(Locale.US, "54:4b:53:%02x:%02x:%02x",
                    hash[0] & 0xFF, hash[1] & 0xFF, hash[2] & 0xFF);
        } catch (Exception e) {
            int h = Math.abs(seed.hashCode());
            mac = String.format(Locale.US, "54:4b:53:%02x:%02x:%02x",
                    (h >> 16) & 0xFF, (h >> 8) & 0xFF, h & 0xFF);
        }
        sp.edit().putString(KEY_MAC, mac).apply();
        return mac;
    }

    @OptIn(markerClass = UnstableApi.class)
    private void initPlayer() {
        // Ultra-lightweight buffer tuning for 1GB RAM Android Boxes
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(5000, 15000, 1500, 3000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(10000)
                .setReadTimeoutMs(15000)
                .setUserAgent("SmartKS-Android/1.1");

        player = new ExoPlayer.Builder(this)
                .setLoadControl(loadControl)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(httpFactory))
                .build();

        player.setPlayWhenReady(true);
        playerView.setPlayer(player);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_BUFFERING) {
                    tvPlayerStatus.setText("Buffering...");
                } else if (state == Player.STATE_READY) {
                    tvPlayerStatus.setText("Live • Hardware Accelerated");
                }
            }

            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                tvPlayerStatus.setText("Stream error: " + error.getErrorCodeName());
                showBannerTemporary();
            }
        });
    }

    private void registerAndSync() {
        tvPairingStatus.setText("Connecting to Smart KS cloud...");
        executor.execute(() -> {
            try {
                JSONObject res = ApiClient.registerDevice(deviceMac);
                JSONArray playlists = res.optJSONArray("playlists");
                if (playlists != null && playlists.length() > 0) {
                    loadPlaylistObject(playlists.getJSONObject(0));
                } else {
                    mainHandler.post(() -> {
                        tvPairingStatus.setText("Waiting for playlist... (Press 0 to reload)");
                        startPolling();
                    });
                }
            } catch (Exception e) {
                mainHandler.post(() -> {
                    tvPairingStatus.setText("Offline or server unreachable. Press Reload (0).");
                    startPolling();
                });
            }
        });
    }

    private void checkServerPlaylist(boolean verbose) {
        if (verbose) {
            tvPairingStatus.setText("Checking server for playlist...");
        }
        executor.execute(() -> {
            try {
                JSONObject res = ApiClient.getDeviceStatus(deviceMac);
                JSONArray playlists = res.optJSONArray("playlists");
                if (playlists != null && playlists.length() > 0) {
                    loadPlaylistObject(playlists.getJSONObject(0));
                } else if (verbose) {
                    mainHandler.post(() ->
                            tvPairingStatus.setText("No playlist found yet for " + deviceMac));
                }
            } catch (Exception e) {
                if (verbose) {
                    mainHandler.post(() ->
                            tvPairingStatus.setText("Waiting for playlist on /mylist..."));
                }
            }
        });
    }

    private void loadPublicDemo() {
        tvPairingStatus.setText("Loading free public channels...");
        executor.execute(() -> {
            try {
                JSONObject demo = new JSONObject();
                demo.put("sourceType", "m3u_url");
                demo.put("m3uUrl", "https://iptv-org.github.io/iptv/languages/sqi.m3u");
                loadPlaylistObject(demo);
            } catch (Exception e) {
                mainHandler.post(() ->
                        tvPairingStatus.setText("Demo failed: " + e.getMessage()));
            }
        });
    }

    private void loadPlaylistObject(JSONObject plConfig) {
        mainHandler.post(() -> tvPairingStatus.setText("Parsing M3U / M3U Plus playlist..."));
        try {
            ApiClient.PlaylistResult result = ApiClient.fetchParsedPlaylist(plConfig);
            mainHandler.post(() -> {
                stopPolling();
                allChannels = result.channels;
                groups = result.groups;
                currentGroupIdx = 0;
                applyGroupFilter();
                if (!filteredChannels.isEmpty()) {
                    pairingScreen.setVisibility(View.GONE);
                    sidebarPanel.setVisibility(View.VISIBLE);
                    playChannel(0);
                    rvChannels.requestFocus();
                } else {
                    tvPairingStatus.setText("Playlist contains 0 playable channels.");
                }
            });
        } catch (Exception e) {
            mainHandler.post(() -> tvPairingStatus.setText("Load error: " + e.getMessage()));
        }
    }

    private void applyGroupFilter() {
        String grp = groups.get(currentGroupIdx);
        if ("All".equals(grp)) {
            filteredChannels = allChannels;
        } else {
            List<Channel> list = new ArrayList<>();
            for (int i = 0; i < allChannels.size(); i++) {
                Channel c = allChannels.get(i);
                if (grp.equals(c.group)) list.add(c);
            }
            filteredChannels = list;
        }
        tvGroupHeader.setText("◀  " + grp + "  ▶");
        tvChannelCount.setText(String.valueOf(filteredChannels.size()));
        adapter.setItems(filteredChannels, 0);
        rvChannels.scrollToPosition(0);
    }

    @OptIn(markerClass = UnstableApi.class)
    private void playChannel(int index) {
        if (index < 0 || index >= filteredChannels.size() || player == null) return;
        currentChannelIdx = index;
        Channel ch = filteredChannels.get(index);
        adapter.setActivePosition(index);

        tvNowGroup.setText(ch.group);
        tvNowTitle.setText((index + 1) + ". " + ch.name);
        tvPlayerStatus.setText("Connecting...");
        showBannerTemporary();

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setConnectTimeoutMs(10000)
                .setReadTimeoutMs(15000)
                .setUserAgent(ch.userAgent.isEmpty() ? "SmartKS-Android/1.1" : ch.userAgent);

        if (!ch.referer.isEmpty()) {
            Map<String, String> headers = new HashMap<>();
            headers.put("Referer", ch.referer);
            httpFactory.setDefaultRequestProperties(headers);
        }

        DefaultMediaSourceFactory sourceFactory = new DefaultMediaSourceFactory(httpFactory);
        player.setMediaSource(sourceFactory.createMediaSource(MediaItem.fromUri(ch.url)));
        player.prepare();
        player.play();
    }

    private void showBannerTemporary() {
        mainHandler.removeCallbacks(hideBannerRunnable);
        nowPlayingBanner.setVisibility(View.VISIBLE);
        mainHandler.postDelayed(hideBannerRunnable, 4500);
    }

    private void startPolling() {
        if (pollingActive) return;
        pollingActive = true;
        mainHandler.postDelayed(pollRunnable, 4500);
    }

    private void stopPolling() {
        pollingActive = false;
        mainHandler.removeCallbacks(pollRunnable);
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Key 0 -> Reload playlist (SIPTV standard)
        if (keyCode == KeyEvent.KEYCODE_0) {
            Toast.makeText(this, "Reloading playlist...", Toast.LENGTH_SHORT).show();
            checkServerPlaylist(true);
            return true;
        }

        // Menu / Info -> Toggle MAC Pairing Screen
        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_INFO) {
            if (pairingScreen.getVisibility() == View.VISIBLE && !allChannels.isEmpty()) {
                pairingScreen.setVisibility(View.GONE);
            } else {
                pairingScreen.setVisibility(View.VISIBLE);
                sidebarPanel.setVisibility(View.GONE);
            }
            return true;
        }

        if (pairingScreen.getVisibility() == View.VISIBLE) {
            return super.onKeyDown(keyCode, event);
        }

        boolean sidebarVisible = sidebarPanel.getVisibility() == View.VISIBLE;

        // Left / Right switches categories while sidebar is open
        if (sidebarVisible && (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            if (!groups.isEmpty()) {
                int delta = (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) ? 1 : -1;
                currentGroupIdx = (currentGroupIdx + delta + groups.size()) % groups.size();
                applyGroupFilter();
            }
            return true;
        }

        // Instant channel zapping when fullscreen
        if (!sidebarVisible && !filteredChannels.isEmpty()) {
            if (keyCode == KeyEvent.KEYCODE_DPAD_UP || keyCode == KeyEvent.KEYCODE_CHANNEL_UP || keyCode == KeyEvent.KEYCODE_PAGE_UP) {
                int prev = (currentChannelIdx - 1 + filteredChannels.size()) % filteredChannels.size();
                playChannel(prev);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_DOWN || keyCode == KeyEvent.KEYCODE_CHANNEL_DOWN || keyCode == KeyEvent.KEYCODE_PAGE_DOWN) {
                int next = (currentChannelIdx + 1) % filteredChannels.size();
                playChannel(next);
                return true;
            }
            if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER || keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_DPAD_LEFT) {
                sidebarPanel.setVisibility(View.VISIBLE);
                rvChannels.requestFocus();
                return true;
            }
        }

        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (sidebarVisible) {
                sidebarPanel.setVisibility(View.GONE);
                return true;
            }
            long now = System.currentTimeMillis();
            if (now - lastBackPress < 2000) {
                finish();
            } else {
                lastBackPress = now;
                Toast.makeText(this, "Press Back again to exit Smart KS", Toast.LENGTH_SHORT).show();
            }
            return true;
        }

        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onStop() {
        super.onStop();
        stopPolling();
        if (player != null) player.pause();
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        stopPolling();
        mainHandler.removeCallbacksAndMessages(null);
        executor.shutdownNow();
        if (player != null) {
            player.release();
            player = null;
        }
    }
}
