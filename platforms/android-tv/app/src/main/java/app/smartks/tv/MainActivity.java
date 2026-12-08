package app.smartks.tv;

import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.widget.Button;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector;
import androidx.media3.extractor.DefaultExtractorsFactory;
import androidx.media3.extractor.ts.DefaultTsPayloadReaderFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import androidx.recyclerview.widget.LinearLayoutManager;
import androidx.recyclerview.widget.RecyclerView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

public final class MainActivity extends AppCompatActivity {

    private static final String PREFS = "smartks_prefs";
    private static final String KEY_MAC = "device_mac";
    private static final String KEY_AUTO_UPDATE = "auto_update";
    private static final String KEY_QUALITY = "quality_mode";
    private static final String KEY_STREAM_FORMAT = "stream_format";
    private static final String KEY_ASPECT_MODE = "aspect_mode";
    private static final int CURRENT_VERSION_CODE = 20010;
    private static final String CURRENT_VERSION_NAME = "2.0.10";
    private static final String[] PUBLIC_PACK_IDS = {
            "albanian", "sports", "movies", "news", "music", "de", "uk", "us", "it", "tr", "fr", "ch"
    };
    private static final String[] PUBLIC_PACK_LABELS = {
            "Shqip", "Sports", "Movies", "News", "Music", "Germany", "UK", "USA", "Italy", "Turkey", "France", "Switzerland"
    };

    private PlayerView playerView;
    private ExoPlayer player;
    private DefaultTrackSelector trackSelector;
    private DefaultMediaSourceFactory defaultMediaSourceFactory;
    private DefaultExtractorsFactory sharedExtractorsFactory;
    private View pairingScreen;
    private View sidebarPanel;
    private View settingsOverlay;
    private View startupPromptScreen;
    private View publicLoadingScreen;
    private View updateNotificationOverlay;
    private View nowPlayingBanner;
    private TextView tvChannelNumberOsd;
    private TextView tvStartupMac;
    private TextView tvLoadingPercent;
    private TextView tvLoadingStep;
    private TextView tvLoadingCount;
    private ProgressBar pbLoading;
    private TextView tvUpdateTitle;
    private TextView tvUpdateNotes;
    private TextView tvUpdateProgress;
    private ProgressBar pbUpdateDownload;
    private Button btnUpdateNow;
    private Button btnUpdateLater;
    private TextView tvMacAddress;
    private TextView tvSidebarMac;
    private TextView tvPairingStatus;
    private TextView tvGroupHeader;
    private TextView tvChannelCount;
    private TextView tvNowGroup;
    private TextView tvNowTitle;
    private TextView tvPlayerStatus;
    private TextView tvSettingsMeta;
    private TextView tvUpdateStatus;
    private Button btnToggleQuality;
    private Button btnToggleStreamFormat;
    private Button btnToggleAspect;
    private Button btnToggleAutoUpdate;
    private RecyclerView rvChannels;
    private ChannelAdapter adapter;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService executor = Executors.newFixedThreadPool(4);

    private String deviceMac;
    private String lastPlaylistStamp = "";
    private String initialPlaylistStamp = "";
    private String failedPollStamp = "";
    private long failedPollCooldownUntil = 0L;
    private boolean autoUpdateEnabled = true;
    private int qualityMode = 2; // 0 = Smart Auto (12 Mbps), 1 = Data Saver 720p, 2 = Ultra Max (4K / 60fps)
    private int streamFormatMode = 0; // 0 = Auto (Smart), 1 = Force HLS (.m3u8), 2 = Force MPEG-TS (.ts)
    private int aspectMode = 0; // 0 = Fit, 1 = Fill, 2 = Zoom
    private final StringBuilder digitZapBuffer = new StringBuilder();
    private final Runnable digitZapRunnable = () -> {
        if (digitZapBuffer.length() == 0) return;
        String numStr = digitZapBuffer.toString();
        digitZapBuffer.setLength(0);
        if (tvChannelNumberOsd != null) tvChannelNumberOsd.setVisibility(View.GONE);
        try {
            int chNum = Integer.parseInt(numStr);
            if (chNum >= 1 && chNum <= this.filteredChannels.size()) {
                playChannel(chNum - 1);
            } else {
                Toast.makeText(this, "Channel #" + chNum + " not found", Toast.LENGTH_SHORT).show();
            }
        } catch (Exception ignored) {
        }
    };
    private List<Channel> allChannels = Collections.emptyList();
    private List<Channel> filteredChannels = Collections.emptyList();
    private List<String> groups = Collections.singletonList("All");
    private int currentGroupIdx = 0;
    private int currentChannelIdx = -1;
    private int currentBackupAttempt = -1;
    private int currentReconnectAttempt = 0;
    private boolean usedBrowserUaFallback = false;
    private int unpairedPollCount = 0;
    private boolean startupCompleted = false;
    private boolean publicRegistrationBusy = false;
    private boolean updateDownloadBusy = false;
    private int dismissedUpdateVersionCode = 0;
    private ApiClient.VersionInfo pendingUpdateInfo = null;
    private JSONObject cachedPrivatePlaylist = null;
    private boolean pollingActive = false;
    private long lastBackPress = 0;
    private Runnable pendingPlaybackRunnable = null;

    private final Runnable updateCheckRunnable = new Runnable() {
        @Override
        public void run() {
            if (autoUpdateEnabled) {
                checkForAppUpdate(false);
            }
            mainHandler.postDelayed(this, 15 * 60 * 1000L);
        }
    };

