package com.openlearn.next;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Message;
import android.util.Log;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.Locale;

/**
 * 单 Activity 原生壳：一个全屏 WebView + 一个「服务器地址」面板。
 *
 * <p>为什么是壳而不是原生重写：平台的 UI 是 React + Konva 白板 + PPTX 渲染 +
 * 图表，重写等于把三端功能各维护一遍。壳能拿到公开课真正需要的那些能力
 * （全屏无地址栏、防误退、常亮、文件上传、断网重连），而页面始终只有一份。
 *
 * <p>服务器地址为什么可配：公开课现场可能是教室本地主机（http://192.168.x.x:3000），
 * 也可能是校园网统一部署（https://openlearn.school.edu.cn）。写死在包里的结果是
 * 每校一个 APK，所以改为首启填写、本地保存，长按图标可随时切换。
 */
public class MainActivity extends Activity {

    private static final String TAG = "OpenLearnNext";
    private static final String EXTRA_OPEN_SETUP = "com.openlearn.next.extra.OPEN_SETUP";
    private static final String PREFS = "openlearn";
    private static final String KEY_SERVER_URL = "server_url";
    private static final int REQ_FILE_CHOOSER = 0x0F11;
    private static final int MAX_RETRY = 3;
    private static final long RETRY_DELAY_MS = 3000L;

    private WebView webView;
    private ProgressBar progress;
    private ScrollView setupPanel;
    private EditText serverInput;
    private TextView setupError;
    private SharedPreferences prefs;

