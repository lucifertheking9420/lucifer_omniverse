package com.lucifer.omniverse;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.util.Locale;

public class MainActivity extends BridgeActivity {

    private static final String LIVE_APP_HOST = "lucifertheking9420.github.io";

    private volatile int currentStatusBarDp = 0;
    private volatile int currentBottomInsetDp = 0;
    private volatile boolean statusBarVisible = true;
    private volatile boolean insetsMeasured = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#0b0f17"));

            WebSettings settings = webView.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setJavaScriptCanOpenWindowsAutomatically(false);
            settings.setSupportMultipleWindows(false);

            String ua = settings.getUserAgentString();
            if (ua != null && !ua.isEmpty()) {
                String cleanUa = ua
                    .replace("; wv)", ")")
                    .replace("; wv;", ";")
                    .replace("; wv", "")
                    .replace("wv;", "")
                    .trim();
                settings.setUserAgentString(cleanUa);
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            getWindow().setStatusBarColor(Color.parseColor("#0b0f17"));
            getWindow().setNavigationBarColor(Color.parseColor("#0b0f17"));
            WindowInsetsControllerCompat insetsController = new WindowInsetsControllerCompat(getWindow(), webView);
            insetsController.setAppearanceLightStatusBars(false);
            insetsController.setAppearanceLightNavigationBars(false);

            webView.addJavascriptInterface(new OmniverseInsetsBridge(), "OmniverseAndroid");
            webView.setWebChromeClient(new FullscreenBridgeWebChromeClient(this.bridge, this));
            this.bridge.setWebViewClient(new OmniverseWebViewClient(this.bridge, this));

            setupWindowInsetsSync(webView);
        }
    }

    private void setupWindowInsetsSync(WebView webView) {
        ViewCompat.setOnApplyWindowInsetsListener(webView, (v, windowInsets) -> {
            boolean barVisible = windowInsets.isVisible(WindowInsetsCompat.Type.statusBars());
            Insets topInsets = barVisible
                ? windowInsets.getInsets(WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout())
                : Insets.NONE;
            Insets navInsets = windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars());
            float density = getResources().getDisplayMetrics().density;
            int topDp = density > 0 ? Math.round(topInsets.top / density) : 0;
            int bottomDp = density > 0 ? Math.round(navInsets.bottom / density) : 0;

            currentStatusBarDp = Math.max(0, topDp);
            currentBottomInsetDp = Math.max(0, bottomDp);
            statusBarVisible = barVisible;
            insetsMeasured = true;

            pushInsetsToWebView(webView);
            return ViewCompat.onApplyWindowInsets(v, windowInsets);
        });
        ViewCompat.requestApplyInsets(webView);
    }

    private void pushInsetsToWebView(WebView webView) {
        if (webView == null) return;
        final String js =
            "window.__omniverseApplyNativeInsets && window.__omniverseApplyNativeInsets(" +
            currentStatusBarDp + ", " + currentBottomInsetDp + ", " + statusBarVisible + ");";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    private class OmniverseInsetsBridge {
        @JavascriptInterface
        public int getStatusBarHeight() {
            return currentStatusBarDp;
        }

        @JavascriptInterface
        public int getBottomInsetHeight() {
            return currentBottomInsetDp;
        }

        @JavascriptInterface
        public boolean isStatusBarVisible() {
            return statusBarVisible;
        }

        @JavascriptInterface
        public boolean hasMeasuredInsets() {
            return insetsMeasured;
        }
    }

    private static boolean isAppHost(Uri uri) {
        if (uri == null) return false;
        String host = uri.getHost();
        if (host == null) return false;
        String lowerHost = host.toLowerCase(Locale.ROOT);
        return (
            LIVE_APP_HOST.equals(lowerHost) ||
            "localhost".equals(lowerHost) ||
            "127.0.0.1".equals(lowerHost)
        );
    }

    private static boolean isWebScheme(Uri uri) {
        if (uri == null || uri.getScheme() == null) return false;
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        return (
            "https".equals(scheme) ||
            "http".equals(scheme) ||
            "blob".equals(scheme) ||
            "data".equals(scheme)
        );
    }

    private class OmniverseWebViewClient extends BridgeWebViewClient {

        private final Activity activity;

        OmniverseWebViewClient(Bridge bridge, Activity activity) {
            super(bridge);
            this.activity = activity;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            super.onPageFinished(view, url);
            ViewCompat.requestApplyInsets(view);
            pushInsetsToWebView(view);
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            if (request == null || request.getUrl() == null) {
                return false;
            }
            Uri url = request.getUrl();

            // Keep all embed/player iframes and sub-frame redirects inside the WebView
            if (!request.isForMainFrame()) {
                return !isWebScheme(url);
            }

            String scheme = url.getScheme() != null ? url.getScheme().toLowerCase(Locale.ROOT) : "";
            if ("blob".equals(scheme) || "data".equals(scheme) || isAppHost(url)) {
                return false;
            }

            // Only open external browser when the user explicitly taps an external link (e.g. "Open in Browser")
            if (("https".equals(scheme) || "http".equals(scheme)) && request.hasGesture()) {
                try {
                    Intent openIntent = new Intent(Intent.ACTION_VIEW, url);
                    activity.startActivity(openIntent);
                } catch (Exception ignored) {}
                return true;
            }

            // Block non-gestured main-frame hijacks / intent redirects from embed scripts
            return true;
        }

        @Deprecated
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, String rawUrl) {
            if (rawUrl == null || rawUrl.isEmpty()) {
                return false;
            }
            Uri url = Uri.parse(rawUrl);
            if (isAppHost(url)) {
                return false;
            }
            return super.shouldOverrideUrlLoading(view, rawUrl);
        }
    }

    private static class FullscreenBridgeWebChromeClient extends BridgeWebChromeClient {

        private final Activity activity;
        private View customView;
        private CustomViewCallback customViewCallback;
        private int originalSystemUiVisibility;

        FullscreenBridgeWebChromeClient(Bridge bridge, Activity activity) {
            super(bridge);
            this.activity = activity;
        }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) {
            if (this.customView != null) {
                onHideCustomView();
                return;
            }
            this.customView = view;
            this.customViewCallback = callback;

            FrameLayout decorView = (FrameLayout) activity.getWindow().getDecorView();
            this.originalSystemUiVisibility = decorView.getSystemUiVisibility();

            view.setBackgroundColor(Color.BLACK);
            decorView.addView(
                view,
                new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            );
            decorView.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN |
                View.SYSTEM_UI_FLAG_HIDE_NAVIGATION |
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY |
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE |
                View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN |
                View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            );
        }

        @Override
        public void onHideCustomView() {
            if (this.customView == null) {
                return;
            }
            FrameLayout decorView = (FrameLayout) activity.getWindow().getDecorView();
            decorView.removeView(this.customView);
            decorView.setSystemUiVisibility(this.originalSystemUiVisibility);
            if (this.customViewCallback != null) {
                this.customViewCallback.onCustomViewHidden();
            }
            this.customView = null;
            this.customViewCallback = null;
            ViewCompat.requestApplyInsets(decorView);
        }
    }
}