    private final Runnable hideBannerRunnable = () -> {
        if (nowPlayingBanner != null) nowPlayingBanner.setVisibility(View.GONE);
    };

    private final Runnable pollRunnable = new Runnable() {
        @Override
        public void run() {
            if (!pollingActive) return;
            checkServerPlaylist(false);
            long nextDelay = (cachedPrivatePlaylist == null) ? 6000L : 10000L;
            mainHandler.postDelayed(this, nextDelay);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        playerView = findViewById(R.id.playerView);
        pairingScreen = findViewById(R.id.pairingScreen);
        sidebarPanel = findViewById(R.id.sidebarPanel);
        settingsOverlay = findViewById(R.id.settingsOverlay);
        startupPromptScreen = findViewById(R.id.startupPromptScreen);
        publicLoadingScreen = findViewById(R.id.publicLoadingScreen);
        updateNotificationOverlay = findViewById(R.id.updateNotificationOverlay);
        nowPlayingBanner = findViewById(R.id.nowPlayingBanner);
        tvChannelNumberOsd = findViewById(R.id.tvChannelNumberOsd);
        tvStartupMac = findViewById(R.id.tvStartupMac);
        tvLoadingPercent = findViewById(R.id.tvLoadingPercent);
        tvLoadingStep = findViewById(R.id.tvLoadingStep);
        tvLoadingCount = findViewById(R.id.tvLoadingCount);
        pbLoading = findViewById(R.id.pbLoading);
        tvUpdateTitle = findViewById(R.id.tvUpdateTitle);
        tvUpdateNotes = findViewById(R.id.tvUpdateNotes);
        tvUpdateProgress = findViewById(R.id.tvUpdateProgress);
        pbUpdateDownload = findViewById(R.id.pbUpdateDownload);
        btnUpdateNow = findViewById(R.id.btnUpdateNow);
        btnUpdateLater = findViewById(R.id.btnUpdateLater);
        tvMacAddress = findViewById(R.id.tvMacAddress);
        tvSidebarMac = findViewById(R.id.tvSidebarMac);
        tvPairingStatus = findViewById(R.id.tvPairingStatus);
        tvGroupHeader = findViewById(R.id.tvGroupHeader);
        tvChannelCount = findViewById(R.id.tvChannelCount);
        tvNowGroup = findViewById(R.id.tvNowGroup);
        tvNowTitle = findViewById(R.id.tvNowTitle);
        tvPlayerStatus = findViewById(R.id.tvPlayerStatus);
        tvSettingsMeta = findViewById(R.id.tvSettingsMeta);
        tvUpdateStatus = findViewById(R.id.tvUpdateStatus);
        btnToggleQuality = findViewById(R.id.btnToggleQuality);
        btnToggleStreamFormat = findViewById(R.id.btnToggleStreamFormat);
        btnToggleAspect = findViewById(R.id.btnToggleAspect);
        btnToggleAutoUpdate = findViewById(R.id.btnToggleAutoUpdate);
        rvChannels = findViewById(R.id.rvChannels);

        Button btnReload = findViewById(R.id.btnReload);
        Button btnDemo = findViewById(R.id.btnDemo);
        Button btnPairingSettings = findViewById(R.id.btnPairingSettings);
        Button btnSidebarSettings = findViewById(R.id.btnSidebarSettings);
        Button btnCheckUpdateNow = findViewById(R.id.btnCheckUpdateNow);
        Button btnShowMac = findViewById(R.id.btnShowMac);
        Button btnCloseSettings = findViewById(R.id.btnCloseSettings);
        Button btnStartupYes = findViewById(R.id.btnStartupYes);
        Button btnStartupNo = findViewById(R.id.btnStartupNo);

        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        autoUpdateEnabled = sp.getBoolean(KEY_AUTO_UPDATE, true);
        qualityMode = sp.getInt(KEY_QUALITY, 2);
        streamFormatMode = sp.getInt(KEY_STREAM_FORMAT, 0);
        aspectMode = sp.getInt(KEY_ASPECT_MODE, 0);
        deviceMac = getOrCreatePersistentMac();

        tvMacAddress.setText(deviceMac);
        tvStartupMac.setText("MAC: " + deviceMac);
        tvSidebarMac.setText(deviceMac + " • 1-9 Zap • 0 Reload • Menu Settings");
        tvSettingsMeta.setText("Smart KS v" + CURRENT_VERSION_NAME + " • MAC " + deviceMac);
        updateQualityButtonText();
        updateStreamFormatButtonText();
        updateAspectButtonText();
        applyAspectMode();
        updateAutoUpdateButtonText();

        rvChannels.setLayoutManager(new LinearLayoutManager(this));
        rvChannels.setHasFixedSize(true);
        rvChannels.setItemViewCacheSize(20);
        adapter = new ChannelAdapter((pos, ch) -> {
            playChannel(pos);
            sidebarPanel.setVisibility(View.GONE);
        });
        rvChannels.setAdapter(adapter);

        btnReload.setOnClickListener(v -> checkServerPlaylist(true));
        btnDemo.setOnClickListener(v -> registerAllPublicChannelsWithProgress());
        btnStartupYes.setOnClickListener(v -> registerAllPublicChannelsWithProgress());
        btnStartupNo.setOnClickListener(v -> enterPrivateM3UMode());
        btnUpdateNow.setOnClickListener(v -> startPendingUpdateDownload());
        btnUpdateLater.setOnClickListener(v -> dismissUpdateNotification());
        btnStartupYes.requestFocus();
        btnPairingSettings.setOnClickListener(v -> openSettings());
        btnSidebarSettings.setOnClickListener(v -> openSettings());
        btnCloseSettings.setOnClickListener(v -> closeSettings());

        btnToggleQuality.setOnClickListener(v -> {
            qualityMode = (qualityMode + 1) % 3;
            getSharedPreferences(PREFS, MODE_PRIVATE)
                    .edit()
                    .putInt(KEY_QUALITY, qualityMode)
                    .apply();
            updateQualityButtonText();
            applyTrackSelectorQuality();
        });

        btnToggleStreamFormat.setOnClickListener(v -> {
            streamFormatMode = (streamFormatMode + 1) % 3;
            getSharedPreferences(PREFS, MODE_PRIVATE)
                    .edit()
                    .putInt(KEY_STREAM_FORMAT, streamFormatMode)
                    .apply();
            updateStreamFormatButtonText();
            if (currentChannelIdx >= 0 && currentChannelIdx < filteredChannels.size()) {
                playChannel(currentChannelIdx);
            }
        });

        btnToggleAspect.setOnClickListener(v -> {
            aspectMode = (aspectMode + 1) % 3;
            getSharedPreferences(PREFS, MODE_PRIVATE)
                    .edit()
                    .putInt(KEY_ASPECT_MODE, aspectMode)
                    .apply();
            updateAspectButtonText();
            applyAspectMode();
        });

        btnToggleAutoUpdate.setOnClickListener(v -> {
            autoUpdateEnabled = !autoUpdateEnabled;
            getSharedPreferences(PREFS, MODE_PRIVATE)
                    .edit()
                    .putBoolean(KEY_AUTO_UPDATE, autoUpdateEnabled)
                    .apply();
            updateAutoUpdateButtonText();
            tvUpdateStatus.setText(autoUpdateEnabled
                    ? "Auto-update enabled."
                    : "Auto-update disabled. You can still update manually.");
        });

        btnCheckUpdateNow.setOnClickListener(v -> checkForAppUpdate(true));
        btnShowMac.setOnClickListener(v -> {
            closeSettings();
            pairingScreen.setVisibility(View.VISIBLE);
            sidebarPanel.setVisibility(View.GONE);
            checkServerPlaylist(true);
        });

        playerView.setOnClickListener(v -> {
            if (!publicRegistrationBusy
                    && startupPromptScreen.getVisibility() != View.VISIBLE
                    && publicLoadingScreen.getVisibility() != View.VISIBLE
                    && updateNotificationOverlay.getVisibility() != View.VISIBLE
                    && pairingScreen.getVisibility() != View.VISIBLE
                    && settingsOverlay.getVisibility() != View.VISIBLE) {
                sidebarPanel.setVisibility(
                        sidebarPanel.getVisibility() == View.VISIBLE ? View.GONE : View.VISIBLE
                );
            }
        });

        initPlayer();
        registerAndSync();
        startPolling();

        // Automatic periodic update notifications (4s after launch + every 15 min when enabled)
        mainHandler.postDelayed(updateCheckRunnable, 4000);
    }

    private void updateQualityButtonText() {
        if (qualityMode == 0) {
            btnToggleQuality.setText("Quality: Smart Auto (Max Res)");
        } else if (qualityMode == 1) {
            btnToggleQuality.setText("Quality: Data Saver (720p Low Data)");
        } else {
            btnToggleQuality.setText("Quality: Max 4K / 60fps");
        }
    }

    private void updateStreamFormatButtonText() {
        if (streamFormatMode == 0) {
            btnToggleStreamFormat.setText("Stream Format: Auto (Smart)");
        } else if (streamFormatMode == 1) {
            btnToggleStreamFormat.setText("Stream Format: Force HLS (.m3u8)");
        } else {
            btnToggleStreamFormat.setText("Stream Format: Force MPEG-TS (.ts)");
        }
    }

    private void updateAspectButtonText() {
        if (aspectMode == 0) {
            btnToggleAspect.setText("Screen Ratio: Fit");
        } else if (aspectMode == 1) {
            btnToggleAspect.setText("Screen Ratio: Fill (Full Screen)");
        } else {
            btnToggleAspect.setText("Screen Ratio: Zoom");
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    private void applyAspectMode() {
        if (playerView == null) return;
        if (aspectMode == 1) {
            playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FILL);
        } else if (aspectMode == 2) {
            playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_ZOOM);
        } else {
            playerView.setResizeMode(AspectRatioFrameLayout.RESIZE_MODE_FIT);
        }
    }

    private String currentClockString() {
        return new SimpleDateFormat("HH:mm", Locale.US).format(new Date());
    }

    @OptIn(markerClass = UnstableApi.class)
    private void applyTrackSelectorQuality() {
        if (trackSelector == null) return;
        DefaultTrackSelector.Parameters.Builder builder = trackSelector.buildUponParameters();
        if (qualityMode == 0) {
            // Max resolution supported by TV display up to 12 Mbps (supports 1080p60 smoothly)
            builder.clearVideoSizeConstraints()
                    .setViewportSizeToPhysicalDisplaySize(this, true)
                    .setMaxVideoFrameRate(Integer.MAX_VALUE)
                    .setMaxVideoBitrate(12_000_000);
        } else if (qualityMode == 1) {
            // Data Saver: smooth 720p at low bitrate
            builder.setMaxVideoSize(1280, 720)
                    .setMaxVideoBitrate(1_800_000);
        } else {
            // Max 4K / 60fps: unrestricted resolution, framerate & bitrate
            builder.clearVideoSizeConstraints()
                    .clearViewportSizeConstraints()
                    .setMaxVideoFrameRate(Integer.MAX_VALUE)
                    .setMaxVideoBitrate(Integer.MAX_VALUE);
        }
        trackSelector.setParameters(builder.build());
    }

    private void updateAutoUpdateButtonText() {
        btnToggleAutoUpdate.setText(
                autoUpdateEnabled ? "Automatic Updates: ON" : "Automatic Updates: OFF"
        );
    }

    private void openSettings() {
        settingsOverlay.setVisibility(View.VISIBLE);
        btnToggleAutoUpdate.requestFocus();
    }

    private void closeSettings() {
        settingsOverlay.setVisibility(View.GONE);
        if (sidebarPanel.getVisibility() == View.VISIBLE) {
            rvChannels.requestFocus();
        }
    }

    private void checkForAppUpdate(boolean manual) {
        if (!manual && !autoUpdateEnabled) return;
        if (manual) {
            tvUpdateStatus.setText("Checking for updates...");
        }
        executor.execute(() -> {
            try {
                ApiClient.VersionInfo info = ApiClient.fetchLatestVersion();
                if (info.versionCode > CURRENT_VERSION_CODE && !info.androidApkUrl.isEmpty()) {
                    if (!manual && info.versionCode == dismissedUpdateVersionCode) {
                        return;
                    }
                    pendingUpdateInfo = info;
                    mainHandler.post(() -> {
                        tvUpdateStatus.setText("Smart KS v" + info.version + " is available!");
                        if (!publicRegistrationBusy) {
                            showUpdateNotification(info);
                        }
                    });
                } else if (manual) {
                    mainHandler.post(() ->
                            tvUpdateStatus.setText("Smart KS v" + CURRENT_VERSION_NAME + " is up to date."));
                }
            } catch (Exception e) {
                if (manual) {
                    mainHandler.post(() ->
                            tvUpdateStatus.setText("Update check failed: " + e.getMessage()));
                }
            }
        });
    }

    private void showUpdateNotification(ApiClient.VersionInfo info) {
        if (info == null || updateDownloadBusy) return;
        settingsOverlay.setVisibility(View.GONE);
        tvUpdateTitle.setText("Smart KS v" + info.version + " Available");
        tvUpdateNotes.setText(
                (info.notes != null && !info.notes.isEmpty())
                        ? info.notes + "\nInstalled: v" + CURRENT_VERSION_NAME
                        : "Ultra-low latency streaming & faster performance.\nInstalled: v" + CURRENT_VERSION_NAME
        );
        tvUpdateProgress.setVisibility(View.GONE);
        pbUpdateDownload.setVisibility(View.GONE);
        pbUpdateDownload.setProgress(0);
        btnUpdateNow.setEnabled(true);
        btnUpdateLater.setEnabled(true);
        btnUpdateNow.setText("Update Now");
        updateNotificationOverlay.setVisibility(View.VISIBLE);
        btnUpdateNow.requestFocus();
    }

    private void dismissUpdateNotification() {
        if (updateDownloadBusy) return;
        if (pendingUpdateInfo != null) {
            dismissedUpdateVersionCode = pendingUpdateInfo.versionCode;
        }
        updateNotificationOverlay.setVisibility(View.GONE);
        if (startupPromptScreen.getVisibility() == View.VISIBLE) {
            findViewById(R.id.btnStartupYes).requestFocus();
        } else if (sidebarPanel.getVisibility() == View.VISIBLE) {
            rvChannels.requestFocus();
        }
    }

    private void startPendingUpdateDownload() {
        if (pendingUpdateInfo == null || updateDownloadBusy) return;
        final ApiClient.VersionInfo info = pendingUpdateInfo;
        updateDownloadBusy = true;
        btnUpdateNow.setEnabled(false);
        btnUpdateLater.setEnabled(false);
        btnUpdateNow.setText("Downloading...");
        tvUpdateProgress.setVisibility(View.VISIBLE);
        pbUpdateDownload.setVisibility(View.VISIBLE);
        tvUpdateProgress.setText("Downloading Smart KS v" + info.version + "... 0%");
        pbUpdateDownload.setProgress(0);

        executor.execute(() -> {
            try {
                File apkFile = new File(getCacheDir(), "smartks-update.apk");
                ApiClient.downloadFile(info.androidApkUrl, apkFile, pct -> mainHandler.post(() -> {
                    pbUpdateDownload.setProgress(pct);
                    tvUpdateProgress.setText("Downloading Smart KS v" + info.version + "... " + pct + "%");
                }));
                mainHandler.post(() -> {
                    updateDownloadBusy = false;
                    tvUpdateProgress.setText("Opening installer for v" + info.version + "...");
                    tvUpdateStatus.setText("Installing Smart KS v" + info.version + "...");
                    updateNotificationOverlay.setVisibility(View.GONE);
                    launchApkInstaller(apkFile);
                });
            } catch (Exception e) {
                mainHandler.post(() -> {
                    updateDownloadBusy = false;
                    btnUpdateNow.setEnabled(true);
                    btnUpdateLater.setEnabled(true);
                    btnUpdateNow.setText("Update Now");
                    tvUpdateProgress.setText("Download failed: " + e.getMessage());
                });
            }
        });
    }

    private void launchApkInstaller(File apkFile) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            Uri uri;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", apkFile);
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } else {
                uri = Uri.fromFile(apkFile);
            }
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            tvUpdateStatus.setText("Allow install unknown apps for Smart KS to finish update.");
        }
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
        trackSelector = new DefaultTrackSelector(this);
        applyTrackSelectorQuality();

        // Hardware + automatic software decoder fallback (plays 4K/HEVC/AC3 cleanly on older TV boxes)
        DefaultRenderersFactory renderersFactory = new DefaultRenderersFactory(this)
                .setEnableDecoderFallback(true);

        // Instant MPEG-TS lock on non-IDR keyframes + standard access unit detection (Smart-IPTV-grade zapping)
        sharedExtractorsFactory = new DefaultExtractorsFactory()
                .setConstantBitrateSeekingEnabled(true)
                .setTsExtractorFlags(
                        DefaultTsPayloadReaderFactory.FLAG_ALLOW_NON_IDR_KEYFRAMES
                                | DefaultTsPayloadReaderFactory.FLAG_DETECT_ACCESS_UNITS
                );

        // Broadcast-stable live IPTV buffer (1.5s start, 4s-25s cushion = zero stutters on rolling bursts & 4K)
        DefaultLoadControl loadControl = new DefaultLoadControl.Builder()
                .setBufferDurationsMs(4000, 25000, 1500, 3000)
                .setPrioritizeTimeOverSizeThresholds(true)
                .build();

        DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setAllowCrossProtocolRedirects(true)
                .setKeepPostFor302Redirects(true)
                .setConnectTimeoutMs(10000)
                .setReadTimeoutMs(20000)
                .setUserAgent("IPTVSmartersPro");

        defaultMediaSourceFactory = new DefaultMediaSourceFactory(httpFactory, sharedExtractorsFactory);

        player = new ExoPlayer.Builder(this, renderersFactory)
                .setTrackSelector(trackSelector)
                .setLoadControl(loadControl)
                .setMediaSourceFactory(defaultMediaSourceFactory)
                .build();

        player.setPlayWhenReady(true);
        playerView.setPlayer(player);

        player.addListener(new Player.Listener() {
            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_BUFFERING) {
                    tvPlayerStatus.setText("Buffering... • " + currentClockString());
                } else if (state == Player.STATE_READY) {
                    currentReconnectAttempt = 0;
                    tvPlayerStatus.setText("Live • Ultra-Low Latency • " + currentClockString());
                }
            }

            @Override
            public void onVideoSizeChanged(@NonNull VideoSize videoSize) {
                if (videoSize.width > 0 && videoSize.height > 0) {
                    tvPlayerStatus.setText(videoSize.width + "x" + videoSize.height
                            + " • Ultra-Low Latency • " + currentClockString());
                }
            }

            @OptIn(markerClass = UnstableApi.class)
            @Override
            public void onPlayerError(@NonNull PlaybackException error) {
                int httpCode = 0;
                Throwable cause = error.getCause();
                for (int d = 0; d < 4 && cause != null; d++) {
                    if (cause instanceof HttpDataSource.InvalidResponseCodeException) {
                        httpCode = ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
                        break;
                    }
                    cause = cause.getCause();
                }
                boolean isTransientZap458 = (httpCode == 458 && currentReconnectAttempt == 0);
                boolean isHardHttpReject = !isTransientZap458 && (httpCode == 401 || httpCode == 403 || httpCode == 404
                        || httpCode == 405 || httpCode == 458 || httpCode == 459
                        || httpCode == 511 || httpCode == 512 || httpCode == 513 || httpCode == 551);

                if (currentChannelIdx >= 0 && currentChannelIdx < filteredChannels.size()) {
                    Channel ch = filteredChannels.get(currentChannelIdx);
                    String activeUrl = (currentBackupAttempt >= 0 && currentBackupAttempt < ch.backupUrls.size())
                            ? ch.backupUrls.get(currentBackupAttempt)
                            : ch.url;

                    // Public HLS hosts often reject IPTV player User-Agents with HTTP 403/406; retry once with Chrome UA
                    if ((httpCode == 403 || httpCode == 406) && !usedBrowserUaFallback && ch.userAgent.isEmpty()) {
                        usedBrowserUaFallback = true;
                        currentReconnectAttempt = 0;
                        tvPlayerStatus.setText("Retrying with browser compatibility mode...");
                        showBannerTemporary();
                        cancelPendingPlayback();
                        startExoPlayback(ch, activeUrl);
                        return;
                    }

                    // Up to 2 grace retries on transient HTTP 458 while previous zap socket closes,
                    // or standard backoff for network drops; skip retries on hard HTTP rejects.
                    boolean retry458 = (httpCode == 458 && currentReconnectAttempt < 2);
                    int maxReconnects = retry458 ? 2 : (isHardHttpReject ? 0 : 3);
                    if (currentReconnectAttempt < maxReconnects) {
                        currentReconnectAttempt++;
                        long backoffMs = retry458 ? (currentReconnectAttempt * 800L) : (currentReconnectAttempt * 1000L);
                        tvPlayerStatus.setText(retry458
                                ? "Waiting for previous stream slot..."
                                : ("Reconnecting (" + currentReconnectAttempt + "/" + maxReconnects + ")..."));
                        showBannerTemporary();
                        cancelPendingPlayback();
                        pendingPlaybackRunnable = () -> startExoPlayback(ch, activeUrl);
                        mainHandler.postDelayed(pendingPlaybackRunnable, backoffMs);
                        return;
                    }

                    int nextBackup = currentBackupAttempt + 1;
                    if (nextBackup < ch.backupUrls.size()) {
                        currentBackupAttempt = nextBackup;
                        currentReconnectAttempt = 0;
                        String backupUrl = ch.backupUrls.get(nextBackup);
                        tvPlayerStatus.setText(httpCode > 0
                                ? ("HTTP " + httpCode + " • Trying mirror #" + (nextBackup + 2) + "...")
                                : ("Switching to backup mirror #" + (nextBackup + 2) + "..."));
                        showBannerTemporary();
                        cancelPendingPlayback();
                        if (isHardHttpReject) {
                            pendingPlaybackRunnable = () -> startExoPlayback(ch, backupUrl);
                            mainHandler.postDelayed(pendingPlaybackRunnable, 500L);
                        } else {
                            startExoPlayback(ch, backupUrl);
                        }
                        return;
                    }
                }
                if (httpCode == 511 || httpCode == 512 || httpCode == 513) {
                    tvPlayerStatus.setText("HTTP " + httpCode + " (Invalid/expired credentials, URL format, or IP/connection lock)");
                } else if (httpCode == 458 || httpCode == 459) {
                    tvPlayerStatus.setText("HTTP " + httpCode + " (Connection/IP limit on line)");
                } else if (httpCode > 0) {
                    tvPlayerStatus.setText("Stream HTTP " + httpCode + " (" + error.getErrorCodeName() + ")");
                } else {
                    tvPlayerStatus.setText("Stream offline (" + error.getErrorCodeName() + ")");
                }
                showBannerTemporary();
            }
        });
    }

    private void registerAndSync() {
        executor.execute(() -> {
            try {
                JSONObject res = ApiClient.registerDevice(deviceMac);
                JSONArray playlists = res.optJSONArray("playlists");
                if (playlists != null && playlists.length() > 0) {
                    JSONObject first = playlists.getJSONObject(0);
                    cachedPrivatePlaylist = first;
                    initialPlaylistStamp = first.optString("id", "") + ":" + first.optString("updatedAt", "");
                    if (publicRegistrationBusy || (startupCompleted && !allChannels.isEmpty())) {
                        // Do not hijack Public TV session with a pre-existing playlist
                        lastPlaylistStamp = initialPlaylistStamp;
                    }
                    mainHandler.post(() -> {
                        Button btnNo = findViewById(R.id.btnStartupNo);
                        if (btnNo != null) {
                            btnNo.setText("No — Open My Private M3U Channels");
                            if (startupPromptScreen.getVisibility() == View.VISIBLE) {
                                btnNo.requestFocus();
                            }
                        }
                    });
                }
            } catch (Exception ignored) {
                // Will retry when user enters private M3U mode
            }
        });
    }

    private void enterPrivateM3UMode() {
        startupCompleted = true;
        startupPromptScreen.setVisibility(View.GONE);
        publicLoadingScreen.setVisibility(View.GONE);
        if (cachedPrivatePlaylist != null) {
            pairingScreen.setVisibility(View.VISIBLE);
            JSONObject pl = cachedPrivatePlaylist;
            String stamp = pl.optString("id", "") + ":" + pl.optString("updatedAt", "");
            executor.execute(() -> loadPlaylistObject(pl, stamp));
        } else {
            pairingScreen.setVisibility(View.VISIBLE);
            tvPairingStatus.setText("Checking server for your M3U playlist...");
            checkServerPlaylist(true);
            startPolling();
        }
    }

    private void registerAllPublicChannelsWithProgress() {
        if (publicRegistrationBusy) return;
        publicRegistrationBusy = true;
        if (cachedPrivatePlaylist != null && lastPlaylistStamp.isEmpty()) {
            lastPlaylistStamp = cachedPrivatePlaylist.optString("id", "") + ":"
                    + cachedPrivatePlaylist.optString("updatedAt", "");
        }
        startupPromptScreen.setVisibility(View.GONE);
        pairingScreen.setVisibility(View.GONE);
        sidebarPanel.setVisibility(View.GONE);
        publicLoadingScreen.setVisibility(View.VISIBLE);
        tvLoadingPercent.setText("0%");
        pbLoading.setProgress(0);
        tvLoadingStep.setText("Starting registration...");
        tvLoadingCount.setText("0 channels registered • Please wait until 100%");

        executor.execute(() -> {
            final int totalPacks = PUBLIC_PACK_IDS.length;
            final List<List<Channel>> packBuckets = new ArrayList<>(totalPacks);
            for (int i = 0; i < totalPacks; i++) {
                packBuckets.add(Collections.emptyList());
            }

            final AtomicInteger completedPacks = new AtomicInteger(0);
            final AtomicInteger liveRawCount = new AtomicInteger(0);
            final CountDownLatch latch = new CountDownLatch(totalPacks);
            final ExecutorService packPool = Executors.newFixedThreadPool(4);

            try {
                for (int i = 0; i < totalPacks; i++) {
                    final int idx = i;
                    final String packId = PUBLIC_PACK_IDS[i];
                    final String packLabel = PUBLIC_PACK_LABELS[i];
                    packPool.execute(() -> {
                        try {
                            ApiClient.PlaylistResult result = ApiClient.fetchPublicPack(packId);
                            synchronized (packBuckets) {
                                packBuckets.set(idx, result.channels);
                            }
                            liveRawCount.addAndGet(result.channels.size());
                        } catch (Exception ignored) {
                            // Continue registering remaining packs
                        } finally {
                            int doneNow = completedPacks.incrementAndGet();
                            int pct = Math.round((doneNow * 100f) / totalPacks);
                            int countNow = liveRawCount.get();
                            mainHandler.post(() -> {
                                tvLoadingStep.setText("Registering " + packLabel + " (" + doneNow + "/" + totalPacks + ")...");
                                tvLoadingPercent.setText(pct + "%");
                                pbLoading.setProgress(pct);
                                tvLoadingCount.setText(countNow + " channels registered • Please wait until 100%");
                            });
                            latch.countDown();
                        }
                    });
                }
                latch.await();
            } catch (InterruptedException ignored) {
            } finally {
                packPool.shutdownNow();
            }

            List<Channel> merged = new ArrayList<>();
            Set<String> seenUrls = new HashSet<>();
            List<String> loadedGroups = new ArrayList<>();
            loadedGroups.add("All");

            for (int i = 0; i < totalPacks; i++) {
                String packLabel = PUBLIC_PACK_LABELS[i];
                List<Channel> list = packBuckets.get(i);
                boolean addedAny = false;
                for (int c = 0; c < list.size(); c++) {
                    Channel ch = list.get(c);
                    if (ch.url.isEmpty() || seenUrls.contains(ch.url)) continue;
                    seenUrls.add(ch.url);
                    merged.add(new Channel(ch.name, ch.url, ch.backupUrls, packLabel, ch.userAgent, ch.referer));
                    addedAny = true;
                }
                if (addedAny) loadedGroups.add(packLabel);
            }

            final int finalCount = merged.size();
            mainHandler.post(() -> {
                tvLoadingPercent.setText("100%");
                pbLoading.setProgress(100);
                tvLoadingStep.setText("Registration complete (100%)");
                tvLoadingCount.setText(finalCount + " channels registered • Opening player...");
            });

            try {
                Thread.sleep(250);
            } catch (InterruptedException ignored) {
            }

            mainHandler.post(() -> {
                publicRegistrationBusy = false;
                startupCompleted = true;
                publicLoadingScreen.setVisibility(View.GONE);
                allChannels = merged;
                groups = loadedGroups;
                currentGroupIdx = 0;
                applyGroupFilter();
                if (!filteredChannels.isEmpty()) {
                    sidebarPanel.setVisibility(View.VISIBLE);
                    playChannel(0);
                    rvChannels.requestFocus();
                } else {
                    pairingScreen.setVisibility(View.VISIBLE);
                    tvPairingStatus.setText("Could not load public channels.");
                }
                startPolling();
                if (pendingUpdateInfo != null && pendingUpdateInfo.versionCode != dismissedUpdateVersionCode) {
                    showUpdateNotification(pendingUpdateInfo);
                }
            });
        });
    }

    private void checkServerPlaylist(boolean verbose) {
        if (!verbose && publicRegistrationBusy) return;
        if (verbose) {
            tvPairingStatus.setText("Checking server for playlist...");
        }
        executor.execute(() -> {
            try {
                JSONObject res = ApiClient.getDeviceStatus(deviceMac);
                JSONArray playlists = res.optJSONArray("playlists");
                if (playlists != null && playlists.length() > 0) {
                    JSONObject first = playlists.getJSONObject(0);
                    String stamp = first.optString("id", "") + ":" + first.optString("updatedAt", "");
                    if (!verbose && startupCompleted && cachedPrivatePlaylist == null && !allChannels.isEmpty()
                            && !initialPlaylistStamp.isEmpty() && stamp.equals(initialPlaylistStamp)) {
                        return;
                    }
                    if (!verbose && stamp.equals(failedPollStamp) && System.currentTimeMillis() < failedPollCooldownUntil) {
                        return;
                    }
                    if (verbose || !stamp.equals(lastPlaylistStamp)) {
                        loadPlaylistObject(first, stamp);
                    }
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

    private void loadPlaylistObject(JSONObject plConfig, String stamp) {
        mainHandler.post(() -> tvPairingStatus.setText("Parsing M3U / M3U Plus playlist..."));
        try {
            ApiClient.PlaylistResult result = ApiClient.fetchParsedPlaylist(plConfig);
            if (result.channels.isEmpty()) {
                failedPollStamp = stamp;
                failedPollCooldownUntil = System.currentTimeMillis() + 45000L;
                mainHandler.post(() -> tvPairingStatus.setText("Playlist contains 0 playable channels."));
                return;
            }
            lastPlaylistStamp = stamp;
            failedPollStamp = "";
            failedPollCooldownUntil = 0L;
            cachedPrivatePlaylist = plConfig;
            mainHandler.post(() -> {
                startupCompleted = true;
                startupPromptScreen.setVisibility(View.GONE);
                publicLoadingScreen.setVisibility(View.GONE);
                pairingScreen.setVisibility(View.GONE);
                startPolling();
                allChannels = result.channels;
                groups = result.groups;
                currentGroupIdx = 0;
                applyGroupFilter();
                sidebarPanel.setVisibility(View.VISIBLE);
                playChannel(0);
                rvChannels.requestFocus();
                Toast.makeText(this, "Playlist loaded (" + result.channels.size() + " channels)", Toast.LENGTH_SHORT).show();
            });
        } catch (Exception e) {
            failedPollStamp = stamp;
            failedPollCooldownUntil = System.currentTimeMillis() + 45000L;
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

    private void cancelPendingPlayback() {
        if (pendingPlaybackRunnable != null) {
            mainHandler.removeCallbacks(pendingPlaybackRunnable);
            pendingPlaybackRunnable = null;
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    private void playChannel(int index) {
        if (index < 0 || index >= filteredChannels.size() || player == null) return;
        cancelPendingPlayback();
        boolean wasPlaying = currentChannelIdx >= 0;
        currentChannelIdx = index;
        currentBackupAttempt = -1;
        currentReconnectAttempt = 0;
        usedBrowserUaFallback = false;
        Channel ch = filteredChannels.get(index);
        adapter.setActivePosition(index);

        tvNowGroup.setText(ch.group);
        tvNowTitle.setText((index + 1) + ". " + ch.name);
        tvPlayerStatus.setText("Connecting...");
        showBannerTemporary();
        if (wasPlaying) {
            player.stop();
            player.clearMediaItems();
            pendingPlaybackRunnable = () -> startExoPlayback(ch, ch.url);
            mainHandler.postDelayed(pendingPlaybackRunnable, 220L);
        } else {
            startExoPlayback(ch, ch.url);
        }
    }

    @OptIn(markerClass = UnstableApi.class)
    private void startExoPlayback(Channel ch, String rawStreamUrl) {
        String streamUrl = M3uParser.deriveXtreamUrlForFormat(rawStreamUrl, streamFormatMode);

        // Immediately release previous HTTP socket before opening new stream (critical for max_connections=1 IPTV lines!)
        player.stop();
        player.clearMediaItems();

        DefaultMediaSourceFactory sourceFactory = defaultMediaSourceFactory;
        String effectiveUa = !ch.userAgent.isEmpty()
                ? ch.userAgent
                : (usedBrowserUaFallback
                    ? "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
                    : "IPTVSmartersPro");
        if (!ch.userAgent.isEmpty() || !ch.referer.isEmpty() || usedBrowserUaFallback || sourceFactory == null) {
            DefaultHttpDataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                    .setAllowCrossProtocolRedirects(true)
                    .setKeepPostFor302Redirects(true)
                    .setConnectTimeoutMs(10000)
                    .setReadTimeoutMs(20000)
                    .setUserAgent(effectiveUa);

            if (!ch.referer.isEmpty()) {
                Map<String, String> headers = new HashMap<>();
                headers.put("Referer", ch.referer);
                httpFactory.setDefaultRequestProperties(headers);
            }
            sourceFactory = sharedExtractorsFactory != null
                    ? new DefaultMediaSourceFactory(httpFactory, sharedExtractorsFactory)
                    : new DefaultMediaSourceFactory(httpFactory);
        }

        MediaItem mediaItem = new MediaItem.Builder()
                .setUri(streamUrl)
                .setLiveConfiguration(
                        new MediaItem.LiveConfiguration.Builder()
                                .setTargetOffsetMs(7500)
                                .setMinOffsetMs(3500)
                                .setMaxOffsetMs(15000)
                                .setMinPlaybackSpeed(0.99f)
                                .setMaxPlaybackSpeed(1.01f)
                                .build()
                )
                .build();

        player.setMediaSource(sourceFactory.createMediaSource(mediaItem));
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
        // Strictly block leaving or skipping while 0% -> 100% registration is running!
        if (publicRegistrationBusy || publicLoadingScreen.getVisibility() == View.VISIBLE) {
            return true;
        }

        if (updateNotificationOverlay.getVisibility() == View.VISIBLE) {
            if (updateDownloadBusy) return true;
            if (keyCode == KeyEvent.KEYCODE_BACK) {
                dismissUpdateNotification();
                return true;
            }
            return super.onKeyDown(keyCode, event);
        }

        if (!startupCompleted || startupPromptScreen.getVisibility() == View.VISIBLE) {
            return super.onKeyDown(keyCode, event);
        }

        if (settingsOverlay.getVisibility() == View.VISIBLE) {
            if (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_MENU) {
                closeSettings();
                return true;
            }
            return super.onKeyDown(keyCode, event);
        }

        if (keyCode == KeyEvent.KEYCODE_0 && digitZapBuffer.length() == 0) {
            Toast.makeText(this, "Reloading playlist...", Toast.LENGTH_SHORT).show();
            checkServerPlaylist(true);
            return true;
        }

        // Direct numeric TV remote zapping (1-9, plus 0 when typing multi-digit channel numbers like 10, 105)
        if (pairingScreen.getVisibility() != View.VISIBLE
                && !filteredChannels.isEmpty()
                && keyCode >= KeyEvent.KEYCODE_0
                && keyCode <= KeyEvent.KEYCODE_9) {
            int digit = keyCode - KeyEvent.KEYCODE_0;
            if (digitZapBuffer.length() < 5) {
                digitZapBuffer.append(digit);
            }
            tvChannelNumberOsd.setText("CH " + digitZapBuffer);
            tvChannelNumberOsd.setVisibility(View.VISIBLE);
            mainHandler.removeCallbacks(digitZapRunnable);
            mainHandler.postDelayed(digitZapRunnable, 1100);
            return true;
        }

        if (keyCode == KeyEvent.KEYCODE_MENU || keyCode == KeyEvent.KEYCODE_INFO || keyCode == KeyEvent.KEYCODE_SETTINGS) {
            openSettings();
            return true;
        }

        if (pairingScreen.getVisibility() == View.VISIBLE) {
            return super.onKeyDown(keyCode, event);
        }

        boolean sidebarVisible = sidebarPanel.getVisibility() == View.VISIBLE;

        if (sidebarVisible && (keyCode == KeyEvent.KEYCODE_DPAD_LEFT || keyCode == KeyEvent.KEYCODE_DPAD_RIGHT)) {
            if (!groups.isEmpty()) {
                int delta = (keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) ? 1 : -1;
                currentGroupIdx = (currentGroupIdx + delta + groups.size()) % groups.size();
                applyGroupFilter();
            }
            return true;
        }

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
    protected void onResume() {
        super.onResume();
        if (deviceMac != null && !deviceMac.isEmpty()) {
            startPolling();
            checkServerPlaylist(false);
        }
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