    private String currentUrl = "";
    private int retryCount = 0;
    private ValueCallback<Uri[]> fileChooserCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);

        webView = findViewById(R.id.web_view);
        progress = findViewById(R.id.progress);
        setupPanel = findViewById(R.id.setup_panel);
        serverInput = findViewById(R.id.server_input);
        setupError = findViewById(R.id.setup_error);
        Button connectButton = findViewById(R.id.connect_button);

        configureWebView();
        connectButton.setOnClickListener(v -> connectFromInput());

        // 公开课经常连续演示 40 分钟以上，熄屏是最常见的翻车点。
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        applyImmersiveMode();

        if (getIntent() != null && getIntent().getBooleanExtra(EXTRA_OPEN_SETUP, false)) {
            showSetup(null);
        } else {
            String startUrl = resolveStartUrl();
            if (startUrl.isEmpty()) {
                showSetup(null);
            } else {
                hideSetup();
                loadUrl(startUrl);
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.getBooleanExtra(EXTRA_OPEN_SETUP, false)) {
            showSetup(null);
        }
    }

    // ---------------------------------------------------------------- WebView

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        // 白板/课件里的音视频不应要求用户先点一下才能播放。
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(true);

        // 页面自身做了移动端适配，浏览器级缩放会和白板手势打架。
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        // 跟随系统字体放大会把课件版式撑破，这里钉死。
        settings.setTextZoom(100);

        // 安全：不允许 file:// 读本地文件；文件上传仍可用（系统给的是 content://）。
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setGeolocationEnabled(false);

        // 部署在 https 但课件图片走 http 的学校不在少数；只放行被动混合内容，
        // 不放到 ALWAYS_ALLOW —— 那等于允许 http 脚本注入到 https 页面。
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        settings.setUserAgentString(
                settings.getUserAgentString()
                        + " OpenLearnNextAndroid/" + BuildConfig.VERSION_NAME);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        webView.setBackgroundColor(getColor(R.color.surface));
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);

        webView.setWebViewClient(new ShellWebViewClient());
        webView.setWebChromeClient(new ShellWebChromeClient());
        webView.setDownloadListener(this::enqueueDownload);
    }

    private void loadUrl(String url) {
        currentUrl = url;
        progress.setVisibility(View.VISIBLE);
        progress.setProgress(0);
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(url);
    }

    private String resolveStartUrl() {
        String saved = prefs.getString(KEY_SERVER_URL, "");
        if (saved != null && !saved.isEmpty()) {
            return saved;
        }
        // CI 构建时可用 -PserverUrl= 预置（校园网统一部署的场景）。
        return BuildConfig.DEFAULT_SERVER_URL == null ? "" : BuildConfig.DEFAULT_SERVER_URL;
    }

    // ------------------------------------------------------------ 服务器地址面板

    private void connectFromInput() {
        String normalized = normalizeUrl(serverInput.getText().toString());
        if (normalized == null) {
            setupError.setText(R.string.setup_error_invalid);
            setupError.setVisibility(View.VISIBLE);
            return;
        }
        prefs.edit().putString(KEY_SERVER_URL, normalized).apply();
        retryCount = 0;
        hideSetup();
        loadUrl(normalized);
    }

    /**
     * 补协议并做基本校验。
     *
     * <p>没有协议时按主机类型猜：内网 IP / localhost / .local 走 http（教室本地部署
     * 几乎都是 http），其余走 https。猜错的代价只是改一下输入框，而默认 https 会让
     * 「教室离线」这个主场景直接连不上。
     */
    private String normalizeUrl(String raw) {
        String value = raw == null ? "" : raw.trim();
        if (value.isEmpty()) {
            return null;
        }
        if (!value.startsWith("http://") && !value.startsWith("https://")) {
            String hostPart = value.split("/")[0];
            String host = hostPart.split(":")[0].toLowerCase(Locale.ROOT);
            boolean looksPrivate = host.matches("\\d{1,3}(\\.\\d{1,3}){3}")
                    || host.equals("localhost")
                    || host.endsWith(".local")
                    || host.endsWith(".lan");
            value = (looksPrivate ? "http://" : "https://") + value;
        }
        Uri uri = Uri.parse(value);
        if (uri.getHost() == null || uri.getHost().isEmpty()) {
            return null;
        }
        return value;
    }

    private void showSetup(String error) {
        webView.setVisibility(View.GONE);
        progress.setVisibility(View.GONE);
        setupPanel.setVisibility(View.VISIBLE);
        String known = resolveStartUrl();
        if (!known.isEmpty() && serverInput.getText().length() == 0) {
            serverInput.setText(known);
        }
        if (error == null || error.isEmpty()) {
            setupError.setVisibility(View.GONE);
        } else {
            setupError.setText(error);
            setupError.setVisibility(View.VISIBLE);
        }
    }

    private void hideSetup() {
        setupPanel.setVisibility(View.GONE);
        setupError.setVisibility(View.GONE);
    }

    // ---------------------------------------------------------------- 沉浸式

    private void applyImmersiveMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                controller.hide(WindowInsets.Type.statusBars());
                controller.setSystemBarsBehavior(
                        WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
            return;
        }
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    // ---------------------------------------------------------------- 下载

    private void enqueueDownload(String url, String userAgent, String contentDisposition,
                                 String mimeType, long contentLength) {
        try {
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setMimeType(mimeType);
            request.addRequestHeader("User-Agent", userAgent);
            // 下载受权限保护的课件时，DownloadManager 不走 WebView 的 Cookie，
            // 必须手动带上，否则会拿到 302/403。
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null && !cookie.isEmpty()) {
                request.addRequestHeader("Cookie", cookie);
            }
            request.setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
            } else {
                request.setDestinationInExternalFilesDir(
                        this, Environment.DIRECTORY_DOWNLOADS, fileName);
            }
            DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (manager != null) {
                manager.enqueue(request);
                Toast.makeText(this, getString(R.string.download_started, fileName),
                        Toast.LENGTH_SHORT).show();
            }
        } catch (Exception e) {
            Log.w(TAG, "下载失败", e);
            Toast.makeText(this, R.string.download_failed, Toast.LENGTH_SHORT).show();
        }
    }

    // ---------------------------------------------------------------- 意图 / 外链

    /** 站内链接留在 WebView；其它协议（mailto / tel / 第三方 App）交给系统。 */
    private boolean handleUri(Uri uri) {
        if (uri == null) {
            return false;
        }
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if ("openlearn".equals(scheme)) {
            String host = uri.getHost() == null ? "" : uri.getHost();
            if ("setup".equals(host)) {
                showSetup(null);
            } else if ("reload".equals(host)) {
                loadUrl(currentUrl);
            }
            return true;
        }
        if ("http".equals(scheme) || "https".equals(scheme)) {
            return false;
        }
        openExternally(uri);
        return true;
    }

    private void openExternally(Uri uri) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, uri));
        } catch (Exception e) {
            Toast.makeText(this, R.string.external_app_missing, Toast.LENGTH_SHORT).show();
        }
    }

    // ---------------------------------------------------------------- 生命周期

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.onPause();
        }
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (setupPanel.getVisibility() == View.VISIBLE) {
            showSavedOrFinish();
            return;
        }
        // 有历史就后退（课堂演示常靠返回键回到上一页），到底了才退出。
        if (webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    private void showSavedOrFinish() {
        if (resolveStartUrl().isEmpty()) {
            finish();
        } else {
            hideSetup();
            if (currentUrl.isEmpty()) {
                loadUrl(resolveStartUrl());
            } else {
                webView.setVisibility(View.VISIBLE);
                loadUrl(currentUrl);
            }
        }
    }

    @Override
    protected void onDestroy() {
        if (fileChooserCallback != null) {
            fileChooserCallback.onReceiveValue(null);
            fileChooserCallback = null;
        }
        if (webView != null) {
            webView.setWebChromeClient(null);
            webView.setWebViewClient(null);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            if (fileChooserCallback == null) {
                return;
            }
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            fileChooserCallback.onReceiveValue(results);
            fileChooserCallback = null;
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    // ---------------------------------------------------------------- 内部类

    private final class ShellWebViewClient extends WebViewClient {

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return handleUri(request.getUrl());
        }

        /** API 26 起上面的重载一定会被调用；这个方法仍保留以兼容厂商魔改的旧 WebView。 */
        @Override
        @SuppressWarnings("deprecation")
        public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return handleUri(Uri.parse(url));
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            retryCount = 0;
            progress.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request == null || !request.isForMainFrame()) {
                return;
            }
            String description = error == null ? "" : String.valueOf(error.getDescription());
            Log.w(TAG, "主框架加载失败：" + currentUrl + " / " + description);

            // 课堂上服务器重启、Wi-Fi 抖动都会走到这里。直接弹「设置服务器」会让
            // 教师误以为地址错了，所以先静默重试几次。
            if (retryCount < MAX_RETRY) {
                retryCount++;
                webView.postDelayed(() -> {
                    if (currentUrl != null && !currentUrl.isEmpty()) {
                        loadUrl(currentUrl);
                    }
                }, RETRY_DELAY_MS);
                return;
            }
            showSetup(getString(R.string.setup_error_unreachable, currentUrl, description));
        }
    }

    private final class ShellWebChromeClient extends WebChromeClient {

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            progress.setVisibility(newProgress >= 100 ? View.GONE : View.VISIBLE);
            progress.setProgress(newProgress);
        }

        /** 课件里的 target="_blank" 链接：开一个临时 WebView 截下 URL 交给系统浏览器。 */
        @Override
        public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture,
                                      Message resultMsg) {
            WebView popup = new WebView(MainActivity.this);
            popup.setWebViewClient(new WebViewClient() {
                @Override
                public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) {
                    openExternally(request.getUrl());
                    return true;
                }
            });
            if (resultMsg != null && resultMsg.obj instanceof WebView.WebViewTransport) {
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(popup);
                resultMsg.sendToTarget();
                return true;
            }
            return false;
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (fileChooserCallback != null) {
                fileChooserCallback.onReceiveValue(null);
            }
            fileChooserCallback = callback;

            Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            String[] accept = params == null ? null : params.getAcceptTypes();
            if (accept != null && accept.length > 0 && accept[0] != null
                    && accept[0].contains("/")) {
                // accept 里可能是 ".pdf" 这类扩展名，直接当 MIME 传会被系统忽略。
                intent.setType(accept[0]);
            }
            if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            }
            try {
                startActivityForResult(
                        Intent.createChooser(intent, getString(R.string.pick_file)),
                        REQ_FILE_CHOOSER);
            } catch (Exception e) {
                fileChooserCallback = null;
                Toast.makeText(MainActivity.this, R.string.file_picker_missing,
                        Toast.LENGTH_SHORT).show();
                return false;
            }
            return true;
        }

        /** 白板批注可能要用摄像头/麦克风；系统已授权就直接给页面。 */
        @Override
        public void onPermissionRequest(PermissionRequest request) {
            request.grant(request.getResources());
        }
    }
}
